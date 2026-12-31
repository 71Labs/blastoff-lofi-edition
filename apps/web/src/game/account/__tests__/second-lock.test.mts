/**
 * The second lock, from the device through the routes: turning it on, signing in with both keys,
 * turning it off, and every way to get past it with one.
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MLDSA65Keypair } from "@mysten/sui/keypairs/mldsa65";
import { PATCH as rename, GET as me } from "@/app/api/account/me/route";
import { POST as signin } from "@/app/api/account/passkey/route";
import { POST as challenge } from "@/app/api/account/passkey/challenge/route";
import { POST as changeLock } from "@/app/api/account/second-lock/route";
import { POST as lockChallenge } from "@/app/api/account/second-lock/challenge/route";
import { GET as lookup } from "@/app/api/passkey/[credentialId]/route";
import type { Account as StoredAccount } from "@/server/accounts/accounts";
import { setAccountDeps } from "@/server/accounts/deps";
import { JwksCache } from "@/server/accounts/google";
import { openSession, type Proof } from "@/server/accounts/open-session";
import { ACCOUNT_COOKIE, verifyAccountSession } from "@/server/accounts/session";
import type { ProvenKey } from "@/server/accounts/signatures";
import { MemoryStore, RedisStore } from "@/server/store";
import { ApiError, type Account } from "../api";
import { createPasskey, signWithPasskey, withBothKeys, type PasskeySignature } from "../passkey";
import { SECOND_KEY_NEEDED, lockCommitment, type LockedAnswer, type WrappedKey } from "../protocol";
import { openKey, signWithLock, turnOffLock, turnOnLock, wrapSeed, type LockRoutes } from "../second-lock";
import { fakeAuthenticator, type FakeAuthenticator } from "./fake-passkey.mts";
import { ORIGIN, SECRET, request, setCookies } from "./helpers.mts";

let now: number;
let store: MemoryStore;
/** Every request body sent, as text. */
let wire: string[];

beforeEach(() => {
  now = Date.UTC(2026, 11, 31, 12);
  store = new MemoryStore(() => now);
  wire = [];
  setAccountDeps({ store, sessionSecret: SECRET, google: null, devGoogle: false, now: () => now, fetch, jwks: new JwksCache() });
});
afterEach(() => {
  setAccountDeps(null);
  vi.unstubAllEnvs();
});

type Route = (request: Request) => Promise<Response>;
/** What the browser's own `call` does. */
async function answer<T>(response: Response): Promise<T> {
  const body = (await response.json()) as T & { error?: string; message?: string };
  if (response.ok) return body;
  throw new ApiError(response.status, body.message ?? "", body.error, { ...body });
}
const post = (route: Route, path: string, body: unknown, cookie = "", headers: Record<string, string> = {}) => {
  wire.push(JSON.stringify(body));
  return route(request("POST", path, body, { ...(cookie ? { cookie } : {}), ...headers }));
};
const ask = async () => (await answer<{ message: string }>(await challenge(request("POST", "/api/account/passkey/challenge")))).message;
const find = async (credentialId: string) => (await answer<{ fingerprint: string }>(await lookup(request("GET", `/api/passkey/${credentialId}`), { params: Promise.resolve({ credentialId }) }))).fingerprint;
const send = (body: unknown) => post(signin, "/api/account/passkey", body);
const status = async (body: unknown) => {
  const response = await send(body);
  expect(setCookies(response).has(ACCOUNT_COOKIE)).toBe(response.ok);
  return response.status;
};

class Player {
  device: FakeAuthenticator = fakeAuthenticator({ rpId: "www.playblastoff.fun", origin: ORIGIN });
  cookie = "";
  id = "";
  made!: PasskeySignature;
  routes: LockRoutes = {
    challenge: async (change) => answer(await post(lockChallenge, "/api/account/second-lock/challenge", change, this.cookie)),
    change: async (body) => {
      const response = await post(changeLock, "/api/account/second-lock", body, this.cookie);
      if (setCookies(response).has(ACCOUNT_COOKIE)) this.entered(response);
      return answer(response);
    },
  };

