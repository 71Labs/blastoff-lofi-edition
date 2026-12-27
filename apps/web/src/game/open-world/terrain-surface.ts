/**
 * The open world's ground as two textures with a texel per field vertex (no React, no three):
 *
 *   albedo  RGB the ground's colour (sRGB) from its class (campaign GROUND: sand, wet sand,
 *           grass, dirt, rock, concrete; a road's texels get its verge's colour), varied with
 *           value noise; slopes too steep to stand on turn to rock, banded by height. A the
 *           close-up detail the shader adds (DETAIL: sand ripples, grass tufts, rock cracks).
 *   info    RG the full-resolution normal's x and z; B the distance to the nearest paved road's
 *           centreline (5 cm a step, to 12.75 m), so the shader draws the asphalt's edge and
 *           edge lines sharp; A ambient occlusion from the ground's hollows.
 *   mask    R the same for the dirt roads; G 255 on concrete (the shader cuts its joints); B and
 *           A the signed distances to the paved and the dirt centrelines (128 on it, ±6.35 m), for
 *           the centre line and the tyre ruts. Only those use the sign: where it flips (between
 *           two roads, or where one road's reach ends) filtering runs through zero, so the shader
 *           ignores them where they change too steeply.
 *
 * Also the distance from every vertex to the nearest road's edge, for the foliage scatter.
 * Built once when the world loads (about 263k vertices on chapter 1).
 */
import type { campaign } from "@lofi/game-core";

type Field = campaign.ChapterWorld["world"]["field"];
type Road = campaign.Road;

/** campaign GROUND codes (terrain-gen.ts), repeated so this module needs no runtime import. */
export const G = { seabed: 0, sand: 1, grass: 2, dirt: 3, rock: 4, concrete: 5, asphalt: 6, dirtRoad: 7, wetSand: 8 } as const;

/** The road distance channels: metres per step, and the signed channels' range. */
export const ROAD_STEP = 0.05;

type Rgb = readonly [number, number, number];
type Out = [number, number, number];

const C = {
  seabed: [92, 138, 184],
  sand: [236, 243, 253],
  sandPale: [248, 251, 255],
  sandWarm: [214, 229, 248],
  /** Ice at the water's edge. */
  wetSand: [168, 202, 232],
  /** Snowfields inland, with frosted scrub showing through. */
  grass: [232, 240, 252],
  grassDry: [206, 219, 236],
  grassDark: [196, 215, 240],
  grassLush: [242, 247, 255],
  dirt: [190, 206, 230],
  rock: [118, 138, 176],
  rockDark: [78, 96, 138],
  rockWarm: [142, 160, 196],
  concrete: [190, 203, 224],
  /** Asphalt-class texels: the ploughed shoulder (the shader paints the asphalt itself, sharp, from the road distance). */
  shoulder: [204, 217, 238],
  /** The blue shade under the pines. */
  canopy: [150, 178, 214],
} satisfies Record<string, Rgb>;

/* ------------------------------------------------------------------ noise */

