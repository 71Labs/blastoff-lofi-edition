/**
 * How your matches have gone, on this device (localStorage), whether or not you're signed in. What
 * an account hasn't counted yet waits in `pending`, and goes up as one batch with an id, so a
 * batch sent twice (the answer got lost) counts once. No React.
 */

/** A mode's tally. `bestPlace` is null until you finish a match; a 3v3 is won (1) or not (2). */
export interface ModeRecord {
  played: number;
  wins: number;
  bestPlace: number | null;
  knockouts: number;
}

export const MODES = ["royale", "battle"] as const;
export type Mode = (typeof MODES)[number];
export type Records = Partial<Record<Mode, ModeRecord>>;

/** A finished match. `seed` is the match's own: the same one twice counts once. */
export interface Outcome {
  /** 1 for the last one standing. */
  place: number;
  knockouts: number;
  seed?: number;
}

export interface Batch {
  id: string;
  records: Records;
}

export interface LocalRecords {
  /** Everything, counted by an account or not: what the player sees. */
  total: Records;
  pending: Records;
  sending: Batch | null;
  seeds: number[];
}

export type RecordStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const RECORDS_KEY = "lofi.records.s1";
/** What the server takes in one batch (server/progress.ts). */
const BATCH_MAX_PLAYED = 1_000;

const empty = (): LocalRecords => ({ total: {}, pending: {}, sending: null, seeds: [] });
const count = (x: unknown) => typeof x === "number" && Number.isInteger(x) && x >= 0;

const isRecord = (x: unknown): x is ModeRecord => {
  const r = x as ModeRecord | null;
  return typeof r === "object" && r !== null && count(r.played) && count(r.wins) && count(r.knockouts) && (r.bestPlace === null || count(r.bestPlace));
};

function isRecords(x: unknown): x is Records {
  return typeof x === "object" && x !== null && MODES.every((mode) => (x as Records)[mode] === undefined || isRecord((x as Records)[mode]));
}

export function readRecords(storage: RecordStorage | null): LocalRecords {
  try {
    const saved = JSON.parse(storage?.getItem(RECORDS_KEY) ?? "null") as Partial<LocalRecords> | null;
    if (!saved || !isRecords(saved.total) || !isRecords(saved.pending)) return empty();
    const sending = saved.sending && typeof saved.sending.id === "string" && isRecords(saved.sending.records) ? saved.sending : null;
    return { total: saved.total, pending: saved.pending, sending, seeds: Array.isArray(saved.seeds) ? saved.seeds.filter((seed) => typeof seed === "number") : [] };
  } catch {
    return empty();
  }
}

export function writeRecords(storage: RecordStorage | null, records: LocalRecords): void {
  try {
    storage?.setItem(RECORDS_KEY, JSON.stringify(records));
  } catch {
    // Storage is full or off: the tally lasts as long as the page.
  }
}

export function addRecords(a: Records, b: Records): Records {
  const sum: Records = {};
  for (const mode of MODES) {
    const [x, y] = [a[mode], b[mode]];
    if (!x || !y) {
      if (x || y) sum[mode] = { ...(x ?? y)! };
      continue;
    }
    const places = [x.bestPlace, y.bestPlace].filter((place) => place !== null);
    sum[mode] = { played: x.played + y.played, wins: x.wins + y.wins, bestPlace: places.length ? Math.min(...places) : null, knockouts: x.knockouts + y.knockouts };
  }
  return sum;
}

const playedIn = (records: Records) => MODES.reduce((sum, mode) => sum + (records[mode]?.played ?? 0), 0);

/** The records with a match added, or the same ones when it's been counted or isn't a result. */
export function withMatch(records: LocalRecords, mode: Mode, outcome: Outcome): LocalRecords {
  const { place, knockouts, seed } = outcome;
  if (!count(place) || place < 1 || place > 100 || !count(knockouts) || knockouts > 100) return records;
  if (seed !== undefined && records.seeds.includes(seed)) return records;
  const match: Records = { [mode]: { played: 1, wins: place === 1 ? 1 : 0, bestPlace: place, knockouts } };
  return {
    ...records,
    total: addRecords(records.total, match),
    pending: addRecords(records.pending, match),
    seeds: seed === undefined ? records.seeds : [...records.seeds, seed].slice(-20),
  };
}

/** Moves what's pending into a batch to send; an unanswered one goes again first, as it was. */
export function nextBatch(records: LocalRecords, newId: () => string): LocalRecords {
  const waiting = playedIn(records.pending);
  if (records.sending || waiting === 0 || waiting > BATCH_MAX_PLAYED) return records;
  return { ...records, pending: {}, sending: { id: newId(), records: records.pending } };
}

/** The account's answer: its totals, and whatever has happened here since. `sent` is the batch it counted. */
export function afterSync(records: LocalRecords, account: Records, sent: string | null): LocalRecords {
  const sending = records.sending?.id === sent ? null : records.sending;
  return { ...records, sending, total: addRecords(addRecords(account, sending?.records ?? {}), records.pending) };
}
