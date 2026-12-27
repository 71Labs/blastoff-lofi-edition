/**
 * Winter plants, one merged vertex-coloured geometry per kind: conifers and bushes folded like
 * paper under their snow, inked round the edge. Base at y = 0. Each carries an aSway weight (0 at the root, up to 1
 * at leaf tips) for wind.
 */
import { Matrix4, Vector3, type BufferGeometry } from "three";
import { MeshBuilder, color, cylinder, gradient, mixHex, xf, type Paint } from "./builder";
import { FOLIAGE_COLORS } from "./palette";

/** The same few numbers from the same seed. */
function dice(seed: number): () => number {
  let s = seed;
  return () => {
    s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x297a2d39;
    return ((s ^ (s >>> 12)) >>> 0) / 4294967296;
  };
}

interface Skirt {
  base: number;
  height: number;
  radius: number;
  /** Boughs round it: each a point that hangs `droop` under the base. */
  boughs: number;
  droop: number;
  seed: number;
  paint: Paint;
  /** Its dark underside, the ink line round it (m). */
  under?: boolean;
  ink?: number;
}

/** One tier of a conifer: folded like paper, its hem cut into drooping boughs. */
function skirt(b: MeshBuilder, { base, height, radius, boughs, droop, seed, paint, under = false, ink = 0 }: Skirt): void {
  const roll = dice(seed * 7919 + 13);
  const hem: Vector3[] = [];
  for (let i = 0; i < boughs * 2; i += 1) {
    const tip = i % 2 === 0;
    const q = ((i + (roll() - 0.5) * 0.4) / (boughs * 2)) * Math.PI * 2 + seed;
    const r = radius * (tip ? 0.9 + 0.22 * roll() : 0.6 + 0.1 * roll());
    hem.push(new Vector3(Math.cos(q) * r, base + (tip ? -droop * (0.6 + 0.8 * roll()) : height * 0.16), Math.sin(q) * r));
  }
  const faces = (apex: Vector3, ring: readonly Vector3[], flip: boolean, colour: Paint) => {
    const positions: number[] = [];
    const normals: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const n = new Vector3();
    const e = new Vector3();
    ring.forEach((p, i) => {
      const next = ring[(i + 1) % ring.length]!;
      const tri = flip ? [apex, p, next] : [apex, next, p];
      n.subVectors(tri[1]!, tri[0]!).cross(e.subVectors(tri[2]!, tri[0]!)).normalize();
      for (const v of tri) {
        indices.push(positions.length / 3);
        positions.push(v.x, v.y, v.z);
        normals.push(n.x, n.y, n.z);
        const c = typeof colour === "string" ? color(colour) : colour(v, n);
        colors.push(c.r, c.g, c.b);
      }
    });
    b.addRaw(positions, normals, colors, indices);
  };
  faces(new Vector3(0, base + height, 0), hem, false, paint);
  if (under) faces(new Vector3(0, base + height * 0.3, 0), hem, true, FOLIAGE_COLORS.shade);
  if (ink > 0) {
    const out = hem.map((p) => new Vector3(p.x * (1 + ink / radius), p.y - ink * 0.9, p.z * (1 + ink / radius)));
    faces(new Vector3(0, base + height + ink * 2.4, 0), out, true, FOLIAGE_COLORS.ink);
  }
}

/** Tiers from the ground up: base, height, radius, boughs. */
type Tiers = readonly (readonly [base: number, height: number, radius: number, boughs: number])[];
const PINE: Tiers = [
  [1.25, 2.7, 2.15, 9],
  [2.65, 2.4, 1.72, 8],
  [3.95, 2.1, 1.3, 7],
  [5.05, 2.2, 0.88, 6],
];
const FIR: Tiers = [
  [1.0, 2.2, 1.5, 8],
  [2.1, 2.1, 1.32, 8],
  [3.2, 1.95, 1.1, 7],
  [4.25, 1.8, 0.86, 6],
  [5.2, 2.0, 0.6, 5],
];

