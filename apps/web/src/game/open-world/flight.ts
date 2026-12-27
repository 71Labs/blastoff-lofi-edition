/**
 * The open world viewer's camera maths (no React, no three): the `?at=` teleport, the free-fly
 * view direction, the scripted flythrough the benchmark rides (?bench=flythrough) and the
 * benchmark's frame statistics.
 *
 * Flythrough: from a high overview south of the island, down through all eight districts at
 * about 36 m/s, 20-30 m over their ground (never under 12 m over the terrain on the way), looking
 * ahead along the path. About a minute.
 */
import { openWorld, type campaign } from "@lofi/game-core";

export interface View {
  x: number;
  y: number;
  z: number;
  /** Degrees: 0 looks north (-z), 90 east (+x). */
  yaw: number;
  /** Degrees: positive looks up. */
  pitch: number;
}

/** `?at=x,y,z,yaw[,pitch]` (metres and degrees), or null when it isn't one. */
export function parseAt(value: string | null): View | null {
  if (!value) return null;
  const parts = value.split(",").map((p) => Number(p.trim()));
  if (parts.length < 4 || parts.length > 5 || parts.some((p) => !Number.isFinite(p))) return null;
  return { x: parts[0]!, y: parts[1]!, z: parts[2]!, yaw: parts[3]!, pitch: parts[4] ?? -12 };
}

/** The unit view direction for a yaw and pitch (degrees). */
export function viewDirection(yaw: number, pitch: number): [number, number, number] {
  const y = (yaw * Math.PI) / 180;
  const p = (pitch * Math.PI) / 180;
  return [Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)];
}

/** The yaw and pitch (degrees) looking from one point toward another. */
export function lookToward(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }): { yaw: number; pitch: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  return { yaw: (Math.atan2(dx, -dz) * 180) / Math.PI, pitch: (Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI };
}

/** Ground height (m) at (x, z) metres. */
export function groundAt(field: campaign.ChapterWorld["world"]["field"], x: number, z: number): number {
  return openWorld.heightAt(field, Math.round(x * 1000), Math.round(z * 1000)) / 1000;
}

/* ------------------------------------------------------------------ flythrough */

export interface FlightSample {
  x: number;
  y: number;
  z: number;
  /** Where it looks. */
  lx: number;
  ly: number;
  lz: number;
}

export interface Flight {
  /** Seconds, the opening hold included. */
  duration: number;
  /** Metres along the path. */
  length: number;
  /** The district ids in the order it passes them. */
  districts: string[];
  sample(t: number): FlightSample;
}

/** Seconds the flight holds on the opening overview. */
const OVERVIEW_HOLD = 2.5;
/** Metres per second through the districts, and on the long drop from the overview. */
const FLIGHT_SPEED = 36;
const DROP_SPEED = 70;
/** It never flies lower than this over the terrain (m), and looks this far ahead (m). */
const CLEARANCE = 12;
const LOOK_AHEAD = 70;

const ROUTE: readonly { district: campaign.Ch1DistrictId; over: number; dx?: number; dz?: number }[] = [
  { district: "container-yard", over: 24 },
  { district: "crash-beach", over: 20 },
  { district: "motor-pool", over: 22 },
  { district: "lighthouse", over: 32, dx: -12, dz: 12 },
  { district: "launch-plaza", over: 30 },
  { district: "pump-station", over: 22 },
  { district: "signal-hill", over: 30, dx: 14, dz: -14 },
  { district: "crew-quarters", over: 22 },
];

/** The overview the flight opens on: high over the sea south of the island, looking north at it. */
const OVERVIEW = { x: -40, y: 300, z: 600, look: { x: 0, y: 10, z: -90 } } as const;

/** Catmull-Rom through p0..p3 at t (0..1, between p1 and p2). */
function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

export function buildFlythrough(ch: Pick<campaign.ChapterWorld, "world" | "districts">): Flight {
  const field = ch.world.field;
  const points: { x: number; y: number; z: number }[] = [{ x: OVERVIEW.x, y: OVERVIEW.y, z: OVERVIEW.z }];
  for (const leg of ROUTE) {
    const d = ch.districts.find((x) => x.id === leg.district)!;
    const x = d.centre.x / 1000 + (leg.dx ?? 0);
    const z = d.centre.z / 1000 + (leg.dz ?? 0);
    points.push({ x, y: groundAt(field, x, z) + leg.over, z });
  }
  // Dense samples along the spline, then lifted clear of the ground (smoothed, so it climbs early).
  const STEPS = 48;
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const speeds: number[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(points.length - 1, i + 2)]!;
    for (let k = 0; k < STEPS; k += 1) {
      const t = k / STEPS;
      xs.push(catmull(p0.x, p1.x, p2.x, p3.x, t));
      ys.push(catmull(p0.y, p1.y, p2.y, p3.y, t));
      zs.push(catmull(p0.z, p1.z, p2.z, p3.z, t));
      speeds.push(i === 0 ? DROP_SPEED + (FLIGHT_SPEED - DROP_SPEED) * t : FLIGHT_SPEED);
    }
  }
  const last = points[points.length - 1]!;
  xs.push(last.x);
  ys.push(last.y);
  zs.push(last.z);
  speeds.push(FLIGHT_SPEED);
  const n = xs.length;
  const floor = xs.map((x, i) => groundAt(field, x, zs[i]!) + CLEARANCE);
  const SPAN = 10;
  for (let i = 0; i < n; i += 1) {
    let need = Number.NEGATIVE_INFINITY;
    for (let j = Math.max(0, i - SPAN); j <= Math.min(n - 1, i + SPAN); j += 1) need = Math.max(need, floor[j]! - Math.abs(i - j) * 0.6);
    ys[i] = Math.max(ys[i]!, need);
  }
  const along = new Float64Array(n);
  const times = new Float64Array(n);
  for (let i = 1; i < n; i += 1) {
    const step = Math.hypot(xs[i]! - xs[i - 1]!, ys[i]! - ys[i - 1]!, zs[i]! - zs[i - 1]!);
    along[i] = along[i - 1]! + step;
    times[i] = times[i - 1]! + step / ((speeds[i]! + speeds[i - 1]!) / 2);
  }
  const length = along[n - 1]!;
  const travel = times[n - 1]!;

  const at = (arr: Float64Array, value: number): { i: number; f: number } => {
    if (value <= 0) return { i: 0, f: 0 };
    if (value >= arr[n - 1]!) return { i: n - 2, f: 1 };
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (arr[mid]! <= value) lo = mid;
      else hi = mid;
    }
    return { i: lo, f: (value - arr[lo]!) / (arr[lo + 1]! - arr[lo]! || 1) };
  };
  const point = (i: number, f: number): [number, number, number] => [
    xs[i]! + (xs[i + 1]! - xs[i]!) * f,
    ys[i]! + (ys[i + 1]! - ys[i]!) * f,
    zs[i]! + (zs[i + 1]! - zs[i]!) * f,
  ];

  return {
    duration: OVERVIEW_HOLD + travel,
    length,
    districts: ROUTE.map((r) => r.district),
    sample(t: number): FlightSample {
      if (t < OVERVIEW_HOLD) return { x: OVERVIEW.x, y: OVERVIEW.y, z: OVERVIEW.z, lx: OVERVIEW.look.x, ly: OVERVIEW.look.y, lz: OVERVIEW.look.z };
      const { i, f } = at(times, t - OVERVIEW_HOLD);
      const [x, y, z] = point(i, f);
      const s = along[i]! + (along[i + 1]! - along[i]!) * f;
      // Ahead along the path (past its end: on along its last direction), a little below it.
      const ahead = at(along, s + LOOK_AHEAD);
      let [lx, ly, lz] = point(ahead.i, ahead.f);
      const over = s + LOOK_AHEAD - length;
      if (over > 0) {
        const dx = xs[n - 1]! - xs[n - 2]!;
        const dz = zs[n - 1]! - zs[n - 2]!;
        const k = over / (Math.hypot(dx, dz) || 1);
        lx += dx * k;
        lz += dz * k;
      }
      // Blend the opening look into the path's over the first seconds of the drop.
      const blend = Math.min(1, (t - OVERVIEW_HOLD) / 3);
      return {
        x,
        y,
        z,
        lx: OVERVIEW.look.x + (lx - OVERVIEW.look.x) * blend,
        ly: OVERVIEW.look.y + (ly - 10 - OVERVIEW.look.y) * blend,
        lz: OVERVIEW.look.z + (lz - OVERVIEW.look.z) * blend,
      };
    },
  };
}

