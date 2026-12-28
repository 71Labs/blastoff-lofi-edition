/**
 * "Continue with Google" through its routes, with Google played by a mock: the redirect and its
 * cookies, the ID token's checks, the account it ends on, and what's refused.
 */
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { GET as callback } from "@/app/api/account/google/callback/route";
import { POST as start } from "@/app/api/account/google/start/route";
import { GET as me } from "@/app/api/account/me/route";
import { accountDepsFromEnv, setAccountDeps, type AccountDeps } from "@/server/accounts/deps";
import { GOOGLE_JWKS_URL, GOOGLE_TOKEN_URL, JwksCache, pkceChallenge } from "@/server/accounts/google";
import { ACCOUNT_COOKIE, accountReturnPath, signAccountSession, verifyAccountSession } from "@/server/accounts/session";
import { MemoryStore, NAMESPACE, RedisStore } from "@/server/store";
import { ORIGIN, SECRET, cookieHeader, request, setCookies } from "./helpers.mts";

const CLIENT_ID = "1234-test.apps.googleusercontent.com";
const T0 = Date.UTC(2026, 11, 28, 12);
const KID = "kid-1";
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const others = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...keys.publicKey.export({ format: "jwk" }), kid: KID, use: "sig" };

function jwt(claims: object, options: { key?: KeyObject; kid?: string; alg?: string } = {}): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const text = `${part({ alg: options.alg ?? "RS256", kid: options.kid ?? KID })}.${part(claims)}`;
  return `${text}.${sign("RSA-SHA256", Buffer.from(text), options.key ?? keys.privateKey).toString("base64url")}`;
}

const claims = (nonce: string, overrides: object = {}) => ({
  iss: "https://accounts.google.com",
  aud: CLIENT_ID,
  sub: "110169484474386276334",
  email: "Ada@Example.com",
  email_verified: true,
  name: "Ada Lovelace",
  nonce,
  iat: T0 / 1000,
  exp: T0 / 1000 + 3600,
  ...overrides,
});

let store: MemoryStore;
let tokenRequest: URLSearchParams | null;
let tokenFor: (nonce: string) => string;
let nonce = "";

const deps = (overrides: Partial<AccountDeps> = {}): AccountDeps => ({
  store,
  sessionSecret: SECRET,
  google: { clientId: CLIENT_ID, clientSecret: "shh" },
  devGoogle: false,
  now: () => T0,
  jwks: new JwksCache(),
  fetch: (async (url: string, init?: RequestInit) => {
    if (url === GOOGLE_JWKS_URL) return Response.json({ keys: [jwk] });
    if (url !== GOOGLE_TOKEN_URL) throw new Error(`unexpected fetch ${url}`);
    tokenRequest = new URLSearchParams(String(init?.body));
    return Response.json({ id_token: tokenFor(nonce) });
  }) as typeof fetch,
  ...overrides,
});

async function signIn(change: { state?: string; query?: string; cookies?: (all: Map<string, string>) => void } = {}) {
  const begun = await start(request("POST", "/api/account/google/start", { return: "/world" }));
  expect(begun.status).toBe(200);
  const cookies = setCookies(begun);
  nonce = cookies.get("bo_google_nonce")!;
  const state = change.state ?? cookies.get("bo_google_state")!;
  change.cookies?.(cookies);
  const { url } = (await begun.json()) as { url: string };
  const done = await callback(request("GET", `/api/account/google/callback?${change.query ?? `code=abc&state=${state}`}`, undefined, { cookie: cookieHeader(cookies) }));
  return { url: new URL(url), done, cookies };
}

const outcome = (response: Response) => new URL(response.headers.get("location")!).searchParams.get("account");

beforeEach(() => {
  store = new MemoryStore(() => T0);
  tokenRequest = null;
  tokenFor = (n) => jwt(claims(n));
  setAccountDeps(deps());
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  setAccountDeps(null);
  vi.restoreAllMocks();
});

