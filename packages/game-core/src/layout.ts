/**
 * Physical arena geometry implied by the node graph in arena.ts.
 *
 * Everything here is in SIM METRES (1 unit = 1 m, Y-up), the same frame as NODES:
 * x runs base to base (team 0 at x = 4, team 1 at x = 36), z runs across the lanes
 * (lower lane z = 6, centre lane z = 14, upper deck z = 22). The web app converts to
 * world space with its coords helpers; nothing in this file knows about rendering.
 *
 * Agents move in straight 3D lines between nodes (see moveToward in match.ts), so the
 * surfaces are derived from the nodes and edges: every edge lies on a slab or a ramp,
 * and no edge passes through solid geometry. test/layout.test.ts checks both.
 */
import { EDGES, FALL_LANDING, FUEL_SPAWNS, NODES, baseOf, type NodeId } from "./arena";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Axis-aligned rectangle on the XZ plane, in sim metres. */
export interface RectXZ {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * A walkable axis-aligned block. `top` is the walking surface; the solid runs from
 * `bottom` to `top`. The yard and the wings are ground level (top 0); the deck and its
 * landings are the upper level (top 3.2).
 */
export interface Slab extends RectXZ {
  id: string;
  kind: "yard" | "wing" | "deck" | "landing";
  top: number;
  bottom: number;
}

/**
 * A straight ramp between a ground node and an upper node. Its walking surface is the
 * strip of `width` centred on the segment from `from` (low end) to `to` (high end); the
 * surface height varies linearly along the segment. `thickness` is a suggested slab
 * depth under the surface; the part over the fall gap needs it.
 */
export interface Ramp {
  id: string;
  low: NodeId;
  high: NodeId;
  from: Vec3;
  to: Vec3;
  width: number;
  thickness: number;
}

export type PathKind = "base" | "center" | "lower" | "connector" | "ramp" | "upper";

/** One undirected edge of the node graph with its endpoints in sim metres. */
export interface PathSegment {
  id: string;
  a: NodeId;
  b: NodeId;
  from: Vec3;
  to: Vec3;
  kind: PathKind;
}

export interface BaseLayout {
  team: 0 | 1;
  node: NodeId;
  /** Deposit pad centre (the base node). Mount the pad so its top is flush with `y`. */
  pad: Vec3 & { radius: number };
  /** Rocket base centre. The rocket stands beside the pad, clear of every path. */
  rocket: Vec3 & { radius: number; height: number; yaw: number };
  /** The wing slab the rocket stands on. */
  wingId: string;
}

export interface FuelSpawnLayout {
  node: NodeId;
  position: Vec3;
  /** Agents run straight through this point: keep any spawner mesh flush (top <= y + 0.1). */
  flush: true;
}

/**
 * Knockdown off an upper node. The sim teleports the victim from `from` to `to` in one
 * tick; the renderer can animate the fall along from -> `edge` (on the deck's front
 * edge, reached across the deck surface) -> `pit` (inside the fall gap, clear of the
 * ramps) before the victim reappears at `to`.
 */
export interface FallLayout {
  from: NodeId;
  to: NodeId;
  edge: Vec3;
  pit: Vec3;
}

/** A void area with no floor (a visual drop). `depth` is the pit floor height. */
export interface FallZone extends RectXZ {
  id: string;
  depth: number;
}

export type DecorHint =
  | "flag_away"
  | "flag_home"
  | "recovery_beacon"
  | "console"
  | "vent_fan"
  | "crate_snow"
  | "crate_navy"
  | "antenna"
  | "barrier_low";

/**
 * A slot for static dressing. `radius` is the largest footprint radius a prop placed
 * here may have while staying clear of every agent path. `yaw` is in the sim frame
 * (0 faces +Z sim; see simYawToWorld in the web coords helpers).
 */
export interface DecorAnchor {
  id: string;
  position: Vec3;
  radius: number;
  yaw: number;
  hint: DecorHint;
  team: 0 | 1 | null;
}

export interface ArenaLayout {
  /** Surface heights: ground and the upper deck. */
  groundY: number;
  upperY: number;
  slabs: Slab[];
  ramps: Ramp[];
  paths: PathSegment[];
  bases: [BaseLayout, BaseLayout];
  fuelSpawns: FuelSpawnLayout[];
  falls: FallLayout[];
  fallZones: FallZone[];
  decor: DecorAnchor[];
  /** Everything walkable or standing on the arena, for camera fitting. */
  bounds: { min: Vec3; max: Vec3 };
  /** Midpoint between the two bases; the web maps this to the world origin. */
  center: Vec3;
}

// Tunables. Keep them here so the derivation below stays readable.
const YARD_MARGIN_X = 3.5; // yard extent beyond each base along the length
const YARD_MARGIN_Z = 2.5; // yard extent beyond the outermost ground lanes
const YARD_THICKNESS = 0.6;
const DECK_HALF_WIDTH = 1.5;
const DECK_THICKNESS = 0.6;
const LANDING_LENGTH = 1.4;
const RAMP_WIDTH = 2.4;
const RAMP_THICKNESS = 0.5;
const WING_DEPTH = 4; // wing extent past the yard, toward the deck side
const WING_REACH = 4.5; // wing extent from the base node toward the arena centre
const PAD_RADIUS = 1.5;
const ROCKET_OFFSET_Z = 4.5; // rocket distance from its pad, toward the deck side
const ROCKET_RADIUS = 1.3;
const ROCKET_HEIGHT = 4;
const PIT_DEPTH = 6;
const FALL_END_SHIFT = 1.6; // how far a fall from a deck-end node moves inward before dropping

const round = (value: number): number => Math.round(value * 1000) / 1000;
const pos = (id: NodeId): Vec3 => ({ x: NODES[id].x, y: NODES[id].y, z: NODES[id].z });

/** Every undirected edge once, in a stable order (sorted by node ids). */
export function edgePairs(): [NodeId, NodeId][] {
  const seen = new Set<string>();
  const pairs: [NodeId, NodeId][] = [];
  for (const a of Object.keys(EDGES) as NodeId[]) {
    for (const b of EDGES[a]) {
      const [p, q] = a < b ? [a, b] : [b, a];
      const key = `${p}|${q}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push([p, q]);
    }
  }
  return pairs.sort((l, r) => `${l[0]}|${l[1]}`.localeCompare(`${r[0]}|${r[1]}`));
}

function classify(a: NodeId, b: NodeId): PathKind {
  const na = NODES[a];
  const nb = NODES[b];
  if (na.y !== nb.y) return "ramp";
  if (na.upper && nb.upper) return "upper";
  if (a === baseOf(0) || b === baseOf(0) || a === baseOf(1) || b === baseOf(1)) return "base";
  if (na.z === nb.z) return na.z === NODES.mid.z ? "center" : "lower";
  return "connector";
}

function buildLayout(): ArenaLayout {
  const ids = Object.keys(NODES) as NodeId[];
  const ground = ids.filter((id) => !NODES[id].upper);
  const upper = ids.filter((id) => NODES[id].upper);
  const groundY = NODES[ground[0]!].y;
  const upperY = NODES[upper[0]!].y;

  const baseA = pos(baseOf(0));
  const baseB = pos(baseOf(1));
  const center: Vec3 = { x: (baseA.x + baseB.x) / 2, y: groundY, z: baseA.z };

  const gx = ground.map((id) => NODES[id].x);
  const gz = ground.map((id) => NODES[id].z);
  const ux = upper.map((id) => NODES[id].x);
  const uz = upper.map((id) => NODES[id].z);

  const yard: Slab = {
    id: "yard",
    kind: "yard",
    minX: Math.min(...gx) - YARD_MARGIN_X,
    maxX: Math.max(...gx) + YARD_MARGIN_X,
    minZ: Math.min(...gz) - YARD_MARGIN_Z,
    maxZ: Math.max(...gz) + YARD_MARGIN_Z,
    top: groundY,
    bottom: groundY - YARD_THICKNESS,
  };

  // The deck spans the upper nodes. Ramps arrive at its two ends from outside its x
  // range, so the deck never covers a ramp's path below the deck surface.
  const deck: Slab = {
    id: "deck",
    kind: "deck",
    minX: Math.min(...ux),
    maxX: Math.max(...ux),
    minZ: Math.min(...uz) - DECK_HALF_WIDTH,
    maxZ: Math.max(...uz) + DECK_HALF_WIDTH,
    top: upperY,
    bottom: upperY - DECK_THICKNESS,
  };

  const ramps: Ramp[] = [];
  const landings: Slab[] = [];
  for (const [a, b] of edgePairs()) {
    if (NODES[a].y === NODES[b].y) continue;
    const [low, high] = NODES[a].y < NODES[b].y ? [a, b] : [b, a];
    const from = pos(low);
    const to = pos(high);
    ramps.push({ id: `ramp-${low}-${high}`, low, high, from, to, width: RAMP_WIDTH, thickness: RAMP_THICKNESS });

    // Fill the notch beside the ramp's top end, on the side away from the ramp.
    const outwardX = from.x < to.x ? -1 : 1;
    const awayZ = from.z < to.z ? 1 : -1;
    landings.push({
      id: `landing-${high}`,
      kind: "landing",
      minX: outwardX < 0 ? to.x - LANDING_LENGTH : to.x,
      maxX: outwardX < 0 ? to.x : to.x + LANDING_LENGTH,
      minZ: awayZ > 0 ? to.z : to.z - DECK_HALF_WIDTH,
      maxZ: awayZ > 0 ? to.z + DECK_HALF_WIDTH : to.z,
      top: upperY,
      bottom: upperY - DECK_THICKNESS,
    });
  }

  // Wings extend the yard toward the deck side beside each base, to hold the rockets.
  const wings: Slab[] = ([0, 1] as const).map((team) => {
    const base = team === 0 ? baseA : baseB;
    const inward = Math.sign(center.x - base.x);
    const reach = base.x + inward * WING_REACH;
    return {
      id: `wing-${team}`,
      kind: "wing" as const,
      minX: inward > 0 ? yard.minX : reach,
      maxX: inward > 0 ? reach : yard.maxX,
      minZ: yard.maxZ,
      maxZ: yard.maxZ + WING_DEPTH,
      top: groundY,
      bottom: groundY - YARD_THICKNESS,
    };
  });

  const bases = ([0, 1] as const).map((team): BaseLayout => {
    const node = baseOf(team);
    const base = pos(node);
    const rocketZ = base.z + ROCKET_OFFSET_Z;
    return {
      team,
      node,
      pad: { ...base, radius: PAD_RADIUS },
      rocket: {
        x: base.x,
        y: groundY,
        z: rocketZ,
        radius: ROCKET_RADIUS,
        height: ROCKET_HEIGHT,
        // Face the arena centre.
        yaw: round(Math.atan2(center.x - base.x, center.z - rocketZ)),
      },
      wingId: `wing-${team}`,
    };
  }) as [BaseLayout, BaseLayout];

  const paths: PathSegment[] = edgePairs().map(([a, b]) => ({
    id: `${a}-${b}`,
    a,
    b,
    from: pos(a),
    to: pos(b),
    kind: classify(a, b),
  }));

  const fallZones: FallZone[] = [
    {
      id: "gap",
      minX: wings[0]!.maxX,
      maxX: wings[1]!.minX,
      minZ: yard.maxZ,
      maxZ: deck.minZ,
      depth: groundY - PIT_DEPTH,
    },
  ];

  // Falls leave the deck's front edge into the gap. The ramps rise to the deck ends, so
  // an end node's fall slides toward the deck centre first to stay clear of its ramp.
  const gapMidZ = (yard.maxZ + deck.minZ) / 2;
  const falls: FallLayout[] = (Object.keys(FALL_LANDING) as NodeId[]).map((from) => {
    const origin = pos(from);
    const x = Math.min(deck.maxX - FALL_END_SHIFT, Math.max(deck.minX + FALL_END_SHIFT, origin.x));
    return {
      from,
      to: FALL_LANDING[from]!,
      edge: { x, y: origin.y, z: deck.minZ },
      pit: { x, y: groundY - PIT_DEPTH / 2, z: gapMidZ },
    };
  });

  const fuelSpawns: FuelSpawnLayout[] = FUEL_SPAWNS.map((node) => ({ node, position: pos(node), flush: true }));

  const lowerZ = NODES.midLow.z;
  const islandZ = (NODES.midLow.z + NODES.mid.z) / 2;
  const edgeZ = yard.minZ + 0.8;
  const mirror = (x: number): number => round(2 * center.x - x);
  const decor: DecorAnchor[] = [
    // Team flags behind each base, on the lower-lane side.
    { id: "flag-0", position: { x: baseA.x - 2.5, y: groundY, z: baseA.z - 3.5 }, radius: 0.7, yaw: Math.PI / 2, hint: "flag_home", team: 0 },
    { id: "flag-1", position: { x: mirror(baseA.x - 2.5), y: groundY, z: baseB.z - 3.5 }, radius: 0.7, yaw: -Math.PI / 2, hint: "flag_away", team: 1 },
    // Recovery beacons beside each fall-landing node, outside the lower lane.
    ...Object.values(FALL_LANDING).map((node): DecorAnchor => ({
      id: `beacon-${node}`,
      position: { x: NODES[node!].x, y: groundY, z: edgeZ },
      radius: 0.5,
      yaw: 0,
      hint: "recovery_beacon",
      team: null,
    })),
    // Low barriers between the beacons, parallel to the lower lane.
    { id: "barrier-0", position: { x: (NODES.aLower.x + NODES.midLow.x) / 2, y: groundY, z: edgeZ }, radius: 0.95, yaw: 0, hint: "barrier_low", team: null },
    { id: "barrier-1", position: { x: (NODES.midLow.x + NODES.bLower.x) / 2, y: groundY, z: edgeZ }, radius: 0.95, yaw: 0, hint: "barrier_low", team: null },
    // The island between the lower and centre lanes.
    { id: "island-mid", position: { x: center.x, y: groundY, z: islandZ }, radius: 1.2, yaw: 0, hint: "console", team: null },
    { id: "island-0", position: { x: center.x - 4, y: groundY, z: islandZ }, radius: 1, yaw: 0, hint: "vent_fan", team: null },
    { id: "island-1", position: { x: center.x + 4, y: groundY, z: islandZ }, radius: 1, yaw: 0, hint: "vent_fan", team: null },
    // Yard corners on the lower-lane side of each base.
    { id: "crates-0", position: { x: baseA.x + 3, y: groundY, z: lowerZ + 0.5 }, radius: 0.9, yaw: 0.3, hint: "crate_navy", team: 0 },
    { id: "crates-1", position: { x: mirror(baseA.x + 3), y: groundY, z: lowerZ + 0.5 }, radius: 0.9, yaw: -0.3, hint: "crate_snow", team: 1 },
    // Consoles on the wings, beside the rockets.
    { id: "console-0", position: { x: baseA.x + 3.2, y: groundY, z: yard.maxZ + 2.7 }, radius: 0.6, yaw: Math.PI, hint: "console", team: 0 },
    { id: "console-1", position: { x: mirror(baseA.x + 3.2), y: groundY, z: yard.maxZ + 2.7 }, radius: 0.6, yaw: Math.PI, hint: "console", team: 1 },
  ];

  const slabs = [yard, ...wings, deck, ...landings];
  const min: Vec3 = {
    x: Math.min(...slabs.map((s) => s.minX)),
    y: Math.min(...slabs.map((s) => s.bottom)),
    z: Math.min(...slabs.map((s) => s.minZ)),
  };
  const max: Vec3 = {
    x: Math.max(...slabs.map((s) => s.maxX)),
    y: Math.max(upperY, groundY + ROCKET_HEIGHT),
    z: Math.max(...slabs.map((s) => s.maxZ)),
  };

  return {
    groundY,
    upperY,
    slabs,
    ramps,
    paths,
    bases,
    fuelSpawns,
    falls,
    fallZones,
    decor,
    bounds: { min, max },
    center,
  };
}

export const ARENA_LAYOUT: ArenaLayout = buildLayout();

/** Is (x, z) inside the rectangle, allowing `margin` metres of slack (negative shrinks it)? */
export function insideRect(rect: RectXZ, x: number, z: number, margin = 1e-6): boolean {
  return x >= rect.minX - margin && x <= rect.maxX + margin && z >= rect.minZ - margin && z <= rect.maxZ + margin;
}

/**
 * Position of (x, z) along the ramp: `t` from 0 (low end) to 1 (high end) and the signed
 * lateral offset from its centre line, in metres.
 */
export function rampCoords(ramp: Ramp, x: number, z: number): { t: number; lateral: number } {
  const dx = ramp.to.x - ramp.from.x;
  const dz = ramp.to.z - ramp.from.z;
  const len2 = dx * dx + dz * dz;
  const len = Math.sqrt(len2);
  const rx = x - ramp.from.x;
  const rz = z - ramp.from.z;
  return { t: (rx * dx + rz * dz) / len2, lateral: (rx * dz - rz * dx) / len };
}

/** Surface height of the ramp at (x, z), or null if (x, z) is off the ramp. */
export function rampHeightAt(ramp: Ramp, x: number, z: number, margin = 1e-6): number | null {
  const { t, lateral } = rampCoords(ramp, x, z);
  const len = Math.sqrt((ramp.to.x - ramp.from.x) ** 2 + (ramp.to.z - ramp.from.z) ** 2);
  const slackT = margin / len;
  if (t < -slackT || t > 1 + slackT || Math.abs(lateral) > ramp.width / 2 + margin) return null;
  const clamped = Math.min(1, Math.max(0, t));
  return ramp.from.y + (ramp.to.y - ramp.from.y) * clamped;
}

/** Heights of every walkable surface above or below (x, z). Empty over the void. */
export function surfaceHeightsAt(x: number, z: number, layout: ArenaLayout = ARENA_LAYOUT): number[] {
  const heights: number[] = [];
  for (const slab of layout.slabs) if (insideRect(slab, x, z)) heights.push(slab.top);
  for (const ramp of layout.ramps) {
    const h = rampHeightAt(ramp, x, z);
    if (h !== null) heights.push(h);
  }
  return heights;
}

/**
 * The walkable surface height at (x, z) closest to `nearY` (use the actor's current
 * height), or null over the void. Handy for drop shadows and landing effects.
 */
export function walkableHeightAt(x: number, z: number, nearY = 0, layout: ArenaLayout = ARENA_LAYOUT): number | null {
  let best: number | null = null;
  for (const h of surfaceHeightsAt(x, z, layout)) {
    if (best === null || Math.abs(h - nearY) < Math.abs(best - nearY)) best = h;
  }
  return best;
}

/** Shortest XZ distance from (x, z) to a path segment. */
export function distanceToSegmentXZ(segment: { from: Vec3; to: Vec3 }, x: number, z: number): number {
  const dx = segment.to.x - segment.from.x;
  const dz = segment.to.z - segment.from.z;
  const len2 = dx * dx + dz * dz;
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((x - segment.from.x) * dx + (z - segment.from.z) * dz) / len2));
  return Math.hypot(x - (segment.from.x + dx * t), z - (segment.from.z + dz * t));
}

/** XZ distance from (x, z) to the nearest agent path at any level. */
export function distanceToNearestPath(x: number, z: number, layout: ArenaLayout = ARENA_LAYOUT): number {
  let best = Number.POSITIVE_INFINITY;
  for (const segment of layout.paths) best = Math.min(best, distanceToSegmentXZ(segment, x, z));
  return best;
}

/* ------------------------------------------------- integer surfaces (for the sim) */
// The same slabs and ramps in integer milli-metres, for manual movement (manual.ts). These
// helpers take and return integer mm and use only integer +, -, *, comparisons and one
// rounded division (no trig, hypot or square roots), so every JS engine agrees on them.
// The float helpers above stay for rendering; test/layout.test.ts checks both agree.

/** A slab in integer milli-metres. */
export interface SlabMilli {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  top: number;
  bottom: number;
}

/**
 * A ramp in integer milli-metres. Its run (to - from on XZ) is kept reduced by its gcd as
 * (ux, uz), so a point's position along it, `along = rx*ux + rz*uz` (r measured from the low
 * end), runs from 0 at the low end to `span` at the high end, and its lateral offset is
 * `(rx*uz - rz*ux) / sqrt(unit2)`.
 */
export interface RampMilli {
  id: string;
  low: NodeId;
  high: NodeId;
  fromX: number;
  fromY: number;
  fromZ: number;
  toX: number;
  toY: number;
  toZ: number;
  ux: number;
  uz: number;
  /** ux² + uz². */
  unit2: number;
  /** `along` at the high end: gcd × unit2. */
  span: number;
  halfWidth: number;
  thickness: number;
  /** halfWidth² × unit2: a point is on the ramp when (rx*uz - rz*ux)² is at most this. */
  lateral2: number;
  /** Whether the lateral test fits in a double exactly anywhere in the bounds (else it uses BigInt). */
  exact: boolean;
}

/** The outer edge of everything walkable, in mm. Manual movement clamps to it per axis. */
export interface BoundsMilli {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface ArenaSurfacesMilli {
  groundY: number;
  upperY: number;
  slabs: readonly SlabMilli[];
  ramps: readonly RampMilli[];
  bounds: BoundsMilli;
  /**
   * The fall gap between the yard and the deck (the layout's "gap" fall zone). The deck's
   * front edge over it is the one walkable edge with no railing (the renderer leaves it open
   * and hazard-striped), so it's the only place a driven agent can walk off and fall.
   */
  gap: BoundsMilli;
}

const toMilli = (metres: number): number => Math.round(metres * 1000);

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

/** The layout's surfaces in integer mm (ARENA_SURFACES_MILLI is the arena's). */
export function surfacesMilli(layout: ArenaLayout): ArenaSurfacesMilli {
  const bounds: BoundsMilli = {
    minX: toMilli(layout.bounds.min.x),
    maxX: toMilli(layout.bounds.max.x),
    minZ: toMilli(layout.bounds.min.z),
    maxZ: toMilli(layout.bounds.max.z),
  };
  const reach = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
  const slabs = layout.slabs.map((slab): SlabMilli => ({
    id: slab.id,
    minX: toMilli(slab.minX),
    maxX: toMilli(slab.maxX),
    minZ: toMilli(slab.minZ),
    maxZ: toMilli(slab.maxZ),
    top: toMilli(slab.top),
    bottom: toMilli(slab.bottom),
  }));
  const ramps = layout.ramps.map((ramp): RampMilli => {
    const fromX = toMilli(ramp.from.x);
    const fromZ = toMilli(ramp.from.z);
    const toX = toMilli(ramp.to.x);
    const toZ = toMilli(ramp.to.z);
    const divisor = gcd(toX - fromX, toZ - fromZ);
    if (divisor === 0) throw new Error(`ramp ${ramp.id} has no run`);
    const ux = (toX - fromX) / divisor;
    const uz = (toZ - fromZ) / divisor;
    const unit2 = ux * ux + uz * uz;
    const halfWidth = toMilli(ramp.width / 2);
    const maxCross = reach * (Math.abs(ux) + Math.abs(uz));
    return {
      id: ramp.id,
      low: ramp.low,
      high: ramp.high,
      fromX,
      fromY: toMilli(ramp.from.y),
      fromZ,
      toX,
      toY: toMilli(ramp.to.y),
      toZ,
      ux,
      uz,
      unit2,
      span: divisor * unit2,
      halfWidth,
      thickness: toMilli(ramp.thickness),
      lateral2: halfWidth * halfWidth * unit2,
      exact: maxCross * maxCross <= Number.MAX_SAFE_INTEGER && halfWidth * halfWidth * unit2 <= Number.MAX_SAFE_INTEGER,
    };
  });
  const zone = layout.fallZones.find((z) => z.id === "gap");
  if (!zone) throw new Error("the layout has no gap fall zone");
  const gap: BoundsMilli = { minX: toMilli(zone.minX), maxX: toMilli(zone.maxX), minZ: toMilli(zone.minZ), maxZ: toMilli(zone.maxZ) };
  return { groundY: toMilli(layout.groundY), upperY: toMilli(layout.upperY), slabs, ramps, bounds, gap };
}

export const ARENA_SURFACES_MILLI: ArenaSurfacesMilli = surfacesMilli(ARENA_LAYOUT);

/** Surface height of the ramp at integer (x, z) mm, or null off the ramp (its edges count as on it). */
export function rampHeightMilli(ramp: RampMilli, x: number, z: number): number | null {
  const rx = x - ramp.fromX;
  const rz = z - ramp.fromZ;
  const along = rx * ramp.ux + rz * ramp.uz;
  if (along < 0 || along > ramp.span) return null;
  const cross = rx * ramp.uz - rz * ramp.ux;
  const inside = ramp.exact ? cross * cross <= ramp.lateral2 : BigInt(cross) * BigInt(cross) <= BigInt(ramp.lateral2);
  if (!inside) return null;
  // along / span is the fraction up the ramp; the product stays far below 2^53.
  return ramp.fromY + Math.round(((ramp.toY - ramp.fromY) * along) / ramp.span);
}

/** Heights (mm) of every walkable surface above or below integer (x, z) mm: slabs, then ramps. Empty over the void. */
export function surfaceHeightsMilli(x: number, z: number, surfaces: ArenaSurfacesMilli = ARENA_SURFACES_MILLI): number[] {
  const heights: number[] = [];
  for (const slab of surfaces.slabs) {
    if (x >= slab.minX && x <= slab.maxX && z >= slab.minZ && z <= slab.maxZ) heights.push(slab.top);
  }
  for (const ramp of surfaces.ramps) {
    const h = rampHeightMilli(ramp, x, z);
    if (h !== null) heights.push(h);
  }
  return heights;
}

/** The walkable surface height (mm) at (x, z) closest to `nearY`, or null over the void. Integer twin of walkableHeightAt. */
export function walkableHeightMilli(x: number, z: number, nearY = 0, surfaces: ArenaSurfacesMilli = ARENA_SURFACES_MILLI): number | null {
  let best: number | null = null;
  for (const h of surfaceHeightsMilli(x, z, surfaces)) {
    if (best === null || Math.abs(h - nearY) < Math.abs(best - nearY)) best = h;
  }
  return best;
}

/**
 * The highest surface at (x, z) whose top is at most `maxTop` (mm): what an agent whose feet
 * can reach `maxTop` stands on there. Null when there is none (the void, or only surfaces
 * above it).
 */
export function supportHeightMilli(x: number, z: number, maxTop: number, surfaces: ArenaSurfacesMilli = ARENA_SURFACES_MILLI): number | null {
  let best: number | null = null;
  for (const h of surfaceHeightsMilli(x, z, surfaces)) {
    if (h <= maxTop && (best === null || h > best)) best = h;
  }
  return best;
}

/**
 * Whether (x, z) is over the void: no slab or ramp above or below it. That is the fall gap,
 * the drop off the deck's front edge and ends, and the empty corners beside the wings. A
 * point outside the bounds counts as void too.
 */
export function isVoidMilli(x: number, z: number, surfaces: ArenaSurfacesMilli = ARENA_SURFACES_MILLI): boolean {
  return surfaceHeightsMilli(x, z, surfaces).length === 0;
}

/**
 * Whether solid geometry at (x, z) blocks a body standing with its feet at `feetY` and
 * `height` tall: a slab or ramp whose top is out of step reach (above feetY + stepUp) while
 * its solid part (a slab down to its bottom, a ramp `thickness` under its surface) overlaps
 * the body. The side of a ramp seen from the yard, or the deck seen from inside the gap.
 */
export function blockedAtMilli(
  x: number,
  z: number,
  feetY: number,
  stepUp: number,
  height: number,
  surfaces: ArenaSurfacesMilli = ARENA_SURFACES_MILLI,
): boolean {
  const reach = feetY + stepUp;
  const head = feetY + height;
  for (const slab of surfaces.slabs) {
    if (x < slab.minX || x > slab.maxX || z < slab.minZ || z > slab.maxZ) continue;
    if (slab.top > reach && slab.bottom < head) return true;
  }
  for (const ramp of surfaces.ramps) {
    const h = rampHeightMilli(ramp, x, z);
    if (h !== null && h > reach && h - ramp.thickness < head) return true;
  }
  return false;
}

/* ------------------------------------------------------------- prop solids */

/**
 * A prop as a solid for driven agents in integer mm:
 * an upright cylinder or an axis-aligned box from the floor (`bottom`) up to `top`. The
 * shapes follow the props as the renderer draws them (apps/web arena/placements.ts: each
 * model's half extents and height at its placed scale), a little inside their outline.
 */
export type PropSolidMilli =
  | { kind: "cylinder"; id: string; x: number; z: number; radius: number; bottom: number; top: number }
  | { kind: "box"; id: string; minX: number; maxX: number; minZ: number; maxZ: number; bottom: number; top: number };

/** A driven agent's body radius against props, mm. */
export const AGENT_RADIUS_MILLI = 350;

/** Collision shape per decor hint: cylinder radius or box half extents (x, z along the sim axes), and height, metres. */
const PROP_SHAPES: Partial<Record<DecorHint, { radius?: number; half?: [number, number]; height: number }>> = {
  // A flag's pole and foot (the cloth hangs above heads).
  flag_away: { radius: 0.35, height: 2.6 },
  flag_home: { radius: 0.35, height: 2.6 },
  recovery_beacon: { radius: 0.45, height: 1.2 },
  // Long and low, parallel to the lower lane: a jump (about 0.79 m) clears it.
  barrier_low: { half: [0.92, 0.22], height: 0.7 },
  // Two crates, one stacked on the other.
  crate_navy: { radius: 0.55, height: 1.8 },
  crate_snow: { radius: 0.55, height: 1.8 },
  vent_fan: { radius: 0.7, height: 1.2 },
};

/** A console's collision radius for its anchor (the model's footprint scales with the anchor, up to 1.5x). */
function consoleRadius(anchorRadius: number): number {
  const fit = Math.min(1.5, anchorRadius / 0.63);
  return 0.45 * fit;
}

/** The arena's prop solids: the rockets and the dressing props, in integer mm. */
export function propSolidsMilli(layout: ArenaLayout = ARENA_LAYOUT): PropSolidMilli[] {
  const out: PropSolidMilli[] = [];
  const floor = toMilli(layout.groundY);
  for (const base of layout.bases) {
    // The rocket's body and fins: a little inside its 1.3 m footprint.
    out.push({ kind: "cylinder", id: `rocket-${base.team}`, x: toMilli(base.rocket.x), z: toMilli(base.rocket.z), radius: 1100, bottom: floor, top: floor + toMilli(base.rocket.height) });
  }
  for (const anchor of layout.decor) {
    const bottom = toMilli(anchor.position.y);
    if (anchor.hint === "console") {
      const height = Math.min(1.5, anchor.radius / 0.63) * 1.1;
      out.push({ kind: "cylinder", id: anchor.id, x: toMilli(anchor.position.x), z: toMilli(anchor.position.z), radius: toMilli(consoleRadius(anchor.radius)), bottom, top: bottom + toMilli(height) });
      continue;
    }
    const shape = PROP_SHAPES[anchor.hint];
    if (!shape) continue;
    const top = bottom + toMilli(shape.height);
    if (shape.half) {
      const [hx, hz] = shape.half;
      const x = toMilli(anchor.position.x);
      const z = toMilli(anchor.position.z);
      out.push({ kind: "box", id: anchor.id, minX: x - toMilli(hx), maxX: x + toMilli(hx), minZ: z - toMilli(hz), maxZ: z + toMilli(hz), bottom, top });
    } else {
      out.push({ kind: "cylinder", id: anchor.id, x: toMilli(anchor.position.x), z: toMilli(anchor.position.z), radius: toMilli(shape.radius!), bottom, top });
    }
  }
  return out;
}

export const ARENA_PROP_SOLIDS_MILLI: readonly PropSolidMilli[] = propSolidsMilli(ARENA_LAYOUT);

/**
 * Whether a body of AGENT_RADIUS_MILLI at (x, z) mm, feet at `feetY` (stepping up to
 * `stepUp` mm) and `height` tall, overlaps a prop. A prop whose top is within the step-up is
 * stepped onto, not blocked by; one wholly above the head doesn't block.
 */
export function propBlockedAtMilli(
  x: number,
  z: number,
  feetY: number,
  stepUp: number,
  height: number,
  solids: readonly PropSolidMilli[] = ARENA_PROP_SOLIDS_MILLI,
): boolean {
  const reach = feetY + stepUp;
  const head = feetY + height;
  for (const solid of solids) {
    if (solid.top <= reach || solid.bottom >= head) continue;
    if (solid.kind === "cylinder") {
      const r = solid.radius + AGENT_RADIUS_MILLI;
      const dx = x - solid.x;
      const dz = z - solid.z;
      if (dx * dx + dz * dz < r * r) return true;
    } else if (
      x > solid.minX - AGENT_RADIUS_MILLI &&
      x < solid.maxX + AGENT_RADIUS_MILLI &&
      z > solid.minZ - AGENT_RADIUS_MILLI &&
      z < solid.maxZ + AGENT_RADIUS_MILLI
    ) {
      return true;
    }
  }
  return false;
}

/**
 * The first round prop (cylinder) a body at (x, z) with feet at `feetY` would stand inside,
 * as propBlockedAtMilli tests it, or null. Manual movement slides along it (manual.ts).
 */
export function propCylinderAtMilli(
  x: number,
  z: number,
  feetY: number,
  stepUp: number,
  height: number,
  solids: readonly PropSolidMilli[] = ARENA_PROP_SOLIDS_MILLI,
): Extract<PropSolidMilli, { kind: "cylinder" }> | null {
  const reach = feetY + stepUp;
  const head = feetY + height;
  for (const solid of solids) {
    if (solid.kind !== "cylinder" || solid.top <= reach || solid.bottom >= head) continue;
    const r = solid.radius + AGENT_RADIUS_MILLI;
    const dx = x - solid.x;
    const dz = z - solid.z;
    if (dx * dx + dz * dz < r * r) return solid;
  }
  return null;
}

/** The top of the props (mm) under a body at (x, z) that it could stand on, or null when it stands on none. */
export function propSupportMilli(x: number, z: number, maxTop: number, solids: readonly PropSolidMilli[] = ARENA_PROP_SOLIDS_MILLI): number | null {
  let best: number | null = null;
  for (const solid of solids) {
    if (solid.top > maxTop) continue;
    const over =
      solid.kind === "cylinder"
        ? (x - solid.x) * (x - solid.x) + (z - solid.z) * (z - solid.z) <= solid.radius * solid.radius
        : x >= solid.minX && x <= solid.maxX && z >= solid.minZ && z <= solid.maxZ;
    if (over && (best === null || solid.top > best)) best = solid.top;
  }
  return best;
}

/** Whether (x, z) mm is over the fall gap between the yard and the deck. */
export function insideGapMilli(x: number, z: number, surfaces: ArenaSurfacesMilli = ARENA_SURFACES_MILLI): boolean {
  const g = surfaces.gap;
  return x > g.minX && x < g.maxX && z > g.minZ && z < g.maxZ;
}

/** (x, z) mm clamped into the bounds, each axis on its own. */
export function clampToBoundsMilli(x: number, z: number, surfaces: ArenaSurfacesMilli = ARENA_SURFACES_MILLI): { x: number; z: number } {
  const { minX, maxX, minZ, maxZ } = surfaces.bounds;
  return { x: Math.min(maxX, Math.max(minX, x)), z: Math.min(maxZ, Math.max(minZ, z)) };
}
