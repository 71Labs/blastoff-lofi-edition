/**
 * Campaign: interactables. A generic thing in the world a body on its feet can use with Interact:
 * a door, a lever or valve, a Momo cache, an audio log, a beacon, a crew flag, a hatch, a
 * secret tin (objects.ts builds them
 * from a chapter's content; chapters/ch1/interactables.ts). Each has
 *
 *   pos, radius, rise   where it is (mm, the feet's level), how near a body's centre must be
 *                       horizontally and its feet vertically
 *   cone                the body must face it within this many aim steps either side (256 a turn)
 *   prompt              the HUD's verb (promptOn while its own bit is set: a door open, a lever
 *                       on, a beacon lit; lockedPrompt while `requires` fails or it is linked)
 *   priority            the focus ranks by priority, then distance, then index
 *   holdTicks           a hold: the press starts it, it completes after holdTicks ticks in focus
 *   requires            a Condition (else pressing only says lockedPrompt)
 *   effects             Effects, applied in order (objects.ts applyEffect)
 *   once                spent once used (a cache, a log): out of focus after
 *
 * Conditions and effects are data (JSON-safe) evaluated by pure functions here and in objects.ts.
 * Items are counts (scrap, flasks, maxFlasks, fragments, caches), keys ("key:<id>") and audio logs
 * ("log:<id>"). Flags are names kept sorted (a JSON-safe, canonical set).
 *
 * The world's interactables, props and pickups sit in 16 m buckets (PointIndex): a query looks in
 * the buckets its reach touches and answers in ascending index order, so the answer never
 * depends on the bucketing.
 */
import { type Field, fieldDepthMilli, fieldWidthMilli } from "../open-world/field";
import { aimToward, floorDiv } from "../open-world/imath";
import type { QuestState } from "./quests";

/* ------------------------------------------------------------------ items, flags */

/** What counts up and down. */
export type CountItem = "scrap" | "flasks" | "maxFlasks" | "fragments" | "caches";
export const COUNT_ITEMS: readonly CountItem[] = ["scrap", "flasks", "maxFlasks", "fragments", "caches"];

/** An item: a count, a key ("key:<id>") or an audio log heard ("log:<id>"). */
export type Item = CountItem | `key:${string}` | `log:${string}`;

export interface Inventory {
  scrap: number;
  flasks: number;
  maxFlasks: number;
  /** Signal fragments picked up, and Momo caches found. */
  fragments: number;
  caches: number;
  /** Audio logs heard and keys held (ids, in the order they came). */
  logs: string[];
  keys: string[];
}

/** How many of an item the inventory holds (a key or a log: 0 or 1). */
export function itemCount(inv: Inventory, item: Item): number {
  if (item.startsWith("key:")) return inv.keys.includes(item.slice(4)) ? 1 : 0;
  if (item.startsWith("log:")) return inv.logs.includes(item.slice(4)) ? 1 : 0;
  return inv[item as CountItem] ?? 0;
}

/** Adds n of an item (n < 0 takes): counts never go under 0, flasks never over maxFlasks; a key or log is held once. */
export function addItem(inv: Inventory, item: Item, n: number): void {
  if (item.startsWith("key:") || item.startsWith("log:")) {
    const list = item.startsWith("key:") ? inv.keys : inv.logs;
    const id = item.slice(4);
    const at = list.indexOf(id);
    if (n > 0 && at < 0) list.push(id);
    else if (n < 0 && at >= 0) list.splice(at, 1);
    return;
  }
  const k = item as CountItem;
  inv[k] = Math.max(0, inv[k] + n);
  if (k === "maxFlasks" || k === "flasks") inv.flasks = Math.min(inv.flasks, inv.maxFlasks);
}

export function hasFlag(flags: readonly string[], flag: string): boolean {
  return flags.includes(flag);
}

/** Sets or clears a flag, keeping the list sorted (by UTF-16 code units, the same everywhere); true when it changed. */
export function setFlag(flags: string[], flag: string, value = true): boolean {
  const at = flags.indexOf(flag);
  if (value === at >= 0) return false;
  if (!value) {
    flags.splice(at, 1);
    return true;
  }
  let i = 0;
  while (i < flags.length && flags[i]! < flag) i += 1;
  flags.splice(i, 0, flag);
  return true;
}

/** A quest's stage from flags (the placeholder before quests.ts; still read for a view without quests): the highest n of the flags "quest:<id>:<n>", else 0. */
export function questStage(flags: readonly string[], quest: string): number {
  const head = `quest:${quest}:`;
  let stage = 0;
  for (const f of flags) {
    if (!f.startsWith(head)) continue;
    const n = Number(f.slice(head.length));
    if (Number.isInteger(n) && n > stage) stage = n;
  }
  return stage;
}

