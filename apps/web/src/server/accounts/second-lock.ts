/**
 * Putting the second lock on an account, and taking it off (docs/accounts.md). Both change the
 * account in one step from what it is at that moment, so nothing else being saved can undo them.
 */
import { lockCommitment, type WrappedKey } from "@/game/account/protocol";
import { HttpError, badRequest } from "../http";
import type { KeyValueStore } from "../store";
import { changeAccount, secondKeyOf, type Account } from "./accounts";
import { requireKeys } from "./open-session";
import { parseCredentialId } from "./passkeys";
import { refused, type ProvenKey } from "./signatures";

const IV = /^[A-Za-z0-9_-]{16}$/;
const SEALED = /^[A-Za-z0-9_-]{64}$/;
export const COMMITMENT = /^[A-Za-z0-9_-]{43}$/;

/** A wrapped key in the one shape there is. What's inside can't be checked here: the server can't open it. */
export function parseWrappedKey(raw: unknown): WrappedKey {
  const { v, credentialId, iv, sealed } = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (v !== 1 || typeof iv !== "string" || !IV.test(iv) || typeof sealed !== "string" || !SEALED.test(sealed)) throw badRequest("wrapped must be a wrapped key");
  parseCredentialId(credentialId);
  return { v, credentialId: credentialId as string, iv, sealed };
}

export function requirePasskeyAccount(account: Account): void {
  if (account.provider !== "passkey") throw new HttpError(409, "passkey_only", "The second lock works with a passkey account.");
}

/** Turns it on: signed by the account's passkey and by the new key, for exactly this wrapped copy. */
export async function addSecondLock(store: KeyValueStore, accountId: string, proof: { keys: readonly ProvenKey[]; commitment: string | null }, wrapped: WrappedKey, nowMs: number): Promise<Account> {
  const [passkey, second, ...more] = proof.keys;
  if (passkey?.kind !== "passkey" || second?.kind !== "mldsa65" || more.length > 0) throw refused();
  if (proof.commitment === null || proof.commitment !== (await lockCommitment(second.publicKey, wrapped))) throw refused();
  return changeAccount(store, accountId, (account) => {
    requirePasskeyAccount(account);
    if (secondKeyOf(account) || (account.needs ?? "passkey") !== "passkey") throw new HttpError(409, "already_on", "The second lock is already on.");
    requireKeys(account, { keys: [passkey] });
    const first = account.keys?.find((key) => key.kind === "passkey") ?? { kind: "passkey", publicKey: passkey.publicKey, addedAtMs: nowMs };
    return { ...account, needs: "both", keys: [first, { kind: "mldsa65", publicKey: second.publicKey, addedAtMs: nowMs, wrapped }] };
  });
}

/** Turns it off: signed by both keys the account has now. */
export const removeSecondLock = (store: KeyValueStore, accountId: string, keys: readonly ProvenKey[]): Promise<Account> =>
  changeAccount(store, accountId, (account) => {
    if (!secondKeyOf(account)) throw new HttpError(409, "already_off", "The second lock is already off.");
    requireKeys(account, { keys });
    return { ...account, needs: "passkey", keys: (account.keys ?? []).filter((key) => key.kind !== "mldsa65") };
  });
