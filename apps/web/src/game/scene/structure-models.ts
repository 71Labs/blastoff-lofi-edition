/**
 * The realistic building and prop models (generated GLBs listed in world-models.json) fitted to
 * game-core's structures: which kinds draw with which model, how each model's geometry is
 * prepared once so it matches the sim, and where each instance stands.
 *
 * Every model stands on y = 0, centred at its base, front at +z. Preparing one:
 *
 *   walls     buildings' walls (not their eaves) meet the footprint's edges, so walking into
 *             a house stops you at its wall, a few cm short (houses, the shed, the tank)
 *   decks     a climbable's deck, porch or roof lands exactly on the sim's top: the hut's porch
 *             is stretched over the sim's porch, the lookout's platform widened to its top and
 *             its roof lifted to head height, the tank's cone roof flattened to stand on
 *   gaps      the railing is cut where the ladder comes up (lookout, lifeguard, gantry, tank)
 *
 * Placing one: a turn by the structure's facing (local +z is its front), with w and d swapped on odd facings, then a scale by the kind's
 * fit: "box" to the footprint and height, "height" or "footprint" uniformly (props aren't
 * squashed), "deck" to the footprint with the deck on the sim's top. Square or round climbables
 * turn to bring their railing gap to the ladder; the hangar turns a quarter so its long axis
 * lies along its footprint's long side (its door then opens down the apron).
 *
 * Pure: three's math only (no loading, no React). open-world/OpenStructures.tsx draws them.
 */
import type { campaign } from "@lofi/game-core";
import { Matrix4, Quaternion, Uint32BufferAttribute, Vector3, type BufferGeometry } from "three";
import { asset } from "../asset";
import manifest from "./world-models.json";

const MM = 0.001;

export interface WorldModel {
  id: string;
  url: string;
  farUrl: string;
  size: { w: number; h: number; d: number };
  triangles: number;
  /** The full model's vertices: the island keeps room for it before it's here. */
  vertices: number;
  texture: number;
}

const WORLD_MODELS: readonly WorldModel[] = (manifest as WorldModel[]).map((model) => ({ ...model, url: asset(model.url), farUrl: asset(model.farUrl) }));

export type StructureModelId =
  | "house-a"
  | "house-b"
  | "house-c"
  | "house-d"
  | "stall-fruit"
  | "stall-cloth"
  | "fountain"
  | "lamp"
  | "rocket"
  | "gantry"
  | "hut"
  | "lookout"
  | "lifeguard"
  | "boat"
  | "hangar"
  | "tower"
  | "windsock"
  | "tank"
  | "stack"
  | "shed"
  | "barrels";

const HOUSES: readonly StructureModelId[] = ["house-a", "house-b", "house-c", "house-d"];
const STALLS: readonly StructureModelId[] = ["stall-fruit", "stall-cloth"];

/** The kinds drawn with a model (the rest stay procedural: surfaces, decks, pipes, flags, crates). */
export const MODEL_KINDS: ReadonlySet<campaign.StructureKind> = new Set<campaign.StructureKind>([
  "house",
  "stall",
  "fountain",
  "lamp",
  "rocket",
  "gantry",
  "hut",
  "lookout",
  "lifeguard",
  "boat",
  "hangar",
  "tower",
  "windsock",
  "tank",
  "stack",
  "shed",
  "barrels",
]);

/** The model a structure draws with, or null for a procedural kind. */
export function modelIdFor(s: Pick<campaign.Structure, "kind" | "variant">): StructureModelId | null {
  if (s.kind === "house") return HOUSES[s.variant % HOUSES.length]!;
  if (s.kind === "stall") return STALLS[s.variant % STALLS.length]!;
  return MODEL_KINDS.has(s.kind) ? (s.kind as StructureModelId) : null;
}

export function worldModel(id: StructureModelId): WorldModel {
  const model = WORLD_MODELS.find((m) => m.id === id);
  if (!model) throw new Error(`world-models.json has no ${id}`);
  return model;
}

/* ------------------------------------------------------------------ prepare */

type Side = 0 | 1 | 2 | 3;
type Knots = readonly (readonly [number, number])[];

/** Moves a model-space point in place and scales `s` by the local stretch per axis (for its normal). */
type Warp = (p: Vector3, s: Vector3) => void;

