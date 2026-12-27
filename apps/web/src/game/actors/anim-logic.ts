/**
 * Pure presentation logic for the battle characters: which body pose to play, how fast,
 * how to blend, where a knocked-down agent is while it falls, and how agents sharing a
 * node fan out. No React and no three.js, so anim-logic.test.mts can cover it.
 */
import { ARENA_LAYOUT, type NodeId } from "@lofi/game-core";
import type { ActorMotion, WorldVec3 } from "../contracts";
import { nodeToWorld, simMetresToWorld, wrapAngle } from "../world/coords";
import {
  AIR_HEIGHT,
  BACKPEDAL_ENTER,
  BACKPEDAL_EXIT,
  CLIMB_SPEED,
  FALL_HOP_HEIGHT,
  FIRE_KICK_ATTACK,
  FIRE_KICK_SECONDS,
  FALL_SLIDE_SECONDS,
  GET_UP_DELAY,
  HOP_HEIGHT,
  HOP_SECONDS,
  LEVEL_SPEED,
  POP_SECONDS,
  RUN_CLIP_SPEED,
  RUN_TIME_SCALE_MAX,
  RUN_TIME_SCALE_MIN,
  STANCE_MOVING_SPEED,
  TIME_SCALES,
  TWIST_MAX,
} from "./tuning";

/** A full-body state. Overlays (pickup scoop, ramp hop) blend on top of these. */
export type BasePose =
  | "idle"
  | "run"
  | "carryIdle"
  | "carryRun"
  | "deposit"
  | "hit"
  | "fall"
  | "victory"
  | "defeat"
  /** In the air, going up (the jump clip's take-off and rise)... */
  | "jumpRise"
  /** ...and coming down (its hang and drop, held until the landing). */
  | "jumpFall";

/** Where a jump is (see airPhase). */
export type AirPhase = "rise" | "fall";

export interface PoseInput {
  motion: ActorMotion;
  carrying: number;
  stunned: boolean;
  knocked: boolean;
  recovering: boolean;
  /** Seconds since `recovering` turned on (ignored when not recovering). */
  recoveringFor: number;
  /**
   * The sim has finished. Its counters freeze, so a stun or recovery that was running at
   * the final tick would otherwise hold for the whole outro.
   */
  finished: boolean;
  /** In the air (a jump or a drop), or null/absent on the ground. */
  air?: AirPhase | null;
}

/**
 * Priority: the end-of-match motion, then the knockdown (the fall, then lying at the
 * landing node until GET_UP_DELAY), then a stun, then what the agent is doing.
 */
export function chooseBasePose(input: PoseInput): BasePose {
  if (input.finished) {
    if (input.motion === "victory" || input.motion === "defeat") return input.motion;
    return input.carrying > 0 ? "carryIdle" : "idle";
  }
  if (input.knocked) return "fall";
  if (input.recovering && input.recoveringFor < GET_UP_DELAY) return "fall";
  if (input.stunned) return "hit";
  if (input.air) return input.air === "rise" ? "jumpRise" : "jumpFall";
  switch (input.motion) {
    case "victory":
    case "defeat":
    case "deposit":
      return input.motion;
    case "run":
      return input.carrying > 0 ? "carryRun" : "run";
    case "idle":
    default:
      return input.carrying > 0 ? "carryIdle" : "idle";
  }
}

/** How long a calm pose must persist before it replaces running or depositing (s). */
const POSE_HOLD_SECONDS = 0.15;

/**
 * Keeps the active pose through one-tick lulls: the sim stops an agent for a tick between
 * path legs, and depositTicks resets to 0 for a tick between two cells. Without this the
 * body would flicker to idle and restart its clip. `calmFor` is how long the raw pose has
 * been idle or carryIdle.
 */
export function stabilizePose(previous: BasePose | null, next: BasePose, calmFor: number): BasePose {
  const calm = next === "idle" || next === "carryIdle";
  if (!calm || calmFor >= POSE_HOLD_SECONDS) return next;
  if (previous === "deposit") return "deposit";
  if (previous === "run" || previous === "carryRun") return next === "carryIdle" ? "carryRun" : "run";
  return next;
}