describe("a Google sign-in", () => {
  it("goes to Google with PKCE, a state and a nonce, and comes back signed in", async () => {
    const { url, done, cookies } = await signIn();
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/account/google/callback`);
    expect(url.searchParams.get("code_challenge")).toBe(pkceChallenge(cookies.get("bo_google_verifier")!));
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("nonce")).toBe(nonce);
    expect(tokenRequest!.get("code_verifier")).toBe(cookies.get("bo_google_verifier"));

    expect(done.status).toBe(302);
    expect(done.headers.get("location")).toBe(`${ORIGIN}/world?account=ok`);
    const raw = done.headers.getSetCookie().find((line) => line.startsWith(`${ACCOUNT_COOKIE}=`))!;
    for (const flag of ["HttpOnly", "SameSite=Lax", "Secure", "Path=/", "Max-Age=2592000"]) expect(raw).toContain(flag);
    // The one-time cookies are cleared.
    expect(done.headers.getSetCookie().filter((line) => line.startsWith("bo_google_") && line.includes("Max-Age=0"))).toHaveLength(4);

    const session = setCookies(done).get(ACCOUNT_COOKIE)!;
    const who = await (await me(request("GET", "/api/account/me", undefined, { cookie: `${ACCOUNT_COOKIE}=${session}` }))).json();
    expect(who).toMatchObject({ google: true, passkey: true, account: { provider: "google", name: "Ada Lovelace", email: "ada@example.com" } });
  });

  it("finds an account from before, and leaves its other fields alone", async () => {
    const old = { id: "abcdefghijklmnopqrstuvwx", provider: "google", sub: "110169484474386276334", email: "ada@example.com", name: "Old name", picture: null, createdAtMs: 1, suiAddress: "0xabc", suiAddressAtMs: 2 };
    await store.put(`accounts/${old.id}`, old);
    await store.put(`accounts/by-google/${old.sub}`, { id: old.id });
    const { done } = await signIn();
    expect(verifyAccountSession(SECRET, setCookies(done).get(ACCOUNT_COOKIE), T0)?.accountId).toBe(old.id);
    expect(await store.get(`accounts/${old.id}`)).toEqual({ ...old, name: "Ada Lovelace" });
  });

  const refused: [string, () => Promise<{ done: Response }>, string][] = [
    ["a state that isn't ours", () => signIn({ state: "someone-elses" }), "expired"],
    ["no state cookie", () => signIn({ cookies: (all) => all.delete("bo_google_state") }), "expired"],
    ["the player saying no", async () => {
      const begun = setCookies(await start(request("POST", "/api/account/google/start", {})));
      return { done: await callback(request("GET", `/api/account/google/callback?error=access_denied&state=${begun.get("bo_google_state")}`, undefined, { cookie: cookieHeader(begun) })) };
    }, "denied"],
  ];
  const badToken = (name: string, token: (n: string) => string) => refused.push([name, () => ((tokenFor = token), signIn()), "failed"]);
  badToken("another nonce", () => jwt(claims("another")));
  badToken("another app's token", (n) => jwt(claims(n, { aud: "other.apps.googleusercontent.com" })));
  badToken("another issuer", (n) => jwt(claims(n, { iss: "https://evil.example" })));
  badToken("an expired token", (n) => jwt(claims(n, { exp: T0 / 1000 - 61 })));
  badToken("a token from the future", (n) => jwt(claims(n, { iat: T0 / 1000 + 120 })));
  badToken("an unverified email", (n) => jwt(claims(n, { email_verified: false })));
  badToken("a signature by another key", (n) => jwt(claims(n), { key: others.privateKey }));
  badToken("an unknown key", (n) => jwt(claims(n), { kid: "kid-2" }));
  badToken("alg none", (n) => jwt(claims(n), { alg: "none" }));
  badToken("a changed payload", (n) => {
    const [head, , signature] = jwt(claims(n)).split(".");
    return `${head}.${Buffer.from(JSON.stringify(claims(n, { sub: "1" }))).toString("base64url")}.${signature}`;
  });

  it.each(refused)("refuses %s", async (_, run, expected) => {
    const { done } = await run();
    expect(outcome(done)).toBe(expected);
    expect(setCookies(done).has(ACCOUNT_COOKIE)).toBe(false);
    expect(store.keys().filter((key) => key.startsWith("accounts/"))).toEqual([]);
  });

  it("only starts from this site, and only comes back to it", async () => {
    expect((await start(request("POST", "/api/account/google/start", {}, { origin: "https://evil.example" }))).status).toBe(403);
    expect((await start(request("POST", "/api/account/google/start", {}, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    for (const path of ["https://evil.example", "//evil.example", "/api/progress", "/world?x=1", 7]) expect(accountReturnPath(path)).toBe("/");
    expect(accountReturnPath("/play/royale")).toBe("/play/royale");
  });

  it("stops after too many tries", async () => {
    let status = 200;
    for (let i = 0; i < 61; i += 1) status = (await start(request("POST", "/api/account/google/start", {}))).status;
    expect(status).toBe(429);
    expect(store.keys().join()).not.toContain("198.51");
  });
});

describe("the session cookie", () => {
  const id = "abcdefghijklmnopqrstuvwx";
  const good = signAccountSession(SECRET, id, T0);

  it("is refused when it's tampered with, expired or signed with another secret", () => {
    expect(verifyAccountSession(SECRET, good, T0)?.accountId).toBe(id);
    const [payload, mac] = good.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ v: 1, sub: "zzzzzzzzzzzzzzzzzzzzzzzz", exp: 9e9 })).toString("base64url");
    for (const bad of [`${forged}.${mac}`, `${payload}.${mac.slice(0, -2)}AA`, payload, `${payload}.`, "", `${good}.x`]) expect(verifyAccountSession(SECRET, bad, T0)).toBeNull();
    expect(verifyAccountSession(SECRET, good, T0 + 31 * 86_400_000)).toBeNull();
    expect(verifyAccountSession(`${SECRET}!`, good, T0)).toBeNull();
    expect(verifyAccountSession(null, good, T0)).toBeNull();
  });
});

describe("the environment", () => {
  const live = { VERCEL: "1", VERCEL_ENV: "production", ACCOUNT_SESSION_SECRET: SECRET, KV_REST_API_URL: "https://kv.example", KV_REST_API_TOKEN: "t", GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b" };

  it("closes sign-in in production without the secret or the store", async () => {
    expect(accountDepsFromEnv(live)).toMatchObject({ sessionSecret: SECRET, devGoogle: false });
    expect(accountDepsFromEnv({ ...live, ACCOUNT_SESSION_SECRET: "" }).sessionSecret).toBeNull();
    expect(accountDepsFromEnv({ ...live, ACCOUNT_SESSION_SECRET: "short" }).sessionSecret).toBeNull();
    expect(accountDepsFromEnv({ ...live, KV_REST_API_URL: "" }).store).toBeNull();
    expect(accountDepsFromEnv({ NODE_ENV: "production" })).toMatchObject({ store: null, sessionSecret: null, devGoogle: false });
    setAccountDeps(accountDepsFromEnv({ NODE_ENV: "production" }));
    expect(await (await me(request("GET", "/api/account/me"))).json()).toEqual({ account: null, google: false, passkey: false });
    expect((await start(request("POST", "/api/account/google/start", {}))).status).toBe(503);
  });

  it("never touches the real store from a dev server", () => {
    expect(accountDepsFromEnv({ ...live, VERCEL: undefined, NODE_ENV: "development" }).store).toBeInstanceOf(MemoryStore);
  });

  it("keeps everything under the prefix production has always had", async () => {
    const sent: unknown[] = [];
    const redis = new RedisStore({ url: "https://kv.example/", token: "t", namespace: NAMESPACE, fetch: (async (_url: string, init: RequestInit) => (sent.push(JSON.parse(String(init.body))), Response.json({ result: null }))) as typeof fetch });
    await redis.get("accounts/by-google/1");
    await redis.putIfAbsent("a/b", { x: 1 }, { ttlSeconds: 5 });
    expect(sent).toEqual([["GET", "mainnet-94bb2ec96ef3/accounts/by-google/1"], ["SET", "mainnet-94bb2ec96ef3/a/b", '{"x":1}', "NX", "EX", 5]]);
  });
});
