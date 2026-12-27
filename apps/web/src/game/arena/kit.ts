/**
 * The arena's structure as plain vertex buffers, one per material: packed-snow floor, plank ramps,
 * woven warning bands, snow-capped edges, ice walls (plus pillars), a vertex-coloured "paint"
 * bucket for timber railings, icicles and the glowing fall lip, and the marks pressed into the
 * snow (a yeti's footprints and the lane chevrons). Merging per material keeps it at seven draw
 * calls.
 *
 * The floor carries the match's read in its vertex colours (baked once, the same on every tier):
 * each team's half leans toward its team colour, and a soft blue contact shade sits under
 * railings, beside ramp walls and around props.
 *
 * Pure: no three.js, no React, no DOM. Everything is derived from ARENA_LAYOUT (sim
 * metres) through the world/coords helpers, so the kit follows the layout if it changes.
 * materials.ts turns the buffers into BufferGeometry; checks.ts validates them.
 *
 * World frame reminder: world.x = sim.z - 14 (lower lane -8, centre 0, deck +8),
 * world.z = 20 - sim.x (team 0 base +16, team 1 base -16), Y up.
 */
import {
  ARENA_LAYOUT,
  distanceToSegmentXZ,
  insideRect,
  type ArenaLayout,
  type NodeId,
  type PathSegment,
  type Ramp,
  type Slab,
  type TeamId,
} from "@lofi/game-core";
import { simMetresToWorld, simRectToWorld, worldToSimMetres } from "../world/coords";
import { TEAM_COLORS } from "../world/palette";
import { ARENA_COLORS } from "./config";
import { occlusionFalloff, teamHalf, teamTintFactor } from "./cues";

/* ---------------------------------------------------------------- tunables */

export const KIT = {
  /** Visible hull depth under the ground slabs (the layout's own bottom is only 0.6 m). */
  hullDepth: 3,
  /** edge_trim band height on slab sides; equals the deck thickness so the deck edge is one band. */
  trimHeight: 0.6,
  /** edge_trim is 1024x380: keep its aspect when V spans the band height. */
  trimAspect: 1024 / 380,
  wallPeriod: 2.4,
  /** Metres one repeat of the snow covers. */
  floorTile: 8,
  gripPeriod: 2.4,
  hazardTile: 1.2,
  hazardWidth: 0.45,
  /** Lift of decals above the surface they sit on (materials also use polygonOffset). */
  decalLift: 0.01,
  /** Ramp surfaces sit this much above the sim surface so the low end never z-fights the floor. */
  rampLift: 0.012,
  /** Hazard bands at a ramp's low end and just below its top, in flat metres (wide enough to read on a phone). */
  rampBandLength: 0.85,
  railInset: 0.18,
  railHeight: 0.8,
  railMidHeight: 0.42,
  postSize: 0.14,
  railSize: 0.14,
  midRailSize: 0.08,
  postSpacing: 1.6,
  /** Minimum XZ distance from a railing to any path centre line. */
  railClear: 1,
  /** Railings also stay this far outside a ramp's walking strip. */
  rampRailAir: 0.3,
  minRailRun: 0.5,
  columnBottom: -8,
  deckColumnSize: 0.9,
  landingColumnSize: 0.7,
  rampColumnSize: 0.7,
  /** Floor grid cell, metres: carries the baked contact shade and the team lean. */
  floorCell: 1,
  /** Contact shade: reach (metres) and depth (0..1 toward the occlusion tint) per occluder. */
  railShadeReach: 0.9,
  railShade: 0.42,
  wallShadeReach: 1.1,
  wallShade: 0.5,
  propShadeReach: 0.75,
  propShade: 0.45,
  /** Columns darken toward the slab they hold up, over this length below their collar. */
  columnShadeLength: 1.8,
  columnShade: 0.5,
  /** Ramp side walls over the yard darken where they meet the floor. */
  rampWallFootShade: 0.32,
  /** A ramp's walking surface shades from this at its foot to full light at its top. */
  rampFootShade: 0.3,
  /** The glowing lip on the open front of the deck: a band on top and one down the face. */
  lipWidth: 0.24,
  lipDrop: 0.22,
  /**
   * The lip's paint is its hue (brightest channel 1) times this: paint past white glows,
   * fully at this value (materials.ts patchVertexGlow).
   */
  lipGlow: 1.25,
  /** Lane chevrons: spacing along a lane, size (across x along), and clearances at nodes. */
  chevronSpacing: 1.7,
  chevronWidth: 1.15,
  chevronLength: 0.72,
  /**
   * A yeti's footprints across the halfway line (walking along world z), in the strip between
   * the centre spawner and the island's props.
   */
  footLength: 1.1,
  footWidth: 0.82,
  footStep: 1.15,
  footSpread: 0.36,
  footprints: 6,
  trailX: -2.15,
  /** Icicles under the snow-capped edges: how far apart, and their longest (metres). */
  icicleSpacing: 0.42,
  icicleLength: 0.85,
  /** Snow lying along the top rails. */
  railSnow: 0.07,
} as const;

/* ------------------------------------------------------------------- types */

export type KitBucket = "floor" | "ramp" | "hazard" | "trim" | "wall" | "paint" | "decal";
export const KIT_BUCKETS: readonly KitBucket[] = ["floor", "ramp", "hazard", "trim", "wall", "paint", "decal"];

