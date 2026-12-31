/** Storm Calls: the rules, two requests at once, settling, and what the route answers. */
import { GET, POST } from "@/app/api/calls/route";
import { GET as boardsRoute } from "@/app/api/leaderboard/route";
import { setAccountDeps } from "@/server/accounts/deps";
import { JwksCache } from "@/server/accounts/google";
import { ACCOUNT_COOKIE, signAccountSession } from "@/server/accounts/session";
import { CALLS_A_DAY, chanceFor, isRight, makeCall, payout, yourCalls, type Call, type Side } from "@/server/calls/calls";
import type { Chain, Listed, Quote } from "@/server/calls/chain";
import { Markets, STALE_MS, setMarkets, type Market } from "@/server/calls/markets";
import { MemoryStore } from "@/server/store";
import { SECRET, request } from "../../account/__tests__/helpers.mts";
import recorded from "./recorded-markets.json";

const ANN = "a".repeat(24);
const BO = "b".repeat(24);
const START = Date.UTC(2027, 0, 1, 12);
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

/** A chain with a one-minute market after another, line 50,000, that the test steers. */
class FakeChain implements Chain {
  price = 50_000;
  up = 0.5;
  asOfMs: number | null = null;
  down = false;
  settles = true;
  reads = { list: 0, quote: 0, band: 0, settlement: 0 };
  #market = (n: number): Listed => ({ id: id(n), expiryMs: n * 60_000, line: 50_000, tick: 0.01, paused: false });
  #answer<T>(what: keyof FakeChain["reads"], value: T): Promise<T> {
    this.reads[what] += 1;
    return this.down ? Promise.reject(new Error("no network")) : Promise.resolve(value);
  }
  list(): Promise<Listed[]> {
    const next = Math.floor(now / 60_000) + 1;
    return this.#answer("list", [this.#market(next), this.#market(next + 1), { ...this.#market(next + 2), line: null }]);
  }
  quote(): Promise<Quote> {
    return this.#answer("quote", { up: this.up, down: 1 - this.up, price: this.price, asOfMs: this.asOfMs ?? now - 500 });
  }
  band(): Promise<[number, number]> {
    return this.#answer("band", [0.15, 0.85]);
  }
  settlement(): Promise<number | null> {
    return this.#answer("settlement", this.settles ? this.price : null);
  }
}

