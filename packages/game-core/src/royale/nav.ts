/**
 * The Royale: the island's space as the sim and the bots use it (docs/ROYALE.md,
 * "Architecture"). Built once per World and cached:
 *
 *   footing         what a body standing at (x, z) is on: land, shallow water, a deck, or nothing
 *                   it may stand on (outside the grid, deep water, too steep, or within a body's
 *                   radius of a solid footprint or a trunk). Stricter than world.isWalkableAt.
 *                   footingFor adds what depends on the body's height: deep water it swims in
 *                   and the tops of climbable structures (world.climbs) it stands on.
 *   solids          a solid footprint blocks up to its top; a climbable one only up to its top
 *                   surface, plus what stands on it (a hut's walls, a cabin), so a body on the top
 *                   stands over its own footprint and sight passes over it.
 *   lineOfSight     a cheap integer sight check: samples every metre against the heightfield
 *                   and the solid footprints (up to their tops); foliage doesn't block sight.
 *   the swim field  the way from any water to the nearest shore a swimmer climbs out on.
 *   the nav graph   each 4 m nav cell gets a waypoint a body can stand on, and 8-way links to
 *                   its neighbours when the straight walk between waypoints is clear; findPath is
 *                   an A* search over it (integer costs, deterministic tie-breaks).
 *
 * Integers only (mm). Buckets of 8 m keep the solid lookups to a handful per query.
 */
import { floorDiv, lengthMilli, projectOnSegment } from "./imath";
import {
  AGENT_RADIUS_MILLI,
  HALF_EXTENT_MILLI,
  insideClimbTop,
  insideRectMilli,
  MAX_SLOPE_PERMILLE,
  NAV_SIZE,
  ORIGIN_MILLI,
  WADE_DEPTH_MILLI,
  WATER_LEVEL_MILLI,
  deckAt,
  heightAtMilli,
  insideFootprint,
  insideGrid,
  navCellCentre,
  navIndexAt,
  slopePermilleAt,
  world,
  type Climb,
  type Foliage,
  type PointMilli,
  type Structure,
  type World,
} from "./world";

/**
 * What a body is on (footing): nothing, land, shallow water (wading), a deck, deep water
 * (swimming) or a structure's top. footingAt is the ground level only (none, land, wade or
 * deck: what the nav graph and the bots' paths use); footingFor adds swimming and tops, picked
 * by the body's height.
 */
export const FOOTING = { none: 0, land: 1, wade: 2, deck: 3, swim: 4, top: 5 } as const;
export type Footing = (typeof FOOTING)[keyof typeof FOOTING];

/** A deck at least this high over the water lets a swimmer pass under it (the rope bridges), mm. */
const DECK_HEADROOM_MILLI = 600;
/** A body this far or more under a deck's top is under it (swimming), not on it, mm. */
const DECK_UNDER_MILLI = 450;
/** The swim field's cells (mm): the heightfield's 2 m grid. */
export const SWIM_CELL_MILLI = 2000;
const SWIM_SIZE = floorDiv(2 * HALF_EXTENT_MILLI, SWIM_CELL_MILLI);
/** A swimmer climbs out onto ground no higher than this over the water, mm (rules.stepUpMilli). */
const SWIM_EXIT_RISE_MILLI = 450;
/** A body this far under a climbable top's surface or higher (and over its area) is on it, mm (rules.stepUpMilli). */
const TOP_SNAP_MILLI = 450;

const BUCKET_MILLI = 8000;
const BUCKETS = floorDiv(2 * HALF_EXTENT_MILLI, BUCKET_MILLI);
/** Trunks and rocks block bodies up to this height over their base, mm (a jump doesn't clear them). */
export const TRUNK_HEIGHT_MILLI = 3000;
/** Sight is sampled this often along a line, mm. */
const SIGHT_STEP_MILLI = 1000;
/** A nav link's straight walk is sampled this often, mm. */
const LINK_STEP_MILLI = 400;
/** The steepest rise between two link samples a walk takes, mm (rules.stepUpMilli). */
const LINK_RISE_MILLI = 450;

/** The 8 nav directions (dx, dz in cells) and their costs (10 straight, 14 diagonal). */
export const NAV_DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];
const DIR_COST = [10, 10, 10, 10, 14, 14, 14, 14];
/** The 4 straight nav directions. */
const STRAIGHT_DIRS = NAV_DIRS.slice(0, 4);
/** Index of the opposite direction. */
const DIR_BACK = [1, 0, 3, 2, 7, 6, 5, 4];

