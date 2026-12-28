/**
 * Passkeys in the browser, loaded only when you pick one (it brings @mysten/sui). Your passkey is a
 * Sui address, the same one it was in the game before this: a passkey made on this site then signs
 * in to its account now.
 *
 * The browser gives out a passkey's public key only when it's made. After that, a signature
 * narrows it to a few, and the right one is the one this device or the registry
 * (/api/passkey/:credentialId) has for the passkey that answered; with neither, a second signature
 * settles it. The first signature is over the server's challenge, so it's also the sign-in.
 */
import type { PublicKey } from "@mysten/sui/cryptography";
import { BrowserPasskeyProvider, PasskeyKeypair, PasskeyPublicKey, findCommonPublicKey, type PasskeyProvider } from "@mysten/sui/keypairs/passkey";
import { fromBase64, toBase64 } from "@mysten/sui/utils";
import type { RecordStorage } from "./records";

export type PasskeyProblem = "cancelled" | "unsupported" | "mismatch" | "failed";

const COPY: Record<PasskeyProblem, string> = {
  cancelled: "No passkey was used. If you don’t have one here yet, create one.",
  unsupported: "This browser can’t use passkeys here. Try another browser, or continue with Google.",
  mismatch: "Those were two different passkeys. Try again and pick the same one both times.",
  failed: "Your device couldn’t use a passkey just now. Try again.",
};

export class PasskeyError extends Error {
  constructor(readonly problem: PasskeyProblem, options: { cause?: unknown } = {}) {
    super(COPY[problem], options);
    this.name = "PasskeyError";
  }
}

export function toPasskeyError(error: unknown): PasskeyError {
  if (error instanceof PasskeyError) return error;
  const name = (error as { name?: unknown } | null)?.name;
  // Browsers answer a closed prompt, a timeout and "you have none" alike, on purpose.
  if (name === "NotAllowedError" || name === "AbortError") return new PasskeyError("cancelled", { cause: error });
  if (name === "SecurityError" || name === "NotSupportedError") return new PasskeyError("unsupported", { cause: error });
  return new PasskeyError(error instanceof Error && /no unique public key/i.test(error.message) ? "mismatch" : "failed", { cause: error });
}

/** What this device remembers of its passkey (public data), under the key it has always used. */
export interface StoredPasskey {
  publicKey: string;
  credentialId: string | null;
  createdAt: number;
}

export const passkeyStorageKey = (hostname: string) => `blastoff:passkey:mainnet:${hostname}`;

export function readStoredPasskey(storage: RecordStorage | null, key: string): StoredPasskey | null {
  try {
    const saved = JSON.parse(storage?.getItem(key) ?? "null") as StoredPasskey | null;
    if (!saved || typeof saved.publicKey !== "string" || typeof saved.credentialId !== "string") return null;
    new PasskeyPublicKey(fromBase64(saved.publicKey));
    return saved;
  } catch {
    return null;
  }
}

/** The site's own passkeys. The name is what your device lists it under. */
export function browserPasskeys(): PasskeyProvider {
  if (typeof PublicKeyCredential === "undefined") throw new PasskeyError("unsupported");
  const name = `BlastOff · ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(Date.now())}`;
  return new BrowserPasskeyProvider("BlastOff", {
    rp: { name: "BlastOff", id: window.location.hostname },
    user: { name, displayName: name },
    // Unset, so the device offers its own face, fingerprint or screen lock before a security key.
    authenticatorSelection: { authenticatorAttachment: undefined, residentKey: "required", requireResidentKey: true, userVerification: "required" },
  });
}

export const toBase64Url = (bytes: Uint8Array) => toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export interface PasskeySignature {
  message: string;
  signature: string;
  credentialId?: string;
  stored: StoredPasskey;
}

/** `prompt` says what the device is about to ask: "create" a passkey, "sign" with it, or sign "again". */
export type OnPrompt = (step: "create" | "sign" | "again") => void;

export async function createPasskey(device: PasskeyProvider, message: string, onPrompt: OnPrompt = () => {}): Promise<PasskeySignature> {
  try {
    onPrompt("create");
    const keypair = await PasskeyKeypair.getPasskeyInstance(device);
    onPrompt("sign");
    const { signature } = await keypair.signPersonalMessage(new TextEncoder().encode(message));
    return signed(message, signature, keypair.getPublicKey(), keypair.getCredentialId());
  } catch (error) {
    throw toPasskeyError(error);
  }
}

type Assertion = Awaited<ReturnType<PasskeyProvider["get"]>>;

export async function signWithPasskey(
  device: PasskeyProvider,
  message: string,
  options: { known: StoredPasskey | null; lookup: (credentialId: string) => Promise<string | null>; onPrompt?: OnPrompt },
): Promise<PasskeySignature> {
  const bytes = new TextEncoder().encode(message);
  /** Signs with a given answer in place of the device. */
  const answering = (get: PasskeyProvider["get"]): PasskeyProvider => ({ create: () => device.create(), get });
  try {
    options.onPrompt?.("sign");
    let assertion: Assertion | null = null;
    // Whose key it is isn't known yet, and the signature doesn't depend on it: any will do to ask.
    await new PasskeyKeypair(new Uint8Array(33), answering(async (challenge) => (assertion = await device.get(challenge)))).signPersonalMessage(bytes);
    const answer = assertion as Assertion | null;
    if (!answer) throw new PasskeyError("failed");
    const credentialId = new Uint8Array(answer.rawId);
    const candidates = await PasskeyKeypair.signAndRecover(answering(async () => answer), bytes);

    const id = toBase64Url(credentialId);
    const matching = (publicKey: string | null | undefined) => (publicKey ? candidates.find((key) => toBase64(key.toRawBytes()) === publicKey) : undefined);
    let publicKey: PublicKey | undefined = options.known?.credentialId === toBase64(credentialId) ? matching(options.known.publicKey) : undefined;
    // The registry being down only costs a second prompt.
    publicKey ??= matching(await options.lookup(id).catch(() => null));
    if (!publicKey) {
      options.onPrompt?.("again");
      const random = crypto.getRandomValues(new Uint8Array(32));
      publicKey = findCommonPublicKey(candidates, await PasskeyKeypair.signAndRecover(answering((challenge) => device.get(challenge, credentialId)), random));
    }
    const { signature } = await new PasskeyKeypair(publicKey.toRawBytes(), answering(async () => answer)).signPersonalMessage(bytes);
    return signed(message, signature, publicKey, credentialId);
  } catch (error) {
    throw toPasskeyError(error);
  }
}

function signed(message: string, signature: string, publicKey: PublicKey, credentialId: Uint8Array | undefined): PasskeySignature {
  return {
    message,
    signature,
    ...(credentialId ? { credentialId: toBase64Url(credentialId) } : {}),
    stored: { publicKey: toBase64(publicKey.toRawBytes()), credentialId: credentialId ? toBase64(credentialId) : null, createdAt: Date.now() },
  };
}
