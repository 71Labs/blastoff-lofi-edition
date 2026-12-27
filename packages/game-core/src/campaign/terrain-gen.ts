/**
 * Campaign: the terrain generator. A chapter's terrain is control data (chapters/<ch>/terrain.ts:
 * the coast as circles, cliffs, hills, pads, roads, a sunken bay...) and this turns it into an
 * open-world Field: integer heights (mm) and a ground class per vertex. Deterministic: integer
 * maths and hashed value noise only.
 *
 * In order:
 *   1. base       per vertex: the signed distance to the coast (lobes minus bays, plus noise), the
 *                 inland height (a tilted plane, slope patches, bumps, rolling noise, dunes), and
 *                 the coast profile blended between a beach and a cliff by the cliff weight; then
 *                 lagoon floors (kept wadeable) and rocky islets.
 *   2. pads       each pad flattens its area to its height, eased out over its margin.
 *   3. roads      in order: each road's profile from the ground as it is now (roads.ts), pinned
 *                 to the pads it crosses, its corridor flattened (a later road meets an earlier
 *                 one at the earlier's surface, which it leaves as it is).
 *   4. pad cores  each pad's own area set to its height again (a road's shoulder can't tilt it).
 *   5. sunken     sunken bays cut to their floor, with ramps down into them.
 *   6. ground     the ground class per vertex (GROUND), from the above.
 *
 * Coordinates: x east, z south (so -z is north), y up; mm.
 */
import { type Field, createField, heightAt } from "../open-world/field";
import { clampInt, fbmNoise, floorDiv, lerpPermille, rampPermille, smoothPermille, valueNoise } from "./imath";
import { type Road, type RoadSpec, UNPINNED, layRoad, roadScratch } from "./roads";

/** Ground classes per vertex (the renderer colours by them; footsteps and tyre grip later). */
export const GROUND = {
  seabed: 0,
  sand: 1,
  grass: 2,
  dirt: 3,
  rock: 4,
  concrete: 5,
  asphalt: 6,
  dirtRoad: 7,
  wetSand: 8,
} as const;
export type GroundKind = keyof typeof GROUND;
export type GroundCode = (typeof GROUND)[GroundKind];

export interface CircleSpec {
  x: number;
  z: number;
  r: number;
}

/** A smooth bump, (1 - d²/r²)², adding h (mm; negative digs) at its centre. */
export interface BumpSpec extends CircleSpec {
  h: number;
}

/** A ramp patch: adds h × ramp(x from x[0] to x[1]) × ramp(z from z[0] to z[1]) (a missing axis counts 1000). */
export interface RampPatchSpec {
  x?: readonly [number, number];
  z?: readonly [number, number];
  h: number;
}

/** Cliff weight: weight × ramp(x) × ramp(z) as permille (the coast is a cliff where it's 1000). */
export interface CliffZoneSpec {
  x?: readonly [number, number];
  z?: readonly [number, number];
  weight: number;
}

/** A shallow lagoon in a bay: its floor kept at `floor` inside `inner`, sinking to `deep` by `outer`. */
export interface LagoonSpec {
  x: number;
  z: number;
  inner: number;
  outer: number;
  floor: number;
  deep: number;
}

/** A rocky islet: flat at `top` inside r, dropping to the sea floor over `skirt`. */
export interface IsletSpec extends CircleSpec {
  top: number;
  skirt: number;
}

/** A flattened pad: a circle or a rectangle at `height`, eased out over `margin`. */
export type PadSpec =
  | { id: string; shape: "circle"; x: number; z: number; radius: number; height: number; margin: number; ground: GroundKind }
  | { id: string; shape: "rect"; minX: number; maxX: number; minZ: number; maxZ: number; height: number; margin: number; ground: GroundKind };

/** A sunken bay cut into a pad: a rectangle down to `floor`, with straight ramps from its rim. */
export interface SunkenSpec {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floor: number;
  /** Each ramp runs from `a` (on the bay's floor) to `b` (where it meets the ground round it). */
  ramps: readonly { a: { x: number; z: number }; b: { x: number; z: number }; halfWidth: number }[];
}

