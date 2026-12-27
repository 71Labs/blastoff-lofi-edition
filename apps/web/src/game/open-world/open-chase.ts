/**
 * The open world's chase camera: the battle's over-the-shoulder spring arm
 * (battle/chase-camera.ts: chasePose, traceArm, dampArm, the pitch clamp) on chapter 1's world.
 *
 * - Solids: the open-world colliders near you (their 8 m buckets within NEAR_METRES), each a
 *   box or a cylinder over its span, and the piers as ramps with a thin deck; the near set is
 *   gathered again only when you cross into another bucket. They shorten the arm (in at once,
 *   back out on a spring).
 * - Terrain and sea: rising ground behind you lifts the camera over it (TERRAIN_PAD) rather
 *   than pulling it into your head; if a crest then cuts the line from your shoulder to the
 *   lens (scene/trace-floor.ts), the arm comes in to it. A lift that puts the lens in a
 *   solid pulls in along the arm too.
 * - Traversal: the chapter's decks (thin slabs) and lift cars (slabs that move: their floors
 *   come in with each update) are solids for the arm too.
 * - Modes: `armExtra`, `liftExtra` and `shoulderScale` stretch, raise and centre the arm (on a
 *   ladder, a zipline, a ledge: OpenPlay eases them in and out).
 * - Teleports snap (no glide across the island).
 *
 * Pure: no three.js or React; nothing allocates per frame once the near set is built.
 */
import { openWorld, type campaign } from "@lofi/game-core";
import type { WorldVec3 } from "@/game/contracts";
import { Smoothed } from "@/game/battle/camera-director";
import { CHASE_TUNING, chasePose, clampChasePitch, dampArm, traceArm, type ChaseCollider, type ChaseTuning } from "@/game/battle/chase-camera";
import { traceFloor } from "@/game/scene/trace-floor";

type OpenWorld = campaign.ChapterWorld["world"];

export const OPEN_CHASE: ChaseTuning = {
  ...CHASE_TUNING,
  armLength: 5.2,
  shoulder: 0.75,
  lift: 0.5,
  convergeDistance: 18,
  near: 0.25,
};

/** Solids within this far of you (m, by bucket) are tested against the arm. */
const NEAR_METRES = 24;
/** The lens keeps this far over the terrain and the sea (m). */
export const TERRAIN_PAD = 0.45;
/** A pier's deck is solid this deep under its top (m). */
const DECK_DEPTH = 0.4;
/** A traversal deck, and a lift car's floor, are solid this deep under their tops (m). */
const PLATFORM_DEPTH = 0.25;
/** The lowest a solid reaches, for the camera (m): footprints anchored into the terrain go no deeper. */
const SOLID_FLOOR = -60;
const MM = 0.001;

export interface OpenChaseInput {
  /** Your drawn feet (m). */
  x: number;
  y: number;
  z: number;
  /** The controller's view (input/mapping.ts convention). */
  yaw: number;
  pitch: number;
  /** Changes on a teleport: the camera snaps. */
  teleports: number;
  /** Each lift car's floor now (m), in the traversal's lift order. */
  liftFloors?: ArrayLike<number>;
  /** The mode's arm: longer by armExtra (m), the pivot raised by liftExtra (m), the shoulder offset scaled. */
  armExtra?: number;
  liftExtra?: number;
  shoulderScale?: number;
}

/** A traversal platform (a deck, a lift car's floor) as a thin camera slab (m). */
function platformCollider(area: campaign.ChapterWorld["traversal"]["decks"][number]["area"], y: number): ChaseCollider {
  if (area.shape === "cylinder") return { kind: "cylinder", x: area.x * MM, z: area.z * MM, radius: area.radius * MM, minY: y - PLATFORM_DEPTH, maxY: y };
  return { kind: "box", minX: area.minX * MM, maxX: area.maxX * MM, minY: y - PLATFORM_DEPTH, maxY: y, minZ: area.minZ * MM, maxZ: area.maxZ * MM };
}

function boundsOf(c: ChaseCollider): { minX: number; maxX: number; minZ: number; maxZ: number } {
  return c.kind === "cylinder" ? { minX: c.x - c.radius, maxX: c.x + c.radius, minZ: c.z - c.radius, maxZ: c.z + c.radius } : c;
}

/** The traversal's decks and lift cars as camera colliders (m); the cars' heights are set from the lifts' floors each update. */
function traversalColliders(traversal: campaign.ChapterWorld["traversal"]): { decks: ChaseCollider[]; cars: ChaseCollider[] } {
  return {
    decks: traversal.decks.map((d) => platformCollider(d.area, d.y * MM)),
    cars: traversal.lifts.map((l) => platformCollider(l.area, l.bottom * MM)),
  };
}

