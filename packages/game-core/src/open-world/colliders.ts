/**
 * Open world: what stands on the field. Three kinds, all integer millimetres:
 *
 *   solids     a box (an axis-aligned rectangle; quarter-turn facings swap its sides) or a
 *              cylinder, from yMin to yMax. `flags` say what it stops: bodies on foot or in
 *              the air (FLAG.move), sight (FLAG.sight), swimmers (FLAG.swim). A footprint standing on the terrain reaches down
 *              into it: give it yMin = GROUND_ANCHOR_MILLI (the default).
 *   platforms  standable flat tops (a roof, a tower's deck, a crate's lid): a box or a circle
 *              at height `y`. A body over one at that height or a step under it stands on it.
 *   decks      walkable strips from a to b, `halfWidth` either side, their top rising linearly
 *              (a pier, a bridge, a ramp): over one, it is the ground.
 *
 * Solids and platforms may belong to a DYNAMIC slot (`slot` >= 0): the slot's enabled bit
 * switches them on and off, and its y offset raises or lowers them (a door, a crate, a lift).
 * A sim sets the slots from its own state before it queries (campaign/sim.ts syncWorld).
 *
 * Every item sits in the 8 m buckets its bounding box touches; a query looks in the buckets its
 * reach touches and answers with the LOWEST-INDEX item that matches, so the answer never depends
 * on the bucketing.
 */
import { type Field, fieldDepthMilli, fieldWidthMilli } from "./field";
import { floorDiv, projectOnSegment } from "./imath";

/** A solid's yMin when it stands on the terrain: it reaches down into the ground (mm). */
export const GROUND_ANCHOR_MILLI = -1_000_000_000;
/** The bucket size (mm). */
export const BUCKET_MILLI = 8000;

/** What a solid stops (bits): bodies on foot or in the air, sight, swimmers. */
export const FLAG = { move: 1, sight: 2, swim: 4 } as const;
export const FLAG_ALL = FLAG.move | FLAG.sight | FLAG.swim;

/**
 * An area on the ground: a box, inclusive (minX <= x <= maxX, minZ <= z <= maxZ), or a circle,
 * inclusive (floor(distance) <= radius). Grown by a margin, a box stays a box (its sides move
 * out) and a circle's radius grows.
 */
export type Area =
  | { shape: "box"; minX: number; maxX: number; minZ: number; maxZ: number }
  | { shape: "cylinder"; x: number; z: number; radius: number };

/** A w x d box centred on (x, z) (floor(w / 2) and floor(d / 2) each way), turned by `facing` quarter turns (1 and 3 swap w and d). */
export function boxArea(x: number, z: number, w: number, d: number, facing: 0 | 1 | 2 | 3 = 0): Area {
  const hx = floorDiv(facing % 2 === 1 ? d : w, 2);
  const hz = floorDiv(facing % 2 === 1 ? w : d, 2);
  return { shape: "box", minX: x - hx, maxX: x + hx, minZ: z - hz, maxZ: z + hz };
}

export function rectArea(minX: number, maxX: number, minZ: number, maxZ: number): Area {
  return { shape: "box", minX, maxX, minZ, maxZ };
}

export function circleArea(x: number, z: number, radius: number): Area {
  return { shape: "cylinder", x, z, radius };
}

export interface SolidDef {
  area: Area;
  /** Bottom (mm); default GROUND_ANCHOR_MILLI (it stands on the terrain). */
  yMin?: number;
  /** Top (mm): a body's feet at or over it pass over. */
  yMax: number;
  /** FLAG bits; default FLAG_ALL. */
  flags?: number;
  /** A dynamic slot (0..slots-1), or -1 (default) for a static solid. */
  slot?: number;
  /** The world's own id for it (a building, a tree), for the caller. */
  tag?: number;
}

export interface PlatformDef {
  area: Area;
  /** Its top (mm). */
  y: number;
  slot?: number;
  tag?: number;
}

export interface DeckDef {
  a: { x: number; y: number; z: number };
  b: { x: number; y: number; z: number };
  halfWidth: number;
  tag?: number;
}

export interface ColliderDefs {
  solids?: readonly SolidDef[];
  platforms?: readonly PlatformDef[];
  decks?: readonly DeckDef[];
  /** How many dynamic slots to reserve (all enabled, offset 0). */
  slots?: number;
}

