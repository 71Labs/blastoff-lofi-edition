/**
 * The messages keys sign (docs/accounts.md). Each says what it's for, the site, a random nonce and
 * when, and ends in an HMAC of all that, so the server keeps nothing until it comes back signed.
 *
 * There are two, and neither can stand in for the other: the words and the HMAC's label differ.
 *
 * - Signing in.
 * - Turning the second lock on or off. This one names the account too and, to turn it on, the new
 *   key and its wrapped copy (`lockCommitment`).
 *
 * `prove` takes one back. The HMAC must be ours, the site this one, the time within five minutes,
 * each signature right, and the nonce unused.
 */
import { createHmac } from "node:crypto";
import { randomToken, tokensMatch } from "../cookies";
import { HttpError } from "../http";
import type { KeyValueStore } from "../store";
import { refused, verifySignature, type ProvenKey } from "./signatures";

export const CHALLENGE_TTL_MS = 5 * 60_000;

/** "add" the second lock, or "remove" it. */
export type LockChange = "add" | "remove";

const SIGN_IN = /^(Sign in to BlastOff\nsite: (?<site>\S{1,200})\nnonce: (?<nonce>[A-Za-z0-9_-]{32})\nissued: (?<issued>\d{13}))\ncheck: (?<mac>[A-Za-z0-9_-]{43})$/;
const LOCK =
  /^((?<action>Add a second lock to|Remove the second lock from) a BlastOff account\naccount: (?<account>[A-Za-z0-9_-]{8,64})\n(?:key: (?<commitment>[A-Za-z0-9_-]{43})\n)?site: (?<site>\S{1,200})\nnonce: (?<nonce>[A-Za-z0-9_-]{32})\nissued: (?<issued>\d{13}))\ncheck: (?<mac>[A-Za-z0-9_-]{43})$/;
const ACTIONS: Record<LockChange, string> = { add: "Add a second lock to", remove: "Remove the second lock from" };

const SIGN_IN_LABEL = "lofi-passkey-challenge-v1.";
const LOCK_LABEL = "lofi-second-lock-challenge-v1.";

const check = (secret: string, label: string, text: string) => createHmac("sha256", secret).update(`${label}${text}`).digest("base64url");
const written = (secret: string, label: string, text: string) => `${text}\ncheck: ${check(secret, label, text)}`;
const tail = (origin: string, nowMs: number) => `site: ${origin}\nnonce: ${randomToken(24)}\nissued: ${nowMs}`;

export const signInChallenge = (secret: string, origin: string, nowMs: number): string => written(secret, SIGN_IN_LABEL, `Sign in to BlastOff\n${tail(origin, nowMs)}`);

export function lockChallenge(secret: string, change: { action: "add"; commitment: string } | { action: "remove" }, accountId: string, origin: string, nowMs: number): string {
  const key = change.action === "add" ? `key: ${change.commitment}\n` : "";
  return written(secret, LOCK_LABEL, `${ACTIONS[change.action]} a BlastOff account\naccount: ${accountId}\n${key}${tail(origin, nowMs)}`);
}

const expired = () => new HttpError(401, "expired", "That took a little too long. Try again.");

interface Signed {
  message: unknown;
  signature: unknown;
  /** The second key's, over the same message. Undefined when only the passkey has signed yet. */
  secondSignature: unknown;
  origin: string;
  nowMs: number;
}

/** Checks the message and its signatures. Says which keys signed, and nothing about whether they're enough: that's `requireKeys`. */
async function prove(store: KeyValueStore, secret: string, pattern: RegExp, label: string, signed: Signed): Promise<{ parts: Record<string, string | undefined>; keys: ProvenKey[] }> {
  const { message, origin, nowMs } = signed;
  if (typeof message !== "string" || message.length > 768) throw refused();
  const match = pattern.exec(message);
  if (!match) throw refused();
  const parts = match.groups as Record<string, string | undefined>;
  if (!tokensMatch(parts.mac!, check(secret, label, match[1]!)) || parts.site !== origin) throw refused();
  const age = nowMs - Number(parts.issued);
  if (age > CHALLENGE_TTL_MS || age < -60_000) throw expired();

  const keys = [await verifySignature("passkey", { message, signature: signed.signature, origin })];
  const both = signed.secondSignature !== undefined;
  if (both) keys.push(await verifySignature("mldsa65", { message, signature: signed.secondSignature, origin }));

  // The passkey's signature arrives once by itself, and once more with the second key's. Each works
  // once, and after the pair the first can't come alone. Nonces are mixed case and store keys
  // aren't: hex keeps two of them apart.
  const used = `passkey-used/${Buffer.from(parts.nonce!).toString("hex")}`;
  const ttl = { ttlSeconds: (CHALLENGE_TTL_MS + 120_000) / 1000 };
  const first = await store.putIfAbsent(used, 1, ttl);
  if (both ? !(await store.putIfAbsent(`${used}/both`, 1, ttl)) : !first) throw expired();
  return { parts, keys };
}

/** Who signed a sign-in message. */
export const proveSignIn = async (store: KeyValueStore, secret: string, signed: Signed): Promise<ProvenKey[]> => (await prove(store, secret, SIGN_IN, SIGN_IN_LABEL, signed)).keys;

/** Who signed to change the second lock, what they asked for, and on which account. */
export async function proveLockChange(store: KeyValueStore, secret: string, signed: Signed): Promise<{ keys: ProvenKey[]; accountId: string; action: LockChange; commitment: string | null }> {
  const { parts, keys } = await prove(store, secret, LOCK, LOCK_LABEL, signed);
  return { keys, accountId: parts.account!, action: parts.action === ACTIONS.add ? "add" : "remove", commitment: parts.commitment ?? null };
}