/** Run-clip playback speed for a ground speed in m/s. */
export function runTimeScale(speed: number): number {
  if (!(speed > 0)) return 1;
  return Math.min(RUN_TIME_SCALE_MAX, Math.max(RUN_TIME_SCALE_MIN, speed / RUN_CLIP_SPEED));
}

/** Playback speed for a pose; run poses follow the ground speed. */
export function poseTimeScale(pose: BasePose, speed: number): number {
  switch (pose) {
    case "run":
    case "carryRun":
      return runTimeScale(speed);
    case "deposit":
      return TIME_SCALES.deposit;
    case "hit":
      return TIME_SCALES.hit;
    case "fall":
      return TIME_SCALES.fall;
    case "victory":
      return TIME_SCALES.victory;
    case "defeat":
      return TIME_SCALES.defeat;
    case "jumpRise":
      return TIME_SCALES.jumpRise;
    case "jumpFall":
      return TIME_SCALES.jumpFall;
    default:
      return 1;
  }
}

/** Crossfade length (s) between two poses. Impacts cut in fast; getting up is slow. */
export function fadeFor(from: BasePose | null, to: BasePose): number {
  if (from === null) return 0;
  if (to === "hit") return 0.06;
  // Take-off is snappy; the rise flows into the drop.
  if (to === "jumpRise") return 0.06;
  if (to === "jumpFall") return 0.12;
  // Touching down hands over quickly (the land overlay covers the seam).
  if (from === "jumpRise" || from === "jumpFall") return 0.1;
  if (to === "fall") return 0.08;
  if (from === "fall") return 0.45;
  if (to === "victory" || to === "defeat") return 0.3;
  if (from === "hit") return 0.15;
  return 0.18;
}

/* ---------------------------------------------------- the driven stance */

/** How the driven character stands: where its legs face, how its chest twists to the aim. */
export interface Stance {
  /** World yaw for the body (legs and hips), `facing`'s convention. */
  bodyYaw: number;
  /** Upper-body twist toward the aim, radians (+ turns left, like yaw), within ±TWIST_MAX. */
  twist: number;
  /** Back-pedalling: the legs run backwards (the run clip in reverse) while it faces the aim. */
  reverse: boolean;
}

/**
 * The driven character's stance, third-person shooter style: it faces its aim. Standing,
 * the whole body turns to the aim. Running, the legs follow the run and the chest twists
 * toward the aim (up to TWIST_MAX); past that, the body turns too, so a strafe reads as a
 * sideways run with the chest on target. Moving away from the aim (more than
 * BACKPEDAL_ENTER off it) it back-pedals: it faces the aim and runs backwards, until the
 * move comes back within BACKPEDAL_EXIT (hysteresis, so a diagonal doesn't flicker).
 * `moveYaw` is the heading (ActorFrame.facing), `speed` the ground speed in m/s.
 */
export function combatStance(moveYaw: number, aimYaw: number, speed: number, wasReverse: boolean, out: Stance): Stance {
  if (!(speed > STANCE_MOVING_SPEED)) {
    out.bodyYaw = wrapAngle(aimYaw);
    out.twist = 0;
    out.reverse = false;
    return out;
  }
  const off = Math.abs(wrapAngle(aimYaw - moveYaw));
  const reverse = wasReverse ? off > BACKPEDAL_EXIT : off > BACKPEDAL_ENTER;
  const base = reverse ? wrapAngle(moveYaw + Math.PI) : moveYaw;
  const rel = wrapAngle(aimYaw - base);
  const twist = Math.max(-TWIST_MAX, Math.min(TWIST_MAX, rel));
  out.bodyYaw = wrapAngle(base + rel - twist);
  out.twist = twist;
  out.reverse = reverse;
  return out;
}

