/**
 * Progress: which island an account keeps, records that add up from any number of devices, what
 * the route refuses, and a device keeping in step with it.
 */
import { campaign } from "@lofi/game-core";
import { GET, PUT } from "@/app/api/progress/route";
import { openSaveKey } from "@/game/open-world/open-save";
import { setAccountDeps } from "@/server/accounts/deps";
import { JwksCache } from "@/server/accounts/google";
import { ACCOUNT_COOKIE, signAccountSession } from "@/server/accounts/session";
import { PROGRESS_MAX_BYTES } from "@/server/progress";
import { MemoryStore } from "@/server/store";
import type { ProgressAnswer } from "../api";
import { ISLAND_KEY, planIsland, settleIsland } from "../island-sync";
import { afterSync, nextBatch, readRecords, withRoyale, writeRecords } from "../records";
import { memoryStorage } from "./fake-passkey.mts";
import { SECRET, request } from "./helpers.mts";

const ANN = "a".repeat(24);
const BO = "b".repeat(24);
let store: MemoryStore;

beforeEach(async () => {
  store = new MemoryStore();
  for (const id of [ANN, BO]) await store.put(`accounts/${id}`, { id, provider: "passkey", sub: "0x1", name: id[0], email: null, picture: null, createdAtMs: 1 });
  setAccountDeps({ store, sessionSecret: SECRET, google: null, devGoogle: false, now: Date.now, fetch, jwks: new JwksCache() });
});
afterEach(() => setAccountDeps(null));

const cookie = (id: string) => ({ cookie: `${ACCOUNT_COOKIE}=${signAccountSession(SECRET, id, Date.now())}` });
const get = async (id = ANN) => (await (await GET(request("GET", "/api/progress", undefined, cookie(id)))).json()) as ProgressAnswer & { island: campaign.CampaignSaveV3 | null };
const put = (body: unknown, id = ANN, headers = {}) => PUT(request("PUT", "/api/progress", body, { ...cookie(id), ...headers }));
const kept = async (body: unknown) => ((await (await put(body)).json()) as ProgressAnswer).kept;
const save = (playSeconds: number, more: Partial<campaign.CampaignSaveV3> = {}) => ({ ...campaign.freshSave(), playSeconds, ...more });

describe("the island an account keeps", () => {
  it("is the one further along, whichever comes last", async () => {
    expect(await kept({ island: save(600, { beacons: ["b1"] }) })).toBe("yours");
    expect(await kept({ island: save(60) })).toBe("account");
    // More time, less done.
    expect(await kept({ island: save(900) })).toBe("account");
    expect((await get()).island).toMatchObject({ playSeconds: 600, beacons: ["b1"] });
    expect(await kept({ island: save(500, { beacons: ["b1", "b2"] }) })).toBe("yours");
    // As far along: the newer one (you spent some scrap).
    expect(await kept({ island: save(500, { beacons: ["b1", "b2"], hp: 40 }) })).toBe("yours");
    expect((await get()).island?.hp).toBe(40);
  });

  it("starts over only from an up-to-date device, and keeps the old one aside", async () => {
    await put({ island: save(600) });
    const { islandRev } = await get();
    expect(await kept({ island: save(5), restarted: true, baseRev: islandRev - 1 })).toBe("account");
    expect(await kept({ island: save(5), restarted: true })).toBe("account");
    expect(await kept({ island: save(5), restarted: true, baseRev: islandRev })).toBe("yours");
    expect(await store.get(`progress/${ANN}`)).toMatchObject({ island: { playSeconds: 5 }, islandBefore: { playSeconds: 600 } });
  });

  it("isn't lost when two devices save at once", async () => {
    await Promise.all([put({ island: save(600) }), put({ island: save(60) }), put({ batch: { id: "batch-0001", records: { royale: { played: 1, wins: 0, bestPlace: 9, knockouts: 2 } } } })]);
    expect(await get()).toMatchObject({ island: { playSeconds: 600 }, records: { royale: { played: 1 } } });
    expect(store.keys().some((key) => key.startsWith("progress-lock/"))).toBe(false);
  });
});

describe("the route", () => {
  it("refuses what isn't progress, too much of it, and anyone else", async () => {
    const royale = (record: object, id = "batch-0001") => ({ batch: { id, records: { royale: record } } });
    for (const bad of [
      { island: { hello: 1 } },
      { island: { ...save(1), chapter: "ch9" } },
      { island: "x" },
      { baseRev: -1 },
      royale({ played: 1, wins: 2, bestPlace: 1, knockouts: 0 }),
      royale({ played: 1, wins: 0, bestPlace: 0, knockouts: 0 }),
      royale({ played: 1, wins: 1, bestPlace: 3, knockouts: 0 }),
      royale({ played: 1.5, wins: 0, bestPlace: 3, knockouts: 0 }),
      royale({ played: 1, wins: 0, bestPlace: 3, knockouts: 1e9 }),
      royale({ played: 1, wins: 0, bestPlace: 3, knockouts: 1 }, "x"),
      { batch: { id: "batch-0001", records: { chess: {} } } },
    ]) expect((await put(bad)).status).toBe(400);
    expect((await put({ island: save(1), pad: "x".repeat(PROGRESS_MAX_BYTES) })).status).toBe(413);
    expect((await put({}, ANN, { origin: "https://evil.example" })).status).toBe(403);
    expect((await PUT(request("PUT", "/api/progress", {}))).status).toBe(401);
    expect((await GET(request("GET", "/api/progress"))).status).toBe(401);
    expect((await put({}, "c".repeat(24))).status).toBe(401);
    expect(store.keys().some((key) => key.startsWith("progress/"))).toBe(false);
  });

  it("keeps only a save's own fields", async () => {
    await put({ island: { ...save(5), evil: "x", hp: 1e9, flags: ["ok", 7] } });
    const { island } = await get();
    expect(island).not.toHaveProperty("evil");
    expect(island!.hp).toBeLessThanOrEqual(campaign.freshSave().hp);
    expect(island!.flags).toEqual(["ok"]);
  });
});