/** A piecewise-linear map through (from, to) knots, carried on past the ends along the end segments. */
export function mapKnots(knots: Knots, v: number): { value: number; slope: number } {
  let i = 0;
  while (i < knots.length - 2 && v > knots[i + 1]![0]) i += 1;
  const [a0, b0] = knots[i]!;
  const [a1, b1] = knots[i + 1]!;
  const slope = (b1 - b0) / (a1 - a0);
  return { value: b0 + (v - a0) * slope, slope };
}

const axis = (key: "x" | "y" | "z", knots: Knots): Warp => (p, s) => {
  const r = mapKnots(knots, p[key]);
  p[key] = r.value;
  s[key] *= r.slope;
};

const scaleY = (k: number): Warp => axis("y", [[0, 0], [1, k]]);

const shift = (x: number, z: number): Warp => (p) => {
  p.x -= x;
  p.z -= z;
};

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/** A horizontal scale about the axis that eases in between heights y0 and y1 (1 below, k above). */
const spread = (y0: number, y1: number, k: number): Warp => (p, s) => {
  const f = 1 + (k - 1) * smooth((p.y - y0) / (y1 - y0));
  p.x *= f;
  p.z *= f;
  s.x *= f;
  s.z *= f;
};

/** Walls (model extents x0..x1, z0..z1) onto a w x d footprint, `inset` inside its edges. */
const walls = (x: readonly [number, number], z: readonly [number, number], w: number, d: number, inset = 0.03): Warp[] => [
  axis("x", [[x[0], -w / 2 + inset], [x[1], w / 2 - inset]]),
  axis("z", [[z[0], -d / 2 + inset], [z[1], d / 2 - inset]]),
];

/**
 * A cone roof above `rim` pressed nearly flat inside radius `inner` (to `keep` of its rise), easing
 * back to its full shape by `outer` (the railing round the rim keeps its height).
 */
const flattenRoof = (rim: number, inner: number, outer: number, keep: number): Warp => (p, s) => {
  if (p.y <= rim) return;
  const k = keep + (1 - keep) * smooth((Math.hypot(p.x, p.z) - inner) / (outer - inner));
  p.y = rim + (p.y - rim) * k;
  s.y *= k;
};

/** A cut in a railing: triangles centred within `half` of the side's middle, at least `from` out, between heights y. */
interface Gap {
  side: Side;
  half: number;
  from: number;
  y: readonly [number, number];
}

/** How an instance scales to its structure (see the header). */
type Fit = "box" | "height" | "footprint" | "deck" | "length";

interface ModelSpec {
  fit: Fit;
  /** The prepared model's size: footprint (w along x, d along z) and height, m. */
  w: number;
  d: number;
  h: number;
  /** The prepared deck, porch or roof height (deck fits), m. */
  deck?: number;
  /** Prepare steps, in order, in model metres. */
  warps?: readonly Warp[];
  gap?: Gap;
  /** The side of the prepared model its ladder belongs on (0 front +z, 1 +x, 2 back, 3 -x). */
  ladderSide?: Side;
  /** Square or round: free to turn so its ladder side meets the ladder. */
  turnsToLadder?: boolean;
  /** Turns a quarter when its footprint's long side runs the other way (the hangar). */
  turnsToFit?: boolean;
  /** Sits this far down (m at scale 1): the boat's waterline. */
  sink?: number;
}

/*
 * Measured from the models (deck heights from their largest up-facing areas, walls from their
 * extents between 1 and 3 m up). If a model is regenerated these change with it.
 */