let now: number;
let store: MemoryStore;
let chain: FakeChain;
let markets: Markets;
beforeEach(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  now = START + 5_000;
  store = new MemoryStore(() => now);
  chain = new FakeChain();
  markets = new Markets(chain, () => now);
  setMarkets(markets);
  for (const one of [ANN, BO]) await store.put(`accounts/${one}`, { id: one, provider: "passkey", sub: one, name: "Yeti", email: null, picture: null, createdAtMs: 1 });
  setAccountDeps({ store, sessionSecret: SECRET, google: null, devGoogle: false, now: () => now, fetch, jwks: new JwksCache() });
});
afterEach(() => {
  setAccountDeps(null);
  setMarkets(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const soonest = () => id(Math.floor(now / 60_000) + 1);
const call = (who: string, side: Side = "up", market = soonest()) => makeCall(store, markets, who, { market, side }, () => now);
const yours = (who = ANN) => yourCalls(store, markets, who, now);
const nextMinute = () => (now = (Math.floor(now / 60_000) + 1) * 60_000 + 5_000);
const cookie = (who: string) => ({ cookie: `${ACCOUNT_COOKIE}=${signAccountSession(SECRET, who, now)}` });

describe("the rules", () => {
  it("pays 10 over the chance, to the nearest point", () => {
    expect([0.62, 0.25, 0.5, 0.15, 0.85, 0.4].map(payout)).toEqual([16, 40, 20, 67, 12, 25]);
  });

  it("goes the protocol's way on the line: down", () => {
    expect(isRight("up", 50_000.01, 50_000.01)).toBe(false);
    expect(isRight("down", 50_000.01, 50_000.01)).toBe(true);
    // The protocol settles to a billionth of a dollar, and any part of one over the line is up.
    expect(isRight("up", 50_000.01, 50_000.010000001)).toBe(true);
    expect(isRight("down", 50_000.01, 50_000.010000001)).toBe(false);
  });

  it("closes 20 seconds before expiry, outside the protocol's own limits, and when it's paused", () => {
    const market: Market = { id: id(1), line: 1, expiryMs: 100_000, price: 1, up: 0.5, down: 0.5, asOfMs: 0, low: 0.15, high: 0.85, paused: false };
    expect(chanceFor(market, "up", 80_000)).toBe(0.5);
    expect(() => chanceFor(market, "up", 80_001)).toThrow(expect.objectContaining({ status: 409, code: "late" }));
    expect(chanceFor({ ...market, up: 0.85, down: 0.15 }, "down", 0)).toBe(0.15);
    for (const up of [0.8500001, 0.1499999, NaN]) expect(() => chanceFor({ ...market, up }, "up", 0)).toThrow(expect.objectContaining({ code: "decided" }));
    expect(() => chanceFor({ ...market, paused: true }, "up", 0)).toThrow(expect.objectContaining({ code: "closed" }));
    expect(() => chanceFor(null, "up", 0)).toThrow(expect.objectContaining({ code: "closed" }));
    expect(() => chanceFor("unpriced", "up", 0)).toThrow(expect.objectContaining({ status: 503 }));
  });

  it("takes the time after the chance is read, so a slow chain can't let a late call in", async () => {
    now = START + 39_000;
    const market = soonest();
    const quote = chain.quote.bind(chain);
    chain.quote = async () => ((now += 2_000), quote());
    await expect(call(ANN, "up", market)).rejects.toMatchObject({ code: "late" });
    expect((await yours()).left).toBe(CALLS_A_DAY);
  });
});

describe("making a call", () => {
  it("keeps the server's chance and time, and settles from the chain", async () => {
    chain.up = 0.25;
    const made = await call(ANN);
    expect(made).toMatchObject({ side: "up", chance: 0.25, pays: 40, line: 50_000, atMs: now, result: null });
    expect(await yours()).toMatchObject({ left: 19, points: 0, right: 0, place: null });
    chain.price = 50_000.5;
    nextMinute();
    expect(await yours()).toMatchObject({ left: 19, points: 40, right: 1, place: 1, calls: [{ result: { price: 50_000.5, right: true, points: 40 } }] });
  });

  it("gives nothing for a wrong one", async () => {
    await call(ANN, "up");
    nextMinute();
    const after = await yours();
    expect(after).toMatchObject({ points: 0, right: 0, place: null });
    expect(after.calls[0]!.result).toEqual({ price: 50_000, right: false, points: 0 });
  });

  it("takes one a market", async () => {
    await call(ANN, "up");
    await expect(call(ANN, "down")).rejects.toMatchObject({ code: "called" });
    await call(BO, "down");
    expect((await yours()).left).toBe(19);
  });

  it("refuses a market it doesn't know, one with no line yet and one that has expired", async () => {
    const next = Math.floor(now / 60_000) + 1;
    for (const market of [id(7), id(next + 2), id(next - 1)]) await expect(call(ANN, "up", market)).rejects.toMatchObject({ code: "closed" });
    expect((await yours()).left).toBe(20);
  });

  it("uses nothing up when there's no price, and can be tried again", async () => {
    await markets.read();
    chain.asOfMs = now - STALE_MS - 1;
    await expect(call(ANN)).rejects.toMatchObject({ status: 503, code: "no_price" });
    chain.asOfMs = null;
    await call(ANN);
    expect((await yours()).left).toBe(19);
  });

  it("asks again when the protocol skips a beat", async () => {
    await markets.read();
    const quote = chain.quote.bind(chain);
    let misses = 2;
    chain.quote = () => (misses-- > 0 ? Promise.reject(new Error("stale")) : quote());
    expect((await call(ANN)).chance).toBe(0.5);
  });

  it("stops at 20 a day and starts again at midnight UTC", async () => {
    for (let i = 0; i < CALLS_A_DAY; i += 1) {
      await call(ANN);
      nextMinute();
    }
    const market = soonest();
    await expect(call(ANN, "up", market)).rejects.toMatchObject({ code: "used_up" });
    // Refused for the day, not for the market.
    expect(await store.get(`calls-market/${ANN}/${market}`)).toBeNull();
    expect((await yours()).left).toBe(0);
    now = Date.UTC(2027, 0, 2, 0, 0, 5);
    expect(await yours()).toMatchObject({ left: 20, resetsMs: Date.UTC(2027, 0, 3) });
    await call(ANN);
    expect((await yours()).left).toBe(19);
  });

  it("settles yesterday's last call after midnight", async () => {
    now = Date.UTC(2027, 0, 1, 23, 59, 10);
    chain.up = 0.5;
    await call(ANN);
    chain.price = 50_001;
    now = Date.UTC(2027, 0, 3, 9);
    expect(await yours()).toMatchObject({ left: 20, points: 20, right: 1, calls: [] });
  });
});

describe("two at once", () => {
  it("can't call one market twice", async () => {
    const tries = await Promise.allSettled([call(ANN, "up"), call(ANN, "down"), call(ANN, "up")]);
    expect(tries.filter((one) => one.status === "fulfilled")).toHaveLength(1);
    expect((await yours()).left).toBe(19);
  });

  it("can't take a 21st call", async () => {
    for (let i = 0; i < CALLS_A_DAY - 1; i += 1) {
      await call(ANN);
      nextMinute();
    }
    const next = Math.floor(now / 60_000) + 1;
    const tries = await Promise.allSettled([call(ANN, "up", id(next)), call(ANN, "up", id(next + 1))]);
    expect(tries.filter((one) => one.status === "fulfilled")).toHaveLength(1);
    expect(store.keys().filter((key) => key.startsWith(`calls/${ANN}/`))).toHaveLength(CALLS_A_DAY);
  });

  it("can't be paid twice", async () => {
    await call(ANN);
    chain.price = 50_001;
    nextMinute();
    const seen = await Promise.all(Array.from({ length: 8 }, () => yours()));
    expect(new Set(seen.map((one) => one.points))).toEqual(new Set([20]));
    expect(await yours()).toMatchObject({ points: 20, right: 1 });
  });

  it("pays in full when settling was cut short", async () => {
    await call(ANN);
    nextMinute();
    chain.price = 50_001;
    const put = vi.spyOn(store, "put").mockRejectedValueOnce(new Error("store down"));
    await expect(yours()).rejects.toThrow("store down");
    put.mockRestore();
    expect(await yours()).toMatchObject({ points: 20, right: 1, calls: [{ result: { right: true } }] });
  });
});

describe("settling", () => {
  it("waits for the protocol, and through an outage", async () => {
    await call(ANN);
    chain.price = 50_001;
    chain.settles = false;
    nextMinute();
    expect((await yours()).calls[0]!.result).toBeNull();
    chain.down = true;
    now += 60_000;
    expect((await yours()).calls[0]!.result).toBeNull();
    chain.down = false;
    chain.settles = true;
    now += 60_000;
    expect((await yours()).points).toBe(20);
  });

  it("reads a market once for everyone and keeps it", async () => {
    await call(ANN);
    await call(BO);
    nextMinute();
    await yours();
    await yours(BO);
    setMarkets((markets = new Markets(chain, () => now)));
    await yours(BO);
    expect(chain.reads.settlement).toBe(1);
  });
});

describe("the markets", () => {
  it("costs a crowd one read every two seconds", async () => {
    await Promise.all(Array.from({ length: 50 }, () => markets.read()));
    expect(chain.reads).toMatchObject({ list: 1, quote: 2 });
    now += 1_000;
    await markets.read();
    expect(chain.reads).toMatchObject({ list: 1, quote: 2 });
    now += 1_500;
    await markets.read();
    expect(chain.reads.quote).toBe(4);
  });

  it("holds the last price for five seconds, then closes", async () => {
    expect((await markets.read()).state).toBe("live");
    chain.down = true;
    now += 3_000;
    expect((await markets.read()).state).toBe("live");
    now += 3_000;
    expect(await markets.read()).toEqual({ state: "unreachable", markets: [], last: null });
    chain.down = false;
    now += 3_000;
    expect((await markets.read()).state).toBe("live");
  });

  it("doesn't wait for a slow chain while it has a price to show", async () => {
    const patient = new Markets(chain, () => now, async () => undefined);
    await patient.read();
    chain.list = chain.quote = () => new Promise<never>(() => undefined);
    now += 3_500;
    expect((await patient.read()).state).toBe("live");
    now += 3_500;
    expect((await patient.read()).state).toBe("unreachable");
  });

  it("says so when it never reached the chain, and doesn't hammer it", async () => {
    chain.down = true;
    for (let i = 0; i < 10; i += 1) expect((await markets.read()).state).toBe("unreachable");
    expect(chain.reads.list).toBe(1);
  });

  it("shows only lines that are set, and how the last one went", async () => {
    const answer = await markets.read();
    expect(answer.markets.map((market) => market.expiryMs - now)).toEqual([55_000, 115_000]);
    chain.price = 50_002;
    nextMinute();
    expect((await markets.read()).last).toEqual({ id: answer.markets[0]!.id, line: 50_000, expiryMs: now - 5_000, price: 50_002 });
  });
});

describe("the route", () => {
  const get = (path = "", headers = {}) => GET(request("GET", `/api/calls${path}`, undefined, headers));
  const post = (body: unknown, headers = {}) => POST(request("POST", "/api/calls", body, headers));

  it("isn't there while the feature is off", async () => {
    vi.stubEnv("STORM_CALLS", "off");
    expect((await get()).status).toBe(404);
    expect((await get("?yours", cookie(ANN))).status).toBe(404);
    expect((await post({ market: soonest(), side: "up" }, cookie(ANN))).status).toBe(404);
    expect(chain.reads.list).toBe(0);
  });

  it("lets anyone watch, and only the signed in call", async () => {
    const answer = await get();
    expect(answer.headers.get("cache-control")).toContain("s-maxage=2");
    expect(await answer.json()).toMatchObject({ state: "live", markets: [{ line: 50_000, up: 0.5 }, {}] });
    expect((await get("?yours")).status).toBe(401);
    expect((await post({ market: soonest(), side: "up" })).status).toBe(401);
  });

  it("takes a side and a market, and nothing else a browser says", async () => {
    const answer = await post({ market: soonest(), side: "up", chance: 0.01, atMs: 0, pays: 9_999 }, cookie(ANN));
    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ call: { chance: 0.5, pays: 20, atMs: now }, yours: { left: 19 } });
    for (const body of [{}, { market: soonest(), side: "range" }, { market: "0x1", side: "up" }, { market: 7, side: "up" }]) expect((await post(body, cookie(BO))).status).toBe(400);
  });

  it("refuses another site, and too many", async () => {
    expect((await post({ market: soonest(), side: "up" }, { ...cookie(ANN), origin: "https://elsewhere.example" })).status).toBe(403);
    let status = 0;
    for (let i = 0; i < 61; i += 1) status = (await post({}, cookie(ANN))).status;
    expect(status).toBe(429);
  });

  it("answers while the chain is down, and so does the rest", async () => {
    chain.down = true;
    expect(await (await get()).json()).toMatchObject({ state: "unreachable", markets: [] });
    expect((await get("?yours", cookie(ANN))).status).toBe(200);
    expect((await post({ market: soonest(), side: "up" }, cookie(ANN))).status).toBe(503);
    expect((await boardsRoute()).status).toBe(200);
  });

  it("puts points on their own board", async () => {
    await call(ANN);
    await call(BO, "down");
    chain.price = 50_001;
    nextMinute();
    await get("?yours", cookie(ANN));
    await get("?yours", cookie(BO));
    const { boards } = (await (await boardsRoute()).json()) as { boards: Record<string, { tally: number[] }[]> };
    expect(boards.calls!.map((row) => row.tally)).toEqual([[20, 1]]);
    expect(boards.royale).toEqual([]);
  });
});

/** Read from Sui mainnet on 31 December 2026: what the API said, and each market's object afterwards. */
describe("a run of real markets", () => {
  it("settles every one the chain's way, whichever side was called", async () => {
    expect(recorded.markets.length).toBeGreaterThanOrEqual(15);
    for (const [i, real] of recorded.markets.entries()) {
      const played: Chain = {
        list: async () => [{ id: real.id, expiryMs: real.expiryMs, line: real.line, tick: 0.01, paused: false }],
        quote: async () => ({ ...real.quote, asOfMs: now - 500 }),
        band: async () => [recorded.band[0]!, recorded.band[1]!],
        settlement: async () => real.settlement,
      };
      const one = new Markets(played, () => now);
      now = real.quote.atMs;
      const before = [await yourCalls(store, one, ANN, now), await yourCalls(store, one, BO, now)];
      const made: Call[] = [];
      for (const [who, side] of [[ANN, "up"], [BO, "down"]] as const) made.push(await makeCall(store, one, who, { market: real.id, side }, () => now));
      now = real.expiryMs + 2_000;
      const after = [await yourCalls(store, one, ANN, now), await yourCalls(store, one, BO, now)];
      const earned = after.map((mine, k) => mine.points - before[k]!.points);
      expect(earned, `market ${i}`).toEqual(real.wentUp ? [made[0]!.pays, 0] : [0, made[1]!.pays]);
    }
  });
});