/** The upper-body twist that turns a body drawn at `bodyYaw` to face `aimYaw`, within ±TWIST_MAX. */
export function aimTwist(bodyYaw: number, aimYaw: number): number {
  return Math.max(-TWIST_MAX, Math.min(TWIST_MAX, wrapAngle(aimYaw - bodyYaw)));
}

/**
 * Where a jump is from the height above the ground (ActorFrame.height) this frame and the
 * last: null on the ground (at or under AIR_HEIGHT), "rise" while it climbs, "fall" while
 * it drops. The height changes once per sim tick, so a frame where it holds keeps
 * `previous` (a new jump starts rising).
 */
export function airPhase(height: number, previousHeight: number, previous: AirPhase | null = null): AirPhase | null {
  if (!(height > AIR_HEIGHT)) return null;
  if (height > previousHeight + 1e-4) return "rise";
  if (height < previousHeight - 1e-4) return "fall";
  return previous ?? "rise";
}

/**
 * The fire gesture's strength `t` seconds after a shot: up to 1 in FIRE_KICK_ATTACK, back
 * to 0 at FIRE_KICK_SECONDS (an ease-out), 0 outside.
 */
export function fireKick(t: number): number {
  if (!(t >= 0) || t >= FIRE_KICK_SECONDS) return 0;
  if (t < FIRE_KICK_ATTACK) return t / FIRE_KICK_ATTACK;
  const u = (t - FIRE_KICK_ATTACK) / (FIRE_KICK_SECONDS - FIRE_KICK_ATTACK);
  return (1 - u) * (1 - u);
}

/** Moves `current` toward `target` along the shorter arc, framerate-independent. */
export function dampAngle(current: number, target: number, rate: number, dt: number): number {
  const delta = wrapAngle(target - current);
  return wrapAngle(current + delta * (1 - Math.exp(-rate * Math.max(0, dt))));
}

/** Exponential approach of `current` to `target`. */
export function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * Math.max(0, dt)));
}

/**
 * Eases the 2D offset (`out.x`, `out.z`) toward (tx, tz) like damp() on each axis, but
 * never faster than `maxSpeed` metres per second.
 */
export function easeOffset(out: { x: number; z: number }, tx: number, tz: number, rate: number, maxSpeed: number, dt: number): void {
  const nx = damp(out.x, tx, rate, dt);
  const nz = damp(out.z, tz, rate, dt);
  const step = Math.hypot(nx - out.x, nz - out.z);
  const max = maxSpeed * Math.max(0, dt);
  const k = step > max && step > 0 ? max / step : 1;
  out.x += (nx - out.x) * k;
  out.z += (nz - out.z) * k;
}

/* ---------------------------------------------------------------- knockdown */

/** A knockdown fall in world metres: across the deck to its edge, then down into the gap. */
export interface FallPath {
  from: WorldVec3;
  edge: WorldVec3;
  pit: WorldVec3;
}

/** World-space fall paths keyed by the landing node the sim teleports the victim to. */
export const FALL_PATHS: ReadonlyMap<NodeId, FallPath> = new Map(
  ARENA_LAYOUT.falls.map((fall): [NodeId, FallPath] => [
    fall.to,
    {
      from: nodeToWorld(fall.from),
      edge: simMetresToWorld(fall.edge.x, fall.edge.y, fall.edge.z),
      pit: simMetresToWorld(fall.pit.x, fall.pit.y, fall.pit.z),
    },
  ]),
);

/**
 * Where a knocked-down agent is `t` seconds into its fall of `total` seconds: a knocked-back
 * hop from `from` to the deck `edge` (FALL_SLIDE_SECONDS), then an accelerating drop to
 * the `pit`. Writes into `out`.
 */
