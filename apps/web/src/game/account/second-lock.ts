/**
 * The second lock's key, in the browser (docs/accounts.md). Loaded only when an account has one, or is
 * getting one: it brings ML-DSA.
 *
 * The key is an ML-DSA-65 key made from 32 random bytes. Those bytes are encrypted with AES-256-GCM
 * under a key from HKDF-SHA256 over a secret only the passkey gives (WebAuthn's PRF extension), tied to
 * the account and the passkey. The account keeps the encrypted copy. Neither the secret nor the bytes
 * are ever sent or stored.
 */
import { MLDSA65Keypair } from "@mysten/sui/keypairs/mldsa65";
import type { PasskeyProvider } from "@mysten/sui/keypairs/passkey";
import type { Account } from "./api";
import { PasskeyError, secretOf, signWithPasskey, toBase64Url, toPasskeyError, withBothKeys, type KnownPasskey, type OnPrompt, type SignedMessage, type StoredPasskey } from "./passkey";
import { base64Url, lockCommitment, type LockedAnswer, type WrappedKey } from "./protocol";

const SALT = "blastoff-second-lock-v1 hkdf-sha256";
const SEED_BYTES = 32;

const utf8 = (text: string) => new TextEncoder().encode(text);
const fromBase64Url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** What the wrapping is for. In the derivation and in the encryption: a copy moved to another account or passkey doesn't open. */
const binding = (accountId: string, credentialId: string) => utf8(`blastoff-second-lock-v1 aes-256-gcm\naccount: ${accountId}\npasskey: ${credentialId}`);

async function wrappingKey(secret: Uint8Array, bound: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", secret as BufferSource, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: utf8(SALT), info: bound }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function wrapSeed(seed: Uint8Array, secret: Uint8Array, accountId: string, credentialId: string): Promise<WrappedKey> {
  const bound = binding(accountId, credentialId);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: bound }, await wrappingKey(secret, bound), seed as BufferSource);
  return { v: 1, credentialId, iv: base64Url(iv), sealed: base64Url(new Uint8Array(sealed)) };
}

/** Opens a wrapped key; throws when anything about it, the account, the passkey or the secret is different. */
export async function openKey(wrapped: WrappedKey, secret: Uint8Array, accountId: string): Promise<MLDSA65Keypair> {
  const bound = binding(accountId, wrapped.credentialId);
  let seed: Uint8Array | null = null;
  try {
    if (wrapped.v !== 1) throw new Error("A wrapped key this version doesn't know");
    seed = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64Url(wrapped.iv), additionalData: bound }, await wrappingKey(secret, bound), fromBase64Url(wrapped.sealed)));
    return MLDSA65Keypair.fromSeed(seed);
  } catch (error) {
    throw new PasskeyError("wont-open", { cause: error });
  } finally {
    seed?.fill(0);
  }
}

/** The second signature over `message`, by the key in `lock`. */
export async function signWithLock(lock: LockedAnswer, secret: Uint8Array, message: string): Promise<string> {
  const key = await openKey(lock.key, secret, lock.accountId);
  return (await key.signPersonalMessage(utf8(message))).signature;
}

export interface LockRoutes {
  challenge: (change: { action: "add"; commitment: string } | { action: "remove" }) => Promise<{ message: string }>;
  change: (body: SignedMessage & { secondSignature?: string; wrapped?: WrappedKey }) => Promise<{ account: Account }>;
}

interface Change {
  device: PasskeyProvider;
  routes: LockRoutes;
  known: StoredPasskey | null;
  lookup: KnownPasskey["lookup"];
  onPrompt?: OnPrompt;
}

/**
 * Turns the lock on, in two prompts. The first gives the secret that wraps the new key. The second
 * signs for the change and has to open the wrapped copy again, so a lock this passkey couldn't open
 * tomorrow is never turned on.
 */
export async function turnOnLock(accountId: string, { device, routes, known, lookup, onPrompt }: Change): Promise<{ account: Account; stored: StoredPasskey }> {
  let secret: Uint8Array | null = null;
  const seed = crypto.getRandomValues(new Uint8Array(SEED_BYTES));
  try {
    onPrompt?.("lock");
    const answer = await device.get(crypto.getRandomValues(new Uint8Array(32)), known?.credentialId ? Uint8Array.from(atob(known.credentialId), (c) => c.charCodeAt(0)) : undefined).catch((error: unknown) => Promise.reject(toPasskeyError(error)));
    secret = secretOf(answer);
    if (!secret) throw new PasskeyError("no-lock");
    const only = new Uint8Array(answer.rawId);
    const wrapped = await wrapSeed(seed, secret, accountId, toBase64Url(only));
    const publicKey = MLDSA65Keypair.fromSeed(seed).getPublicKey().toBase64();

    const { message } = await routes.challenge({ action: "add", commitment: await lockCommitment(publicKey, wrapped) });
    const proof = await signWithPasskey(device, message, { known, lookup, only, onPrompt: (step) => onPrompt?.(step === "sign" ? "lock-check" : step) });
    try {
      if (!proof.secret) throw new PasskeyError("wont-open");
      const secondSignature = await signWithLock({ accountId, key: wrapped }, proof.secret, message);
      return { ...(await routes.change({ message, signature: proof.signature, secondSignature, wrapped })), stored: proof.stored };
    } finally {
      proof.secret?.fill(0);
    }
  } finally {
    secret?.fill(0);
    seed.fill(0);
  }
}

/** Turns the lock off, in one prompt, signed by both keys. */
export async function turnOffLock({ device, routes, known, lookup, onPrompt }: Change): Promise<{ account: Account; stored: StoredPasskey }> {
  const { message } = await routes.challenge({ action: "remove" });
  const proof = await signWithPasskey(device, message, { known, lookup, onPrompt });
  return { ...(await withBothKeys(proof, routes.change)), stored: proof.stored };
}