/** Non-indexed-by-material vertex data; `colors` are linear RGB (already height-tinted). */
export interface MeshBuffers {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

export interface V3 {
  x: number;
  y: number;
  z: number;
}

type UV = readonly [number, number];
type RGB = readonly [number, number, number];
type Quad = readonly [V3, V3, V3, V3];

/** A layout slab in world metres. `hullBottom` is where its visible sides end. */
export interface WorldSlab {
  id: string;
  kind: Slab["kind"];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  top: number;
  hullBottom: number;
  upper: boolean;
}

/** An exposed stretch of a slab side (no same-level slab continues beyond it). */
export interface ExposedEdge {
  slab: WorldSlab;
  /** The world axis that is constant along this edge. */
  axis: "x" | "z";
  coord: number;
  /** Outward direction along `axis`. */
  sign: 1 | -1;
  /** Interval along the other axis. */
  from: number;
  to: number;
  /** The drop beyond this edge is a fall zone (the gap under the deck). */
  gapFacing: boolean;
}

/** A straight railing between two points on the walking surface (feet of the end posts). */
export interface RailRun {
  from: V3;
  to: V3;
  kind: "edge" | "ramp";
}

export interface ColumnSpec {
  id: string;
  x: number;
  z: number;
  size: number;
  top: number;
  bottom: number;
}

/** A flat decal quad (hazard band), kept for validation. */
export interface Band {
  id: string;
  corners: Quad;
}

/** A painted lane chevron: where it sits and which way (and whose base) it points. */
export interface Chevron {
  id: string;
  team: TeamId;
  centre: V3;
  /** Unit direction of travel (along the surface; tilted on a ramp). */
  dir: V3;
}

/**
 * Something standing on the floor that shades it (a prop's footprint): a capsule from `a`
 * to `b` (equal for a round prop) of `radius`, on the surface at height `y`.
 */
export interface KitContact {
  a: { x: number; z: number };
  b: { x: number; z: number };
  radius: number;
  y: number;
}

export interface KitOptions {
  /** Props standing on the floor on this tier, for the baked contact shade. */
  contacts?: readonly KitContact[];
}

export interface ArenaKit {
  buckets: Record<KitBucket, MeshBuffers>;
  slabs: WorldSlab[];
  edges: ExposedEdge[];
  rails: RailRun[];
  columns: ColumnSpec[];
  bands: Band[];
  /** The glowing lips on the open edges an agent can fall from (the deck's front). */
  lips: Band[];
  chevrons: Chevron[];
}

/* ------------------------------------------------------------ small maths */

const EPS = 1e-6;
const up: V3 = { x: 0, y: 1, z: 0 };
const down: V3 = { x: 0, y: -1, z: 0 };

const v = (x: number, y: number, z: number): V3 => ({ x, y, z });
const add = (a: V3, b: V3): V3 => v(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a: V3, b: V3): V3 => v(a.x - b.x, a.y - b.y, a.z - b.z);
const scale = (a: V3, s: number): V3 => v(a.x * s, a.y * s, a.z * s);
const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: V3, b: V3): V3 => v(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const length = (a: V3): number => Math.hypot(a.x, a.y, a.z);
const normalize = (a: V3): V3 => {
  const l = length(a);
  return l < EPS ? v(0, 0, 0) : scale(a, 1 / l);
};
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerp3 = (a: V3, b: V3, t: number): V3 => v(lerp(a.x, b.x, t), lerp(a.y, b.y, t), lerp(a.z, b.z, t));
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** sRGB hex (#rrggbb) to linear RGB, matching three's ColorManagement. */
export function hexToLinear(hex: string): RGB {
  const n = Number.parseInt(hex.slice(1), 16);
  const channel = (c: number): number => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [channel((n >> 16) & 255), channel((n >> 8) & 255), channel(n & 255)];
}

const WHITE: RGB = [1, 1, 1];
const DEPTH_TINT = hexToLinear(ARENA_COLORS.depthTint);
const PAINT = {
  post: hexToLinear(ARENA_COLORS.paint.post),
  rail: hexToLinear(ARENA_COLORS.paint.rail),
  railLow: hexToLinear(ARENA_COLORS.paint.railLow),
  snow: hexToLinear(ARENA_COLORS.paint.snow),
  collar: hexToLinear(ARENA_COLORS.paint.collar),
  collarDark: hexToLinear(ARENA_COLORS.paint.collarDark),
  icicle: hexToLinear(ARENA_COLORS.paint.icicle),
  icicleTip: hexToLinear(ARENA_COLORS.paint.icicleTip),
};

const TEAM_LINEAR: readonly [RGB, RGB] = [hexToLinear(TEAM_COLORS[0]), hexToLinear(TEAM_COLORS[1])];
const OCCLUSION = hexToLinear(ARENA_COLORS.floor.occlusion);
const normalised = (c: RGB): RGB => {
  const m = Math.max(c[0], c[1], c[2]);
  return m > 0 ? [c[0] / m, c[1] / m, c[2] / m] : [1, 1, 1];
};
const LIP = ((): RGB => {
  const c = normalised(hexToLinear(ARENA_COLORS.lip));
  return [c[0] * KIT.lipGlow, c[1] * KIT.lipGlow, c[2] * KIT.lipGlow];
})();

const mul = (a: RGB, b: RGB): RGB => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];

/** Darkens toward the occlusion tint: `amount` 0 = untouched, 1 = the full tint. */
function shadeToward(amount: number): RGB {
  const k = Math.min(1, Math.max(0, amount));
  return [lerp(1, OCCLUSION[0], k), lerp(1, OCCLUSION[1], k), lerp(1, OCCLUSION[2], k)];
}

/** Vertex tint by height: full colour at the floor, fading toward DEPTH_TINT far below. */
function heightTint(y: number): RGB {
  const t = smoothstep(KIT.columnBottom, 0.5, y);
  return [lerp(DEPTH_TINT[0], 1, t), lerp(DEPTH_TINT[1], 1, t), lerp(DEPTH_TINT[2], 1, t)];
}

/* --------------------------------------------------------------- emitters */

function emptyBuffers(): MeshBuffers {
  return { positions: [], normals: [], uvs: [], colors: [], indices: [] };
}

/** One colour for the whole quad, or one per corner (same order as the corners). */
type QuadColor = RGB | readonly [RGB, RGB, RGB, RGB];

function isCornerColors(c: QuadColor): c is readonly [RGB, RGB, RGB, RGB] {
  return Array.isArray(c[0]);
}

/**
 * Appends a planar quad. The winding is fixed so the face normal points along `facing`,
 * which makes every face front-facing from outside the solid. Degenerate quads are
 * skipped; a quad with two coincident corners is emitted as a triangle.
 */
function emitQuad(b: MeshBuffers, p: Quad, uv: readonly [UV, UV, UV, UV], facing: V3, color: QuadColor = WHITE): void {
  // Newell's method: robust even when two corners coincide.
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < 4; i++) {
    const a = p[i]!;
    const c = p[(i + 1) % 4]!;
    nx += (a.y - c.y) * (a.z + c.z);
    ny += (a.z - c.z) * (a.x + c.x);
    nz += (a.x - c.x) * (a.y + c.y);
  }
  let n = v(nx, ny, nz);
  const len = length(n);
  if (len < 1e-9) return;
  n = scale(n, 1 / len);
  const order = dot(n, facing) < 0 ? [0, 3, 2, 1] : [0, 1, 2, 3];
  if (order[1] === 3) n = scale(n, -1);
  const start = b.positions.length / 3;
  const corners = isCornerColors(color) ? color : null;
  for (const i of order) {
    const q = p[i]!;
    const t = uv[i]!;
    const base = corners ? corners[i]! : (color as RGB);
    const tint = heightTint(q.y);
    b.positions.push(q.x, q.y, q.z);
    b.normals.push(n.x, n.y, n.z);
    b.uvs.push(t[0], t[1]);
    b.colors.push(base[0] * tint[0], base[1] * tint[1], base[2] * tint[2]);
  }
  b.indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
}

const NO_UV: readonly [UV, UV, UV, UV] = [
  [0, 0],
  [0, 0],
  [0, 0],
  [0, 0],
];

/**
 * A box from 8 corners indexed by bits: bit 0 = along (from -> to), bit 1 = side +,
 * bit 2 = up +. Faces are wound outward using the centroid, so any convex hexahedron works.
 */
function emitHexahedron(b: MeshBuffers, c: readonly V3[], color: RGB): void {
  const centre = scale(c.reduce((acc, p) => add(acc, p), v(0, 0, 0)), 1 / 8);
  const faces: readonly (readonly [number, number, number, number])[] = [
    [0, 2, 6, 4],
    [1, 3, 7, 5],
    [0, 1, 5, 4],
    [2, 3, 7, 6],
    [0, 1, 3, 2],
    [4, 5, 7, 6],
  ];
  for (const f of faces) {
    const quad: Quad = [c[f[0]]!, c[f[1]]!, c[f[2]]!, c[f[3]]!];
    const mid = scale(add(add(quad[0], quad[1]), add(quad[2], quad[3])), 0.25);
    emitQuad(b, quad, NO_UV, sub(mid, centre), color);
  }
}

/**
 * A beam of `width` x `height` cross-section whose centre line runs from `a` to `c`.
 * `upHint` picks the cross-section's up direction (world up by default; pass a
 * horizontal direction for vertical posts so they line up with their railing).
 */