export interface NoiseSpec {
  wavelength: number;
  amplitude: number;
  salt: number;
}

export interface TerrainSpec {
  cellMilli: number;
  cellsX: number;
  cellsZ: number;
  originXMilli: number;
  originZMilli: number;
  waterMilli: number;
  seaFloorMilli: number;
  maxHeightMilli: number;
  coast: {
    lobes: readonly CircleSpec[];
    bays: readonly CircleSpec[];
    /** Noise added to the coast distance (positive pushes the coast out). */
    noise: readonly NoiseSpec[];
  };
  inland: {
    /** The height at the origin and its tilt (rise per run, permille, along +x and +z). */
    base: number;
    tiltX: number;
    tiltZ: number;
    patches: readonly RampPatchSpec[];
    bumps: readonly BumpSpec[];
    /** Rolling ground (fbm), growing in from the coast between fromCoast and toCoast. */
    rolling: NoiseSpec & { fromCoast: number; toCoast: number };
    /** Dunes: bumps of sand (|noise|) where the dune zone's weight and the coast band allow. */
    dunes: NoiseSpec & { zone: RampPatchSpec; fromCoast: number; toCoast: number; fadeCoast: number };
  };
  profile: {
    /** Beach: the sea bed out to shelfOut, the shallows, the beach rising to beachTop by beachWidth, then inland by blendTo. */
    shelfOut: number;
    shallowOut: number;
    shallowDepth: number;
    beachTop: number;
    beachWidth: number;
    blendTo: number;
    /** Cliff: the foot in the water at cliffFoot, the face rising to the inland height over cliffWidth. */
    cliffFoot: number;
    cliffWidth: number;
  };
  cliffs: readonly CliffZoneSpec[];
  /** Circles where the coast stays a beach whatever the cliff zones say (eased over 40 m). */
  beaches: readonly CircleSpec[];
  lagoons: readonly LagoonSpec[];
  islets: readonly IsletSpec[];
  pads: readonly PadSpec[];
  roads: readonly RoadSpec[];
  sunken: readonly SunkenSpec[];
  /** Ground noise: where open ground is dirt rather than grass (noise over threshold). */
  dirt: NoiseSpec & { threshold: number };
}

export interface Terrain {
  field: Field;
  roads: Road[];
  /** Signed distance to the coast per vertex (mm, positive inland). */
  coast: Int32Array;
  /** Build time of each stage (ms, for reports; not part of the world). */
  timings: Record<string, number>;
}

const now = (): number => (typeof performance !== "undefined" ? performance.now() : 0);

/** The coast distance and cliff weight are worked out every COARSE vertices (8 m at 2 m cells). */
const COARSE = 4;

/** Bilinear between four corners COARSE apart, at (fx, fz) in 0..COARSE, floored. */
function bilinear(a: number, b: number, c: number, d: number, fx: number, fz: number): number {
  const top = a * (COARSE - fx) + b * fx;
  const bottom = c * (COARSE - fx) + d * fx;
  return Math.floor((top * (COARSE - fz) + bottom * fz) / (COARSE * COARSE));
}

function rampPatch(p: { x?: readonly [number, number]; z?: readonly [number, number] }, x: number, z: number): number {
  const wx = p.x ? rampPermille(x, p.x[0], p.x[1]) : 1000;
  if (wx === 0) return 0;
  const wz = p.z ? rampPermille(z, p.z[0], p.z[1]) : 1000;
  return floorDiv(wx * wz, 1000);
}

/** (1 - d²/r²)² as permille: 1000 at the centre, 0 at r. */
function bumpPermille(dx: number, dz: number, r: number): number {
  const d2 = dx * dx + dz * dz;
  const r2 = r * r;
  if (d2 >= r2) return 0;
  const q = 1000 - Math.floor((d2 * 1000) / r2);
  return floorDiv(q * q, 1000);
}

function dist(dx: number, dz: number): number {
  return Math.floor(Math.sqrt(dx * dx + dz * dz));
}

