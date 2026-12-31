/** The Thaw's route: test networks only, one deposit an account, and what it says when a network is quiet. */
import { readFileSync, readdirSync } from "node:fs";
import { DELETE, GET, PUT } from "@/app/api/thaw/route";
import { accountDepsFromEnv, setAccountDeps } from "@/server/accounts/deps";
import { ACCOUNT_COOKIE, signAccountSession } from "@/server/accounts/session";
import { testDepositAddress } from "@/server/bitcoin/deposit-address";
import { setHashiReader, type HashiReader, type HashiState } from "@/server/bitcoin/hashi";
import { MemoryStore } from "@/server/store";
import { thawPolicy } from "@/server/thaw-policy";
import { SECRET, cookieHeader, request } from "../../account/__tests__/helpers.mts";
import type { BitcoinSide, HashiSide, ThawAnswer } from "../answer";

const id = "1".repeat(32);
const WALLET = `0x${"12".repeat(32)}`;
const txid = "ab".repeat(32);
const DIGEST = "CeAjw2RJXTsLh5GSf4ffHeMX67Qa5F39XjPgHLCX5hLE";
const state: HashiState = {
  rules: { minSats: 100_000_000, withdrawMinSats: 100_000_000, feeSats: 100_000, confirmations: 6, delayMs: 600_000, paused: false },
  keys: { committee: Buffer.from("66074d25a751c4743342c90ad8ead9454daa00d9b9aed29bca321036d16c4b4d00", "hex"), guardian: Buffer.from("1b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f", "hex") },
};
let now = Date.UTC(2026, 11, 31, 12);
let store: MemoryStore;
let bitcoin: BitcoinSide | "missing" | "down";
let hashi: (HashiSide & { digest: string | null }) | "down";
const told: unknown[][] = [];

const none = (digest: string | null = null) => ({ state: "none" as const, askedAtMs: null, readyAtMs: null, digest });
const cookie = () => cookieHeader(new Map([[ACCOUNT_COOKIE, signAccountSession(SECRET, id, now)]]));
const send = (handler: (r: Request) => Promise<Response>, method: string, body?: unknown, headers = {}) => handler(request(method, "/api/thaw", body, { cookie: cookie(), ...headers }));
const read = async () => (await (await send(GET, "GET")).json()) as ThawAnswer;

