/**
 * Passkeys in the browser, loaded only when you pick one (it brings @mysten/sui). Your passkey is a
 * Sui address, the same one it was in the game before this: a passkey made on this site then signs
 * in to its account now.
 *
 * The browser gives out a passkey's public key only when it's made. After that, a signature
 * narrows it to a few, and the right one is the one this device has for the passkey that answered, or
 * the one the registry's fingerprint fits (/api/passkey/:credentialId); with neither, a second
 * signature settles it. The first signature is over the server's challenge, so it's also the sign-in.
 *
 * Every prompt also asks the passkey for its secret (WebAuthn's PRF extension), which opens the second
 * lock when the account has one (second-lock.ts). Only the passkey can give it, it never leaves this
 * page, and a device that can't give it answers without.
 */
import type { PublicKey } from "@mysten/sui/cryptography";
import { BrowserPasskeyProvider, PasskeyKeypair, PasskeyPublicKey, findCommonPublicKey, type PasskeyProvider } from "@mysten/sui/keypairs/passkey";
import { fromBase64, toBase64 } from "@mysten/sui/utils";
import { ApiError } from "./api";
import { SECOND_KEY_NEEDED, base64Url, passkeyFingerprint, type LockedAnswer } from "./protocol";
import type { RecordStorage } from "./records";

export type PasskeyProblem = "cancelled" | "unsupported" | "mismatch" | "failed" | "no-lock" | "locked-here" | "wont-open";

const COPY: Record<PasskeyProblem, string> = {
  cancelled: "No passkey was used. If you don’t have one here yet, create one.",
  unsupported: "This browser can’t use passkeys here. Try another browser, or continue with Google.",
  mismatch: "Those were two different passkeys. Try again and pick the same one both times.",
  failed: "Your device couldn’t use a passkey just now. Try again.",
  "no-lock": "This passkey can’t hold a second lock on this device. Nothing changed.",
  "locked-here": "This account has a second lock, and it can’t be opened here. Sign in on a device or browser where you’ve used it before. To sign in here too, turn the second lock off there first.",
  "wont-open": "The second lock didn’t open with this passkey. Nothing changed. Try again, or use the device where you turned it on.",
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
  /** Whether it gave a secret the last time it was used here, so it can hold a second lock. */
  prf?: boolean;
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
  const made = new BrowserPasskeyProvider("BlastOff", {
    rp: { name: "BlastOff", id: window.location.hostname },
    user: { name, displayName: name },
    // Unset, so the device offers its own face, fingerprint or screen lock before a security key.
    authenticatorSelection: { authenticatorAttachment: undefined, residentKey: "required", requireResidentKey: true, userVerification: "required" },
    // Some devices only give a secret later if they were asked for one now.
    extensions: { prf: {} },
  });
  return {
    create: () => made.create(),
    get: async (challenge, credentialId) =>
      (await navigator.credentials.get({
        publicKey: {
          challenge: challenge as BufferSource,
          userVerification: "required",
          timeout: 60_000,
          extensions: { prf: { eval: { first: new TextEncoder().encode(SECRET_FOR) } } },
          ...(credentialId ? { allowCredentials: [{ type: "public-key" as const, id: credentialId as BufferSource }] } : {}),
        },
      })) as Assertion,
  };
}

/** What the passkey's secret is for. Changing it closes every second lock for good. */
const SECRET_FOR = "blastoff-second-lock-v1 prf";

/** The 32-byte secret in a passkey's answer, or null where it can't give one. */
export function secretOf(answer: Assertion): Uint8Array | null {
  const first = answer.getClientExtensionResults?.().prf?.results?.first;
  if (!first) return null;
  const bytes = first instanceof ArrayBuffer ? new Uint8Array(first) : new Uint8Array(first.buffer, first.byteOffset, first.byteLength);
  return bytes.length === 32 ? bytes : null;
}

export const toBase64Url = base64Url;

/** What goes to the server. */
export interface SignedMessage {
  message: string;
  signature: string;
  credentialId?: string;
}

export interface PasskeySignature extends SignedMessage {
  stored: StoredPasskey;
  /** Never sent anywhere: `sent` picks what is. */
  secret: Uint8Array | null;
}

const sent = ({ message, signature, credentialId }: PasskeySignature): SignedMessage => ({ message, signature, ...(credentialId ? { credentialId } : {}) });

/**
 * Sends a signed message, and if the account needs its second key too, opens that key with the secret
 * from the same prompt and sends both signatures. Forgets the secret either way.
 */
