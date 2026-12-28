/**
 * The Royale: cars (docs/ROYALE.md, "Cars"). What a car is, its kinds, how its heading
 * points, its shape, where cars park at the start, the ground a car can sit on, and its arcade
 * throttle and steering. match.ts drives them: getting in and out, moving with collisions, rams,
 * crashes, shots and wrecks.
 *
 * Every car has a kind (rules.vehicleKinds, VEHICLE_KINDS in rules.ts: sports, muscle, suv,
 * pickup, truck), and its kind's real length and width are its shape for every collision: a
 * capsule along its heading (VehicleShape), radius half its width, its spine running from
 * length / 2 − radius behind the centre to as far ahead. Shots see it as a row of discs along the
 * spine. Integers only: mm, mm per tick, heading steps.
 *
 * Headings: VEHICLE_HEADING_STEPS (4096) a turn, the AIM_VECTORS convention at 16 times the
 * resolution. Heading h points along [sin, cos] of h × 2π / 4096 in the sim's (x, z): heading 0
 * faces +z (south), 1024 faces +x (east), 2048 −z, 3072 −x. It increases counter-clockwise seen
 * from above (from +z toward +x), so a right turn, seen from the driver's seat, lowers it. AIM
 * step s is heading 16 s; headingVector(h) is the AIM table interpolated to the sub-step.
 */
import { AIM_STEPS, AIM_VECTORS, BUTTON, MOVE_MAX } from "../input";
import { floorDiv, lengthMilli, roundDiv } from "./imath";
import { deckNear, onMainBody, royaleSpace, solidNear, type RoyaleSpace } from "./nav";
import { ROYALE_RULES_V1, type RoyaleRules, type VehicleKind, type VehicleKindRules } from "./rules";
import {
  MAX_SLOPE_PERMILLE,
  WADE_DEPTH_MILLI,
  WATER_LEVEL_MILLI,
  heightAtMilli,
  insideGrid,
  placeAt,
  slopePermilleAt,
  type PlaceId,
  type World,
} from "./world";

/** Heading steps a full turn (RoyaleVehicle.heading is 0..4095). */
export const VEHICLE_HEADING_STEPS = 4096;

/** The use button: gets into the nearest free car in reach, or out of the one you drive (on the tick it's pressed). */
export const ROYALE_USE_BUTTON = BUTTON.switch;

/** A body a car hit, and the tick it hit it (RoyaleVehicle.rams: it hits the same body again only after rules.vehicleRamCooldownTicks). */
export interface RoyaleRam {
  body: number;
  tick: number;
}

export interface RoyaleVehicle {
  /** Its index in state.vehicles. */
  id: number;
  /** What it is (rules.vehicleKinds[kind]: its size, speeds, health and ram mass). */
  kind: VehicleKind;
  /** Its centre (mm); y is the ground under it. */
  x: number;
  y: number;
  z: number;
  /** Where it points, 0..VEHICLE_HEADING_STEPS − 1 (see the module comment: 0 faces +z, 1024 +x; a right turn lowers it). */
  heading: number;
  /** mm per tick along the heading: + forward, − reverse. */
  speed: number;
  /** The last steer it was given, −127..127 (+ right), for the wheels. 0 with nobody in it. */
  steer: number;
  /** Up to its kind's health; at 0 it's a wreck. */
  health: number;
  /** The body (entrant index) driving it, or null. */
  driver: number | null;
  /** The tick it was wrecked, or null. A wreck stays where it is, an obstacle nobody can drive. */
  wreckedTick: number | null;
  /** The bodies it rammed in the last rules.vehicleRamCooldownTicks, oldest first. */
  rams: RoyaleRam[];
}

/* ------------------------------------------------------------------ headings */

/** The direction of heading h (any integer, wrapped), length about 4096: AIM_VECTORS interpolated to the sixteenth step. */
export function headingVector(heading: number): [number, number] {
  const sub = ((heading % VEHICLE_HEADING_STEPS) + VEHICLE_HEADING_STEPS) % VEHICLE_HEADING_STEPS;
  const step = sub >> 4;
  const frac = sub & 15;
  const [ax, az] = AIM_VECTORS[step]!;
  const [bx, bz] = AIM_VECTORS[(step + 1) % AIM_STEPS]!;
  return [ax + floorDiv((bx - ax) * frac, 16), az + floorDiv((bz - az) * frac, 16)];
}

