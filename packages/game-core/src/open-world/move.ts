/**
 * Open world: a body moving on the world, one tick at a time.
 *
 *   walk / sprint / wade   stick × pace (sprint × sprintPermille, shallow water × wadePermille),
 *                          into places it can stand on no more than stepUpMilli higher; it follows
 *                          the ground down a stepDownMilli step and falls off anything deeper.
 *   swim                   into deep water it swims, slower (swimPermille), feet swimDepthMilli
 *                          under the surface, until it reaches ground it can climb out on (no
 *                          higher than a step over the water).
 *   jump / fall            a jump rises jumpApexMilli (gravity down each tick), it falls no
 *                          faster than maxFallMilliPerSecond; in the air it crosses anything
 *                          it clears.
 *   slide                  blocked, it glides round a round solid (a trunk, a tank) or slides
 *                          along a wall one axis at a time, the larger first.
 *
 * A body that comes down on something it can't stand on (a roof, a trunk, a ledge by a wall)
 * lands on it (groundUnder: the terrain, the water or the solid's top) and is PERCHED there: it
 * walks off by the air's rules (anything it clears) and falls from the edge.
 *
 * Integer mm; the per-tick steps come from rules.tickHz (tickRules), so the same body moves the
 * same distance a second at 30 Hz or 60 Hz.
 */
import { FLAG, blocked, blockerAt } from "./colliders";
import { inside } from "./field";
import { FOOTING, type Footing, type SurfaceProbe, footingFor, groundFooting, groundUnder, standY } from "./footing";
import { aimToward, roundDiv, stickVelocity } from "./imath";
import { type OpenWorldRules, tickRules } from "./rules";
import type { OpenWorld } from "./world";

/** On the ground, in shallow water, swimming, or in the air. */
export type BodyMode = "land" | "wade" | "swim" | "air";

export interface Body {
  x: number;
  /** Feet height (mm). */
  y: number;
  z: number;
  /** Vertical speed in the air, mm per tick. */
  vy: number;
  /** The way it faces: an aim step (256 a turn, AIM_VECTORS), turned to its stick when it moves. */
  yaw: number;
  mode: BodyMode;
}

export interface MoveInput {
  /** The stick, -stickMax..stickMax on each axis (+x east, +z south). */
  dx: number;
  dz: number;
  sprint?: boolean;
  /** Jump (acts while it is on its feet, not swimming). */
  jump?: boolean;
}

/** Scratch for footingFor's surface height (one query at a time, no allocation). */
const probe: SurfaceProbe = { y: 0 };

function footingHere(world: OpenWorld, x: number, z: number, y: number): Footing {
  return footingFor(world, x, z, y, probe);
}

/** A body standing at (x, z): on its footing there (the water, a deck, the ground), or in the air over nothing it can stand on. */
export function spawnBody(world: OpenWorld, x: number, z: number, yaw = 0): Body {
  const y = standY(world, x, z);
  const footing = footingHere(world, x, z, y);
  const mode: BodyMode = footing === FOOTING.none ? "air" : footing === FOOTING.swim ? "swim" : footing === FOOTING.wade ? "wade" : "land";
  return { x, y: footing === FOOTING.none ? y : probe.y, z, vy: 0, yaw, mode };
}

/** The round solid (a cylinder) in the way at (x, z) for a body of `radius` at height y (any height when null): the lowest-index blocker, if it is round. */
function roundBlocker(world: OpenWorld, rules: Readonly<OpenWorldRules>, x: number, z: number, radius: number, y: number | null): { x: number; z: number } | null {
  const cs = world.colliders;
  const i = y === null ? blockerAt(cs, x, z, radius) : blockerAt(cs, x, z, radius, y, y + rules.bodyHeightMilli, FLAG.move);
  if (i < 0) return null;
  const s = cs.solids[i]!;
  return s.round === 1 ? s : null;
}

/**
 * Moves b by (vx, vz) where `free` allows: the whole step; else along the round solid in the way
 * (it glides round a trunk or a tank); else one axis at a time, the larger first (it slides
 * along a wall).
 */
function tryMove(
  world: OpenWorld,
  rules: Readonly<OpenWorldRules>,
  b: Body,
  vx: number,
  vz: number,
  airY: number | null,
  free: (x: number, z: number) => boolean,
): void {
  if (vx === 0 && vz === 0) return;
  const tx = b.x + vx;
  const tz = b.z + vz;
  if (free(tx, tz)) {
    b.x = tx;
    b.z = tz;
    return;
  }
  const round = roundBlocker(world, rules, tx, tz, rules.bodyRadiusMilli, airY);
  if (round) {
    const nx = b.x - round.x;
    const nz = b.z - round.z;
    const n2 = nx * nx + nz * nz;
    const into = vx * nx + vz * nz;
    if (n2 > 0 && into < 0) {
      const sx = vx - roundDiv(into * nx, n2);
      const sz = vz - roundDiv(into * nz, n2);
      if ((sx !== 0 || sz !== 0) && free(b.x + sx, b.z + sz)) {
        b.x += sx;
        b.z += sz;
        return;
      }
    }
  }
  const xFirst = Math.abs(vx) >= Math.abs(vz);
  for (const axis of xFirst ? [0, 1] : [1, 0]) {
    if (axis === 0 && vx !== 0 && free(b.x + vx, b.z)) {
      b.x += vx;
      return;
    }
    if (axis === 1 && vz !== 0 && free(b.x, b.z + vz)) {
      b.z += vz;
      return;
    }
  }
}