/** Every solid and pier of the world as a camera collider (m), by index: solids first, then the piers. */
export function openColliders(world: OpenWorld): { solids: (ChaseCollider | null)[]; decks: ChaseCollider[] } {
  const cs = world.colliders;
  const solids = cs.solids.map((s): ChaseCollider | null => {
    if ((s.flags & (openWorld.FLAG.move | openWorld.FLAG.sight)) === 0) return null;
    const minY = Math.max(SOLID_FLOOR, s.yMin * MM);
    const maxY = s.yMax * MM;
    if (s.round === 1) return { kind: "cylinder", x: s.x * MM, z: s.z * MM, radius: s.radius * MM, minY, maxY };
    return { kind: "box", minX: s.minX * MM, maxX: s.maxX * MM, minY, maxY, minZ: s.minZ * MM, maxZ: s.maxZ * MM };
  });
  const decks = cs.decks.map((d): ChaseCollider => {
    const dx = (d.bx - d.ax) * MM;
    const dz = (d.bz - d.az) * MM;
    const length = Math.hypot(dx, dz) || 1;
    return {
      kind: "ramp",
      fromX: d.ax * MM,
      fromY: d.ay * MM,
      fromZ: d.az * MM,
      dirX: dx / length,
      dirZ: dz / length,
      length,
      rise: (d.by - d.ay) * MM,
      halfWidth: d.halfWidth * MM,
      bottomY: Math.min(d.ay, d.by) * MM - DECK_DEPTH,
      minX: d.minX * MM,
      maxX: d.maxX * MM,
      minZ: d.minZ * MM,
      maxZ: d.maxZ * MM,
    };
  });
  return { solids, decks };
}

export class OpenChaseCamera {
  readonly position: WorldVec3 = { x: 0, y: 2, z: 5 };
  readonly target: WorldVec3 = { x: 0, y: 1, z: 0 };
  /** The arm's share of its free length after collisions (1: unobstructed). */
  armFraction = 1;

  private readonly world: OpenWorld;
  private readonly tuning: ChaseTuning;
  private readonly all: { solids: (ChaseCollider | null)[]; decks: ChaseCollider[] };
  private readonly traversal: { decks: ChaseCollider[]; cars: ChaseCollider[] };
  private readonly work: ChaseTuning;
  private readonly near: ChaseCollider[] = [];
  private readonly seen: Int32Array;
  private readonly scratch: ChaseCollider[] = [];
  private readonly floor: (x: number, z: number) => number;
  private nearKey = -1;
  private stamp = 0;
  private readonly fx = new Smoothed();
  private readonly fy = new Smoothed();
  private readonly fz = new Smoothed();
  private readonly arm = new Smoothed();
  private primed = false;
  private teleports = -1;
  private readonly feet: WorldVec3 = { x: 0, y: 0, z: 0 };
  private readonly pivot: WorldVec3 = { x: 0, y: 0, z: 0 };
  private readonly desired: WorldVec3 = { x: 0, y: 0, z: 0 };

  constructor(world: OpenWorld, tuning: ChaseTuning = OPEN_CHASE, traversal?: campaign.ChapterWorld["traversal"]) {
    this.world = world;
    this.tuning = tuning;
    this.work = { ...tuning };
    this.all = openColliders(world);
    this.traversal = traversal ? traversalColliders(traversal) : { decks: [], cars: [] };
    this.seen = new Int32Array(this.all.solids.length);
    const field = world.field;
    const water = world.waterMilli * MM;
    this.floor = (x, z) => Math.max(water, openWorld.heightAt(field, Math.round(x / MM), Math.round(z / MM)) * MM);
  }

  reset(): void {
    this.primed = false;
  }

  /** The ground or the sea under (x, z) m, whichever is higher. */
  floorAt(x: number, z: number): number {
    return this.floor(x, z);
  }

