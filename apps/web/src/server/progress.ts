/**
 * An account's progress (docs/accounts.md), at `progress/<account id>`: the island's save and how
 * each mode has gone.
 *
 * The island is one save, taken whole: joining two would hand you the same scrap twice. Of two
 * saves the one further along stays, and between two as far along the newer one, so a fresh device
 * can never write over an old one's game. The one exception is Restart chapter on a device that is
 * up to date: the new game replaces the old, which is kept in `islandBefore`.
 *
 * Records are sums, so devices send what happened since they last did, each batch once (its id).
 */
import { campaign } from "@lofi/game-core";
import { islandTally } from "../game/account/standing";
import { HttpError, badRequest } from "./http";
import { BOARDS, boardKey, scoreOf, type Board, type Tally } from "./leaderboard";
import type { KeyValueStore } from "./store";

/** The largest request, and the largest island kept: a finished chapter is about a tenth of it. */
export const PROGRESS_MAX_BYTES = 192 * 1024;

/** How one mode has gone. `bestPlace` is null until a match is finished; a 3v3 is won (1) or not (2). */
export interface ModeRecord {
  played: number;
  wins: number;
  bestPlace: number | null;
  knockouts: number;
}

export type Records = Partial<Record<Mode, ModeRecord>>;
export const MODES = ["royale", "battle"] as const;
export type Mode = (typeof MODES)[number];

export interface Progress {
  v: 1;
  /** Goes up each time the island changes. */
  islandRev: number;
  island: campaign.CampaignSaveV3 | null;
  /** The island before the last restart. */
  islandBefore: campaign.CampaignSaveV3 | null;
  records: Records;
  /** The last batches of records counted. */
  batches: string[];
  /** The matches that count on the leaderboard (`allowance`). Never goes down. */
  ranked: Records;
  /** Matches the board will still take, as of `creditAtMs`. */
  credit: number;
  creditAtMs: number;
  updatedAtMs: number;
}

export interface ProgressUpdate {
  island: campaign.CampaignSaveV3 | null;
  /** The island revision this device last had. */
  baseRev: number | null;
  restarted: boolean;
  batch: { id: string; records: Records } | null;
}

/**
 * What the board believes. A browser reports its own matches, so nothing here is proof; this only
 * keeps a made-up total from being a wild one. An account can report so many matches to start with
 * (played before signing up), then as many as there's been time for, and no more knockouts in one
 * than it has rivals. Past that a batch still counts in the player's own records.
 */
const CREDIT_START = 30;
const CREDIT_MAX = 200;
const CREDIT_EVERY_MS = 30_000;
const KNOCKOUTS_A_MATCH: Record<Mode, number> = { royale: 19, battle: 40 };

