/**
 * Linking a Sui wallet to an account (docs/accounts.md). It proves an address is yours and does
 * nothing else: no transaction, no permission to spend, no sign-in.
 *
 * It works the way a passkey sign-in does (passkey.ts). `walletChallenge` writes a message naming
 * the site, the account, a random nonce and the time, with an HMAC of those; the wallet signs it;
 * `linkWallet` takes it back once, within five minutes, on the same site and for the same account.
 *
 *   wallets/<account id>           { address, atMs, wears }: the account's wallet
 *   wallets/by-address/<address>   { id }: whose it is (written once, so an address has one account)
 */
import { createHmac } from "node:crypto";
import { parseSerializedSignature } from "@mysten/sui/cryptography";
import { isValidPersonalMessageSignature } from "@mysten/sui/verify";
import { isValidSuiAddress, normalizeSuiAddress } from "@mysten/sui/utils";
import { chain } from "../bitcoin/chain";
import { randomToken, tokensMatch } from "../cookies";
import { HttpError } from "../http";
import type { KeyValueStore } from "../store";
import { ACCOUNT_ID } from "./session";
import type { Account } from "./accounts";

export const WALLET_TTL_MS = 5 * 60_000;
const MESSAGE = /^(Link this wallet to BlastOff\nThis moves nothing and costs nothing\.\nsite: (\S{1,200})\naccount: (\S{8,64})\nnonce: ([A-Za-z0-9_-]{32})\nissued: (\d{13}))\ncheck: ([A-Za-z0-9_-]{43})$/;

const check = (secret: string, text: string) => createHmac("sha256", secret).update(`lofi-wallet-challenge-v1.${text}`).digest("base64url");

export interface LinkedWallet {
  address: string;
  atMs: number;
  /** They'd like to wear the Miner. Whether they may is worked out each time (bitcoin/holdings.ts). */
  wears: boolean;
}

export function walletChallenge(secret: string, origin: string, accountId: string, nowMs: number): string {
  if (!ACCOUNT_ID.test(accountId)) throw new Error("Account id is malformed");
  const text = `Link this wallet to BlastOff\nThis moves nothing and costs nothing.\nsite: ${origin}\naccount: ${accountId}\nnonce: ${randomToken(24)}\nissued: ${nowMs}`;
  return `${text}\ncheck: ${check(secret, text)}`;
}

const expired = () => new HttpError(401, "expired", "That took a little too long. Try again.");
const refused = () => new HttpError(401, "bad_signature", "We couldn’t check that signature. Try again.");
const ourPasskey = () => new HttpError(400, "game_passkey", "That’s your passkey for this game. Link a wallet you use elsewhere.");

/** Whether `signature` is `address`'s over the message. Everything but zkLogin is checked here, with no network. */
async function signedBy(address: string, message: Uint8Array, signature: string, origin: string): Promise<boolean> {
  let zkLogin: boolean;
  try {
    const parsed = parseSerializedSignature(signature);
    // A passkey made here only works here, so nothing of worth may ever go to it.
    if (parsed.signatureScheme === "Passkey" && (JSON.parse(parsed.clientDataJson) as { origin?: unknown }).origin === origin) throw ourPasskey();
    zkLogin = parsed.signatureScheme === "ZkLogin" || (parsed.signatureScheme === "MultiSig" && parsed.multisig.sigs.some((sig) => "ZkLogin" in sig));
    if (!zkLogin) return await isValidPersonalMessageSignature(message, signature, { offline: true, address });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    // The library throws on a malformed signature.
    return false;
  }
  try {
    return await chain().verifyZkLogin(message, signature, address);
  } catch {
    throw new HttpError(503, "chain_down", "A wallet you open with Google or another login needs Sui to check it, and Sui isn’t answering. Try again in a few minutes.");
  }
}

