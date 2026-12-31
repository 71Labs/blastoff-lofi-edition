/**
 * Accounts (docs/accounts.md). Keys in the store:
 *
 *   accounts/<id>                   the account
 *   accounts/by-google/<sub>        { id }: which account a Google user is (written once)
 *   accounts/by-passkey/<address>   { id }: which account a passkey is (written once)
 *
 * The first two are as the game has always kept them, so an account from before still works; a
 * field this version doesn't use is left as it was. The id is random (24 of [a-z0-9]) and says
 * nothing about the person.
 */
import { createHash, randomInt } from "node:crypto";
import type { WrappedKey } from "@/game/account/protocol";
import { HttpError } from "../http";
import type { KeyValueStore } from "../store";
import type { GoogleIdentity } from "./google";
import { ACCOUNT_ID } from "./session";
import type { ProvenKey } from "./signatures";

/** A key on an account: a passkey, or the second lock's with its wrapped copy. */
export type AccountKey = { publicKey: string; addedAtMs: number } & ({ kind: "passkey" } | { kind: "mldsa65"; wrapped: WrappedKey });

export interface Account {
  id: string;
  provider: "google" | "passkey";
  /** Google's user id, or the passkey's address. */
  sub: string;
  email: string | null;
  name: string;
  /** The player chose their name: Google's no longer replaces it. */
  named?: boolean;
  picture: string | null;
  createdAtMs: number;
  /** A passkey's own address; one a Google player added in the game before this one. */
  suiAddress?: string | null;
  suiAddressAtMs?: number | null;
  /** Its keys. An account from before this list has none here: `sub` says which passkey is its. */
  keys?: AccountKey[];
  /** What signing in takes; unset means "passkey". Enforced in open-session.ts and nowhere else. */
  needs?: "passkey" | "both";
}

export const secondKeyOf = (account: Account) => account.keys?.find((key) => key.kind === "mldsa65") ?? null;

/** What the browser is told about its own account. */
export interface PublicAccount {
  id: string;
  provider: "google" | "passkey";
  name: string;
  email: string | null;
  /** The name everyone else sees. */
  boardName: string;
  /** Signing in takes both keys. */
  secondLock: boolean;
}

/**
 * The name on the leaderboard: one the player chose. Until they do it's made from their random id,
 * never the name Google gave us or any of their address.
 */
export const boardName = (account: Account): string => (account.named ? account.name : `Yeti ${account.id.slice(0, 4).toUpperCase()}`);

export const publicAccount = (account: Account): PublicAccount => ({ id: account.id, provider: account.provider, name: account.name, email: account.email, boardName: boardName(account), secondLock: secondKeyOf(account) !== null });

export const accountKey = (id: string) => `accounts/${id}`;
/** Google's ids are digits; anything else is kept under its hash. */
const googleKey = (sub: string) => `accounts/by-google/${/^[0-9]{1,255}$/.test(sub) ? sub : `h-${createHash("sha256").update(sub).digest("hex")}`}`;
const passkeyKey = (address: string) => `accounts/by-passkey/${address.replace(/^0x/, "").toLowerCase()}`;

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const newAccountId = () => Array.from({ length: 24 }, () => ID_ALPHABET[randomInt(ID_ALPHABET.length)]).join("");

export async function getAccount(store: KeyValueStore, id: string): Promise<Account | null> {
  if (!ACCOUNT_ID.test(id) || id !== id.toLowerCase()) return null;
  const account = await store.get<Account>(accountKey(id));
  return account?.id === id ? account : null;
}

/**
 * Changes an account from what it is at that moment. Every change to one that exists goes through
 * here: writing back a copy read earlier could undo a second lock put on since.
 */
export async function changeAccount(store: KeyValueStore, id: string, change: (account: Account) => Account): Promise<Account> {
  const next = await store.update<Account>(accountKey(id), (account) => (account ? change(account) : null));
  if (!next) throw new HttpError(401, "signed_out", "You’re signed out. Sign in again to keep saving.");
  return next;
}

async function linkedAccount(store: KeyValueStore, linkKey: string): Promise<Account | null> {
  const link = await store.get<{ id: string }>(linkKey);
  return link ? getAccount(store, link.id) : null;
}

/** A new account and its link; two sign-ins racing to make one end on the same account. */
async function createAccount(store: KeyValueStore, linkKey: string, fields: Omit<Account, "id">): Promise<Account> {
  const account: Account = { id: newAccountId(), ...fields };
  await store.put(accountKey(account.id), account);
  if (await store.putIfAbsent(linkKey, { id: account.id })) return account;
  await store.delete(accountKey(account.id));
  const winner = await linkedAccount(store, linkKey);
  if (!winner) throw new HttpError(409, "busy", "Your sign-in is still going through. Try again in a moment.");
  return winner;
}

interface SignInOptions {
  nowMs: number;
  /** Runs before a new account is made, and may refuse it. */
  beforeCreate: () => Promise<void>;
}

export async function signInWithGoogle(store: KeyValueStore, identity: GoogleIdentity, options: SignInOptions): Promise<Account> {
  const key = googleKey(identity.sub);
  const existing = await linkedAccount(store, key);
  if (existing) {
    const refreshed = (account: Account): Account => ({ ...account, email: identity.email, name: account.named ? account.name : identity.name, picture: identity.picture });
    const next = refreshed(existing);
    const same = next.email === existing.email && next.name === existing.name && next.picture === existing.picture;
    return same ? existing : changeAccount(store, existing.id, refreshed);
  }
  await options.beforeCreate();
  return createAccount(store, key, { provider: "google", ...identity, createdAtMs: options.nowMs, suiAddress: null, suiAddressAtMs: null });
}

/** The account of a passkey that has just signed, made if it has none. It isn't signed in yet: see openSession. */
export async function signInWithPasskey(store: KeyValueStore, { address, publicKey }: ProvenKey, options: SignInOptions): Promise<Account> {
  const key = passkeyKey(address);
  const existing = await linkedAccount(store, key);
  if (existing) return existing;
  await options.beforeCreate();
  return createAccount(store, key, {
    provider: "passkey",
    sub: address,
    email: null,
    name: `Player ${address.slice(-4)}`,
    picture: null,
    createdAtMs: options.nowMs,
    suiAddress: address,
    suiAddressAtMs: options.nowMs,
    keys: [{ kind: "passkey", publicKey, addedAtMs: options.nowMs }],
    needs: "passkey",
  });
}

export const NAME_MAX = 24;

/** A name as it's kept: invisible characters out, spaces collapsed, 1 to 24 characters. */
export function parseName(raw: unknown): string {
  const name = typeof raw === "string" && raw.length <= 400 ? raw.normalize("NFC").replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}]/gu, "").replace(/ +/g, " ").trim() : "";
  const length = [...name].length;
  if (length === 0) throw new HttpError(400, "invalid_name", "Enter a name.");
  if (length > NAME_MAX) throw new HttpError(400, "invalid_name", `Keep your name to ${NAME_MAX} characters.`);
  return name;
}

export async function renameAccount(store: KeyValueStore, account: Account, raw: unknown): Promise<Account> {
  const name = parseName(raw);
  return changeAccount(store, account.id, (now) => ({ ...now, name, named: true }));
}