  static async join(): Promise<Player> {
    const player = new Player();
    player.made = await createPasskey(player.device, await ask());
    const { message, signature, credentialId } = player.made;
    player.entered(await send({ message, signature, credentialId }));
    return player;
  }
  entered(response: Response) {
    expect(response.status).toBe(200);
    this.cookie = `${ACCOUNT_COOKIE}=${encodeURIComponent(setCookies(response).get(ACCOUNT_COOKIE)!)}`;
    this.id = verifyAccountSession(SECRET, setCookies(response).get(ACCOUNT_COOKIE), now)!.accountId;
  }
  get change() {
    return { device: this.device, routes: this.routes, known: this.made.stored, lookup: find };
  }
  on = () => turnOnLock(this.id, this.change);
  off = () => turnOffLock(this.change);
  sign = async (message?: string) => signWithPasskey(this.device, message ?? (await ask()), { known: null, lookup: find });
  stored = async () => (await store.get<StoredAccount>(`accounts/${this.id}`))!;
  signIn = async () => {
    let last!: Response;
    const result = await withBothKeys(await this.sign(), async (body) => answer<{ account: Account }>((last = await send(body)).clone()));
    this.entered(last);
    return result.account;
  };
  /** Signs `message` with this player's second key, opened as the browser would. */
  second = async (message: string) => {
    const proof = await this.sign(await ask());
    const key = (await this.stored()).keys!.find((k) => k.kind === "mldsa65")!;
    return signWithLock({ accountId: this.id, key: (key as { wrapped: WrappedKey }).wrapped }, proof.secret!, message);
  };
}

const pair = ({ message, signature }: PasskeySignature) => ({ message, signature });

describe("the second lock", () => {
  it("goes on in two prompts, signs in with both keys in one, and comes off in one", async () => {
    const lofi = await Player.join();
    lofi.device.prompts.get = 0;
    expect((await lofi.on()).account.secondLock).toBe(true);
    expect(lofi.device.prompts.get).toBe(2);
    expect(await lofi.stored()).toMatchObject({ needs: "both", keys: [{ kind: "passkey", publicKey: lofi.made.stored.publicKey }, { kind: "mldsa65", addedAtMs: now }] });

    lofi.device.prompts.get = 0;
    expect(await lofi.signIn()).toMatchObject({ id: lofi.id, secondLock: true });
    expect(lofi.device.prompts.get).toBe(1);
    const mine = await answer<{ account: Account }>(await me(request("GET", "/api/account/me", undefined, { cookie: lofi.cookie })));
    expect(mine.account.secondLock).toBe(true);

    lofi.device.prompts.get = 0;
    expect((await lofi.off()).account.secondLock).toBe(false);
    expect(lofi.device.prompts.get).toBe(1);
    expect(await lofi.stored()).toMatchObject({ needs: "passkey", keys: [{ kind: "passkey" }] });
    expect(await status(pair(await lofi.sign()))).toBe(200);
  });

  it("goes on an account from before the list of keys", async () => {
    const lofi = await Player.join();
    const { keys: _, needs: __, ...old } = await lofi.stored();
    await store.put(`accounts/${lofi.id}`, old);
    await lofi.on();
    expect(await lofi.stored()).toMatchObject({ ...old, needs: "both", keys: [{ kind: "passkey", publicKey: lofi.made.stored.publicKey }, { kind: "mldsa65" }] });
    await lofi.signIn();
  });

  it("never sends the passkey's secret, or the new key's seed", async () => {
    const lofi = await Player.join();
    const seeds: Uint8Array[] = [];
    const fromSeed = vi.spyOn(MLDSA65Keypair, "fromSeed").mockImplementation((seed) => (seeds.push(seed.slice()), MLDSA65Keypair.fromSecretKey(seed)));
    const secret = (await lofi.sign("x")).secret!.slice();
    await lofi.on();
    await lofi.signIn();
    fromSeed.mockRestore();
    expect(seeds.length).toBeGreaterThan(1);
    const everything = [...wire, JSON.stringify(await Promise.all(store.keys().map((key) => store.get(key))))].join("\n");
    for (const hidden of [secret, ...seeds]) for (const as of ["base64", "base64url", "hex"] as const) expect(everything).not.toContain(Buffer.from(hidden).toString(as).replace(/=+$/, ""));
    expect(everything).not.toContain("suiprivkey");
    expect(everything).not.toMatch(/"(secret|prf|seed)"/);
  });

  it("gives out the wrapped key only for a right, fresh passkey signature, and once for each", async () => {
    const lofi = await Player.join();
    const plain = await Player.join();
    await lofi.on();
    const proof = await lofi.sign();
    const locked = await send(pair(proof));
    expect(locked.status).toBe(401);
    expect(setCookies(locked).size).toBe(0);
    expect(await locked.json()).toMatchObject({ error: SECOND_KEY_NEEDED, secondLock: { accountId: lofi.id, key: { v: 1, credentialId: lofi.made.credentialId } } });
    // Without that signature, an account with the lock answers exactly like one without.
    const wrong = async (who: Player) => {
      const { message } = await who.sign();
      return (await send({ message, signature: (await who.sign()).signature })).text();
    };
    expect(await wrong(lofi)).toBe(await wrong(plain));
    expect(await (await send(pair(proof))).text()).not.toContain("sealed");
  });
});