/** A quest's stage (quests.ts): 0 not started, k + 1 at its k-th stage (0-based), its stage count + 1 once complete. */
export function questStageOf(quests: readonly QuestState[], id: string): number {
  const q = quests.find((x) => x.id === id);
  if (!q || q.status === "inactive") return 0;
  return q.stage + 1;
}

export function questDone(quests: readonly QuestState[], id: string): boolean {
  return quests.find((x) => x.id === id)?.status === "complete";
}

/* ------------------------------------------------------------------ conditions */

export type Condition =
  | { kind: "flag"; flag: string; value?: boolean }
  | { kind: "item"; item: Item; min: number }
  /**
   * True once the quest's stage is at least `stage`: 0 not started, k + 1 at its k-th stage
   * (0-based), its stage count + 1 complete (quests.ts questStageOf; a view without quests reads
   * the placeholder flags, questStage).
   */
  | { kind: "quest"; quest: string; stage: number }
  /** The quest is complete. */
  | { kind: "questDone"; quest: string }
  /** A dialogue line has been seen (its full id, "conv:line"). */
  | { kind: "seen"; line: string }
  /** An encounter has been cleared (its id). */
  | { kind: "cleared"; encounter: string }
  | { kind: "all"; of: readonly Condition[] }
  | { kind: "any"; of: readonly Condition[] }
  | { kind: "not"; of: Condition };

/** What a condition reads (a CampaignWorldState is one). */
export interface ConditionView {
  flags: readonly string[];
  inventory: Inventory;
  /** Encounters cleared. */
  cleared?: readonly string[];
  /** The story (quests.ts, dialogue.ts): its quests and the lines seen. */
  story?: { quests: readonly QuestState[]; seen: readonly string[] };
}

export function checkCondition(c: Condition, v: ConditionView): boolean {
  switch (c.kind) {
    case "flag":
      return hasFlag(v.flags, c.flag) === (c.value ?? true);
    case "item":
      return itemCount(v.inventory, c.item) >= c.min;
    case "quest":
      return (v.story && v.story.quests.some((q) => q.id === c.quest) ? questStageOf(v.story.quests, c.quest) : questStage(v.flags, c.quest)) >= c.stage;
    case "questDone":
      return v.story !== undefined && questDone(v.story.quests, c.quest);
    case "seen":
      return v.story !== undefined && v.story.seen.includes(c.line);
    case "cleared":
      return v.cleared !== undefined && v.cleared.includes(c.encounter);
    case "all":
      return c.of.every((x) => checkCondition(x, v));
    case "any":
      return c.of.some((x) => checkCondition(x, v));
    case "not":
      return !checkCondition(c.of, v);
  }
}

export const flagIs = (flag: string, value = true): Condition => ({ kind: "flag", flag, value });
export const hasItem = (item: Item, min = 1): Condition => ({ kind: "item", item, min });
export const allOf = (...of: Condition[]): Condition => ({ kind: "all", of });
export const notC = (of: Condition): Condition => ({ kind: "not", of });
/** The quest has reached its stage `stage` (1-based: 1 once started; see the "quest" condition). */
export const questAt = (quest: string, stage: number): Condition => ({ kind: "quest", quest, stage });
export const questIsDone = (quest: string): Condition => ({ kind: "questDone", quest });
export const clearedC = (encounter: string): Condition => ({ kind: "cleared", encounter });

/* ------------------------------------------------------------------ effects (applied by objects.ts) */

export type Effect =
  | { kind: "setFlag"; flag: string; value?: boolean }
  | { kind: "toggleFlag"; flag: string }
  | { kind: "give"; item: Item; n: number }
  | { kind: "take"; item: Item; n: number }
  /** Flips an interactable's bit (a door open/shut, a lever on/off): the one used, or `target` (an id). */
  | { kind: "toggleProp"; target?: string }
  /** Lights a beacon (the one used, or `beacon`): fast travel to it. */
  | { kind: "unlockBeacon"; beacon?: string }
  /** Rests at a beacon (the one used, or `beacon`): hp and flasks refilled, respawn there, broken crates and barrels back. */
  | { kind: "rest"; beacon?: string }
  /** Puts the player on its feet at (x, z) (y: its floor there). */
  | { kind: "teleport"; x: number; y: number; z: number }
  /** A line for the HUD (a "message" event). */
  | { kind: "message"; text: string };

/* ------------------------------------------------------------------ interactables */

/**
 * door, lever, valve, cache, log, beacon (objects.ts); and the chapter's specials: a crew flag an
 * outpost's clearing lets you raise, a hatch (a way out of somewhere, often one way), a tin (a
 * secret cache of Momo's).
 */
export type InteractableKind = "door" | "lever" | "valve" | "cache" | "log" | "beacon" | "crew-flag" | "hatch" | "tin";

