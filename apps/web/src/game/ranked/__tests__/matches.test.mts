/** Ranked matches through the routes: what counts, once, and everything that doesn't. */
import { POST as finishRoute } from "@/app/api/matches/route";
import { POST as ticketRoute } from "@/app/api/matches/ticket/route";
import { setAccountDeps } from "@/server/accounts/deps";
import { JwksCache } from "@/server/accounts/google";
import { ACCOUNT_COOKIE, signAccountSession } from "@/server/accounts/session";
import { readStandings } from "@/server/leaderboard";
import { MATCH_MAX_BYTES, TICKET_TTL_MS } from "@/server/matches";
import { MemoryStore } from "@/server/store";
import { SECRET, request } from "../../account/__tests__/helpers.mts";
import type { InputLog } from "../input-log";
import { RULES_VERSION } from "../rules-version";
import { playBattle, playRoyale } from "./play.mts";

const ANN = "a".repeat(24);
const BO = "b".repeat(24);
const LONG = 30 * 60_000;
let store: MemoryStore;
let now: number;

beforeEach(async () => {
  now = Date.UTC(2027, 0, 1);
  store = new MemoryStore(() => now);
  for (const id of [ANN, BO]) await store.put(`accounts/${id}`, { id, provider: "passkey", sub: id, name: id[0], email: null, picture: null, createdAtMs: 1 });
  setAccountDeps({ store, sessionSecret: SECRET, google: null, devGoogle: false, now: () => now, fetch, jwks: new JwksCache() });
});
afterEach(() => setAccountDeps(null));

const cookie = (id: string) => ({ cookie: `${ACCOUNT_COOKIE}=${signAccountSession(SECRET, id, now)}` });
const ask = (mode: string, id = ANN, rules: unknown = RULES_VERSION) => ticketRoute(request("POST", "/api/matches/ticket", { mode, rules }, cookie(id)));
const ticketFor = async (mode: string, id = ANN) => (await (await ask(mode, id)).json()) as { ticket: string; seed: number };
const finish = (body: object, id = ANN) => finishRoute(request("POST", "/api/matches", body, cookie(id)));
const base64 = (log: InputLog) => Buffer.from(log.toBytes()).toString("base64");

async function battle(id = ANN) {
  const { ticket, seed } = await ticketFor("battle", id);
  const { loop, claim, sent } = playBattle(seed, "snow-pups");
  return { claim, body: { ticket, setup: sent, inputs: base64(loop.inputs) } };
}

it("counts a 3v3 and a Royale by what the server finds, each once", async () => {
  const { claim, body } = await battle();
  const { ticket, seed } = await ticketFor("royale");
  const royale = playRoyale(seed, 2);
  now += LONG;
  // Whatever else is claimed goes unread.
  expect(await (await finish({ ...body, result: { place: 1, knockouts: 99 } })).json()).toEqual({ counted: claim });
  expect(await (await finish(body)).json()).toEqual({ again: true });
  const sent = { ticket, setup: { drop: 2 }, inputs: base64(royale.loop.inputs) };
  expect(sent.inputs.length).toBeLessThan(MATCH_MAX_BYTES / 2);
  expect(await (await finish(sent)).json()).toEqual({ counted: royale.claim });
  expect(await store.get(`progress/${ANN}`)).toMatchObject({
    verified: { battle: { played: 1, knockouts: claim.knockouts }, royale: { played: 1, bestPlace: royale.claim.place, knockouts: royale.claim.knockouts } },
  });
  const standings = await readStandings(store, ANN, ["royale", "battle"]);
  expect(standings.battle?.tally ?? [0, 0]).toEqual([claim.place === 1 ? 1 : 0, claim.knockouts]);
  expect(standings.royale?.tally ?? [0, 0]).toEqual([royale.claim.place === 1 ? 1 : 0, royale.claim.knockouts]);
});

it("turns down what wasn't played", async () => {
  const { body } = await battle();
  // Sooner than it takes to play.
  now += 5_000;
  expect((await finish(body)).status).toBe(422);
  now += LONG;
  // That one's spent.
  expect(await (await finish(body)).json()).toEqual({ again: true });

  const next = await battle();
  now += LONG;
  const refused = async (change: object, status: number, id = ANN) => {
    const answer = await finish({ ...next.body, ...change }, id);
    expect([change, answer.status]).toEqual([change, status]);
  };
  await refused({ ticket: `${next.body.ticket.slice(0, -2)}xx` }, 422);
  await refused({ ticket: undefined }, 422);
  await refused({}, 422, BO);
  expect(await readStandings(store, ANN, ["royale", "battle"])).toEqual({ royale: null, battle: null });

  for (const change of [
    { inputs: Buffer.from(next.body.inputs, "base64").subarray(0, 900).toString("base64") },
    { inputs: "////" },
    { inputs: 7 },
    { setup: { ...next.body.setup, lineup: ["lofi", "lofi", "lofi"] } },
    { setup: { ...next.body.setup, lineup: ["lofi", "pema", "nobody"] } },
    { setup: { ...next.body.setup, opponent: "nobody" } },
    { setup: { ...next.body.setup, strategy: {} } },
    { setup: null },
  ]) {
    const fresh = await ticketFor("battle");
    now += LONG;
    const answer = await finish({ ...next.body, ...change, ticket: fresh.ticket });
    expect([400, 422]).toContain(answer.status);
  }
  expect(await readStandings(store, ANN, ["royale", "battle"])).toEqual({ royale: null, battle: null });
});

it("lets a ticket go stale, and asks an old page to reload", async () => {
  const { body } = await battle();
  now += TICKET_TTL_MS + 1;
  expect((await finish(body)).status).toBe(422);
  expect((await ask("battle", ANN, RULES_VERSION - 1)).status).toBe(409);
  expect((await ask("chess")).status).toBe(400);
  expect((await ticketRoute(request("POST", "/api/matches/ticket", { mode: "battle", rules: RULES_VERSION }))).status).toBe(401);
  expect((await ticketRoute(request("POST", "/api/matches/ticket", { mode: "battle", rules: RULES_VERSION }, { ...cookie(ANN), origin: "https://evil.example" }))).status).toBe(403);
  expect((await finishRoute(request("POST", "/api/matches", {}, { ...cookie(ANN), origin: "https://evil.example" }))).status).toBe(403);
});

it("keeps a match that our side couldn't store, for another try", async () => {
  const { claim, body } = await battle();
  now += LONG;
  const put = store.put.bind(store);
  store.put = async () => Promise.reject(new Error("the store is down"));
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  expect((await finish(body)).status).toBe(500);
  quiet.mockRestore();
  store.put = put;
  expect(await (await finish(body)).json()).toEqual({ counted: claim });
});