const SPECS: Record<StructureModelId, ModelSpec> = {
  "house-a": { fit: "box", w: 7, d: 6, h: 6.5, warps: walls([-3.17, 3.16], [-2.67, 2.48], 7, 6) },
  "house-b": { fit: "box", w: 7, d: 6, h: 6.5, warps: walls([-3.34, 3.34], [-2.5, 2.3], 7, 6) },
  "house-c": { fit: "box", w: 7, d: 6, h: 7, warps: walls([-3.4, 3.42], [-2.72, 2.56], 7, 6) },
  "house-d": { fit: "box", w: 7, d: 6, h: 6, warps: walls([-3.04, 3.05], [-2.6, 2.48], 7, 6) },
  "stall-fruit": { fit: "box", w: 3.2, d: 2.4, h: 3.2 },
  "stall-cloth": { fit: "box", w: 3.2, d: 2.4, h: 3.2 },
  fountain: { fit: "footprint", w: 4, d: 3.99, h: 1.882 },
  lamp: { fit: "height", w: 0.681, d: 0.839, h: 4.8 },
  rocket: { fit: "height", w: 7.107, d: 7.13, h: 24 },
  // The top platform (19.88 m) on the sim's 20 m top, widened a little to the top's rim.
  gantry: { fit: "deck", w: 2.4, d: 2.4, h: 20.9, deck: 20, warps: [spread(19.3, 19.6, 1.1), scaleY(20 / 19.884)], gap: { side: 2, half: 0.5, from: 1, y: [20.03, 21.2] }, ladderSide: 2, turnsToLadder: true },
  // The porch (5 m wide, 1.9 m deep in the sim) under the model's 3.6 x 1.3 m one, walls behind it.
  hut: {
    fit: "deck",
    w: 5,
    d: 5,
    h: 5.4,
    deck: 1.5,
    warps: [axis("x", [[-1.79, -2.4], [1.79, 2.4]]), axis("z", [[-1.98, -2.4], [0.84, 0.6], [2.13, 2.45]]), scaleY(1.5 / 1.489)],
    ladderSide: 0,
  },
  // The platform (3.44 m) to 3.4 m and out to the sim's top; the roof up from 1.2 m to 2.6 m over it.
  lookout: {
    fit: "deck",
    w: 3,
    d: 3,
    h: 6.8,
    deck: 3.4,
    warps: [spread(2.6, 3.2, 1.22), axis("y", [[0, 0], [3.44, 3.4], [4.05, 4.01], [4.55, 5.95], [5.4, 6.8]])],
    gap: { side: 0, half: 0.62, from: 1.15, y: [3.43, 4.2] },
    ladderSide: 0,
    turnsToLadder: true,
  },
  lifeguard: { fit: "deck", w: 2.4, d: 2.4, h: 4.6, deck: 2.5, warps: [scaleY(2.5 / 2.538)], gap: { side: 0, half: 0.45, from: 0.95, y: [2.53, 3.4] }, ladderSide: 0 },
  boat: { fit: "length", w: 2.13, d: 5.5, h: 1.596, sink: 0.35 },
  hangar: { fit: "box", w: 14, d: 20, h: 9, turnsToFit: true },
  tower: { fit: "deck", w: 5, d: 5, h: 20.1, deck: 16, warps: [scaleY(16 / 15.885)], ladderSide: 2, turnsToLadder: true },
  windsock: { fit: "height", w: 0.4, d: 0.4, h: 6, warps: [shift(-1.01, 0.01)] },
  // The shell (r 3.83 m about (0.33, -0.30)) onto the 9 m footprint; the cone roof pressed flat.
  tank: {
    fit: "deck",
    w: 9,
    d: 9,
    h: 9.4,
    deck: 9,
    warps: [shift(0.33, -0.3), flattenRoof(8.98, 3.35, 3.7, 0.04), (p, s) => {
      const k = 4.47 / 3.83;
      p.x *= k;
      p.z *= k;
      s.x *= k;
      s.z *= k;
    }],
    gap: { side: 2, half: 0.6, from: 4, y: [9.2, 10.4] },
    ladderSide: 2,
    turnsToLadder: true,
  },
  stack: { fit: "height", w: 2.4, d: 2.4, h: 14, warps: [shift(-0.05, 0.47)] },
  shed: { fit: "box", w: 8, d: 6, h: 5, warps: walls([-3.86, 3.86], [-2.9, 2.79], 8, 6) },
  barrels: { fit: "height", w: 2.4, d: 1.681, h: 1.524 },
};

/** Every structure model, in a fixed order. */
export const STRUCTURE_MODEL_IDS = Object.keys(SPECS) as StructureModelId[];

export function modelSpec(id: StructureModelId): Readonly<ModelSpec> {
  return SPECS[id];
}

/**
 * A model's baked geometry (model metres, float attributes) prepared for the sim: warped, its
 * railing gap cut, bounds recomputed. Returns a new geometry; the input is left as it was.
 */
