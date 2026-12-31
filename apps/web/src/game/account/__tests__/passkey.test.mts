/**
 * Signing in with a passkey, from the device (a software authenticator that makes real WebAuthn
 * answers) through the routes: new, found again with one prompt or two, and everything refused.
 */
import { createHash } from "node:crypto";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { PasskeyPublicKey } from "@mysten/sui/keypairs/passkey";
import { fromBase64 } from "@mysten/sui/utils";
import { PATCH as rename, GET as me } from "@/app/api/account/me/route";
import { POST as signin } from "@/app/api/account/passkey/route";
import { POST as challenge } from "@/app/api/account/passkey/challenge/route";
import { POST as signout } from "@/app/api/account/signout/route";
import { GET as lookup } from "@/app/api/passkey/[credentialId]/route";
import { setAccountDeps } from "@/server/accounts/deps";
import { JwksCache } from "@/server/accounts/google";
import { ACCOUNT_COOKIE } from "@/server/accounts/session";
import { MemoryStore } from "@/server/store";
import { passkeyFingerprint } from "../protocol";
import { createPasskey, signWithPasskey, type PasskeySignature, type StoredPasskey } from "../passkey";
import { fakeAuthenticator, type FakeAuthenticator } from "./fake-passkey.mts";
import { ORIGIN, SECRET, request, setCookies } from "./helpers.mts";

let now = Date.UTC(2026, 11, 28, 12);
let store: MemoryStore;
let device: FakeAuthenticator;

beforeEach(() => {
  now = Date.UTC(2026, 11, 28, 12);
  store = new MemoryStore(() => now);
  device = fakeAuthenticator({ rpId: "www.playblastoff.fun", origin: ORIGIN });
  setAccountDeps({ store, sessionSecret: SECRET, google: null, devGoogle: false, now: () => now, fetch, jwks: new JwksCache() });
});
afterEach(() => setAccountDeps(null));

const ask = async () => ((await (await challenge(request("POST", "/api/account/passkey/challenge"))).json()) as { message: string }).message;
const send = ({ message, signature, credentialId }: Partial<PasskeySignature>, headers: Record<string, string> = {}) => signin(request("POST", "/api/account/passkey", { message, signature, credentialId }, headers));
const find = async (credentialId: string) => {
  const response = await lookup(request("GET", `/api/passkey/${credentialId}`), { params: Promise.resolve({ credentialId }) });
  return response.ok ? ((await response.json()) as { fingerprint: string }).fingerprint : null;
};
const use = async (known: StoredPasskey | null = null, registry = find) => signWithPasskey(device, await ask(), { known, lookup: registry });
const accountOf = async (response: Response) => ((await response.json()) as { account: { id: string; name: string } }).account;
const addressOf = (proof: PasskeySignature) => new PasskeyPublicKey(fromBase64(proof.stored.publicKey)).toSuiAddress();

