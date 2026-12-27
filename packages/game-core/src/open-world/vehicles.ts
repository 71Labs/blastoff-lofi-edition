/**
 * Open world: vehicles, five arcade cars and a boat. The kinds and limits come in as
 * VehicleRules; speeds are per second and turned into per-tick steps by world.rules.tickHz (so a
 * car covers the same ground a second at 30 Hz or 60 Hz).
 *
 * A vehicle is a capsule along its heading, radius half its width, its spine running length / 2
 * - radius each way from its centre (VehicleShape), `height` tall from its y.
 *
 *   land     its y is the terrain under its centre. Every disc along its spine (and its leading
 *            tip) must be on the field, on ground no steeper than maxSlopePermille, in water no
 *            deeper than wadeDepthMilli, off the decks and clear of solids in its height; the
 *            ground under its centre may rise or fall at most stepMilli in a tick.
 *   water    a boat: its y is the water's surface. Every disc (and its leading tip) needs
 *            boatDepthMilli of water under it, off the decks and clear of solids; where the
 *            water gets too shallow it stops (beaches).
 *
 * Speed (mm/s along the heading, + forward): throttle accelerates toward the kind's top speed
 * (scaled by the stick, by the ground: roughPermille off paved ground, climbPermille uphill, and
 * by boost), against the motion it brakes, then reverses; no throttle rolls to a stop (drag); a
 * vehicle with nobody in it brakes; the handbrake slows it and tightens the turn. Turning: full
 * steer turns turnStepsPerSecond at turnSpeedMilliPerSecond or faster, less when slower, none at
 * a standstill (a car steers backwards in reverse).
 *
 * Moving (stepVehicle): the whole move with the turn; else without it (steering into a wall);
 * else it SLIDES along what it hit (the move's x or z part, the larger first, turning toward the
 * slide), keeping the speed along it and losing the rest; else a half, a quarter or an eighth of
 * the move (stopping flush), then stops. The speed it lost is the impact; what stopped it (a
 * solid's index, a vehicle's, or the terrain) comes back for crash damage and ram events. At top
 * speed a vehicle moves about 0.5 m a tick at 60 Hz, well under the depth of any solid plus its
 * radius, so it can't pass through one.
 *
 * Headings: VEHICLE_HEADING_STEPS (4096) a turn: heading h points along
 * [sin, cos] of h × 2π / 4096 in (x, z): 0 faces +z (south), 1024 +x (east), 2048 -z (north),
 * 3072 -x (west); a right turn (seen from the driver's seat) lowers it. Rendered with three.js,
 * a model built facing +z takes rotation.y = heading × 2π / 4096.
 *
 * Integers only: mm, mm/s, mm/s², heading steps, permille.
 */
import { AIM_STEPS, AIM_VECTORS } from "../input";
import { FLAG, blockerAt, deckNear } from "./colliders";
import { FOOTING, groundFooting, standY, swimAt, swimY } from "./footing";
import { groundAt, heightAt, inside, slopeAt } from "./field";
import { aimToward, floorDiv, isqrt, roundDiv } from "./imath";
import type { OpenWorld } from "./world";

/** Heading steps a full turn. */
const VEHICLE_HEADING_STEPS = 4096;

export const VEHICLE_KIND_NAMES = ["sports", "muscle", "suv", "pickup", "truck", "boat"] as const;
export type VehicleKind = (typeof VEHICLE_KIND_NAMES)[number];
/** Where a kind goes: land (the terrain, and shallow water) or water (a boat). */
export type VehicleMedium = "land" | "water";

/* ------------------------------------------------------------------ rules */

/** One kind of vehicle. Its real size is its collision shape (a capsule). Per second. */
export interface VehicleKindRules {
  medium: VehicleMedium;
  /** Nose to tail, side to side, ground (or waterline) to roof, mm (the renderer sizes its model from these). */
  lengthMilli: number;
  widthMilli: number;
  heightMilli: number;
  /** Crashes take this down; at 0 it's a wreck. */
  health: number;
  /** Top speed forward (full throttle on paved, level ground) and in reverse, mm/s. */
  topMilliPerSecond: number;
  reverseMilliPerSecond: number;
  /** Throttle adds this much speed a second; braking takes this much off, mm/s². */
  accelMilliPerSecond2: number;
  brakeMilliPerSecond2: number;
  /** Full steer turns it this many heading steps a second at turnSpeedMilliPerSecond or faster (slower, proportionally less). */
  turnStepsPerSecond: number;
  turnSpeedMilliPerSecond: number;
  /** How hard it hits: a crash's damage to what it hits scales with it. */
  ramMass: number;
  /** Off paved ground (rules.pavedGround) its top speed is this share, permille. */
  roughPermille: number;
  /** Each 10% of grade uphill takes this much off its top speed, permille. */
  climbPermille: number;
  /** Where the driver sits from the vehicle's centre and y: + forward, + to its left, + up (mm). */
  seatForwardMilli: number;
  seatLeftMilli: number;
  seatUpMilli: number;
}