interface DeckBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface RoyaleSpace {
  world: World;
  /** Solid structures whose footprint (grown by a body's radius) touches each bucket. */
  structures: Structure[][];
  /** The climb (index into world.climbs) of each climbable structure. */
  climbOf: Map<Structure, number>;
  /** Solid foliage (trunks, rocks) whose radius (grown by a body's radius) touches each bucket. */
  trunks: Foliage[][];
  decks: DeckBox[];
  /** Per nav cell: 1 when it has a waypoint on the island's main walkable body. */
  wpOk: Uint8Array;
  wpX: Int32Array;
  wpZ: Int32Array;
  /** Per nav cell: bit d set when the straight walk to its NAV_DIRS[d] neighbour is clear. */
  links: Uint8Array;
  /** Per nav cell: 1 when its waypoint stands in shallow water (a slow cell). */
  wade: Uint8Array;
  /** Every usable cell, in index order. */
  cells: Int32Array;
  /**
   * The swim field, per 2 m cell (SWIM_CELL_MILLI, row-major from the grid's corner): 0 on a
   * cell with a shore point a swimmer climbs out onto (low, on the island's main body, next to
   * the water), the swim steps (4-way) from there across the water, -1 elsewhere.
   * swimTowardShore follows it downhill.
   */
  swimField: Int32Array;
  /** Per swim cell: where to head in it (its shore point, or its water point nearest the centre), mm. */
  swimTargetX: Int32Array;
  swimTargetZ: Int32Array;
}

const cache = new WeakMap<World, RoyaleSpace>();

/** The space of a world (built on first use, then cached). */
export function royaleSpace(w: World = world()): RoyaleSpace {
  let space = cache.get(w);
  if (!space) {
    space = buildSpace(w);
    cache.set(w, space);
  }
  return space;
}

function bucketOf(v: number): number {
  const b = floorDiv(v - ORIGIN_MILLI, BUCKET_MILLI);
  return b < 0 ? 0 : b >= BUCKETS ? BUCKETS - 1 : b;
}

function bucketIndex(x: number, z: number): number {
  return bucketOf(z) * BUCKETS + bucketOf(x);
}

function addToBuckets<T>(buckets: T[][], item: T, minX: number, maxX: number, minZ: number, maxZ: number): void {
  for (let bz = bucketOf(minZ); bz <= bucketOf(maxZ); bz += 1) {
    for (let bx = bucketOf(minX); bx <= bucketOf(maxX); bx += 1) buckets[bz * BUCKETS + bx]!.push(item);
  }
}

function buildSpace(w: World): RoyaleSpace {
  const structures: Structure[][] = Array.from({ length: BUCKETS * BUCKETS }, () => []);
  const trunks: Foliage[][] = Array.from({ length: BUCKETS * BUCKETS }, () => []);
  const pad = AGENT_RADIUS_MILLI + 50;
  for (const s of w.structures) {
    if (!s.solid) continue;
    const hx = floorDiv(s.w, 2) + pad;
    const hz = (s.shape === "cylinder" ? floorDiv(s.w, 2) : floorDiv(s.d, 2)) + pad;
    addToBuckets(structures, s, s.x - hx, s.x + hx, s.z - hz, s.z + hz);
  }
  for (const f of w.foliage) {
    if (f.solidRadius <= 0) continue;
    const r = f.solidRadius + pad;
    addToBuckets(trunks, f, f.x - r, f.x + r, f.z - r, f.z + r);
  }
  const decks = w.decks.map((d) => ({
    minX: Math.min(d.a.x, d.b.x) - d.halfWidth,
    maxX: Math.max(d.a.x, d.b.x) + d.halfWidth,
    minZ: Math.min(d.a.z, d.b.z) - d.halfWidth,
    maxZ: Math.max(d.a.z, d.b.z) + d.halfWidth,
  }));
  const count = NAV_SIZE * NAV_SIZE;
  const climbOf = new Map<Structure, number>();
  w.climbs.forEach((c, i) => climbOf.set(w.structures[c.structureIndex]!, i));
  const space: RoyaleSpace = {
    world: w,
    structures,
    climbOf,
    trunks,
    decks,
    wpOk: new Uint8Array(count),
    wpX: new Int32Array(count),
    wpZ: new Int32Array(count),
    links: new Uint8Array(count),
    wade: new Uint8Array(count),
    cells: new Int32Array(0),
    swimField: new Int32Array(SWIM_SIZE * SWIM_SIZE).fill(-1),
    swimTargetX: new Int32Array(SWIM_SIZE * SWIM_SIZE),
    swimTargetZ: new Int32Array(SWIM_SIZE * SWIM_SIZE),
  };
  buildWaypoints(space);
  buildLinks(space);
  keepMainBody(space);
  buildSwimField(space);
  return space;
}

/* ------------------------------------------------------------------ footing */

function onDeck(space: RoyaleSpace, x: number, z: number): boolean {
  for (const box of space.decks) {
    if (x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ) return deckAt(x, z, space.world) !== null;
  }
  return false;
}

/**
 * Whether a solid footprint, grown by `margin`, covers (x, z) below height `y` (any height when
 * y is null). A climbable structure is solid only up to its top's surface, and above it only
 * where something stands on the top (its blocks, grown by `margin`).
 */