/* ------------------------------------------------------------------ bench stats */

export interface BenchResult {
  tier: string;
  seconds: number;
  frames: number;
  /** Frame time percentiles (ms). */
  p50: number;
  p95: number;
  maxCalls: number;
  maxTris: number;
  avgCalls: number;
  avgTris: number;
  /** Where the most triangles were drawn (m). */
  maxTrisAt: [number, number, number];
  longTasks: number;
  longTaskMs: number;
}

/** The value at a percentile (0..100) of a list (nearest rank). */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[rank]!;
}

/** Collects a benchmark's frames. */
export class BenchRecorder {
  private readonly times: number[] = [];
  private calls = 0;
  private tris = 0;
  private maxCalls = 0;
  private maxTris = 0;
  private maxAt: [number, number, number] = [0, 0, 0];

  frame(ms: number, calls: number, tris: number, at: [number, number, number]): void {
    this.times.push(ms);
    this.calls += calls;
    this.tris += tris;
    this.maxCalls = Math.max(this.maxCalls, calls);
    if (tris > this.maxTris) {
      this.maxTris = tris;
      this.maxAt = at;
    }
  }

  result(tier: string, seconds: number, longTasks: { count: number; ms: number }): BenchResult {
    const frames = this.times.length;
    const round = (v: number, k = 10) => Math.round(v * k) / k;
    return {
      tier,
      seconds: round(seconds),
      frames,
      p50: round(percentile(this.times, 50), 100),
      p95: round(percentile(this.times, 95), 100),
      maxCalls: this.maxCalls,
      maxTris: this.maxTris,
      avgCalls: round(this.calls / Math.max(1, frames)),
      avgTris: Math.round(this.tris / Math.max(1, frames)),
      maxTrisAt: [round(this.maxAt[0]), round(this.maxAt[1]), round(this.maxAt[2])],
      longTasks: longTasks.count,
      longTaskMs: Math.round(longTasks.ms),
    };
  }
}