export const emptyProgress = (): Progress => ({ v: 1, islandRev: 0, island: null, islandBefore: null, records: {}, batches: [], ranked: {}, credit: CREDIT_START, creditAtMs: 0, updatedAtMs: 0 });

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isCount = (x: unknown, max: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= max;

function parseIsland(raw: unknown): campaign.CampaignSaveV3 | null {
  if (raw === undefined || raw === null) return null;
  if (!isObject(raw) || (raw.version !== 2 && raw.version !== 3) || raw.chapter !== "ch1") throw badRequest("island isn’t a save this game wrote");
  // Read field by field: what isn't a save's is left out.
  return campaign.readSave(raw);
}

function parseRecord(raw: unknown, mode: string): ModeRecord {
  if (!isObject(raw)) throw badRequest(`records.${mode} must be an object`);
  const { played, wins, bestPlace, knockouts } = raw;
  const ok =
    isCount(played, 1_000) &&
    isCount(wins, played) &&
    isCount(knockouts, played * 100) &&
    (played === 0 ? bestPlace === null : isCount(bestPlace, 100) && bestPlace >= 1) &&
    (wins === 0 || bestPlace === 1);
  if (!ok) throw badRequest(`records.${mode} doesn’t add up`);
  return { played, wins, bestPlace: bestPlace as number | null, knockouts };
}

function parseBatch(raw: unknown): ProgressUpdate["batch"] {
  if (raw === undefined || raw === null) return null;
  if (!isObject(raw) || typeof raw.id !== "string" || !/^[a-z0-9-]{8,64}$/.test(raw.id) || !isObject(raw.records)) throw badRequest("batch needs an id and records");
  const records: Records = {};
  for (const [mode, record] of Object.entries(raw.records)) {
    if (!(MODES as readonly string[]).includes(mode)) throw badRequest("records has a mode this game doesn’t");
    records[mode as Mode] = parseRecord(record, mode);
  }
  return { id: raw.id, records };
}

/** A PUT's body, checked. Throws 400. */
export function parseProgressUpdate(body: Record<string, unknown>): ProgressUpdate {
  if (body.baseRev !== undefined && body.baseRev !== null && !isCount(body.baseRev, Number.MAX_SAFE_INTEGER)) throw badRequest("baseRev must be a whole number");
  return { island: parseIsland(body.island), baseRev: (body.baseRev as number | null | undefined) ?? null, restarted: body.restarted === true, batch: parseBatch(body.batch) };
}

/** How far a save is, the most telling part first. Every part only ever goes up as you play. */
function reach(save: campaign.CampaignSaveV3): number[] {
  const quests = Object.values(save.story.quests);
  return [
    save.cleared.length,
    quests.filter((quest) => quest.status === "complete").length,
    save.camps.length,
    save.beacons.length + save.collected.length,
    save.playSeconds,
  ];
}

/** Above 0 when `a` is further along than `b`, below when it's behind. */
export function compareIslands(a: campaign.CampaignSaveV3, b: campaign.CampaignSaveV3): number {
  const right = reach(b);
  return reach(a).map((part, i) => part - right[i]!).find((difference) => difference !== 0) ?? 0;
}

export function addRecords(into: Records, add: Records): Records {
  const out: Records = { ...into };
  for (const mode of MODES) {
    const b = add[mode];
    if (!b) continue;
    const a = out[mode] ?? { played: 0, wins: 0, bestPlace: null, knockouts: 0 };
    const places = [a.bestPlace, b.bestPlace].filter((place) => place !== null);
    out[mode] = { played: a.played + b.played, wins: a.wins + b.wins, bestPlace: places.length ? Math.min(...places) : null, knockouts: a.knockouts + b.knockouts };
  }
  return out;
}

/** The progress with an update folded in, and whose island it ended on. */
export function mergeProgress(current: Progress, update: ProgressUpdate, nowMs: number): { progress: Progress; kept: "yours" | "account" | null } {
  const next: Progress = { ...current, updatedAtMs: nowMs };
  let kept: "yours" | "account" | null = null;
  if (update.island) {
    const restart = update.restarted && current.island !== null && update.baseRev === current.islandRev;
    if (restart || !current.island || compareIslands(update.island, current.island) >= 0) {
      kept = "yours";
      next.island = update.island;
      next.islandRev = current.islandRev + 1;
      if (restart) next.islandBefore = current.island;
    } else kept = "account";
  }
  if (update.batch && !current.batches.includes(update.batch.id)) {
    next.records = addRecords(current.records, update.batch.records);
    next.batches = [...current.batches, update.batch.id].slice(-40);
    const added = update.batch.records;
    const played = MODES.reduce((sum, mode) => sum + (added[mode]?.played ?? 0), 0);
    const earned = current.creditAtMs === 0 ? 0 : Math.max(0, nowMs - current.creditAtMs) / CREDIT_EVERY_MS;
    next.credit = Math.min(CREDIT_MAX, current.credit + earned);
    next.creditAtMs = nowMs;
    if (played <= next.credit && MODES.every((mode) => (added[mode]?.knockouts ?? 0) <= (added[mode]?.played ?? 0) * KNOCKOUTS_A_MATCH[mode])) {
      next.credit -= played;
      next.ranked = addRecords(current.ranked, added);
    }
  }
  return { progress: next, kept };
}

/** Puts an account's scores on the boards. Scores there only go up: starting the island over keeps your place. */
async function postScores(store: KeyValueStore, accountId: string, progress: Progress): Promise<void> {
  const island = progress.island ? islandTally(progress.island) : null;
  const scores: Record<Board, Tally | null> = {
    royale: progress.ranked.royale ? [progress.ranked.royale.wins, progress.ranked.royale.knockouts] : null,
    battle: progress.ranked.battle ? [progress.ranked.battle.wins, progress.ranked.battle.knockouts] : null,
    island,
  };
  await Promise.all(BOARDS.map((board) => (scores[board]?.some((n) => n > 0) ? store.raise(boardKey(board), accountId, scoreOf(scores[board])) : undefined)));
}

const progressKey = (accountId: string) => `progress/${accountId}`;

export async function readProgress(store: KeyValueStore, accountId: string): Promise<Progress> {
  return { ...emptyProgress(), ...(await store.get<Progress>(progressKey(accountId))) };
}

/** Folds an update in, one device at a time. */
export async function updateProgress(store: KeyValueStore, accountId: string, update: ProgressUpdate, nowMs: number, wait = (ms: number) => new Promise((done) => setTimeout(done, ms))): Promise<ReturnType<typeof mergeProgress>> {
  const lock = `progress-lock/${accountId}`;
  for (let tries = 0; !(await store.putIfAbsent(lock, 1, { ttlSeconds: 15 })); tries += 1) {
    if (tries === 5) throw new HttpError(409, "busy", "Another device is saving. We’ll try again in a moment.");
    await wait(150);
  }
  try {
    const merged = mergeProgress(await readProgress(store, accountId), update, nowMs);
    await store.put(progressKey(accountId), merged.progress);
    // Written whole each time, so one that fails is put right by the next.
    await postScores(store, accountId, merged.progress);
    return merged;
  } finally {
    await store.delete(lock).catch(() => undefined);
  }
}
