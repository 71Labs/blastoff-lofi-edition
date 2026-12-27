/**
 * Campaign: integer helpers for building worlds (ramp, smoothstep, lerp and value
 * noise, with a hash that allocates nothing so a 513 x 513 field builds fast). Only +, -,
 * *, Math.imul, the correctly rounded / and sqrt of IEEE 754, and floor: the same bits on every
 * JS engine. No Math.random, no Date, no sin/cos/atan2/pow/hypot.
 */
import { clampInt, floorDiv } from "../open-world/imath";

export { clampInt, floorDiv, lengthMilli } from "../open-world/imath";

/** Where `value` sits between lo and hi, as permille clamped to 0..1000 (hi < lo counts down). */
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

/** A well-mixed uint32 of a salt and two integers (murmur3's fmix32 over an FNV-style fold). */
export function hash3(salt: number, a: number, b: number): number {
  let h = Math.imul(salt ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ a, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h ^ b, 0x27d4eb2f);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function lattice(ix: number, iz: number, salt: number): number {
  return (hash3(salt, ix, iz) % 2001) - 1000;
}

/** Value noise in -1000..1000: lattice values every `wavelength` mm, blended by smoothstep. */
export function valueNoise(x: number, z: number, wavelength: number, salt: number): number {
  const gx = Math.floor(x / wavelength);
  const gz = Math.floor(z / wavelength);
  const tx = smoothPermille(Math.floor(((x - gx * wavelength) * 1000) / wavelength));
  const tz = smoothPermille(Math.floor(((z - gz * wavelength) * 1000) / wavelength));
  const a = lattice(gx, gz, salt);
  const b = lattice(gx + 1, gz, salt);
  const c = lattice(gx, gz + 1, salt);
  const d = lattice(gx + 1, gz + 1, salt);
  const top = a * 1000 + (b - a) * tx;
  const bottom = c * 1000 + (d - c) * tx;
  return Math.floor((top * 1000 + (bottom - top) * tz) / 1_000_000);
}

/** Two octaves of value noise (the second at half the wavelength), about -1000..1000. */
export function fbmNoise(x: number, z: number, wavelength: number, salt: number): number {
  const low = valueNoise(x, z, wavelength, salt);
  const high = valueNoise(x, z, floorDiv(wavelength, 2), salt + 7919);
  return floorDiv(low * 2 + high, 3);
}

/** FNV-1a over 32-bit integers, folded into `h` (start with FNV_SEED). */
export const FNV_SEED = 0x811c9dc5;
export function fnvInts(h: number, values: ArrayLike<number>): number {
  let out = h >>> 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i]! | 0;
    for (let shift = 0; shift < 32; shift += 8) {
      out ^= (v >>> shift) & 0xff;
      out = Math.imul(out, 16777619) >>> 0;
    }
  }
  return out;
}

export function hex8(h: number): string {
  return (h >>> 0).toString(16).padStart(8, "0");
}
