/**
 * The battle's chase camera: an over-the-shoulder third-person spring arm behind the
 * character you drive.
 *
 * - The arm hangs off the character's shoulder line (CHASE_TUNING.pivotHeight), offset
 *   to the right (`shoulder`) and up (`lift`), and swings with the controller's yaw and
 *   pitch (yaw in `facing`'s convention, input/mapping.ts). Pitch is clamped.
 * - The camera looks at the point `convergeDistance` metres along the aim from the chest
 *   (CHEST_HEIGHT). The shot line (a tracer from the chest along the aim) therefore
 *   crosses the exact centre of the screen at that distance, so a reticle drawn at the
 *   screen centre matches the aim ray. At the pulse range it is exact; closer, the cone
 *   (about 17 degrees each side) more than covers the parallax.
 * - The follow is a critically damped spring per axis (Smoothed, exact for any dt), quick
 *   on the ground plane and softer vertically, so a jump doesn't jerk the view. Control
 *   moving to another slot (or the character landing far away after a knockdown) glides
 *   over a short transition; under reduced motion it cuts.
 * - Collision: a cheap march along the line from the character's shoulder to the wanted
 *   camera spot against the arena's solids (slabs, ramps, deck columns, rockets and tall
 *   props, each grown by `probeRadius`), plus a floor at the character's own level. The
 *   arm snaps in when blocked and eases back out, so the camera never sits inside a wall
 *   or under the deck.
 *
 * Pure: no three.js or React, and nothing allocates per frame after construction.
 * Unit tested in __tests__/chase-camera.test.mts. BattleScene's CameraRig blends it with
 * the director (camera-director.ts), which keeps the intro and outro.
 */
import { ARENA_LAYOUT, type ArenaLayout } from "@lofi/game-core";
import type { WorldVec3 } from "../contracts";
import { CHEST_HEIGHT } from "../actors/tuning";
import { PITCH_MAX, PITCH_MIN } from "../input/mapping";
import { simMetresToWorld } from "../world/coords";
import { Smoothed } from "./camera-director";

export const CHASE_TUNING = {
  /** Height of the arm's pivot above the feet: the shoulder line of a 2.3 m character. */
  pivotHeight: 1.8,
  /** The camera sits this far to the character's right... */
  shoulder: 0.85,
  /** ...this far above the pivot... */
  lift: 0.3,
  /** ...and this far back along the view. */
  armLength: 4.6,
  /** Closest the collision pull-in brings the camera to the pivot (m). */
  minArm: 0.6,
  /** Look limits (radians, positive looks up): the controller's own range. */
  pitchMin: PITCH_MIN,
  pitchMax: PITCH_MAX,
  /** The screen centre crosses the shot line this far ahead of the chest (the pulse range). */
  convergeDistance: 6,
  /** Follow smoothing (s): on the ground plane, and vertically. */
  followTime: 0.045,
  followTimeY: 0.12,
  /** A switch of character (or a landing far away) glides over `switchSeconds` with this smoothing (s). */
  switchTime: 0.2,
  switchSeconds: 0.7,
  /** A followed point that moves more than this in one frame is a switch, not motion (m). */
  jumpDistance: 3,
  /** After a collision pull-in the arm eases back out with this smoothing (s). */
  armOutTime: 0.3,
  /** The camera keeps this far from any solid (m): about the near plane's half-diagonal. */
  probeRadius: 0.3,
  /** March step along the arm (m); collisions are then refined by bisection. */
  probeStep: 0.2,
  /** Vertical field of view (degrees): desktop, phone landscape (short side <= phoneMaxSide CSS px), portrait. */
  fovDesktop: 62,
  fovPhone: 70,
  fovPortrait: 78,
  phoneMaxSide: 540,
  /** Camera near plane while chasing (the director's wide shot uses the Canvas default, 0.5). */
  near: 0.12,
};

