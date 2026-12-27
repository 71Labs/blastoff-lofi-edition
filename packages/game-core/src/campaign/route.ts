/** Campaign: where a body can be put down (the client's teleports). Integer millimetres in and out. */
import { FLAG, blocked } from "../open-world/colliders";
import { FOOTING, groundFooting } from "../open-world/footing";
import type { OpenWorld } from "../open-world/world";

export interface Point {
  x: number;
  z: number;
}

/** Whether a body can stand at (x, z): ground footing (land, a deck or shallow water) with nothing solid within its radius at any height it reaches. */
export function standable(world: OpenWorld, x: number, z: number): boolean {
  const footing = groundFooting(world, x, z);
  if (footing === FOOTING.none) return false;
  return !blocked(world.colliders, x, z, world.rules.bodyRadiusMilli + 200, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, FLAG.move);
}

/** The nearest spot to (x, z) within maxMilli a body can stand on (rings 1 m apart, 16 to 64 points round), or null. */
export function clearSpot(world: OpenWorld, x: number, z: number, maxMilli = 40_000): Point | null {
  if (standable(world, x, z)) return { x, z };
  for (let r = 1000; r <= maxMilli; r += 1000) {
    const steps = Math.min(64, Math.max(16, Math.round(r / 1000) * 4));
    for (let k = 0; k < steps; k += 1) {
      const a = (k / steps) * Math.PI * 2;
      const px = x + Math.round(Math.cos(a) * r);
      const pz = z + Math.round(Math.sin(a) * r);
      if (standable(world, px, pz)) return { x: px, z: pz };
    }
  }
  return null;
}