/**
 * The heading pointing along (dx, dz) (0 for none): the nearest AIM step (largest dot product),
 * then the heading within a step and a half of it at the smallest angle to (dx, dz) (the least
 * |cross product| among those pointing forward; the lowest heading on a tie).
 */
export function headingToward(dx: number, dz: number): number {
  if (dx === 0 && dz === 0) return 0;
  let bestStep = 0;
  let bestDot = Number.NEGATIVE_INFINITY;
  for (let step = 0; step < AIM_STEPS; step += 1) {
    const [ax, az] = AIM_VECTORS[step]!;
    const dot = ax * dx + az * dz;
    if (dot > bestDot) {
      bestStep = step;
      bestDot = dot;
    }
  }
  let best = -1;
  let bestCross = 0;
  for (let off = -24; off <= 24; off += 1) {
    const h = (bestStep * 16 + off + VEHICLE_HEADING_STEPS) % VEHICLE_HEADING_STEPS;
    const [hx, hz] = headingVector(h);
    if (hx * dx + hz * dz <= 0) continue;
    const cross = Math.abs(hx * dz - hz * dx);
    if (best < 0 || cross < bestCross || (cross === bestCross && h < best)) {
      best = h;
      bestCross = cross;
    }
  }
  return best;
}

/** The AIM step nearest a heading (a driver looks along its car). */
export function headingAimStep(heading: number): number {
  return ((((heading + 8) >> 4) % AIM_STEPS) + AIM_STEPS) % AIM_STEPS;
}

/* ------------------------------------------------------------------ kinds and shapes */

/** A kind's rules with its capsule worked out: radiusMilli (half its width) and spineMilli (how far the spine runs each way from the centre). */
export interface VehicleSpec extends VehicleKindRules {
  kind: VehicleKind;
  radiusMilli: number;
  spineMilli: number;
}

const specCache = new WeakMap<Readonly<Record<VehicleKind, VehicleKindRules>>, Map<VehicleKind, VehicleSpec>>();

/** A kind's rules (rules.vehicleKinds[kind]) with its capsule: radius = width / 2, spine = length / 2 − radius (at least 0). */
export function vehicleSpec(rules: RoyaleRules, kind: VehicleKind): VehicleSpec {
  let byKind = specCache.get(rules.vehicleKinds);
  if (!byKind) {
    byKind = new Map();
    specCache.set(rules.vehicleKinds, byKind);
  }
  let spec = byKind.get(kind);
  if (!spec) {
    const k = rules.vehicleKinds[kind];
    if (!k) throw new Error(`no vehicle kind ${kind}`);
    const radiusMilli = floorDiv(k.widthMilli, 2);
    spec = { ...k, kind, radiusMilli, spineMilli: Math.max(0, floorDiv(k.lengthMilli, 2) - radiusMilli) };
    byKind.set(kind, spec);
  }
  return spec;
}

/**
 * A car's collision shape where it is (or would be): a capsule centred at (x, z), its spine along
 * (hx, hz) (length about 4096) from −spine to +spine mm, radius `radius`; `height` tall from y.
 */
export interface VehicleShape {
  x: number;
  y: number;
  z: number;
  hx: number;
  hz: number;
  radius: number;
  spine: number;
  height: number;
}

/** The shape of a car of `spec` at (x, y, z) facing `heading`. */
export function shapeAt(spec: VehicleSpec, x: number, y: number, z: number, heading: number): VehicleShape {
  const [hx, hz] = headingVector(heading);
  return { x, y, z, hx, hz, radius: spec.radiusMilli, spine: spec.spineMilli, height: spec.heightMilli };
}

/** A car's last shape, and the pose and kind it was worked out for. */
interface ShapeMemo {
  x: number;
  y: number;
  z: number;
  heading: number;
  kind: VehicleKind;
  kinds: RoyaleRules["vehicleKinds"];
  shape: VehicleShape;
}

