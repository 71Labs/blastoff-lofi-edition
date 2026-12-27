/**
 * Integer helpers for the open-world engine. Only +, -, *, the correctly rounded / and sqrt of
 * IEEE 754, and floor: the same bits on every JS engine.
 */
import { AIM_STEPS, AIM_VECTORS } from "../input";

/** floor(a / b) for integers (b > 0). */
export function floorDiv(a: number, b: number): number {
  return Math.floor(a / b);
}

/** a / b rounded half away from zero (b > 0). */
export function roundDiv(a: number, b: number): number {
  return a < 0 ? -Math.round(-a / b) : Math.round(a / b);
}

/** floor(sqrt(n)) for a non-negative integer n (0 for n <= 0). */
export function isqrt(n: number): number {
  if (n <= 0) return 0;
  let root = Math.floor(Math.sqrt(n));
  while (root * root > n) root -= 1;
  while ((root + 1) * (root + 1) <= n) root += 1;
  return root;
}

/** ceil(sqrt(n)) for a non-negative integer n. */
function isqrtCeil(n: number): number {
  const root = isqrt(n);
  return root * root === n ? root : root + 1;
}

/** Length of (dx, dz), floored to the millimetre. */
export function lengthMilli(dx: number, dz: number): number {
  return isqrt(dx * dx + dz * dz);
}

export function clampInt(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

/** Closest point on segment a->b to p: the distance (mm) and where along it, t in 0..4096. */
export function projectOnSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { distance: number; t: number } {
  const abx = bx - ax;
  const abz = bz - az;
  const apx = px - ax;
  const apz = pz - az;
  const den = abx * abx + abz * abz;
  const num = apx * abx + apz * abz;
  if (den === 0 || num <= 0) return { distance: lengthMilli(apx, apz), t: 0 };
  if (num >= den) return { distance: lengthMilli(px - bx, pz - bz), t: 4096 };
  const t = floorDiv(num * 4096, den);
  const cx = ax + floorDiv(abx * t, 4096);
  const cz = az + floorDiv(abz * t, 4096);
  return { distance: lengthMilli(px - cx, pz - cz), t };
}

/**
 * The ground velocity for a stick and a pace: pace × move / length, where length is the stick's
 * length but never less than `stickMax` (a part-way stick walks slower; a diagonal is scaled back
 * to the pace).
 */
export function stickVelocity(moveX: number, moveZ: number, pace: number, stickMax: number): [number, number] {
  const length2 = moveX * moveX + moveZ * moveZ;
  if (length2 === 0 || pace <= 0) return [0, 0];
  const length = Math.max(stickMax, isqrtCeil(length2));
  return [roundDiv(pace * moveX, length) + 0, roundDiv(pace * moveZ, length) + 0];
}

/** The aim step (AIM_VECTORS index, 256 a turn) pointing along (dx, dz): largest dot product, lowest on a tie. */
export function aimToward(dx: number, dz: number): number {
  let best = 0;
  let bestDot = Number.NEGATIVE_INFINITY;
  for (let step = 0; step < AIM_STEPS; step += 1) {
    // (Read by index: taking the pair apart makes garbage, 256 times a call, many calls a tick.)
    const aim = AIM_VECTORS[step]!;
    const dot = aim[0] * dx + aim[1] * dz;
    if (dot > bestDot) {
      best = step;
      bestDot = dot;
    }
  }
  return best;
}
