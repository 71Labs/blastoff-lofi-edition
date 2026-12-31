/** The leaderboard: what gets on it, in what order, under which name, and what the store is asked. */
import { GET as boardsRoute } from "@/app/api/leaderboard/route";
import { GET as mineRoute } from "@/app/api/leaderboard/me/route";
import { PATCH } from "@/app/api/account/me/route";
import { PUT } from "@/app/api/progress/route";
import { addVerified } from "@/server/progress";
import { setAccountDeps } from "@/server/accounts/deps";
import { JwksCache } from "@/server/accounts/google";
import { ACCOUNT_COOKIE, signAccountSession } from "@/server/accounts/session";
import { BOARDS, BOARD_SIZE, openBoards, scoreOf, tallyOf } from "@/server/leaderboard";
import { MODES as SERVER_MODES } from "@/server/progress";
import { settingsFromEnv } from "@/server/settings";
import { MemoryStore, RedisStore } from "@/server/store";
import type { Board, BoardRow, Standing } from "../api";
import { MODES } from "../records";
import { SECRET, request } from "./helpers.mts";

const ids = Array.from({ length: BOARD_SIZE + 5 }, (_, i) => `${String.fromCharCode(97 + i)}`.repeat(24));
const [ANN, BO, CY] = ids as [string, string, string];
let store: MemoryStore;
let now: number;

beforeEach(async () => {
  store = new MemoryStore(() => now);
  now = Date.UTC(2027, 0, 1);
  for (const id of ids) await store.put(`accounts/${id}`, { id, provider: "google", sub: id, name: `Real Name ${id[0]}`, email: `${id[0]}@example.com`, picture: null, createdAtMs: 1 });
  setAccountDeps({ store, sessionSecret: SECRET, google: null, devGoogle: false, now: () => now, fetch, jwks: new JwksCache() });
});
afterEach(() => setAccountDeps(null));

const cookie = (id: string) => ({ cookie: `${ACCOUNT_COOKIE}=${signAccountSession(SECRET, id, now)}` });
/** Matches the server has checked (server/matches.ts, tested in ranked/), a minute each. */
async function play(id: string, mode: "royale" | "battle", played: number, wins: number, knockouts: number): Promise<void> {
  for (let i = 0; i < played; i += 1) await addVerified(store, { id, createdAtMs: 1 }, mode, { place: i < wins ? 1 : 2, knockouts: i === 0 ? knockouts : 0 }, 60_000, now);
}
/** The boards as a visitor sees them, past the half minute an answer is kept. */
async function boards(): Promise<Record<Board, BoardRow[]>> {
  now += 31_000;
  return ((await (await boardsRoute()).json()) as { boards: Record<Board, BoardRow[]> }).boards;
}
const mine = async (id: string) => (await (await mineRoute(request("GET", "/api/leaderboard/me", undefined, cookie(id)))).json()) as { key: string; standings: Record<Board, Standing> };