const sway = (_x: number, y: number): number => Math.max(0, Math.min(1, (y - 1) / 6)) * 0.35;

/** A conifer under snow: tiers of drooping boughs, a ragged white mantle on each. */
function conifer(tiers: Tiers, seed: number): BufferGeometry {
  const b = new MeshBuilder();
  const [low, high] = FOLIAGE_COLORS.needles;
  b.add(cylinder(6, 0.75, 1, true), xf(new Matrix4(), { p: [0, 0.85, 0], s: [0.28, 1.7, 0.28] }), FOLIAGE_COLORS.trunk);
  tiers.forEach(([base, height, radius, boughs], i) => {
    const top = i === tiers.length - 1;
    skirt(b, { base, height, radius, boughs, droop: 0.3, seed: seed + i, paint: gradient(low, high, base - 0.3, base + height), under: true, ink: 0.055 });
    // The mantle: the same tier a finger above, stopping short of the boughs' ends.
    const cover = top ? 0.8 : 0.72;
    skirt(b, { base: base + height * (1 - cover) + 0.1, height: height * cover, radius: radius * cover, boughs: boughs - 1, droop: 0.2, seed: seed + i + 0.5, paint: (_, n) => mixHex(FOLIAGE_COLORS.snowShade, FOLIAGE_COLORS.snow, 0.62 + n.x * 0.5 + n.z * 0.3) });
  });
  return b.build(sway);
}

/** A conifer from far off: two tiers under snow, 40 triangles. */
function coniferFar(slim: boolean): BufferGeometry {
  const b = new MeshBuilder();
  const [low, high] = FOLIAGE_COLORS.needles;
  const k = slim ? 0.72 : 1;
  for (const [base, height, radius] of [[1.0, 3.9, 2.0 * k], [3.5, 3.8, 1.35 * k]] as const) {
    skirt(b, { base, height, radius, boughs: 5, droop: 0.2, seed: base, paint: gradient(low, high, base, base + height) });
    skirt(b, { base: base + height * 0.34, height: height * 0.68, radius: radius * 0.68, boughs: 5, droop: 0.15, seed: base + 0.5, paint: FOLIAGE_COLORS.snow });
  }
  return b.build(sway);
}

/** A juniper bush under a dollop of snow. */
function bush(): BufferGeometry {
  const b = new MeshBuilder();
  const [low, high] = FOLIAGE_COLORS.bush;
  skirt(b, { base: 0.12, height: 0.95, radius: 1.15, boughs: 8, droop: 0.12, seed: 3, paint: gradient(low, high, 0, 1), ink: 0.045 });
  skirt(b, { base: 0.5, height: 0.72, radius: 0.86, boughs: 6, droop: 0.12, seed: 5, paint: (_, n) => mixHex(FOLIAGE_COLORS.snowShade, FOLIAGE_COLORS.snow, 0.6 + n.x * 0.5) });
  return b.build((x, y) => Math.min(1, y / 1.4) * 0.3);
}

export type FoliageKind = "pine" | "fir" | "pineFar" | "firFar" | "bush";

const BUILDERS: Record<FoliageKind, () => BufferGeometry> = {
  pine: () => conifer(PINE, 1),
  fir: () => conifer(FIR, 20),
  pineFar: () => coniferFar(false),
  firFar: () => coniferFar(true),
  bush,
};

export function buildFoliageGeometry(kind: FoliageKind): BufferGeometry {
  return BUILDERS[kind]();
}

/** Per-instance tint by variant: subtle brightness shifts so plants don't look stamped. */
export const FOLIAGE_TINTS: Record<"pine" | "bush", readonly string[]> = {
  pine: ["#ffffff", "#f0f7ff", "#ffffff", "#e8f2ff"],
  bush: ["#ffffff", "#eef7ff", "#fff8ec", "#e6f1ff"],
};