export function fallPosition(t: number, total: number, from: WorldVec3, path: FallPath, out: WorldVec3): WorldVec3 {
  const slide = Math.min(FALL_SLIDE_SECONDS, total * 0.5);
  if (t < slide) {
    const s = easeOutCubic(Math.max(0, t) / slide);
    out.x = from.x + (path.edge.x - from.x) * s;
    out.z = from.z + (path.edge.z - from.z) * s;
    out.y = from.y + (path.edge.y - from.y) * s + Math.sin(Math.PI * s) * FALL_HOP_HEIGHT;
    return out;
  }
  const u = Math.min(1, (t - slide) / Math.max(1e-3, total - slide));
  out.x = path.edge.x + (path.pit.x - path.edge.x) * u;
  out.z = path.edge.z + (path.pit.z - path.edge.z) * u;
  out.y = path.edge.y + (path.pit.y - path.edge.y) * u * u;
  return out;
}

/** Body scale while falling: full size, shrinking away over the last 35% of the drop. */
export function fallScale(t: number, total: number): number {
  const u = Math.max(0, Math.min(1, t / Math.max(1e-3, total)));
  if (u < 0.65) return 1;
  return Math.max(0, 1 - (u - 0.65) / 0.35);
}

/** Direction (world yaw) a victim faces while falling: away from the edge, so it falls backwards. */
export function fallFacing(from: WorldVec3, path: FallPath): number {
  const dx = path.edge.x - from.x;
  const dz = path.edge.z - from.z;
  if (Math.abs(dx) + Math.abs(dz) < 1e-3) return Math.atan2(path.edge.x - path.pit.x, path.edge.z - path.pit.z);
  return Math.atan2(-dx, -dz);
}

/** Scale-in with a small overshoot, 0 -> 1 over POP_SECONDS. */
export function popScale(t: number): number {
  if (t >= POP_SECONDS) return 1;
  const u = Math.max(0, t) / POP_SECONDS;
  const c1 = 1.9;
  const c3 = c1 + 1;
  const back = 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
  return Math.max(0.05, back);
}

/* --------------------------------------------------------------------- hops */

/** True when an agent starts to climb or descend (it just stepped onto a ramp or off the deck). */
export function isClimbStart(previousVy: number, vy: number): boolean {
  return Math.abs(previousVy) < LEVEL_SPEED && Math.abs(vy) > CLIMB_SPEED;
}

/** Extra height for a hop `t` seconds in (0 outside the hop). */
export function hopOffset(t: number): number {
  if (t < 0 || t >= HOP_SECONDS) return 0;
  return Math.sin((Math.PI * t) / HOP_SECONDS) * HOP_HEIGHT;
}

/* ------------------------------------------------------------------ fan-out */

/**
 * Visual offsets that pull overlapping agents apart. For each active actor, every other
 * active actor on the same level within `radius` pushes it away, harder the closer it is.
 * Coincident actors (the three spawns on one base node) spread along fixed per-index
 * directions, so the result is deterministic. Each offset is at most `maxOffset` long.
 *
 * With `facing` (world yaw per actor), agents lined up along their heading also step
 * sideways, since a push along a lane leaves a single file covering itself. Head-on, both
 * keep right; going the same way, the lower index steps right and the other left. Either
 * way the sides don't depend on who is in front, so a pair keeps them as it passes.
 *
 * Arrays are indexed by actor; `outX`/`outZ` receive the target offsets. No allocation.
 */