/** A stable 0..1 per integer lattice point. */
export function hash2(ix: number, iz: number, salt: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iz | 0, 0x165667b1) ^ Math.imul(salt | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise, 0..1, over a lattice `wavelength` metres apart. */
export function valueNoise(x: number, z: number, wavelength: number, salt: number): number {
  const fx = x / wavelength;
  const fz = z / wavelength;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = fx - ix;
  const tz = fz - iz;
  const sx = tx * tx * (3 - 2 * tx);
  const sz = tz * tz * (3 - 2 * tz);
  const a = hash2(ix, iz, salt);
  const b = hash2(ix + 1, iz, salt);
  const c = hash2(ix, iz + 1, salt);
  const d = hash2(ix + 1, iz + 1, salt);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

const smooth = (e0: number, e1: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

function mix(out: Out, a: Rgb, b: Rgb, t: number): void {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
}

function mixInto(out: Out, b: Rgb, t: number): void {
  out[0] += (b[0] - out[0]) * t;
  out[1] += (b[1] - out[1]) * t;
  out[2] += (b[2] - out[2]) * t;
}

/* ------------------------------------------------------------------ roads */

export interface RoadFields {
  /** Per vertex: metres from the nearest road's edge (negative on it), at most FAR_EDGE. */
  edge: Float32Array;
  /** Per vertex: signed metres from the nearest paved road's centreline (Infinity past every road's reach). */
  paved: Float32Array;
  /** The same for the dirt roads. */
  dirt: Float32Array;
}

const FAR_EDGE = 99;

/** Distances from each vertex to the roads (each road's segments rasterised over its neighbourhood). */
function roadFields(f: Field, roads: readonly Road[]): RoadFields {
  const row = f.cellsX + 1;
  const count = row * (f.cellsZ + 1);
  const edge = new Float32Array(count).fill(FAR_EDGE);
  const paved = new Float32Array(count).fill(Number.POSITIVE_INFINITY);
  const dirt = new Float32Array(count).fill(Number.POSITIVE_INFINITY);
  const cell = f.cellMilli / 1000;
  const ox = f.originXMilli / 1000;
  const oz = f.originZMilli / 1000;
  for (const road of roads) {
    const half = road.halfWidthMilli / 1000;
    const reach = half + 14;
    const centre = road.surface === "asphalt" ? paved : dirt;
    const last = road.xs.length - 2;
    for (let s = 0; s <= last; s += 1) {
      const ax = road.xs[s]! / 1000;
      const az = road.zs[s]! / 1000;
      const bx = road.xs[s + 1]! / 1000;
      const bz = road.zs[s + 1]! / 1000;
      const dx = bx - ax;
      const dz = bz - az;
      const len2 = dx * dx + dz * dz || 1;
      const len = Math.sqrt(len2);
      const ix0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - ox) / cell));
      const ix1 = Math.min(f.cellsX, Math.ceil((Math.max(ax, bx) + reach - ox) / cell));
      const iz0 = Math.max(0, Math.floor((Math.min(az, bz) - reach - oz) / cell));
      const iz1 = Math.min(f.cellsZ, Math.ceil((Math.max(az, bz) + reach - oz) / cell));
      for (let iz = iz0; iz <= iz1; iz += 1) {
        const z = oz + iz * cell;
        for (let ix = ix0; ix <= ix1; ix += 1) {
          const x = ox + ix * cell;
          const raw = ((x - ax) * dx + (z - az) * dz) / len2;
          // Past either end of the whole road: no paint beyond it (the edge distance still counts).
          const beyond = (s === 0 && raw < 0) || (s === last && raw > 1);
          const t = Math.min(1, Math.max(0, raw));
          const px = ax + dx * t - x;
          const pz = az + dz * t - z;
          const d = Math.sqrt(px * px + pz * pz);
          const v = iz * row + ix;
          if (d - half < edge[v]!) edge[v] = d - half;
          if (!beyond && d < Math.abs(centre[v]!)) {
            // Left of the direction of travel negative, right positive.
            const side = (dx * (z - az) - dz * (x - ax)) / len;
            centre[v] = side < 0 ? -d : d;
          }
        }
      }
    }
  }
  return { edge, paved, dirt };
}

/* ------------------------------------------------------------------ surface */

export interface Surface {
  /** Texels a side (the field's vertices). */
  width: number;
  height: number;
  albedo: Uint8Array;
  info: Uint8Array;
  mask: Uint8Array;
  roads: RoadFields;
  /** Per vertex: the ground's rise per run (0 flat, 1 is 45 degrees). */
  slope: Float32Array;
}