function emitBeam(b: MeshBuffers, a: V3, c: V3, width: number, height: number, color: RGB, upHint: V3 = up): void {
  const d = normalize(sub(c, a));
  let side = normalize(cross(d, upHint));
  if (length(side) < EPS) side = normalize(cross(d, v(0, 0, 1)));
  const u = normalize(cross(side, d));
  const corners: V3[] = [];
  for (let i = 0; i < 8; i++) {
    const base = i & 1 ? c : a;
    const s = scale(side, (i & 2 ? 0.5 : -0.5) * width);
    const h = scale(u, (i & 4 ? 0.5 : -0.5) * height);
    corners.push(add(add(base, s), h));
  }
  emitHexahedron(b, corners, color);
}

/** Axis-aligned box in the paint bucket. */
function emitAxisBox(b: MeshBuffers, min: V3, max: V3, color: RGB): void {
  const corners: V3[] = [];
  for (let i = 0; i < 8; i++) corners.push(v(i & 1 ? max.x : min.x, i & 4 ? max.y : min.y, i & 2 ? max.z : min.z));
  emitHexahedron(b, corners, color);
}

/* ------------------------------------------------------------------ slabs */

export function worldSlabs(layout: ArenaLayout = ARENA_LAYOUT): WorldSlab[] {
  return layout.slabs.map((slab) => {
    const rect = simRectToWorld(slab);
    const upper = slab.top > layout.groundY + EPS;
    return {
      id: slab.id,
      kind: slab.kind,
      ...rect,
      top: slab.top,
      hullBottom: upper ? slab.bottom : layout.groundY - KIT.hullDepth,
      upper,
    };
  });
}

function insideWorld(slab: WorldSlab, x: number, z: number, margin = EPS): boolean {
  return x >= slab.minX - margin && x <= slab.maxX + margin && z >= slab.minZ - margin && z <= slab.maxZ + margin;
}

/** Is the world point over a walkable slab at height `top`? */
function onLevel(slabs: WorldSlab[], top: number, x: number, z: number, margin = EPS): boolean {
  return slabs.some((s) => Math.abs(s.top - top) < EPS && insideWorld(s, x, z, margin));
}

function inFallZone(layout: ArenaLayout, x: number, z: number): boolean {
  const sim = worldToSimMetres(x, 0, z);
  return layout.fallZones.some((zone) => insideRect(zone, sim.x, sim.z, 0));
}

/** Point on an edge line: `along` on the edge axis, `inset` metres inward (negative = outward). */
function edgePoint(e: Pick<ExposedEdge, "axis" | "coord" | "sign">, along: number, y: number, inset = 0): V3 {
  const c = e.coord - e.sign * inset;
  return e.axis === "x" ? v(c, y, along) : v(along, y, c);
}

function outwardOf(e: Pick<ExposedEdge, "axis" | "sign">): V3 {
  return e.axis === "x" ? v(e.sign, 0, 0) : v(0, 0, e.sign);
}

function subtractIntervals(from: number, to: number, cuts: [number, number][]): [number, number][] {
  let pieces: [number, number][] = [[from, to]];
  for (const [a, b] of cuts) {
    const next: [number, number][] = [];
    for (const [p, q] of pieces) {
      if (b <= p + EPS || a >= q - EPS) {
        next.push([p, q]);
        continue;
      }
      if (a > p + EPS) next.push([p, a]);
      if (b < q - EPS) next.push([b, q]);
    }
    pieces = next;
  }
  return pieces.filter(([a, b]) => b - a > 1e-3);
}

/** Every stretch of slab side with no same-level slab directly beyond it. */
function exposedEdges(slabs: WorldSlab[], layout: ArenaLayout = ARENA_LAYOUT): ExposedEdge[] {
  const edges: ExposedEdge[] = [];
  for (const s of slabs) {
    const sides = [
      { axis: "x" as const, coord: s.maxX, sign: 1 as const, from: s.minZ, to: s.maxZ },
      { axis: "x" as const, coord: s.minX, sign: -1 as const, from: s.minZ, to: s.maxZ },
      { axis: "z" as const, coord: s.maxZ, sign: 1 as const, from: s.minX, to: s.maxX },
      { axis: "z" as const, coord: s.minZ, sign: -1 as const, from: s.minX, to: s.maxX },
    ];
    for (const side of sides) {
      const cuts: [number, number][] = [];
      for (const t of slabs) {
        if (t === s || Math.abs(t.top - s.top) > EPS) continue;
        const touching =
          side.axis === "x"
            ? Math.abs((side.sign > 0 ? t.minX : t.maxX) - side.coord) < 1e-4
            : Math.abs((side.sign > 0 ? t.minZ : t.maxZ) - side.coord) < 1e-4;
        if (!touching) continue;
        cuts.push(side.axis === "x" ? [t.minZ, t.maxZ] : [t.minX, t.maxX]);
      }
      for (const [from, to] of subtractIntervals(side.from, side.to, cuts)) {
        const probe = (f: number): boolean => {
          const p = edgePoint(side, lerp(from, to, f), 0, -0.3);
          return inFallZone(layout, p.x, p.z);
        };
        edges.push({ slab: s, ...side, from, to, gapFacing: probe(0.25) && probe(0.75) });
      }
    }
  }
  return edges;
}

/* ------------------------------------------------------------------ paths */

export interface WorldPath {
  id: string;
  kind: PathSegment["kind"];
  from: V3;
  to: V3;
  /** Half-width of the walking strip for ramps, 0 for plain paths. */
  halfWidth: number;
}

export function worldPaths(layout: ArenaLayout = ARENA_LAYOUT): WorldPath[] {
  return layout.paths.map((p) => {
    const ramp = layout.ramps.find((r) => (r.low === p.a && r.high === p.b) || (r.low === p.b && r.high === p.a));
    return {
      id: p.id,
      kind: p.kind,
      from: simMetresToWorld(p.from.x, p.from.y, p.from.z),
      to: simMetresToWorld(p.to.x, p.to.y, p.to.z),
      halfWidth: ramp ? ramp.width / 2 : 0,
    };
  });
}

/**
 * How much a railing at (x, z) intrudes on walking room: the smallest margin to any path
 * (negative = too close). Plain paths need KIT.railClear from their centre line; ramps
 * need their half-width plus KIT.rampRailAir, measured only alongside the ramp (past its
 * ends the ramp no longer exists and the connected paths take over).
 */
export function railMargin(paths: readonly WorldPath[], x: number, z: number, ignore?: string): number {
  let margin = Number.POSITIVE_INFINITY;
  for (const p of paths) {
    if (p.id === ignore) continue;
    if (p.halfWidth > 0) {
      const dx = p.to.x - p.from.x;
      const dz = p.to.z - p.from.z;
      const len2 = dx * dx + dz * dz;
      const t = ((x - p.from.x) * dx + (z - p.from.z) * dz) / len2;
      if (t < 0 || t > 1) continue;
      const lateral = Math.abs((x - p.from.x) * dz - (z - p.from.z) * dx) / Math.sqrt(len2);
      margin = Math.min(margin, lateral - (p.halfWidth + KIT.rampRailAir));
    } else {
      margin = Math.min(margin, distanceToSegmentXZ(p, x, z) - KIT.railClear);
    }
  }
  return margin;
}

/* ------------------------------------------------------------------ ramps */

interface WorldRamp {
  id: string;
  ramp: Ramp;
  pathId: string;
  from: V3;
  to: V3;
  /** Unit horizontal direction up the ramp, and the horizontal unit to its side. */
  dir: V3;
  lateral: V3;
  flatLength: number;
  halfWidth: number;
  thickness: number;
}