export function fanOutOffsets(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  z: ArrayLike<number>,
  active: ArrayLike<number>,
  count: number,
  radius: number,
  maxOffset: number,
  outX: Float32Array | number[],
  outZ: Float32Array | number[],
  facing?: ArrayLike<number>,
): void {
  for (let i = 0; i < count; i += 1) {
    outX[i] = 0;
    outZ[i] = 0;
    if (!active[i]) continue;
    let px = 0;
    let pz = 0;
    for (let j = 0; j < count; j += 1) {
      if (j === i || !active[j]) continue;
      if (Math.abs(y[i]! - y[j]!) > 1) continue;
      let dx = x[i]! - x[j]!;
      let dz = z[i]! - z[j]!;
      const d = Math.hypot(dx, dz);
      if (d >= radius) continue;
      const push = (radius - d) / radius;
      if (d < 1e-3) {
        dx = Math.cos(spreadAngle(i)) - Math.cos(spreadAngle(j));
        dz = Math.sin(spreadAngle(i)) - Math.sin(spreadAngle(j));
        const len = Math.hypot(dx, dz) || 1;
        dx /= len;
        dz /= len;
      } else {
        dx /= d;
        dz /= d;
        if (facing) {
          // Heading (sin, cos) and its right-hand side (-cos, sin) on the ground plane.
          const fx = Math.sin(facing[i]!);
          const fz = Math.cos(facing[i]!);
          // ±1 with the pair lined up along i's heading, 0 side by side.
          const along = dx * fx + dz * fz;
          const alignment = fx * Math.sin(facing[j]!) + fz * Math.cos(facing[j]!);
          // Heading opposite ways (a head-on crossing), drop the push along i's heading: it
          // flips as the pair passes, yanking both back then forward faster than they run.
          // The sideways step below keeps them apart. Going the same way it stays, spacing
          // a single file along the lane; at an angle it's partly dropped.
          const opposed = (1 - alignment) / 2;
          dx -= fx * along * opposed;
          dz -= fz * along * opposed;
          const headOn = alignment < 0;
          const side = (headOn || i < j ? 1 : -1) * along * along * push;
          px -= fz * side;
          pz += fx * side;
        }
      }
      px += dx * push;
      pz += dz * push;
    }
    px *= maxOffset;
    pz *= maxOffset;
    const len = Math.hypot(px, pz);
    if (len > maxOffset) {
      px *= maxOffset / len;
      pz *= maxOffset / len;
    }
    outX[i] = px;
    outZ[i] = pz;
  }
}

/** A round prop standing on the floor, in world metres: bodies stay out of its footprint. */
export interface FloorObstacle {
  x: number;
  y: number;
  z: number;
  radius: number;
}

/**
 * Trims fan-out target offsets so no drawn body (`clearance` metres wide around its feet)
 * stands inside a prop's footprint: the push can't shove an agent into a barrier or a
 * crate beside its lane. An agent whose gameplay position is already that close (a path
 * brushing a prop) is never drawn closer than it. Arrays as in fanOutOffsets; `outX` and
 * `outZ` are updated in place. No allocation.
 */
export function keepClearOfProps(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  z: ArrayLike<number>,
  active: ArrayLike<number>,
  count: number,
  obstacles: readonly FloorObstacle[],
  clearance: number,
  outX: Float32Array | number[],
  outZ: Float32Array | number[],
): void {
  for (let i = 0; i < count; i += 1) {
    if (!active[i]) continue;
    for (const prop of obstacles) {
      if (Math.abs(y[i]! - prop.y) > 1) continue;
      const sx = x[i]! - prop.x;
      const sz = z[i]! - prop.z;
      const simDistance = Math.hypot(sx, sz);
      const allowed = Math.min(prop.radius + clearance, simDistance);
      const dx = sx + outX[i]!;
      const dz = sz + outZ[i]!;
      const distance = Math.hypot(dx, dz);
      if (distance >= allowed) continue;
      // Out along the drawn direction, or the gameplay one when the body is on the prop's centre.
      let ux = dx;
      let uz = dz;
      let length = distance;
      if (length < 1e-4) {
        ux = sx;
        uz = sz;
        length = simDistance;
      }
      if (length < 1e-4) continue;
      outX[i] = (ux / length) * allowed - sx;
      outZ[i] = (uz / length) * allowed - sz;
    }
  }
}

/** A fixed direction per actor index: slots 120 degrees apart, teams offset by 60. */
function spreadAngle(index: number): number {
  const team = index >= 3 ? 1 : 0;
  return ((index % 3) * 2 * Math.PI) / 3 + (team * Math.PI) / 3 + Math.PI / 2;
}

/* --------------------------------------------------------------- root motion */

