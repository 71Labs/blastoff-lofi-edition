/** The leaderboard: what gets on it, in what order, under which name, and what the store is asked. */
import { campaign } from "@lofi/game-core";
import { GET as boardsRoute } from "@/app/api/leaderboard/route";
import { GET as mineRoute } from "@/app/api/leaderboard/me/route";
import { PATCH } from "@/app/api/account/me/route";
import { PUT } from "@/app/api/progress/route";
import { setAccountDeps } from "@/server/accounts/deps";
import { JwksCache } from "@/server/accounts/google";
import { ACCOUNT_COOKIE, signAccountSession } from "@/server/accounts/session";
import { BOARDS, BOARD_SIZE, scoreOf, tallyOf } from "@/server/leaderboard";
import { MODES as SERVER_MODES } from "@/server/progress";
import { MemoryStore, RedisStore } from "@/server/store";
import type { Board, BoardRow, Standing } from "../api";
import { MODES } from "../records";
import { islandTally } from "../standing";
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
let batches = 0;
const play = (id: string, mode: "royale" | "battle", played: number, wins: number, knockouts: number) =>
  PUT(request("PUT", "/api/progress", { batch: { id: `batch-${String(++batches).padStart(6, "0")}`, records: { [mode]: { played, wins, bestPlace: wins ? 1 : 2, knockouts } } } }, cookie(id)));
/** The boards as a visitor sees them, past the half minute an answer is kept. */
async function boards(): Promise<Record<Board, BoardRow[]>> {
  now += 31_000;
  return ((await (await boardsRoute()).json()) as { boards: Record<Board, BoardRow[]> }).boards;
}
const mine = async (id: string) => (await (await mineRoute(request("GET", "/api/leaderboard/me", undefined, cookie(id)))).json()) as { key: string; standings: Record<Board, Standing> };

describe("the leaderboard", () => {
  it("goes by wins, then knockouts, and adds up batches", async () => {
    await play(ANN, "royale", 3, 1, 9);
    await play(BO, "royale", 3, 2, 1);
    await play(CY, "royale", 2, 1, 4);
    await play(CY, "royale", 1, 0, 6);
    await play(ANN, "battle", 1, 1, 2);
    const { royale, battle, island } = await boards();
    expect(royale.map((row) => [row.place, row.tally])).toEqual([[1, [2, 1]], [2, [1, 10]], [3, [1, 9]]]);
    expect(battle.map((row) => row.tally)).toEqual([[1, 2]]);
    expect(island).toEqual([]);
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
    expect(last.standings).toEqual({ royale: { place: ids.length, tally: [0, 1] }, battle: null, island: null });
    expect(royale.some((row) => row.key === last.key)).toBe(false);
    const listed = royale[3]!;
    const owner = (await Promise.all(ids.map(mine))).filter((me) => me.key === listed.key);
    expect(owner.map((me) => me.standings.royale?.place)).toEqual([listed.place]);
    expect((await mineRoute(request("GET", "/api/leaderboard/me"))).status).toBe(401);
  });

  it("leaves out totals nobody could have played, but keeps them in the player's own records", async () => {
    await play(ANN, "royale", 900, 900, 900);
    await play(BO, "royale", 1, 1, 60);
    expect((await boards()).royale).toEqual([]);
    expect(await store.get(`progress/${ANN}`)).toMatchObject({ records: { royale: { wins: 900 } }, ranked: {} });
    // Thirty to start with, then one every half minute.
    await play(CY, "battle", 30, 30, 0);
    await play(CY, "battle", 5, 5, 0);
    expect((await boards()).battle[0]!.tally).toEqual([30, 0]);
    now += 10 * 60_000;
    await play(CY, "battle", 5, 5, 0);
    expect((await boards()).battle[0]!.tally).toEqual([35, 0]);
  });

  it("ranks the island by quests, then finds, and starting over keeps your place", async () => {
    const quest = { status: "complete" } as campaign.CampaignSaveV3["story"]["quests"][string];
    const save = (quests: number, beacons: string[], playSeconds: number) => ({ ...campaign.freshSave(), playSeconds, beacons, story: { ...campaign.freshSave().story, quests: Object.fromEntries(Array.from({ length: quests }, (_, i) => [`q${i}`, quest])) } });
    const send = (id: string, body: object) => PUT(request("PUT", "/api/progress", body, cookie(id)));
    await send(ANN, { island: save(2, ["b1"], 500) });
    await send(BO, { island: save(1, ["b1", "b2", "b3"], 900) });
    await send(CY, { island: save(0, [], 20) });
    expect((await boards()).island.map((row) => row.tally)).toEqual([[2, 1], [1, 3]]);
    await send(ANN, { island: save(0, [], 5), restarted: true, baseRev: 1 });
    expect((await boards()).island[0]!.tally).toEqual([2, 1]);
    expect(islandTally({ beacons: ["a", "a"], collected: Array.from({ length: 999 }, (_, i) => `c${i}`) })).toEqual([0, 200]);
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
    expect(BOARDS).toEqual([...MODES, "island"]);
    for (const tally of [[0, 0], [1, 0], [0, 999_999], [1_000_000, 42]] as [number, number][]) expect(tallyOf(scoreOf(tally))).toEqual(tally);
    expect(tallyOf(scoreOf([2, 5_000_000]))).toEqual([2, 999_999]);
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