export function structureAt(space: RoyaleSpace, x: number, z: number, margin: number, y: number | null = null): Structure | null {
  for (const s of space.structures[bucketIndex(x, z)]!) {
    if (y !== null && y >= s.y + s.h) continue;
    if (!insideFootprint(s, x, z, margin)) continue;
    if (y !== null) {
      const c = space.climbOf.get(s);
      if (c !== undefined) {
        const climb = space.world.climbs[c]!;
        if (y >= climb.top.y && !climb.blocks.some((r) => insideRectMilli(r, x, z, margin))) continue;
      }
    }
    return s;
  }
  return null;
}

/** How high the solid at (x, z) reaches there (a climbable's top, or its blocks' full height), or null for none. */
function solidTopAt(space: RoyaleSpace, s: Structure, x: number, z: number): number {
  const c = space.climbOf.get(s);
  if (c === undefined) return s.y + s.h;
  const climb = space.world.climbs[c]!;
  return climb.blocks.some((r) => insideRectMilli(r, x, z)) ? s.y + s.h : climb.top.y;
}

/**
 * The highest solid surface under a body at height `y` over (x, z): the top of a footprint
 * (exactly, no margin) that reaches no higher than y, or null when there's none. An airborne
 * body over a roof holds over it rather than sinking in.
 */
export function solidFloorAt(space: RoyaleSpace, x: number, z: number, y: number): number | null {
  let best: number | null = null;
  for (const s of space.structures[bucketIndex(x, z)]!) {
    if (!insideFootprint(s, x, z, 0)) continue;
    const top = solidTopAt(space, s, x, z);
    if (top <= y && (best === null || top > best)) best = top;
  }
  return best;
}

/** The climb (index into world.climbs) whose top a body at height `y` over (x, z) stands on, or -1. */
export function topAt(space: RoyaleSpace, x: number, z: number, y: number): number {
  const climbs = space.world.climbs;
  for (let i = 0; i < climbs.length; i += 1) {
    const top = climbs[i]!.top;
    if (y >= top.y - TOP_SNAP_MILLI && insideClimbTop(top, x, z)) return i;
  }
  return -1;
}

/** The climb of a structure, if it has one. */
export function climbOfStructure(space: RoyaleSpace, s: Structure): Climb | null {
  const c = space.climbOf.get(s);
  return c === undefined ? null : space.world.climbs[c]!;
}

/** The trunk or rock (grown by `margin`) covering (x, z) below height `y` (any height when null), if any. */
export function trunkAt(space: RoyaleSpace, x: number, z: number, margin: number, y: number | null = null): Foliage | null {
  for (const f of space.trunks[bucketIndex(x, z)]!) {
    if (y !== null && y >= f.y + TRUNK_HEIGHT_MILLI) continue;
    const r = f.solidRadius + margin;
    const dx = x - f.x;
    const dz = z - f.z;
    if (dx * dx + dz * dz < r * r) return f;
  }
  return null;
}

/**
 * structureAt and trunkAt for any margin: the buckets are padded for a body's radius, so a wider
 * disc (a car's) looks in every bucket its margin reaches. The solid structure (below height y,
 * by structureAt's rules) or the trunk within `margin` of (x, z), else null.
 */
export function solidNear(space: RoyaleSpace, x: number, z: number, margin: number, y: number | null = null): Structure | Foliage | null {
  const reach = Math.max(0, margin - AGENT_RADIUS_MILLI);
  const minX = bucketOf(x - reach);
  const maxX = bucketOf(x + reach);
  const minZ = bucketOf(z - reach);
  const maxZ = bucketOf(z + reach);
  for (let bz = minZ; bz <= maxZ; bz += 1) {
    for (let bx = minX; bx <= maxX; bx += 1) {
      const bucket = bz * BUCKETS + bx;
      for (const s of space.structures[bucket]!) {
        if (y !== null && y >= s.y + s.h) continue;
        if (!insideFootprint(s, x, z, margin)) continue;
        if (y !== null) {
          const c = space.climbOf.get(s);
          if (c !== undefined) {
            const climb = space.world.climbs[c]!;
            if (y >= climb.top.y && !climb.blocks.some((r) => insideRectMilli(r, x, z, margin))) continue;
          }
        }
        return s;
      }
      for (const f of space.trunks[bucket]!) {
        if (y !== null && y >= f.y + TRUNK_HEIGHT_MILLI) continue;
        const r = f.solidRadius + margin;
        const dx = x - f.x;
        const dz = z - f.z;
        if (dx * dx + dz * dz < r * r) return f;
      }
    }
  }
  return null;
}

/** Whether (x, z) is within `margin` of a deck (a car keeps off the pier and the rope bridges). */
export function deckNear(space: RoyaleSpace, x: number, z: number, margin: number): boolean {
  const decks = space.world.decks;
  for (let i = 0; i < decks.length; i += 1) {
    const box = space.decks[i]!;
    if (x < box.minX - margin || x > box.maxX + margin || z < box.minZ - margin || z > box.maxZ + margin) continue;
    const deck = decks[i]!;
    if (projectOnSegment(x, z, deck.a.x, deck.a.z, deck.b.x, deck.b.z).distance <= deck.halfWidth + margin) return true;
  }
  return false;
}