/** The ground's colour for one vertex (sRGB 0..255) into `out`. */
function groundColour(out: Out, code: number, x: number, z: number, slope: number, heightM: number): void {
  const n1 = valueNoise(x, z, 9, 11);
  const n2 = valueNoise(x, z, 37, 23);
  const n3 = valueNoise(x, z, 83, 31);
  switch (code) {
    case G.sand:
      // Pale dry sand on the crests, warmer in the hollows, drifts of both.
      mix(out, C.sand, C.sandPale, smooth(0.35, 0.85, n2) * 0.75);
      mixInto(out, C.sandWarm, smooth(0.55, 0.95, n3) * 0.45);
      break;
    case G.wetSand:
      mix(out, C.wetSand, C.sand, 0.2 * n1);
      break;
    case G.grass:
      mix(out, C.grass, C.grassDry, smooth(0.45, 0.85, n3) * 0.8);
      mixInto(out, C.grassLush, smooth(0.3, 0.7, n1) * 0.35);
      mixInto(out, C.grassDark, smooth(0.5, 0.9, n2) * 0.6);
      break;
    case G.dirt:
      // Dry, worn ground between the grass: closer to the grass than bare earth.
      mix(out, C.dirt, C.grassDry, 0.45 + 0.35 * n2);
      break;
    case G.rock:
      mix(out, C.rock, C.rockDark, 0.25 + 0.6 * n2);
      mixInto(out, C.rockWarm, smooth(0.55, 0.9, n3) * 0.5);
      break;
    case G.concrete:
      mix(out, C.concrete, C.rockDark, 0.12 * n2);
      break;
    case G.asphalt:
      mix(out, C.shoulder, C.dirt, 0.3 * n2);
      break;
    case G.dirtRoad:
      // The verge (the shader paints the track itself, sharp, from its distance).
      mix(out, C.dirt, C.grassDry, 0.35 + 0.3 * n2);
      break;
    default:
      mix(out, C.seabed, C.wetSand, 0.3 * n2);
  }
  // Natural ground too steep to stand on reads as rock (darker the steeper).
  if (code !== G.concrete && code !== G.asphalt && code !== G.dirtRoad) {
    const rock = smooth(0.55, 0.95, slope);
    if (rock > 0) {
      mixInto(out, C.rock, rock);
      // Bands of warmer and darker stone across the cliffs (strata), by height.
      const strata = 0.5 + 0.5 * Math.sin(heightM * 0.9 + n2 * 4);
      mixInto(out, C.rockWarm, rock * smooth(0.55, 0.95, strata) * 0.45);
      mixInto(out, C.rockDark, rock * smooth(0.9, 1.8, slope) * (0.5 + 0.5 * n2));
    }
  }
  // Fine variation everywhere, a little brighter on the high ground.
  const v = 0.92 + 0.12 * n1 + Math.min(0.05, heightM * 0.001);
  out[0] *= v;
  out[1] *= v;
  out[2] *= v;
}

/**
 * The ground's close-up detail (the albedo's alpha, read by the terrain shader): 0 none (paved),
 * 85 sand (ripples), 170 grass and dirt (tufts), 255 rock and cliff (cracks).
 */
const DETAIL = { none: 0, sand: 85, grass: 170, rock: 255 } as const;

function detailClass(code: number, slope: number): number {
  if (code === G.concrete || code === G.asphalt) return DETAIL.none;
  if (code === G.rock || (code !== G.dirtRoad && slope > 0.75)) return DETAIL.rock;
  if (code === G.sand || code === G.wetSand || code === G.seabed) return DETAIL.sand;
  return DETAIL.grass;
}

const byte = (v: number): number => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));
/** A distance (m) as an unsigned channel, and a signed one as a signed channel. */
const far = (d: number): number => byte(Math.abs(d) / ROAD_STEP);
const signed = (d: number): number => byte(128 + Math.max(-127, Math.min(127, Math.round(d / ROAD_STEP))));

