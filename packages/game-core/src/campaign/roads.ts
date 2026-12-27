/**
 * Campaign: roads. A road is a spline through authored control points (Catmull-Rom tangents
 * weighted by span length), sampled about every ROAD_SAMPLE_MILLI into a polyline. Its height profile follows the terrain under it
 * (smoothed), held over the water, pinned where it ends, where it crosses a pad and where it
 * runs over an earlier road, then limited to its grade: every step rises or falls at most
 * maxGradePermille of its length. The terrain is then flattened to the profile across
 * halfWidthMilli and blended back over shoulderMilli (a cutting through a hill, an embankment
 * over a dip). An earlier road's corridor is never flattened again: a side road meets it at its
 * surface, and a crossing road crosses it at its surface.
 *
 * All integer millimetres; the same bits on every engine.
 */
import type { Field } from "../open-world/field";
import { heightAt } from "../open-world/field";
import { floorDiv, lengthMilli, lerpPermille, smoothPermille } from "./imath";

/** A road's control data. */
export interface RoadSpec {
  id: string;
  name: string;
  /** Paved (asphalt) or a dirt road. */
  surface: "asphalt" | "dirt";
  /** The flattened corridor either side of the centreline (mm). */
  halfWidthMilli: number;
  /** The blend back to the terrain beyond the corridor (mm). */
  shoulderMilli: number;
  /** The steepest grade it may take (rise per run, permille: 120 is 12%). */
  maxGradePermille: number;
  /** Control points (mm): the spline passes through each. */
  points: readonly { x: number; z: number }[];
}

/** A built road: its samples along the centreline (x, z, height, distance along), mm. */
export interface Road {
  id: string;
  name: string;
  surface: "asphalt" | "dirt";
  halfWidthMilli: number;
  shoulderMilli: number;
  maxGradePermille: number;
  xs: Int32Array;
  zs: Int32Array;
  ys: Int32Array;
  /** Distance along the road at each sample (mm); the last is its length. */
  ss: Int32Array;
  lengthMilli: number;
}

/** About how far apart a road's samples are (mm). */
export const ROAD_SAMPLE_MILLI = 4000;
/** A road keeps at least this far over the water (mm). */
export const ROAD_OVER_WATER_MILLI = 900;
/** How many samples each side the terrain under a road is averaged over. */
const SMOOTH_SAMPLES = 2;

/**
 * The spline through the control points, sampled about every ROAD_SAMPLE_MILLI: a cubic Hermite
 * curve per span whose tangents are Catmull-Rom's, weighted by the spans' lengths (the tangent
 * at p1 for span p1 -> p2 is (p2 - p0) × |p1p2| / (|p0p1| + |p1p2|)), so a long leg running into
 * a tight hairpin doesn't overshoot it. Integer maths; the ends use themselves as neighbours.
 */
export function sampleSpline(points: readonly { x: number; z: number }[]): { xs: number[]; zs: number[] } {
  if (points.length < 2) throw new Error("campaign road: a road needs two points or more");
  const xs: number[] = [points[0]!.x];
  const zs: number[] = [points[0]!.z];
  const n = points.length;
  const len = (a: { x: number; z: number }, b: { x: number; z: number }): number => lengthMilli(b.x - a.x, b.z - a.z);
  for (let i = 0; i + 1 < n; i += 1) {
    const p0 = points[Math.max(0, i - 1)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(n - 1, i + 2)]!;
    const span = len(p1, p2);
    if (span === 0) throw new Error("campaign road: two control points in the same place");
    const before = len(p0, p1);
    const after = len(p2, p3);
    // Tangents (mm over the span), each the neighbours' chord scaled to this span's share.
    const m1x = floorDiv((p2.x - p0.x) * span, before + span);
    const m1z = floorDiv((p2.z - p0.z) * span, before + span);
    const m2x = floorDiv((p3.x - p1.x) * span, span + after);
    const m2z = floorDiv((p3.z - p1.z) * span, span + after);
    const steps = Math.max(1, Math.ceil(span / ROAD_SAMPLE_MILLI));
    const s = steps;
    const s3 = s * s * s;
    for (let k = 1; k < steps; k += 1) {
      // Hermite basis times S³ at u = k / S.
      const h00 = 2 * k * k * k - 3 * k * k * s + s3;
      const h10 = k * k * k - 2 * k * k * s + k * s * s;
      const h01 = -2 * k * k * k + 3 * k * k * s;
      const h11 = k * k * k - k * k * s;
      xs.push(floorDiv(h00 * p1.x + h10 * m1x + h01 * p2.x + h11 * m2x, s3));
      zs.push(floorDiv(h00 * p1.z + h10 * m1z + h01 * p2.z + h11 * m2z, s3));
    }
    xs.push(p2.x);
    zs.push(p2.z);
  }
  return { xs, zs };
}