export async function withBothKeys<T>(proof: PasskeySignature, send: (body: SignedMessage & { secondSignature?: string }) => Promise<T>): Promise<T> {
  try {
    return await send(sent(proof));
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== SECOND_KEY_NEEDED) throw error;
    if (!proof.secret) throw new PasskeyError("locked-here", { cause: error });
    const { signWithLock } = await import("./second-lock");
    const secondSignature = await signWithLock(error.details.secondLock as LockedAnswer, proof.secret, proof.message);
    return await send({ ...sent(proof), secondSignature });
  } finally {
    proof.secret?.fill(0);
  }
}

/**
 * What the device is about to ask: "create" a passkey, "sign" with it, sign "again", or, turning the
 * second lock on, make the "lock" and then check it opens ("lock-check").
 */
export type OnPrompt = (step: "create" | "sign" | "again" | "lock" | "lock-check") => void;

export async function createPasskey(device: PasskeyProvider, message: string, onPrompt: OnPrompt = () => {}): Promise<PasskeySignature> {
  try {
    onPrompt("create");
    let answer: Assertion | null = null;
    const keypair = await PasskeyKeypair.getPasskeyInstance({ create: () => device.create(), get: async (...asked) => (answer = await device.get(...asked)) });
    onPrompt("sign");
    const { signature } = await keypair.signPersonalMessage(new TextEncoder().encode(message));
    return signed(message, signature, keypair.getPublicKey(), keypair.getCredentialId(), answer);
  } catch (error) {
    throw toPasskeyError(error);
  }
}

type Assertion = Awaited<ReturnType<PasskeyProvider["get"]>>;

export interface KnownPasskey {
  known: StoredPasskey | null;
  /** The registry's fingerprint for a passkey, or null. */
  lookup: (credentialId: string) => Promise<string | null>;
}

export async function signWithPasskey(
  device: PasskeyProvider,
  message: string,
  options: KnownPasskey & {
    /** Ask this passkey and no other. */
    only?: Uint8Array;
    onPrompt?: OnPrompt;
  },
): Promise<PasskeySignature> {
  const bytes = new TextEncoder().encode(message);
  /** Signs with a given answer in place of the device. */
  const answering = (get: PasskeyProvider["get"]): PasskeyProvider => ({ create: () => device.create(), get });
  try {
    options.onPrompt?.("sign");
    let assertion: Assertion | null = null;
    // Whose key it is isn't known yet, and the signature doesn't depend on it: any will do to ask.
    await new PasskeyKeypair(new Uint8Array(33), answering(async (challenge) => (assertion = await device.get(challenge, options.only)))).signPersonalMessage(bytes);
    const answer = assertion as Assertion | null;
    if (!answer) throw new PasskeyError("failed");
    const credentialId = new Uint8Array(answer.rawId);
    const candidates = await PasskeyKeypair.signAndRecover(answering(async () => answer), bytes);

    const id = toBase64Url(credentialId);
    let publicKey: PublicKey | undefined = options.known?.credentialId === toBase64(credentialId) ? candidates.find((key) => toBase64(key.toRawBytes()) === options.known!.publicKey) : undefined;
    if (!publicKey) {
      // The registry being down only costs a second prompt.
      const registered = await options.lookup(id).catch(() => null);
      const fingerprints = registered ? await Promise.all(candidates.map((key) => passkeyFingerprint(key.toRawBytes()))) : [];
      publicKey = candidates[fingerprints.indexOf(registered ?? "")];
    }
    if (!publicKey) {
      options.onPrompt?.("again");
      const random = crypto.getRandomValues(new Uint8Array(32));
      publicKey = findCommonPublicKey(candidates, await PasskeyKeypair.signAndRecover(answering((challenge) => device.get(challenge, credentialId)), random));
    }
    const { signature } = await new PasskeyKeypair(publicKey.toRawBytes(), answering(async () => answer)).signPersonalMessage(bytes);
    return signed(message, signature, publicKey, credentialId, answer);
  } catch (error) {
    throw toPasskeyError(error);
  }
}

function signed(message: string, signature: string, publicKey: PublicKey, credentialId: Uint8Array | undefined, answer: Assertion | null): PasskeySignature {
  const secret = answer && secretOf(answer);
  return {
    message,
    signature,
    ...(credentialId ? { credentialId: toBase64Url(credentialId) } : {}),
    stored: { publicKey: toBase64(publicKey.toRawBytes()), credentialId: credentialId ? toBase64(credentialId) : null, createdAt: Date.now(), prf: secret !== null },
    secret,
  };
}