describe("one key", () => {
  it("never signs in to an account that needs both", async () => {
    const lofi = await Player.join();
    const other = await Player.join();
    await lofi.on();
    await other.on();
    const unlocked = await Player.join();

    // Missing, or something else in its place.
    for (const secondSignature of [undefined, null, "", "AAAA", 7, [], {}]) expect(await status({ ...pair(await lofi.sign()), secondSignature })).toBe(401);

    // The passkey's own signature again, and the two swapped.
    const repeated = await lofi.sign();
    expect(await status({ ...pair(repeated), secondSignature: repeated.signature })).toBe(401);
    const swapped = await lofi.sign();
    expect(await status({ message: swapped.message, signature: await lofi.second(swapped.message), secondSignature: swapped.signature })).toBe(401);
    const twice = await lofi.second(swapped.message);
    expect(await status({ message: swapped.message, signature: twice, secondSignature: twice })).toBe(401);
    expect(await status({ message: swapped.message, signature: twice })).toBe(401);

    // Another account's second key, a new one, and another account's passkey.
    const theirs = await lofi.sign();
    expect(await status({ ...pair(theirs), secondSignature: await other.second(theirs.message) })).toBe(401);
    const made = await lofi.sign();
    const { signature: invented } = await MLDSA65Keypair.generate().signPersonalMessage(new TextEncoder().encode(made.message));
    expect(await status({ ...pair(made), secondSignature: invented })).toBe(401);
    const crossed = await other.sign();
    expect(await status({ ...pair(crossed), secondSignature: await lofi.second(crossed.message) })).toBe(401);

    // The right key over another message, and one byte off.
    const fresh = await lofi.sign();
    expect(await status({ ...pair(fresh), secondSignature: await lofi.second(await ask()) })).toBe(401);
    const bytes = Buffer.from(await lofi.second(fresh.message), "base64");
    bytes[100]! ^= 1;
    expect(await status({ ...pair(fresh), secondSignature: bytes.toString("base64") })).toBe(401);

    // A second key an account doesn't have is no help either.
    const extra = await unlocked.sign();
    expect(await status({ ...pair(extra), secondSignature: await lofi.second(extra.message) })).toBe(401);
  });

  it("can't be helped by an old message or a used one", async () => {
    const lofi = await Player.join();
    const before = await lofi.sign();
    expect(await status(pair(before))).toBe(200);
    await lofi.on();
    // Used before the lock went on.
    expect(await status(pair(before))).toBe(401);

    const proof = await lofi.sign();
    const both = { ...pair(proof), secondSignature: await lofi.second(proof.message) };
    expect(await status(pair(proof))).toBe(401);
    expect(await status(both)).toBe(200);
    expect(await status(both)).toBe(401);
    expect(await status(pair(proof))).toBe(401);

    // The pair first: its passkey signature is no use alone, even once the lock is off.
    const straight = await lofi.sign();
    expect(await status({ ...pair(straight), secondSignature: await lofi.second(straight.message) })).toBe(200);
    await lofi.off();
    expect(await status(pair(straight))).toBe(401);
    expect(await status(both)).toBe(401);
    await lofi.on();

    const late = await lofi.sign();
    const second = await lofi.second(late.message);
    now += 5 * 60_000 + 1;
    expect(await status({ ...pair(late), secondSignature: second })).toBe(401);
  });

  it("can't use what was signed to change the lock, or the other way round", async () => {
    const lofi = await Player.join();
    await lofi.on();
    const { message } = await lofi.routes.challenge({ action: "remove" });
    const proof = await lofi.sign(message);
    expect(await status({ ...pair(proof), secondSignature: await lofi.second(message) })).toBe(401);
    const login = await lofi.sign();
    await expect(lofi.routes.change({ ...pair(login), secondSignature: await lofi.second(login.message) })).rejects.toMatchObject({ status: 401 });
    expect((await lofi.stored()).needs).toBe("both");
  });

  it("isn't enough whatever the stored account looks like", () => {
    const wrapped: WrappedKey = { v: 1, credentialId: "A".repeat(22), iv: "A".repeat(16), sealed: "A".repeat(64) };
    const base: StoredAccount = { id: "abcdefghijklmnopqrstuvwx", provider: "passkey", sub: "0x1", email: null, name: "x", picture: null, createdAtMs: 1 };
    const lock = { kind: "mldsa65" as const, publicKey: "second", addedAtMs: 1, wrapped };
    const passkey: ProvenKey = { kind: "passkey", publicKey: "first", address: "0x1" };
    const second: ProvenKey = { kind: "mldsa65", publicKey: "second", address: "0x2" };
    const opens = (account: Partial<StoredAccount>, proof: Proof) => {
      try {
        return openSession({ sessionSecret: SECRET }, { ...base, ...account }, proof, ORIGIN, now).startsWith("bo_account=");
      } catch (error) {
        expect(error).toMatchObject({ status: 401 });
        return false;
      }
    };
    const both = { needs: "both" as const, keys: [lock] };
    expect(opens({}, { keys: [passkey] })).toBe(true);
    expect(opens({ needs: "passkey" }, { keys: [passkey] })).toBe(true);
    expect(opens(both, { keys: [passkey, second] })).toBe(true);
    // Every other list of up to three keys.
    const others: ProvenKey[] = [passkey, second, { ...second, publicKey: "other" }, { ...passkey, address: "0x9" }, { ...passkey, kind: "mldsa65" }, { ...second, kind: "passkey", address: "0x1" }];
    const lists = [[], ...others.map((a) => [a]), ...others.flatMap((a) => others.map((b) => [a, b])), ...others.flatMap((a) => others.flatMap((b) => others.map((c) => [a, b, c])))];
    const right = (list: ProvenKey[]) => list.length === 2 && list[0]!.kind === "passkey" && list[0]!.address === "0x1" && list[1]!.kind === "mldsa65" && list[1]!.publicKey === "second";
    for (const keys of lists) expect(opens(both, { keys })).toBe(right(keys));
    // Half-written, or from a version after this one: more is needed, never less.
    for (const odd of [{ needs: "both" }, { keys: [lock] }, { needs: "passkey", keys: [lock] }, { needs: "three", keys: [lock] }, { needs: "three" }, { needs: null, keys: [lock] }] as Partial<StoredAccount>[]) expect(opens(odd, { keys: [passkey] })).toBe(false);
    // Google's word opens a Google account, its own, and nothing with a lock.
    expect(opens({ provider: "google", sub: "7" }, { google: "7" })).toBe(true);
    for (const [account, proof] of [[{ provider: "google", sub: "7" }, { google: "8" }], [{ provider: "google", sub: "7", ...both }, { google: "7" }], [both, { google: "0x1" }], [{}, { google: "0x1" }], [{ provider: "google", sub: "0x1" }, { keys: [passkey] }]] as [Partial<StoredAccount>, Proof][]) expect(opens(account, proof)).toBe(false);
  });

  it("has no other way to a session: one function makes them all", () => {
    const src = fileURLToPath(new URL("../../../", import.meta.url));
    const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx?$/.test(file) && !file.includes("__tests__"));
    const using = (word: string) => files.filter((file) => readFileSync(src + file, "utf8").includes(word)).sort();
    for (const maker of ["signAccountSession", "accountSessionCookie"]) expect(using(maker)).toEqual(["server/accounts/open-session.ts", "server/accounts/session.ts"]);
    expect(using("openSession(")).toEqual(["app/api/account/google/callback/route.ts", "app/api/account/google/start/route.ts", "app/api/account/passkey/route.ts", "app/api/account/second-lock/route.ts", "server/accounts/open-session.ts"]);
    expect(using("accountSessionOf(")).toEqual(["server/accounts/deps.ts", "server/accounts/session.ts"]);
    // And a stored account is only written whole when it's new.
    expect(using("put(accountKey(")).toEqual(["server/accounts/accounts.ts"]);
    expect(readFileSync(`${src}server/accounts/accounts.ts`, "utf8").split("put(accountKey(")).toHaveLength(2);
  });
});

