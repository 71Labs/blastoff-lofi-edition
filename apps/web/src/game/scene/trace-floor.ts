import type { WorldVec3 } from "../contracts";

/** March step against the heightfield (m). */
const TERRAIN_STEP = 0.25;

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