export type ChaseTuning = typeof CHASE_TUNING;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** The pitch the camera uses for a controller pitch (radians, positive up). */
export function clampChasePitch(pitch: number, tuning: ChaseTuning = CHASE_TUNING): number {
  return Number.isFinite(pitch) ? clamp(pitch, tuning.pitchMin, tuning.pitchMax) : 0;
}

/** The chase camera's vertical field of view for a canvas of `width` x `height` CSS px. */
export function chaseFov(width: number, height: number, tuning: ChaseTuning = CHASE_TUNING): number {
  if (height > width) return tuning.fovPortrait;
  return Math.min(width, height) <= tuning.phoneMaxSide ? tuning.fovPhone : tuning.fovDesktop;
}

/**
 * Where the arm would put the camera with nothing in the way, for feet at `feet`:
 * `pivot` (the shoulder line), `desired` (the camera) and `target` (the look point on the
 * aim line). Writes into the three outputs.
 */
export function chasePose(
  feet: WorldVec3,
  yaw: number,
  pitch: number,
  pivot: WorldVec3,
  desired: WorldVec3,
  target: WorldVec3,
  tuning: ChaseTuning = CHASE_TUNING,
): void {
  const p = clampChasePitch(pitch, tuning);
  const c = Math.cos(p);
  const fx = Math.sin(yaw) * c;
  const fy = Math.sin(p);
  const fz = Math.cos(yaw) * c;
  // The character's right on the ground plane (see input/mapping.ts).
  const rx = -Math.cos(yaw);
  const rz = Math.sin(yaw);
  pivot.x = feet.x;
  pivot.y = feet.y + tuning.pivotHeight;
  pivot.z = feet.z;
  desired.x = pivot.x + rx * tuning.shoulder - fx * tuning.armLength;
  desired.y = pivot.y + tuning.lift - fy * tuning.armLength;
  desired.z = pivot.z + rz * tuning.shoulder - fz * tuning.armLength;
  target.x = feet.x + fx * tuning.convergeDistance;
  target.y = feet.y + CHEST_HEIGHT + fy * tuning.convergeDistance;
  target.z = feet.z + fz * tuning.convergeDistance;
}

/* -------------------------------------------------------------- colliders */