/**
 * What a body centred at (x, z) stands on. A deck carries it; otherwise it needs a body's radius
 * clear of solid footprints and trunks, water no deeper than wading depth, and a slope within
 * MAX_SLOPE_PERMILLE. Anything it may stand on is walkable by world.isWalkableAt too.
 */
export function footingAt(space: RoyaleSpace, x: number, z: number): Footing {
  if (!insideGrid(x, z)) return FOOTING.none;
  if (onDeck(space, x, z)) return FOOTING.deck;
  if (structureAt(space, x, z, AGENT_RADIUS_MILLI) !== null) return FOOTING.none;
  const w = space.world;
  const depth = WATER_LEVEL_MILLI - heightAtMilli(x, z, w);
  if (depth > WADE_DEPTH_MILLI) return FOOTING.none;
  if (slopePermilleAt(x, z, w) > MAX_SLOPE_PERMILLE) return FOOTING.none;
  if (trunkAt(space, x, z, AGENT_RADIUS_MILLI) !== null) return FOOTING.none;
  return depth > 0 ? FOOTING.wade : FOOTING.land;
}

/** The height a body stands at over (x, z): a deck's top where there is one, else the terrain. */
export function standY(space: RoyaleSpace, x: number, z: number): number {
  if (onDeck(space, x, z)) {
    const deck = deckAt(x, z, space.world);
    if (deck) return deck.top;
  }
  return heightAtMilli(x, z, space.world);
}

/**
 * Whether a body at (x, z) swims there: water it can't stand in (deeper than wading depth, or
 * a bank too steep to stand on), inside the grid, a body's radius clear of solid footprints,
 * and not under a deck too low to pass beneath.
 */
export function swimAt(space: RoyaleSpace, x: number, z: number): boolean {
  if (!insideGrid(x, z)) return false;
  const w = space.world;
  const depth = WATER_LEVEL_MILLI - heightAtMilli(x, z, w);
  if (depth <= 0) return false;
  if (depth <= WADE_DEPTH_MILLI && slopePermilleAt(x, z, w) <= MAX_SLOPE_PERMILLE) return false;
  if (onDeck(space, x, z)) {
    const deck = deckAt(x, z, w);
    if (deck && deck.top - WATER_LEVEL_MILLI < DECK_HEADROOM_MILLI) return false;
  }
  return structureAt(space, x, z, AGENT_RADIUS_MILLI) === null;
}

/** Where a swimmer's feet are over (x, z): `depth` under the water surface, or on the bed where it's shallower. */
export function swimY(space: RoyaleSpace, x: number, z: number, depth: number): number {
  return Math.max(WATER_LEVEL_MILLI - depth, heightAtMilli(x, z, space.world));
}

/** What footingFor found besides the footing: the height a body's feet go to there (mm). */
export interface SurfaceProbe {
  y: number;
}

/**
 * What a body at height `y` over (x, z) is on, and (in `out.y`) the height its feet go to: a
 * climbable structure's top (when it's at the top's height or over it), the ground level
 * (footingAt: land, wade or a deck, at standY), deep water (swim, at swimY for a swim depth of
 * `swimDepth`), or none. A body well under a high deck is under it, so it swims there.
 */
export function footingFor(space: RoyaleSpace, x: number, z: number, y: number, swimDepth: number, out: SurfaceProbe): Footing {
  const climb = topAt(space, x, z, y);
  if (climb >= 0) {
    out.y = space.world.climbs[climb]!.top.y;
    return FOOTING.top;
  }
  const ground = footingAt(space, x, z);
  if (ground !== FOOTING.none) {
    const stand = standY(space, x, z);
    if (ground === FOOTING.deck && y <= stand - DECK_UNDER_MILLI && swimAt(space, x, z)) {
      out.y = swimY(space, x, z, swimDepth);
      return FOOTING.swim;
    }
    out.y = stand;
    return ground;
  }
  if (swimAt(space, x, z)) {
    out.y = swimY(space, x, z, swimDepth);
    return FOOTING.swim;
  }
  out.y = heightAtMilli(x, z, space.world);
  return FOOTING.none;
}

/* ------------------------------------------------------------------ swimming to shore */

function swimCellOf(v: number): number {
  const c = floorDiv(v - ORIGIN_MILLI, SWIM_CELL_MILLI);
  return c < 0 ? 0 : c >= SWIM_SIZE ? SWIM_SIZE - 1 : c;
}

