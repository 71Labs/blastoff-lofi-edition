/**
 * The royale chase camera: manual control's over-the-shoulder spring arm (battle/chase-camera.ts)
 * on the island. It reuses that file's pure pieces (the arm pose, the collider march, the arm
 * spring) and adds what the island needs:
 *
 * - the terrain: the arm is marched against the heightfield (and the water surface), so the
 *   camera never sinks into a hill or under the sea, and a last clamp keeps it TERRAIN_PAD
 *   over the ground wherever it ends up;
 * - the solids: every solid building and prop footprint (world.structures) as a box or a
 *   cylinder up to its top, so the camera never sits inside a house, a tank or the rocket;
 * - the drop: a longer arm while gliding from the rocket, so the island below fills the view;
 * - a car: at the wheel the arm centres behind the car, higher and longer (DRIVE_ARM, or the
 *   car's own: a truck's is longer and higher still), easing there and back as you get in and
 *   out (the view's yaw follows the car: RoyaleScene);
 * - aim: the screen centre crosses the shot line CONVERGE_DISTANCE ahead (guns reach 18 to
 *   150 m, so further than the 3v3 pulse's 6 m), keeping the reticle on the shot at range;
 *   aimed in, AIM_CONVERGE, and through the scope SCOPE_CONVERGE;
 * - a hit on you: kick() jolts the camera a few centimetres, settling over SHAKE_SECONDS; a ram
 *   or a crash kicks harder (its `scale`) (never with `gentle`, the reduced-motion mode);
 * - aimed in (match v6): the arm pulls in over the shoulder (AIM_ARM), and the sniper's scope
 *   puts the lens at your eye (SCOPE_ARM, no shoulder), quickly (AIM_TIME) both ways. The zoom
 *   itself is the lens's field of view (RoyaleScene).
 *
 * Pure: no three.js or React. Nothing allocates per frame after construction. Tested in
 * __tests__/royale-camera.test.mts.
 *
 * Owner: Royale client.
 */
import { royale } from "@lofi/game-core";
import type { WorldVec3 } from "../../contracts";
import { Smoothed } from "../../battle/camera-director";
import { CHASE_TUNING, chasePose, clampChasePitch, dampArm, traceArm, type ChaseCollider, type ChaseTuning } from "../../battle/chase-camera";

/** Where the screen centre crosses the shot line, metres ahead of the chest. */
export const CONVERGE_DISTANCE = 18;

export const ROYALE_CHASE: ChaseTuning = {
  ...CHASE_TUNING,
  convergeDistance: CONVERGE_DISTANCE,
  armLength: 4.6,
  shoulder: 1.2,
  lift: 0.5,
};

/** The arm while gliding down from the rocket (m), and how fast it changes length (s). */
export const GLIDE_ARM = 9;
/** Aimed in: a shorter arm, tighter over the shoulder (m). */
export const AIM_ARM = 2.9;
export const AIM_SHOULDER = 1.12;
export const AIM_LIFT = 0.42;
/** The sniper's scope: the lens at your eye, on the aim line (m over the arm's pivot). */
export const SCOPE_ARM = 0;
export const SCOPE_LIFT = 0.18;
/** Aiming in and out, the arm moves this fast (s). */
export const AIM_TIME = 0.08;
/**
 * Aimed in, the screen centre crosses the shot line this far ahead (m): further than on foot, so
 * the crosshair stays on a rival at range (the scope looks straight along the aim).
 */
export const AIM_CONVERGE = 40;
export const SCOPE_CONVERGE = 150;
/**
 * At the wheel: a chase camera behind and above the car, centred on it (no shoulder offset),
 * pulled back further than on foot (m). The arm still pulls in for solids.
 */
export const DRIVE_ARM = 6.8;
export const DRIVE_LIFT = 1;
/**
 * On a ladder you hang 0.47 m off the wall, nearer than the arm's shortest pull-in: the camera
 * follows a point this far further out (m), so looking round never backs it into the wall.
 */
export const CLIMB_FOLLOW_OUT = 0.6;