function worldRamps(layout: ArenaLayout): WorldRamp[] {
  return layout.ramps.map((ramp) => {
    const from = simMetresToWorld(ramp.from.x, ramp.from.y + KIT.rampLift, ramp.from.z);
    const to = simMetresToWorld(ramp.to.x, ramp.to.y + KIT.rampLift, ramp.to.z);
    const flat = v(to.x - from.x, 0, to.z - from.z);
    const dir = normalize(flat);
    const path = layout.paths.find((p) => (p.a === ramp.low && p.b === ramp.high) || (p.a === ramp.high && p.b === ramp.low));
    return {
      id: ramp.id,
      ramp,
      pathId: path?.id ?? "",
      from,
      to,
      dir,
      lateral: v(dir.z, 0, -dir.x),
      flatLength: length(flat),
      halfWidth: ramp.width / 2,
      thickness: ramp.thickness,
    };
  });
}

/** Point on the ramp surface at param t (0 low end, 1 top) and signed lateral offset. */
function rampPoint(r: WorldRamp, t: number, lateral: number): V3 {
  return add(lerp3(r.from, r.to, t), scale(r.lateral, lateral));
}

/** Ramp surface height under a world XZ point, or null when off the strip. */
function rampSurfaceAt(r: WorldRamp, x: number, z: number): number | null {
  const rel = v(x - r.from.x, 0, z - r.from.z);
  const t = dot(rel, r.dir) / r.flatLength;
  const lat = dot(rel, r.lateral);
  if (t < -EPS || t > 1 + EPS || Math.abs(lat) > r.halfWidth + EPS) return null;
  return lerp(r.from.y, r.to.y, Math.min(1, Math.max(0, t)));
}

type SideState = "ground" | "upper" | "void";

function sideState(slabs: WorldSlab[], p: V3): SideState {
  if (slabs.some((s) => s.upper && insideWorld(s, p.x, p.z, 0))) return "upper";
  if (slabs.some((s) => !s.upper && insideWorld(s, p.x, p.z, 0))) return "ground";
  return "void";
}

/** Params in [0, 1] where the side line's state changes, found by sampling then bisection. */
function sideBreaks(slabs: WorldSlab[], r: WorldRamp, lateral: number): number[] {
  const steps = Math.ceil(r.flatLength / 0.05);
  const breaks: number[] = [];
  let prev = sideState(slabs, rampPoint(r, 0, lateral));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const state = sideState(slabs, rampPoint(r, t, lateral));
    if (state !== prev) {
      let lo = (i - 1) / steps;
      let hi = t;
      for (let k = 0; k < 30; k++) {
        const mid = (lo + hi) / 2;
        if (sideState(slabs, rampPoint(r, mid, lateral)) === prev) lo = mid;
        else hi = mid;
      }
      breaks.push((lo + hi) / 2);
      prev = state;
    }
  }
  return breaks;
}

/* ---------------------------------------------------------------- builder */