/** Samples per swim cell side (every 500 mm), and the sample offsets in a cell, nearest its centre first. */
const SWIM_SAMPLES = 4;
const SWIM_SAMPLE_MILLI = floorDiv(SWIM_CELL_MILLI, SWIM_SAMPLES);
const SWIM_OFFSETS: readonly (readonly [number, number])[] = (() => {
  const out: [number, number][] = [];
  const half = floorDiv(SWIM_SAMPLE_MILLI, 2);
  for (let j = 0; j < SWIM_SAMPLES; j += 1) for (let i = 0; i < SWIM_SAMPLES; i += 1) out.push([half + i * SWIM_SAMPLE_MILLI, half + j * SWIM_SAMPLE_MILLI]);
  const c = floorDiv(SWIM_CELL_MILLI, 2);
  return out.sort((a, b) => (a[0] - c) ** 2 + (a[1] - c) ** 2 - ((b[0] - c) ** 2 + (b[1] - c) ** 2));
})();

/** A shore a swimmer climbs out on: standable land or shallows, at most SWIM_EXIT_RISE_MILLI over the water, on the main body. */
function shoreAt(space: RoyaleSpace, x: number, z: number): boolean {
  const kind = footingAt(space, x, z);
  return (kind === FOOTING.land || kind === FOOTING.wade) && standY(space, x, z) <= WATER_LEVEL_MILLI + SWIM_EXIT_RISE_MILLI && onMainBody(space, x, z);
}

/**
 * The swim field, on 2 m cells sampled every 500 mm (only where the heightfield crosses the
 * shoreline; deep cells are water throughout, high ones dry): a cell holding a shore point next
 * to swimmable water is 0 and keeps that point as its target; a cell holding swimmable water
 * keeps the water point nearest its centre as its target; a breadth-first search (4-way)
 * spreads the steps from the shore cells across the water.
 */
function buildSwimField(space: RoyaleSpace): void {
  const w = space.world;
  const field = space.swimField;
  const count = SWIM_SIZE * SWIM_SIZE;
  const water = new Uint8Array(count);
  const queue = new Int32Array(count);
  let tail = 0;
  for (let iz = 0; iz < SWIM_SIZE; iz += 1) {
    const z0 = ORIGIN_MILLI + iz * SWIM_CELL_MILLI;
    for (let ix = 0; ix < SWIM_SIZE; ix += 1) {
      const x0 = ORIGIN_MILLI + ix * SWIM_CELL_MILLI;
      const i = iz * SWIM_SIZE + ix;
      // The cell's corners on the heightfield (the swim cells are its cells).
      let low = Number.MAX_SAFE_INTEGER;
      let high = Number.MIN_SAFE_INTEGER;
      for (const [cx, cz] of [
        [0, 0],
        [SWIM_CELL_MILLI, 0],
        [0, SWIM_CELL_MILLI],
        [SWIM_CELL_MILLI, SWIM_CELL_MILLI],
      ] as const) {
        const h = heightAtMilli(x0 + cx, z0 + cz, w);
        low = Math.min(low, h);
        high = Math.max(high, h);
      }
      if (low > WATER_LEVEL_MILLI + SWIM_EXIT_RISE_MILLI) continue;
      let shore = -1;
      let wet = -1;
      for (let k = 0; k < SWIM_OFFSETS.length; k += 1) {
        const x = x0 + SWIM_OFFSETS[k]![0];
        const z = z0 + SWIM_OFFSETS[k]![1];
        if (swimAt(space, x, z)) {
          if (wet < 0) wet = k;
          if (high < -WADE_DEPTH_MILLI - 400) break;
        } else if (shore < 0 && high > -WADE_DEPTH_MILLI && shoreAt(space, x, z)) {
          const step = SWIM_SAMPLE_MILLI;
          if (swimAt(space, x + step, z) || swimAt(space, x - step, z) || swimAt(space, x, z + step) || swimAt(space, x, z - step)) shore = k;
        }
      }
      if (shore >= 0) {
        field[i] = 0;
        space.swimTargetX[i] = x0 + SWIM_OFFSETS[shore]![0];
        space.swimTargetZ[i] = z0 + SWIM_OFFSETS[shore]![1];
        queue[tail++] = i;
      } else if (wet >= 0) {
        water[i] = 1;
        space.swimTargetX[i] = x0 + SWIM_OFFSETS[wet]![0];
        space.swimTargetZ[i] = z0 + SWIM_OFFSETS[wet]![1];
      }
    }
  }
  for (let head = 0; head < tail; head += 1) {
    const at = queue[head]!;
    const ix = at % SWIM_SIZE;
    const iz = floorDiv(at, SWIM_SIZE);
    for (const [dx, dz] of STRAIGHT_DIRS) {
      const nx = ix + dx;
      const nz = iz + dz;
      if (nx < 0 || nz < 0 || nx >= SWIM_SIZE || nz >= SWIM_SIZE) continue;
      const n = nz * SWIM_SIZE + nx;
      if (!water[n] || field[n] !== -1) continue;
      field[n] = field[at]! + 1;
      queue[tail++] = n;
    }
  }
}