describe("changing the lock", () => {
  /** What the browser sends to turn it on, by hand. */
  async function parts(lofi: Player) {
    const secret = (await lofi.sign("x")).secret!;
    const seed = crypto.getRandomValues(new Uint8Array(32));
    const key = MLDSA65Keypair.fromSeed(seed);
    const wrapped = await wrapSeed(seed, secret, lofi.id, lofi.made.credentialId!);
    const { message } = await lofi.routes.challenge({ action: "add", commitment: await lockCommitment(key.getPublicKey().toBase64(), wrapped) });
    const second = async (text = message, by = key) => (await by.signPersonalMessage(new TextEncoder().encode(text))).signature;
    return { key, wrapped, message, second, passkey: async (text = message) => (await lofi.sign(text)).signature };
  }

  it("takes a fresh signature by the passkey and one by the new key, for that key and that copy", async () => {
    const lofi = await Player.join();
    const other = await Player.join();
    const p = await parts(lofi);
    const good = { message: p.message, signature: await p.passkey(), secondSignature: await p.second(), wrapped: p.wrapped };
    const flipped = { ...p.wrapped, sealed: `${p.wrapped.sealed[0] === "A" ? "B" : "A"}${p.wrapped.sealed.slice(1)}` };
    const login = await ask();
    for (const bad of [
      { ...good, secondSignature: undefined },
      { ...good, signature: undefined },
      { ...good, secondSignature: good.signature },
      { ...good, signature: good.secondSignature },
      { ...good, signature: (await other.sign(p.message)).signature },
      { ...good, message: p.message.replace(lofi.id, other.id) },
      { ...good, message: p.message.replace("Add a second lock to", "Remove the second lock from") },
      { ...good, message: login, signature: (await lofi.sign(login)).signature, secondSignature: await p.second(login) },
    ]) await expect(lofi.routes.change(bad as never)).rejects.toMatchObject({ status: 401 });
    // Each of these uses its message up, so each needs its own.
    for (const change of [
      async (q: Awaited<ReturnType<typeof parts>>) => ({ secondSignature: await q.second(q.message, MLDSA65Keypair.generate()), wrapped: q.wrapped }),
      async (q: Awaited<ReturnType<typeof parts>>) => ({ secondSignature: await q.second(), wrapped: { ...q.wrapped, sealed: flipped.sealed } }),
      async (q: Awaited<ReturnType<typeof parts>>) => ({ secondSignature: await q.second(), wrapped: { ...q.wrapped, credentialId: other.made.credentialId! } }),
    ]) {
      const q = await parts(lofi);
      await expect(lofi.routes.change({ message: q.message, signature: await q.passkey(), ...(await change(q)) })).rejects.toMatchObject({ status: 401 });
    }
    // Someone else's session, and none.
    const q = await parts(lofi);
    const sent = { message: q.message, signature: await q.passkey(), secondSignature: await q.second(), wrapped: q.wrapped };
    expect((await post(changeLock, "/api/account/second-lock", sent)).status).toBe(401);
    expect((await post(changeLock, "/api/account/second-lock", sent, lofi.cookie, { origin: "https://evil.example" })).status).toBe(403);
    await expect(other.routes.change(sent)).rejects.toMatchObject({ status: 401 });
    expect(await lofi.stored()).toMatchObject({ needs: "passkey" });
    expect((await other.stored()).needs).toBe("passkey");

    const last = await parts(lofi);
    const right = { message: last.message, signature: await last.passkey(), secondSignature: await last.second(), wrapped: last.wrapped };
    for (const wrapped of [undefined, null, { ...last.wrapped, v: 2 }, { ...last.wrapped, iv: "short" }, { ...last.wrapped, sealed: `${last.wrapped.sealed}AAAA` }]) {
      const r = await parts(lofi);
      await expect(lofi.routes.change({ message: r.message, signature: await r.passkey(), secondSignature: await r.second(), wrapped } as never)).rejects.toMatchObject({ status: 400 });
    }
    expect((await lofi.routes.change(right)).account.secondLock).toBe(true);
    await expect(lofi.routes.change(right)).rejects.toMatchObject({ status: 401 });
    // It can't be replaced without turning it off first.
    await expect(lofi.on()).rejects.toMatchObject({ status: 409 });
  });

  it("takes both keys to turn off", async () => {
    const lofi = await Player.join();
    const other = await Player.join();
    await lofi.on();
    await other.on();
    const remove = async (second: (message: string) => Promise<string | undefined>) => {
      const { message } = await lofi.routes.challenge({ action: "remove" });
      return lofi.routes.change({ ...pair(await lofi.sign(message)), secondSignature: await second(message) });
    };
    await expect(remove(async () => undefined)).rejects.toMatchObject({ status: 401, code: SECOND_KEY_NEEDED });
    await expect(remove(other.second)).rejects.toMatchObject({ status: 401 });
    await expect(remove(async () => lofi.second(await ask()))).rejects.toMatchObject({ status: 401 });
    expect((await lofi.stored()).needs).toBe("both");
    expect((await lofi.off()).account.secondLock).toBe(false);
    await expect(lofi.off()).rejects.toMatchObject({ status: 409 });
  });

  it("is only offered where it's switched on, but one that's on keeps working and comes off", async () => {
    const lofi = await Player.join();
    const kit = await Player.join();
    await lofi.on();
    const p = await parts(kit);
    vi.stubEnv("SECOND_LOCK", "off");
    await expect(kit.on()).rejects.toMatchObject({ status: 404 });
    await expect(kit.routes.change({ message: p.message, signature: await p.passkey(), secondSignature: await p.second(), wrapped: p.wrapped })).rejects.toMatchObject({ status: 404 });
    expect(await answer(await me(request("GET", "/api/account/me")))).toMatchObject({ secondLock: false });
    expect(await status(pair(await lofi.sign()))).toBe(401);
    await lofi.signIn();
    expect((await lofi.off()).account.secondLock).toBe(false);
  });

  it("ends the sessions opened with one key, and not the one that turned it on", async () => {
    const lofi = await Player.join();
    const elsewhere = lofi.cookie;
    const who = async (cookie: string) => (await answer<{ account: Account | null }>(await me(request("GET", "/api/account/me", undefined, { cookie })))).account?.id ?? null;
    now += 1_000;
    expect(await who(elsewhere)).toBe(lofi.id);
    await lofi.on();
    expect(await who(elsewhere)).toBeNull();
    expect((await rename(request("PATCH", "/api/account/me", { name: "Tashi" }, { cookie: elsewhere }))).status).toBe(401);
    expect(await who(lofi.cookie)).toBe(lofi.id);
    await lofi.off();
    expect(await who(lofi.cookie)).toBe(lofi.id);
  });

  it("isn't for a Google account", async () => {
    const lofi = await Player.join();
    await store.put(`accounts/${lofi.id}`, { ...(await lofi.stored()), provider: "google" });
    await expect(lofi.on()).rejects.toMatchObject({ status: 409 });
  });

  it("isn't undone by something else being saved", async () => {
    const lofi = await Player.join();
    // The rename reads the account, and the lock goes on before it writes.
    const update = store.update.bind(store);
    let raced = false;
    store.update = async (key, change) => {
      if (!raced) {
        raced = true;
        await lofi.on();
      }
      return update(key, change);
    };
    expect((await rename(request("PATCH", "/api/account/me", { name: "Tashi" }, { cookie: lofi.cookie }))).status).toBe(200);
    expect(await lofi.stored()).toMatchObject({ name: "Tashi", needs: "both" });
  });
});

