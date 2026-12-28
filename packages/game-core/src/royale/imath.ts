/**
 * Integer helpers for the royale world. Everything the island is built from goes through
 * these, so the heightfield is the same bit for bit on every JS engine: only +, -, *, the
 * correctly rounded / and sqrt of IEEE 754, and floor. No sin, cos, atan2, pow or hypot
 * (their last bits differ between engines).
 */
import { hashSeed, mix32 } from "../prng";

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

/** Length of (dx, dz), floored to the millimetre. */
export function lengthMilli(dx: number, dz: number): number {
  return isqrt(dx * dx + dz * dz);
}

export function clampInt(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

/** Where `value` sits between lo and hi, as permille clamped to 0..1000. */
export function rampPermille(value: number, lo: number, hi: number): number {
  if (hi === lo) return value >= hi ? 1000 : 0;
  if (hi > lo) {
    if (value <= lo) return 0;
    if (value >= hi) return 1000;
    return floorDiv((value - lo) * 1000, hi - lo);
  }
  if (value >= lo) return 0;
  if (value <= hi) return 1000;
  return floorDiv((lo - value) * 1000, lo - hi);
}

/** Smoothstep on permille: 3t² - 2t³, in and out of 0..1000. */
export function smoothPermille(t: number): number {
  const c = clampInt(t, 0, 1000);
  return floorDiv(c * c * (3000 - 2 * c), 1_000_000);
}

/** a + (b - a) * t / 1000, floored. */
export function lerpPermille(a: number, b: number, t: number): number {
  return a + floorDiv((b - a) * t, 1000);
}

/** A uint32 hash of integer parts and a salt, well mixed (safe for small moduli). */
export function hashInts(salt: number, ...parts: number[]): number {
  return mix32(hashSeed([salt, ...parts]));
}

/** A lattice value in -1000..1000. */
function latticeValue(ix: number, iz: number, salt: number): number {
  return (hashInts(salt, ix, iz) % 2001) - 1000;
}

/**
 * Value noise in -1000..1000: integer lattice values every `wavelength` mm, blended with
 * smoothstep weights. Integer in, integer out.
 */
export function valueNoise(x: number, z: number, wavelength: number, salt: number): number {
  const gx = floorDiv(x, wavelength);
  const gz = floorDiv(z, wavelength);
  const tx = smoothPermille(floorDiv((x - gx * wavelength) * 1000, wavelength));
  const tz = smoothPermille(floorDiv((z - gz * wavelength) * 1000, wavelength));
  const a = latticeValue(gx, gz, salt);
  const b = latticeValue(gx + 1, gz, salt);
  const c = latticeValue(gx, gz + 1, salt);
  const d = latticeValue(gx + 1, gz + 1, salt);
  const top = a * 1000 + (b - a) * tx;
  const bottom = c * 1000 + (d - c) * tx;
  return floorDiv(top * 1000 + (bottom - top) * tz, 1_000_000);
}

/** Two octaves of value noise, in about -1000..1000. */
export function fbmNoise(x: number, z: number, wavelength: number, salt: number): number {
  const low = valueNoise(x, z, wavelength, salt);
  const high = valueNoise(x, z, floorDiv(wavelength, 2), salt + 7919);
  return floorDiv(low * 2 + high, 3);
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

/** FNV-1a over 32-bit integers, as 8 hex digits. */
export function hashInt32s(values: ArrayLike<number>, seed = 0x811c9dc5): string {
  let h = seed >>> 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i]! | 0;
    for (let shift = 0; shift < 32; shift += 8) {
      h ^= (v >>> shift) & 0xff;
      h = Math.imul(h, 16777619) >>> 0;
    }
  }
  return h.toString(16).padStart(8, "0");
}