/**
 * Removes root motion from a hips position track (xyz triples, one per key) so the
 * character stays on its gameplay position. Y (the bob, the crouch, lying down) is kept.
 * - `keepSway` false (one-shots): X and Z are pinned to the rest pose.
 * - `keepSway` true (loops): the drift from the first key to the last is removed, so the
 *   loop seam matches, and the side-to-side sway around it is kept.
 */
export function flattenRootMotion(values: ArrayLike<number>, restX: number, restZ: number, keepSway: boolean): Float32Array {
  const out = Float32Array.from(values as ArrayLike<number>);
  const keys = Math.floor(out.length / 3);
  if (keys === 0) return out;
  const x0 = out[0]!;
  const z0 = out[2]!;
  const xN = out[(keys - 1) * 3]!;
  const zN = out[(keys - 1) * 3 + 2]!;
  for (let k = 0; k < keys; k += 1) {
    const i = k * 3;
    if (!keepSway) {
      out[i] = restX;
      out[i + 2] = restZ;
      continue;
    }
    const f = keys > 1 ? k / (keys - 1) : 0;
    out[i] = restX + (out[i]! - (x0 + (xN - x0) * f));
    out[i + 2] = restZ + (out[i + 2]! - (z0 + (zN - z0) * f));
  }
  return out;
}

/**
 * The wrist bones of the roster rigs. Meshy's auto-rig has no twist bones, so when a clip rolls
 * a hand about its own axis (up to about 80° in pickup, knockdown and victory), the glove's skin
 * wrings around the wrist like a sweet wrapper.
 */
export const WRIST_BONES = ["LeftHand", "RightHand"] as const;
/** The share of a wrist's roll to keep: the bend stays, the wringing roll mostly goes. */
export const WRIST_TWIST_KEEP = 0.15;

type Quat = [number, number, number, number];