/** A shape on the ground with its bounding box, flattened for the hot queries. */
interface Shape {
  /** 0 box, 1 cylinder. */
  round: 0 | 1;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** A cylinder's centre and radius. */
  x: number;
  z: number;
  radius: number;
}

export interface Solid extends Shape {
  yMin: number;
  yMax: number;
  flags: number;
  slot: number;
  tag: number;
}

export interface Platform extends Shape {
  y: number;
  slot: number;
  tag: number;
}

export interface Deck {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  halfWidth: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  tag: number;
}

export interface Colliders {
  bucketMilli: number;
  bucketsX: number;
  bucketsZ: number;
  originXMilli: number;
  originZMilli: number;
  solids: Solid[];
  platforms: Platform[];
  decks: Deck[];
  /** Per bucket (row-major, iz * bucketsX + ix): the items whose bounding box touches it, ascending. */
  solidBuckets: Int32Array[];
  platformBuckets: Int32Array[];
  deckBuckets: Int32Array[];
  /** Per dynamic slot: 1 when its items are there, and how far they're raised (mm). */
  slotEnabled: Uint8Array;
  slotOffsetY: Int32Array;
}

function shapeOf(area: Area): Shape {
  if (area.shape === "cylinder") {
    const { x, z, radius } = area;
    return { round: 1, minX: x - radius, maxX: x + radius, minZ: z - radius, maxZ: z + radius, x, z, radius };
  }
  return { round: 0, minX: area.minX, maxX: area.maxX, minZ: area.minZ, maxZ: area.maxZ, x: 0, z: 0, radius: 0 };
}

function checkSlot(slot: number, slots: number): number {
  if (slot !== -1 && !(Number.isInteger(slot) && slot >= 0 && slot < slots)) throw new RangeError(`open-world colliders: slot ${slot} is not one of the ${slots} reserved`);
  return slot;
}

/** Indexes the colliders on a field: buckets of `bucketMilli` (8 m) cover the field, sized from it. */
export function buildColliders(field: Field, defs: ColliderDefs, bucketMilli = BUCKET_MILLI): Colliders {
  const slots = defs.slots ?? 0;
  const bucketsX = Math.max(1, Math.ceil(fieldWidthMilli(field) / bucketMilli));
  const bucketsZ = Math.max(1, Math.ceil(fieldDepthMilli(field) / bucketMilli));
  const cs: Colliders = {
    bucketMilli,
    bucketsX,
    bucketsZ,
    originXMilli: field.originXMilli,
    originZMilli: field.originZMilli,
    solids: (defs.solids ?? []).map((d) => ({
      ...shapeOf(d.area),
      yMin: d.yMin ?? GROUND_ANCHOR_MILLI,
      yMax: d.yMax,
      flags: d.flags ?? FLAG_ALL,
      slot: checkSlot(d.slot ?? -1, slots),
      tag: d.tag ?? -1,
    })),
    platforms: (defs.platforms ?? []).map((d) => ({ ...shapeOf(d.area), y: d.y, slot: checkSlot(d.slot ?? -1, slots), tag: d.tag ?? -1 })),
    decks: (defs.decks ?? []).map((d) => ({
      ax: d.a.x,
      ay: d.a.y,
      az: d.a.z,
      bx: d.b.x,
      by: d.b.y,
      bz: d.b.z,
      halfWidth: d.halfWidth,
      minX: Math.min(d.a.x, d.b.x) - d.halfWidth,
      maxX: Math.max(d.a.x, d.b.x) + d.halfWidth,
      minZ: Math.min(d.a.z, d.b.z) - d.halfWidth,
      maxZ: Math.max(d.a.z, d.b.z) + d.halfWidth,
      tag: d.tag ?? -1,
    })),
    solidBuckets: [],
    platformBuckets: [],
    deckBuckets: [],
    slotEnabled: new Uint8Array(slots).fill(1),
    slotOffsetY: new Int32Array(slots),
  };
  cs.solidBuckets = bucketize(cs, cs.solids);
  cs.platformBuckets = bucketize(cs, cs.platforms);
  cs.deckBuckets = bucketize(cs, cs.decks);
  return cs;
}

function bucketX(cs: Colliders, x: number): number {
  const b = floorDiv(x - cs.originXMilli, cs.bucketMilli);
  return b < 0 ? 0 : b >= cs.bucketsX ? cs.bucketsX - 1 : b;
}