/** Walking: onto anything it can stand or swim on, no more than a step up (any way down: deeper, it falls). */
function groundFree(world: OpenWorld, rules: Readonly<OpenWorldRules>, b: Body): (x: number, z: number) => boolean {
  return (x, z) => footingHere(world, x, z, b.y) !== FOOTING.none && probe.y - b.y <= rules.stepUpMilli;
}

/** Swimming: on through the water, or out onto ground no more than a step over the water's surface. */
function swimFree(world: OpenWorld, rules: Readonly<OpenWorldRules>, b: Body): (x: number, z: number) => boolean {
  return (x, z) => {
    const footing = footingHere(world, x, z, b.y);
    if (footing === FOOTING.swim) return true;
    return footing !== FOOTING.none && probe.y <= world.waterMilli + rules.stepUpMilli;
  };
}

/** In the air (or perched): anywhere on the field whose ground is no more than a step over it and no movement solid at its height. */
function airFree(world: OpenWorld, rules: Readonly<OpenWorldRules>, b: Body): (x: number, z: number) => boolean {
  const radius = rules.bodyRadiusMilli;
  return (x, z) =>
    inside(world.field, x, z) &&
    standY(world, x, z) <= b.y + rules.stepUpMilli &&
    !blocked(world.colliders, x, z, radius, b.y, b.y + rules.bodyHeightMilli, FLAG.move);
}

/**
 * One tick: mutates b. `input` null (or a centred stick) stands still; footing comes from
 * world.rules, pace, steps and the air from `rules` (default world.rules).
 */
export function moveBody(world: OpenWorld, b: Body, input: MoveInput | null, rules: Readonly<OpenWorldRules> = world.rules): void {
  const t = tickRules(rules);
  const stick = input !== null && (input.dx !== 0 || input.dz !== 0);
  if (stick) b.yaw = aimToward(input.dx, input.dz);

  if (b.mode === "swim") {
    if (stick) {
      const [vx, vz] = stickVelocity(input.dx, input.dz, roundDiv(t.run * rules.swimPermille, 1000), rules.stickMax);
      tryMove(world, rules, b, vx, vz, null, swimFree(world, rules, b));
    }
    const footing = footingHere(world, b.x, b.z, b.y);
    if (footing !== FOOTING.none) {
      // Still in the water, or climbed out onto the shore (it walks from the next tick).
      b.y = probe.y;
      b.mode = footing === FOOTING.swim ? "swim" : footing === FOOTING.wade ? "wade" : "land";
    }
    return;
  }

  let airborne = b.mode === "air";
  let swimming = false;
  if (stick) {
    const permille = b.mode === "wade" ? rules.wadePermille : input.sprint ? rules.sprintPermille : 1000;
    const [vx, vz] = stickVelocity(input.dx, input.dz, roundDiv(t.run * permille, 1000), rules.stickMax);
    const perched = !airborne && footingHere(world, b.x, b.z, b.y) === FOOTING.none;
    if (airborne || perched) tryMove(world, rules, b, vx, vz, b.y, airFree(world, rules, b));
    else tryMove(world, rules, b, vx, vz, null, groundFree(world, rules, b));
  }

  if (!airborne) {
    const footing = footingHere(world, b.x, b.z, b.y);
    const ground = footing === FOOTING.none ? groundUnder(world, b.x, b.z, b.y) : probe.y;
    if (b.y - ground > rules.stepDownMilli) {
      airborne = true;
      b.vy = 0;
    } else {
      b.y = ground;
      swimming = footing === FOOTING.swim;
      if (!swimming && input?.jump) {
        airborne = true;
        b.vy = t.jump;
      }
    }
  }
  if (airborne) {
    const footing = footingHere(world, b.x, b.z, b.y);
    const floor = footing !== FOOTING.none ? probe.y : groundUnder(world, b.x, b.z, b.y);
    const next = b.y + b.vy;
    b.vy = Math.max(b.vy - t.gravity, -t.maxFall);
    if (next <= floor) {
      b.y = floor;
      b.vy = 0;
      airborne = false;
      swimming = footing === FOOTING.swim;
    } else {
      b.y = next;
    }
  }
  const wading = !airborne && !swimming && groundFooting(world, b.x, b.z) === FOOTING.wade;
  b.mode = airborne ? "air" : swimming ? "swim" : wading ? "wade" : "land";
}