export function buildArenaKit(layout: ArenaLayout = ARENA_LAYOUT, options: KitOptions = {}): ArenaKit {
  const buckets: Record<KitBucket, MeshBuffers> = {
    floor: emptyBuffers(),
    ramp: emptyBuffers(),
    hazard: emptyBuffers(),
    trim: emptyBuffers(),
    wall: emptyBuffers(),
    paint: emptyBuffers(),
    decal: emptyBuffers(),
  };
  const slabs = worldSlabs(layout);
  const edges = exposedEdges(slabs, layout);
  const paths = worldPaths(layout);
  const ramps = worldRamps(layout);
  const rails: RailRun[] = [];
  const bands: Band[] = [];
  const lips: Band[] = [];
  const groundY = layout.groundY;

  const floorUV = (x: number, z: number): UV => [x / KIT.floorTile, z / KIT.floorTile];
  const hazardUV = (x: number, z: number): UV => [x / KIT.hazardTile, z / KIT.hazardTile];
  const trimPeriod = (band: number): number => band * KIT.trimAspect;

  // Upper slabs float over the void: close them underneath (shadow casting, landscape views).
  for (const s of slabs) {
    if (!s.upper) continue;
    const b = s.hullBottom;
    emitQuad(buckets.wall, [v(s.minX, b, s.minZ), v(s.maxX, b, s.minZ), v(s.maxX, b, s.maxZ), v(s.minX, b, s.maxZ)], NO_UV, down);
  }

  // Sides: an edge_trim band at the top, hull wall panels below it.
  for (const e of edges) {
    const s = e.slab;
    const trimBottom = Math.max(s.top - KIT.trimHeight, s.hullBottom);
    const out = outwardOf(e);
    const period = trimPeriod(KIT.trimHeight);
    const vLow = 1 - (s.top - trimBottom) / KIT.trimHeight;
    emitQuad(
      buckets.trim,
      [edgePoint(e, e.from, trimBottom), edgePoint(e, e.to, trimBottom), edgePoint(e, e.to, s.top), edgePoint(e, e.from, s.top)],
      [
        [e.from / period, vLow],
        [e.to / period, vLow],
        [e.to / period, 1],
        [e.from / period, 1],
      ],
      out,
    );
    if (trimBottom - s.hullBottom > 1e-3) {
      const vb = (y: number): number => (y - s.hullBottom) / KIT.wallPeriod;
      emitQuad(
        buckets.wall,
        [edgePoint(e, e.from, s.hullBottom), edgePoint(e, e.to, s.hullBottom), edgePoint(e, e.to, trimBottom), edgePoint(e, e.from, trimBottom)],
        [
          [e.from / KIT.wallPeriod, 0],
          [e.to / KIT.wallPeriod, 0],
          [e.to / KIT.wallPeriod, vb(trimBottom)],
          [e.from / KIT.wallPeriod, vb(trimBottom)],
        ],
        out,
      );
    }
  }

  emitIcicles(buckets.paint, edges);

  // Railings along exposed edges, except upper edges over the gap (agents fall off there).
  for (const run of mergedRailEdges(edges, slabs)) {
    for (const piece of clearPieces(run, paths)) {
      rails.push({ from: piece.from, to: piece.to, kind: "edge" });
    }
  }

  // Ramps.
  for (const r of ramps) {
    const hw = r.halfWidth;
    const slopeLength = Math.hypot(r.flatLength, r.to.y - r.from.y);
    // Walking surface: grip ribs run across the ramp (U across the width, V up the slope).
    // A soft shade at the foot rising to full light at the top reads as a climb, even on
    // a phone where the ribs blur together.
    const foot = shadeToward(KIT.rampFootShade);
    emitQuad(
      buckets.ramp,
      [rampPoint(r, 0, -hw), rampPoint(r, 0, hw), rampPoint(r, 1, hw), rampPoint(r, 1, -hw)],
      [
        [0, 0],
        [1, 0],
        [1, slopeLength / KIT.gripPeriod],
        [0, slopeLength / KIT.gripPeriod],
      ],
      up,
      [foot, foot, WHITE, WHITE],
    );
    // Underside (hidden inside the yard at the low end; closes the solid for shadows).
    const under = (t: number, lat: number): V3 => add(rampPoint(r, t, lat), v(0, -r.thickness, 0));
    emitQuad(buckets.wall, [under(0, -hw), under(0, hw), under(1, hw), under(1, -hw)], NO_UV, down);

    // Hazard bands across the foot and just below the top.
    const bandT = KIT.rampBandLength / r.flatLength;
    const bandRanges: [number, number][] = [
      [0, bandT],
      [1 - 2 * bandT, 1 - bandT],
    ];
    for (const [t0, t1] of bandRanges) {
      const lift = v(0, KIT.decalLift, 0);
      const q: Quad = [add(rampPoint(r, t0, -hw), lift), add(rampPoint(r, t0, hw), lift), add(rampPoint(r, t1, hw), lift), add(rampPoint(r, t1, -hw), lift)];
      const along = (t: number): number => (t * slopeLength) / KIT.hazardTile;
      const across = (lat: number): number => (lat + hw) / KIT.hazardTile;
      emitQuad(
        buckets.hazard,
        q,
        [
          [across(-hw), along(t0)],
          [across(hw), along(t0)],
          [across(hw), along(t1)],
          [across(-hw), along(t1)],
        ],
        up,
      );
      bands.push({ id: `${r.id}-${t0 === 0 ? "foot" : "top"}`, corners: q });
    }

    // Sides: a trim band the ramp's thickness tall; over the yard the wedge below it is wall.
    const band = r.thickness;
    const period = trimPeriod(band);
    for (const sideSign of [-1, 1] as const) {
      const lat = sideSign * hw;
      const out = scale(r.lateral, sideSign);
      const cuts = [0, ...sideBreaks(slabs, r, lat), 1];
      const segs: [number, number][] = [];
      for (let i = 0; i + 1 < cuts.length; i++) {
        const t0 = cuts[i]!;
        const t1 = cuts[i + 1]!;
        const n = Math.max(1, Math.ceil(((t1 - t0) * r.flatLength) / 1.5));
        for (let k = 0; k < n; k++) segs.push([lerp(t0, t1, k / n), lerp(t0, t1, (k + 1) / n)]);
      }
      for (const [t0, t1] of segs) {
        const state = sideState(slabs, rampPoint(r, (t0 + t1) / 2, lat));
        if (state === "upper") continue;
        const top0 = rampPoint(r, t0, lat);
        const top1 = rampPoint(r, t1, lat);
        const floor = state === "ground" ? groundY : Number.NEGATIVE_INFINITY;
        const bandBottom = (p: V3): number => Math.max(p.y - band, floor);
        const b0 = v(top0.x, bandBottom(top0), top0.z);
        const b1 = v(top1.x, bandBottom(top1), top1.z);
        const u0 = (t0 * r.flatLength) / period;
        const u1 = (t1 * r.flatLength) / period;
        emitQuad(
          buckets.trim,
          [b0, b1, top1, top0],
          [
            [u0, 1 - (top0.y - b0.y) / band],
            [u1, 1 - (top1.y - b1.y) / band],
            [u1, 1],
            [u0, 1],
          ],
          out,
        );
        if (state === "ground" && (b0.y > groundY + 1e-3 || b1.y > groundY + 1e-3)) {
          const w0 = v(top0.x, groundY, top0.z);
          const w1 = v(top1.x, groundY, top1.z);
          const wu0 = (t0 * r.flatLength) / KIT.wallPeriod;
          const wu1 = (t1 * r.flatLength) / KIT.wallPeriod;
          const wv = (y: number): number => (y - groundY) / KIT.wallPeriod;
          // Contact shade where the wall meets the yard floor.
          const foot = shadeToward(KIT.rampWallFootShade);
          emitQuad(
            buckets.wall,
            [w0, w1, b1, b0],
            [
              [wu0, 0],
              [wu1, 0],
              [wu1, wv(b1.y)],
              [wu0, wv(b0.y)],
            ],
            out,
            [foot, foot, WHITE, WHITE],
          );
        }
      }
    }

    // End cap where the wedge over the yard meets the open gap: floor up to the underside.
    const exitA = firstExit(slabs, r, -hw);
    const exitB = firstExit(slabs, r, hw);
    if (exitA !== null && exitB !== null) {
      const pa = rampPoint(r, exitA, -hw);
      const pb = rampPoint(r, exitB, hw);
      const q: Quad = [v(pa.x, groundY, pa.z), v(pb.x, groundY, pb.z), v(pb.x, pb.y - r.thickness, pb.z), v(pa.x, pa.y - r.thickness, pa.z)];
      if (q[3].y > groundY + 1e-3 || q[2].y > groundY + 1e-3) emitQuad(buckets.wall, q, NO_UV, r.dir);
    }

    // Side railings wherever the ramp crosses open air.
    for (const sideSign of [-1, 1] as const) {
      const lat = sideSign * (hw - KIT.railInset);
      const steps = Math.ceil(r.flatLength / 0.1);
      let runStart: number | null = null;
      const flush = (endT: number): void => {
        if (runStart === null) return;
        if ((endT - runStart) * r.flatLength >= KIT.minRailRun) {
          rails.push({ from: rampPoint(r, runStart, lat), to: rampPoint(r, endT, lat), kind: "ramp" });
        }
        runStart = null;
      };
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const p = rampPoint(r, t, lat);
        const open = !slabs.some((s) => insideWorld(s, p.x, p.z, 0.12)) && railMargin(paths, p.x, p.z, r.pathId) >= 0;
        if (open && runStart === null) runStart = t;
        if (!open) flush(Math.max(0, t - 1 / steps));
      }
      flush(1);
    }
  }

  // Emit every railing: posts plus a top and a mid rail.
  for (const run of rails) emitRailing(buckets.paint, run);

  // Columns under the deck, the landings and the ramps' spans over the gap.
  const columns = columnSpecs(slabs, ramps);
  for (const c of columns) emitColumn(buckets, c);

  // Walkable tops, now that every occluder is known: a grid carrying the team lean and the
  // contact shade in its vertex colours.
  const occlusion = occlusionField(rails, ramps, options.contacts ?? [], groundY);
  for (const s of slabs) emitFloorTop(buckets.floor, s, occlusion, floorUV);

  // Hazard bands along every walkable edge that drops into the fall gap. Where an agent
  // can actually fall (the deck's open front), a glowing lip runs along the very edge and
  // the stripes sit just inside it.
  for (const e of edges) {
    if (!e.gapFacing) continue;
    const top = e.slab.top;
    const y = top + KIT.decalLift;
    const fall = e.slab.upper;
    const inset = fall ? KIT.lipWidth : 0;
    const q: Quad = [
      edgePoint(e, e.from, y, inset),
      edgePoint(e, e.to, y, inset),
      edgePoint(e, e.to, y, inset + KIT.hazardWidth),
      edgePoint(e, e.from, y, inset + KIT.hazardWidth),
    ];
    const shade = (p: V3): RGB => shadeToward(occlusion(p.x, p.z, top));
    emitQuad(
      buckets.hazard,
      q,
      [hazardUV(q[0].x, q[0].z), hazardUV(q[1].x, q[1].z), hazardUV(q[2].x, q[2].z), hazardUV(q[3].x, q[3].z)],
      up,
      [shade(q[0]), shade(q[1]), shade(q[2]), shade(q[3])],
    );
    const id = `edge-${e.slab.id}-${e.axis}${e.sign > 0 ? "+" : "-"}`;
    bands.push({ id, corners: q });
    if (fall) lips.push(emitLip(buckets.paint, e, id));
  }

  const chevrons = emitDecals(buckets.decal, layout, ramps);

  return { buckets, slabs, edges, rails, columns, bands, lips, chevrons };
}

