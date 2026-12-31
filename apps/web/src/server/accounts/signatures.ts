/**
 * The kinds of key an account can have, and how each one's signature is checked (docs/accounts.md).
 * A signature is a Sui personal message's, checked here with no chain and no network.
 *
 * The caller says which kind it expects; what's sent never picks its own checker. To add a kind of
 * key, add its entry here and its tests.
 */
import { parseSerializedSignature, type PublicKey } from "@mysten/sui/cryptography";
import { MLDSA65PublicKey } from "@mysten/sui/keypairs/mldsa65";
import { PasskeyPublicKey } from "@mysten/sui/keypairs/passkey";
import { HttpError } from "../http";

interface Checker {
  /** Sui's name for it, which the signature's first byte must say. */
  scheme: "Passkey" | "MLDSA65";
  /** The longest signature read, in base64 characters. */
  maxSignatureLength: number;
  publicKey: (bytes: Uint8Array) => PublicKey;
  /** Made on another site? */
  elsewhere?: (parsed: ReturnType<typeof parseSerializedSignature>, origin: string) => boolean;
}

const KINDS = {
  /** ECDSA on P-256, made by the device. It includes what the browser said it was asked, and where. */
  passkey: {
    scheme: "Passkey",
    maxSignatureLength: 4_096,
    publicKey: (bytes) => new PasskeyPublicKey(bytes),
    elsewhere: (parsed, origin) => parsed.signatureScheme !== "Passkey" || (JSON.parse(parsed.clientDataJson) as { origin?: unknown }).origin !== origin,
  },
  /** FIPS 204, the second lock. Always one length: 1 + 3,309 + 1,952 bytes. */
  mldsa65: {
    scheme: "MLDSA65",
    maxSignatureLength: 7_016,
    publicKey: (bytes) => new MLDSA65PublicKey(bytes),
  },
} as const satisfies Record<string, Checker>;

export type KeyKind = keyof typeof KINDS;

/** A key that has just signed one of our messages. Only `verifySignature` makes one. */
export interface ProvenKey {
  kind: KeyKind;
  /** Base64. */
  publicKey: string;
  address: string;
}

export const refused = () => new HttpError(401, "bad_signature", "We couldn’t check that passkey. Try again.");

/** Whose signature over `message` this is. Throws 401 for anything that doesn't check out. */
export async function verifySignature(kind: KeyKind, input: { message: string; signature: unknown; origin: string }): Promise<ProvenKey> {
  const checker: Checker = KINDS[kind];
  const { message, signature, origin } = input;
  if (typeof signature !== "string" || signature.length > checker.maxSignatureLength) throw refused();
  try {
    const parsed = parseSerializedSignature(signature);
    if (parsed.signatureScheme !== checker.scheme || !("publicKey" in parsed) || !(parsed.publicKey instanceof Uint8Array)) throw refused();
    if (checker.elsewhere?.(parsed, origin)) throw refused();
    const publicKey = checker.publicKey(parsed.publicKey);
    if ((await publicKey.verifyPersonalMessage(new TextEncoder().encode(message), signature)) !== true) throw refused();
    return { kind, publicKey: publicKey.toBase64(), address: publicKey.toSuiAddress() };
  } catch {
    // The library throws on a malformed signature; every way it can be wrong is one answer.
    throw refused();
  }
}