const shapeMemo = new WeakMap<object, ShapeMemo>();

/** A car's shape where it is (remembered per car until it moves, turns or changes kind: don't mutate it). */
export function vehicleShape(rules: RoyaleRules, car: Pick<RoyaleVehicle, "kind" | "x" | "y" | "z" | "heading">): VehicleShape {
  const m = shapeMemo.get(car);
  if (m && m.x === car.x && m.y === car.y && m.z === car.z && m.heading === car.heading && m.kind === car.kind && m.kinds === rules.vehicleKinds) return m.shape;
  const shape = shapeAt(vehicleSpec(rules, car.kind), car.x, car.y, car.z, car.heading);
  shapeMemo.set(car, { x: car.x, y: car.y, z: car.z, heading: car.heading, kind: car.kind, kinds: rules.vehicleKinds, shape });
  return shape;
}

/** How far along the spine (mm from the centre, clamped to ±spine) the point nearest (px, pz) lies. */
function spineT(s: VehicleShape, px: number, pz: number): number {
  const t = roundDiv((px - s.x) * s.hx + (pz - s.z) * s.hz, 4096);
  return t > s.spine ? s.spine : t < -s.spine ? -s.spine : t;
}

/** The point of a shape's spine nearest (px, pz). */
export function spineNearest(s: VehicleShape, px: number, pz: number): [number, number] {
  const t = spineT(s, px, pz);
  return [s.x + roundDiv(s.hx * t, 4096) + 0, s.z + roundDiv(s.hz * t, 4096) + 0];
}

/** The squared distance from (px, pz) to a shape's spine (within radius: inside the capsule). */
export function spineDistance2(s: VehicleShape, px: number, pz: number): number {
  const t = spineT(s, px, pz);
  const dx = px - s.x - roundDiv(s.hx * t, 4096);
  const dz = pz - s.z - roundDiv(s.hz * t, 4096);
  return dx * dx + dz * dz;
}

/** The furthest a point of a shape lies from its centre (spine + radius): a quick bounding test. */
export function shapeReach(s: VehicleShape): number {
  return s.spine + s.radius;
}

/** Whether two shapes overlap in height (either's base within the other's height). */
export function shapesLevel(a: VehicleShape, b: VehicleShape): boolean {
  return a.y < b.y + b.height && b.y < a.y + a.height;
}