/** How far (x, z) is outside a pad (mm; 0 or less on it). */
export function padOutside(pad: PadSpec, x: number, z: number): number {
  if (pad.shape === "circle") return dist(x - pad.x, z - pad.z) - pad.radius;
  return dist(Math.max(pad.minX - x, 0, x - pad.maxX), Math.max(pad.minZ - z, 0, z - pad.maxZ));
}

/** A road sample this close outside a pad is pinned to the pad's height (the pad's edge vertices are), mm. */
export const PAD_PIN_MILLI = 3000;

/** Pad weight (permille): 1000 on the pad, easing to 0 across its margin. */
export function padWeight(pad: PadSpec, x: number, z: number): number {
  const outside = padOutside(pad, x, z);
  if (outside <= 0) return 1000;
  if (outside >= pad.margin) return 0;
  return smoothPermille(1000 - floorDiv(outside * 1000, pad.margin));
}

/** A pad's bounding box grown by its margin. */
function padBox(pad: PadSpec): { minX: number; maxX: number; minZ: number; maxZ: number } {
  if (pad.shape === "circle") return { minX: pad.x - pad.radius - pad.margin, maxX: pad.x + pad.radius + pad.margin, minZ: pad.z - pad.radius - pad.margin, maxZ: pad.z + pad.radius + pad.margin };
  return { minX: pad.minX - pad.margin, maxX: pad.maxX + pad.margin, minZ: pad.minZ - pad.margin, maxZ: pad.maxZ + pad.margin };
}

/** Signed distance to the coast before noise (mm, positive inland). */
export function coastDistance(spec: TerrainSpec, x: number, z: number): number {
  let d = Number.NEGATIVE_INFINITY;
  for (const l of spec.coast.lobes) {
    const v = l.r - dist(x - l.x, z - l.z);
    if (v > d) d = v;
  }
  for (const b of spec.coast.bays) {
    const v = dist(x - b.x, z - b.z) - b.r;
    if (v < d) d = v;
  }
  return d;
}

export function noisyCoastDistance(spec: TerrainSpec, x: number, z: number): number {
  let d = coastDistance(spec, x, z);
  for (const n of spec.coast.noise) d += floorDiv(valueNoise(x, z, n.wavelength, n.salt) * n.amplitude, 1000);
  return d;
}

/** The cliff weight (permille) at (x, z): the strongest cliff zone, eased to 0 inside the beaches. */
export function cliffWeight(spec: TerrainSpec, x: number, z: number): number {
  let w = 0;
  for (const c of spec.cliffs) w = Math.max(w, floorDiv(rampPatch(c, x, z) * c.weight, 1000));
  if (w === 0) return 0;
  for (const b of spec.beaches) {
    const d = dist(x - b.x, z - b.z);
    if (d < b.r + 40000) w = Math.min(w, floorDiv(w * rampPermille(d, b.r, b.r + 40000), 1000));
  }
  return w;
}

/** The inland height at (x, z) given its coast distance d (before the coast profile). */
function inlandHeight(spec: TerrainSpec, x: number, z: number, d: number): number {
  const s = spec.inland;
  let h = s.base + floorDiv(x * s.tiltX, 1000) + floorDiv(z * s.tiltZ, 1000);
  for (const p of s.patches) {
    const w = rampPatch(p, x, z);
    if (w > 0) h += floorDiv(p.h * w, 1000);
  }
  for (const b of s.bumps) {
    const w = bumpPermille(x - b.x, z - b.z, b.r);
    if (w > 0) h += floorDiv(b.h * w, 1000);
  }
  const r = s.rolling;
  const land = rampPermille(d, r.fromCoast, r.toCoast);
  if (land > 0) h += floorDiv(floorDiv(fbmNoise(x, z, r.wavelength, r.salt) * r.amplitude, 1000) * land, 1000);
  const dn = s.dunes;
  const zone = rampPatch(dn.zone, x, z);
  if (zone > 0 && d > dn.fromCoast && d < dn.fadeCoast) {
    const band = floorDiv(rampPermille(d, dn.fromCoast, dn.toCoast) * (1000 - rampPermille(d, dn.toCoast, dn.fadeCoast)), 1000);
    const bumps = Math.abs(valueNoise(x, z, dn.wavelength, dn.salt));
    h += floorDiv(floorDiv(bumps * dn.amplitude, 1000) * floorDiv(zone * band, 1000), 1000);
  }
  return h;
}