/** An axis-aligned box (a slab or a column), world metres. */
export interface BoxCollider {
  kind: "box";
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

/** An upright cylinder (a rocket, a tall prop). */
export interface CylinderCollider {
  kind: "cylinder";
  x: number;
  z: number;
  radius: number;
  minY: number;
  maxY: number;
}

/** A ramp: a strip rising from (fromX, fromY, fromZ) along (dirX, dirZ), solid down to `bottomY`. */
export interface RampCollider {
  kind: "ramp";
  fromX: number;
  fromY: number;
  fromZ: number;
  dirX: number;
  dirZ: number;
  length: number;
  rise: number;
  halfWidth: number;
  bottomY: number;
  /** Bounds, for the per-frame prefilter. */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export type ChaseCollider = BoxCollider | CylinderCollider | RampCollider;

/** What the colliders are built from: the arena kit's slabs and columns (arena/kit.ts), plus props. */
export interface ChaseArenaInput {
  slabs: readonly { minX: number; maxX: number; minZ: number; maxZ: number; top: number; hullBottom: number }[];
  columns: readonly { x: number; z: number; size: number; top: number; bottom: number }[];
  /** Floor props (arena/placements.ts): a cylinder each, `height` tall. Short ones are skipped. */
  props?: readonly { x: number; y: number; z: number; radius: number; height: number }[];
}

/** Props shorter than this never block the arm (it rides above them). */
const MIN_PROP_HEIGHT = 1.5;
/** Rockets: the 0.3 m launch plinth, the body and its nose cone above `height`. */
const ROCKET_EXTRA = 0.9;

/** The arena's solids for the chase camera's collision, world metres. Build once. */
export function chaseColliders(arena: ChaseArenaInput, layout: ArenaLayout = ARENA_LAYOUT): ChaseCollider[] {
  const out: ChaseCollider[] = [];
  for (const s of arena.slabs) {
    out.push({ kind: "box", minX: s.minX, maxX: s.maxX, minY: s.hullBottom, maxY: s.top, minZ: s.minZ, maxZ: s.maxZ });
  }
  for (const c of arena.columns) {
    const h = c.size / 2;
    out.push({ kind: "box", minX: c.x - h, maxX: c.x + h, minY: c.bottom, maxY: c.top, minZ: c.z - h, maxZ: c.z + h });
  }
  for (const ramp of layout.ramps) {
    const a = simMetresToWorld(ramp.from.x, ramp.from.y, ramp.from.z);
    const b = simMetresToWorld(ramp.to.x, ramp.to.y, ramp.to.z);
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (length < 1e-3) continue;
    const half = ramp.width / 2;
    out.push({
      kind: "ramp",
      fromX: a.x,
      fromY: a.y,
      fromZ: a.z,
      dirX: dx / length,
      dirZ: dz / length,
      length,
      rise: b.y - a.y,
      halfWidth: half,
      // Over the yard the wedge under a ramp is solid down to the ground.
      bottomY: Math.min(layout.groundY, a.y - ramp.thickness),
      minX: Math.min(a.x, b.x) - half,
      maxX: Math.max(a.x, b.x) + half,
      minZ: Math.min(a.z, b.z) - half,
      maxZ: Math.max(a.z, b.z) + half,
    });
  }
  for (const base of layout.bases) {
    const r = base.rocket;
    const p = simMetresToWorld(r.x, r.y, r.z);
    out.push({ kind: "cylinder", x: p.x, z: p.z, radius: r.radius, minY: p.y, maxY: p.y + r.height + ROCKET_EXTRA });
  }
  for (const prop of arena.props ?? []) {
    if (prop.height < MIN_PROP_HEIGHT) continue;
    out.push({ kind: "cylinder", x: prop.x, z: prop.z, radius: prop.radius, minY: prop.y, maxY: prop.y + prop.height });
  }
  return out;
}

/** Is the point inside the collider grown by `pad` metres? */
export function insideCollider(c: ChaseCollider, x: number, y: number, z: number, pad: number): boolean {
  switch (c.kind) {
    case "box":
      return x >= c.minX - pad && x <= c.maxX + pad && y >= c.minY - pad && y <= c.maxY + pad && z >= c.minZ - pad && z <= c.maxZ + pad;
    case "cylinder": {
      if (y < c.minY - pad || y > c.maxY + pad) return false;
      const dx = x - c.x;
      const dz = z - c.z;
      const r = c.radius + pad;
      return dx * dx + dz * dz <= r * r;
    }
    case "ramp": {
      const rx = x - c.fromX;
      const rz = z - c.fromZ;
      const t = rx * c.dirX + rz * c.dirZ;
      if (t < -pad || t > c.length + pad) return false;
      const lateral = rx * c.dirZ - rz * c.dirX;
      if (Math.abs(lateral) > c.halfWidth + pad) return false;
      const surface = c.fromY + c.rise * clamp(t / c.length, 0, 1);
      return y <= surface + pad && y >= c.bottomY - pad;
    }
  }
}

function overlapsSegmentBounds(c: ChaseCollider, minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number): boolean {
  switch (c.kind) {
    case "box":
      return c.maxX >= minX && c.minX <= maxX && c.maxY >= minY && c.minY <= maxY && c.maxZ >= minZ && c.minZ <= maxZ;
    case "cylinder":
      return c.x + c.radius >= minX && c.x - c.radius <= maxX && c.maxY >= minY && c.minY <= maxY && c.z + c.radius >= minZ && c.z - c.radius <= maxZ;
    case "ramp":
      return c.maxX >= minX && c.minX <= maxX && c.maxZ >= minZ && c.minZ <= maxZ && c.bottomY <= maxY && Math.max(c.fromY, c.fromY + c.rise) >= minY;
  }
}

/**
 * How far from `from` toward `to` (metres) the camera can go before it comes within `pad`
 * of a solid or below `floorY + pad`. Colliders that already contain `from` (a character
 * pressed against a rocket) are ignored, so the arm never collapses onto its pivot.
 * `scratch` is a reusable list for the prefilter.
 */
export function traceArm(
  colliders: readonly ChaseCollider[],
  from: WorldVec3,
  to: WorldVec3,
  pad: number,
  floorY: number,
  step: number,
  scratch: ChaseCollider[] = [],
): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dy, dz);
  if (!(length > 1e-6)) return 0;
  // Prefilter: only colliders near the segment, minus any that hold the pivot.
  const g = pad + 1e-3;
  const minX = Math.min(from.x, to.x) - g;
  const maxX = Math.max(from.x, to.x) + g;
  const minY = Math.min(from.y, to.y) - g;
  const maxY = Math.max(from.y, to.y) + g;
  const minZ = Math.min(from.z, to.z) - g;
  const maxZ = Math.max(from.z, to.z) + g;
  scratch.length = 0;
  for (const c of colliders) {
    if (!overlapsSegmentBounds(c, minX, maxX, minY, maxY, minZ, maxZ)) continue;
    if (insideCollider(c, from.x, from.y, from.z, pad)) continue;
    scratch.push(c);
  }
  const floor = floorY + pad;
  const startBelow = from.y < floor;
  const blocked = (d: number): boolean => {
    const u = d / length;
    const x = from.x + dx * u;
    const y = from.y + dy * u;
    const z = from.z + dz * u;
    if (!startBelow && y < floor) return true;
    for (const c of scratch) if (insideCollider(c, x, y, z, pad)) return true;
    return false;
  };
  const stride = Math.max(0.02, step);
  let free = 0;
  for (let d = stride; ; d += stride) {
    const at = Math.min(d, length);
    if (blocked(at)) {
      // Bisect between the last free sample and this one.
      let lo = free;
      let hi = at;
      for (let i = 0; i < 6; i += 1) {
        const mid = (lo + hi) / 2;
        if (blocked(mid)) hi = mid;
        else lo = mid;
      }
      return lo;
    }
    free = at;
    if (at >= length) return length;
  }
}