/** The closest points of two shapes' spines (a's, then b's) and the squared distance between them. */
export interface SpineGap {
  d2: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

/** a / b rounded half away from zero, for a b of either sign (b ≠ 0). */
function divRound(a: number, b: number): number {
  return b < 0 ? roundDiv(-a, -b) : roundDiv(a, b);
}

/** The point of segment (s0, s1) nearest p, into out[0..1]. */
function segmentNearest(px: number, pz: number, s0x: number, s0z: number, s1x: number, s1z: number, out: number[]): void {
  const dx = s1x - s0x;
  const dz = s1z - s0z;
  const len2 = dx * dx + dz * dz;
  const t = (px - s0x) * dx + (pz - s0z) * dz;
  if (len2 === 0 || t <= 0) {
    out[0] = s0x;
    out[1] = s0z;
  } else if (t >= len2) {
    out[0] = s1x;
    out[1] = s1z;
  } else {
    out[0] = s0x + roundDiv(dx * t, len2);
    out[1] = s0z + roundDiv(dz * t, len2);
  }
}

const near: number[] = [0, 0];

/**
 * The gap between two shapes' spines (their capsules overlap when d2 < (a.radius + b.radius)²): 0
 * where the spines cross, else the nearest of each spine's ends to the other spine (in 2D the
 * nearest points of two segments that don't cross always include an end of one).
 */
export function vehicleGap(a: VehicleShape, b: VehicleShape): SpineGap {
  const a0x = a.x - roundDiv(a.hx * a.spine, 4096);
  const a0z = a.z - roundDiv(a.hz * a.spine, 4096);
  const a1x = a.x + roundDiv(a.hx * a.spine, 4096);
  const a1z = a.z + roundDiv(a.hz * a.spine, 4096);
  const b0x = b.x - roundDiv(b.hx * b.spine, 4096);
  const b0z = b.z - roundDiv(b.hz * b.spine, 4096);
  const b1x = b.x + roundDiv(b.hx * b.spine, 4096);
  const b1z = b.z + roundDiv(b.hz * b.spine, 4096);
  const dax = a1x - a0x;
  const daz = a1z - a0z;
  const dbx = b1x - b0x;
  const dbz = b1z - b0z;
  const o1 = dax * (b0z - a0z) - daz * (b0x - a0x);
  const o2 = dax * (b1z - a0z) - daz * (b1x - a0x);
  const o3 = dbx * (a0z - b0z) - dbz * (a0x - b0x);
  const o4 = dbx * (a1z - b0z) - dbz * (a1x - b0x);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
    const px = b0x + divRound(dbx * o1, o1 - o2);
    const pz = b0z + divRound(dbz * o1, o1 - o2);
    return { d2: 0, ax: px, az: pz, bx: px, bz: pz };
  }
  let best: SpineGap | null = null;
  const consider = (px: number, pz: number, s0x: number, s0z: number, s1x: number, s1z: number, pOnA: boolean) => {
    segmentNearest(px, pz, s0x, s0z, s1x, s1z, near);
    const dx = near[0]! - px;
    const dz = near[1]! - pz;
    const d2 = dx * dx + dz * dz;
    if (best && d2 >= best.d2) return;
    best = pOnA ? { d2, ax: px, az: pz, bx: near[0]!, bz: near[1]! } : { d2, ax: near[0]!, az: near[1]!, bx: px, bz: pz };
  };
  consider(a0x, a0z, b0x, b0z, b1x, b1z, true);
  consider(a1x, a1z, b0x, b0z, b1x, b1z, true);
  consider(b0x, b0z, a0x, a0z, a1x, a1z, false);
  consider(b1x, b1z, a0x, a0z, a1x, a1z, false);
  return best!;
}

/**
 * Disc centres along a shape's spine, no more than `spacing` apart, back to front, as (x, z) pairs
 * into `out` (cleared): with discs of the shape's radius, they cover the capsule to within
 * radius − √(radius² − spacing² / 4) at its sides.
 */
export function vehicleDiscs(s: VehicleShape, spacing: number, out: number[] = []): number[] {
  out.length = 0;
  const n = s.spine === 0 ? 0 : Math.ceil((2 * s.spine) / Math.max(1, spacing));
  for (let k = 0; k <= n; k += 1) {
    const t = n === 0 ? 0 : -s.spine + floorDiv(2 * s.spine * k, n);
    out.push(s.x + roundDiv(s.hx * t, 4096), s.z + roundDiv(s.hz * t, 4096));
  }
  return out;
}

/* ------------------------------------------------------------------ throttle and steering */

/**
 * A car's speed after one tick (mm per tick), for its kind (none: the base car, the rules'
 * vehicle* fields). Driven: throttle (moveZ) forward accelerates toward its share of the top
 * speed; against the motion it brakes, and from a standstill reverses toward its share of the
 * reverse top speed; with none, rolling drag (rules.vehicleDragMilli, every kind). With nobody in
 * it, it brakes.
 */
export function vehicleSpeed(rules: RoyaleRules, speed: number, throttle: number, driven: boolean, kind?: VehicleKind): number {
  const k = kind === undefined ? null : rules.vehicleKinds[kind];
  const top = k ? k.topSpeedMilli : rules.vehicleTopSpeedMilli;
  const reverse = k ? k.reverseSpeedMilli : rules.vehicleReverseSpeedMilli;
  const accel = k ? k.accelMilli : rules.vehicleAccelMilli;
  const brake = k ? k.brakeMilli : rules.vehicleBrakeMilli;
  const drag = rules.vehicleDragMilli;
  const toward0 = (rate: number): number => (speed > 0 ? Math.max(0, speed - rate) : Math.min(0, speed + rate)) + 0;
  if (!driven || throttle === 0) return toward0(driven ? drag : brake);
  if (throttle > 0) {
    if (speed < 0) return Math.min(0, speed + brake) + 0;
    const target = roundDiv(top * throttle, MOVE_MAX);
    return (speed < target ? Math.min(target, speed + accel) : Math.max(target, speed - drag)) + 0;
  }
  if (speed > 0) return Math.max(0, speed - brake) + 0;
  const target = -roundDiv(reverse * -throttle, MOVE_MAX);
  return (speed > target ? Math.max(target, speed - accel) : Math.min(target, speed + drag)) + 0;
}

