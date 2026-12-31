/**
 * Proof of play (docs/PROOF.md): after a ranked match counts, it's written on a public board on
 * Sui's testnet, and what anyone needs to play it again is kept here. The player has had their answer
 * by then, and nothing here can take it back. Keys in the store:
 *
 *   proofs/<id>        how the match went, and where its record has got to
 *   proof-logs/<id>    its setup and input log
 *   proof-queue        the ids still to be recorded, oldest first
 *   proof-lock/<id>    one server at a time
 *   proof-held         why nothing can be recorded, for the few minutes until the next try
 *
 * The id is a hash of the ticket's, so it says nothing about the player and a match sent twice has
 * the same one. The board refuses a second record, so trying again can never count a match twice.
 */
import { createHash } from "node:crypto";
import { testnet } from "../../game/proof/chain";
import { PROOF_ID, type Bundle, type ProofAnswer } from "../../game/proof/verify";
import type { Played } from "../../game/ranked/replay";
import { boardName, getAccount } from "../accounts/accounts";
import { accountsReady, getAccountDeps } from "../accounts/deps";
import type { CheckedMatch } from "../matches";
import type { Mode } from "../progress";
import { settings } from "../settings";
import type { KeyValueStore } from "../store";
import { NotRecorded, suiReferee, type Referee, type Why } from "./referee";

interface Proof extends Played {
  v: 1;
  account: string;
  mode: Mode;
  seed: number;
  rules: number;
  logHash: string;
  setupHash: string;
  playedAtMs: number;
  state: ProofAnswer["state"];
  tries: number;
  /** Not to be tried again before this. */
  nextMs: number;
  tx: string | null;
}

export interface ProofDeps {
  store: KeyValueStore;
  now: () => number;
  referee: Referee;
}

/** Half a year: long enough to be checked, and the store doesn't fill up. The record on Sui stays. */
const KEEP_SECONDS = 180 * 86_400;
const QUEUE = "proof-queue";
/** One left off a full queue is tried again when somebody opens its page. */
const QUEUE_MAX = 2_000;
const HELD = "proof-held";
const HELD_SECONDS = 5 * 60;
const LOCK_SECONDS = 90;
/** How many that were waiting go with a new match, and when to stop starting them. */
const ALSO = 3;
const WORK_MS = 20_000;
const MAX_WAIT_MS = 3_600_000;
const MIN_SECRET_LENGTH = 32;

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
export const proofId = (ticketId: string) => sha256(`lofi-proof-match-v1|${ticketId}`).slice(0, 32);
/** Who played, on the board: the same for all their matches, and no way back to the account. */
export const playerKey = (accountId: string) => sha256(`lofi-proof-player-v1|${accountId}`);
const proofKey = (id: string) => `proofs/${id}`;
const logKey = (id: string) => `proof-logs/${id}`;

let override: ProofDeps | null = null;
/** Tests: pin what proofs run on (null goes back to the environment). */
export function setProofDeps(deps: ProofDeps | null): void {
  override = deps;
}

let cached: { secret: string; referee: Referee } | null = null;

/** What proofs run on, or null where they're off. A dev server's made-up secret is no referee: anyone can read it. */
export function getProofDeps(): ProofDeps | null {
  if (override) return override;
  const accounts = getAccountDeps();
  const configured = process.env.ACCOUNT_SESSION_SECRET?.trim() ?? "";
  if (!settings().proof || !accountsReady(accounts) || configured.length < MIN_SECRET_LENGTH || configured !== accounts.sessionSecret) return null;
  if (cached?.secret !== configured) cached = { secret: configured, referee: suiReferee(configured, testnet()) };
  return { store: accounts.store, now: accounts.now, referee: cached.referee };
}

const readProof = async (store: KeyValueStore, id: string) => (PROOF_ID.test(id) ? store.get<Proof>(proofKey(id)) : null);
const writeProof = (store: KeyValueStore, id: string, proof: Proof) => store.put(proofKey(id), proof, { ttlSeconds: KEEP_SECONDS });
const leaveQueue = (store: KeyValueStore, id: string) => store.update<string[]>(QUEUE, (queue) => (queue?.includes(id) ? queue.filter((other) => other !== id) : null));