function bucketZ(cs: Colliders, z: number): number {
  const b = floorDiv(z - cs.originZMilli, cs.bucketMilli);
  return b < 0 ? 0 : b >= cs.bucketsZ ? cs.bucketsZ - 1 : b;
}

function bucketize(cs: Colliders, items: readonly { minX: number; maxX: number; minZ: number; maxZ: number }[]): Int32Array[] {
  const lists: number[][] = Array.from({ length: cs.bucketsX * cs.bucketsZ }, () => []);
  items.forEach((item, index) => {
    for (let bz = bucketZ(cs, item.minZ); bz <= bucketZ(cs, item.maxZ); bz += 1) {
      for (let bx = bucketX(cs, item.minX); bx <= bucketX(cs, item.maxX); bx += 1) lists[bz * cs.bucketsX + bx]!.push(index);
    }
  });
  return lists.map((list) => Int32Array.from(list));
}

/* ------------------------------------------------------------------ dynamic slots */

/** Switches a dynamic slot's items on or off and raises them by `yOffset` (mm). */
export function setSlot(cs: Colliders, slot: number, enabled: boolean, yOffset = 0): void {
  if (!(Number.isInteger(slot) && slot >= 0 && slot < cs.slotEnabled.length)) throw new RangeError(`open-world colliders: no slot ${slot}`);
  cs.slotEnabled[slot] = enabled ? 1 : 0;
  cs.slotOffsetY[slot] = yOffset;
}

function slotOn(cs: Colliders, slot: number): boolean {
  return slot < 0 || cs.slotEnabled[slot] === 1;
}

function slotLift(cs: Colliders, slot: number): number {
  return slot < 0 ? 0 : cs.slotOffsetY[slot]!;
}

/* ------------------------------------------------------------------ areas */

/** Whether (x, z) is in the shape grown by `margin` (shrunk when negative). */
export function inShape(s: Shape, x: number, z: number, margin: number): boolean {
  if (s.round === 1) {
    // floor(distance) <= radius + margin, without the square root.
    const r1 = s.radius + margin + 1;
    if (r1 <= 0) return false;
    const dx = x - s.x;
    const dz = z - s.z;
    return dx * dx + dz * dz < r1 * r1;
  }
  return x >= s.minX - margin && x <= s.maxX + margin && z >= s.minZ - margin && z <= s.maxZ + margin;
}

/* ------------------------------------------------------------------ solids */

export function solidTop(cs: Colliders, i: number): number {
  const s = cs.solids[i]!;
  return s.yMax + slotLift(cs, s.slot);
}

/**
 * The lowest-index solid that stops `mask` (FLAG bits) whose area, grown by `radius`, holds
 * (x, z) and whose span overlaps yLo..yHi (yLo < top and yHi > bottom; any height by default),
 * or -1. Disabled dynamic solids are skipped.
 */
export function blockerAt(
  cs: Colliders,
  x: number,
  z: number,
  radius: number,
  yLo = Number.NEGATIVE_INFINITY,
  yHi = Number.POSITIVE_INFINITY,
  mask: number = FLAG.move,
): number {
  const reach = radius > 0 ? radius : 0;
  const bx0 = bucketX(cs, x - reach);
  const bx1 = bucketX(cs, x + reach);
  const bz0 = bucketZ(cs, z - reach);
  const bz1 = bucketZ(cs, z + reach);
  let best = -1;
  for (let bz = bz0; bz <= bz1; bz += 1) {
    for (let bx = bx0; bx <= bx1; bx += 1) {
      const bucket = cs.solidBuckets[bz * cs.bucketsX + bx]!;
      for (let k = 0; k < bucket.length; k += 1) {
        const i = bucket[k]!;
        if (best >= 0 && i >= best) break;
        const s = cs.solids[i]!;
        if ((s.flags & mask) === 0 || !slotOn(cs, s.slot)) continue;
        const lift = slotLift(cs, s.slot);
        if (yLo >= s.yMax + lift || yHi <= s.yMin + lift) continue;
        if (!inShape(s, x, z, radius)) continue;
        best = i;
        break;
      }
    }
  }
  return best;
}

/** Whether a solid that stops `mask` covers (x, z), grown by `radius`, in the span yLo..yHi. */
export function blocked(
  cs: Colliders,
  x: number,
  z: number,
  radius: number,
  yLo = Number.NEGATIVE_INFINITY,
  yHi = Number.POSITIVE_INFINITY,
  mask: number = FLAG.move,
): boolean {
  return blockerAt(cs, x, z, radius, yLo, yHi, mask) >= 0;
}