/* ------------------------------------------------------------------ floor */

/**
 * Contact shade (0..1) on a walkable surface at (x, z) of height `top`: under railings,
 * beside ramp walls rising off the yard, and around props standing on the floor.
 * Occluders stack like layered shade (1 minus the product of what each lets through).
 */
export type OcclusionField = (x: number, z: number, top: number) => number;

function occlusionField(rails: readonly RailRun[], ramps: readonly WorldRamp[], contacts: readonly KitContact[], groundY: number): OcclusionField {
  const edgeRails = rails.filter((r) => r.kind === "edge");
  return (x, z, top) => {
    let keep = 1;
    for (const run of edgeRails) {
      if (Math.abs(run.from.y - top) > 0.05) continue;
      const d = distanceToSegmentXZ(run, x, z) - KIT.postSize / 2;
      if (d < KIT.railShadeReach) keep *= 1 - KIT.railShade * occlusionFalloff(d, KIT.railShadeReach);
    }
    if (Math.abs(top - groundY) < EPS) {
      for (const r of ramps) {
        const rel = v(x - r.from.x, 0, z - r.from.z);
        const t = dot(rel, r.dir) / r.flatLength;
        if (t <= 0 || t >= 1) continue;
        const side = Math.abs(dot(rel, r.lateral)) - r.halfWidth;
        if (side < -EPS || side > KIT.wallShadeReach) continue;
        // The wall is as tall as the ramp surface is above the floor here.
        const tall = Math.min(1, Math.max(0, (lerp(r.from.y, r.to.y, t) - groundY) / 0.9));
        keep *= 1 - KIT.wallShade * tall * occlusionFalloff(side, KIT.wallShadeReach);
      }
    }
    for (const c of contacts) {
      if (Math.abs(c.y - top) > 0.25) continue;
      const d = distanceToSegmentXZ({ from: { x: c.a.x, y: 0, z: c.a.z }, to: { x: c.b.x, y: 0, z: c.b.z } }, x, z) - c.radius;
      if (d < KIT.propShadeReach) keep *= 1 - KIT.propShade * occlusionFalloff(d, KIT.propShadeReach);
    }
    return 1 - keep;
  };
}

/** Deterministic 0..1 hash of two whole numbers (the arena looks the same on every load). */
function hash(ix: number, iz: number, salt: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iz | 0, 0x165667b1) ^ Math.imul(salt | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** The floor's lean toward the team whose half world z is on (neutral at the centre). */
export function teamLean(z: number): RGB {
  const half = teamHalf(z);
  return teamTintFactor(TEAM_LINEAR[half.team], half.weight);
}

/** Grid lines across [min, max]: every floorCell metres, plus both ends. */
function gridBreaks(min: number, max: number): number[] {
  const out = [min];
  for (let k = Math.floor(min / KIT.floorCell + EPS) + 1; k * KIT.floorCell < max - 1e-6; k++) out.push(k * KIT.floorCell);
  out.push(max);
  return out;
}

/**
 * A slab's walking surface as a grid of 1 m cells: the team lean and the contact shade vary
 * smoothly across its vertices.
 */
function emitFloorTop(b: MeshBuffers, s: WorldSlab, occlusion: OcclusionField, uvOf: (x: number, z: number) => UV): void {
  const xs = gridBreaks(s.minX, s.maxX);
  const zs = gridBreaks(s.minZ, s.maxZ);
  const seen = new Map<string, RGB>();
  const shadeAt = (x: number, z: number): RGB => {
    const key = `${x.toFixed(3)},${z.toFixed(3)}`;
    let c = seen.get(key);
    if (!c) {
      c = mul(teamLean(z), shadeToward(occlusion(x, z, s.top)));
      seen.set(key, c);
    }
    return c;
  };
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < zs.length; j++) {
      const x0 = xs[i]!;
      const x1 = xs[i + 1]!;
      const z0 = zs[j]!;
      const z1 = zs[j + 1]!;
      emitQuad(
        b,
        [v(x0, s.top, z0), v(x1, s.top, z0), v(x1, s.top, z1), v(x0, s.top, z1)],
        [uvOf(x0, z0), uvOf(x1, z0), uvOf(x1, z1), uvOf(x0, z1)],
        up,
        [shadeAt(x0, z0), shadeAt(x1, z0), shadeAt(x1, z1), shadeAt(x0, z1)],
      );
    }
  }
}

/** The glowing lip along an open edge: a band on top at the very edge and one down the face. */
function emitLip(b: MeshBuffers, e: ExposedEdge, id: string): Band {
  const top = e.slab.top;
  const y = top + KIT.decalLift;
  const strip: Quad = [edgePoint(e, e.from, y, 0), edgePoint(e, e.to, y, 0), edgePoint(e, e.to, y, KIT.lipWidth), edgePoint(e, e.from, y, KIT.lipWidth)];
  emitQuad(b, strip, NO_UV, up, LIP);
  // Just proud of the trim band, so the two never z-fight.
  const proud = -0.004;
  emitQuad(
    b,
    [edgePoint(e, e.from, top - KIT.lipDrop, proud), edgePoint(e, e.to, top - KIT.lipDrop, proud), edgePoint(e, e.to, y, proud), edgePoint(e, e.from, y, proud)],
    NO_UV,
    outwardOf(e),
    LIP,
  );
  return { id: `lip-${id}`, corners: strip };
}

/* ----------------------------------------------------------------- decals */

/** Pixel rects in the decal atlas (materials.ts draws it): a yeti's footprint and one chevron. */
export const DECAL_ATLAS = {
  width: 512,
  height: 256,
  /** Toes toward +x (aspect footLength : footWidth). */
  foot: { x: 8, y: 16, w: 300, h: 224 },
  /** Points toward +x, the direction of travel (aspect chevronLength : chevronWidth). */
  chevron: { x: 336, y: 0, w: 160, h: 256 },
} as const;

type AtlasRect = { x: number; y: number; w: number; h: number };

/** UVs of an atlas rect as [u0, v0, u1, v1], v0 at the rect's bottom (textures flip Y: canvas top is v = 1). */
function atlasUV(r: AtlasRect): [number, number, number, number] {
  return [r.x / DECAL_ATLAS.width, 1 - (r.y + r.h) / DECAL_ATLAS.height, (r.x + r.w) / DECAL_ATLAS.width, 1 - r.y / DECAL_ATLAS.height];
}

/**
 * A decal quad centred on `c`: the rect's canvas x runs along `along` (unit) for
 * `halfLength` each way, its canvas up along `across` (unit) for `halfWidth`.
 */
function emitDecal(b: MeshBuffers, c: V3, along: V3, across: V3, halfLength: number, halfWidth: number, rect: AtlasRect, color: RGB): void {
  const [u0, v0, u1, v1] = atlasUV(rect);
  const p = (s: number, t: number): V3 => add(add(c, scale(along, s * halfLength)), scale(across, t * halfWidth));
  emitQuad(
    b,
    [p(-1, -1), p(1, -1), p(1, 1), p(-1, 1)],
    [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ],
    up,
    color,
  );
}

/** Lane legs from each spawner toward team 0's base (team 1 mirrors them, a* -> b*). */
const HOME_LANES: readonly (readonly [NodeId, NodeId])[] = [
  ["midLow", "aLower"],
  ["aLower", "aPocket"],
  ["mid", "aPocket"],
  ["midHigh", "aUpper"],
  ["aUpper", "aPocket"],
  ["aPocket", "aBase"],
];

