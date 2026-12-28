/**
 * Signing in with a passkey (docs/accounts.md). The passkey is a Sui address: the device signs a
 * short message of ours the way a Sui wallet signs one, and the server checks it on its own, with
 * no chain and no network.
 *
 * 1. `passkeyChallenge` writes the message: the site, a random nonce, when, and an HMAC of those,
 *    so the server keeps nothing until it comes back.
 * 2. `verifyPasskeySignIn` takes it back signed. The HMAC must be ours, the site this one, the
 *    time within five minutes, the signature a passkey's over exactly this message, made on this
 *    origin, and the nonce unused (kept in the store until it would have expired anyway).
 */
import { createHmac } from "node:crypto";
import { parseSerializedSignature } from "@mysten/sui/cryptography";
import { PasskeyPublicKey } from "@mysten/sui/keypairs/passkey";
import { randomToken, tokensMatch } from "../cookies";
import { HttpError } from "../http";
import type { KeyValueStore } from "../store";

export const CHALLENGE_TTL_MS = 5 * 60_000;
const MESSAGE = /^(Sign in to BlastOff\nsite: (\S{1,200})\nnonce: ([A-Za-z0-9_-]{32})\nissued: (\d{13}))\ncheck: ([A-Za-z0-9_-]{43})$/;

const check = (secret: string, text: string) => createHmac("sha256", secret).update(`lofi-passkey-challenge-v1.${text}`).digest("base64url");

export function passkeyChallenge(secret: string, origin: string, nowMs: number): string {
  const text = `Sign in to BlastOff\nsite: ${origin}\nnonce: ${randomToken(24)}\nissued: ${nowMs}`;
  return `${text}\ncheck: ${check(secret, text)}`;
}

const expired = () => new HttpError(401, "expired", "That took a little too long. Try again.");
const refused = () => new HttpError(401, "bad_signature", "We couldn’t check that passkey. Try again.");

/** Who signed: the passkey's public key and its address. Throws 401 for anything that doesn't check out. */
export async function verifyPasskeySignIn(
  store: KeyValueStore,
  secret: string,
  input: { message: unknown; signature: unknown; origin: string; nowMs: number },
): Promise<{ publicKey: Uint8Array; address: string }> {
  const { message, signature } = input;
  if (typeof message !== "string" || typeof signature !== "string" || message.length > 512 || signature.length > 4_096) throw refused();
  const parts = MESSAGE.exec(message);
  if (!parts) throw refused();
  const [, text, site, nonce, issued, mac] = parts as unknown as [string, string, string, string, string, string];
  if (!tokensMatch(mac, check(secret, text)) || site !== input.origin) throw refused();
  const age = input.nowMs - Number(issued);
  if (age > CHALLENGE_TTL_MS || age < -60_000) throw expired();

  let publicKey: PasskeyPublicKey;
  try {
    const parsed = parseSerializedSignature(signature);
    if (parsed.signatureScheme !== "Passkey") throw refused();
    publicKey = new PasskeyPublicKey(parsed.publicKey);
    const client = JSON.parse(parsed.clientDataJson) as { origin?: unknown };
    if (client.origin !== input.origin) throw refused();
    if (!(await publicKey.verifyPersonalMessage(new TextEncoder().encode(message), signature))) throw refused();
  } catch {
    // The library throws on a malformed signature; every way it can be wrong is one answer.
    throw refused();
  }
  // Nonces are mixed case and store keys aren't: hex keeps two of them apart.
  const used = `passkey-used/${Buffer.from(nonce).toString("hex")}`;
  if (!(await store.putIfAbsent(used, 1, { ttlSeconds: (CHALLENGE_TTL_MS + 120_000) / 1000 }))) throw expired();
  return { publicKey: publicKey.toRawBytes(), address: publicKey.toSuiAddress() };
}