/**
 * The grade-limited profile: `want` clamped into the band every pinned height allows (pinned
 * samples keep their height), then made `grade`-Lipschitz by a forward and a backward pass (a
 * value inside the band stays inside it, so the pins hold). Throws when two pins are further
 * apart in height than the grade allows between them.
 */
export function limitGrade(id: string, ss: Int32Array, want: Int32Array, pinned: Int32Array | null, grade: number): Int32Array {
  const n = ss.length;
  const allow = new Int32Array(n);
  for (let i = 1; i < n; i += 1) allow[i] = floorDiv((ss[i]! - ss[i - 1]!) * grade, 1000);
  const NONE = -2147483648;
  const hi = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
  const lo = new Float64Array(n).fill(Number.NEGATIVE_INFINITY);
  if (pinned) {
    for (let i = 0; i < n; i += 1) {
      if (pinned[i] !== NONE) {
        hi[i] = pinned[i]!;
        lo[i] = pinned[i]!;
      }
    }
  }
  for (let i = 1; i < n; i += 1) {
    hi[i] = Math.min(hi[i]!, hi[i - 1]! + allow[i]!);
    lo[i] = Math.max(lo[i]!, lo[i - 1]! - allow[i]!);
  }
  for (let i = n - 2; i >= 0; i -= 1) {
    hi[i] = Math.min(hi[i]!, hi[i + 1]! + allow[i + 1]!);
    lo[i] = Math.max(lo[i]!, lo[i + 1]! - allow[i + 1]!);
  }
  const out = new Int32Array(n);
  for (let i = 0; i < n; i += 1) {
    if (lo[i]! > hi[i]!) throw new Error(`campaign road ${id}: its pinned heights are too steep for ${grade} permille near sample ${i}`);
    out[i] = Math.min(hi[i]!, Math.max(lo[i]!, want[i]!));
  }
  for (let i = 1; i < n; i += 1) out[i] = Math.min(out[i - 1]! + allow[i]!, Math.max(out[i - 1]! - allow[i]!, out[i]!));
  for (let i = n - 2; i >= 0; i -= 1) out[i] = Math.min(out[i + 1]! + allow[i + 1]!, Math.max(out[i + 1]! - allow[i + 1]!, out[i]!));
  return out;
}

/** The value limitGrade reads as "not pinned". */
export const UNPINNED = -2147483648;

/**
 * Lays a road on the field: samples it, works out its profile from the heights as they are now
 * (`pinAt` gives a sample's pinned height, or UNPINNED; a sample on an earlier road's corridor is
 * pinned to its surface; the ends are always pinned to the ground there), and flattens its
 * corridor into the field's heights, leaving earlier roads' corridors as they are. Each vertex
 * takes the height of the road's nearest sample segment. `surface` gets the road's code (1
 * asphalt, 2 dirt) where a vertex is on the road; asphalt wins over dirt where two roads meet.
 */