function mulQuat(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

/**
 * Takes most of the roll out of a bone's quaternion track (x, y, z, w per key). Each key is
 * read relative to `rest` and split into a swing (the bend) and a twist about the bone's own
 * +Y axis (roster bones point along Y). The swing is kept whole and the twist is scaled by
 * `keep`. Keys stay in one hemisphere so interpolation never flips the long way round.
 */
export function calmTwist(values: ArrayLike<number>, rest: readonly [number, number, number, number], keep: number): Float32Array {
  const out = new Float32Array(values.length);
  const restQ: Quat = [rest[0], rest[1], rest[2], rest[3]];
  const restInv: Quat = [-rest[0], -rest[1], -rest[2], rest[3]];
  let previous: Quat | null = null;
  for (let i = 0; i + 3 < values.length; i += 4) {
    const q: Quat = [values[i]!, values[i + 1]!, values[i + 2]!, values[i + 3]!];
    const d = mulQuat(restInv, q);
    // Twist about Y: the Y and W parts of d, normalised (shortest way round).
    let ty = d[1];
    let tw = d[3];
    const length = Math.hypot(ty, tw);
    let next: Quat;
    if (length < 1e-6) {
      next = q;
    } else {
      ty /= length;
      tw /= length;
      if (tw < 0) {
        ty = -ty;
        tw = -tw;
      }
      const swing = mulQuat(d, [0, -ty, 0, tw]);
      const half = Math.atan2(ty, tw) * keep;
      next = mulQuat(restQ, mulQuat(swing, [0, Math.sin(half), 0, Math.cos(half)]));
    }
    const norm = Math.hypot(next[0], next[1], next[2], next[3]) || 1;
    next = [next[0] / norm, next[1] / norm, next[2] / norm, next[3] / norm];
    if (previous && next[0] * previous[0] + next[1] * previous[1] + next[2] * previous[2] + next[3] * previous[3] < 0) {
      next = [-next[0], -next[1], -next[2], -next[3]];
    }
    out.set(next, i);
    previous = next;
  }
  return out;
}

/** Evenly spaced sample times covering [from, to] at `fps` (both ends included). */
export function sampleTimes(from: number, to: number, fps: number): Float32Array {
  const span = Math.max(0, to - from);
  const frames = Math.max(2, Math.round(span * fps) + 1);
  const times = new Float32Array(frames);
  for (let f = 0; f < frames; f += 1) times[f] = from + (span * f) / (frames - 1);
  return times;
}

function easeOutCubic(u: number): number {
  const v = 1 - Math.min(1, Math.max(0, u));
  return 1 - v * v * v;
}

/* ------------------------------------------------------------- carried row */

/** Offset along the camera-right axis of carried cell `k` of `n`, in a row centred on the head. */
export function carrySlotOffset(k: number, n: number, spacing: number): number {
  return (k - (n - 1) / 2) * spacing;
}

/** Offset of the count badge: past the right-hand end of the row, clear of the last cell. */
export function carryBadgeOffset(n: number, spacing: number): number {
  return ((Math.max(1, n) - 1) / 2) * spacing + spacing * 1.4;
}

/* ---------------------------------------------------------- portrait badge */

/**
 * World size (metres) of an overhead portrait badge `distance` metres from the camera:
 * `worldSize`, kept between `minPx` and `maxPx` CSS pixels on screen. `viewScale` is the
 * CSS pixels one metre covers at one metre away (viewport height / (2 tan(fov / 2))).
 * So the badge stays readable on the full-arena view of a phone and never balloons in a
 * close-up.
 */
export function badgeWorldSize(worldSize: number, distance: number, viewScale: number, minPx: number, maxPx: number): number {
  if (!(viewScale > 0) || !(distance > 0)) return worldSize;
  const metresPerPx = distance / viewScale;
  return Math.min(maxPx * metresPerPx, Math.max(minPx * metresPerPx, worldSize));
}

/**
 * Screen-space declutter for the overhead badges. Each badge is `size[i]` px square, drawn
 * above its tip at (`x[i]`, `y[i]`) (y down); a size of 0 skips it. Badges overlapping side
 * by side (by more than `minOverlap` of the smaller one's height) are pushed apart
 * horizontally, half each, over a few passes, so crowded portraits sit in a row instead of
 * covering each other. Each moves at most `maxShift` of its own width. Writes the shifts
 * (px, + is right) into `out`. Deterministic; no allocation.
 */
export function spreadBadges(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  size: ArrayLike<number>,
  count: number,
  maxShift: number,
  out: Float32Array | number[],
  gap = 2,
  minOverlap = 0.3,
): void {
  for (let i = 0; i < count; i += 1) out[i] = 0;
  for (let pass = 0; pass < 6; pass += 1) {
    for (let i = 0; i < count; i += 1) {
      const si = size[i]!;
      if (!(si > 0)) continue;
      for (let j = i + 1; j < count; j += 1) {
        const sj = size[j]!;
        if (!(sj > 0)) continue;
        const vertical = Math.min(y[i]!, y[j]!) - Math.max(y[i]! - si, y[j]! - sj);
        if (vertical <= minOverlap * Math.min(si, sj)) continue;
        const xi = x[i]! + out[i]!;
        const xj = x[j]! + out[j]!;
        const need = (si + sj) / 2 + gap - Math.abs(xi - xj);
        if (need <= 0) continue;
        // i goes left when it's already left of j (or level with it).
        const dir = xi <= xj ? -1 : 1;
        out[i] = clampAbs(out[i]! + (dir * need) / 2, maxShift * si);
        out[j] = clampAbs(out[j]! - (dir * need) / 2, maxShift * sj);
      }
    }
  }
}

function clampAbs(value: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, value));
}

/** Badge opacity by camera distance: gone at `near`, full from `far` (smoothstep). */
export function badgeFade(distance: number, near: number, far: number): number {
  if (far <= near) return distance >= far ? 1 : 0;
  const u = Math.min(1, Math.max(0, (distance - near) / (far - near)));
  return u * u * (3 - 2 * u);
}
