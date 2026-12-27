/**
 * Open world: line of sight. A cheap integer check: the line is sampled every sightStepMilli against the terrain and the
 * solids that stop sight (FLAG.sight), each over its own span.
 */
import { FLAG, blocked } from "./colliders";
import { heightAt } from "./field";
import { floorDiv, lengthMilli } from "./imath";
import type { OpenWorld } from "./world";

/** The first sample where the line from a to b is blocked (by the terrain or a sight solid), or null when it is clear. */
export function sightBlock(
  world: OpenWorld,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): { x: number; y: number; z: number } | null {
  const step = world.rules.sightStepMilli;
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const steps = Math.max(1, floorDiv(lengthMilli(dx, dz) + step - 1, step));
  const f = world.field;
  const cs = world.colliders;
  for (let i = 1; i < steps; i += 1) {
    const px = ax + floorDiv(dx * i, steps);
    const py = ay + floorDiv(dy * i, steps);
    const pz = az + floorDiv(dz * i, steps);
    // A point at height py meets a solid whose span holds it (bottom <= py < top).
    if (heightAt(f, px, pz) > py || blocked(cs, px, pz, 0, py, py + 1, FLAG.sight)) return { x: px, y: py, z: pz };
  }
  return null;
}

export function lineOfSight(world: OpenWorld, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  return sightBlock(world, ax, ay, az, bx, by, bz) === null;
}