/** Room kept clear around a node, metres: spawner halos, the base's pad and glow, junctions. */
function nodeClearance(node: NodeId): number {
  if (node.startsWith("mid")) return 2;
  if (node.endsWith("Base")) return 2.6;
  if (node.endsWith("Pocket")) return 1.3;
  return 0.9;
}

function teamNode(node: NodeId, team: TeamId): NodeId {
  return (team === 0 || node.startsWith("mid") ? node : node.replace(/^a/, "b")) as NodeId;
}

/** Footprints across the halfway line, and each team's lane chevrons pointing home. */
function emitDecals(b: MeshBuffers, layout: ArenaLayout, ramps: readonly WorldRamp[]): Chevron[] {
  const lift = v(0, KIT.decalLift, 0);
  for (let k = 0; k < KIT.footprints; k++) {
    const side = k % 2 === 0 ? 1 : -1;
    const at = v(KIT.trailX + side * KIT.footSpread, layout.groundY + KIT.decalLift, ((KIT.footprints - 1) / 2 - k) * KIT.footStep);
    // Toes a little out. The left foot is the right one mirrored.
    const turn = side * 0.14;
    emitDecal(b, at, v(Math.sin(turn), 0, -Math.cos(turn)), v(Math.cos(turn) * side, 0, Math.sin(turn) * side), KIT.footLength / 2, KIT.footWidth / 2, DECAL_ATLAS.foot, WHITE);
  }

  const chevrons: Chevron[] = [];
  const band = KIT.rampBandLength;
  const half = KIT.chevronLength / 2;
  for (const team of [0, 1] as const) {
    const t = TEAM_LINEAR[team];
    const color: RGB = [lerp(t[0], 1, 0.12), lerp(t[1], 1, 0.12), lerp(t[2], 1, 0.12)];
    for (const [fromId, toId] of HOME_LANES) {
      const from = teamNode(fromId, team);
      const to = teamNode(toId, team);
      const path = layout.paths.find((p) => (p.a === from && p.b === to) || (p.a === to && p.b === from));
      if (!path) continue;
      const forward = path.a === from;
      const s0 = forward ? path.from : path.to;
      const s1 = forward ? path.to : path.from;
      const a = simMetresToWorld(s0.x, s0.y, s0.z);
      const z = simMetresToWorld(s1.x, s1.y, s1.z);
      const length = Math.hypot(z.x - a.x, z.z - a.z);
      if (length < EPS) continue;
      const dirFlat = v((z.x - a.x) / length, 0, (z.z - a.z) / length);
      const ramp = ramps.find((r) => r.pathId === path.id);
      // Chevron centres, in flat metres from `from`, spread evenly between the clearances.
      const start = nodeClearance(from) + half;
      const end = length - nodeClearance(to) - half;
      if (end < start - EPS) continue;
      const n = Math.floor((end - start) / KIT.chevronSpacing + EPS) + 1;
      const first = (start + end) / 2 - ((n - 1) * KIT.chevronSpacing) / 2;
      for (let k = 0; k < n; k++) {
        const d = first + k * KIT.chevronSpacing;
        let centre = add(v(a.x, a.y, a.z), scale(dirFlat, d));
        let dir = dirFlat;
        if (ramp) {
          // On the slope: follow its surface and keep off the hazard bands at its foot and top.
          const fromLow = ramp.ramp.low === from;
          const fromFoot = fromLow ? d : ramp.flatLength - d;
          const clashes = (lo: number, hi: number): boolean => fromFoot + half > lo - 0.15 && fromFoot - half < hi + 0.15;
          if (clashes(0, band) || clashes(ramp.flatLength - 2 * band, ramp.flatLength - band)) continue;
          centre = rampPoint(ramp, fromFoot / ramp.flatLength, 0);
          const slope = normalize(sub(ramp.to, ramp.from));
          dir = fromLow ? slope : scale(slope, -1);
        }
        const across = normalize(cross(up, dir));
        const pos = add(centre, lift);
        emitDecal(b, pos, dir, across, half, KIT.chevronWidth / 2, DECAL_ATLAS.chevron, color);
        chevrons.push({ id: `chevron-${team}-${from}-${to}-${k}`, team, centre: pos, dir });
      }
    }
  }
  return chevrons;
}

/** First param where the ramp side leaves the ground slabs it started on (null if never). */
function firstExit(slabs: WorldSlab[], r: WorldRamp, lateral: number): number | null {
  const breaks = sideBreaks(slabs, r, lateral);
  if (sideState(slabs, rampPoint(r, 0, lateral)) !== "ground") return null;
  return breaks[0] ?? null;
}

/* ---------------------------------------------------------------- railings */

interface RailEdge {
  axis: "x" | "z";
  coord: number;
  sign: 1 | -1;
  top: number;
  from: number;
  to: number;
}

/**
 * Collinear, contiguous exposed edges merged into single runs (so the deck's back edge
 * and its landings become one railing), each end moved to the inset corner: pulled in at
 * a convex corner, pushed out where the walkable floor continues around a concave one.
 */
function mergedRailEdges(edges: ExposedEdge[], slabs: WorldSlab[]): RailEdge[] {
  const candidates = edges
    .filter((e) => !(e.slab.upper && e.gapFacing))
    .map((e) => ({ axis: e.axis, coord: e.coord, sign: e.sign, top: e.slab.top, from: e.from, to: e.to }))
    .sort((a, b) => a.axis.localeCompare(b.axis) || a.sign - b.sign || a.top - b.top || a.coord - b.coord || a.from - b.from);
  const merged: RailEdge[] = [];
  for (const e of candidates) {
    const last = merged[merged.length - 1];
    if (last && last.axis === e.axis && last.sign === e.sign && Math.abs(last.top - e.top) < EPS && Math.abs(last.coord - e.coord) < 1e-4 && e.from <= last.to + 1e-4) {
      last.to = Math.max(last.to, e.to);
    } else {
      merged.push({ ...e });
    }
  }
  return merged.map((e) => {
    // Just past each end, slightly outward: floor there means the corner is concave.
    const concave = (along: number): boolean => {
      const p = edgePoint(e, along, e.top, -0.3);
      return onLevel(slabs, e.top, p.x, p.z, 0);
    };
    const fromShift = concave(e.from - 0.3) ? -KIT.railInset : KIT.railInset;
    const toShift = concave(e.to + 0.3) ? KIT.railInset : -KIT.railInset;
    return { ...e, from: e.from + fromShift, to: e.to + toShift };
  });
}

/** Splits an inset edge line into the pieces that keep clear of every path. */
function clearPieces(e: RailEdge, paths: readonly WorldPath[]): { from: V3; to: V3 }[] {
  const pieces: { from: V3; to: V3 }[] = [];
  const len = e.to - e.from;
  if (len <= 0) return pieces;
  const steps = Math.max(1, Math.ceil(len / 0.05));
  let start: number | null = null;
  let last = e.from;
  const flush = (): void => {
    if (start !== null && last - start >= KIT.minRailRun) {
      pieces.push({ from: edgePoint(e, start, e.top, KIT.railInset), to: edgePoint(e, last, e.top, KIT.railInset) });
    }
    start = null;
  };
  for (let i = 0; i <= steps; i++) {
    const along = e.from + (len * i) / steps;
    const p = edgePoint(e, along, e.top, KIT.railInset);
    if (railMargin(paths, p.x, p.z) >= 0) {
      if (start === null) start = along;
      last = along;
    } else {
      flush();
    }
  }
  flush();
  return pieces;
}