/** The beach profile at coast distance d, meeting the inland height hIn. */
function beachProfile(spec: TerrainSpec, d: number, hIn: number): number {
  const p = spec.profile;
  if (d <= -p.shelfOut) return spec.seaFloorMilli;
  if (d <= -p.shallowOut) return lerpPermille(spec.seaFloorMilli, -p.shallowDepth, smoothPermille(rampPermille(d, -p.shelfOut, -p.shallowOut)));
  if (d <= 0) return lerpPermille(-p.shallowDepth, -300, rampPermille(d, -p.shallowOut, 0));
  if (d <= p.beachWidth) return lerpPermille(-300, p.beachTop, rampPermille(d, 0, p.beachWidth));
  if (d <= p.blendTo) return lerpPermille(p.beachTop, hIn, smoothPermille(rampPermille(d, p.beachWidth, p.blendTo)));
  return hIn;
}

/** The cliff profile at coast distance d, its top at the inland height hIn. */
function cliffProfile(spec: TerrainSpec, d: number, hIn: number): number {
  const p = spec.profile;
  if (d <= -p.shelfOut) return spec.seaFloorMilli;
  if (d <= 0) return lerpPermille(spec.seaFloorMilli, p.cliffFoot, smoothPermille(rampPermille(d, -p.shelfOut, 0)));
  if (d <= p.cliffWidth) {
    // Ease-out: a sheer face at the foot, a rounded lip at the top.
    const t = rampPermille(d, 0, p.cliffWidth);
    return lerpPermille(p.cliffFoot, hIn, floorDiv(t * (2000 - t), 1000));
  }
  return hIn;
}

