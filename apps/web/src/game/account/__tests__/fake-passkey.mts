/**
 * A software passkey authenticator for unit tests: a PasskeyProvider (the interface
 * @mysten/sui's PasskeyKeypair talks to) that creates P-256 credentials with node:crypto
 * and answers `get` with real WebAuthn-shaped assertions (authenticatorData,
 * clientDataJSON, a DER ECDSA signature over authenticatorData || sha256(clientDataJSON)),
 * so signatures verify with @mysten/sui/verify like ones from a phone.
 *
 * Test-only: node:crypto, never imported by app code.
 */
import { createHash, createHmac, createSign, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import type { PasskeyProvider } from "@mysten/sui/keypairs/passkey";

interface FakeCredential {
  rawId: Uint8Array;
  privateKey: KeyObject;
  spki: Uint8Array;
  /** What its PRF secret comes from. */
  prfKey: Uint8Array;
}

export interface FakeAuthenticator extends PasskeyProvider {
  readonly credentials: FakeCredential[];
  /** How many times the device was asked to create or sign (each is one OS prompt). */
  readonly prompts: { create: number; get: number };
  /** Which credential a `get` without a credential ID answers with (the account chooser). */
  choose: (credentials: FakeCredential[], call: number) => FakeCredential;
  /** When set, the next prompt fails with this DOMException name ("NotAllowedError" = cancel). */
  failNext: string | null;
  /** Whether it gives a PRF secret; "unsteady" gives another each time. */
  prf: boolean | "unsteady";
}

const toBuffer = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer as ArrayBuffer;
const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");

export function fakeAuthenticator(options: { rpId?: string; origin?: string } = {}): FakeAuthenticator {
  const rpId = options.rpId ?? "localhost";
  const origin = options.origin ?? "http://localhost:3000";
  let getCalls = 0;
  const device: FakeAuthenticator = {
    credentials: [],
    prompts: { create: 0, get: 0 },
    choose: (credentials) => credentials[0]!,
    failNext: null,
    prf: true,

    async create() {
      device.prompts.create += 1;
      failIfAsked();
      const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
      const credential: FakeCredential = {
        rawId: new Uint8Array(randomBytes(16)),
        privateKey,
        spki: new Uint8Array(publicKey.export({ type: "spki", format: "der" })),
        prfKey: new Uint8Array(randomBytes(32)),
      };
      device.credentials.unshift(credential);
      return {
        rawId: toBuffer(credential.rawId),
        response: { getPublicKey: () => toBuffer(credential.spki) },
      } as unknown as Awaited<ReturnType<PasskeyProvider["create"]>>;
    },

    async get(challenge, credentialId) {
      device.prompts.get += 1;
      failIfAsked();
      const call = getCalls++;
      const credential = credentialId
        ? device.credentials.find((c) => Buffer.from(c.rawId).equals(Buffer.from(credentialId)))
        : device.credentials.length > 0
          ? device.choose(device.credentials, call)
          : undefined;
      // A real browser shows "no passkeys" and the player can only cancel.
      if (!credential) throw new DOMException("No matching passkey", "NotAllowedError");
      const rpIdHash = createHash("sha256").update(rpId).digest();
      // flags: user present (0x01) + user verified (0x04); then a 4-byte sign counter.
      const authenticatorData = new Uint8Array(Buffer.concat([rpIdHash, Buffer.from([0x05, 0, 0, 0, 1])]));
      const clientDataJSON = new TextEncoder().encode(
        JSON.stringify({ type: "webauthn.get", challenge: base64url(challenge), origin, crossOrigin: false }),
      );
      const signed = Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()]);
      const signature = new Uint8Array(createSign("SHA256").update(signed).sign(credential.privateKey));
      return {
        rawId: toBuffer(credential.rawId),
        response: {
          authenticatorData: toBuffer(authenticatorData),
          clientDataJSON: toBuffer(clientDataJSON),
          signature: toBuffer(signature),
        },
        getClientExtensionResults: () =>
          device.prf ? { prf: { results: { first: toBuffer(createHmac("sha256", device.prf === "unsteady" ? randomBytes(32) : credential.prfKey).update("salt").digest()) } } } : {},
      } as unknown as Awaited<ReturnType<PasskeyProvider["get"]>>;
    },
  };

  function failIfAsked() {
    if (!device.failNext) return;
    const name = device.failNext;
    device.failNext = null;
    throw new DOMException(`The operation either timed out or was not allowed (${name}).`, name);
  }

  return device;
}

/** An in-memory Web Storage stand-in; `broken` makes every call throw (blocked storage). */
export function memoryStorage(options: { broken?: boolean } = {}) {
  const map = new Map<string, string>();
  const guard = () => {
    if (options.broken) throw new DOMException("The operation is insecure.", "SecurityError");
  };
  return {
    map,
    getItem(key: string) {
      guard();
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      guard();
      map.set(key, value);
    },
    removeItem(key: string) {
      guard();
      map.delete(key);
    },
  };
}