export function prepareModelGeometry(id: StructureModelId, source: BufferGeometry): BufferGeometry {
  const spec = SPECS[id];
  const geometry = source.clone();
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const p = new Vector3();
  const s = new Vector3();
  const n = new Vector3();
  if (spec.warps?.length) {
    for (let i = 0; i < position.count; i += 1) {
      p.fromBufferAttribute(position, i);
      s.set(1, 1, 1);
      for (const warp of spec.warps) warp(p, s);
      position.setXYZ(i, p.x, p.y, p.z);
      if (normal) {
        // A stretch's normals turn by its inverse (the diagonal of its Jacobian).
        n.fromBufferAttribute(normal, i);
        n.set(n.x / s.x, n.y / s.y, n.z / s.z).normalize();
        normal.setXYZ(i, n.x, n.y, n.z);
      }
    }
    position.needsUpdate = true;
    if (normal) normal.needsUpdate = true;
  }
  if (spec.gap) cutGap(geometry, spec.gap);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function cutGap(geometry: BufferGeometry, gap: Gap): void {
  const position = geometry.getAttribute("position");
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const at = (k: number) => (index ? index.getX(k) : k);
  const kept: number[] = [];
  for (let t = 0; t < count; t += 3) {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let k = 0; k < 3; k += 1) {
      const v = at(t + k);
      cx += position.getX(v) / 3;
      cy += position.getY(v) / 3;
      cz += position.getZ(v) / 3;
    }
    const out = gap.side === 0 ? cz : gap.side === 1 ? cx : gap.side === 2 ? -cz : -cx;
    const across = gap.side % 2 === 0 ? cx : cz;
    const inside = out >= gap.from && Math.abs(across) <= gap.half && cy >= gap.y[0] && cy <= gap.y[1];
    if (!inside) kept.push(at(t), at(t + 1), at(t + 2));
  }
  geometry.setIndex(new Uint32BufferAttribute(kept, 1));
}

/* -------------------------------------------------------------------- place */

export interface ModelPlacement {
  id: StructureModelId;
  /** Quarter turns the model is turned by (0 its front to +z). */
  turn: Side;
  matrix: Matrix4;
}

const up = new Vector3(0, 1, 0);

/**
 * Where a structure's model goes: base centre, turn and scale. `climb` is the structure's climb
 * (its top and ladder), if it has one. Null for a procedural kind.
 */
export function placeStructureModel(s: campaign.Structure, climb?: campaign.Climb): ModelPlacement | null {
  const id = modelIdFor(s);
  if (!id) return null;
  const spec = SPECS[id];
  let turn = s.facing as Side;
  if (spec.turnsToFit) {
    const local = turn % 2 === 1 ? [s.d, s.w] : [s.w, s.d];
    if ((local[0]! >= local[1]!) !== (spec.w >= spec.d)) turn = ((turn + 3) % 4) as Side;
  }
  if (climb && spec.ladderSide !== undefined && spec.turnsToLadder) turn = ((climb.ladder.facing - spec.ladderSide + 4) % 4) as Side;
  const odd = turn % 2 === 1;
  const lw = (odd ? s.d : s.w) * MM;
  const ld = (odd ? s.w : s.d) * MM;
  const h = s.h * MM;
  const top = climb ? (climb.top.y - s.y) * MM : null;
  let sx: number;
  let sy: number;
  let sz: number;
  switch (spec.fit) {
    case "box":
      sx = lw / spec.w;
      sy = h / spec.h;
      sz = ld / spec.d;
      break;
    case "height":
      sx = sy = sz = h / spec.h;
      break;
    case "footprint":
      sx = sy = sz = Math.min(lw / spec.w, ld / spec.d);
      break;
    case "length":
      sx = sy = sz = ld / spec.d;
      break;
    case "deck":
      sx = lw / spec.w;
      sz = ld / spec.d;
      sy = (top ?? spec.deck!) / spec.deck!;
      break;
  }
  const matrix = new Matrix4().compose(
    new Vector3(s.x * MM, s.y * MM - (spec.sink ?? 0) * sy, s.z * MM),
    new Quaternion().setFromAxisAngle(up, (turn * Math.PI) / 2),
    new Vector3(sx, sy, sz),
  );
  return { id, turn, matrix };
}

/**
 * Whether a placed climbable's ladder lands on its model's ladder side (where its railing gap is
 * cut). False means the gap and ladder are on different sides.
 */
export function ladderMeetsGap(id: StructureModelId, turn: Side, climb: campaign.Climb): boolean {
  const side = SPECS[id].ladderSide;
  return side === undefined || (climb.ladder.facing - turn + 4) % 4 === side;
}

/**
 * How far a kind's wall stands in from its footprint's edge on the ladder's face (m), so the
 * ladder's brackets reach it: the control tower's shaft is narrower than its cab and roof.
 */
export function ladderWallInset(kind: campaign.StructureKind): number {
  return kind === "tower" ? 0.46 : 0;
}