/** Builds the terrain from its control data (see the file comment for the stages). */
export function buildTerrain(spec: TerrainSpec): Terrain {
  const timings: Record<string, number> = {};
  let t0 = now();
  const row = spec.cellsX + 1;
  const vertices = row * (spec.cellsZ + 1);
  const heights = new Int32Array(vertices);
  const ground = new Uint8Array(vertices);
  const coast = new Int32Array(vertices);
  const cliff = new Uint16Array(vertices);
  const field = createField({ cellMilli: spec.cellMilli, cellsX: spec.cellsX, cellsZ: spec.cellsZ, originXMilli: spec.originXMilli, originZMilli: spec.originZMilli, heights, ground });
  const vx = (ix: number): number => spec.originXMilli + ix * spec.cellMilli;
  const vz = (iz: number): number => spec.originZMilli + iz * spec.cellMilli;

  // 1. base. The coast distance and the cliff weight are smooth: worked out every COARSE
  // vertices and interpolated (bilinear, floored) in between.
  const cRow = Math.ceil(spec.cellsX / COARSE) + 1;
  const cCol = Math.ceil(spec.cellsZ / COARSE) + 1;
  const coarseD = new Int32Array(cRow * cCol);
  const coarseW = new Int32Array(cRow * cCol);
  for (let cz = 0; cz < cCol; cz += 1) {
    for (let cx = 0; cx < cRow; cx += 1) {
      const x = vx(cx * COARSE);
      const z = vz(cz * COARSE);
      coarseD[cz * cRow + cx] = noisyCoastDistance(spec, x, z);
      coarseW[cz * cRow + cx] = cliffWeight(spec, x, z);
    }
  }
  const p = spec.profile;
  for (let iz = 0; iz <= spec.cellsZ; iz += 1) {
    const z = vz(iz);
    const cz = Math.min(Math.floor(iz / COARSE), cCol - 2);
    const fz = iz - cz * COARSE;
    for (let ix = 0; ix <= spec.cellsX; ix += 1) {
      const x = vx(ix);
      const v = iz * row + ix;
      const cx = Math.min(Math.floor(ix / COARSE), cRow - 2);
      const fx = ix - cx * COARSE;
      const c0 = cz * cRow + cx;
      const d = bilinear(coarseD[c0]!, coarseD[c0 + 1]!, coarseD[c0 + cRow]!, coarseD[c0 + cRow + 1]!, fx, fz);
      const cw = bilinear(coarseW[c0]!, coarseW[c0 + 1]!, coarseW[c0 + cRow]!, coarseW[c0 + cRow + 1]!, fx, fz);
      let h: number;
      if (d <= -p.shelfOut) h = spec.seaFloorMilli;
      else {
        const hIn = d > 0 ? inlandHeight(spec, x, z, d) : 0;
        const beach = cw >= 1000 ? 0 : beachProfile(spec, d, hIn);
        const cl = cw <= 0 ? 0 : cliffProfile(spec, d, hIn);
        h = cw <= 0 ? beach : cw >= 1000 ? cl : lerpPermille(beach, cl, cw);
      }
      if (h < 0) {
        for (const l of spec.lagoons) {
          if (Math.abs(x - l.x) >= l.outer || Math.abs(z - l.z) >= l.outer) continue;
          const dl = dist(x - l.x, z - l.z);
          if (dl >= l.outer) continue;
          const floor = dl <= l.inner ? l.floor : lerpPermille(l.floor, l.deep, smoothPermille(rampPermille(dl, l.inner, l.outer)));
          h = Math.max(h, floor);
        }
      }
      for (const it of spec.islets) {
        if (Math.abs(x - it.x) >= it.r + it.skirt || Math.abs(z - it.z) >= it.r + it.skirt) continue;
        const di = dist(x - it.x, z - it.z);
        if (di >= it.r + it.skirt) continue;
        const top = di <= it.r ? it.top : lerpPermille(it.top, spec.seaFloorMilli, smoothPermille(rampPermille(di, it.r, it.r + it.skirt)));
        h = Math.max(h, top);
      }
      heights[v] = h;
      coast[v] = d;
      cliff[v] = cw;
    }
  }
  timings.base = now() - t0;
  t0 = now();

  // 2. pads
  const padCode = new Uint8Array(vertices).fill(255);
  const eachVertexIn = (box: { minX: number; maxX: number; minZ: number; maxZ: number }, fn: (v: number, x: number, z: number) => void): void => {
    const ix0 = Math.max(0, Math.ceil((box.minX - spec.originXMilli) / spec.cellMilli));
    const ix1 = Math.min(spec.cellsX, Math.floor((box.maxX - spec.originXMilli) / spec.cellMilli));
    const iz0 = Math.max(0, Math.ceil((box.minZ - spec.originZMilli) / spec.cellMilli));
    const iz1 = Math.min(spec.cellsZ, Math.floor((box.maxZ - spec.originZMilli) / spec.cellMilli));
    for (let iz = iz0; iz <= iz1; iz += 1) for (let ix = ix0; ix <= ix1; ix += 1) fn(iz * row + ix, vx(ix), vz(iz));
  };
  for (const pad of spec.pads) {
    eachVertexIn(padBox(pad), (v, x, z) => {
      const w = padWeight(pad, x, z);
      if (w <= 0) return;
      heights[v] = lerpPermille(heights[v]!, pad.height, w);
      if (w > 650) padCode[v] = GROUND[pad.ground];
    });
  }
  timings.pads = now() - t0;
  t0 = now();

  // 3. roads
  const surface = new Uint8Array(vertices);
  const scratch = roadScratch(field);
  const pinAt = (x: number, z: number): number => {
    for (const pad of spec.pads) if (padOutside(pad, x, z) <= PAD_PIN_MILLI) return pad.height;
    return UNPINNED;
  };
  const roads = spec.roads.map((r) => layRoad(field, r, spec.waterMilli, pinAt, scratch, surface));
  timings.roads = now() - t0;
  t0 = now();

  // 4. pad cores
  for (const pad of spec.pads) {
    eachVertexIn(padBox(pad), (v, x, z) => {
      if (padWeight(pad, x, z) >= 1000) heights[v] = pad.height;
    });
  }

  // 5. sunken bays and their ramps
  for (const s of spec.sunken) {
    eachVertexIn(s, (v) => {
      heights[v] = Math.min(heights[v]!, s.floor);
    });
    for (const r of s.ramps) {
      const top = heightAt(field, r.b.x, r.b.z);
      const box = { minX: Math.min(r.a.x, r.b.x) - r.halfWidth, maxX: Math.max(r.a.x, r.b.x) + r.halfWidth, minZ: Math.min(r.a.z, r.b.z) - r.halfWidth, maxZ: Math.max(r.a.z, r.b.z) + r.halfWidth };
      const abx = r.b.x - r.a.x;
      const abz = r.b.z - r.a.z;
      const den = abx * abx + abz * abz;
      eachVertexIn(box, (v, x, z) => {
        const num = (x - r.a.x) * abx + (z - r.a.z) * abz;
        const t = num <= 0 ? 0 : num >= den ? 4096 : Math.floor((num * 4096) / den);
        const cx = r.a.x + Math.floor((abx * t) / 4096);
        const cz = r.a.z + Math.floor((abz * t) / 4096);
        if (dist(x - cx, z - cz) > r.halfWidth) return;
        heights[v] = Math.min(heights[v]!, s.floor + Math.floor(((top - s.floor) * t) / 4096));
      });
    }
  }
  for (let v = 0; v < vertices; v += 1) heights[v] = clampInt(heights[v]!, spec.seaFloorMilli, spec.maxHeightMilli);
  timings.finish = now() - t0;
  t0 = now();

  // 6. ground
  for (let iz = 0; iz <= spec.cellsZ; iz += 1) {
    for (let ix = 0; ix <= spec.cellsX; ix += 1) {
      const v = iz * row + ix;
      ground[v] = groundClass(spec, field, ix, iz, coast[v]!, cliff[v]!, padCode[v]!, surface[v]!);
    }
  }
  timings.ground = now() - t0;
  return { field, roads, coast, timings };
}

