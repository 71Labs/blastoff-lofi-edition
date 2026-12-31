/**
 * What the browser and the server must write the same way about an account's keys
 * (docs/accounts.md). Both sides use this file, so neither can drift.
 */

/** An ML-DSA-65 seed, encrypted in the browser. The server keeps it and can't open it. */
export interface WrappedKey {
  v: 1;
  /** The passkey that opens it: unpadded base64url. */
  credentialId: string;
  /** AES-256-GCM's 12 bytes, base64url. */
  iv: string;
  /** The 32-byte seed encrypted, and its 16-byte tag, base64url. */
  sealed: string;
}

/** What a correct passkey signature gets back when the account needs both keys. */
export interface LockedAnswer {
  accountId: string;
  key: WrappedKey;
}

/** The server's error code for "that key was right, now the other one". */
export const SECOND_KEY_NEEDED = "second_key_needed";

/** `bytes` as unpadded base64url. */
export const base64Url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const utf8 = (text: string) => new TextEncoder().encode(text);

async function sha256(parts: readonly Uint8Array[]): Promise<string> {
  const all = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", all)));
}

/** Tells one passkey's public key from another without giving it out. */
export const passkeyFingerprint = (publicKey: Uint8Array) => sha256([utf8("blastoff-passkey-fingerprint-v1\n"), publicKey]);

/**
 * Names a new second key and its wrapped copy in the message that turns the lock on, so both
 * signatures there are for these two and no others. `publicKey` is base64.
 */
export const lockCommitment = (publicKey: string, wrapped: WrappedKey) => sha256([utf8(["blastoff-second-lock-commitment-v1", publicKey, wrapped.v, wrapped.credentialId, wrapped.iv, wrapped.sealed].join("\n"))]);
