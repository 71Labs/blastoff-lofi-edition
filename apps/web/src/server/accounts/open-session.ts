/**
 * Which keys an account needs, and the only place a session is made (docs/accounts.md).
 *
 * Every way in ends in `openSession`, and it asks `requireKeys` first. An account that needs both
 * keys can't be opened with one: not by another route, a missing field, or a value this version
 * doesn't know, which counts as needing more, never less.
 */
import { SECOND_KEY_NEEDED, type LockedAnswer } from "@/game/account/protocol";
import { isHttps } from "../cookies";
import { HttpError } from "../http";
import { secondKeyOf, type Account } from "./accounts";
import { accountSessionCookie, signAccountSession } from "./session";
import { refused, type ProvenKey } from "./signatures";

/** What a sign-in has shown: Google's word for who it is, or keys that signed. */
export type Proof = { google: string } | { keys: readonly ProvenKey[] };

/** Throws unless `proof` is everything `account` needs, and nothing it doesn't have. */
export function requireKeys(account: Account, proof: Proof): void {
  const second = secondKeyOf(account);
  const needsBoth = (account.needs ?? "passkey") !== "passkey" || second !== null;

  if ("google" in proof) {
    if (account.provider !== "google" || proof.google !== account.sub || needsBoth) throw refused();
    return;
  }

  const [first, other, ...more] = proof.keys;
  if (account.provider !== "passkey" || first?.kind !== "passkey" || first.address !== account.sub || more.length > 0) throw refused();
  if (!needsBoth) {
    if (other) throw refused();
    return;
  }
  if (!second) throw refused();
  // Only now, to whoever holds the passkey: the wrapped key, which only that passkey opens.
  if (!other) {
    const secondLock: LockedAnswer = { accountId: account.id, key: second.wrapped };
    throw new HttpError(401, SECOND_KEY_NEEDED, "This account has a second lock. Reload the page and sign in again.", { secondLock });
  }
  if (other.kind !== "mldsa65" || other.publicKey !== second.publicKey) throw refused();
}

/** The session cookie for `account`, once `proof` is all it needs. */
export function openSession(deps: { sessionSecret: string }, account: Account, proof: Proof, origin: string, nowMs: number): string {
  requireKeys(account, proof);
  return accountSessionCookie(signAccountSession(deps.sessionSecret, account.id, nowMs), isHttps(origin));
}