/** The arm's length after a trace: in at once when blocked, back out on a spring. */
export function dampArm(arm: Smoothed, traced: number, outTime: number, dt: number): number {
  if (traced <= arm.value) {
    arm.snap(traced);
    return traced;
  }
  return Math.min(traced, arm.step(traced, outTime, dt));
}

/* ----------------------------------------------------------------- camera */

/** What the chase camera follows this frame. */
export interface ChaseInput {
  /** The controlled actor's index (team * 3 + slot), or -1 for none. */
  index: number;
  /** Its drawn feet (jump height included). */
  x: number;
  y: number;
  z: number;
  /** The walkable level it stands on or jumped from (feet minus the jump height). */
  ground: number;
  /** It's drawn (false mid-fall): the camera holds where it is. */
  visible: boolean;
  /** The controller's view (input/mapping.ts convention). */
  yaw: number;
  pitch: number;
}

export function createChaseInput(): ChaseInput {
  return { index: -1, x: 0, y: 0, z: 0, ground: 0, visible: false, yaw: Math.PI, pitch: 0 };
}

export class ChaseCamera {
  /** Reduced motion: switches cut instead of gliding. */
  gentle = false;
  /** Output: camera position and look target (world metres), rewritten by update(). */
  readonly position: WorldVec3 = { x: 0, y: 2, z: 5 };
  readonly target: WorldVec3 = { x: 0, y: 1, z: 0 };
  /** The arm's current length as a fraction of the free arm (1 = unobstructed), for tests. */
  armFraction = 1;

