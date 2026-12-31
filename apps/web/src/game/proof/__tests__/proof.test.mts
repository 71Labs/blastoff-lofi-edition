/** Proof of play, without a network: what's kept and recorded after a match, and what the check says. */
import { GET as proofRoute } from "@/app/api/proof/[id]/route";
import { GET as refereeRoute } from "@/app/api/proof/referee/route";
import { POST as finishRoute } from "@/app/api/matches/route";
import { POST as ticketRoute } from "@/app/api/matches/ticket/route";
import { setAccountDeps } from "@/server/accounts/deps";
import { JwksCache } from "@/server/accounts/google";
import { ACCOUNT_COOKIE, signAccountSession } from "@/server/accounts/session";
import { rowKey } from "@/server/leaderboard";
import { NotRecorded, refereeKey, type MatchToRecord, type Why } from "@/server/proof/referee";
import { getProofDeps, playerKey, recordDue, setProofDeps, type ProofDeps } from "@/server/proof/proofs";
import { MemoryStore } from "@/server/store";
import { SECRET, request } from "../../account/__tests__/helpers.mts";
import { playBattle } from "../../ranked/__tests__/play.mts";
import { RULES_VERSION } from "../../ranked/rules-version";
import type { ChainMatch } from "../chain";
import { ordinal, verifyMatch, type ProofAnswer } from "../verify";

const ANN = "a".repeat(24);
const ADDRESS = `0x${"5".repeat(64)}`;
let store: MemoryStore;
let now: number;
let sent: MatchToRecord[];
let trouble: Why | null;
let proofs: ProofDeps;
let quiet: { mockRestore(): void };

beforeEach(async () => {
  now = Date.UTC(2027, 0, 1);
  sent = [];
  trouble = null;
  store = new MemoryStore(() => now);
  await store.put(`accounts/${ANN}`, { id: ANN, provider: "passkey", sub: ADDRESS, suiAddress: ADDRESS, name: "Ann", named: true, email: "ann@example.com", picture: null, createdAtMs: 1 });
  setAccountDeps({ store, sessionSecret: SECRET, google: null, devGoogle: false, now: () => now, fetch, jwks: new JwksCache() });
  proofs = {
    store,
    now: () => now,
    referee: {
      address: refereeKey(SECRET).toSuiAddress(),
      health: async () => "ready",
      record: async (match) => {
        if (trouble) throw new NotRecorded(trouble, "no");
        sent.push(match);
        return `tx-${sent.length}`;
      },
    },
  };
  setProofDeps(proofs);
  quiet = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  setAccountDeps(null);
  setProofDeps(null);
  quiet.mockRestore();
});

const cookie = () => ({ cookie: `${ACCOUNT_COOKIE}=${signAccountSession(SECRET, ANN, now)}` });
const read = async (id: string) => (await proofRoute(request("GET", `/api/proof/${id}`), { params: Promise.resolve({ id }) })) as Response;
const answerOf = async (id: string) => (await (await read(id)).json()) as ProofAnswer;
const settled = (id: string, state: string) => vi.waitFor(async () => expect(((await store.get(`proofs/${id}`)) as { state: string } | null)?.state).toBe(state));

async function play() {
  const { ticket, seed } = (await (await ticketRoute(request("POST", "/api/matches/ticket", { mode: "battle", rules: RULES_VERSION }, cookie()))).json()) as { ticket: string; seed: number };
  const { loop, claim, sent: setup } = playBattle(seed, "snow-pups");
  now += 30 * 60_000;
  const body = { ticket, setup, inputs: Buffer.from(loop.inputs.toBytes()).toString("base64") };
  const finish = async () => (await (await finishRoute(request("POST", "/api/matches", body, cookie()))).json()) as { counted?: object; again?: boolean; proof: string };
  return { claim, finish, answer: await finish() };
}

/** The record the board would hold for what was sent. */
const onChain = ({ player: _, badgeTo: __, id: ___, ...match }: MatchToRecord, change: Partial<ChainMatch> = {}): ChainMatch => ({ ...match, referee: "0x1", recordedAtMs: 1, tx: "tx-1", ...change });

it("records a counted match once, and shows nothing about the player but their name", async () => {
  const { claim, finish, answer } = await play();
  expect(answer).toEqual({ counted: claim, proof: expect.stringMatching(/^[0-9a-f]{32}$/) });
  await settled(answer.proof, "recorded");
  expect(sent).toEqual([expect.objectContaining({ id: answer.proof, mode: "battle", player: playerKey(ANN), badgeTo: ADDRESS, ...claim })]);
  expect(await finish()).toEqual({ again: true, proof: answer.proof });
  await recordDue(proofs, answer.proof);
  expect(sent).toHaveLength(1);
  expect(await store.get("proof-queue")).toEqual([]);

  const text = await (await read(answer.proof)).text();
  expect(JSON.parse(text)).toMatchObject({ name: "Ann", state: "recorded", tx: "tx-1", ...claim });
  for (const secret of [ANN, ADDRESS, "ann@example.com", playerKey(ANN), rowKey(ANN)]) expect(text).not.toContain(secret);
});