export interface VehicleRules {
  kinds: Readonly<Record<VehicleKind, VehicleKindRules>>;
  /** No throttle: speed rolls off at this rate, mm/s². */
  dragMilliPerSecond2: number;
  /** The most the ground under a car's centre may rise or fall in one tick (a height, at any tick rate), mm. */
  stepMilli: number;
  /** Ground steeper than this (rise per run, permille) a car can't sit on. */
  maxSlopePermille: number;
  /** A car drives through water up to this deep, mm. */
  wadeDepthMilli: number;
  /** A boat needs this much water under every part of it, mm. */
  boatDepthMilli: number;
  /** Ground classes (Field.ground codes) a car keeps its full speed on; null: all ground is paved. */
  pavedGround: readonly number[] | null;
  /** Boost (sprint): top speed and acceleration shares, permille. */
  boostTopPermille: number;
  boostAccelPermille: number;
  /** Handbrake: the turn rate's share (permille), and how fast it slows (mm/s²). */
  handbrakeTurnPermille: number;
  handbrakeMilliPerSecond2: number;
  /** Sliding along a wall, a vehicle turns toward the slide at most this many heading steps a second. */
  slideTurnStepsPerSecond: number;
  /** The wheels follow the stick at this many full locks a second (permille; 0: at once). */
  steerRatePermille: number;
  /** At top speed full steer turns this share of turnStepsPerSecond (falling off linearly from turnSpeedMilliPerSecond), permille. */
  topTurnPermille: number;
  /** A body gets in when a vehicle's side (its capsule's rim) is within this of its centre (mm)... */
  enterReachMilli: number;
  /** ...and its feet within this height of the vehicle's y (a car; a boat: boatEnterRiseMilli), mm. */
  enterRiseMilli: number;
  boatEnterRiseMilli: number;
  /** A crash: impacts slower than this do no damage (mm/s); faster, (impact - this) × the other's mass / crashScale. */
  crashMinMilliPerSecond: number;
  crashScale: number;
  /** A solid (a wall, a rock, a crate) counts as this massive in a crash. */
  wallRamMass: number;
}

/** A car's spec, from its speeds in mm per 30 Hz tick. */
const CAR = (k: {
  length: number;
  width: number;
  height: number;
  health: number;
  top: number;
  reverse: number;
  accel: number;
  brake: number;
  turnSteps: number;
  turnSpeed: number;
  ramMass: number;
  seat: [number, number, number];
}): VehicleKindRules => ({
  medium: "land",
  lengthMilli: k.length,
  widthMilli: k.width,
  heightMilli: k.height,
  health: k.health,
  topMilliPerSecond: k.top * 30,
  reverseMilliPerSecond: k.reverse * 30,
  accelMilliPerSecond2: k.accel * 900,
  brakeMilliPerSecond2: k.brake * 900,
  turnStepsPerSecond: k.turnSteps * 30,
  turnSpeedMilliPerSecond: k.turnSpeed * 30,
  ramMass: k.ramMass,
  roughPermille: 1000,
  climbPermille: 0,
  seatForwardMilli: k.seat[0],
  seatLeftMilli: k.seat[1],
  seatUpMilli: k.seat[2],
});

/** Driver's seats (forward, left, up), mm: left-hand drive; the truck's cab is at its front; the boat's console at its stern. */
const VEHICLE_SEATS: Readonly<Record<VehicleKind, readonly [number, number, number]>> = {
  sports: [-250, 420, 300],
  muscle: [-250, 420, 380],
  suv: [-100, 420, 650],
  pickup: [300, 440, 650],
  truck: [2900, 560, 1300],
  boat: [-1400, 0, 450],
};

/**
 * The base numbers: no grip or grade effects. A world's own tuning starts from this
 * (campaign/sim.ts CAMPAIGN_VEHICLE_RULES).
 */
export const OPEN_WORLD_VEHICLE_RULES_V1: Readonly<VehicleRules> = Object.freeze({
  kinds: Object.freeze({
    sports: CAR({ length: 4500, width: 2000, height: 1200, health: 180, top: 640, reverse: 220, accel: 18, brake: 40, turnSteps: 48, turnSpeed: 170, ramMass: 10, seat: VEHICLE_SEATS.sports as [number, number, number] }),
    muscle: CAR({ length: 4800, width: 2000, height: 1400, health: 240, top: 600, reverse: 210, accel: 15, brake: 34, turnSteps: 40, turnSpeed: 190, ramMass: 13, seat: VEHICLE_SEATS.muscle as [number, number, number] }),
    suv: CAR({ length: 4800, width: 2000, height: 1900, health: 300, top: 510, reverse: 200, accel: 12, brake: 30, turnSteps: 40, turnSpeed: 170, ramMass: 16, seat: VEHICLE_SEATS.suv as [number, number, number] }),
    pickup: CAR({ length: 5400, width: 2100, height: 1900, health: 320, top: 480, reverse: 190, accel: 11, brake: 30, turnSteps: 36, turnSpeed: 180, ramMass: 17, seat: VEHICLE_SEATS.pickup as [number, number, number] }),
    truck: CAR({ length: 8500, width: 2600, height: 3400, health: 900, top: 400, reverse: 150, accel: 5, brake: 16, turnSteps: 24, turnSpeed: 260, ramMass: 32, seat: VEHICLE_SEATS.truck as [number, number, number] }),
    boat: {
      medium: "water" as const,
      lengthMilli: 6000,
      widthMilli: 2400,
      heightMilli: 1600,
      health: 250,
      topMilliPerSecond: 14_000,
      reverseMilliPerSecond: 4000,
      accelMilliPerSecond2: 4000,
      brakeMilliPerSecond2: 6000,
      turnStepsPerSecond: 640,
      turnSpeedMilliPerSecond: 4000,
      ramMass: 14,
      roughPermille: 1000,
      climbPermille: 0,
      seatForwardMilli: VEHICLE_SEATS.boat[0],
      seatLeftMilli: VEHICLE_SEATS.boat[1],
      seatUpMilli: VEHICLE_SEATS.boat[2],
    },
  }),
  dragMilliPerSecond2: 5400,
  stepMilli: 450,
  maxSlopePermille: 700,
  wadeDepthMilli: 900,
  boatDepthMilli: 500,
  pavedGround: null,
  boostTopPermille: 1000,
  boostAccelPermille: 1000,
  handbrakeTurnPermille: 1600,
  handbrakeMilliPerSecond2: 9000,
  slideTurnStepsPerSecond: 12_000,
  steerRatePermille: 0,
  topTurnPermille: 1000,
  enterReachMilli: 1300,
  enterRiseMilli: 1000,
  boatEnterRiseMilli: 1800,
  crashMinMilliPerSecond: 3900,
  crashScale: 4800,
  wallRamMass: 16,
});