/**
 * For a swimmer at (x, z): the point to head for on the way to the nearest shore it can climb
 * out on (its own cell's shore point, or the water point of the neighbouring cell nearer the
 * shore), or null when no shore is reachable from here.
 */
export function swimTowardShore(space: RoyaleSpace, x: number, z: number): PointMilli | null {
  const ix = swimCellOf(x);
  const iz = swimCellOf(z);
  const field = space.swimField;
  const own = iz * SWIM_SIZE + ix;
  if (field[own] === 0) return { x: space.swimTargetX[own]!, z: space.swimTargetZ[own]! };
  let best = -1;
  let bestSteps = field[own]! < 0 ? Number.MAX_SAFE_INTEGER : field[own]!;
  for (const [dx, dz] of STRAIGHT_DIRS) {
    const nx = ix + dx;
    const nz = iz + dz;
    if (nx < 0 || nz < 0 || nx >= SWIM_SIZE || nz >= SWIM_SIZE) continue;
    const n = nz * SWIM_SIZE + nx;
    const steps = field[n]!;
    if (steps < 0 || steps >= bestSteps) continue;
    best = n;
    bestSteps = steps;
  }
  return best < 0 ? null : { x: space.swimTargetX[best]!, z: space.swimTargetZ[best]! };
}

/* ------------------------------------------------------------------ sight */

/**
 * The first point where the line from a to b is blocked (by the terrain, or by a solid footprint
 * below its top), sampled every metre; null when the line is clear.
 */
export function sightBlock(
  space: RoyaleSpace,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): { x: number; y: number; z: number } | null {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const steps = Math.max(1, floorDiv(lengthMilli(dx, dz) + SIGHT_STEP_MILLI - 1, SIGHT_STEP_MILLI));
  const w = space.world;
  for (let i = 1; i < steps; i += 1) {
    const px = ax + floorDiv(dx * i, steps);
    const py = ay + floorDiv(dy * i, steps);
    const pz = az + floorDiv(dz * i, steps);
    if (heightAtMilli(px, pz, w) > py || structureAt(space, px, pz, 0, py) !== null) return { x: px, y: py, z: pz };
  }
  return null;
}

/** Snow in flight is checked this often, mm: finer than the thinnest wall or trunk. */
const SNOW_STEP_MILLI = 400;
/** A deck stops snow through this much under its top, mm; lower than that, it flies under the bridge. */
const DECK_THICKNESS_MILLI = 500;

/** Whether snow at (x, y, z) is in something solid: the ground, a footprint below its top, a trunk or rock, or a deck. */
function solidToSnow(space: RoyaleSpace, x: number, y: number, z: number): boolean {
  if (heightAtMilli(x, z, space.world) > y || structureAt(space, x, z, 0, y) !== null || trunkAt(space, x, z, 0, y) !== null) return true;
  if (!onDeck(space, x, z)) return false;
  const top = standY(space, x, z);
  return y < top && y >= top - DECK_THICKNESS_MILLI;
}

/**
 * Where snow flying straight from a to b (b included) meets something solid: the last clear point
 * before it, within a centimetre or so; null when nothing is in the way.
 */
export function snowBlock(space: RoyaleSpace, ax: number, ay: number, az: number, bx: number, by: number, bz: number): { x: number; y: number; z: number } | null {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const steps = Math.max(1, floorDiv(lengthMilli(lengthMilli(dx, dz), dy) + SNOW_STEP_MILLI - 1, SNOW_STEP_MILLI));
  const parts = steps * 32;
  const at = (i: number): [number, number, number] => [ax + floorDiv(dx * i, parts), ay + floorDiv(dy * i, parts), az + floorDiv(dz * i, parts)];
  for (let i = 1; i <= steps; i += 1) {
    if (!solidToSnow(space, ...at(i * 32))) continue;
    let clear = (i - 1) * 32;
    let solid = i * 32;
    while (solid - clear > 1) {
      const mid = (clear + solid) >> 1;
      if (solidToSnow(space, ...at(mid))) solid = mid;
      else clear = mid;
    }
    const [x, y, z] = at(clear);
    return { x, y, z };
  }
  return null;
}

export function lineOfSight(space: RoyaleSpace, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  return sightBlock(space, ax, ay, az, bx, by, bz) === null;
}

/* ------------------------------------------------------------------ walking */

/**
 * Whether a body can walk the straight line from a to b: every LINK_STEP_MILLI it has footing,
 * and the stand height never rises or falls more than LINK_RISE_MILLI between samples.
 */