describe("the leaderboard", () => {
  it("goes by wins, then knockouts, and adds up matches", async () => {
    await play(ANN, "royale", 3, 1, 9);
    await play(BO, "royale", 3, 2, 1);
    await play(CY, "royale", 2, 1, 4);
    await play(CY, "royale", 1, 0, 6);
    await play(ANN, "battle", 1, 1, 2);
    const { royale, battle } = await boards();
    expect(royale.map((row) => [row.place, row.tally])).toEqual([[1, [2, 1]], [2, [1, 10]], [3, [1, 9]]]);
    expect(battle.map((row) => row.tally)).toEqual([[1, 2]]);
  });

  it("shows a name only once its player has chosen one, and never an id or an email", async () => {
    await play(ANN, "royale", 1, 1, 3);
    expect((await boards()).royale[0]!.name).toBe("Yeti AAAA");
    await PATCH(request("PATCH", "/api/account/me", { name: "Snow Ann" }, cookie(ANN)));
    const all = await boards();
    expect(all.royale[0]!.name).toBe("Snow Ann");
    expect(JSON.stringify(all)).not.toMatch(/Real Name|example\.com|aaaaaaaa/);
  });

  it("tells a player where they are, listed or not", async () => {
    for (const [i, id] of ids.entries()) await play(id, "royale", 1, 0, ids.length - i > 19 ? 19 : ids.length - i);
    const { royale } = await boards();
    expect(royale).toHaveLength(BOARD_SIZE);
    const last = await mine(ids.at(-1)!);
    expect(last.standings).toEqual({ royale: { place: ids.length, tally: [0, 1] }, battle: null, calls: null });
    expect(royale.some((row) => row.key === last.key)).toBe(false);
    const listed = royale[3]!;
    const owner = (await Promise.all(ids.map(mine))).filter((me) => me.key === listed.key);
    expect(owner.map((me) => me.standings.royale?.place)).toEqual([listed.place]);
    expect((await mineRoute(request("GET", "/api/leaderboard/me"))).status).toBe(401);
  });

  it("takes nothing a browser says about itself", async () => {
    const batch = { id: "batch-0001", records: { royale: { played: 5, wins: 5, bestPlace: 1, knockouts: 50 } } };
    expect((await PUT(request("PUT", "/api/progress", { batch }, cookie(ANN)))).status).toBe(200);
    expect(await store.get(`progress/${ANN}`)).toMatchObject({ records: { royale: { wins: 5 } }, verified: {} });
    expect((await boards()).royale).toEqual([]);
  });

  it("doesn't take more play than an account has had time for", async () => {
    const young = { id: ANN, createdAtMs: now - 100_000 };
    await addVerified(store, young, "battle", { place: 1, knockouts: 0 }, 60_000, now);
    await expect(addVerified(store, young, "battle", { place: 1, knockouts: 0 }, 60_000, now)).rejects.toMatchObject({ status: 422 });
    expect((await boards()).battle[0]!.tally).toEqual([1, 0]);
  });

  it("is kept for half a minute, at the edge too", async () => {
    await play(ANN, "royale", 1, 1, 0);
    await boards();
    await play(BO, "royale", 2, 2, 0);
    const answer = await boardsRoute();
    expect(((await answer.json()) as { boards: Record<Board, BoardRow[]> }).boards.royale).toHaveLength(1);
    expect(answer.headers.get("cache-control")).toContain("s-maxage=30");
    expect((await boards()).royale).toHaveLength(2);
    setAccountDeps({ store: null, sessionSecret: null, google: null, devGoogle: false, now: () => now, fetch, jwks: new JwksCache() });
    expect(await (await boardsRoute()).json()).toEqual({ boards: null });
  });

  it("agrees with the browser about the modes, and packs two numbers in one", () => {
    expect(SERVER_MODES).toEqual(MODES);
    expect(BOARDS).toEqual([...MODES, "calls"]);
    for (const tally of [[0, 0], [1, 0], [0, 999_999], [1_000_000, 42]] as [number, number][]) expect(tallyOf(scoreOf(tally))).toEqual(tally);
    expect(tallyOf(scoreOf([2, 5_000_000]))).toEqual([2, 999_999]);
  });

  it("shows the calls board only where Storm Calls is on", () => {
    expect(openBoards(settingsFromEnv({ VERCEL: "1", STORM_CALLS: "off" }))).toEqual(["royale", "battle"]);
    expect(openBoards(settingsFromEnv({ VERCEL: "1", STORM_CALLS: "on" }))).toEqual(["royale", "battle", "calls"]);
  });

  it("asks Redis for the same things", async () => {
    const sent: unknown[] = [];
    const results = [{ result: 1 }, { result: ["b", "2000003", "a", 7] }, [{ result: 4 }, { result: "9" }], [{ result: null }, { result: null }], { result: ['{"n":1}', null] }];
    const redis = new RedisStore({ url: "https://kv.example", token: "t", namespace: "ns", fetch: (async (_url: string, init: RequestInit) => (sent.push(JSON.parse(String(init.body))), Response.json(results[sent.length - 1]))) as typeof fetch });
    await redis.raise("board/royale", "a", 7);
    expect(await redis.top("board/royale", 20)).toEqual([{ member: "b", score: 2_000_003 }, { member: "a", score: 7 }]);
    expect(await redis.placeOf("board/royale", "a")).toEqual({ place: 5, score: 9 });
    expect(await redis.placeOf("board/royale", "z")).toBeNull();
    expect(await redis.getMany(["x", "y"])).toEqual([{ n: 1 }, null]);
    expect(await redis.getMany([])).toEqual([]);
    expect(sent).toEqual([
      ["ZADD", "ns/board/royale", "GT", 7, "a"],
      ["ZREVRANGE", "ns/board/royale", 0, 19, "WITHSCORES"],
      [["ZREVRANK", "ns/board/royale", "a"], ["ZSCORE", "ns/board/royale", "a"]],
      [["ZREVRANK", "ns/board/royale", "z"], ["ZSCORE", "ns/board/royale", "z"]],
      ["MGET", "ns/x", "ns/y"],
    ]);
  });
});