beforeEach(async () => {
  store = new MemoryStore(() => now);
  setAccountDeps({ ...accountDepsFromEnv({}), store, sessionSecret: SECRET, now: () => now });
  await store.put(`accounts/${id}`, { v: 1, id, provider: "passkey", sub: "s", name: "P", email: null, createdAtMs: now, updatedAtMs: now });
  await store.put(`wallets/${id}`, { address: WALLET, atMs: now, wears: true });
  bitcoin = { confirmations: 2, outputs: [{ vout: 1, sats: 150_000_000 }] };
  hashi = none();
  told.length = 0;
  const reader: HashiReader = {
    state: async () => state,
    bitcoin: async (...args) => {
      told.push(args);
      if (bitcoin === "down") throw new Error("down");
      return bitcoin;
    },
    deposit: async (owner, tx, outputs, digest) => {
      if (hashi === "down") throw new Error("down");
      return { ...hashi, digest: hashi.digest ?? digest };
    },
  };
  setHashiReader(reader);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  setAccountDeps(null);
  setHashiReader(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the Thaw's route", () => {
  it("gives Hashi's rules and the linked wallet's own address", async () => {
    expect(await read()).toEqual({ rules: state.rules, wallet: WALLET, address: testDepositAddress(state.keys, WALLET), deposit: null });
  });

  it("gives no address without a wallet, or when Hashi can't be read", async () => {
    await store.delete(`wallets/${id}`);
    expect(await read()).toMatchObject({ wallet: null, address: null });
    await store.put(`wallets/${id}`, { address: WALLET, atMs: now, wears: true });
    setHashiReader({ state: () => Promise.reject(new Error("down")), bitcoin: () => Promise.reject(new Error("down")), deposit: () => Promise.reject(new Error("down")) });
    expect(await read()).toEqual({ rules: null, wallet: WALLET, address: null, deposit: null });
  });

  it("follows a transaction that pays the address, asking about that address only", async () => {
    const answer = (await (await send(PUT, "PUT", { txid: ` ${txid.toUpperCase()} ` })).json()) as ThawAnswer;
    expect(answer.deposit).toEqual({ txid, owner: WALLET, bitcoin, hashi: { state: "none", askedAtMs: null, readyAtMs: null } });
    expect(told[0]).toEqual([txid, testDepositAddress(state.keys, WALLET)]);
    // A day later, on another device, with another wallet linked: the deposit is still the first wallet's.
    now += 24 * 3_600_000;
    await store.put(`wallets/${id}`, { address: `0x${"34".repeat(32)}`, atMs: now, wears: true });
    expect((await read()).deposit).toMatchObject({ txid, owner: WALLET });
  });

  it("refuses one that's malformed, unknown, or pays somewhere else", async () => {
    const code = async (body: unknown) => {
      const response = await send(PUT, "PUT", body);
      return [response.status, ((await response.json()) as { error: string }).error];
    };
    for (const bad of ["", "xyz", txid.slice(1), `${txid}0`, 7, "../../../etc"]) expect(await code({ txid: bad })).toEqual([400, "bad_request"]);
    expect(await code({ txid, digest: "no/such" })).toEqual([400, "bad_request"]);
    bitcoin = "missing";
    expect(await code({ txid })).toEqual([404, "not_found"]);
    bitcoin = { confirmations: 1, outputs: [] };
    expect(await code({ txid })).toEqual([422, "pays_elsewhere"]);
    bitcoin = "down";
    expect(await code({ txid })).toEqual([503, "chain_down"]);
    await store.delete(`wallets/${id}`);
    expect(await code({ txid })).toEqual([409, "no_wallet"]);
    expect((await read()).deposit).toBeNull();
  });

  it("remembers that Hashi was told, and gives Sui a few minutes to show it", async () => {
    await send(PUT, "PUT", { txid });
    expect(((await (await send(PUT, "PUT", { txid, digest: DIGEST })).json()) as ThawAnswer).deposit?.hashi?.state).toBe("asked");
    now += 3 * 60_000;
    expect((await read()).deposit?.hashi?.state).toBe("none");
    hashi = { state: "approved", askedAtMs: 1, readyAtMs: 2, digest: DIGEST };
    expect((await read()).deposit?.hashi).toEqual({ state: "approved", askedAtMs: 1, readyAtMs: 2 });
  });

  it("keeps a request it found by itself, for a tab that closed too soon", async () => {
    await send(PUT, "PUT", { txid });
    hashi = { state: "asked", askedAtMs: 1, readyAtMs: null, digest: DIGEST };
    await read();
    expect(await store.get(`thaw/${id}`)).toMatchObject({ digest: DIGEST });
  });

  it("says null for what it couldn't read, and never forgets the transaction", async () => {
    await send(PUT, "PUT", { txid });
    bitcoin = "down";
    hashi = "down";
    expect((await read()).deposit).toEqual({ txid, owner: WALLET, bitcoin: null, hashi: null });
    expect(((await (await send(DELETE, "DELETE")).json()) as ThawAnswer).deposit).toBeNull();
  });

  it("can be switched off in production, and answers our own pages only", async () => {
    expect((await send(PUT, "PUT", { txid }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await GET(request("GET", "/api/thaw"))).status).toBe(401);
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("HASHI_THAW", "off");
    for (const [handler, method] of [[GET, "GET"], [PUT, "PUT"], [DELETE, "DELETE"]] as const) expect((await send(handler, method)).status).toBe(404);
  });
});

describe("the test networks", () => {
  const root = new URL("../../../", import.meta.url);
  const files = ["server/bitcoin/hashi.ts", "server/bitcoin/thaw.ts", "server/bitcoin/deposit-address.ts", "app/api/thaw/route.ts", "app/thaw/page.tsx", ...readdirSync(new URL("game/thaw", root)).filter((name) => /\.tsx?$/.test(name)).map((name) => `game/thaw/${name}`)];

  it("are the only ones the Thaw's code can name", () => {
    expect(files.length).toBeGreaterThan(8);
    for (const file of files) {
      const code = readFileSync(new URL(file, root), "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
      expect({ file, found: /mainnet|bc1|blockstream\.info\/api|mempool\.space\/api/i.exec(code)?.[0] }).toEqual({ file, found: undefined });
    }
  });

  it("are the only place outside our own site the page may talk to", () => {
    const policy = thawPolicy("abc", false);
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src 'self' https://fullnode.testnet.sui.io;");
    expect(policy).toMatch(/script-src 'self' 'nonce-abc' 'sha256-[A-Za-z0-9+/=]{44}';/);
    expect(policy).not.toMatch(/unsafe-eval|script-src[^;]*unsafe-inline|\*/);
  });
});