/** Where the camera follows a climber from: its drawn feet pushed CLIMB_FOLLOW_OUT out from its ladder's face (metres). */
export function climbFollowOffset(climbing: number, world: royale.World = royale.world()): { x: number; z: number } {
  const climb = climbing >= 0 ? world.climbs[climbing] : undefined;
  if (!climb) return { x: 0, z: 0 };
  const [nx, nz] = royale.FACE_DIRS[climb.ladder.facing]!;
  return { x: nx * CLIMB_FOLLOW_OUT, z: nz * CLIMB_FOLLOW_OUT };
}
const ARM_LENGTH_TIME = 0.6;
/** A hit on you shakes the camera this far at first (m), settling over SHAKE_SECONDS. */
export const SHAKE_METRES = 0.035;
export const SHAKE_SECONDS = 0.2;
/** The most shake that stacks up from hits in a row (in kicks). */
const SHAKE_MAX = 1.6;
/** The most a kick's scale multiplies the shake (a truck's ram at full speed). */
export const SHAKE_SCALE_MAX = 4;

/** The camera keeps this far over the terrain and the water (m). */
export const TERRAIN_PAD = 0.45;
/** March step against the heightfield (m). */
const TERRAIN_STEP = 0.25;

const MM = 0.001;

/** The highest of the terrain and the water surface under (x, z), metres. */
export function floorAt(x: number, z: number, world: royale.World = royale.world()): number {
  const ground = royale.heightAtMilli(Math.round(x * 1000), Math.round(z * 1000), world) * MM;
  return Math.max(ground, world.waterLevelMilli * MM);
}

/**
 * Every solid structure as a camera collider, world metres (a box, or a cylinder for round
 * footprints). A climbable one (world.climbs) is solid up to its top, plus a box for each thing
 * standing on it (a hut's walls), so the camera can follow you up onto the top. Build once.
 */
export function royaleColliders(world: royale.World = royale.world()): ChaseCollider[] {
  const out: ChaseCollider[] = [];
  const climbs = new Map(world.climbs.map((c) => [c.structureIndex, c]));
  world.structures.forEach((s, index) => {
    if (!s.solid) return;
    const climb = climbs.get(index);
    const minY = s.y * MM - 1;
    const maxY = (climb ? climb.top.y : s.y + s.h) * MM;
    for (const r of climb?.blocks ?? []) {
      out.push({ kind: "box", minX: r.minX * MM, maxX: r.maxX * MM, minY: maxY, maxY: (s.y + s.h) * MM, minZ: r.minZ * MM, maxZ: r.maxZ * MM });
    }
    if (s.shape === "cylinder") {
      out.push({ kind: "cylinder", x: s.x * MM, z: s.z * MM, radius: (s.w / 2) * MM, minY, maxY });
    } else {
      out.push({
        kind: "box",
        minX: (s.x - s.w / 2) * MM,
        maxX: (s.x + s.w / 2) * MM,
        minY,
        maxY,
        minZ: (s.z - s.d / 2) * MM,
        maxZ: (s.z + s.d / 2) * MM,
      });
    }
  });
  return out;
}

/**
 * How far from `from` toward `to` (metres) the arm can reach before it comes within `pad`
 * over the floor (terrain or water). Marched every TERRAIN_STEP, then refined by bisection.
 */