export function walkSegment(space: RoyaleSpace, ax: number, az: number, bx: number, bz: number): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const steps = Math.max(1, floorDiv(lengthMilli(dx, dz) + LINK_STEP_MILLI - 1, LINK_STEP_MILLI));
  let last = standY(space, ax, az);
  if (footingAt(space, ax, az) === FOOTING.none) return false;
  for (let i = 1; i <= steps; i += 1) {
    const px = ax + floorDiv(dx * i, steps);
    const pz = az + floorDiv(dz * i, steps);
    if (footingAt(space, px, pz) === FOOTING.none) return false;
    const y = standY(space, px, pz);
    if (y - last > LINK_RISE_MILLI || last - y > LINK_RISE_MILLI) return false;
    last = y;
  }
  return true;
}

/* ------------------------------------------------------------------ the nav graph */

/** Sub-points a cell's waypoint may sit on when its centre is blocked, nearest the centre first. */
const WAYPOINT_OFFSETS: readonly (readonly [number, number])[] = (() => {
  const out: [number, number][] = [];
  for (let oz = -1600; oz <= 1600; oz += 800) for (let ox = -1600; ox <= 1600; ox += 800) out.push([ox, oz]);
  // Nearest first; equal distances keep raster order (stable sort).
  return out.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]));
})();

function buildWaypoints(space: RoyaleSpace): void {
  for (let index = 0; index < NAV_SIZE * NAV_SIZE; index += 1) {
    const c = navCellCentre(index);
    for (const [ox, oz] of WAYPOINT_OFFSETS) {
      const kind = footingAt(space, c.x + ox, c.z + oz);
      if (kind === FOOTING.none) continue;
      space.wpOk[index] = 1;
      space.wpX[index] = c.x + ox;
      space.wpZ[index] = c.z + oz;
      space.wade[index] = kind === FOOTING.wade ? 1 : 0;
      break;
    }
  }
}

/** The neighbour of `index` in direction d, or -1 off the grid. */
export function navStep(index: number, d: number): number {
  const ix = (index % NAV_SIZE) + NAV_DIRS[d]![0];
  const iz = floorDiv(index, NAV_SIZE) + NAV_DIRS[d]![1];
  if (ix < 0 || iz < 0 || ix >= NAV_SIZE || iz >= NAV_SIZE) return -1;
  return iz * NAV_SIZE + ix;
}

function buildLinks(space: RoyaleSpace): void {
  for (let index = 0; index < NAV_SIZE * NAV_SIZE; index += 1) {
    if (!space.wpOk[index]) continue;
    // Each pair once (directions 0, 2, 4, 5 reach every neighbour pair), both bits set.
    for (const d of [0, 2, 4, 5]) {
      const n = navStep(index, d);
      if (n < 0 || !space.wpOk[n]) continue;
      if (!walkSegment(space, space.wpX[index]!, space.wpZ[index]!, space.wpX[n]!, space.wpZ[n]!)) continue;
      space.links[index]! |= 1 << d;
      space.links[n]! |= 1 << DIR_BACK[d]!;
    }
  }
}

/** Keeps only the cells linked to Launch Plaza's (the island's main body): islets and cut-off ledges drop out. */
function keepMainBody(space: RoyaleSpace): void {
  const count = NAV_SIZE * NAV_SIZE;
  const plaza = space.world.places[0]!.rally;
  const start = nearestCellRaw(space, plaza.x, plaza.z);
  const seen = new Uint8Array(count);
  const queue = new Int32Array(count);
  let head = 0;
  let tail = 0;
  if (start >= 0) {
    seen[start] = 1;
    queue[tail++] = start;
  }
  while (head < tail) {
    const at = queue[head++]!;
    for (let d = 0; d < 8; d += 1) {
      if ((space.links[at]! & (1 << d)) === 0) continue;
      const n = navStep(at, d);
      if (seen[n]) continue;
      seen[n] = 1;
      queue[tail++] = n;
    }
  }
  const cells: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if (seen[i]) cells.push(i);
    else {
      space.wpOk[i] = 0;
      space.links[i] = 0;
    }
  }
  space.cells = Int32Array.from(cells);
}