describe("a passkey", () => {
  it("makes an account, and finds it again on this device, on a new one, and with no registry", async () => {
    const made = await createPasskey(device, await ask());
    const first = await send(made);
    expect(first.status).toBe(200);
    const session = setCookies(first).get(ACCOUNT_COOKIE)!;
    const account = await accountOf(first);
    expect(account.name).toBe(`Player ${addressOf(made).slice(-4)}`);
    const cookie = `${ACCOUNT_COOKIE}=${encodeURIComponent(session)}`;
    expect(await accountOf(await me(request("GET", "/api/account/me", undefined, { cookie })))).toEqual({ ...account });

    const wrong = (await createPasskey(fakeAuthenticator({ origin: ORIGIN }), "x")).stored.publicKey;
    for (const proof of [
      await use(made.stored, async () => Promise.reject(new Error("not asked"))),
      await use(null),
      await use(null, async () => Promise.reject(new Error("down"))),
      // A wrong entry in the registry can't match a fresh signature.
      await use(null, async () => passkeyFingerprint(fromBase64(wrong))),
    ]) {
      expect(addressOf(proof)).toBe(addressOf(made));
      expect((await accountOf(await send(proof))).id).toBe(account.id);
    }
    // One to sign the first time, then 1 + 1 + 2 + 2.
    expect(device.prompts).toEqual({ create: 1, get: 7 });
  });

  it("from the game before this one signs in to its own address, by its registry entry", async () => {
    const made = await createPasskey(device, "in the old game");
    const credential = Buffer.from(made.credentialId!, "base64url");
    const entry = { publicKey: made.stored.publicKey, address: addressOf(made), createdAt: 1 };
    const key = `passkeys/${createHash("sha256").update(credential).digest("hex")}`;
    await store.put(key, entry);
    device.prompts.get = 0;
    expect((await send(await use(null))).status).toBe(200);
    expect(device.prompts.get).toBe(1);
    expect(await store.get(key)).toEqual(entry);
    expect(store.keys()).toContain(`accounts/by-passkey/${addressOf(made).slice(2)}`);
  });

  it("is never given out by its public key, or by whether we know it", async () => {
    const made = await createPasskey(device, await ask());
    await send(made);
    const answer = async (credentialId: string) => (await lookup(request("GET", `/api/passkey/${credentialId}`), { params: Promise.resolve({ credentialId }) })).json();
    const known = (await answer(made.credentialId!)) as object;
    const unknown = (await answer("A".repeat(22))) as object;
    expect(known).toEqual({ fingerprint: await passkeyFingerprint(fromBase64(made.stored.publicKey)) });
    expect(JSON.stringify(known)).not.toContain(made.stored.publicKey);
    expect(unknown).toEqual({ fingerprint: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) });
    expect(await answer("A".repeat(22))).toEqual(unknown);
  });

  it("whose account is from before the list of keys signs in, and the account stays as it was", async () => {
    const made = await createPasskey(device, "before");
    const address = addressOf(made);
    const old = { id: "abcdefghijklmnopqrstuvwx", provider: "passkey", sub: address, email: null, name: "Player old", picture: null, createdAtMs: 1, suiAddress: address, suiAddressAtMs: 1 };
    await store.put(`accounts/${old.id}`, old);
    await store.put(`accounts/by-passkey/${address.slice(2)}`, { id: old.id });
    // This device's own note, as it was kept before too.
    const { prf: _, ...note } = made.stored;
    device.prompts.get = 0;
    expect(await accountOf(await send(await use(note)))).toMatchObject({ id: old.id, name: "Player old", secondLock: false });
    expect(device.prompts.get).toBe(1);
    expect(await store.get(`accounts/${old.id}`)).toEqual(old);
  });

  it("signs in once per challenge, and only while it's fresh", async () => {
    const proof = await createPasskey(device, await ask());
    expect((await send(proof)).status).toBe(200);
    expect((await send(proof)).status).toBe(401);
    const late = await use(proof.stored);
    now += 5 * 60_000 + 1;
    const answer = await send(late);
    expect(answer.status).toBe(401);
    expect(setCookies(answer).size).toBe(0);
  });

  it("is refused for a message we didn't write, another's signature, another site, or no passkey at all", async () => {
    const message = await ask();
    const proof = await createPasskey(device, message);
    const other = await use(proof.stored);
    const madeUp = message.replace(/nonce: .*/, `nonce: ${"A".repeat(32)}`);
    const elsewhere = await createPasskey(fakeAuthenticator({ origin: "https://evil.example" }), await ask());
    // Written by this server for another address it answers on, and signed here.
    const preview = ((await (await challenge(request("POST", "/api/account/passkey/challenge", undefined, { host: "preview.example", origin: "https://preview.example" }))).json()) as { message: string }).message;
    expect(preview).toContain("site: https://preview.example");
    const wallet = await ask();
    const { signature } = await Ed25519Keypair.generate().signPersonalMessage(new TextEncoder().encode(wallet));
    for (const bad of [
      { message: madeUp, signature: (await createPasskey(device, madeUp)).signature },
      { message, signature: other.signature },
      elsewhere,
      await createPasskey(device, preview),
      { message: wallet, signature },
      { message, signature: "AAAA" },
      { message },
      {},
    ]) expect((await send(bad)).status).toBe(401);
    expect(store.keys().filter((key) => key.startsWith("accounts/"))).toEqual([]);
    expect((await send(proof, { origin: "https://evil.example" })).status).toBe(403);
    expect((await send({ ...proof, credentialId: "no spaces" })).status).toBe(400);
  });

  it("says so when you close the prompt, or the browser can’t", async () => {
    device.failNext = "NotAllowedError";
    await expect(use()).rejects.toMatchObject({ problem: "cancelled" });
    device.failNext = "SecurityError";
    await expect(createPasskey(device, "x")).rejects.toMatchObject({ problem: "unsupported" });
  });
});

describe("an account", () => {
  it("changes its name within reason, and signs out", async () => {
    const cookie = `${ACCOUNT_COOKIE}=${encodeURIComponent(setCookies(await send(await createPasskey(device, await ask()))).get(ACCOUNT_COOKIE)!)}`;
    const name = (value: unknown, headers = {}) => rename(request("PATCH", "/api/account/me", { name: value }, { cookie, ...headers }));
    expect((await accountOf(await name("  Lofi \u202E  the\tYeti "))).name).toBe("Lofi the Yeti");
    for (const bad of ["", "   ", "\u200B", "x".repeat(25), 7]) expect((await name(bad)).status).toBe(400);
    expect((await name("Tashi", { origin: "https://evil.example" })).status).toBe(403);
    expect((await rename(request("PATCH", "/api/account/me", { name: "Tashi" }))).status).toBe(401);
    expect((await signout(request("POST", "/api/account/signout"))).headers.getSetCookie()[0]).toMatch(/^bo_account=;.*Max-Age=0/);
    expect((await signout(request("POST", "/api/account/signout", undefined, { origin: "https://evil.example" }))).status).toBe(403);
  });
});