/**
 * The heading change in one tick for a steer (moveX, + right) at a speed, for its kind (none: the
 * base car): full steer turns turnSteps a tick at turnSpeedMilli or faster, less when slower, none
 * at a standstill. A right turn lowers the heading going forward and raises it in reverse (a car's
 * steering flips when it backs up).
 */
export function vehicleTurn(rules: RoyaleRules, speed: number, steer: number, kind?: VehicleKind): number {
  if (speed === 0 || steer === 0) return 0;
  const k = kind === undefined ? null : rules.vehicleKinds[kind];
  const steps = k ? k.turnSteps : rules.vehicleTurnSteps;
  const at = k ? k.turnSpeedMilli : rules.vehicleTurnSpeedMilli;
  const pace = Math.min(Math.abs(speed), at);
  const turn = roundDiv(steps * steer * pace, MOVE_MAX * at);
  return (speed > 0 ? -turn : turn) + 0;
}

/* ------------------------------------------------------------------ ground */

/** Ground under a car: disc centres along its spine at most this share of its radius apart, permille. */
const GROUND_DISC_PERMILLE = 1000;
const groundDiscs: number[] = [];

/** Whether the ground at (x, z) is too deep in water or too steep for a car's wheels. */
function badFooting(x: number, z: number, w: World): boolean {
  return WATER_LEVEL_MILLI - heightAtMilli(x, z, w) > WADE_DEPTH_MILLI || slopePermilleAt(x, z, w) > MAX_SLOPE_PERMILLE;
}

/**
 * The ground height a car of `kind` centred at (x, z) facing `heading` sits on, coming from height
 * `fromY`, or null where it can't be: its capsule (a row of discs of its radius along its spine,
 * at most a radius apart) within the grid, clear of solid footprints (below its height) and
 * trunks, off the decks; the slope under each disc's centre and under its leading tip (`lead`
 * +1 moving forward, −1 in reverse, 0 none: the capsule's end that way) no steeper than
 * MAX_SLOPE_PERMILLE and water there no deeper than wading depth; and a rise or fall from fromY
 * under its centre of at most vehicleStepMilli.
 */
export function vehicleGround(space: RoyaleSpace, rules: RoyaleRules, kind: VehicleKind, x: number, z: number, heading: number, fromY: number, lead: number): number | null {
  const spec = vehicleSpec(rules, kind);
  const radius = spec.radiusMilli;
  const w = space.world;
  if (!insideGrid(x, z)) return null;
  const y = heightAtMilli(x, z, w);
  if (y - fromY > rules.vehicleStepMilli || fromY - y > rules.vehicleStepMilli) return null;
  const s = shapeAt(spec, x, y, z, heading);
  vehicleDiscs(s, floorDiv(radius * GROUND_DISC_PERMILLE, 1000), groundDiscs);
  for (let k = 0; k < groundDiscs.length; k += 2) {
    const cx = groundDiscs[k]!;
    const cz = groundDiscs[k + 1]!;
    if (!insideGrid(cx - radius, cz - radius) || !insideGrid(cx + radius, cz + radius) || badFooting(cx, cz, w)) return null;
  }
  if (lead !== 0) {
    const reach = (lead > 0 ? 1 : -1) * (spec.spineMilli + radius);
    if (badFooting(x + roundDiv(s.hx * reach, 4096), z + roundDiv(s.hz * reach, 4096), w)) return null;
  }
  for (let k = 0; k < groundDiscs.length; k += 2) {
    const cx = groundDiscs[k]!;
    const cz = groundDiscs[k + 1]!;
    if (deckNear(space, cx, cz, radius) || solidNear(space, cx, cz, radius, y) !== null) return null;
  }
  return y;
}