function emitRailing(b: MeshBuffers, run: RailRun): void {
  const span = sub(run.to, run.from);
  const flat = normalize(v(span.x, 0, span.z));
  const posts = Math.max(1, Math.ceil(Math.hypot(span.x, span.z) / KIT.postSpacing));
  for (let i = 0; i <= posts; i++) {
    const base = lerp3(run.from, run.to, i / posts);
    emitBeam(b, base, add(base, v(0, KIT.railHeight + KIT.railSize / 2, 0)), KIT.postSize, KIT.postSize, PAINT.post, flat);
  }
  const rise = (h: number): V3 => v(0, h, 0);
  emitBeam(b, add(run.from, rise(KIT.railHeight)), add(run.to, rise(KIT.railHeight)), KIT.railSize, KIT.railSize, PAINT.rail);
  emitBeam(b, add(run.from, rise(KIT.railMidHeight)), add(run.to, rise(KIT.railMidHeight)), KIT.midRailSize, KIT.midRailSize, PAINT.railLow);
  const snow = rise(KIT.railHeight + (KIT.railSize + KIT.railSnow) / 2);
  emitBeam(b, add(run.from, snow), add(run.to, snow), KIT.railSize * 1.3, KIT.railSnow, PAINT.snow);
}

/** Icicles in a ragged row under every snow-capped edge: three-sided, clear at the root, blue at the tip. */
function emitIcicles(b: MeshBuffers, edges: readonly ExposedEdge[]): void {
  edges.forEach((e, i) => {
    const y = Math.max(e.slab.top - KIT.trimHeight, e.slab.hullBottom) + 0.05;
    const n = Math.floor((e.to - e.from) / KIT.icicleSpacing);
    for (let k = 0; k < n; k++) {
      const roll = hash(i, k, 3);
      if (roll < 0.22) continue;
      const along = e.from + (k + 0.2 + 0.6 * hash(i, k, 4)) * KIT.icicleSpacing;
      const long = KIT.icicleLength * (0.22 + 0.78 * roll * roll);
      const r = 0.05 + long * 0.075;
      const tip = edgePoint(e, along, y - long, -0.03);
      const [l, m, o] = [edgePoint(e, along - r, y, 0), edgePoint(e, along + r, y, 0), edgePoint(e, along, y, -r * 1.7)];
      const out = outwardOf(e);
      const side = e.axis === "x" ? v(0, 0, 1) : v(1, 0, 0);
      emitQuad(b, [l, o, tip, tip], NO_UV, sub(out, side), [PAINT.snow, PAINT.icicle, PAINT.icicleTip, PAINT.icicleTip]);
      emitQuad(b, [o, m, tip, tip], NO_UV, add(out, side), [PAINT.icicle, PAINT.icicle, PAINT.icicleTip, PAINT.icicleTip]);
    }
  });
}

/* ----------------------------------------------------------------- columns */

function columnSpecs(slabs: WorldSlab[], ramps: WorldRamp[]): ColumnSpec[] {
  const specs: ColumnSpec[] = [];
  for (const s of slabs) {
    if (s.kind === "deck") {
      const x = (s.minX + s.maxX) / 2;
      for (const f of [1 / 6, 1 / 2, 5 / 6]) {
        specs.push({ id: `${s.id}-${f.toFixed(2)}`, x, z: lerp(s.minZ, s.maxZ, f), size: KIT.deckColumnSize, top: s.hullBottom, bottom: KIT.columnBottom });
      }
    } else if (s.kind === "landing") {
      specs.push({ id: s.id, x: (s.minX + s.maxX) / 2, z: (s.minZ + s.maxZ) / 2, size: KIT.landingColumnSize, top: s.hullBottom, bottom: KIT.columnBottom });
    }
  }
  // One column under each ramp, at the middle of the open span.
  for (const r of ramps) {
    const breaks = sideBreaks(slabs, r, 0);
    let openFrom: number | null = null;
    let openTo: number | null = null;
    const cuts = [0, ...breaks, 1];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = cuts[i]!;
      const b = cuts[i + 1]!;
      const longest = openFrom === null || openTo === null || b - a > openTo - openFrom;
      if (longest && sideState(slabs, rampPoint(r, (a + b) / 2, 0)) === "void") {
        openFrom = a;
        openTo = b;
      }
    }
    if (openFrom === null || openTo === null) continue;
    const t = (openFrom + openTo) / 2;
    const c = rampPoint(r, t, 0);
    const half = KIT.rampColumnSize / 2;
    let top = Number.POSITIVE_INFINITY;
    for (const [dx, dz] of [
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half],
    ] as const) {
      const h = rampSurfaceAt(r, c.x + dx, c.z + dz);
      if (h !== null) top = Math.min(top, h - r.thickness);
    }
    if (Number.isFinite(top)) specs.push({ id: `${r.id}-column`, x: c.x, z: c.z, size: KIT.rampColumnSize, top, bottom: KIT.columnBottom });
  }
  return specs;
}

function emitColumn(buckets: Record<KitBucket, MeshBuffers>, c: ColumnSpec): void {
  const h = c.size / 2;
  const sides: { axis: "x" | "z"; sign: 1 | -1 }[] = [
    { axis: "x", sign: 1 },
    { axis: "x", sign: -1 },
    { axis: "z", sign: 1 },
    { axis: "z", sign: -1 },
  ];
  const vOf = (y: number): number => (y - c.bottom) / KIT.wallPeriod;
  // Two spans per side: plain below, darkening toward the slab it holds up (baked contact shade).
  const shadeFrom = Math.max(c.bottom, c.top - 0.28 - KIT.columnShadeLength);
  const spans: readonly (readonly [number, number, RGB])[] = [
    [c.bottom, shadeFrom, WHITE],
    [shadeFrom, c.top, shadeToward(KIT.columnShade)],
  ];
  for (const s of sides) {
    const e = { axis: s.axis, sign: s.sign, coord: s.axis === "x" ? c.x + s.sign * h : c.z + s.sign * h };
    const centreAlong = s.axis === "x" ? c.z : c.x;
    const a = centreAlong - h;
    const b = centreAlong + h;
    for (const [y0, y1, high] of spans) {
      if (y1 - y0 < 1e-3) continue;
      emitQuad(
        buckets.wall,
        [edgePoint(e, a, y0), edgePoint(e, b, y0), edgePoint(e, b, y1), edgePoint(e, a, y1)],
        [
          [a / KIT.wallPeriod, vOf(y0)],
          [b / KIT.wallPeriod, vOf(y0)],
          [b / KIT.wallPeriod, vOf(y1)],
          [a / KIT.wallPeriod, vOf(y1)],
        ],
        outwardOf(e),
        [WHITE, WHITE, high, high],
      );
    }
  }
  // Snow lodged under the slab, and a rough block of ice at the foot.
  const grow = 0.08;
  emitAxisBox(buckets.paint, v(c.x - h - grow, c.top - 0.2, c.z - h - grow), v(c.x + h + grow, c.top, c.z + h + grow), PAINT.collar);
  const lowY = Math.min(c.top - 1.2, -2.5);
  emitAxisBox(buckets.paint, v(c.x - h - grow * 2, lowY - 0.7, c.z - h - grow * 2), v(c.x + h + grow * 2, lowY, c.z + h + grow * 2), PAINT.collarDark);
}