function nearestCellRaw(space: RoyaleSpace, x: number, z: number): number {
  const home = navIndexAt(clampToGrid(x), clampToGrid(z));
  const hx = home % NAV_SIZE;
  const hz = floorDiv(home, NAV_SIZE);
  for (let ring = 0; ring < NAV_SIZE; ring += 1) {
    let best = -1;
    let bestD = 0;
    for (let iz = hz - ring; iz <= hz + ring; iz += 1) {
      for (let ix = hx - ring; ix <= hx + ring; ix += 1) {
        if (ix < 0 || iz < 0 || ix >= NAV_SIZE || iz >= NAV_SIZE) continue;
        if (Math.max(Math.abs(ix - hx), Math.abs(iz - hz)) !== ring) continue;
        const i = iz * NAV_SIZE + ix;
        if (!space.wpOk[i]) continue;
        const dx = space.wpX[i]! - x;
        const dz = space.wpZ[i]! - z;
        const d = dx * dx + dz * dz;
        if (best < 0 || d < bestD) {
          best = i;
          bestD = d;
        }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

function clampToGrid(v: number): number {
  return v < ORIGIN_MILLI ? ORIGIN_MILLI : v > HALF_EXTENT_MILLI ? HALF_EXTENT_MILLI : v;
}

/** The usable nav cell nearest (x, z) (its own when usable, else the nearest waypoint ring by ring). */
export function nearestNavCell(space: RoyaleSpace, x: number, z: number): number {
  const own = navIndexAt(clampToGrid(x), clampToGrid(z));
  if (own >= 0 && space.wpOk[own]) return own;
  return nearestCellRaw(space, x, z);
}

/** Whether (x, z) lies on the island's main walkable body (its nav cell has a waypoint there). */
export function onMainBody(space: RoyaleSpace, x: number, z: number): boolean {
  const own = navIndexAt(x, z);
  return own >= 0 && space.wpOk[own] === 1;
}

/** The nearest place a body can land to (x, z): a waypoint of the nearest usable nav cell. */
export function nearestLanding(space: RoyaleSpace, x: number, z: number): PointMilli {
  const cell = nearestNavCell(space, x, z);
  return { x: space.wpX[cell]!, z: space.wpZ[cell]! };
}

/* ------------------------------------------------------------------ A* */

const N = NAV_SIZE * NAV_SIZE;
const gScore = new Int32Array(N);
const parent = new Int32Array(N);
const stamp = new Int32Array(N);
const closed = new Int32Array(N);
let generation = 0;
const heapKey: number[] = [];
const heapCell: number[] = [];

function heapPush(key: number, cell: number): void {
  let i = heapKey.length;
  heapKey.push(key);
  heapCell.push(cell);
  while (i > 0) {
    const up = (i - 1) >> 1;
    if (heapKey[up]! <= key) break;
    heapKey[i] = heapKey[up]!;
    heapCell[i] = heapCell[up]!;
    i = up;
  }
  heapKey[i] = key;
  heapCell[i] = cell;
}

function heapPop(): number {
  const top = heapCell[0]!;
  const lastKey = heapKey.pop()!;
  const lastCell = heapCell.pop()!;
  const size = heapKey.length;
  if (size > 0) {
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= size) break;
      const r = l + 1;
      const c = r < size && heapKey[r]! < heapKey[l]! ? r : l;
      if (heapKey[c]! >= lastKey) break;
      heapKey[i] = heapKey[c]!;
      heapCell[i] = heapCell[c]!;
      i = c;
    }
    heapKey[i] = lastKey;
    heapCell[i] = lastCell;
  }
  return top;
}

function octile(a: number, b: number): number {
  const dx = Math.abs((a % NAV_SIZE) - (b % NAV_SIZE));
  const dz = Math.abs(floorDiv(a, NAV_SIZE) - floorDiv(b, NAV_SIZE));
  return dx > dz ? 10 * dx + 4 * dz : 10 * dz + 4 * dx;
}

/**
 * A* over the nav graph from cell `from` to cell `to` (both usable): the cells to walk through,
 * `from` excluded and `to` included ([] when they are the same cell), or null when `to` can't be
 * reached within `maxExpand` expansions. Costs are 10 a straight step and 14 a diagonal, doubled
 * into or out of shallow water; the octile heuristic keeps it exact. Ties break on the cell
 * index, so a search is deterministic.
 */
export function findPath(space: RoyaleSpace, from: number, to: number, maxExpand = 6000): number[] | null {
  if (from < 0 || to < 0 || !space.wpOk[from] || !space.wpOk[to]) return null;
  if (from === to) return [];
  generation += 1;
  if (generation > 0x3fffffff) {
    generation = 1;
    stamp.fill(0);
    closed.fill(0);
  }
  heapKey.length = 0;
  heapCell.length = 0;
  stamp[from] = generation;
  gScore[from] = 0;
  parent[from] = -1;
  heapPush(octile(from, to) * 8192 + from, from);
  let expanded = 0;
  while (heapKey.length > 0) {
    const at = heapPop();
    if (closed[at] === generation) continue;
    closed[at] = generation;
    if (at === to) break;
    expanded += 1;
    if (expanded > maxExpand) return null;
    const links = space.links[at]!;
    const slowHere = space.wade[at]!;
    for (let d = 0; d < 8; d += 1) {
      if ((links & (1 << d)) === 0) continue;
      const n = navStep(at, d);
      if (closed[n] === generation) continue;
      const cost = DIR_COST[d]! * (slowHere || space.wade[n] ? 2 : 1);
      const g = gScore[at]! + cost;
      if (stamp[n] === generation && gScore[n]! <= g) continue;
      stamp[n] = generation;
      gScore[n] = g;
      parent[n] = at;
      heapPush((g + octile(n, to)) * 8192 + n, n);
    }
  }
  if (closed[to] !== generation) return null;
  const path: number[] = [];
  for (let at = to; at !== from; at = parent[at]!) path.push(at);
  path.reverse();
  return path;
}