/** The address that signed one of our messages for this account, on this site. Throws for anything that doesn't check out. */
export async function verifyWalletLink(
  store: KeyValueStore,
  secret: string,
  input: { message: unknown; signature: unknown; address: unknown; accountId: string; origin: string; nowMs: number },
): Promise<string> {
  const { message, signature } = input;
  if (typeof message !== "string" || typeof signature !== "string" || typeof input.address !== "string" || message.length > 768 || signature.length > 16_384) throw refused();
  const parts = MESSAGE.exec(message);
  if (!parts || !isValidSuiAddress(input.address)) throw refused();
  const [, text, site, account, nonce, issued, mac] = parts as unknown as [string, string, string, string, string, string, string];
  if (!tokensMatch(mac, check(secret, text)) || site !== input.origin || account !== input.accountId) throw refused();
  const age = input.nowMs - Number(issued);
  if (age > WALLET_TTL_MS || age < -60_000) throw expired();
  const address = normalizeSuiAddress(input.address);
  if (!(await signedBy(address, new TextEncoder().encode(message), signature, input.origin))) throw refused();
  // Nonces are mixed case and store keys aren't.
  if (!(await store.putIfAbsent(`wallet-used/${Buffer.from(nonce).toString("hex")}`, 1, { ttlSeconds: (WALLET_TTL_MS + 120_000) / 1000 }))) throw expired();
  return address;
}

const walletKey = (accountId: string) => `wallets/${accountId}`;
const ownerKey = (address: string) => `wallets/by-address/${address.slice(2)}`;

export const readWallet = (store: KeyValueStore, accountId: string): Promise<LinkedWallet | null> => store.get<LinkedWallet>(walletKey(accountId));

/** One change to an account's wallet at a time. */
async function changing<T>(store: KeyValueStore, accountId: string, change: () => Promise<T>): Promise<T> {
  const lock = `wallet-lock/${accountId}`;
  if (!(await store.putIfAbsent(lock, 1, { ttlSeconds: 15 }))) throw new HttpError(409, "busy", "Your wallet is still being linked. Try again in a moment.");
  try {
    return await change();
  } finally {
    await store.delete(lock).catch(() => undefined);
  }
}

/** Lets go of an address, if it's this account's. */
async function release(store: KeyValueStore, address: string, accountId: string): Promise<void> {
  if ((await store.get<{ id: string }>(ownerKey(address)))?.id === accountId) await store.delete(ownerKey(address));
}

/** Gives an address to an account, in place of any it had. 409 when it's someone else's. */
export const linkWallet = (store: KeyValueStore, account: Account, address: string, nowMs: number): Promise<LinkedWallet> =>
  changing(store, account.id, async () => {
    if (account.provider === "passkey" && normalizeSuiAddress(account.sub) === address) throw ourPasskey();
    if (!(await store.putIfAbsent(ownerKey(address), { id: account.id })) && (await store.get<{ id: string }>(ownerKey(address)))?.id !== account.id)
      throw new HttpError(409, "taken", "That wallet is linked to another account. Unlink it there first.");
    const before = await readWallet(store, account.id);
    const next: LinkedWallet = { address, atMs: nowMs, wears: before?.wears ?? true };
    await store.put(walletKey(account.id), next);
    if (before && before.address !== address) await release(store, before.address, account.id);
    return next;
  });

export const unlinkWallet = (store: KeyValueStore, accountId: string): Promise<void> =>
  changing(store, accountId, async () => {
    const wallet = await readWallet(store, accountId);
    if (!wallet) return;
    await store.delete(walletKey(accountId));
    await release(store, wallet.address, accountId);
  });

export const wearMiner = (store: KeyValueStore, accountId: string, wears: boolean): Promise<LinkedWallet> =>
  changing(store, accountId, async () => {
    const wallet = await readWallet(store, accountId);
    if (!wallet) throw new HttpError(409, "no_wallet", "Link a wallet first.");
    const next = { ...wallet, wears };
    await store.put(walletKey(accountId), next);
    return next;
  });
