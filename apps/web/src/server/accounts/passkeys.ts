/**
 * The passkey registry: which public key each passkey (by WebAuthn credential ID) has, so
 * "Sign in with passkey" on a new device needs one prompt instead of two.
 *
 * A browser only reveals a passkey's public key when the passkey is created. Afterwards a
 * signature narrows it to a few candidates (secp256r1 key recovery), so the app used to
 * ask twice and keep the key both signatures agree on. With the registry the app asks
 * once, looks up the credential ID it got back, and uses the registered key only if it is
 * one of that signature's candidates. So the registry is a hint the client verifies, not
 * a source of truth: a wrong entry can't match a fresh signature over a random challenge,
 * and the client then falls back to the two-prompt path.
 *
 * Write-once: an entry is never replaced, and only a sign-in whose signature checked out adds one
 * (accounts/passkey.ts). Keys are `passkeys/<sha256(credential ID) hex>`.
 */
import { createHash } from "node:crypto";
import { PasskeyPublicKey } from "@mysten/sui/keypairs/passkey";
import { badRequest } from "../http";
import type { KeyValueStore } from "../store";

/** What the registry keeps per credential ID. Public data only. */
export interface PasskeyRecord {
  /** The 33-byte compressed secp256r1 public key, base64. */
  publicKey: string;
  /** The Sui address of that key (derived here, never taken from the caller). */
  address: string;
  createdAt: number;
}

/** WebAuthn: authenticators make credential IDs of 16 to 1023 bytes. */
export const CREDENTIAL_ID_MIN_BYTES = 16;
export const CREDENTIAL_ID_MAX_BYTES = 1023;

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** A credential ID as unpadded base64url (as WebAuthn and the browser write it). */
export function parseCredentialId(value: unknown, name = "credentialId"): Uint8Array {
  if (typeof value !== "string" || value.length === 0) throw badRequest(`${name} is required`);
  if (value.length > Math.ceil((CREDENTIAL_ID_MAX_BYTES * 4) / 3) || !BASE64URL.test(value)) {
    throw badRequest(`${name} must be unpadded base64url`);
  }
  const bytes = Buffer.from(value, "base64url");
  // Reject non-canonical spellings, so one credential has exactly one key in the store.
  if (bytes.toString("base64url") !== value) throw badRequest(`${name} must be unpadded base64url`);
  if (bytes.length < CREDENTIAL_ID_MIN_BYTES || bytes.length > CREDENTIAL_ID_MAX_BYTES) {
    throw badRequest(`${name} must be ${CREDENTIAL_ID_MIN_BYTES} to ${CREDENTIAL_ID_MAX_BYTES} bytes`);
  }
  return new Uint8Array(bytes);
}

export function passkeyRecordKey(credentialId: Uint8Array): string {
  return `passkeys/${createHash("sha256").update(credentialId).digest("hex")}`;
}

/**
 * Keeps a passkey's public key under its credential ID, once. The caller has just checked a
 * signature by that key. False when the credential ID already has another key, which stays.
 */
export async function registerPasskey(store: KeyValueStore, credentialId: Uint8Array, publicKeyBytes: Uint8Array, nowMs: number): Promise<boolean> {
  const publicKey = Buffer.from(publicKeyBytes).toString("base64");
  const record: PasskeyRecord = { publicKey, address: new PasskeyPublicKey(publicKeyBytes).toSuiAddress(), createdAt: nowMs };
  const key = passkeyRecordKey(credentialId);
  if (await store.putIfAbsent(key, record)) return true;
  return (await store.get<PasskeyRecord>(key))?.publicKey === publicKey;
}

export async function lookupPasskey(store: KeyValueStore, credentialId: Uint8Array): Promise<PasskeyRecord | null> {
  return store.get<PasskeyRecord>(passkeyRecordKey(credentialId));
}