describe("a device", () => {
  it("that gives no secret isn't given a lock, and says what to do on an account that has one", async () => {
    const lofi = await Player.join();
    lofi.device.prf = false;
    await expect(lofi.on()).rejects.toMatchObject({ problem: "no-lock" });
    expect((await lofi.stored()).needs).toBe("passkey");
    lofi.device.prf = true;
    await lofi.on();
    lofi.device.prf = false;
    await expect(lofi.signIn()).rejects.toMatchObject({ problem: "locked-here", message: expect.stringContaining("turn the second lock off") });
    await expect(lofi.off()).rejects.toMatchObject({ problem: "locked-here" });
    lofi.device.prf = true;
    await lofi.signIn();
  });

  it("whose secret changes never gets as far as a lock", async () => {
    const lofi = await Player.join();
    lofi.device.prf = "unsteady";
    await expect(lofi.on()).rejects.toMatchObject({ problem: "wont-open" });
    lofi.device.prf = true;
    lofi.device.failNext = "NotAllowedError";
    await expect(lofi.on()).rejects.toMatchObject({ problem: "cancelled" });
    expect((await lofi.stored()).needs).toBe("passkey");
  });
});

describe("a wrapped key", () => {
  const seed = new Uint8Array(32).fill(7);
  const secret = new Uint8Array(32).fill(9);
  const credentialId = Buffer.alloc(16, 1).toString("base64url");

  it("opens with its own secret, account and passkey, and with nothing changed", async () => {
    const wrapped = await wrapSeed(seed, secret, "account-one", credentialId);
    expect((await openKey(wrapped, secret, "account-one")).getPublicKey().toBase64()).toBe(MLDSA65Keypair.fromSeed(seed).getPublicKey().toBase64());
    expect((await wrapSeed(seed, secret, "account-one", credentialId)).sealed).not.toBe(wrapped.sealed);
    const flip = (text: string, bit: number) => {
      const bytes = Buffer.from(text, "base64url");
      bytes[bit >> 3]! ^= 1 << (bit & 7);
      return bytes.toString("base64url");
    };
    const shut = (change: Partial<WrappedKey>, by = secret, account = "account-one") => expect(openKey({ ...wrapped, ...change }, by, account)).rejects.toMatchObject({ problem: "wont-open" });
    for (let bit = 0; bit < 48 * 8; bit += 1) await shut({ sealed: flip(wrapped.sealed, bit) });
    for (let bit = 0; bit < 12 * 8; bit += 1) await shut({ iv: flip(wrapped.iv, bit) });
    await shut({ credentialId: flip(credentialId, 3) });
    await shut({ v: 2 as 1 });
    await shut({}, Uint8Array.from(secret, (b, i) => (i === 31 ? b ^ 1 : b)));
    await shut({}, secret, "account-two");
  });

  it("changed in the store, doesn't sign in", async () => {
    const lofi = await Player.join();
    await lofi.on();
    const account = await lofi.stored();
    const lock = account.keys![1] as { wrapped: LockedAnswer["key"] };
    lock.wrapped.sealed = `${lock.wrapped.sealed[0] === "A" ? "B" : "A"}${lock.wrapped.sealed.slice(1)}`;
    await store.put(`accounts/${lofi.id}`, account);
    await expect(lofi.signIn()).rejects.toMatchObject({ problem: "wont-open" });
  });
});

describe("changing a stored value", () => {
  it("asks Redis to swap only what it read, and looks again when it lost", async () => {
    const sent: unknown[][] = [];
    const results = ['{"n":1}', 0, '{"n":5}', 1];
    const redis = new RedisStore({ url: "https://kv.example", token: "t", namespace: "ns", fetch: (async (_url: string, init: RequestInit) => (sent.push(JSON.parse(String(init.body)) as unknown[]), Response.json({ result: results[sent.length - 1] }))) as typeof fetch });
    expect(await redis.update<{ n: number }>("x", (now) => ({ n: now!.n + 1 }))).toEqual({ n: 6 });
    expect(sent.map((command) => [command[0], ...command.slice(2)])).toEqual([["GET"], ["EVAL", 1, "ns/x", '{"n":1}', '{"n":2}'], ["GET"], ["EVAL", 1, "ns/x", '{"n":5}', '{"n":6}']]);
  });
});