/**
 * How far (mm, up to `distance`) a car of `kind` parked at (x, z) facing `heading` drives straight
 * ahead at full throttle before anything stops it, by the sim's own rules (vehicleSpeed, then
 * vehicleGround for each tick's move), with no other cars or bodies about.
 */
export function vehicleDriveOut(space: RoyaleSpace, rules: RoyaleRules, kind: VehicleKind, x: number, z: number, heading: number, distance: number): number {
  const [hx, hz] = headingVector(heading);
  let speed = 0;
  let cx = x;
  let cz = z;
  let y = heightAtMilli(x, z, space.world);
  let travelled = 0;
  for (let tick = 0; tick < 30 * 30 && travelled < distance; tick += 1) {
    speed = vehicleSpeed(rules, speed, MOVE_MAX, true, kind);
    const mx = roundDiv(hx * speed, 4096) + 0;
    const mz = roundDiv(hz * speed, 4096) + 0;
    const next = vehicleGround(space, rules, kind, cx + mx, cz + mz, heading, y, 1);
    if (next === null) return travelled;
    cx += mx;
    cz += mz;
    y = next;
    travelled = lengthMilli(cx - x, cz - z);
  }
  return Math.min(travelled, distance);
}

/* ------------------------------------------------------------------ where cars park */

/** A spot a car of some kind may park at when a match starts (vehicleSpots), facing `heading`. */
export interface VehicleSpot {
  x: number;
  z: number;
  /** Which way it faces: it can drive VEHICLE_DRIVE_OUT_MILLI straight out that way. */
  heading: number;
  /** A spot on a path from which it can drive out either way along the path (the seed picks which). */
  reversible: boolean;
  /** The place it is in, if any. */
  place: PlaceId | null;
  /** The path it sits on (Path.id), or null for a spot in a place. */
  path: string | null;
}

/** A parked car can always drive at least this far straight out of its spot (a lane VEHICLE_DRIVE_OUT_MILLI long ahead of it, clear of the other parked cars), mm. */
export const VEHICLE_DRIVE_OUT_MILLI = 32_000;

/** Spots along a path, this far apart, mm. */
const SPOT_PATH_STEP_MILLI = 4000;
/** Spots over a place: a lattice this far apart, mm. */
const SPOT_LATTICE_MILLI = 6000;
/** Open: this much further than the car's radius from any solid or trunk, mm. */
const SPOT_SOLID_CLEAR_MILLI = 800;
/** Flat: the slope under the spot and round its rim at most this (permille), the rim within this of the centre's height (mm). */
const SPOT_FLAT_PERMILLE = 250;
const SPOT_RIM_RISE_MILLI = 300;
/** Dry: the ground under the spot and its rim this far over the water, mm. */
const SPOT_DRY_MILLI = 200;
/** Clear of loot spawns, drop points and ladder feet by this much beyond the car's side, mm. */
const SPOT_LOOT_CLEAR_MILLI = 2200;
const SPOT_DROP_CLEAR_MILLI = 3200;
const SPOT_LADDER_CLEAR_MILLI = 2200;
/** Paths that aren't roads: up the mesa ridge, and onto the rope bridges. */
const NO_CAR_PATHS: ReadonlySet<string> = new Set(["mesa-ridge", "falls-bridge"]);
/** A spot in a place tries these turns from facing its rally point, in order, for a way out (sixteenths of a turn). */
const LATTICE_TURNS = [0, 256, -256, 512, -512, 768, -768, 1024, -1024, 1280, -1280, 1536, -1536, 1792, -1792, 2048];

const spotDiscs: number[] = [];

/**
 * Whether a car of `spec` may park at (x, z) facing `heading`: each disc of its capsule on open,
 * flat, dry ground on the island's main body (its centre and rim: a gentle grade along its length
 * is fine), clear of solids, trunks and decks by SPOT_SOLID_CLEAR_MILLI, and its sides clear of
 * loot, drops and ladders.
 */
