/**
 * Open world: what a body stands on, within the limits of world.rules.
 *
 *   groundFooting   the ground level at (x, z): land, shallow water (wade), a deck, or none
 *                   (off the field, deep water, too steep, or within a body's radius of a solid
 *                   that reaches the body's height there).
 *   footingFor      adds what depends on a body's height y: a platform's top it stands on, deep
 *                   water it swims in (also under a high deck), with the height its feet go to.
 *   clearWalk       whether a body can walk the straight line from a to b.
 */
import { FLAG, blocked, deckTopAt, platformAt, platformTop, topBelow } from "./colliders";
import { heightAt, inside, slopeAt } from "./field";
import { floorDiv, lengthMilli } from "./imath";
import type { OpenWorld } from "./world";

/** What a body is on. */
export const FOOTING = { none: 0, land: 1, wade: 2, deck: 3, swim: 4, top: 5 } as const;
export type Footing = (typeof FOOTING)[keyof typeof FOOTING];

/** Where footingFor puts the height a body's feet go to (one query at a time, no allocation). */
export interface SurfaceProbe {
  y: number;
}

/**
 * The ground level at (x, z): a deck carries a body; otherwise it needs a body's radius clear of
 * movement solids that reach up to its height (bodyHeightMilli over the terrain), water no deeper
 * than wadeDepthMilli and a slope within maxSlopePermille.
 */
export function groundFooting(world: OpenWorld, x: number, z: number): Footing {
  const f = world.field;
  if (!inside(f, x, z)) return FOOTING.none;
  if (deckTopAt(world.colliders, x, z) !== null) return FOOTING.deck;
  const r = world.rules;
  const h = heightAt(f, x, z);
  if (blocked(world.colliders, x, z, r.bodyRadiusMilli, Number.NEGATIVE_INFINITY, h + r.bodyHeightMilli, FLAG.move)) return FOOTING.none;
  const depth = world.waterMilli - h;
  if (depth > r.wadeDepthMilli) return FOOTING.none;
  if (slopeAt(f, x, z) > r.maxSlopePermille) return FOOTING.none;
  return depth > 0 ? FOOTING.wade : FOOTING.land;
}

/** The height a body stands at over (x, z): a deck's top where there is one, else the terrain. */
export function standY(world: OpenWorld, x: number, z: number): number {
  return deckTopAt(world.colliders, x, z) ?? heightAt(world.field, x, z);
}

/**
 * Whether a body at (x, z) swims there: water it can't stand in (deeper than wading, or a bank
 * too steep to stand on), on the field, a body's radius clear of solids that stop swimmers, and
 * not under a deck too low to pass beneath.
 */
export function swimAt(world: OpenWorld, x: number, z: number): boolean {
  const f = world.field;
  if (!inside(f, x, z)) return false;
  const r = world.rules;
  const depth = world.waterMilli - heightAt(f, x, z);
  if (depth <= 0) return false;
  if (depth <= r.wadeDepthMilli && slopeAt(f, x, z) <= r.maxSlopePermille) return false;
  const deck = deckTopAt(world.colliders, x, z);
  if (deck !== null && deck - world.waterMilli < r.deckHeadroomMilli) return false;
  const feet = world.waterMilli - r.swimDepthMilli;
  return !blocked(world.colliders, x, z, r.bodyRadiusMilli, Number.NEGATIVE_INFINITY, feet + r.bodyHeightMilli, FLAG.swim);
}

/** Where a swimmer's feet are over (x, z): swimDepthMilli under the surface, or on the bed where it's shallower. */
export function swimY(world: OpenWorld, x: number, z: number): number {
  return Math.max(world.waterMilli - world.rules.swimDepthMilli, heightAt(world.field, x, z));
}

/**
 * What a body at height y over (x, z) is on, and (in out.y) the height its feet go to: a
 * platform's top (at its height or a snap under it), the ground level (groundFooting, at
 * standY), deep water (swim, at swimY), or none (out.y the terrain). A body well under a high
 * deck is under it, so it swims there.
 */
export function footingFor(world: OpenWorld, x: number, z: number, y: number, out: SurfaceProbe): Footing {
  const cs = world.colliders;
  const top = platformAt(cs, x, z, y, world.rules.topSnapMilli);
  if (top >= 0) {
    out.y = platformTop(cs, top);
    return FOOTING.top;
  }
  const ground = groundFooting(world, x, z);
  if (ground !== FOOTING.none) {
    const stand = standY(world, x, z);
    if (ground === FOOTING.deck && y <= stand - world.rules.deckUnderMilli && swimAt(world, x, z)) {
      out.y = swimY(world, x, z);
      return FOOTING.swim;
    }
    out.y = stand;
    return ground;
  }
  if (swimAt(world, x, z)) {
    out.y = swimY(world, x, z);
    return FOOTING.swim;
  }
  out.y = heightAt(world.field, x, z);
  return FOOTING.none;
}

/** The highest thing under a body at height y over (x, z): the ground (or a deck), the water, or a solid's top no higher than y. */
export function groundUnder(world: OpenWorld, x: number, z: number, y: number): number {
  const solid = topBelow(world.colliders, x, z, y);
  const ground = Math.max(standY(world, x, z), world.waterMilli);
  return solid !== null && solid > ground ? solid : ground;
}

/**
 * Whether a body can walk the straight line from a to b: every walkStepMilli it has ground
 * footing, and the stand height never rises or falls more than stepUpMilli between samples
 * (the nav graph's link test).
 */
export function clearWalk(world: OpenWorld, ax: number, az: number, bx: number, bz: number): boolean {
  const step = world.rules.walkStepMilli;
  const rise = world.rules.stepUpMilli;
  const dx = bx - ax;
  const dz = bz - az;
  const steps = Math.max(1, floorDiv(lengthMilli(dx, dz) + step - 1, step));
  let last = standY(world, ax, az);
  if (groundFooting(world, ax, az) === FOOTING.none) return false;
  for (let i = 1; i <= steps; i += 1) {
    const px = ax + floorDiv(dx * i, steps);
    const pz = az + floorDiv(dz * i, steps);
    if (groundFooting(world, px, pz) === FOOTING.none) return false;
    const y = standY(world, px, pz);
    if (y - last > rise || last - y > rise) return false;
    last = y;
  }
  return true;
}