function groundClass(spec: TerrainSpec, f: Field, ix: number, iz: number, d: number, cw: number, pad: number, road: number): GroundCode {
  const row = f.cellsX + 1;
  const v = iz * row + ix;
  const h = f.heights[v]!;
  const water = spec.waterMilli;
  if (road === 1) return GROUND.asphalt;
  if (road === 2) return GROUND.dirtRoad;
  if (pad !== 255) return pad as GroundCode;
  if (h < water - 1500) return GROUND.seabed;
  const hx0 = f.heights[iz * row + Math.max(0, ix - 1)]!;
  const hx1 = f.heights[iz * row + Math.min(f.cellsX, ix + 1)]!;
  const hz0 = f.heights[Math.max(0, iz - 1) * row + ix]!;
  const hz1 = f.heights[Math.min(f.cellsZ, iz + 1) * row + ix]!;
  const sx = hx1 - hx0;
  const sz = hz1 - hz0;
  const slope = floorDiv(Math.floor(Math.sqrt(sx * sx + sz * sz)) * 1000, 2 * f.cellMilli);
  if (slope > 800) return GROUND.rock;
  if (cw > 500 && d < 30000) return GROUND.rock;
  if (d < -4000 && h > water) return GROUND.rock; // islets
  if (h < water + 500) return cw > 500 ? GROUND.rock : GROUND.wetSand;
  if (cw < 500 && (d < 40000 || h < water + 2500)) return GROUND.sand;
  const dunes = rampPatch(spec.inland.dunes.zone, f.originXMilli + ix * f.cellMilli, f.originZMilli + iz * f.cellMilli);
  if (dunes > 500 && d < spec.inland.dunes.fadeCoast) return GROUND.sand;
  const n = spec.dirt;
  return valueNoise(f.originXMilli + ix * f.cellMilli, f.originZMilli + iz * f.cellMilli, n.wavelength, n.salt) > n.threshold ? GROUND.dirt : GROUND.grass;
}