function spotOk(space: RoyaleSpace, spec: VehicleSpec, x: number, z: number, heading: number): boolean {
  const w = space.world;
  const radius = spec.radiusMilli;
  if (!insideGrid(x, z)) return false;
  const y = heightAtMilli(x, z, w);
  const s = shapeAt(spec, x, y, z, heading);
  vehicleDiscs(s, radius, spotDiscs);
  for (let d = 0; d < spotDiscs.length; d += 2) {
    const cx = spotDiscs[d]!;
    const cz = spotDiscs[d + 1]!;
    if (!insideGrid(cx - radius, cz - radius) || !insideGrid(cx + radius, cz + radius) || !onMainBody(space, cx, cz)) return false;
    // Along its length it may follow a gentle grade (SPOT_FLAT_PERMILLE); each disc's rim sits within SPOT_RIM_RISE_MILLI of the disc's centre.
    const cy = heightAtMilli(cx, cz, w);
    const grade = SPOT_RIM_RISE_MILLI + floorDiv(lengthMilli(cx - x, cz - z) * SPOT_FLAT_PERMILLE, 1000);
    if (cy < WATER_LEVEL_MILLI + SPOT_DRY_MILLI || Math.abs(cy - y) > grade || slopePermilleAt(cx, cz, w) > SPOT_FLAT_PERMILLE) return false;
    for (let k = 0; k < 8; k += 1) {
      const [ax, az] = AIM_VECTORS[k * (AIM_STEPS / 8)]!;
      const rx = cx + roundDiv(ax * radius, 4096);
      const rz = cz + roundDiv(az * radius, 4096);
      const ry = heightAtMilli(rx, rz, w);
      if (ry < WATER_LEVEL_MILLI + SPOT_DRY_MILLI || Math.abs(ry - cy) > SPOT_RIM_RISE_MILLI || slopePermilleAt(rx, rz, w) > SPOT_FLAT_PERMILLE) return false;
    }
    if (deckNear(space, cx, cz, radius + SPOT_SOLID_CLEAR_MILLI) || solidNear(space, cx, cz, radius + SPOT_SOLID_CLEAR_MILLI) !== null) return false;
  }
  const clear = (px: number, pz: number, beyond: number) => spineDistance2(s, px, pz) >= (radius + beyond) * (radius + beyond);
  if (!w.lootSpawns.every((l) => clear(l.x, l.z, SPOT_LOOT_CLEAR_MILLI))) return false;
  if (!w.dropPoints.every((p) => clear(p.x, p.z, SPOT_DROP_CLEAR_MILLI))) return false;
  return w.climbs.every((c) => clear(c.ladder.x, c.ladder.z, SPOT_LADDER_CLEAR_MILLI));
}

/**
 * A place a car might park, before any kind is tried there (vehicleSpotCandidates): a point on a
 * road (facing along it) or on a place's lattice (facing its rally point).
 */
export interface VehicleSpotCandidate {
  x: number;
  z: number;
  /** The path's direction there, or toward the place's rally point. */
  heading: number;
  place: PlaceId | null;
  path: string | null;
}

const candidateCache = new WeakMap<World, VehicleSpotCandidate[]>();

/**
 * Every place a car might park when a match starts, from the world alone (cached), in a fixed
 * order: every SPOT_PATH_STEP_MILLI along the paths that are roads (facing along the path), then a
 * lattice SPOT_LATTICE_MILLI apart over each place (facing its rally point). Whether a car of a
 * kind fits there, and which way it faces, is vehicleSpotFor's.
 */