export function layRoad(
  field: Field,
  spec: RoadSpec,
  waterMilli: number,
  pinAt: (x: number, z: number) => number,
  scratch: RoadScratch,
  surface: Uint8Array,
): Road {
  const { xs: px, zs: pz } = sampleSpline(spec.points);
  const n = px.length;
  const xs = Int32Array.from(px);
  const zs = Int32Array.from(pz);
  const ss = new Int32Array(n);
  for (let i = 1; i < n; i += 1) ss[i] = ss[i - 1]! + lengthMilli(xs[i]! - xs[i - 1]!, zs[i]! - zs[i - 1]!);
  const ground = new Int32Array(n);
  for (let i = 0; i < n; i += 1) ground[i] = heightAt(field, xs[i]!, zs[i]!);
  const want = new Int32Array(n);
  for (let i = 0; i < n; i += 1) {
    let sum = 0;
    let count = 0;
    for (let k = Math.max(0, i - SMOOTH_SAMPLES); k <= Math.min(n - 1, i + SMOOTH_SAMPLES); k += 1) {
      sum += ground[k]!;
      count += 1;
    }
    want[i] = Math.max(floorDiv(sum, count), waterMilli + ROAD_OVER_WATER_MILLI);
  }
  const pinned = new Int32Array(n).fill(UNPINNED);
  for (let i = 0; i < n; i += 1) {
    pinned[i] = pinAt(xs[i]!, zs[i]!);
    if (pinned[i] === UNPINNED && onCore(field, scratch.core, xs[i]!, zs[i]!)) pinned[i] = ground[i]!;
  }
  if (pinned[0] === UNPINNED) pinned[0] = Math.max(ground[0]!, waterMilli + ROAD_OVER_WATER_MILLI);
  if (pinned[n - 1] === UNPINNED) pinned[n - 1] = Math.max(ground[n - 1]!, waterMilli + ROAD_OVER_WATER_MILLI);
  const ys = limitGrade(spec.id, ss, want, pinned, spec.maxGradePermille);
  const road: Road = {
    id: spec.id,
    name: spec.name,
    surface: spec.surface,
    halfWidthMilli: spec.halfWidthMilli,
    shoulderMilli: spec.shoulderMilli,
    maxGradePermille: spec.maxGradePermille,
    xs,
    zs,
    ys,
    ss,
    lengthMilli: ss[n - 1]!,
  };
  stampRoad(field, road, scratch, surface);
  return road;
}

/** Scratch buffers for stamping (one per field, shared by every road), and the roads' corridors so far. */
export interface RoadScratch {
  dist: Int32Array;
  height: Int32Array;
  touched: Int32Array;
  /** 1 where a vertex is on a road's corridor (within its half width): later roads leave it be. */
  core: Uint8Array;
}

export function roadScratch(field: Field): RoadScratch {
  const vertices = (field.cellsX + 1) * (field.cellsZ + 1);
  return { dist: new Int32Array(vertices).fill(2147483647), height: new Int32Array(vertices), touched: new Int32Array(vertices), core: new Uint8Array(vertices) };
}

/** Whether all four corners of the cell under (x, z) are on an earlier road's corridor. */
function onCore(field: Field, core: Uint8Array, x: number, z: number): boolean {
  const ix = Math.floor((x - field.originXMilli) / field.cellMilli);
  const iz = Math.floor((z - field.originZMilli) / field.cellMilli);
  if (ix < 0 || iz < 0 || ix >= field.cellsX || iz >= field.cellsZ) return false;
  const row = field.cellsX + 1;
  const v = iz * row + ix;
  return core[v] === 1 && core[v + 1] === 1 && core[v + row] === 1 && core[v + row + 1] === 1;
}