/** Every enabled solid (any flags, any height) whose area grown by `r` holds (x, z), ascending. */
export function near(cs: Colliders, x: number, z: number, r: number): number[] {
  const reach = r > 0 ? r : 0;
  const out = new Set<number>();
  for (let bz = bucketZ(cs, z - reach); bz <= bucketZ(cs, z + reach); bz += 1) {
    for (let bx = bucketX(cs, x - reach); bx <= bucketX(cs, x + reach); bx += 1) {
      for (const i of cs.solidBuckets[bz * cs.bucketsX + bx]!) {
        const s = cs.solids[i]!;
        if (slotOn(cs, s.slot) && inShape(s, x, z, r)) out.add(i);
      }
    }
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * The highest top of an enabled movement solid over (x, z) (its exact area) that is no higher
 * than y, or null: the roof (or the rock, or the trunk) a body falling at height y lands on.
 */
export function topBelow(cs: Colliders, x: number, z: number, y: number): number | null {
  let best: number | null = null;
  for (const i of cs.solidBuckets[bucketZ(cs, z) * cs.bucketsX + bucketX(cs, x)]!) {
    const s = cs.solids[i]!;
    if ((s.flags & FLAG.move) === 0 || !slotOn(cs, s.slot) || !inShape(s, x, z, 0)) continue;
    const top = s.yMax + slotLift(cs, s.slot);
    if (top <= y && (best === null || top > best)) best = top;
  }
  return best;
}

/* ------------------------------------------------------------------ platforms */

/** A platform's top now (its slot's offset applied). */
export function platformTop(cs: Colliders, i: number): number {
  const p = cs.platforms[i]!;
  return p.y + slotLift(cs, p.slot);
}

/** The lowest-index enabled platform whose area holds (x, z) and whose top is at most `snap` over y, or -1. */
export function platformAt(cs: Colliders, x: number, z: number, y: number, snap: number): number {
  const bucket = cs.platformBuckets[bucketZ(cs, z) * cs.bucketsX + bucketX(cs, x)]!;
  for (let k = 0; k < bucket.length; k += 1) {
    const i = bucket[k]!;
    const p = cs.platforms[i]!;
    if (!slotOn(cs, p.slot)) continue;
    if (y >= p.y + slotLift(cs, p.slot) - snap && inShape(p, x, z, 0)) return i;
  }
  return -1;
}

/* ------------------------------------------------------------------ decks */

/** The lowest-index deck under (x, z), or -1. */
export function deckIndexAt(cs: Colliders, x: number, z: number): number {
  const bucket = cs.deckBuckets[bucketZ(cs, z) * cs.bucketsX + bucketX(cs, x)]!;
  for (let k = 0; k < bucket.length; k += 1) {
    const i = bucket[k]!;
    const d = cs.decks[i]!;
    if (x < d.minX || x > d.maxX || z < d.minZ || z > d.maxZ) continue;
    if (projectOnSegment(x, z, d.ax, d.az, d.bx, d.bz).distance <= d.halfWidth) return i;
  }
  return -1;
}

/** The top of the deck under (x, z) there (the first deck that holds it), or null. */
export function deckTopAt(cs: Colliders, x: number, z: number): number | null {
  const i = deckIndexAt(cs, x, z);
  if (i < 0) return null;
  const d = cs.decks[i]!;
  const { t } = projectOnSegment(x, z, d.ax, d.az, d.bx, d.bz);
  return d.ay + floorDiv((d.by - d.ay) * t, 4096);
}

/** Whether (x, z) is within `margin` of a deck. */
export function deckNear(cs: Colliders, x: number, z: number, margin: number): boolean {
  const reach = margin > 0 ? margin : 0;
  for (let bz = bucketZ(cs, z - reach); bz <= bucketZ(cs, z + reach); bz += 1) {
    for (let bx = bucketX(cs, x - reach); bx <= bucketX(cs, x + reach); bx += 1) {
      for (const i of cs.deckBuckets[bz * cs.bucketsX + bx]!) {
        const d = cs.decks[i]!;
        if (x < d.minX - margin || x > d.maxX + margin || z < d.minZ - margin || z > d.maxZ + margin) continue;
        if (projectOnSegment(x, z, d.ax, d.az, d.bx, d.bz).distance <= d.halfWidth + margin) return true;
      }
    }
  }
  return false;
}