/** The albedo and info textures (and the road distances) for a chapter's field. */
export function buildSurface(f: Field, roads: readonly Road[]): Surface {
  const width = f.cellsX + 1;
  const height = f.cellsZ + 1;
  const count = width * height;
  const h = f.heights;
  const cellM = f.cellMilli / 1000;
  const roadsAt = roadFields(f, roads);

  // A summed-area table of heights (m) for the hollows' AO.
  const sat = new Float64Array((width + 1) * (height + 1));
  for (let iz = 0; iz < height; iz += 1) {
    let rowSum = 0;
    for (let ix = 0; ix < width; ix += 1) {
      rowSum += h[iz * width + ix]! / 1000;
      sat[(iz + 1) * (width + 1) + ix + 1] = sat[iz * (width + 1) + ix + 1]! + rowSum;
    }
  }
  const R = 4;
  const boxMean = (ix: number, iz: number): number => {
    const x0 = Math.max(0, ix - R);
    const x1 = Math.min(width - 1, ix + R);
    const z0 = Math.max(0, iz - R);
    const z1 = Math.min(height - 1, iz + R);
    const sum = sat[(z1 + 1) * (width + 1) + x1 + 1]! - sat[z0 * (width + 1) + x1 + 1]! - sat[(z1 + 1) * (width + 1) + x0]! + sat[z0 * (width + 1) + x0]!;
    return sum / ((x1 - x0 + 1) * (z1 - z0 + 1));
  };

  const albedo = new Uint8Array(count * 4);
  const info = new Uint8Array(count * 4);
  const mask = new Uint8Array(count * 4);
  const slope = new Float32Array(count);
  const rgb: Out = [0, 0, 0];
  const at = (ix: number, iz: number): number => h[Math.min(height - 1, Math.max(0, iz)) * width + Math.min(width - 1, Math.max(0, ix))]! / 1000;
  for (let iz = 0; iz < height; iz += 1) {
    for (let ix = 0; ix < width; ix += 1) {
      const v = iz * width + ix;
      const x = f.originXMilli / 1000 + ix * cellM;
      const z = f.originZMilli / 1000 + iz * cellM;
      const gx = (at(ix + 1, iz) - at(ix - 1, iz)) / (2 * cellM);
      const gz = (at(ix, iz + 1) - at(ix, iz - 1)) / (2 * cellM);
      const s = Math.hypot(gx, gz);
      slope[v] = s;
      const hm = h[v]! / 1000;
      const code = f.ground[v]!;
      groundColour(rgb, code, x, z, s, hm);
      albedo[v * 4] = byte(rgb[0]!);
      albedo[v * 4 + 1] = byte(rgb[1]!);
      albedo[v * 4 + 2] = byte(rgb[2]!);
      albedo[v * 4 + 3] = detailClass(code, s);
      mask[v * 4] = far(roadsAt.dirt[v]!);
      mask[v * 4 + 1] = code === G.concrete ? 255 : 0;
      mask[v * 4 + 2] = signed(roadsAt.paved[v]!);
      mask[v * 4 + 3] = signed(roadsAt.dirt[v]!);
      const len = Math.hypot(gx, 1, gz);
      info[v * 4] = byte((-gx / len) * 127.5 + 127.5);
      info[v * 4 + 1] = byte((-gz / len) * 127.5 + 127.5);
      info[v * 4 + 2] = far(roadsAt.paved[v]!);
      const hollow = Math.min(1, Math.max(0, (boxMean(ix, iz) - hm) / 3));
      info[v * 4 + 3] = byte(255 * (1 - 0.45 * hollow));
    }
  }
  return { width, height, albedo, info, mask, roads: roadsAt, slope };
}

/**
 * Darkens the ground under each tree and palm toward the canopy's green (the albedo texture,
 * before it's uploaded), so from far off, where the plants themselves stop drawing, the woods
 * still read as woods.
 */
export function splatCanopy(surface: Surface, f: Field, plants: readonly { x: number; z: number; radius: number; weight: number }[]): void {
  const cellM = f.cellMilli / 1000;
  const ox = f.originXMilli / 1000;
  const oz = f.originZMilli / 1000;
  const { albedo, width, height } = surface;
  for (const p of plants) {
    const r = p.radius;
    const ix0 = Math.max(0, Math.floor((p.x - r - ox) / cellM));
    const ix1 = Math.min(width - 1, Math.ceil((p.x + r - ox) / cellM));
    const iz0 = Math.max(0, Math.floor((p.z - r - oz) / cellM));
    const iz1 = Math.min(height - 1, Math.ceil((p.z + r - oz) / cellM));
    for (let iz = iz0; iz <= iz1; iz += 1) {
      for (let ix = ix0; ix <= ix1; ix += 1) {
        const d = Math.hypot(ox + ix * cellM - p.x, oz + iz * cellM - p.z);
        const t = p.weight * (1 - smooth(r * 0.4, r, d));
        if (t <= 0) continue;
        const v = (iz * width + ix) * 4;
        for (let c = 0; c < 3; c += 1) albedo[v + c] = byte(albedo[v + c]! + (C.canopy[c]! - albedo[v + c]!) * t);
      }
    }
  }
}