export function traceFloor(from: WorldVec3, to: WorldVec3, pad: number, floor: (x: number, z: number) => number, step = TERRAIN_STEP): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dy, dz);
  if (!(length > 1e-6)) return 0;
  const blocked = (d: number): boolean => {
    const u = d / length;
    return from.y + dy * u < floor(from.x + dx * u, from.z + dz * u) + pad;
  };
  // A pivot already under the pad (a body wading deep): let the arm out and rely on the clamp.
  if (blocked(0)) return length;
  let free = 0;
  for (let d = step; ; d += step) {
    const at = Math.min(d, length);
    if (blocked(at)) {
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

/** What the camera follows this frame. */
export interface RoyaleCameraInput {
  /** Your drawn feet, metres. */
  x: number;
  y: number;
  z: number;
  /** False hides nothing but holds the camera where it is (knocked out). */
  visible: boolean;
  /** Gliding down from the rocket: the longer arm. */
  gliding: boolean;
  /** At the wheel of a car (x, y, z are the car's base): the chase arm, centred and higher. */
  driving?: boolean;
  /** At the wheel: the car's own arm and lift (default DRIVE_ARM and DRIVE_LIFT). */
  driveArm?: number;
  driveLift?: number;
  /** The controller's view (input/mapping.ts convention: a world facing yaw; pitch positive up). */
  yaw: number;
  pitch: number;
  /** Aimed in (down the sights: the shoulder arm), and through the sniper's scope (the eye). */
  aim?: boolean;
  scope?: boolean;
}

export class RoyaleCamera {
  /** Reduced motion: no glide between big jumps (a cut). */
  gentle = false;
  readonly position: WorldVec3 = { x: 0, y: 70, z: 10 };
  readonly target: WorldVec3 = { x: 0, y: 60, z: 0 };
  /** The arm's share of its free length after collisions (1: unobstructed), for tests. */
  armFraction = 1;

  private readonly tuning: ChaseTuning;
  private readonly colliders: readonly ChaseCollider[];
  private readonly floor: (x: number, z: number) => number;
  private readonly scratch: ChaseCollider[] = [];
  private readonly fx = new Smoothed();
  private readonly fy = new Smoothed();
  private readonly fz = new Smoothed();
  private readonly arm = new Smoothed();
  private readonly armLength = new Smoothed();
  private readonly shoulder = new Smoothed();
  private readonly lift = new Smoothed();
  private primed = false;
  /** Aimed in on the last update (leaving the aim moves the arm quickly too). */
  private aimed = false;
  /** Shake left (kicks; 0: still) and the shake's own clock (s). */
  private shake = 0;
  private shakeScale = 1;
  private shakeClock = 0;
  private readonly feet: WorldVec3 = { x: 0, y: 0, z: 0 };
  private readonly pivot: WorldVec3 = { x: 0, y: 0, z: 0 };
  private readonly desired: WorldVec3 = { x: 0, y: 0, z: 0 };

  constructor(world: royale.World = royale.world(), tuning: ChaseTuning = ROYALE_CHASE) {
    this.tuning = { ...tuning };
    this.colliders = royaleColliders(world);
    this.floor = (x, z) => floorAt(x, z, world);
  }

  get ready(): boolean {
    return this.primed;
  }

  reset(): void {
    this.primed = false;
    this.shake = 0;
    this.shakeScale = 1;
  }

  /**
   * A hit on you: jolt the view (nothing under reduced motion). `scale` swings it further (a ram
   * or a crash: up to SHAKE_SCALE_MAX); the biggest one still running sets the swing.
   */
  kick(strength = 1, scale = 1): void {
    if (this.gentle || !(strength > 0)) return;
    const swing = Math.max(1, Math.min(SHAKE_SCALE_MAX, Number.isFinite(scale) ? scale : 1));
    this.shakeScale = this.shake > 0 ? Math.max(this.shakeScale, swing) : swing;
    this.shake = Math.min(SHAKE_MAX, this.shake + strength);
  }

  /** The shake still running (kicks), for tests. */
  get shaking(): number {
    return this.shake;
  }

  update(dt: number, input: RoyaleCameraInput): this {
    const t = this.tuning;
    const step = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    const driving = input.driving === true && !input.gliding;
    const scope = input.scope === true && !driving && !input.gliding;
    const aim = (input.aim === true || scope) && !driving && !input.gliding;
    const wantArm = input.gliding ? GLIDE_ARM : driving ? (input.driveArm ?? DRIVE_ARM) : scope ? SCOPE_ARM : aim ? AIM_ARM : ROYALE_CHASE.armLength;
    const wantShoulder = driving || scope ? 0 : aim ? AIM_SHOULDER : ROYALE_CHASE.shoulder;
    const wantLift = driving ? (input.driveLift ?? DRIVE_LIFT) : scope ? SCOPE_LIFT : aim ? AIM_LIFT : ROYALE_CHASE.lift;
    const armTime = aim || this.aimed ? AIM_TIME : ARM_LENGTH_TIME;
    this.aimed = aim;
    if (input.visible) {
      if (!this.primed) {
        this.fx.snap(input.x);
        this.fy.snap(input.y);
        this.fz.snap(input.z);
        this.armLength.snap(wantArm);
        this.shoulder.snap(wantShoulder);
        this.lift.snap(wantLift);
        this.arm.snap(wantArm + wantShoulder);
        this.primed = true;
      } else {
        const jump = Math.hypot(input.x - this.fx.value, input.z - this.fz.value) > t.jumpDistance;
        if (jump && this.gentle) {
          this.fx.snap(input.x);
          this.fy.snap(input.y);
          this.fz.snap(input.z);
        }
        const xz = jump ? t.switchTime : t.followTime;
        // The glide's dive is fast: follow it tightly so the body stays framed.
        const y = input.gliding ? t.followTime : t.followTimeY;
        this.fx.step(input.x, xz, step);
        this.fy.step(input.y, y, step);
        this.fz.step(input.z, xz, step);
      }
    }
    if (!this.primed) return this;
    if (this.gentle) {
      this.armLength.snap(wantArm);
      this.shoulder.snap(wantShoulder);
      this.lift.snap(wantLift);
    } else {
      this.armLength.step(wantArm, armTime, step);
      this.shoulder.step(wantShoulder, armTime, step);
      this.lift.step(wantLift, armTime, step);
    }
    t.armLength = this.armLength.value;
    t.shoulder = this.shoulder.value;
    t.lift = this.lift.value;
    t.convergeDistance = scope ? SCOPE_CONVERGE : aim ? AIM_CONVERGE : ROYALE_CHASE.convergeDistance;

    this.feet.x = this.fx.value;
    this.feet.y = this.fy.value;
    this.feet.z = this.fz.value;
    chasePose(this.feet, input.yaw, clampChasePitch(input.pitch, t), this.pivot, this.desired, this.target, t);
    const full = Math.hypot(this.desired.x - this.pivot.x, this.desired.y - this.pivot.y, this.desired.z - this.pivot.z);
    const solids = traceArm(this.colliders, this.pivot, this.desired, t.probeRadius, Number.NEGATIVE_INFINITY, t.probeStep, this.scratch);
    // Only solids shorten the arm. Rising ground behind you lifts the camera over it instead
    // (the clamp below): pulling in put the lens in your head on every slope.
    const traced = Math.max(Math.min(t.minArm, full), solids);
    const arm = full > 0 ? dampArm(this.arm, traced, t.armOutTime, step) : 0;
    const u = full > 0 ? Math.min(1, arm / full) : 0;
    this.armFraction = u;
    this.position.x = this.pivot.x + (this.desired.x - this.pivot.x) * u;
    this.position.y = this.pivot.y + (this.desired.y - this.pivot.y) * u;
    this.position.z = this.pivot.z + (this.desired.z - this.pivot.z) * u;
    if (this.shake > 0) {
      if (this.gentle) this.shake = 0;
      this.shakeClock += step;
      const a = SHAKE_METRES * this.shakeScale * Math.min(1, this.shake);
      this.position.x += Math.sin(this.shakeClock * 71) * a;
      this.position.y += Math.sin(this.shakeClock * 53 + 1.3) * a;
      this.position.z += Math.sin(this.shakeClock * 61 + 2.1) * a;
      this.shake = Math.max(0, this.shake - step / SHAKE_SECONDS);
      if (this.shake === 0) this.shakeScale = 1;
    }
    // Wherever it ended up, never under the ground or the sea.
    const floorY = this.floor(this.position.x, this.position.z) + TERRAIN_PAD;
    if (this.position.y < floorY) {
      this.position.y = floorY;
      // Lifted over a slope, it may rise into a solid the arm passed under (a lookout on a
      // hillside): pull it in along the line from the pivot until it's clear again.
      const dx = this.position.x - this.pivot.x;
      const dy = this.position.y - this.pivot.y;
      const dz = this.position.z - this.pivot.z;
      const length = Math.hypot(dx, dy, dz);
      const clear = length > 1e-6 ? traceArm(this.colliders, this.pivot, this.position, t.probeRadius, Number.NEGATIVE_INFINITY, t.probeStep, this.scratch) : length;
      if (clear < length - 1e-4) {
        const k = clear / length;
        this.position.x = this.pivot.x + dx * k;
        this.position.y = this.pivot.y + dy * k;
        this.position.z = this.pivot.z + dz * k;
        this.position.y = Math.max(this.position.y, this.floor(this.position.x, this.position.z) + TERRAIN_PAD);
      }
    }
    return this;
  }
}
