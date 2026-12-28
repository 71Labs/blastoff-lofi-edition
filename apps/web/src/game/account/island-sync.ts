/**
 * Keeping the island's save (open-world/open-save.ts, in localStorage) and the account's in step.
 * Pure: what to send, and what to do with the answer. The server decides which of two saves is
 * further along (server/progress.ts); this only knows what has changed here since it last asked.
 *
 * The marker remembers the save this device and the account last agreed on, and whose it was. It
 * outlives signing out, so the next person to sign in here isn't handed the last one's island.
 */
import type { RecordStorage } from "./records";

/** The one save on this device: `openSaveKey("local-playtest")` (checked by a test; importing it would bring the engine to the front page). */
export const ISLAND_KEY = "lofi.campaign.open.ch1.v2:local-playtest";
const MARKER_KEY = "lofi.account.sync.v1";

export interface Marker {
  accountId: string;
  hash: string;
  playSeconds: number;
  rev: number;
}

export interface IslandPlan {
  /** The save as it was when this was planned. */
  raw: string | null;
  /** What to send; null when there's nothing new here. */
  send: { island: unknown; baseRev: number | null; restarted: boolean } | null;
  /** The save here is another account's, already safe there. */
  foreign: boolean;
}

/** cyrb53: a 53-bit hash, enough to tell one save from the next. */
export function hashText(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

function read(storage: RecordStorage | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function readMarker(storage: RecordStorage | null): Marker | null {
  try {
    const marker = JSON.parse(read(storage, MARKER_KEY) ?? "null") as Marker | null;
    return marker && typeof marker.accountId === "string" && typeof marker.hash === "string" && typeof marker.playSeconds === "number" && typeof marker.rev === "number" ? marker : null;
  } catch {
    return null;
  }
}

function parseSave(raw: string): { playSeconds: number } | null {
  try {
    const save = JSON.parse(raw) as { version?: unknown; playSeconds?: unknown } | null;
    return save && (save.version === 2 || save.version === 3) ? { ...save, playSeconds: typeof save.playSeconds === "number" ? save.playSeconds : 0 } : null;
  } catch {
    return null;
  }
}

export function planIsland(storage: RecordStorage | null, accountId: string): IslandPlan {
  const raw = read(storage, ISLAND_KEY);
  const marker = readMarker(storage);
  const mine = marker?.accountId === accountId;
  if (raw === null) return { raw, send: null, foreign: false };
  if (marker && marker.hash === hashText(raw)) return { raw, send: null, foreign: !mine };
  const save = parseSave(raw);
  if (!save) return { raw, send: null, foreign: false };
  // Time played only goes up, so less of it than last time is a chapter started over.
  return { raw, send: { island: save, baseRev: mine ? marker.rev : null, restarted: mine && save.playSeconds < marker.playSeconds }, foreign: false };
}

/**
 * Puts the account's answer to a plan in place. `playing`: the island is open and will write its
 * own save over anything put here, so its save is left alone until you're out.
 */
export function settleIsland(
  storage: RecordStorage | null,
  accountId: string,
  plan: IslandPlan,
  answer: { islandRev: number; island: unknown; kept: "yours" | "account" | null },
  playing: boolean,
): void {
  const mark = (raw: string) => storage?.setItem(MARKER_KEY, JSON.stringify({ accountId, hash: hashText(raw), playSeconds: parseSave(raw)?.playSeconds ?? 0, rev: answer.islandRev } satisfies Marker));
  try {
    if (answer.kept === "yours") return void mark(plan.raw!);
    // Played on since the plan: the next sync has the newer save to go by.
    if (playing || read(storage, ISLAND_KEY) !== plan.raw) return;
    if (answer.island) {
      const marker = readMarker(storage);
      if (marker?.accountId === accountId && marker.rev === answer.islandRev && plan.raw !== null && marker.hash === hashText(plan.raw)) return;
      const raw = JSON.stringify(answer.island);
      storage?.setItem(ISLAND_KEY, raw);
      mark(raw);
    } else if (plan.foreign) {
      storage?.removeItem(ISLAND_KEY);
      storage?.removeItem(MARKER_KEY);
    }
  } catch {
    // Storage is full or off: this device plays on with what it has.
  }
}