/** Keeps what a counted match's proof needs, and queues it to be recorded. */
export async function keepProof({ store, now }: ProofDeps, accountId: string, { ticketId, mode, seed, rules, played, setup, log }: CheckedMatch): Promise<string> {
  const id = proofId(ticketId);
  const bundle: Bundle = { setup, log: Buffer.from(log).toString("base64") };
  const { place, knockouts, ticks } = played;
  await store.put(logKey(id), bundle, { ttlSeconds: KEEP_SECONDS });
  await writeProof(store, id, { v: 1, account: accountId, mode, seed, rules, place, knockouts, ticks, logHash: sha256(log), setupHash: sha256(setup), playedAtMs: now(), state: "waiting", tries: 0, nextMs: 0, tx: null });
  await store.update<string[]>(QUEUE, (queue) => (queue && (queue.includes(id) || queue.length >= QUEUE_MAX) ? null : [...(queue ?? []), id]));
  return id;
}

/** Records one match if it's due. Answers what's holding every match up, or null. */
async function recordOne({ store, now, referee }: ProofDeps, id: string): Promise<Why | null> {
  const lock = `proof-lock/${id}`;
  if (!(await store.putIfAbsent(lock, 1, { ttlSeconds: LOCK_SECONDS }))) return null;
  try {
    const proof = await readProof(store, id);
    if (proof?.state !== "waiting") {
      await leaveQueue(store, id);
      return null;
    }
    if (proof.nextMs > now()) return null;
    const { mode, seed, rules, place, knockouts, ticks, logHash, setupHash } = proof;
    const account = await getAccount(store, proof.account);
    const badgeTo = account?.provider === "passkey" ? (account.suiAddress ?? null) : null;
    try {
      const tx = await referee.record({ id, player: playerKey(proof.account), mode, seed, rules, place, knockouts, ticks, logHash, setupHash, badgeTo });
      await writeProof(store, id, { ...proof, state: "recorded", tx });
      await leaveQueue(store, id);
      return null;
    } catch (error) {
      const why = error instanceof NotRecorded ? error.why : "unreachable";
      console.error(`[proof] ${id} isn’t recorded (${why}): ${error instanceof Error ? error.message : String(error)}`);
      if (why === "refused") {
        await writeProof(store, id, { ...proof, state: "failed" });
        await leaveQueue(store, id);
        return null;
      }
      if (why !== "unreachable") return why;
      await writeProof(store, id, { ...proof, tries: proof.tries + 1, nextMs: now() + Math.min(MAX_WAIT_MS, 30_000 * 2 ** proof.tries) });
      return null;
    }
  } finally {
    await store.delete(lock).catch(() => undefined);
  }
}

/**
 * Records `first`, then a few that are still waiting from before. Never throws: a match that can't be
 * recorded now stays in the queue until somebody else plays, or opens its page.
 */
export async function recordDue(deps: ProofDeps, first: string): Promise<void> {
  const { store, now } = deps;
  const startedMs = now();
  try {
    if (await store.get(HELD)) return;
    const queued = ((await store.get<string[]>(QUEUE)) ?? []).filter((id) => id !== first).slice(0, 50);
    const proofs = await store.getMany<Proof>(queued.map(proofKey));
    const due = queued.filter((_, i) => (proofs[i]?.nextMs ?? 0) <= startedMs).slice(0, ALSO);
    for (const id of [first, ...due]) {
      if (now() - startedMs > WORK_MS) return;
      const why = await recordOne(deps, id);
      if (why) return await store.put(HELD, why, { ttlSeconds: HELD_SECONDS });
    }
  } catch (error) {
    console.error(`[proof] ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** A match's proof as everyone sees it: the player's name on the board, and nothing else about them. */
export async function readProofAnswer(store: KeyValueStore, id: string, withBundle: boolean): Promise<ProofAnswer | null> {
  const proof = await readProof(store, id);
  if (!proof) return null;
  const [account, bundle] = await Promise.all([getAccount(store, proof.account), withBundle ? store.get<Bundle>(logKey(id)) : null]);
  const { mode, place, knockouts, ticks, playedAtMs, state, tx } = proof;
  return { id, name: account ? boardName(account) : "A yeti", mode, place, knockouts, ticks, playedAtMs, state, tx, bundle };
}