  /** The colliders in the buckets within NEAR_METRES of (x, z) m, gathered again when (x, z) moves to another bucket. */
  private gather(x: number, z: number): void {
    const cs = this.world.colliders;
    const bx = Math.floor((x / MM - cs.originXMilli) / cs.bucketMilli);
    const bz = Math.floor((z / MM - cs.originZMilli) / cs.bucketMilli);
    const key = bz * 4096 + bx;
    if (key === this.nearKey) return;
    this.nearKey = key;
    this.stamp += 1;
    this.near.length = 0;
    const reach = Math.ceil(NEAR_METRES / (cs.bucketMilli * MM));
    for (let iz = Math.max(0, bz - reach); iz <= Math.min(cs.bucketsZ - 1, bz + reach); iz += 1) {
      for (let ix = Math.max(0, bx - reach); ix <= Math.min(cs.bucketsX - 1, bx + reach); ix += 1) {
        for (const i of cs.solidBuckets[iz * cs.bucketsX + ix]!) {
          if (this.seen[i] === this.stamp) continue;
          this.seen[i] = this.stamp;
          const c = this.all.solids[i];
          if (c) this.near.push(c);
        }
      }
    }
    for (const d of this.all.decks) {
      if (d.kind === "ramp" && d.maxX >= x - NEAR_METRES && d.minX <= x + NEAR_METRES && d.maxZ >= z - NEAR_METRES && d.minZ <= z + NEAR_METRES) this.near.push(d);
    }
    for (const list of [this.traversal.decks, this.traversal.cars]) {
      for (const c of list) {
        const b = boundsOf(c);
        if (b.maxX >= x - NEAR_METRES && b.minX <= x + NEAR_METRES && b.maxZ >= z - NEAR_METRES && b.minZ <= z + NEAR_METRES) this.near.push(c);
      }
    }
  }

  /**
   * How far (m) a lens can go from `from` toward `to` before a solid near `from` (or the ground at
   * `to`) is within `pad` of it: the conversation's two-shot pulls in to it.
   */
  clearance(from: WorldVec3, to: WorldVec3, pad = 0.3): number {
    this.gather(from.x, from.z);
    return traceArm(this.near, from, to, pad, this.floor(to.x, to.z), this.tuning.probeStep, this.scratch);
  }

  update(dt: number, input: OpenChaseInput): this {
    const base = this.tuning;
    const t = this.work;
    t.armLength = base.armLength + (input.armExtra ?? 0);
    t.lift = base.lift + (input.liftExtra ?? 0);
    t.shoulder = base.shoulder * (input.shoulderScale ?? 1);
    if (input.liftFloors) {
      const cars = this.traversal.cars;
      for (let i = 0; i < cars.length && i < input.liftFloors.length; i += 1) {
        const c = cars[i]!;
        if (c.kind === "ramp") continue;
        c.maxY = input.liftFloors[i]!;
        c.minY = c.maxY - PLATFORM_DEPTH;
      }
    }
    const step = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    if (!this.primed || input.teleports !== this.teleports) {
      this.fx.snap(input.x);
      this.fy.snap(input.y);
      this.fz.snap(input.z);
      this.arm.snap(t.armLength + t.shoulder);
      this.primed = true;
      this.teleports = input.teleports;
    } else {
      this.fx.step(input.x, t.followTime, step);
      this.fy.step(input.y, t.followTimeY, step);
      this.fz.step(input.z, t.followTime, step);
    }
    this.gather(input.x, input.z);

    this.feet.x = this.fx.value;
    this.feet.y = this.fy.value;
    this.feet.z = this.fz.value;
    chasePose(this.feet, input.yaw, clampChasePitch(input.pitch, t), this.pivot, this.desired, this.target, t);
    const full = Math.hypot(this.desired.x - this.pivot.x, this.desired.y - this.pivot.y, this.desired.z - this.pivot.z);
    const solids = traceArm(this.near, this.pivot, this.desired, t.probeRadius, Number.NEGATIVE_INFINITY, t.probeStep, this.scratch);
    const traced = Math.max(Math.min(t.minArm, full), solids);
    const arm = full > 0 ? dampArm(this.arm, traced, t.armOutTime, step) : 0;
    const u = full > 0 ? Math.min(1, arm / full) : 0;
    this.armFraction = u;
    const p = this.position;
    p.x = this.pivot.x + (this.desired.x - this.pivot.x) * u;
    p.y = this.pivot.y + (this.desired.y - this.pivot.y) * u;
    p.z = this.pivot.z + (this.desired.z - this.pivot.z) * u;

    // Never under the ground or the sea: lift the lens over it.
    const floorY = this.floor(p.x, p.z) + TERRAIN_PAD;
    if (p.y < floorY) p.y = floorY;
    // A crest between your shoulder and the lens, or a solid the lift put it in: in along the arm to it.
    const dx = p.x - this.pivot.x;
    const dy = p.y - this.pivot.y;
    const dz = p.z - this.pivot.z;
    const length = Math.hypot(dx, dy, dz);
    if (length > 1e-6) {
      const ground = traceFloor(this.pivot, p, TERRAIN_PAD * 0.5, this.floor);
      const clear = Math.min(ground, traceArm(this.near, this.pivot, p, t.probeRadius, Number.NEGATIVE_INFINITY, t.probeStep, this.scratch));
      if (clear < length - 1e-4) {
        const k = Math.max(0, clear) / length;
        p.x = this.pivot.x + dx * k;
        p.y = this.pivot.y + dy * k;
        p.z = this.pivot.z + dz * k;
        this.armFraction *= k;
      }
    }
    return this;
  }
}