function stampRoad(field: Field, road: Road, scratch: RoadScratch, surface: Uint8Array): void {
  const { dist, height, touched, core } = scratch;
  const cell = field.cellMilli;
  const row = field.cellsX + 1;
  const reach = road.halfWidthMilli + road.shoulderMilli;
  let count = 0;
  const n = road.xs.length;
  for (let i = 0; i + 1 < n; i += 1) {
    const ax = road.xs[i]!;
    const az = road.zs[i]!;
    const bx = road.xs[i + 1]!;
    const bz = road.zs[i + 1]!;
    const ay = road.ys[i]!;
    const by = road.ys[i + 1]!;
    const ix0 = Math.max(0, Math.ceil((Math.min(ax, bx) - reach - field.originXMilli) / cell));
    const ix1 = Math.min(field.cellsX, Math.floor((Math.max(ax, bx) + reach - field.originXMilli) / cell));
    const iz0 = Math.max(0, Math.ceil((Math.min(az, bz) - reach - field.originZMilli) / cell));
    const iz1 = Math.min(field.cellsZ, Math.floor((Math.max(az, bz) + reach - field.originZMilli) / cell));
    const abx = bx - ax;
    const abz = bz - az;
    const den = abx * abx + abz * abz;
    for (let iz = iz0; iz <= iz1; iz += 1) {
      const z = field.originZMilli + iz * cell;
      for (let ix = ix0; ix <= ix1; ix += 1) {
        const x = field.originXMilli + ix * cell;
        const apx = x - ax;
        const apz = z - az;
        const num = apx * abx + apz * abz;
        let d: number;
        let y: number;
        if (den === 0 || num <= 0) {
          d = Math.floor(Math.sqrt(apx * apx + apz * apz));
          y = ay;
        } else if (num >= den) {
          const qx = x - bx;
          const qz = z - bz;
          d = Math.floor(Math.sqrt(qx * qx + qz * qz));
          y = by;
        } else {
          const t = Math.floor((num * 4096) / den);
          const cx = x - (ax + Math.floor((abx * t) / 4096));
          const cz = z - (az + Math.floor((abz * t) / 4096));
          d = Math.floor(Math.sqrt(cx * cx + cz * cz));
          y = ay + Math.floor(((by - ay) * t) / 4096);
        }
        if (d >= reach) continue;
        const v = iz * row + ix;
        if (dist[v] === 2147483647) touched[count++] = v;
        if (d < dist[v]!) {
          dist[v] = d;
          height[v] = y;
        }
      }
    }
  }
  const code = road.surface === "asphalt" ? 1 : 2;
  const hw = road.halfWidthMilli;
  for (let k = 0; k < count; k += 1) {
    const v = touched[k]!;
    const d = dist[v]!;
    const y = height[v]!;
    if (core[v] === 0) {
      if (d <= hw) field.heights[v] = y;
      else field.heights[v] = lerpPermille(field.heights[v]!, y, smoothPermille(1000 - floorDiv((d - hw) * 1000, road.shoulderMilli)));
    }
    if (d <= hw + 300 && (surface[v] === 0 || code === 1)) surface[v] = code;
    // Each vertex is touched once per road, so marking it now can't shield it from this road.
    if (d <= hw) core[v] = 1;
    dist[v] = 2147483647;
  }
}

/** Where along a road (mm from its start) is nearest (x, z), and how far off it is. */
export function nearestOnRoad(road: Road, x: number, z: number): { along: number; distance: number; y: number } {
  let best = { along: 0, distance: Number.POSITIVE_INFINITY, y: road.ys[0]! };
  for (let i = 0; i + 1 < road.xs.length; i += 1) {
    const ax = road.xs[i]!;
    const az = road.zs[i]!;
    const abx = road.xs[i + 1]! - ax;
    const abz = road.zs[i + 1]! - az;
    const den = abx * abx + abz * abz;
    const num = (x - ax) * abx + (z - az) * abz;
    const t = den === 0 || num <= 0 ? 0 : num >= den ? 4096 : floorDiv(num * 4096, den);
    const cx = ax + floorDiv(abx * t, 4096);
    const cz = az + floorDiv(abz * t, 4096);
    const d = lengthMilli(x - cx, z - cz);
    if (d < best.distance) {
      const seg = road.ss[i + 1]! - road.ss[i]!;
      best = { along: road.ss[i]! + floorDiv(seg * t, 4096), distance: d, y: road.ys[i]! + floorDiv((road.ys[i + 1]! - road.ys[i]!) * t, 4096) };
    }
  }
  return best;
}