export interface Interactable {
  id: string;
  kind: InteractableKind;
  district: string | null;
  pos: { x: number; y: number; z: number };
  radius: number;
  rise: number;
  cone?: number;
  prompt: string;
  promptOn?: string;
  lockedPrompt?: string;
  priority: number;
  holdTicks?: number;
  requires?: Condition;
  effects: readonly Effect[];
  once?: boolean;
  /** Worked from elsewhere (a door whose open bit follows this flag; a hatch bolted on its other side): pressing it only says lockedPrompt. */
  link?: string;
}

/** Aim steps either side a body must face an interactable within (64: a half turn's half, ±90°). */
export const FACING_CONE = 64;

/** The gap between two aim steps (0..128). */
export function aimGap(a: number, b: number): number {
  const d = (((a - b) % 256) + 256) % 256;
  return d > 128 ? 256 - d : d;
}

/** A body (its feet and the way it faces) looking for something to use. */
export interface Seeker {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** Whether `it` is in reach of the seeker: within its radius and rise, and (with a cone) faced (a body on top of it always faces it). */
export function inReach(it: Interactable, s: Seeker): boolean {
  const dx = it.pos.x - s.x;
  const dz = it.pos.z - s.z;
  const d2 = dx * dx + dz * dz;
  if (d2 > it.radius * it.radius || Math.abs(s.y - it.pos.y) > it.rise) return false;
  if (it.cone === undefined || d2 <= 300 * 300) return true;
  return aimGap(aimToward(dx, dz), s.yaw) <= it.cone;
}

/**
 * The best interactable for the seeker, or -1: of those in reach that `eligible` lets through, the
 * highest priority, then the nearest, then the lowest index.
 */
export function bestInReach(list: readonly Interactable[], index: PointIndex, maxRadius: number, s: Seeker, eligible: (i: number) => boolean, scratch: number[] = []): number {
  let best = -1;
  let bestP = 0;
  let bestD = 0;
  for (const i of pointsNear(index, s.x, s.z, maxRadius, scratch)) {
    const it = list[i]!;
    if (!inReach(it, s) || !eligible(i)) continue;
    const d = (it.pos.x - s.x) * (it.pos.x - s.x) + (it.pos.z - s.z) * (it.pos.z - s.z);
    if (best >= 0 && (it.priority < bestP || (it.priority === bestP && d >= bestD))) continue;
    best = i;
    bestP = it.priority;
    bestD = d;
  }
  return best;
}

/* ------------------------------------------------------------------ the 16 m point index */

export const OBJECT_BUCKET_MILLI = 16_000;

export interface PointIndex {
  bucketMilli: number;
  originX: number;
  originZ: number;
  bucketsX: number;
  bucketsZ: number;
  /** Per bucket (row-major): the points in it, ascending. */
  cells: Int32Array[];
}

function cellX(ix: PointIndex, x: number): number {
  const b = floorDiv(x - ix.originX, ix.bucketMilli);
  return b < 0 ? 0 : b >= ix.bucketsX ? ix.bucketsX - 1 : b;
}

function cellZ(ix: PointIndex, z: number): number {
  const b = floorDiv(z - ix.originZ, ix.bucketMilli);
  return b < 0 ? 0 : b >= ix.bucketsZ ? ix.bucketsZ - 1 : b;
}

/** Buckets points (x, z mm) on a field's extent. */
export function buildPointIndex(field: Field, points: readonly { x: number; z: number }[], bucketMilli = OBJECT_BUCKET_MILLI): PointIndex {
  const ix: PointIndex = {
    bucketMilli,
    originX: field.originXMilli,
    originZ: field.originZMilli,
    bucketsX: Math.max(1, Math.ceil(fieldWidthMilli(field) / bucketMilli)),
    bucketsZ: Math.max(1, Math.ceil(fieldDepthMilli(field) / bucketMilli)),
    cells: [],
  };
  const lists: number[][] = Array.from({ length: ix.bucketsX * ix.bucketsZ }, () => []);
  points.forEach((p, i) => lists[cellZ(ix, p.z) * ix.bucketsX + cellX(ix, p.x)]!.push(i));
  ix.cells = lists.map((l) => Int32Array.from(l));
  return ix;
}

/** Every point whose bucket the square (x ± reach, z ± reach) touches, ascending (the caller tests the exact distance). */
export function pointsNear(ix: PointIndex, x: number, z: number, reach: number, out: number[] = []): number[] {
  out.length = 0;
  const x0 = cellX(ix, x - reach);
  const x1 = cellX(ix, x + reach);
  const z0 = cellZ(ix, z - reach);
  const z1 = cellZ(ix, z + reach);
  for (let bz = z0; bz <= z1; bz += 1) for (let bx = x0; bx <= x1; bx += 1) for (const i of ix.cells[bz * ix.bucketsX + bx]!) out.push(i);
  if (x1 > x0 || z1 > z0) out.sort((a, b) => a - b);
  return out;
}