/** A device: its storage, and the client's own sync steps against the real route. */
function device() {
  const storage = memoryStorage();
  const island = () => JSON.parse(storage.map.get(ISLAND_KEY) ?? "null") as campaign.CampaignSaveV3 | null;
  return {
    storage,
    island,
    play: (playSeconds: number, more = {}) => storage.map.set(ISLAND_KEY, JSON.stringify(save(playSeconds, more))),
    match: (place: number, knockouts: number, seed?: number) => writeRecords(storage, withRoyale(readRecords(storage), { place, knockouts, seed })),
    royale: () => readRecords(storage).total.royale,
    async sync(id = ANN, options: { playing?: boolean; lost?: boolean } = {}) {
      const plan = planIsland(storage, id);
      const records = nextBatch(readRecords(storage), () => crypto.randomUUID());
      writeRecords(storage, records);
      const answer = (plan.send || records.sending ? await (await put({ ...plan.send, ...(records.sending ? { batch: records.sending } : {}) }, id)).json() : await get(id)) as ProgressAnswer;
      if (options.lost) return answer;
      settleIsland(storage, id, plan, answer, options.playing ?? false);
      writeRecords(storage, afterSync(readRecords(storage), answer.records, records.sending?.id ?? null));
      return answer;
    },
  };
}

describe("a device", () => {
  it("keeps the same save the island writes", () => {
    expect(ISLAND_KEY).toBe(openSaveKey("local-playtest"));
  });

  it("carries the island to another, and back", async () => {
    const phone = device();
    const laptop = device();
    phone.play(600);
    await phone.sync();
    await laptop.sync();
    expect(laptop.island()?.playSeconds).toBe(600);
    // Nothing changed: nothing is sent, and nothing is written.
    expect(planIsland(laptop.storage, ANN).send).toBeNull();
    laptop.play(900);
    await laptop.sync();
    await phone.sync();
    expect(phone.island()?.playSeconds).toBe(900);
  });

  it("takes a further-along island over its own, but not while you're on it", async () => {
    const phone = device();
    const laptop = device();
    phone.play(600);
    await phone.sync();
    laptop.play(30);
    await laptop.sync(ANN, { playing: true });
    expect(laptop.island()?.playSeconds).toBe(30);
    await laptop.sync();
    expect(laptop.island()?.playSeconds).toBe(600);
  });

  it("restarts the chapter everywhere", async () => {
    const phone = device();
    const laptop = device();
    phone.play(600);
    await phone.sync();
    await laptop.sync();
    phone.play(3);
    expect((await phone.sync()).kept).toBe("yours");
    await laptop.sync();
    expect(laptop.island()?.playSeconds).toBe(3);
  });

  it("doesn't hand one player's island to the next", async () => {
    const shared = device();
    shared.play(600);
    await shared.sync(ANN);
    await shared.sync(BO);
    expect((await get(BO)).island).toBeNull();
    expect(shared.island()).toBeNull();
    await shared.sync(ANN);
    expect(shared.island()?.playSeconds).toBe(600);
  });

  it("adds up matches from every device, each once", async () => {
    const phone = device();
    const laptop = device();
    phone.match(4, 3, 11);
    phone.match(4, 3, 11);
    phone.match(1, 7, 12);
    expect(phone.royale()).toEqual({ played: 2, wins: 1, bestPlace: 1, knockouts: 10 });
    // The answer gets lost, and another match ends before the next try.
    await phone.sync(ANN, { lost: true });
    phone.match(9, 0, 13);
    await phone.sync();
    await phone.sync();
    laptop.match(2, 1, 14);
    await laptop.sync();
    await phone.sync();
    const all = { played: 4, wins: 1, bestPlace: 1, knockouts: 11 };
    expect(phone.royale()).toEqual(all);
    expect(laptop.royale()).toEqual(all);
    expect((await get()).records.royale).toEqual(all);
  });

  it("plays on when storage is off, or holds something else", () => {
    const broken = memoryStorage({ broken: true });
    expect(planIsland(broken, ANN).send).toBeNull();
    expect(readRecords(broken).total).toEqual({});
    const odd = device();
    odd.storage.map.set(ISLAND_KEY, "not a save");
    expect(planIsland(odd.storage, ANN).send).toBeNull();
    odd.match(0, 1);
    odd.match(3, -1);
    expect(odd.royale()).toBeUndefined();
  });
});
