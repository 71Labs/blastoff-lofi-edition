/** Which way the thing a round of snow burst on faces, so the splat lies flat on it. */
import { royale } from "@lofi/game-core";
import type { Vector3 } from "three";
import type { ChaseCollider } from "../../battle/chase-camera";
import { royaleColliders } from "./royale-camera";

/** The ground is this near under it, or it's a wall (m). */
const GROUND_NEAR = 0.3;
/** How near a wall's face counts as that wall (m). */
const WALL_NEAR = 0.6;
/** The slope is read this far either side (m). */
const SLOPE_STEP = 0.35;

let colliders: ChaseCollider[] | null = null;

const height = (x: number, z: number): number => royale.heightAtMilli(Math.round(x * 1000), Math.round(z * 1000)) * 0.001;

/** Writes the surface's outward normal at `at` (m) to `out`; `back` (the way the round came from) when nothing's near. */
export function surfaceNormal(at: Vector3, back: Vector3, out: Vector3): Vector3 {
  if (at.y - height(at.x, at.z) < GROUND_NEAR) {
    const dx = height(at.x + SLOPE_STEP, at.z) - height(at.x - SLOPE_STEP, at.z);
    const dz = height(at.x, at.z + SLOPE_STEP) - height(at.x, at.z - SLOPE_STEP);
    return out.set(-dx, 2 * SLOPE_STEP, -dz).normalize();
  }
  colliders ??= royaleColliders();
  let best = WALL_NEAR;
  out.copy(back);
  for (const c of colliders) {
    if (c.kind === "ramp") continue;
    if (at.y > c.maxY + WALL_NEAR || at.y < c.minY) continue;
    if (c.kind === "cylinder") {
      const x = at.x - c.x;
      const z = at.z - c.z;
      const r = Math.hypot(x, z);
      const off = Math.abs(r - c.radius);
      if (off < best && r > 1e-3) {
        best = off;
        out.set(x / r, 0, z / r);
      }
      continue;
    }
    if (at.x < c.minX - best || at.x > c.maxX + best || at.z < c.minZ - best || at.z > c.maxZ + best) continue;
    const faces: readonly (readonly [number, number, number, number])[] = [
      [Math.abs(at.x - c.minX), -1, 0, 0],
      [Math.abs(at.x - c.maxX), 1, 0, 0],
      [Math.abs(at.z - c.minZ), 0, 0, -1],
      [Math.abs(at.z - c.maxZ), 0, 0, 1],
      [Math.abs(at.y - c.maxY), 0, 1, 0],
    ];
    for (const [off, x, y, z] of faces)
      if (off < best && x * back.x + y * back.y + z * back.z > 0) {
        best = off;
        out.set(x, y, z);
      }
  }
  return out;
}