it("answers the player whatever becomes of the proof, and catches up later", async () => {
  trouble = "gas";
  const first = await play();
  expect(first.answer.counted).toEqual(first.claim);
  await vi.waitFor(async () => expect(await store.get("proof-held")).toBe("gas"));
  // While it's held, nothing is tried.
  trouble = null;
  const second = await play();
  expect((await answerOf(first.answer.proof)).state).toBe("waiting");
  now += 6 * 60_000;
  await recordDue(proofs, second.answer.proof);
  await settled(first.answer.proof, "recorded");
  await settled(second.answer.proof, "recorded");
  expect(sent).toHaveLength(2);
});

it("waits longer each time Sui can't be reached, and gives up on a match the board refuses", async () => {
  trouble = "unreachable";
  const { answer } = await play();
  const entry = () => store.get<{ tries: number; state: string }>(`proofs/${answer.proof}`);
  await vi.waitFor(async () => expect((await entry())?.tries).toBe(1));
  await recordDue(proofs, answer.proof);
  expect((await entry())?.tries).toBe(1);
  now += 31_000;
  await recordDue(proofs, answer.proof);
  expect((await entry())?.tries).toBe(2);
  trouble = "refused";
  now += 61_000;
  await recordDue(proofs, answer.proof);
  expect((await entry())?.state).toBe("failed");
  expect(await store.get("proof-queue")).toEqual([]);
});

it("lets one server at a time record a match", async () => {
  trouble = "unreachable";
  const { answer } = await play();
  await vi.waitFor(async () => expect(await store.get(`proof-lock/${answer.proof}`)).toBeNull());
  trouble = null;
  now += 31_000;
  await Promise.all([1, 2, 3].map(() => recordDue(proofs, answer.proof)));
  expect(sent).toHaveLength(1);
});

it("is off without a real secret, and answers 404", async () => {
  setProofDeps(null);
  expect(getProofDeps()).toBeNull();
  expect((await read("0".repeat(32))).status).toBe(404);
  expect((await refereeRoute()).status).toBe(404);
  const { claim, answer } = await play();
  expect(answer).toEqual({ counted: claim });
});

it("says who the referee is, the same for one secret and different for another", async () => {
  const answer = await (await refereeRoute()).json();
  expect(answer).toEqual({ address: refereeKey(SECRET).toSuiAddress(), network: "testnet", state: "ready" });
  expect(refereeKey(`${SECRET}x`).toSuiAddress()).not.toBe(answer.address);
  expect((await read("nonsense")).status).toBe(404);
});

describe("checking a proof", () => {
  async function recorded() {
    const { answer } = await play();
    await settled(answer.proof, "recorded");
    return { match: await answerOf(answer.proof), record: onChain(sent[0]!) };
  }
  const results = async (match: ProofAnswer, record: ChainMatch | null | Error) => {
    const verdict = await verifyMatch(match, { readChain: async () => (record instanceof Error ? Promise.reject(record) : record) });
    return { is: verdict.is, ...Object.fromEntries(verdict.checks.map((check) => [check.key, check.is])) };
  };

  it("passes for the real one, and fails for anything changed", async () => {
    const { match, record } = await recorded();
    expect(await results(match, record)).toEqual({ is: "pass", sui: "pass", setup: "pass", inputs: "pass", replay: "pass" });

    const { setup, log } = match.bundle!;
    // Another button held near the end: it may not change who won, but the hash gives it away.
    const bytes = Buffer.from(log, "base64");
    bytes[bytes.length - 2]! ^= 1;
    expect(await results({ ...match, bundle: { setup, log: bytes.toString("base64") } }, record)).toMatchObject({ is: "fail", setup: "pass", inputs: "fail" });
    expect(await results({ ...match, bundle: { setup, log: "not base64!" } }, record)).toMatchObject({ is: "fail", inputs: "fail", replay: "fail" });
    expect(await results({ ...match, bundle: { setup: setup.replace("snow-pups", "nobody"), log } }, record)).toMatchObject({ is: "fail", setup: "fail", inputs: "pass", replay: "fail" });
    // The page and Sui agree on a result that the inputs don't earn.
    expect(await results({ ...match, knockouts: match.knockouts + 1 }, { ...record, knockouts: record.knockouts + 1 })).toMatchObject({ is: "fail", sui: "pass", inputs: "pass", replay: "fail" });
    expect(await results({ ...match, place: 3 - match.place }, record)).toMatchObject({ is: "fail", sui: "fail", replay: "pass" });
  });

  it("doesn't call it a fail, or a pass, when it couldn't look", async () => {
    const { match, record } = await recorded();
    expect(await results(match, new Error("offline"))).toEqual({ is: "unknown", sui: "unknown" });
    expect(await results(match, null)).toEqual({ is: "fail", sui: "fail" });
    expect(await results({ ...match, bundle: null }, record)).toEqual({ is: "unknown", sui: "pass", replay: "unknown" });
    expect(await results(match, { ...record, rules: RULES_VERSION + 1 })).toMatchObject({ is: "unknown", inputs: "pass", replay: "unknown" });
  });
});

it("writes places as people say them", () => {
  expect([1, 2, 3, 4, 11, 12, 13, 20].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "20th"]);
});