  private readonly tuning: ChaseTuning;
  private readonly colliders: readonly ChaseCollider[];
  private readonly scratch: ChaseCollider[] = [];
  private readonly fx = new Smoothed();
  private readonly fy = new Smoothed();
  private readonly fz = new Smoothed();
  private readonly ground = new Smoothed();
  private readonly arm = new Smoothed();
  private primed = false;
  private index = -1;
  private switchLeft = 0;
  private readonly feet: WorldVec3 = { x: 0, y: 0, z: 0 };
  private readonly pivot: WorldVec3 = { x: 0, y: 0, z: 0 };
  private readonly desired: WorldVec3 = { x: 0, y: 0, z: 0 };

  constructor(colliders: readonly ChaseCollider[] = [], tuning: ChaseTuning = CHASE_TUNING) {
    this.colliders = colliders;
    this.tuning = tuning;
  }

  /** Forget the follow state: the next update snaps behind the character. */
  reset(): void {
    this.primed = false;
    this.index = -1;
    this.switchLeft = 0;
  }

  /** True once update() has had a character to follow. */
  get ready(): boolean {
    return this.primed;
  }

  /** Advance by `dt` seconds; `position` and `target` then hold the camera pose. */
  update(dt: number, input: ChaseInput): this {
    const t = this.tuning;
    const step = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    if (input.index >= 0 && input.visible) {
      if (!this.primed) {
        this.fx.snap(input.x);
        this.fy.snap(input.y);
        this.fz.snap(input.z);
        this.ground.snap(input.ground);
        this.arm.snap(t.armLength + t.shoulder);
        this.primed = true;
        this.index = input.index;
        this.switchLeft = 0;
      } else {
        const moved = Math.hypot(input.x - this.fx.value, input.z - this.fz.value);
        if (input.index !== this.index || moved > t.jumpDistance) {
          this.index = input.index;
          this.switchLeft = t.switchSeconds;
          if (this.gentle) {
            this.fx.snap(input.x);
            this.fy.snap(input.y);
            this.fz.snap(input.z);
            this.ground.snap(input.ground);
            this.switchLeft = 0;
          }
        }
        const gliding = this.switchLeft > 0;
        this.switchLeft = Math.max(0, this.switchLeft - step);
        const xz = gliding ? t.switchTime : t.followTime;
        const y = gliding ? t.switchTime : t.followTimeY;
        this.fx.step(input.x, xz, step);
        this.fy.step(input.y, y, step);
        this.fz.step(input.z, xz, step);
        this.ground.step(input.ground, y, step);
      }
    }
    if (!this.primed) return this;

    this.feet.x = this.fx.value;
    this.feet.y = this.fy.value;
    this.feet.z = this.fz.value;
    chasePose(this.feet, input.yaw, input.pitch, this.pivot, this.desired, this.target, t);
    const full = Math.hypot(this.desired.x - this.pivot.x, this.desired.y - this.pivot.y, this.desired.z - this.pivot.z);
    // Never below the floor the character stands on (nor under the deck from on top of it).
    const floor = Math.min(this.ground.value, this.feet.y);
    const traced = traceArm(this.colliders, this.pivot, this.desired, t.probeRadius, floor, t.probeStep, this.scratch);
    const arm = full > 0 ? dampArm(this.arm, Math.max(Math.min(t.minArm, full), traced), t.armOutTime, step) : 0;
    const u = full > 0 ? Math.min(1, arm / full) : 0;
    this.armFraction = u;
    this.position.x = this.pivot.x + (this.desired.x - this.pivot.x) * u;
    this.position.y = this.pivot.y + (this.desired.y - this.pivot.y) * u;
    this.position.z = this.pivot.z + (this.desired.z - this.pivot.z) * u;
    return this;
  }
}