/* ------------------------------------------------------------------ headings */

/** Every heading's direction, each worked out the first time it's asked for. */
const DIRECTIONS: (readonly [number, number] | undefined)[] = new Array(VEHICLE_HEADING_STEPS).fill(undefined);

/**
 * The direction of heading h (any integer, wrapped), length about 4096: AIM_VECTORS interpolated
 * to the sixteenth step. Each heading has one pair, shared by every call.
 */
export function headingVector(heading: number): readonly [number, number] {
  const sub = ((heading % VEHICLE_HEADING_STEPS) + VEHICLE_HEADING_STEPS) % VEHICLE_HEADING_STEPS;
  const known = DIRECTIONS[sub];
  if (known) return known;
  const step = sub >> 4;
  const frac = sub & 15;
  const [ax, az] = AIM_VECTORS[step]!;
  const [bx, bz] = AIM_VECTORS[(step + 1) % AIM_STEPS]!;
  const pair: readonly [number, number] = Object.freeze([ax + floorDiv((bx - ax) * frac, 16), az + floorDiv((bz - az) * frac, 16)] as const);
  // (Only whole headings have a place in the table.)
  if (Number.isInteger(sub)) DIRECTIONS[sub] = pair;
  return pair;
}

/** The heading pointing along (dx, dz) (0 for none): the nearest AIM step, then the sub-step at the smallest angle. */
export function headingToward(dx: number, dz: number): number {
  if (dx === 0 && dz === 0) return 0;
  const bestStep = aimToward(dx, dz);
  let best = -1;
  let bestCross = 0;
  for (let off = -24; off <= 24; off += 1) {
    const h = (bestStep * 16 + off + VEHICLE_HEADING_STEPS) % VEHICLE_HEADING_STEPS;
    const dir = headingVector(h);
    if (dir[0] * dx + dir[1] * dz <= 0) continue;
    const cross = Math.abs(dir[0] * dz - dir[1] * dx);
    if (best < 0 || cross < bestCross || (cross === bestCross && h < best)) {
      best = h;
      bestCross = cross;
    }
  }
  return best;
}

/** The aim step (256 a turn) nearest a heading: a driver looks along its vehicle. */
export function headingAimStep(heading: number): number {
  return ((((heading + 8) >> 4) % AIM_STEPS) + AIM_STEPS) % AIM_STEPS;
}

/** A heading wrapped into 0..VEHICLE_HEADING_STEPS - 1. */
function wrapHeading(heading: number): number {
  return ((heading % VEHICLE_HEADING_STEPS) + VEHICLE_HEADING_STEPS) % VEHICLE_HEADING_STEPS;
}

/** The turn from heading a to heading b, -2048..2047. */
export function headingDiff(a: number, b: number): number {
  return wrapHeading(b - a + VEHICLE_HEADING_STEPS / 2) - VEHICLE_HEADING_STEPS / 2;
}

/* ------------------------------------------------------------------ kinds and shapes */

/** A kind's rules with its capsule: radiusMilli (half its width) and spineMilli (how far the spine runs each way from the centre). */
export interface VehicleSpec extends VehicleKindRules {
  kind: VehicleKind;
  radiusMilli: number;
  spineMilli: number;
}

const specCache = new WeakMap<object, Map<VehicleKind, VehicleSpec>>();

/** A kind's rules with its capsule: radius = width / 2, spine = length / 2 - radius (at least 0). */
export function vehicleSpec(rules: Readonly<VehicleRules>, kind: VehicleKind): VehicleSpec {
  let byKind = specCache.get(rules.kinds);
  if (!byKind) {
    byKind = new Map();
    specCache.set(rules.kinds, byKind);
  }
  let spec = byKind.get(kind);
  if (!spec) {
    const k = rules.kinds[kind];
    if (!k) throw new Error(`open-world vehicles: no kind ${kind}`);
    const radiusMilli = floorDiv(k.widthMilli, 2);
    spec = { ...k, kind, radiusMilli, spineMilli: Math.max(0, floorDiv(k.lengthMilli, 2) - radiusMilli) };
    byKind.set(kind, spec);
  }
  return spec;
}

/** A vehicle's collision shape: a capsule centred at (x, z), its spine along (hx, hz) (length about 4096) from -spine to +spine mm, radius `radius`; `height` tall from y. */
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

/** What the engine moves: a vehicle's kind and pose, its speed and its last steer. */
export interface VehicleBody {
  kind: VehicleKind;
  /** Its centre (mm); y is the ground under it (a boat: the water's surface). */
  x: number;
  y: number;
  z: number;
  /** 0..VEHICLE_HEADING_STEPS - 1 (0 faces +z; a right turn lowers it). */
  heading: number;
  /** mm/s along the heading: + forward, - reverse. */
  speed: number;
  /** The last steer it was given, -stickMax..stickMax (+ right), for the wheels; 0 with nobody in it. */
  steer: number;
}