export function vehicleSpotCandidates(space: RoyaleSpace = royaleSpace()): VehicleSpotCandidate[] {
  const w = space.world;
  const cached = candidateCache.get(w);
  if (cached) return cached;
  const out: VehicleSpotCandidate[] = [];
  for (const path of w.paths) {
    if (NO_CAR_PATHS.has(path.id)) continue;
    for (let i = 0; i + 1 < path.points.length; i += 1) {
      const a = path.points[i]!;
      const b = path.points[i + 1]!;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.max(1, lengthMilli(dx, dz));
      const heading = headingToward(dx, dz);
      for (let t = i === 0 ? 0 : SPOT_PATH_STEP_MILLI; t <= length; t += SPOT_PATH_STEP_MILLI) {
        const x = a.x + floorDiv(dx * t, length);
        const z = a.z + floorDiv(dz * t, length);
        out.push({ x, z, heading, place: placeAt(x, z, w)?.id ?? null, path: path.id });
      }
    }
  }
  for (const place of w.places) {
    const half = floorDiv(SPOT_LATTICE_MILLI, 2);
    for (let z = place.bounds.minZ + half; z < place.bounds.maxZ; z += SPOT_LATTICE_MILLI) {
      for (let x = place.bounds.minX + half; x < place.bounds.maxX; x += SPOT_LATTICE_MILLI) {
        const heading = x === place.rally.x && z === place.rally.z ? 0 : headingToward(place.rally.x - x, place.rally.z - z);
        out.push({ x, z, heading, place: place.id, path: null });
      }
    }
  }
  candidateCache.set(w, out);
  return out;
}

/** Per world and kind (its figures): each candidate's spot, null where it doesn't fit, undefined until asked. */
const spotCache = new WeakMap<World, Map<string, (VehicleSpot | null | undefined)[]>>();

/**
 * Whether a car of `kind` may park at candidate `index` (vehicleSpotCandidates), and facing which
 * way (cached): the spot where it's open, flat, dry ground with room for the kind's capsule
 * (spotOk), from which it can drive VEHICLE_DRIVE_OUT_MILLI straight out the way it faces
 * (vehicleDriveOut); else null. On a road it faces along the road (either way when both have a
 * way out: `reversible`); in a place, its rally point, or the nearest turn from it with a way out.
 */
export function vehicleSpotFor(kind: VehicleKind, index: number, rules: RoyaleRules = ROYALE_RULES_V1, space: RoyaleSpace = royaleSpace()): VehicleSpot | null {
  const w = space.world;
  const spec = vehicleSpec(rules, kind);
  let byKind = spotCache.get(w);
  if (!byKind) {
    byKind = new Map();
    spotCache.set(w, byKind);
  }
  const key = `${JSON.stringify(spec)}|${rules.vehicleStepMilli}|${rules.vehicleDragMilli}`;
  let spots = byKind.get(key);
  if (!spots) {
    spots = [];
    byKind.set(key, spots);
  }
  const known = spots[index];
  if (known !== undefined) return known;
  const c = vehicleSpotCandidates(space)[index]!;
  const out = (heading: number) => vehicleDriveOut(space, rules, kind, c.x, c.z, heading, VEHICLE_DRIVE_OUT_MILLI) >= VEHICLE_DRIVE_OUT_MILLI;
  let spot: VehicleSpot | null = null;
  if (c.path !== null) {
    if (spotOk(space, spec, c.x, c.z, c.heading)) {
      const back = (c.heading + VEHICLE_HEADING_STEPS / 2) % VEHICLE_HEADING_STEPS;
      const ahead = out(c.heading);
      const behind = out(back);
      if (ahead || behind) spot = { x: c.x, z: c.z, heading: ahead ? c.heading : back, reversible: ahead && behind, place: c.place, path: c.path };
    }
  } else {
    for (const turn of LATTICE_TURNS) {
      const heading = (c.heading + turn + VEHICLE_HEADING_STEPS) % VEHICLE_HEADING_STEPS;
      if (!spotOk(space, spec, c.x, c.z, heading) || !out(heading)) continue;
      spot = { x: c.x, z: c.z, heading, reversible: false, place: c.place, path: null };
      break;
    }
  }
  spots[index] = spot;
  return spot;
}

/**
 * Every spot a car of `kind` may park at when a match starts (vehicleSpotFor over every
 * candidate), in candidate order. createRoyaleMatch only resolves the candidates it tries
 * (match.ts spawnVehicles); this resolves them all.
 */
export function vehicleSpots(kind: VehicleKind, rules: RoyaleRules = ROYALE_RULES_V1, space: RoyaleSpace = royaleSpace()): VehicleSpot[] {
  const spots: VehicleSpot[] = [];
  vehicleSpotCandidates(space).forEach((_, i) => {
    const spot = vehicleSpotFor(kind, i, rules, space);
    if (spot) spots.push(spot);
  });
  return spots;
}
