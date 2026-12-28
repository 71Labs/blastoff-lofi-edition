/**
 * The Royale: the island as data (docs/ROYALE.md, "The island" and "Architecture").
 *
 * Units and frame: INTEGER MILLIMETRES. x runs west -> east, z runs north -> south, y is up,
 * and Launch Plaza's rocket stands at the origin. The web renderer maps 1 mm to 0.001 world
 * units with no other transform, so the terrain you see is the terrain you walk on.
 *
 * The island is ~240 x 240 m inside a 288 m square heightfield on a 2 m grid (145 x 145
 * vertices). It is built once, from the authored layout below, with integer arithmetic only
 * (imath.ts: integer hashing for noise, isqrt for distances, floor division), so every
 * engine builds it bit for bit the same. test/royale-world.test.ts pins its hash.
 *
 * What it holds:
 *   heights      the heightfield (mm), row-major: index = iz * GRID_SIZE + ix
 *   ground       a ground class per vertex (sand, grass, jungle, rock, path, paving...)
 *   places       the six named places with bounds, a flattened pad, a loot tier and a rally
 *   paths        dirt paths that join the places
 *   structures   every building and prop with a footprint (solid ones block movement)
 *   climbs       the structures you can climb: a ladder on one face and a standable top
 *   decks        walkable decks over water: the Icicle Cove pier and the Frozen Falls bridges
 *   falls        the Frozen Falls waterfall (top and bottom of the drop)
 *   foliage      palms, trees, bushes, ferns, flowers and rocks (trunks and rocks are solid)
 *   lootSpawns   loot points per place (and on hilltops), with a rarity bonus
 *   dropPoints   flat, dry, clear landing points
 *   nav          a 4 m nav grid (72 x 72) for the bots' A*, with connected components
 *
 * Build it with world() (cached) and query it with heightAtMilli, isWaterAt, isWalkableAt
 * and friends. Nothing here knows about rendering.
 */
import {
  clampInt,
  fbmNoise,
  floorDiv,
  hashInt32s,
  hashInts,
  lengthMilli,
  lerpPermille,
  projectOnSegment,
  rampPermille,
  smoothPermille,
  valueNoise,
} from "./imath";

/* ------------------------------------------------------------------ units */

export const WORLD_VERSION = "royale-world-v2";
/** Heightfield cell size (mm). */
export const CELL_MILLI = 2000;
/** Cells per side; the grid has GRID_SIZE = GRID_CELLS + 1 vertices per side. */
export const GRID_CELLS = 144;
export const GRID_SIZE = GRID_CELLS + 1;
/** The grid spans -HALF_EXTENT..+HALF_EXTENT on x and z (288 m). */
export const HALF_EXTENT_MILLI = (GRID_CELLS * CELL_MILLI) / 2;
export const ORIGIN_MILLI = -HALF_EXTENT_MILLI;
/** The sea, the river and the waterfall pool all sit at this level. */
export const WATER_LEVEL_MILLI = 0;
/** Water up to this deep is wadeable (slow); deeper is not walkable. */
export const WADE_DEPTH_MILLI = 900;
/** Steeper ground than this (rise per run, permille: 700 is about 35 degrees) is not walkable. */
export const MAX_SLOPE_PERMILLE = 700;
/** Lowest and highest terrain the build can produce. */
export const SEA_FLOOR_MILLI = -9000;
export const MAX_HEIGHT_MILLI = 24000;
/** Nav grid: 4 m cells, 72 per side, aligned with the heightfield's origin. */
export const NAV_CELL_MILLI = 4000;
export const NAV_SIZE = (GRID_CELLS * CELL_MILLI) / NAV_CELL_MILLI;
/** Room a body needs beside a solid (the 3v3 agent radius). */
export const AGENT_RADIUS_MILLI = 350;
/** Ground at least this high counts as a hilltop (rarer loot). */
export const HILLTOP_MILLI = 11000;

const WORLD_SEED = 0x5eed_b1a5;
const M = 1000;
/** Authoring helper: metres (may be fractional) to integer millimetres. */
const m = (metres: number): number => Math.round(metres * M);

/* ------------------------------------------------------------------ types */

export interface PointMilli {
  x: number;
  z: number;
}

export interface Point3Milli {
  x: number;
  y: number;
  z: number;
}