function shapeAt(spec: VehicleSpec, x: number, y: number, z: number, heading: number): VehicleShape {
  const dir = headingVector(heading);
  return { x, y, z, hx: dir[0], hz: dir[1], radius: spec.radiusMilli, spine: spec.spineMilli, height: spec.heightMilli };
}

/** A vehicle's shape where it is now. */
export function vehicleShape(rules: Readonly<VehicleRules>, v: Pick<VehicleBody, "kind" | "x" | "y" | "z" | "heading">): VehicleShape {
  return shapeAt(vehicleSpec(rules, v.kind), v.x, v.y, v.z, v.heading);
}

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

/** How far (x, z) is outside a shape's rim (negative inside it), mm. */
export function rimDistance(s: VehicleShape, x: number, z: number): number {
  return isqrt(spineDistance2(s, x, z)) - s.radius;
}

/** The furthest a point of a shape lies from its centre. */
function shapeReach(s: VehicleShape): number {
  return s.spine + s.radius;
}

/** Whether two shapes overlap in height. */
function shapesLevel(a: VehicleShape, b: VehicleShape): boolean {
  return a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Whether something standing at height y is level with a shape (its base within the shape's height, either way). */
export function levelWith(s: VehicleShape, y: number, height: number): boolean {
  return y < s.y + s.height && y + height > s.y;
}

/** The closest points of two shapes' spines (a's, then b's) and the squared distance between them. */
export interface SpineGap {
  d2: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

function divRound(a: number, b: number): number {
  return b < 0 ? roundDiv(-a, -b) : roundDiv(a, b);
}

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

const nearScratch: number[] = [0, 0];

/** The gap between two shapes' spines (their capsules overlap when d2 < (a.radius + b.radius)²). */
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
    segmentNearest(px, pz, s0x, s0z, s1x, s1z, nearScratch);
    const dx = nearScratch[0]! - px;
    const dz = nearScratch[1]! - pz;
    const d2 = dx * dx + dz * dz;
    if (best && d2 >= best.d2) return;
    best = pOnA ? { d2, ax: px, az: pz, bx: nearScratch[0]!, bz: nearScratch[1]! } : { d2, ax: nearScratch[0]!, az: nearScratch[1]!, bx: px, bz: pz };
  };
  consider(a0x, a0z, b0x, b0z, b1x, b1z, true);
  consider(a1x, a1z, b0x, b0z, b1x, b1z, true);
  consider(b0x, b0z, a0x, a0z, a1x, a1z, false);
  consider(b1x, b1z, a0x, a0z, a1x, a1z, false);
  return best!;
}

/** Disc centres along a shape's spine, no more than `spacing` apart, back to front, as (x, z) pairs into `out` (cleared). */
export function vehicleDiscs(s: VehicleShape, spacing: number, out: number[] = []): number[] {
  out.length = 0;
  const n = s.spine === 0 ? 0 : Math.ceil((2 * s.spine) / Math.max(1, spacing));
  for (let k = 0; k <= n; k += 1) {
    const t = n === 0 ? 0 : -s.spine + floorDiv(2 * s.spine * k, n);
    out.push(s.x + roundDiv(s.hx * t, 4096), s.z + roundDiv(s.hz * t, 4096));
  }
  return out;
}

/* ------------------------------------------------------------------ throttle, steering, grip */

/** One tick's controls, at the world's stick scale: throttle + forward / - brake then reverse, steer + right. */
export interface VehicleControls {
  throttle: number;
  steer: number;
  boost: boolean;
  handbrake: boolean;
}

/** A per-second rate as a per-tick step (at least 1 when the rate isn't 0). */
function perTick(rate: number, hz: number): number {
  return rate === 0 ? 0 : Math.max(1, roundDiv(rate, hz));
}

/**
 * The speed after one tick (mm/s): `controls` null is nobody in it (it brakes). `topPermille` is
 * the ground's share of the top speed (vehicleTopPermille). See the module comment.
 */
function vehicleSpeedStep(rules: Readonly<VehicleRules>, spec: VehicleKindRules, speed: number, controls: VehicleControls | null, hz: number, stickMax: number, topPermille = 1000): number {
  const toward0 = (rate: number): number => (speed > 0 ? Math.max(0, speed - rate) : Math.min(0, speed + rate)) + 0;
  if (!controls) return toward0(perTick(spec.brakeMilliPerSecond2, hz));
  if (controls.handbrake) return toward0(perTick(rules.handbrakeMilliPerSecond2, hz));
  const drag = perTick(rules.dragMilliPerSecond2, hz);
  const throttle = controls.throttle;
  if (throttle === 0) return toward0(drag);
  const brake = perTick(spec.brakeMilliPerSecond2, hz);
  const boost = controls.boost && throttle > 0;
  const accel = perTick(boost ? roundDiv(spec.accelMilliPerSecond2 * rules.boostAccelPermille, 1000) : spec.accelMilliPerSecond2, hz);
  const share = Math.min(stickMax, Math.abs(throttle));
  if (throttle > 0) {
    if (speed < 0) return Math.min(0, speed + brake) + 0;
    const top = roundDiv(roundDiv(spec.topMilliPerSecond * (boost ? rules.boostTopPermille : 1000), 1000) * topPermille, 1000);
    const target = roundDiv(top * share, stickMax);
    return (speed < target ? Math.min(target, speed + accel) : Math.max(target, speed - drag)) + 0;
  }
  if (speed > 0) return Math.max(0, speed - brake) + 0;
  const target = -roundDiv(roundDiv(spec.reverseMilliPerSecond * topPermille, 1000) * share, stickMax);
  return (speed > target ? Math.max(target, speed - accel) : Math.min(target, speed + drag)) + 0;
}

/**
 * The heading change in one tick for a steer (+ right) at a speed: full steer turns
 * turnStepsPerSecond at turnSpeedMilliPerSecond, proportionally less when slower (none at a
 * standstill), falling off to topTurnPermille of it at top speed; the handbrake turns
 * handbrakeTurnPermille as much. See the module comment.
 */
export function vehicleTurnStep(rules: Readonly<VehicleRules>, spec: VehicleKindRules, speed: number, steer: number, handbrake: boolean, hz: number, stickMax: number): number {
  if (speed === 0 || steer === 0) return 0;
  const at = spec.turnSpeedMilliPerSecond;
  const abs = Math.abs(speed);
  const pace = Math.min(abs, at);
  let share = handbrake ? rules.handbrakeTurnPermille : 1000;
  const span = spec.topMilliPerSecond - at;
  if (abs > at && span > 0 && rules.topTurnPermille !== 1000) share = roundDiv(share * (1000 - roundDiv((1000 - rules.topTurnPermille) * Math.min(abs - at, span), span)), 1000);
  const turn = roundDiv(spec.turnStepsPerSecond * Math.max(-stickMax, Math.min(stickMax, steer)) * pace * share, stickMax * at * hz * 1000);
  return (speed > 0 ? -turn : turn) + 0;
}

/** The wheels' steer after one tick toward the stick's (rules.steerRatePermille full locks a second; at once when 0). */
function steerToward(rules: Readonly<VehicleRules>, from: number, to: number, hz: number, stickMax: number): number {
  const want = Math.max(-stickMax, Math.min(stickMax, to)) + 0;
  if (rules.steerRatePermille <= 0) return want;
  const rate = perTick(roundDiv(stickMax * rules.steerRatePermille, 1000), hz);
  return (from < want ? Math.min(want, from + rate) : Math.max(want, from - rate)) + 0;
}

/**
 * The share of its top speed (permille) the ground lets a vehicle of `spec` at (x, z) facing
 * `heading` reach going the way `speed` points: roughPermille off paved ground (the ground class
 * under its centre), less climbPermille for each 10% of grade uphill (the terrain under its front
 * and back tips; a boat's water is level). Never under 250.
 */
export function vehicleTopPermille(world: OpenWorld, rules: Readonly<VehicleRules>, spec: VehicleSpec, x: number, z: number, heading: number, speed: number): number {
  if (spec.medium === "water") return 1000;
  const f = world.field;
  let share = 1000;
  if (rules.pavedGround !== null && !rules.pavedGround.includes(groundAt(f, x, z))) share = spec.roughPermille;
  if (spec.climbPermille > 0) {
    const dir = headingVector(heading);
    const reach = spec.spineMilli + spec.radiusMilli;
    const fx = x + roundDiv(dir[0] * reach, 4096);
    const fz = z + roundDiv(dir[1] * reach, 4096);
    const bx = x - roundDiv(dir[0] * reach, 4096);
    const bz = z - roundDiv(dir[1] * reach, 4096);
    const rise = (heightAt(f, fx, fz) - heightAt(f, bx, bz)) * (speed < 0 ? -1 : 1);
    if (rise > 0) share -= floorDiv(floorDiv(rise * 1000, 2 * reach) * spec.climbPermille, 100);
  }
  return Math.max(250, share);
}

/* ------------------------------------------------------------------ ground */

/** Why a vehicle can't be somewhere: a solid (its index), the deck there, or the terrain or water. */
export interface VehicleProbe {
  solid: number;
  deck: boolean;
  terrain: boolean;
}

function newVehicleProbe(): VehicleProbe {
  return { solid: -1, deck: false, terrain: false };
}

const groundDiscs: number[] = [];
const scratchProbe = newVehicleProbe();

function badLand(world: OpenWorld, rules: Readonly<VehicleRules>, x: number, z: number): boolean {
  const f = world.field;
  return world.waterMilli - heightAt(f, x, z) > rules.wadeDepthMilli || slopeAt(f, x, z) > rules.maxSlopePermille;
}

function badWater(world: OpenWorld, rules: Readonly<VehicleRules>, x: number, z: number): boolean {
  return world.waterMilli - heightAt(world.field, x, z) < rules.boatDepthMilli;
}

/**
 * The height a vehicle of `kind` centred at (x, z) facing `heading` sits at, coming from height
 * `fromY`, or null where it can't be (the module comment's land and water rules); `lead` +1
 * moving forward, -1 in reverse, 0 none: that end's tip is checked too. `probe` says why not.
 */
export function vehicleGround(
  world: OpenWorld,
  rules: Readonly<VehicleRules>,
  kind: VehicleKind,
  x: number,
  z: number,
  heading: number,
  fromY: number,
  lead: number,
  probe: VehicleProbe = scratchProbe,
): number | null {
  probe.solid = -1;
  probe.deck = false;
  probe.terrain = false;
  const spec = vehicleSpec(rules, kind);
  const radius = spec.radiusMilli;
  const f = world.field;
  const cs = world.colliders;
  const water = spec.medium === "water";
  const bad = water ? badWater : badLand;
  if (!inside(f, x, z)) {
    probe.terrain = true;
    return null;
  }
  const y = water ? world.waterMilli : heightAt(f, x, z);
  if (!water && Math.abs(y - fromY) > rules.stepMilli) {
    probe.terrain = true;
    return null;
  }
  const s = shapeAt(spec, x, y, z, heading);
  vehicleDiscs(s, radius, groundDiscs);
  for (let k = 0; k < groundDiscs.length; k += 2) {
    const cx = groundDiscs[k]!;
    const cz = groundDiscs[k + 1]!;
    if (!inside(f, cx - radius, cz - radius) || !inside(f, cx + radius, cz + radius) || bad(world, rules, cx, cz)) {
      probe.terrain = true;
      return null;
    }
  }
  if (lead !== 0) {
    const reach = (lead > 0 ? 1 : -1) * (spec.spineMilli + radius);
    if (bad(world, rules, x + roundDiv(s.hx * reach, 4096), z + roundDiv(s.hz * reach, 4096))) {
      probe.terrain = true;
      return null;
    }
  }
  for (let k = 0; k < groundDiscs.length; k += 2) {
    const cx = groundDiscs[k]!;
    const cz = groundDiscs[k + 1]!;
    if (deckNear(cs, cx, cz, radius)) {
      probe.deck = true;
      return null;
    }
    // A disc's span from the lower of the centre's and its own ground: low things on a slope still stop it.
    const lo = water ? y : Math.min(y, heightAt(f, cx, cz));
    const solid = blockerAt(cs, cx, cz, radius, lo, y + spec.heightMilli, FLAG.move);
    if (solid >= 0) {
      probe.solid = solid;
      return null;
    }
  }
  return y;
}

/* ------------------------------------------------------------------ moving */

/** What a moving vehicle must keep out of besides the world: the other vehicles, and anything the caller adds (a body). */
export interface VehicleContext {
  /** Every vehicle's shape where it is, by index (null for one that isn't there). */
  shapes: readonly (VehicleShape | null)[];
  /** The index of the one moving (skipped). */
  self: number;
  /** True when something else blocks the move from `prev` to `next`. */
  blocks?: (next: VehicleShape, prev: VehicleShape) => boolean;
}

/** What stopped (or slowed) a vehicle this tick. */
export interface VehicleHit {
  /** The speed it lost into what it hit (mm/s, the part across it when it slid); 0 when nothing did. */
  impact: number;
  /** The solid it hit (an index into world.colliders.solids), or -1. */
  solid: number;
  /** The vehicle it hit (an index into context.shapes), or -1. */
  vehicle: number;
  /** The ground or the water stopped it (a cliff, deep water, a boat at the shore). */
  terrain: boolean;
  /** Something the context's `blocks` reported. */
  other: boolean;
  /** It slid along what it hit rather than stopping. */
  slid: boolean;
}

/** The vehicle (an index, not ctx.self) that moving from `prev` to `next` would drive into: overlapping it and nearer than before. */
function vehicleInWay(ctx: VehicleContext, next: VehicleShape, prev: VehicleShape): number {
  for (let j = 0; j < ctx.shapes.length; j += 1) {
    if (j === ctx.self) continue;
    const c = ctx.shapes[j];
    if (!c || !shapesLevel(next, c)) continue;
    const bound = shapeReach(next) + shapeReach(c);
    if (Math.abs(next.x - c.x) >= bound || Math.abs(next.z - c.z) >= bound) continue;
    const reach = next.radius + c.radius;
    const d2 = vehicleGap(next, c).d2;
    if (d2 < reach * reach && d2 < vehicleGap(prev, c).d2) return j;
  }
  return -1;
}

/** The parts of a blocked move tried last, so it stops flush against what it hit. */
const MOVE_PARTS = [2, 4, 8];

const moveProbe = newVehicleProbe();

/**
 * One tick of a vehicle (mutates it): `controls` null is nobody in it. Its speed (the ground's
 * grip and grade), its turn, then the move (see the module comment), against the world and
 * `ctx`. Returns what it hit.
 */
export function stepVehicle(world: OpenWorld, rules: Readonly<VehicleRules>, v: VehicleBody, controls: VehicleControls | null, ctx: VehicleContext): VehicleHit {
  const hit: VehicleHit = { impact: 0, solid: -1, vehicle: -1, terrain: false, other: false, slid: false };
  const spec = vehicleSpec(rules, v.kind);
  const hz = world.rules.tickHz;
  const stickMax = world.rules.stickMax;
  v.steer = controls ? steerToward(rules, v.steer, controls.steer, hz, stickMax) : 0;
  const top = vehicleTopPermille(world, rules, spec, v.x, v.z, v.heading, controls && controls.throttle < 0 && v.speed <= 0 ? -1 : v.speed);
  v.speed = vehicleSpeedStep(rules, spec, v.speed, controls, hz, stickMax, top);
  if (v.speed === 0) return hit;
  const heading = wrapHeading(v.heading + vehicleTurnStep(rules, spec, v.speed, v.steer, controls?.handbrake === true, hz, stickMax));
  moveVehicle(world, rules, spec, v, heading, ctx, hit);
  return hit;
}

function moveVehicle(world: OpenWorld, rules: Readonly<VehicleRules>, spec: VehicleSpec, v: VehicleBody, heading: number, ctx: VehicleContext, hit: VehicleHit): void {
  const hz = world.rules.tickHz;
  const prev = shapeAt(spec, v.x, v.y, v.z, v.heading);
  const lead = v.speed > 0 ? 1 : -1;
  let first = true;
  /** Moves the vehicle by (mx, mz) facing h if it fits; the first failure says what it hit. */
  const tryMove = (h: number, mx: number, mz: number): boolean => {
    if (mx === 0 && mz === 0 && h === v.heading) return false;
    const x = v.x + mx;
    const z = v.z + mz;
    const y = vehicleGround(world, rules, v.kind, x, z, h, v.y, lead, moveProbe);
    let ok = y !== null;
    let other = -1;
    let blockedByOther = false;
    if (ok) {
      const next = shapeAt(spec, x, y!, z, h);
      other = vehicleInWay(ctx, next, prev);
      if (other >= 0) ok = false;
      else if (ctx.blocks?.(next, prev)) {
        ok = false;
        blockedByOther = true;
      }
    }
    if (!ok) {
      if (first) {
        first = false;
        hit.solid = y === null ? moveProbe.solid : -1;
        hit.terrain = y === null && moveProbe.solid < 0;
        hit.vehicle = other;
        hit.other = blockedByOther;
      }
      return false;
    }
    v.x = x;
    v.z = z;
    v.y = y!;
    v.heading = h;
    return true;
  };
  const step = (h: number, part: number): [number, number] => {
    const dir = headingVector(h);
    return [roundDiv(roundDiv(dir[0] * v.speed, 4096 * hz), part) + 0, roundDiv(roundDiv(dir[1] * v.speed, 4096 * hz), part) + 0];
  };
  // The whole move with the turn, then without it (it runs on along a wall it steers into).
  const headings = heading === v.heading ? [heading] : [heading, v.heading];
  for (const h of headings) {
    const [mx, mz] = step(h, 1);
    if (tryMove(h, mx, mz)) {
      if (!first) {
        // It got there without the turn: nothing it hit cost it speed.
        hit.solid = -1;
        hit.vehicle = -1;
        hit.terrain = false;
        hit.other = false;
      }
      return;
    }
  }
  // Slide: the move's larger axis part, then the smaller, turning toward the slide.
  const [mx, mz] = step(v.heading, 1);
  const full = isqrt(mx * mx + mz * mz);
  const speed = v.speed;
  const parts: [number, number][] = Math.abs(mx) >= Math.abs(mz) ? [[mx, 0], [0, mz]] : [[0, mz], [mx, 0]];
  const slideTurn = perTick(rules.slideTurnStepsPerSecond, hz);
  for (const [cx, cz] of parts) {
    if (cx === 0 && cz === 0) continue;
    const along = Math.abs(cx + cz);
    const sign = speed > 0 ? 1 : -1;
    const toward = headingToward(sign * cx, sign * cz);
    const turn = Math.max(-slideTurn, Math.min(slideTurn, headingDiff(v.heading, toward)));
    const tries = turn === 0 ? [v.heading] : [wrapHeading(v.heading + turn), v.heading];
    for (const h of tries) {
      if (!tryMove(h, cx, cz)) continue;
      const kept = full === 0 ? 0 : roundDiv(Math.abs(speed) * along, full);
      v.speed = sign * kept + 0;
      hit.impact = isqrt(Math.max(0, speed * speed - kept * kept));
      hit.slid = true;
      return;
    }
  }
  // Stop flush: a half, a quarter, an eighth of the move.
  for (const part of MOVE_PARTS) {
    for (const h of headings) {
      const [px, pz] = step(h, part);
      if (tryMove(h, px, pz)) {
        hit.impact = Math.abs(speed);
        v.speed = 0;
        return;
      }
    }
  }
  hit.impact = Math.abs(speed);
  v.speed = 0;
}

/** The damage a crash at `impact` mm/s does to a vehicle hit by something of `mass`. */
export function crashDamage(rules: Readonly<VehicleRules>, impact: number, mass: number): number {
  return impact <= rules.crashMinMilliPerSecond ? 0 : floorDiv((impact - rules.crashMinMilliPerSecond) * mass, rules.crashScale);
}

/* ------------------------------------------------------------------ getting in and out */

/**
 * How a vehicle sits on the terrain, for drawing it: the rise from its back tip to its front tip
 * and from its right side to its left (mm; 0 for a boat). pitch = atan2(rise, length), roll =
 * atan2(leftRise, width).
 */
export function vehicleAttitude(world: OpenWorld, rules: Readonly<VehicleRules>, v: Pick<VehicleBody, "kind" | "x" | "z" | "heading">): { rise: number; leftRise: number } {
  const spec = vehicleSpec(rules, v.kind);
  if (spec.medium === "water") return { rise: 0, leftRise: 0 };
  const f = world.field;
  const [hx, hz] = headingVector(v.heading);
  const [lx, lz] = headingVector(v.heading + VEHICLE_HEADING_STEPS / 4);
  const reach = spec.spineMilli + spec.radiusMilli;
  const r = spec.radiusMilli;
  const at = (ax: number, az: number, d: number): number => heightAt(f, v.x + roundDiv(ax * d, 4096), v.z + roundDiv(az * d, 4096));
  return { rise: at(hx, hz, reach) - at(hx, hz, -reach), leftRise: at(lx, lz, r) - at(lx, lz, -r) };
}

/**
 * The ways out of a vehicle, in order, in its own frame: [along its spine (-1 its back end, 0
 * its middle, +1 its front end), across (+1 its left, -1 its right)]: its left (the driver's
 * side), its right, behind, ahead, then the diagonals.
 */
const EXIT_WAYS: readonly (readonly [number, number])[] = [
  [0, 1],
  [0, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [-1, -1],
  [1, 1],
  [1, -1],
];

/** Where a body gets out, and what it lands on. */
export interface ExitSpot {
  x: number;
  y: number;
  z: number;
  /** land, wade or deck; swim: out of a boat into deep water. */
  footing: "land" | "wade" | "deck" | "swim";
}

/** Whether a body standing at height y can go straight from a to b with no movement solid in its way (a sample every walkStepMilli). */
function lineClear(world: OpenWorld, ax: number, az: number, bx: number, bz: number, y: number): boolean {
  const r = world.rules;
  const dx = bx - ax;
  const dz = bz - az;
  const steps = Math.max(1, Math.ceil(isqrt(dx * dx + dz * dz) / r.walkStepMilli));
  for (let i = 1; i <= steps; i += 1) {
    if (blockerAt(world.colliders, ax + floorDiv(dx * i, steps), az + floorDiv(dz * i, steps), r.bodyRadiusMilli - 1, y, y + r.bodyHeightMilli, FLAG.move) >= 0) return false;
  }
  return true;
}

/**
 * Where a driver gets out of vehicle `ctx.self`: the first
 * of EXIT_WAYS a body's room off the vehicle's rim (its side, an end, or an end's corner) with
 * footing there (land, shallows or a deck) within the vehicle's enter rise of its height,
 * outside every other vehicle, and a clear line from the vehicle's centre (a car: a walkable one).
 * A boat tries further out too (to reach a pier or the shore), then puts the driver in the water
 * beside it. `thrown` (a wreck) tries two and three times as far. Null when there's no way out.
 */
export function vehicleExitSpot(world: OpenWorld, rules: Readonly<VehicleRules>, v: Pick<VehicleBody, "kind" | "x" | "y" | "z" | "heading">, ctx: VehicleContext, thrown = false): ExitSpot | null {
  const wr = world.rules;
  const spec = vehicleSpec(rules, v.kind);
  const s = shapeAt(spec, v.x, v.y, v.z, v.heading);
  const boat = spec.medium === "water";
  const rise = boat ? rules.boatEnterRiseMilli : rules.enterRiseMilli;
  const [lx, lz] = headingVector(v.heading + VEHICLE_HEADING_STEPS / 4);
  const near = s.radius + wr.bodyRadiusMilli + 150;
  const distances = thrown ? [near, 2 * near, 3 * near] : boat ? [near, near + 1000] : [near];
  const reach = wr.bodyRadiusMilli;
  const inOther = (x: number, z: number, y: number): boolean => {
    for (let j = 0; j < ctx.shapes.length; j += 1) {
      const c = ctx.shapes[j];
      if (j === ctx.self || !c || !levelWith(c, y, wr.bodyHeightMilli)) continue;
      const r = c.radius + reach;
      if (spineDistance2(c, x, z) < r * r) return true;
    }
    return false;
  };
  const spots = (fn: (x: number, z: number) => ExitSpot | null): ExitSpot | null => {
    for (const distance of distances) {
      const diagonal = roundDiv(distance * 2896, 4096);
      for (const [end, side] of EXIT_WAYS) {
        const off = end !== 0 && side !== 0 ? diagonal : distance;
        const along = end * (s.spine + (side === 0 ? distance : diagonal));
        const across = side * off;
        const x = v.x + roundDiv(s.hx * along + lx * across, 4096);
        const z = v.z + roundDiv(s.hz * along + lz * across, 4096);
        if (!inside(world.field, x, z)) continue;
        const spot = fn(x, z);
        if (spot) return spot;
      }
    }
    return null;
  };
  const onFoot = (x: number, z: number): ExitSpot | null => {
    const footing = groundFooting(world, x, z);
    if (footing === FOOTING.none) return null;
    const y = standY(world, x, z);
    if (Math.abs(y - v.y) > rise || inOther(x, z, y)) return null;
    if (boat ? !lineClear(world, v.x, v.z, x, z, Math.max(y, v.y)) : !clearWalkFrom(world, v.x, v.z, x, z)) return null;
    return { x, y, z, footing: footing === FOOTING.deck ? "deck" : footing === FOOTING.wade ? "wade" : "land" };
  };
  const found = spots(onFoot);
  if (found || !boat) return found;
  return spots((x, z) => {
    if (!swimAt(world, x, z)) return null;
    const y = swimY(world, x, z);
    if (inOther(x, z, y) || !lineClear(world, v.x, v.z, x, z, y)) return null;
    return { x, y, z, footing: "swim" };
  });
}

/** A car's way out: footing every walkStepMilli from its centre to the spot, never more than a step up or down (footing.ts clearWalk, but the car's own footprint may be in shallow water). */
function clearWalkFrom(world: OpenWorld, ax: number, az: number, bx: number, bz: number): boolean {
  const r = world.rules;
  const dx = bx - ax;
  const dz = bz - az;
  const steps = Math.max(1, Math.ceil(isqrt(dx * dx + dz * dz) / r.walkStepMilli));
  let last = standY(world, ax, az);
  for (let i = 1; i <= steps; i += 1) {
    const px = ax + floorDiv(dx * i, steps);
    const pz = az + floorDiv(dz * i, steps);
    if (groundFooting(world, px, pz) === FOOTING.none) return false;
    const y = standY(world, px, pz);
    if (y - last > r.stepUpMilli || last - y > r.stepUpMilli) return false;
    last = y;
  }
  return true;
}