export interface RectMilli {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export type PlaceId = "launch-plaza" | "mango-market" | "mist-falls" | "coconut-cove" | "airstrip" | "fuel-works";

export const PLACE_IDS: readonly PlaceId[] = ["launch-plaza", "mango-market", "mist-falls", "coconut-cove", "airstrip", "fuel-works"];

export type LootTier = "low-medium" | "medium" | "medium-high" | "high";

/** Ground classes per heightfield vertex (the renderer colours by them; footsteps later). */
export const GROUND = {
  seabed: 0,
  sand: 1,
  grass: 2,
  jungle: 3,
  rock: 4,
  path: 5,
  paving: 6,
  riverbed: 7,
} as const;
export type GroundKind = keyof typeof GROUND;
export type GroundCode = (typeof GROUND)[GroundKind];

/** A flattened pad under a place: a circle or a rectangle at `height`, blended over `margin`. */
export type Pad =
  | { shape: "circle"; x: number; z: number; radius: number; height: number; margin: number }
  | { shape: "rect"; rect: RectMilli; height: number; margin: number };

export interface Place {
  id: PlaceId;
  name: string;
  /** What it is, for the drop map. */
  blurb: string;
  centre: PointMilli;
  bounds: RectMilli;
  pad: Pad | null;
  /** The ground class painted on the pad. */
  padGround: GroundKind | null;
  lootTier: LootTier;
  /** 2 (low-medium) to 5 (high): the bots weigh drop spots by it. */
  lootValue: number;
  /** A walkable meeting point: the drop target and the bots' rotation goal. */
  rally: Point3Milli;
}

export interface Path {
  id: string;
  points: PointMilli[];
  halfWidth: number;
}

export type StructureKind =
  | "rocket"
  | "gantry"
  | "plaza"
  | "launch-pad"
  | "lamp"
  | "flag"
  | "house"
  | "stall"
  | "fountain"
  | "crate"
  | "hut"
  | "umbrella"
  | "boat"
  | "lifeguard"
  | "hangar"
  | "tower"
  | "plane"
  | "runway"
  | "helipad"
  | "windsock"
  | "tank"
  | "stack"
  | "pipe"
  | "shed"
  | "lookout"
  | "apron"
  | "barrels";

/**
 * A building or prop. Its footprint is the axis-aligned w x d box (or, for a cylinder, the
 * circle of diameter w) centred on (x, z). `facing` is in quarter turns: 0 faces +z (south),
 * 1 faces +x (east), 2 faces -z, 3 faces -x. Solid structures block movement; the rest are
 * dressing you walk through or over (decals, lamps, pipes overhead).
 */
export interface Structure {
  id: string;
  kind: StructureKind;
  place: PlaceId | null;
  shape: "box" | "cylinder";
  x: number;
  z: number;
  /** Base height: the terrain under the centre (water level for a boat). */
  y: number;
  w: number;
  d: number;
  h: number;
  facing: 0 | 1 | 2 | 3;
  solid: boolean;
  /** Style pick (colour scheme), 0..7. */
  variant: number;
}

/**
 * A standable top of a structure (a deck or a roof): the area a body's centre may stand in
 * (its rim is the edge rule: the structure's own footprint keeps you from walking off), at
 * height `y`. A box (w x d, axis-aligned) or a circle of diameter w, centred on (x, z).
 */
export interface ClimbTop {
  shape: "box" | "cylinder";
  x: number;
  z: number;
  w: number;
  d: number;
  y: number;
}

/**
 * A ladder up a structure's outside face to its top. The rails stand LADDER_STANDOFF_MILLI
 * off the face; a climbing body hangs with its centre at (x, z), a body's radius further out.
 */
export interface Ladder {
  /** The way the face looks (outward), quarter turns like Structure.facing: 0 +z, 1 +x, 2 -z, 3 -x. */
  facing: 0 | 1 | 2 | 3;
  /** The middle of the face at the ladder (mm). */
  faceX: number;
  faceZ: number;
  /** Where a climbing body's centre is (mm). */
  x: number;
  z: number;
  /** The ground at its foot and the top's surface (mm). */
  bottom: number;
  top: number;
  /** Where you step onto the top at its head (just inside the top's edge), mm. */
  topX: number;
  topZ: number;
  /** Half the rails' spacing (mm). */
  halfWidth: number;
}

/**
 * A structure you can climb: its ladder and the top it leads to. Inside the footprint the
 * structure is solid only up to the top, plus `blocks` (a hut's walls, the lifeguard tower's cabin) up to its full height:
 * a body on the top stands over its own footprint, and sight passes over the top.
 */
export interface Climb {
  id: string;
  /** The structure (Structure.id) and its index in world.structures. */
  structure: string;
  structureIndex: number;
  top: ClimbTop;
  blocks: RectMilli[];
  ladder: Ladder;
}

/** A walkable deck: a straight strip from a to b, `halfWidth` either side, its top rising linearly. */
export interface Deck {
  id: string;
  kind: "pier" | "bridge";
  place: PlaceId | null;
  a: Point3Milli;
  b: Point3Milli;
  halfWidth: number;
}

export interface Waterfall {
  /** Where the water leaves the cliff top. */
  top: Point3Milli;
  /** Where it lands in the pool (at water level). */
  bottom: Point3Milli;
  width: number;
  pool: PointMilli & { radius: number };
}

export type FoliageKind = "palm" | "tree" | "bush" | "fern" | "flower" | "rock";

export const FOLIAGE_KINDS: readonly FoliageKind[] = ["palm", "tree", "bush", "fern", "flower", "rock"];

export interface Foliage {
  kind: FoliageKind;
  x: number;
  y: number;
  z: number;
  /** Size multiplier in permille (1000 = the kind's base size). */
  scale: number;
  /** Yaw in whole degrees, 0..359. */
  turn: number;
  /** Style pick, 0..3. */
  variant: number;
  /** Trunk or rock radius that blocks movement (mm), 0 for walk-through plants. */
  solidRadius: number;
}

export interface LootSpawn {
  id: string;
  place: PlaceId | null;
  x: number;
  y: number;
  z: number;
  /** 0 open ground, 1 sheltered beside a building, 2 hilltop. */
  bonus: 0 | 1 | 2;
}

export interface DropPoint {
  x: number;
  y: number;
  z: number;
  place: PlaceId | null;
}

/** Nav cell kinds. */
export const NAV = { blocked: 0, ground: 1, wade: 2, deck: 3 } as const;
export type NavCode = (typeof NAV)[keyof typeof NAV];

export interface NavGrid {
  cellMilli: number;
  size: number;
  originMilli: number;
  /** NAV code per cell, row-major (index = iz * size + ix). */
  cells: Uint8Array;
  /** Connected component per cell (4-neighbour), -1 when blocked. */
  component: Int32Array;
  /** The component that holds Launch Plaza (the island's walkable main body). */
  mainComponent: number;
}

export interface World {
  version: string;
  cellMilli: number;
  size: number;
  originMilli: number;
  waterLevelMilli: number;
  heights: Int32Array;
  ground: Uint8Array;
  places: Place[];
  paths: Path[];
  structures: Structure[];
  /** Structures with a ladder and a standable top (tanks, lookouts, the lifeguard tower, huts, the gantry, the control tower). */
  climbs: Climb[];
  decks: Deck[];
  falls: Waterfall;
  river: PointMilli[];
  foliage: Foliage[];
  lootSpawns: LootSpawn[];
  dropPoints: DropPoint[];
  nav: NavGrid;
  /** FNV-1a of the heightfield (see heightfieldHash). */
  hash: string;
}

/* ---------------------------------------------------------- authored layout */

interface Circle {
  x: number;
  z: number;
  r: number;
}

const circle = (x: number, z: number, r: number): Circle => ({ x: m(x), z: m(z), r: m(r) });

/** The island is the union of these lobes (signed distance to the coast)... */
const LOBES: Circle[] = [
  circle(0, 0, 88),
  circle(52, -6, 58),
  circle(64, -28, 42),
  circle(64, 22, 42),
  circle(-48, 18, 60),
  circle(-32, -56, 52),
  circle(30, -56, 50),
  circle(-40, 60, 50),
  circle(36, 56, 50),
  circle(80, 90, 14),
  circle(12, 100, 12),
];
/** ...minus Icicle Cove's bay. */
const BAYS: Circle[] = [circle(52, 118, 34)];
/** The lagoon inside the bay stays shallow enough to wade. */
const LAGOON = { x: m(50), z: m(100), inner: m(16), outer: m(28), floor: -650, deep: -2600 };

interface Hill {
  x: number;
  z: number;
  r: number;
  h: number;
}
const hill = (x: number, z: number, r: number, h: number): Hill => ({ x: m(x), z: m(z), r: m(r), h: m(h) });

const HILLS: Hill[] = [
  hill(44, -58, 30, 12),
  hill(14, -80, 20, 8),
  hill(2, 58, 26, 11),
  hill(-92, 42, 18, 8),
  hill(-24, -24, 14, 3),
  hill(26, -30, 16, 5),
  hill(28, 24, 14, 4),
  hill(-4, -62, 14, 5),
  hill(-78, 82, 14, 6),
  hill(-22, 44, 12, 4),
  hill(92, 10, 10, 2),
];

/** The Frozen Falls mesa: a flat top with a cliff all round and a ridge you can climb from the market. */
const MESA = { x: m(-60), z: m(-58), top: m(15), base: m(17.5), height: m(21), wobble: m(1.6) };
const RIDGE = { a: { x: m(-61.3), z: m(-44.5), h: m(21) }, b: { x: m(-65), z: m(-10), h: m(4.2) }, halfWidth: m(3.5), side: 2000 };

/** The waterfall pool at the mesa's east foot, and the river from it to the north coast. */
const POOL = { x: m(-33), z: m(-54), radius: m(10), deep: -2400 };
const RIVER: PointMilli[] = [
  { x: m(-33), z: m(-54) },
  { x: m(-28), z: m(-68) },
  { x: m(-21), z: m(-82) },
  { x: m(-17), z: m(-96) },
  { x: m(-15), z: m(-118) },
];

const rect = (minX: number, maxX: number, minZ: number, maxZ: number): RectMilli => ({ minX: m(minX), maxX: m(maxX), minZ: m(minZ), maxZ: m(maxZ) });
const pt = (x: number, z: number): PointMilli => ({ x: m(x), z: m(z) });

interface PlaceDef extends Omit<Place, "rally"> {
  rally: PointMilli;
  /** How foliage treats the pad: none on it, palms only (the beach), or untouched. */
  foliage: "none" | "beach" | "natural";
}

const PLACE_DEFS: PlaceDef[] = [
  {
    id: "launch-plaza",
    name: "Launch Plaza",
    blurb: "A raised plaza around a big toy rocket and its pads, in the middle of the island.",
    centre: pt(0, 0),
    bounds: rect(-26, 26, -26, 26),
    pad: { shape: "circle", x: 0, z: 0, radius: m(21), height: m(7), margin: m(16) },
    padGround: "paving",
    lootTier: "high",
    lootValue: 5,
    rally: pt(0, 9),
    foliage: "none",
  },
  {
    id: "mango-market",
    name: "Momo Market",
    blurb: "A village of coloured houses around a market square, with treats under every counter.",
    centre: pt(-62, 10),
    bounds: rect(-88, -36, -12, 32),
    pad: { shape: "rect", rect: rect(-86, -38, -10, 30), height: m(4.4), margin: m(10) },
    padGround: "path",
    lootTier: "medium-high",
    lootValue: 4,
    rally: pt(-75, 10),
    foliage: "none",
  },
  {
    id: "mist-falls",
    name: "Frozen Falls",
    blurb: "A cliff, a frozen waterfall, and a river to the sea you cross on rope bridges.",
    centre: pt(-26, -66),
    bounds: rect(-50, -2, -100, -38),
    pad: { shape: "circle", x: m(-8), z: m(-48), radius: m(7), height: m(3.2), margin: m(6) },
    padGround: "grass",
    lootTier: "medium",
    lootValue: 3,
    rally: pt(-14, -57),
    foliage: "natural",
  },
  {
    id: "coconut-cove",
    name: "Icicle Cove",
    blurb: "Huts and a pier on a shallow, icy lagoon you wade through slowly.",
    centre: pt(44, 76),
    bounds: rect(20, 76, 56, 112),
    pad: { shape: "rect", rect: rect(22, 66, 58, 74), height: m(1.6), margin: m(8) },
    padGround: "sand",
    lootTier: "low-medium",
    lootValue: 2,
    rally: pt(40, 79),
    foliage: "beach",
  },
  {
    id: "airstrip",
    name: "Airstrip",
    blurb: "A clear runway with a hangar, a control tower and a cargo apron.",
    centre: pt(68, -4),
    bounds: rect(42, 94, -56, 48),
    pad: { shape: "rect", rect: rect(44, 90, -52, 44), height: m(3.6), margin: m(10) },
    padGround: "grass",
    lootTier: "high",
    lootValue: 5,
    rally: pt(62, -14),
    foliage: "none",
  },
  {
    id: "fuel-works",
    name: "Fuel Works",
    blurb: "An industrial yard of fuel tanks, pipes and crates.",
    centre: pt(-50, 62),
    bounds: rect(-74, -26, 42, 84),
    pad: { shape: "rect", rect: rect(-72, -28, 44, 82), height: m(4), margin: m(9) },
    padGround: "paving",
    lootTier: "medium",
    lootValue: 3,
    rally: pt(-47, 56),
    foliage: "none",
  },
];

const PATH_HALF_WIDTH = m(1.8);
const path = (id: string, points: [number, number][]): Path => ({ id, points: points.map(([x, z]) => pt(x, z)), halfWidth: PATH_HALF_WIDTH });

const PATHS: Path[] = [
  path("plaza-market", [[-18, 3], [-30, 5], [-40, 9]]),
  path("plaza-airstrip", [[18, -2], [32, -4], [44, -6]]),
  path("plaza-falls", [[-6, -18], [-12, -32], [-18, -44], [-20, -54]]),
  path("plaza-cove", [[10, 18], [20, 36], [30, 52], [38, 60]]),
  path("plaza-fuel", [[-10, 18], [-22, 32], [-32, 44]]),
  path("market-fuel", [[-62, 30], [-60, 38], [-56, 44]]),
  path("airstrip-cove", [[60, 44], [54, 52], [48, 58]]),
  path("plaza-lookout", [[14, -16], [26, -34], [40, -52]]),
  path("falls-bridge", [[-14, -57], [-15, -65], [-16.5, -71]]),
  path("mesa-ridge", [[-65, -12], [-63.2, -27], [-61.6, -42]]),
];

type StructureDef = Omit<Structure, "y" | "solid" | "shape"> & {
  shape?: Structure["shape"];
  solid?: boolean;
  y?: number;
  /** A climbable kind's ladder face (quarter turns, world): it gets a ladder there and a standable top. */
  ladder?: Structure["facing"];
};

/** Marks a structure climbable, its ladder on world face `facing` (0 +z, 1 +x, 2 -z, 3 -x). */
function climbable(def: StructureDef, facing: Structure["facing"]): StructureDef {
  return { ...def, ladder: facing };
}

const NON_SOLID: ReadonlySet<StructureKind> = new Set(["plaza", "launch-pad", "lamp", "flag", "umbrella", "boat", "runway", "helipad", "windsock", "pipe", "apron"]);
const CYLINDERS: ReadonlySet<StructureKind> = new Set(["rocket", "plaza", "launch-pad", "fountain", "tank", "stack", "helipad", "lamp", "flag", "umbrella", "windsock", "barrels"]);

let structureSerial = 0;
function s(
  kind: StructureKind,
  place: PlaceId | null,
  x: number,
  z: number,
  w: number,
  d: number,
  h: number,
  facing: Structure["facing"] = 0,
  variant = 0,
): StructureDef {
  structureSerial += 1;
  return { id: `${kind}-${structureSerial}`, kind, place, x: m(x), z: m(z), w: m(w), d: m(d), h: m(h), facing, variant };
}

function structureDefs(): StructureDef[] {
  structureSerial = 0;
  const lp = "launch-plaza";
  const mm = "mango-market";
  const mf = "mist-falls";
  const cc = "coconut-cove";
  const as = "airstrip";
  const fw = "fuel-works";
  return [
    // Launch Plaza: the rocket and its gantry, four pads, crate stacks in a pinwheel, lamps and flags.
    s("plaza", lp, 0, 0, 42, 42, 0.3),
    s("rocket", lp, 0, 0, 6.4, 6.4, 24),
    // The gantry's ladder runs up its back (away from the rocket) to the top platform.
    climbable(s("gantry", lp, 5.6, 0, 2.4, 2.4, 20, 3), 1),
    s("launch-pad", lp, 9, 9, 5, 5, 0.25, 0, 0),
    s("launch-pad", lp, -9, 9, 5, 5, 0.25, 0, 1),
    s("launch-pad", lp, 9, -9, 5, 5, 0.25, 0, 2),
    s("launch-pad", lp, -9, -9, 5, 5, 0.25, 0, 3),
    s("crate", lp, 15, 3, 2.4, 2.4, 2.4, 0, 1),
    s("crate", lp, -15, -3, 2.4, 2.4, 2.4, 0, 1),
    s("crate", lp, 3, -15, 2.4, 2.4, 2.4, 0, 1),
    s("crate", lp, -3, 15, 2.4, 2.4, 2.4, 0, 1),
    s("lamp", lp, 19, 0, 0.5, 0.5, 5),
    s("lamp", lp, -19, 0, 0.5, 0.5, 5),
    s("lamp", lp, 0, 19, 0.5, 0.5, 5),
    s("lamp", lp, 0, -19, 0.5, 0.5, 5),
    s("flag", lp, 14.5, 14.5, 0.4, 0.4, 7, 0, 0),
    s("flag", lp, -14.5, 14.5, 0.4, 0.4, 7, 0, 1),
    s("flag", lp, 14.5, -14.5, 0.4, 0.4, 7, 0, 1),
    s("flag", lp, -14.5, -14.5, 0.4, 0.4, 7, 0, 0),

    // Momo Market: a ring of houses facing a square of stalls round a fountain.
    s("house", mm, -79, -3, 7, 6, 6, 0, 0),
    s("house", mm, -68, -4, 7, 6, 7.5, 0, 1),
    s("house", mm, -57, -3, 7, 6, 6, 0, 2),
    s("house", mm, -46, -4, 7, 6, 7, 0, 3),
    s("house", mm, -43, 10, 6, 7, 6, 3, 4),
    s("house", mm, -44, 22, 6, 7, 7, 3, 5),
    s("house", mm, -55, 25, 7, 6, 6.5, 2, 0),
    s("house", mm, -67, 25, 7, 6, 6, 2, 2),
    s("house", mm, -79, 25, 7, 6, 7, 2, 1),
    s("house", mm, -82, 11, 6, 7, 6, 1, 3),
    s("stall", mm, -69, 6, 3.2, 2.4, 3.2, 1, 0),
    s("stall", mm, -55, 6, 3.2, 2.4, 3.2, 3, 1),
    s("stall", mm, -69, 15, 3.2, 2.4, 3.2, 1, 2),
    s("stall", mm, -55, 15, 3.2, 2.4, 3.2, 3, 3),
    s("fountain", mm, -62, 10.5, 4, 4, 1.4),
    s("crate", mm, -49, 13, 2.4, 2.4, 2.4, 0, 0),
    s("crate", mm, -71, 19.5, 2.4, 2.4, 1.2, 0, 2),
    s("lamp", mm, -50, 19, 0.5, 0.5, 4.5),
    s("lamp", mm, -74, 1, 0.5, 0.5, 4.5),

    // Frozen Falls: a ranger hut on the east bank, crates, and a lookout on the mesa top.
    climbable(s("hut", mf, -8, -48, 5, 5, 4.5, 3, 1), 3),
    s("crate", mf, -9, -62, 2.4, 2.4, 2.4, 0, 2),
    s("crate", mf, -24, -42, 2.4, 2.4, 1.2, 0, 0),
    climbable(s("lookout", null, -62, -61, 3, 3, 7.2, 0, 0), 1),
    s("flag", null, -57, -57, 0.4, 0.4, 6, 0, 0),

    // Icicle Cove: huts along the beach, umbrellas, a lifeguard tower and a boat by the pier.
    // Huts stand on stilts: a ladder up to the porch on their front (walls and roof at the back).
    climbable(s("hut", cc, 28, 66, 5, 5, 5, 0, 0), 0),
    climbable(s("hut", cc, 37, 70, 5, 5, 5.5, 0, 2), 0),
    climbable(s("hut", cc, 55, 70, 5, 5, 5, 0, 3), 0),
    climbable(s("hut", cc, 63, 64, 5, 5, 5, 3, 0), 3),
    s("umbrella", cc, 33, 81, 3, 3, 3, 0, 0),
    s("umbrella", cc, 57, 81, 3, 3, 3, 0, 1),
    s("umbrella", cc, 63, 78, 3, 3, 3, 0, 2),
    climbable(s("lifeguard", cc, 70, 78, 2.4, 2.4, 5.4, 2, 0), 2),
    s("crate", cc, 46, 64, 2.4, 2.4, 1.2, 0, 2),
    s("crate", cc, 31, 74, 2.4, 2.4, 2.4, 0, 0),
    s("boat", cc, 51.5, 97, 2.2, 5.5, 1.2, 0, 0),
    s("flag", cc, 44, 75, 0.4, 0.4, 5, 0, 1),

    // Airstrip: the runway, a hangar opening onto it, the tower, a clear cargo apron and a helipad.
    s("apron", as, 53, -7, 16, 74, 0.06),
    s("runway", as, 70, -4, 12, 86, 0.08),
    s("helipad", as, 83, -36, 12, 12, 0.12),
    s("hangar", as, 52, -30, 14, 20, 9, 1, 0),
    // The control tower: an outside ladder up its west side to the roof.
    climbable(s("tower", as, 52, 24, 5, 5, 16, 1, 0), 3),
    s("crate", as, 48, -13, 2.4, 2.4, 2.4, 0, 1),
    s("crate", as, 60, -46, 2.4, 2.4, 2.4, 0, 0),
    s("crate", as, 46, 4, 2.4, 2.4, 1.2, 0, 2),
    s("windsock", as, 84, 32, 0.4, 0.4, 6),
    s("barrels", as, 55.5, -46, 2.4, 2.4, 1.2, 0, 1),

    // Fuel Works: a concrete yard of tanks joined by overhead pipes, a flare stack, a shed and crates.
    s("apron", fw, -50, 63, 40, 34, 0.06),
    // Tanks: ladders on the yard's outer sides, clear of the pipes between them.
    climbable(s("tank", fw, -63, 52, 9, 9, 9, 0, 0), 3),
    climbable(s("tank", fw, -63, 68, 9, 9, 9, 0, 1), 3),
    climbable(s("tank", fw, -38, 52, 7, 7, 7, 0, 2), 1),
    climbable(s("tank", fw, -36, 73, 10, 10, 10, 0, 0), 1),
    s("stack", fw, -48, 48, 2.4, 2.4, 14),
    s("shed", fw, -52, 77, 8, 6, 5, 2, 0),
    s("pipe", fw, -50.5, 52, 17, 1, 5, 1, 0),
    s("pipe", fw, -63, 60, 1, 7, 6, 0, 1),
    s("pipe", fw, -37, 62.5, 1, 15, 4.5, 0, 2),
    s("crate", fw, -53, 60, 2.4, 2.4, 2.4, 0, 1),
    s("crate", fw, -45, 64, 2.4, 2.4, 2.4, 0, 0),
    s("crate", fw, -56, 66, 2.4, 2.4, 1.2, 0, 2),
    s("barrels", fw, -58, 59, 2.4, 2.4, 1.2, 0, 0),
    s("barrels", fw, -42, 77, 2.4, 2.4, 1.2, 0, 2),
    s("barrels", fw, -31, 60, 2.4, 2.4, 1.2, 0, 1),
    s("barrels", mm, -50, 2, 2.4, 2.4, 1.2, 0, 1),
    s("barrels", cc, 24, 72, 2.4, 2.4, 1.2, 0, 2),

    // A lookout on the north-east hill's top (hilltop loot), its ladder on the hill side.
    climbable(s("lookout", null, 42, -62, 3, 3, 7.6, 2, 1), 2),
  ];
}

interface DeckDef {
  id: string;
  kind: Deck["kind"];
  place: PlaceId | null;
  a: PointMilli;
  b: PointMilli;
  halfWidth: number;
  /** Fixed top (mm) for a pier; bridges rest on the banks at each end. */
  top: number | null;
}

const DECK_DEFS: DeckDef[] = [
  { id: "pier", kind: "pier", place: "coconut-cove", a: pt(46, 78), b: pt(46, 106), halfWidth: m(1.6), top: m(1.3) },
  { id: "pier-end", kind: "pier", place: "coconut-cove", a: pt(40, 106), b: pt(52, 106), halfWidth: m(1.8), top: m(1.3) },
  { id: "bridge-south", kind: "bridge", place: "mist-falls", a: pt(-32.5, -79), b: pt(-16.5, -71), halfWidth: m(1.4), top: null },
  { id: "bridge-north", kind: "bridge", place: "mist-falls", a: pt(-27.6, -91.5), b: pt(-10.4, -86.5), halfWidth: m(1.4), top: null },
];

/* ------------------------------------------------------------- heightfield */

const SALT = {
  coast: 101,
  coastFine: 102,
  rolling: 103,
  mesa: 104,
  mesaTop: 105,
  jungle: 106,
  foliage: 107,
  loot: 108,
  drop: 109,
} as const;

/** Signed distance to the coast (mm, positive inland), before noise. */
function coastDistance(x: number, z: number): number {
  let d = -Infinity;
  for (const lobe of LOBES) d = Math.max(d, lobe.r - lengthMilli(x - lobe.x, z - lobe.z));
  for (const bay of BAYS) d = Math.min(d, lengthMilli(x - bay.x, z - bay.z) - bay.r);
  return d;
}

/** The coastline wobbles ±8.5 m so the island isn't a set of circles. */
function noisyCoastDistance(x: number, z: number): number {
  const base = coastDistance(x, z);
  const coarse = floorDiv(valueNoise(x, z, m(30), SALT.coast) * 6000, 1000);
  const fine = floorDiv(valueNoise(x, z, m(11), SALT.coastFine) * 2500, 1000);
  return base + coarse + fine;
}

/** Elevation from the coast distance: deep sea, the shallow shelf, the beach, then inland. */
function profileFromCoast(d: number): number {
  if (d <= -30000) return SEA_FLOOR_MILLI;
  if (d <= -12000) return lerpPermille(SEA_FLOOR_MILLI, -1700, smoothPermille(rampPermille(d, -30000, -12000)));
  if (d <= 0) return lerpPermille(-1700, -200, rampPermille(d, -12000, 0));
  if (d <= 14000) return lerpPermille(-200, 1700, rampPermille(d, 0, 14000));
  return 1700 + floorDiv(Math.min(d - 14000, 34000) * 3600, 34000);
}

/** (1 - r²/R²)² as permille: a smooth bump, 1000 at the centre and 0 at R. */
function bumpPermille(dx: number, dz: number, radius: number): number {
  const r2 = dx * dx + dz * dz;
  const R2 = radius * radius;
  if (r2 >= R2) return 0;
  const q = 1000 - floorDiv(r2 * 1000, R2);
  return floorDiv(q * q, 1000);
}

function mesaHeight(x: number, z: number): number | null {
  const r = lengthMilli(x - MESA.x, z - MESA.z);
  const wobble = floorDiv(valueNoise(x, z, m(9), SALT.mesa) * MESA.wobble, 1000);
  const top = MESA.top + wobble;
  const base = MESA.base + wobble;
  if (r >= base) return null;
  const bumps = floorDiv(valueNoise(x, z, m(7), SALT.mesaTop) * 500, 1000);
  if (r <= top) return MESA.height + bumps;
  // Ease-out: a sheer face at the foot, a rounded rim at the top.
  const t = floorDiv((base - r) * 1000, base - top);
  return floorDiv((MESA.height + bumps) * floorDiv(t * (2000 - t), 1000), 1000);
}

function ridgeHeight(x: number, z: number): number {
  const { distance, t } = projectOnSegment(x, z, RIDGE.a.x, RIDGE.a.z, RIDGE.b.x, RIDGE.b.z);
  const line = RIDGE.a.h + floorDiv((RIDGE.b.h - RIDGE.a.h) * t, 4096);
  if (distance <= RIDGE.halfWidth) return line;
  return line - floorDiv((distance - RIDGE.halfWidth) * RIDGE.side, 1000);
}

function polylineDistance(x: number, z: number, points: readonly PointMilli[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    best = Math.min(best, projectOnSegment(x, z, a.x, a.z, b.x, b.z).distance);
  }
  return best;
}

/** The river's channel and valley: a cap on the ground height by distance to the river. */
function riverCap(distance: number): number {
  if (distance <= 3000) return -1600;
  if (distance <= 5000) return lerpPermille(-1600, 400, rampPermille(distance, 3000, 5000));
  return 400 + floorDiv((distance - 5000) * 650, 1000);
}

function poolCap(distance: number): number {
  const inner = POOL.radius - 3000;
  if (distance <= inner) return POOL.deep;
  if (distance <= POOL.radius) return lerpPermille(POOL.deep, 300, rampPermille(distance, inner, POOL.radius));
  return 300 + floorDiv((distance - POOL.radius) * 700, 1000);
}

/** Weight (permille) of a pad at (x, z): 1000 on the pad, easing to 0 across its margin. */
function padWeight(pad: Pad, x: number, z: number): number {
  let outside: number;
  if (pad.shape === "circle") {
    outside = lengthMilli(x - pad.x, z - pad.z) - pad.radius;
  } else {
    const dx = Math.max(pad.rect.minX - x, 0, x - pad.rect.maxX);
    const dz = Math.max(pad.rect.minZ - z, 0, z - pad.rect.maxZ);
    outside = lengthMilli(dx, dz);
  }
  if (outside <= 0) return 1000;
  if (outside >= pad.margin) return 0;
  return smoothPermille(1000 - floorDiv(outside * 1000, pad.margin));
}

function vertexX(ix: number): number {
  return ORIGIN_MILLI + ix * CELL_MILLI;
}

interface FieldBuild {
  heights: Int32Array;
  coast: Int32Array;
}

function buildHeights(): FieldBuild {
  const heights = new Int32Array(GRID_SIZE * GRID_SIZE);
  const coast = new Int32Array(GRID_SIZE * GRID_SIZE);
  for (let iz = 0; iz < GRID_SIZE; iz += 1) {
    const z = vertexX(iz);
    for (let ix = 0; ix < GRID_SIZE; ix += 1) {
      const x = vertexX(ix);
      const d = noisyCoastDistance(x, z);
      let h = profileFromCoast(d);

      // Inland: rolling ground and hills, growing in from the beach.
      if (d > 0) {
        const land = rampPermille(d, 10000, 40000);
        h += floorDiv(floorDiv(fbmNoise(x, z, m(30), SALT.rolling) * 2600, 1000) * land, 1000);
        const hillLand = rampPermille(d, 0, 16000);
        for (const hl of HILLS) h += floorDiv(floorDiv(hl.h * bumpPermille(x - hl.x, z - hl.z, hl.r), 1000) * hillLand, 1000);
      }

      // The lagoon: the bay's floor stays shallow.
      if (h < 0) {
        const db = lengthMilli(x - LAGOON.x, z - LAGOON.z);
        if (db < LAGOON.outer) {
          const floor = db <= LAGOON.inner ? LAGOON.floor : lerpPermille(LAGOON.floor, LAGOON.deep, smoothPermille(rampPermille(db, LAGOON.inner, LAGOON.outer)));
          h = Math.max(h, floor);
        }
      }

      // Places sit on flattened pads.
      for (const place of PLACE_DEFS) {
        if (!place.pad) continue;
        const w = padWeight(place.pad, x, z);
        if (w > 0) h = lerpPermille(h, place.pad.height, w);
      }

      // The river valley and the pool cut into everything...
      h = Math.min(h, riverCap(polylineDistance(x, z, RIVER)));
      h = Math.min(h, poolCap(lengthMilli(x - POOL.x, z - POOL.z)));

      // ...except the mesa and its ridge, which stand over the pool's west rim.
      const mesa = mesaHeight(x, z);
      if (mesa !== null) h = Math.max(h, mesa);
      if (lengthMilli(x - MESA.x, z - MESA.z) < MESA.base + MESA.wobble + 30000) h = Math.max(h, Math.min(ridgeHeight(x, z), MESA.height));

      const index = iz * GRID_SIZE + ix;
      heights[index] = clampInt(h, SEA_FLOOR_MILLI, MAX_HEIGHT_MILLI);
      coast[index] = d;
    }
  }
  return { heights, coast };
}

/* ----------------------------------------------------------------- queries */

/** The world every query uses unless given another. Built on first use. */
let cached: World | null = null;

export function world(): World {
  cached ??= buildWorld();
  return cached;
}

function gridHeight(heights: Int32Array, ix: number, iz: number): number {
  return heights[clampInt(iz, 0, GRID_CELLS) * GRID_SIZE + clampInt(ix, 0, GRID_CELLS)]!;
}

/** Cell coordinates of (x, z): the cell index (clamped to the grid) and the offset inside it (0..CELL_MILLI). */
function cellOf(v: number): { i: number; f: number } {
  const local = clampInt(v - ORIGIN_MILLI, 0, GRID_CELLS * CELL_MILLI);
  const i = Math.min(floorDiv(local, CELL_MILLI), GRID_CELLS - 1);
  return { i, f: local - i * CELL_MILLI };
}

function heightIn(heights: Int32Array, x: number, z: number): number {
  const cx = cellOf(x);
  const cz = cellOf(z);
  const h00 = gridHeight(heights, cx.i, cz.i);
  const h10 = gridHeight(heights, cx.i + 1, cz.i);
  const h01 = gridHeight(heights, cx.i, cz.i + 1);
  const h11 = gridHeight(heights, cx.i + 1, cz.i + 1);
  const top = h00 * (CELL_MILLI - cx.f) + h10 * cx.f;
  const bottom = h01 * (CELL_MILLI - cx.f) + h11 * cx.f;
  return floorDiv(top * (CELL_MILLI - cz.f) + bottom * cz.f, CELL_MILLI * CELL_MILLI);
}

/** Terrain height (mm) at (x, z) in mm: bilinear on the 2 m grid, integer. Clamped to the grid's edge outside it. */
export function heightAtMilli(x: number, z: number, w: World = world()): number {
  return heightIn(w.heights, x, z);
}

/** The water surface (the sea, the river and the pool share it). */
export function waterLevelMilli(): number {
  return WATER_LEVEL_MILLI;
}

export function insideGrid(x: number, z: number): boolean {
  return x >= ORIGIN_MILLI && x <= HALF_EXTENT_MILLI && z >= ORIGIN_MILLI && z <= HALF_EXTENT_MILLI;
}

/** How deep the water is at (x, z) (mm), 0 on dry ground. */
export function waterDepthAtMilli(x: number, z: number, w: World = world()): number {
  return Math.max(0, WATER_LEVEL_MILLI - heightAtMilli(x, z, w));
}

/** Is the terrain at (x, z) under water (sea, river or pool)? A deck over water still counts as water. */
export function isWaterAt(x: number, z: number, w: World = world()): boolean {
  return heightAtMilli(x, z, w) < WATER_LEVEL_MILLI;
}

/** Steepness of the 2 m cell under (x, z), as rise per run in permille. */
export function slopePermilleAt(x: number, z: number, w: World = world()): number {
  const cx = cellOf(x);
  const cz = cellOf(z);
  const h00 = gridHeight(w.heights, cx.i, cz.i);
  const h10 = gridHeight(w.heights, cx.i + 1, cz.i);
  const h01 = gridHeight(w.heights, cx.i, cz.i + 1);
  const h11 = gridHeight(w.heights, cx.i + 1, cz.i + 1);
  const sx = h10 - h00 + (h11 - h01);
  const sz = h01 - h00 + (h11 - h10);
  return floorDiv(lengthMilli(sx, sz) * 1000, 2 * CELL_MILLI);
}

/** Is (x, z) inside the structure's footprint grown by `margin` mm? */
export function insideFootprint(structure: Structure, x: number, z: number, margin = 0): boolean {
  if (structure.shape === "cylinder") return lengthMilli(x - structure.x, z - structure.z) <= floorDiv(structure.w, 2) + margin;
  return Math.abs(x - structure.x) <= floorDiv(structure.w, 2) + margin && Math.abs(z - structure.z) <= floorDiv(structure.d, 2) + margin;
}

/** The solid structure at (x, z) (footprint grown by `margin`), if any. */
export function solidAt(x: number, z: number, margin = 0, w: World = world()): Structure | null {
  for (const structure of w.structures) if (structure.solid && insideFootprint(structure, x, z, margin)) return structure;
  return null;
}

/** The deck under (x, z), if any, and its top there (mm). */
export function deckAt(x: number, z: number, w: World = world()): { deck: Deck; top: number } | null {
  for (const deck of w.decks) {
    const { distance, t } = projectOnSegment(x, z, deck.a.x, deck.a.z, deck.b.x, deck.b.z);
    if (distance <= deck.halfWidth) return { deck, top: deck.a.y + floorDiv((deck.b.y - deck.a.y) * t, 4096) };
  }
  return null;
}

export type SurfaceKind = "outside" | "deck" | "solid" | "deep" | "steep" | "shallow" | "ground";

/**
 * What a body at (x, z) stands on. Walkable: ground, shallow (wading, slow) and deck.
 * Not walkable: outside the grid, inside a solid, deep water and slopes over MAX_SLOPE_PERMILLE.
 */
export function surfaceAt(x: number, z: number, w: World = world(), solidMargin = 0): SurfaceKind {
  if (!insideGrid(x, z)) return "outside";
  if (deckAt(x, z, w)) return "deck";
  if (solidAt(x, z, solidMargin, w)) return "solid";
  const depth = waterDepthAtMilli(x, z, w);
  if (depth > WADE_DEPTH_MILLI) return "deep";
  if (slopePermilleAt(x, z, w) > MAX_SLOPE_PERMILLE) return "steep";
  return depth > 0 ? "shallow" : "ground";
}

export function isWalkableAt(x: number, z: number, w: World = world()): boolean {
  const kind = surfaceAt(x, z, w);
  return kind === "ground" || kind === "shallow" || kind === "deck";
}

/** Walkable shallow water: you wade through it slowly. */
export function isWadeAt(x: number, z: number, w: World = world()): boolean {
  return surfaceAt(x, z, w) === "shallow";
}

/** The height a body stands at: a deck's top where there is one, else the terrain. */
export function standHeightAtMilli(x: number, z: number, w: World = world()): number {
  const deck = deckAt(x, z, w);
  return deck ? deck.top : heightAtMilli(x, z, w);
}

export function insideRectMilli(r: RectMilli, x: number, z: number, margin = 0): boolean {
  return x >= r.minX - margin && x <= r.maxX + margin && z >= r.minZ - margin && z <= r.maxZ + margin;
}

/** The place whose bounds hold (x, z), if any. */
export function placeAt(x: number, z: number, w: World = world()): Place | null {
  return w.places.find((place) => insideRectMilli(place.bounds, x, z)) ?? null;
}

export function placeById(id: PlaceId, w: World = world()): Place {
  const place = w.places.find((p) => p.id === id);
  if (!place) throw new Error(`Unknown royale place ${id}`);
  return place;
}

/* ---------------------------------------------------------------- nav grid */

/** The nav cell holding (x, z), or -1 outside the grid. */
export function navIndexAt(x: number, z: number): number {
  if (!insideGrid(x, z)) return -1;
  const ix = Math.min(floorDiv(x - ORIGIN_MILLI, NAV_CELL_MILLI), NAV_SIZE - 1);
  const iz = Math.min(floorDiv(z - ORIGIN_MILLI, NAV_CELL_MILLI), NAV_SIZE - 1);
  return iz * NAV_SIZE + ix;
}

/** Centre of a nav cell (mm). */
export function navCellCentre(index: number): PointMilli {
  const ix = index % NAV_SIZE;
  const iz = floorDiv(index, NAV_SIZE);
  return { x: ORIGIN_MILLI + ix * NAV_CELL_MILLI + floorDiv(NAV_CELL_MILLI, 2), z: ORIGIN_MILLI + iz * NAV_CELL_MILLI + floorDiv(NAV_CELL_MILLI, 2) };
}

/** The 4-neighbours of a nav cell that are on the grid. */
export function navNeighbours(index: number): number[] {
  const ix = index % NAV_SIZE;
  const iz = floorDiv(index, NAV_SIZE);
  const out: number[] = [];
  if (ix > 0) out.push(index - 1);
  if (ix < NAV_SIZE - 1) out.push(index + 1);
  if (iz > 0) out.push(index - NAV_SIZE);
  if (iz < NAV_SIZE - 1) out.push(index + NAV_SIZE);
  return out;
}

/** Can a body walk from (ax, az) to (bx, bz) on the nav grid (same connected component)? */
export function navConnected(ax: number, az: number, bx: number, bz: number, w: World = world()): boolean {
  const a = navIndexAt(ax, az);
  const b = navIndexAt(bx, bz);
  if (a < 0 || b < 0) return false;
  const ca = w.nav.component[a]!;
  return ca >= 0 && ca === w.nav.component[b];
}

function buildNav(w: World): NavGrid {
  const count = NAV_SIZE * NAV_SIZE;
  const cells = new Uint8Array(count);
  for (let index = 0; index < count; index += 1) {
    const c = navCellCentre(index);
    const kind = surfaceAt(c.x, c.z, w, AGENT_RADIUS_MILLI);
    cells[index] = kind === "ground" ? NAV.ground : kind === "shallow" ? NAV.wade : kind === "deck" ? NAV.deck : NAV.blocked;
  }
  // Decks are narrower than a cell: mark every cell their centre line crosses.
  for (const deck of w.decks) {
    const length = lengthMilli(deck.b.x - deck.a.x, deck.b.z - deck.a.z);
    const steps = Math.max(1, floorDiv(length, 500));
    for (let i = 0; i <= steps; i += 1) {
      const index = navIndexAt(deck.a.x + floorDiv((deck.b.x - deck.a.x) * i, steps), deck.a.z + floorDiv((deck.b.z - deck.a.z) * i, steps));
      if (index >= 0 && cells[index] !== NAV.ground) cells[index] = NAV.deck;
    }
  }
  const component = new Int32Array(count).fill(-1);
  let next = 0;
  const queue = new Int32Array(count);
  for (let start = 0; start < count; start += 1) {
    if (cells[start] === NAV.blocked || component[start] !== -1) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    component[start] = next;
    while (head < tail) {
      const at = queue[head++]!;
      for (const n of navNeighbours(at)) {
        if (cells[n] === NAV.blocked || component[n] !== -1) continue;
        component[n] = next;
        queue[tail++] = n;
      }
    }
    next += 1;
  }
  const plaza = PLACE_DEFS[0]!.rally;
  const mainComponent = component[navIndexAt(plaza.x, plaza.z)]!;
  return { cellMilli: NAV_CELL_MILLI, size: NAV_SIZE, originMilli: ORIGIN_MILLI, cells, component, mainComponent };
}

/* ------------------------------------------------------------------ ground */

function buildGround(heights: Int32Array, coast: Int32Array, paths: readonly Path[]): Uint8Array {
  const ground = new Uint8Array(GRID_SIZE * GRID_SIZE);
  for (let iz = 0; iz < GRID_SIZE; iz += 1) {
    const z = vertexX(iz);
    for (let ix = 0; ix < GRID_SIZE; ix += 1) {
      const x = vertexX(ix);
      const index = iz * GRID_SIZE + ix;
      const h = heights[index]!;
      if (h < -150) {
        const nearRiver = polylineDistance(x, z, RIVER) < 6000 || lengthMilli(x - POOL.x, z - POOL.z) < POOL.radius + 1000;
        ground[index] = nearRiver ? GROUND.riverbed : GROUND.seabed;
        continue;
      }
      const sx = gridHeight(heights, ix + 1, iz) - gridHeight(heights, ix - 1, iz);
      const sz = gridHeight(heights, ix, iz + 1) - gridHeight(heights, ix, iz - 1);
      const slope = floorDiv(lengthMilli(sx, sz) * 1000, 2 * CELL_MILLI);
      if (slope > 850) {
        ground[index] = GROUND.rock;
        continue;
      }
      let painted: GroundCode | null = null;
      for (const place of PLACE_DEFS) {
        if (place.pad && place.padGround && padWeight(place.pad, x, z) > 650) painted = GROUND[place.padGround];
      }
      if (painted === null) {
        for (const p of paths) if (polylineDistance(x, z, p.points) <= p.halfWidth + 300) painted = GROUND.path;
      }
      if (painted === null) {
        const d = coast[index]!;
        if ((d < 15000 && h < 2400) || h < 500) painted = GROUND.sand;
        else painted = jungleMask(x, z) ? GROUND.jungle : GROUND.grass;
      }
      ground[index] = painted;
    }
  }
  return ground;
}

/** About half the island's open ground is dense jungle. */
function jungleMask(x: number, z: number): boolean {
  return fbmNoise(x, z, m(46), SALT.jungle) > -120;
}

/* ------------------------------------------------------------- structures */

function buildStructures(heights: Int32Array, defs: readonly StructureDef[]): Structure[] {
  return defs.map((def): Structure => {
    const { ladder: _ladder, ...rest } = def;
    const solid = def.solid ?? !NON_SOLID.has(def.kind);
    const shape = def.shape ?? (CYLINDERS.has(def.kind) ? "cylinder" : "box");
    const y = def.y ?? (def.kind === "boat" ? WATER_LEVEL_MILLI : heightIn(heights, def.x, def.z));
    return { ...rest, shape, solid, y };
  });
}

/* ------------------------------------------------------------------ climbs */

/** A ladder's rails stand this far off the face, mm; a climbing body hangs a body's radius further out. */
export const LADDER_STANDOFF_MILLI = 120;
/** Half a ladder's rail spacing, mm. */
export const LADDER_HALF_WIDTH_MILLI = 350;
/** The deck or platform height over the base of the kinds that aren't climbed to their very top, mm. */
export const HUT_DECK_MILLI = 1500;
export const LOOKOUT_DECK_MILLI = 3400;
export const LIFEGUARD_DECK_MILLI = 2500;
/** A hut's porch: this deep along its front, the walls behind it. */
export const HUT_PORCH_MILLI = 1900;
/** The lifeguard tower's cabin: its front wall this far in front of the tower's centre (mm), the deck before it. */
export const LIFEGUARD_CABIN_FRONT_MILLI = 50;
/** A top's rim keeps a body's centre this far in from the railing or edge, mm. */
const TOP_RIM_MILLI = 300;
/** The control tower's roof (a disc this wide for a body's centre), mm. */
const TOWER_TOP_MILLI = 4200;

/** The outward unit direction of each world face (quarter turns). */
export const FACE_DIRS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

/** Local (x, z) offsets (front = +z) turned to the world by a structure's facing (quarter turns). */
function turnLocal(facing: Structure["facing"], x: number, z: number): [number, number] {
  switch (facing) {
    case 1:
      return [z, -x];
    case 2:
      return [-x, -z];
    case 3:
      return [-z, x];
    default:
      return [x, z];
  }
}

/** A rectangle in a structure's local frame (front = +z) as a world rectangle. */
function localRect(st: Structure, minX: number, maxX: number, minZ: number, maxZ: number): RectMilli {
  const [ax, az] = turnLocal(st.facing, minX, minZ);
  const [bx, bz] = turnLocal(st.facing, maxX, maxZ);
  return { minX: st.x + Math.min(ax, bx), maxX: st.x + Math.max(ax, bx), minZ: st.z + Math.min(az, bz), maxZ: st.z + Math.max(az, bz) };
}

/** Whether (x, z) is in the top's area grown by `margin` (shrunk when negative). */
export function insideClimbTop(top: ClimbTop, x: number, z: number, margin = 0): boolean {
  if (top.shape === "cylinder") {
    const r = floorDiv(top.w, 2) + margin;
    return r >= 0 && lengthMilli(x - top.x, z - top.z) <= r;
  }
  return Math.abs(x - top.x) <= floorDiv(top.w, 2) + margin && Math.abs(z - top.z) <= floorDiv(top.d, 2) + margin;
}

/** The standable top of a climbable structure and what stands on it (a hut's walls, the lifeguard tower's cabin). */
function topOf(st: Structure): { top: ClimbTop; blocks: RectMilli[] } {
  const box = (w: number, y: number): ClimbTop => ({ shape: "box", x: st.x, z: st.z, w, d: w, y });
  switch (st.kind) {
    case "tank":
      return { top: { shape: "cylinder", x: st.x, z: st.z, w: st.w - 1000, d: st.w - 1000, y: st.y + st.h }, blocks: [] };
    case "tower":
      return { top: { shape: "cylinder", x: st.x, z: st.z, w: TOWER_TOP_MILLI, d: TOWER_TOP_MILLI, y: st.y + st.h }, blocks: [] };
    case "gantry":
      return { top: box(st.w - 2 * 100, st.y + st.h), blocks: [] };
    case "lookout":
      return { top: box(2800, st.y + LOOKOUT_DECK_MILLI), blocks: [] };
    case "lifeguard": {
      // The deck in front of the cabin; the cabin (solid to the roof) fills the back half.
      const hw = floorDiv(st.w, 2);
      const hd = floorDiv(st.d, 2);
      const deck = localRect(st, -(hw - TOP_RIM_MILLI), hw - TOP_RIM_MILLI, LIFEGUARD_CABIN_FRONT_MILLI + AGENT_RADIUS_MILLI, hd - TOP_RIM_MILLI);
      const top: ClimbTop = {
        shape: "box",
        x: floorDiv(deck.minX + deck.maxX, 2),
        z: floorDiv(deck.minZ + deck.maxZ, 2),
        w: deck.maxX - deck.minX,
        d: deck.maxZ - deck.minZ,
        y: st.y + LIFEGUARD_DECK_MILLI,
      };
      return { top, blocks: [localRect(st, -hw, hw, -hd, LIFEGUARD_CABIN_FRONT_MILLI)] };
    }
    case "hut": {
      // The porch along the front; the walls (solid to the roof) fill the rest.
      const hw = floorDiv(st.w, 2);
      const hd = floorDiv(st.d, 2);
      const back = hd - HUT_PORCH_MILLI;
      const porch = localRect(st, -(hw - TOP_RIM_MILLI), hw - TOP_RIM_MILLI, back + AGENT_RADIUS_MILLI, hd - TOP_RIM_MILLI);
      const top: ClimbTop = {
        shape: "box",
        x: floorDiv(porch.minX + porch.maxX, 2),
        z: floorDiv(porch.minZ + porch.maxZ, 2),
        w: porch.maxX - porch.minX,
        d: porch.maxZ - porch.minZ,
        y: st.y + HUT_DECK_MILLI,
      };
      return { top, blocks: [localRect(st, -hw, hw, -hd, back)] };
    }
    default:
      throw new Error(`royale: a ${st.kind} has no top to climb to`);
  }
}

/** Every climbable structure's ladder and top (the renderer draws the same ladders and decks). */
function buildClimbs(heights: Int32Array, structures: readonly Structure[], defs: readonly StructureDef[]): Climb[] {
  const climbs: Climb[] = [];
  structures.forEach((st, index) => {
    const facing = defs[index]!.ladder;
    if (facing === undefined) return;
    const { top, blocks } = topOf(st);
    const [nx, nz] = FACE_DIRS[facing]!;
    const half = st.shape === "cylinder" || nx !== 0 ? floorDiv(st.w, 2) : floorDiv(st.d, 2);
    const faceX = st.x + nx * half;
    const faceZ = st.z + nz * half;
    const out = AGENT_RADIUS_MILLI + LADDER_STANDOFF_MILLI;
    const x = faceX + nx * out;
    const z = faceZ + nz * out;
    // Where you step onto the top: in from the face until a little inside the top's edge.
    let inset = 0;
    while (inset < 2 * half && !insideClimbTop(top, faceX - nx * inset, faceZ - nz * inset, -150)) inset += 50;
    climbs.push({
      id: `climb-${st.id}`,
      structure: st.id,
      structureIndex: index,
      top,
      blocks,
      ladder: {
        facing,
        faceX,
        faceZ,
        x,
        z,
        bottom: heightIn(heights, x, z),
        top: top.y,
        topX: faceX - nx * inset,
        topZ: faceZ - nz * inset,
        halfWidth: LADDER_HALF_WIDTH_MILLI,
      },
    });
  });
  return climbs;
}

function buildDecks(heights: Int32Array): Deck[] {
  return DECK_DEFS.map((def): Deck => {
    const endTop = (p: PointMilli) => (def.top ?? Math.max(heightIn(heights, p.x, p.z), WATER_LEVEL_MILLI + 600) + 150);
    return {
      id: def.id,
      kind: def.kind,
      place: def.place,
      a: { x: def.a.x, z: def.a.z, y: endTop(def.a) },
      b: { x: def.b.x, z: def.b.z, y: endTop(def.b) },
      halfWidth: def.halfWidth,
    };
  });
}

/** Walk from the mesa centre toward the pool to find the cliff edge and the foot of the drop. */
function buildFalls(heights: Int32Array): Waterfall {
  const dx = POOL.x - MESA.x;
  const dz = POOL.z - MESA.z;
  const length = lengthMilli(dx, dz);
  const steps = floorDiv(length, 250);
  let top: Point3Milli = { x: MESA.x, y: MESA.height, z: MESA.z };
  let bottom: Point3Milli = { x: POOL.x, y: WATER_LEVEL_MILLI, z: POOL.z };
  let foundTop = false;
  for (let i = 0; i <= steps; i += 1) {
    const x = MESA.x + floorDiv(dx * i, steps);
    const z = MESA.z + floorDiv(dz * i, steps);
    const h = heightIn(heights, x, z);
    if (!foundTop) {
      if (h >= MESA.height - 1500) top = { x, y: h, z };
      else foundTop = true;
    } else if (h <= WATER_LEVEL_MILLI + 300) {
      bottom = { x, y: WATER_LEVEL_MILLI, z };
      break;
    }
  }
  return { top, bottom, width: m(6), pool: { x: POOL.x, z: POOL.z, radius: POOL.radius } };
}

/* ------------------------------------------------------------------- loot */

const LOOT_COUNTS: Record<LootTier, number> = { high: 22, "medium-high": 18, medium: 14, "low-medium": 10 };
const LOOT_SPACING = m(3.5);
const LOOT_SOLID_CLEARANCE = m(1.2);

function lootCandidateOk(w: World, x: number, z: number): boolean {
  if (surfaceAt(x, z, w, LOOT_SOLID_CLEARANCE) !== "ground" && !deckAt(x, z, w)) return false;
  const nav = navIndexAt(x, z);
  return nav >= 0 && w.nav.component[nav] === w.nav.mainComponent;
}

function pickSpaced<T extends { x: number; z: number; rank: number }>(candidates: T[], count: number, spacing: number, taken: { x: number; z: number }[]): T[] {
  const chosen: T[] = [];
  for (const c of [...candidates].sort((a, b) => a.rank - b.rank)) {
    if (chosen.length >= count) break;
    if (taken.some((t) => lengthMilli(t.x - c.x, t.z - c.z) < spacing)) continue;
    chosen.push(c);
    taken.push(c);
  }
  return chosen;
}

function buildLoot(w: World): LootSpawn[] {
  const spawns: LootSpawn[] = [];
  const taken: { x: number; z: number }[] = [];
  for (const place of w.places) {
    type Candidate = { x: number; z: number; bonus: 0 | 1 | 2; rank: number };
    const candidates: Candidate[] = [];
    const add = (x: number, z: number, sheltered: boolean) => {
      if (!insideRectMilli(place.bounds, x, z) || !lootCandidateOk(w, x, z)) return;
      const bonus: 0 | 1 | 2 = heightAtMilli(x, z, w) >= HILLTOP_MILLI ? 2 : sheltered ? 1 : 0;
      // Sheltered and high spots first, then a hashed order (deterministic, well spread).
      candidates.push({ x, z, bonus, rank: (2 - bonus) * 0x1_0000_0000 + hashInts(SALT.loot, x, z) });
    };
    // Beside each building of the place: the middle of each side, a step out.
    for (const st of w.structures) {
      if (st.place !== place.id || !st.solid) continue;
      const hx = floorDiv(st.w, 2) + 1600;
      const hz = floorDiv(st.d, 2) + 1600;
      add(st.x + hx, st.z, true);
      add(st.x - hx, st.z, true);
      add(st.x, st.z + hz, true);
      add(st.x, st.z - hz, true);
    }
    // A jittered 4 m lattice over the place.
    for (let z = place.bounds.minZ + 2000; z < place.bounds.maxZ; z += 4000) {
      for (let x = place.bounds.minX + 2000; x < place.bounds.maxX; x += 4000) {
        const hsh = hashInts(SALT.loot + 1, x, z);
        add(x + ((hsh % 2001) - 1000), z + ((floorDiv(hsh, 2001) % 2001) - 1000), false);
      }
    }
    pickSpaced(candidates, LOOT_COUNTS[place.lootTier], LOOT_SPACING, taken).forEach((c, i) => {
      spawns.push({ id: `${place.id}-${i + 1}`, place: place.id, x: c.x, y: standHeightAtMilli(c.x, c.z, w), z: c.z, bonus: c.bonus });
    });
  }
  // Hilltops in the wild (the mesa and the big hills): a few rarer spawns each.
  const tops: PointMilli[] = [{ x: MESA.x, z: MESA.z }, ...HILLS.filter((hl) => hl.h >= m(6)).map((hl) => ({ x: hl.x, z: hl.z }))];
  let wild = 0;
  for (const top of tops) {
    type Candidate = { x: number; z: number; rank: number };
    const candidates: Candidate[] = [];
    for (let dz = -8000; dz <= 8000; dz += 4000) {
      for (let dx = -8000; dx <= 8000; dx += 4000) {
        const x = top.x + dx;
        const z = top.z + dz;
        if (w.places.some((p) => insideRectMilli(p.bounds, x, z)) || !lootCandidateOk(w, x, z)) continue;
        candidates.push({ x, z, rank: -heightAtMilli(x, z, w) * 1000 + (hashInts(SALT.loot + 2, x, z) % 1000) });
      }
    }
    for (const c of pickSpaced(candidates, 3, LOOT_SPACING, taken)) {
      wild += 1;
      const y = standHeightAtMilli(c.x, c.z, w);
      spawns.push({ id: `wild-${wild}`, place: null, x: c.x, y, z: c.z, bonus: y >= HILLTOP_MILLI ? 2 : 0 });
    }
  }
  return spawns;
}

/* ----------------------------------------------------------------- foliage */

const FOLIAGE_STEP = m(2.6);

/** Cumulative permille thresholds per biome, in FOLIAGE_KINDS order (palm, tree, bush, fern, flower, rock). */
const BIOMES = {
  beach: [200, 200, 230, 230, 250, 280],
  jungle: [150, 340, 590, 790, 830, 860],
  grass: [45, 85, 190, 265, 330, 350],
  mesa: [20, 120, 300, 440, 470, 530],
  cliff: [0, 0, 0, 0, 0, 160],
  cove: [260, 260, 260, 260, 300, 300],
} as const;

const BASE_SOLID: Record<FoliageKind, number> = { palm: 380, tree: 550, bush: 0, fern: 0, flower: 0, rock: 900 };

function buildFoliage(w: World, coast: Int32Array): Foliage[] {
  const out: Foliage[] = [];
  const lootNear = (x: number, z: number, r: number) => w.lootSpawns.some((l) => lengthMilli(l.x - x, l.z - z) < r);
  const padOf = new Map(PLACE_DEFS.map((p) => [p.id, p]));
  for (let gz = ORIGIN_MILLI + 4000; gz < HALF_EXTENT_MILLI - 4000; gz += FOLIAGE_STEP) {
    for (let gx = ORIGIN_MILLI + 4000; gx < HALF_EXTENT_MILLI - 4000; gx += FOLIAGE_STEP) {
      const hsh = hashInts(SALT.foliage, gx, gz);
      const x = gx + ((hsh % 2201) - 1100);
      const z = gz + ((floorDiv(hsh, 2201) % 2201) - 1100);
      const h = heightAtMilli(x, z, w);
      const roll = floorDiv(hsh, 2201 * 2201) % 1000;
      const pick = hashInts(SALT.foliage + 1, x, z);

      // Sea stacks: the odd big rock standing in shallow water off the beach.
      if (h < 200) {
        const depth = WATER_LEVEL_MILLI - h;
        const clear =
          polylineDistance(x, z, RIVER) > 8000 &&
          !w.decks.some((dk) => projectOnSegment(x, z, dk.a.x, dk.a.z, dk.b.x, dk.b.z).distance < dk.halfWidth + 6000) &&
          !w.structures.some((st) => insideFootprint(st, x, z, 6000));
        if (depth > 300 && depth < 2200 && roll < 14 && clear) {
          out.push({ kind: "rock", x, y: h, z, scale: 1500 + (pick % 1500), turn: pick % 360, variant: floorDiv(pick, 360) % 4, solidRadius: 0 });
        }
        continue;
      }
      if (w.structures.some((st) => insideFootprint(st, x, z, st.kind === "plaza" ? 1500 : 2200))) continue;
      if (w.decks.some((dk) => projectOnSegment(x, z, dk.a.x, dk.a.z, dk.b.x, dk.b.z).distance < dk.halfWidth + 2000)) continue;
      if (w.paths.some((p) => polylineDistance(x, z, p.points) < p.halfWidth + 900)) continue;

      let biome: keyof typeof BIOMES;
      const place = placeAt(x, z, w);
      const def = place ? padOf.get(place.id) : undefined;
      const onPad = def?.pad ? padWeight(def.pad, x, z) > 150 : false;
      const slope = slopePermilleAt(x, z, w);
      if (slope > 900) biome = "cliff";
      else if (def && def.foliage === "none" && (onPad || def.id === "launch-plaza")) continue;
      else if (def && def.foliage === "beach" && onPad) biome = "cove";
      else if (h >= m(15)) biome = "mesa";
      else if (coast[nearestVertex(x, z)]! < 15000 && h < 2600) biome = "beach";
      else biome = jungleMask(x, z) ? "jungle" : "grass";

      const table = BIOMES[biome];
      const kindIndex = table.findIndex((limit) => roll < limit);
      if (kindIndex < 0) continue;
      const kind = FOLIAGE_KINDS[kindIndex]!;
      if (slope > 600 && (kind === "palm" || kind === "tree")) continue;
      const scale = kind === "rock" ? 700 + (pick % 900) : 780 + (pick % 520);
      const solidRadius = floorDiv(BASE_SOLID[kind] * scale, 1000);
      if (solidRadius > 0 && lootNear(x, z, solidRadius + 1500)) continue;
      out.push({ kind, x, y: h, z, scale, turn: pick % 360, variant: floorDiv(pick, 360) % 4, solidRadius });
    }
  }
  return out;
}

function nearestVertex(x: number, z: number): number {
  const ix = clampInt(floorDiv(x - ORIGIN_MILLI + CELL_MILLI / 2, CELL_MILLI), 0, GRID_CELLS);
  const iz = clampInt(floorDiv(z - ORIGIN_MILLI + CELL_MILLI / 2, CELL_MILLI), 0, GRID_CELLS);
  return iz * GRID_SIZE + ix;
}

/* ------------------------------------------------------------- drop points */

const DROP_STEP = m(12);
const DROP_MAX_SLOPE = 350;

function buildDropPoints(w: World): DropPoint[] {
  const solids = w.foliage.filter((f) => f.solidRadius > 0);
  const bucket = new Map<number, Foliage[]>();
  const key = (x: number, z: number) => floorDiv(z - ORIGIN_MILLI, 8000) * 64 + floorDiv(x - ORIGIN_MILLI, 8000);
  for (const f of solids) {
    const k = key(f.x, f.z);
    const list = bucket.get(k);
    if (list) list.push(f);
    else bucket.set(k, [f]);
  }
  const nearFoliage = (x: number, z: number, clearance: number) => {
    for (let oz = -8000; oz <= 8000; oz += 8000) {
      for (let ox = -8000; ox <= 8000; ox += 8000) {
        for (const f of bucket.get(key(x + ox, z + oz)) ?? []) if (lengthMilli(f.x - x, f.z - z) < f.solidRadius + clearance) return true;
      }
    }
    return false;
  };
  const ok = (x: number, z: number) => {
    if (surfaceAt(x, z, w, m(4)) !== "ground") return false;
    if (slopePermilleAt(x, z, w) > DROP_MAX_SLOPE || nearFoliage(x, z, m(2.5))) return false;
    const nav = navIndexAt(x, z);
    return nav >= 0 && w.nav.component[nav] === w.nav.mainComponent;
  };
  const points: DropPoint[] = [];
  for (const place of w.places) points.push({ ...place.rally, place: place.id });
  for (let gz = ORIGIN_MILLI + DROP_STEP; gz < HALF_EXTENT_MILLI; gz += DROP_STEP) {
    for (let gx = ORIGIN_MILLI + DROP_STEP; gx < HALF_EXTENT_MILLI; gx += DROP_STEP) {
      const hsh = hashInts(SALT.drop, gx, gz);
      const x = gx + ((hsh % 6001) - 3000);
      const z = gz + ((floorDiv(hsh, 6001) % 6001) - 3000);
      if (!ok(x, z)) continue;
      points.push({ x, y: heightAtMilli(x, z, w), z, place: placeAt(x, z, w)?.id ?? null });
    }
  }
  return points;
}

/* ------------------------------------------------------------------- build */

/** FNV-1a over the heightfield (8 hex digits): pinned by the tests to catch accidental terrain changes. */
export function heightfieldHash(w: World = world()): string {
  return hashInt32s(w.heights);
}

/** Builds the island from the authored layout (deterministic; world() caches it). */
export function buildWorld(): World {
  const { heights, coast } = buildHeights();
  const paths = PATHS.map((p) => ({ ...p, points: p.points.map((q) => ({ ...q })) }));
  const defs = structureDefs();
  const structures = buildStructures(heights, defs);
  const decks = buildDecks(heights);
  const places: Place[] = PLACE_DEFS.map((def) => ({
    id: def.id,
    name: def.name,
    blurb: def.blurb,
    centre: { ...def.centre },
    bounds: { ...def.bounds },
    pad: def.pad,
    padGround: def.padGround,
    lootTier: def.lootTier,
    lootValue: def.lootValue,
    rally: { x: def.rally.x, y: heightIn(heights, def.rally.x, def.rally.z), z: def.rally.z },
  }));
  const w: World = {
    version: WORLD_VERSION,
    cellMilli: CELL_MILLI,
    size: GRID_SIZE,
    originMilli: ORIGIN_MILLI,
    waterLevelMilli: WATER_LEVEL_MILLI,
    heights,
    ground: buildGround(heights, coast, paths),
    places,
    paths,
    structures,
    climbs: buildClimbs(heights, structures, defs),
    decks,
    falls: buildFalls(heights),
    river: RIVER.map((p) => ({ ...p })),
    foliage: [],
    lootSpawns: [],
    dropPoints: [],
    nav: { cellMilli: NAV_CELL_MILLI, size: NAV_SIZE, originMilli: ORIGIN_MILLI, cells: new Uint8Array(0), component: new Int32Array(0), mainComponent: -1 },
    hash: hashInt32s(heights),
  };
  w.nav = buildNav(w);
  w.lootSpawns = buildLoot(w);
  w.foliage = buildFoliage(w, coast);
  w.dropPoints = buildDropPoints(w);
  return w;
}
