/**
 * The Deep Freeze: the island's foes, living ice that woke when the beacon went dark. Every body
 * here is a pile of faceted chunks (convex hulls of a few jittered points, flat-shaded, snow on
 * whatever faces up) with an ink line round each, built once in the frame of the joint it hangs
 * from. open-foes.ts and open-bosses.ts pose them.
 *
 *   golem    the common foe, about 2.1 m: a boulder of a chest, a horned head, an ice blade
 *   bulwark  the golem CRUSHER_SCALE bigger behind a slab of ice (it cracks in two), embers in
 *            its back
 *   wisp     a flying eye in a crystal, shards wheeling round it
 *   warden   the Frostwarden, a crowned giant with a burning core
 *   tusker   the Frosttusk, a mammoth of ice that throws boulders
 */
import { Color, Euler, Matrix4, Vector3, type BufferGeometry } from "three";
import { ConvexGeometry } from "three/examples/jsm/geometries/ConvexGeometry.js";
import { MeshBuilder, color, cylinder, sphere, xf, type Paint } from "@/game/scene/builder";

type V3 = readonly [number, number, number];

const IDENTITY = new Matrix4();
const INK = "#070b1c";
const SNOW = "#f6fbff";
const TONES = {
  /** The body: glacier blue, dark enough to stand out on snow. */
  ice: ["#22408f", "#3f7fd0", "#8fcbf7"],
  /** Joints and undersides. */
  dark: ["#14205a", "#263f93", "#3f69c0"],
  /** Fists, blades and brows. */
  pale: ["#4f93dc", "#9bd6ff", "#e2f5ff"],
  ivory: ["#b9a988", "#efe0bd", "#fffaf0"],
} as const;
type Tone = keyof typeof TONES;
/** White: a glowing part takes its light from its instance's colour. */
const LIT = "#fafcff";

/** Small, repeatable noise from a seed. */
function dice(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Each facet its own shade: darker underneath, lighter on top, snow where it lies flat enough. */
function facets(tone: Tone, snow: boolean, seed: number): Paint {
  const [low, mid, high] = TONES[tone].map((h) => color(h)) as [Color, Color, Color];
  const white = color(SNOW);
  const out = new Color();
  return (_, n) => {
    if (snow && n.y > 0.6) return out.copy(white);
    const h = Math.abs(Math.sin(n.x * 127.1 + n.y * 311.7 + n.z * 74.7 + seed) * 43758.5453) % 1;
    const k = Math.min(1, Math.max(0, 0.48 + 0.5 * n.y + (h - 0.5) * 0.55));
    return k < 0.5 ? out.copy(low).lerp(mid, k * 2) : out.copy(mid).lerp(high, k * 2 - 1);
  };
}

interface Look {
  tone?: Tone;
  rot?: V3;
  /** Wider at the top (+) or the bottom (-). */
  taper?: number;
  snow?: boolean;
  /** The ink line's width (m); 0 for none. */
  ink?: number;
  paint?: Paint;
}

function hull(b: MeshBuilder, points: Vector3[], at: V3, look: Look, seed: number): void {
  const m = xf(IDENTITY, { p: [...at], r: [...(look.rot ?? [0, 0, 0])] });
  b.add(new ConvexGeometry(points), m, look.paint ?? facets(look.tone ?? "ice", look.snow ?? false, seed));
  const ink = look.ink ?? 0.022;
  if (ink <= 0) return;
  const mid = points.reduce((s, p) => s.add(p), new Vector3()).divideScalar(points.length);
  const shell = new ConvexGeometry(points.map((p) => p.clone().add(p.clone().sub(mid).normalize().multiplyScalar(ink * 1.35))));
  // Inside out: only its far side shows, as a line round the chunk.
  for (const name of ["position", "normal"] as const) {
    const a = shell.getAttribute(name);
    const flip = name === "normal" ? -1 : 1;
    for (let i = 0; i < a.count; i += 3) {
      const [x, y, z] = [a.getX(i + 1), a.getY(i + 1), a.getZ(i + 1)];
      a.setXYZ(i + 1, a.getX(i + 2) * flip, a.getY(i + 2) * flip, a.getZ(i + 2) * flip);
      a.setXYZ(i + 2, x * flip, y * flip, z * flip);
      a.setXYZ(i, a.getX(i) * flip, a.getY(i) * flip, a.getZ(i) * flip);
    }
  }
  b.add(shell, m, INK);
}

/** A block of ice about w x h x d, its corners broken off. */
function chunk(b: MeshBuilder, at: V3, [w, h, d]: V3, seed: number, look: Look = {}): void {
  const r = dice(seed);
  const points: Vector3[] = [];
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) {
        const k = 1 + (look.taper ?? 0) * sy;
        points.push(new Vector3((sx * w * k * (0.5 + 0.22 * r())) / 2, (sy * h) / 2, (sz * d * k * (0.55 + 0.25 * r())) / 2));
        points.push(new Vector3((sx * w * k * (0.9 + 0.1 * r())) / 2, (sy * h * (0.45 + 0.3 * r())) / 2, (sz * d * k * (0.6 + 0.35 * r())) / 2));
      }
  hull(b, points, at, look, seed);
}

/** A shard from `from` to a point at `to`. */
function spike(b: MeshBuilder, from: V3, to: V3, radius: number, seed: number, look: Look = {}): void {
  const r = dice(seed);
  const a = new Vector3(...from);
  const dir = new Vector3(...to).sub(a);
  const x = new Vector3().crossVectors(dir, Math.abs(dir.y) > Math.abs(dir.x) ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0)).normalize();
  const y = new Vector3().crossVectors(dir, x).normalize();
  const points = [dir.clone(), dir.clone().multiplyScalar(-0.12)];
  for (let i = 0; i < 5; i += 1) {
    const q = ((i + 0.3 * r()) / 5) * Math.PI * 2;
    const k = radius * (0.8 + 0.3 * r());
    points.push(x.clone().multiplyScalar(Math.cos(q) * k).addScaledVector(y, Math.sin(q) * k));
    if (i % 2 === 0) points.push(x.clone().multiplyScalar(Math.cos(q) * k * 0.62).addScaledVector(y, Math.sin(q) * k * 0.62).addScaledVector(dir, 0.45));
  }
  hull(b, points, from, { tone: "pale", ...look }, seed);
}

/** Icicles in a row from `a` to `b`, hanging down. */
function fringe(b: MeshBuilder, a: V3, z: V3, count: number, length: number, radius: number, seed: number, look: Look = {}): void {
  const r = dice(seed);
  for (let i = 0; i < count; i += 1) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const at: V3 = [a[0] + (z[0] - a[0]) * t, a[1] + (z[1] - a[1]) * t, a[2] + (z[2] - a[2]) * t];
    spike(b, at, [at[0] + (r() - 0.5) * radius, at[1] - length * (0.6 + 0.6 * r()), at[2] + (r() - 0.5) * radius], radius * (0.8 + 0.4 * r()), seed + i, look);
  }
}

const build = (make: (b: MeshBuilder) => void): BufferGeometry => {
  const b = new MeshBuilder();
  make(b);
  return b.build();
};
const both = (each: (side: -1 | 1) => void): void => {
  each(-1);
  each(1);
};
const lit = (b: MeshBuilder, at: V3, size: V3, seed: number, rot: V3 = [0, 0, 0]): void => chunk(b, at, size, seed, { rot, ink: 0, paint: LIT });

/* ------------------------------------------------------------------ the golem */

export const golem = {
  pelvis: () => build((b) => chunk(b, [0, -0.05, 0], [0.54, 0.32, 0.4], 11, { tone: "dark" })),
  torso: () =>
    build((b) => {
      chunk(b, [0, 0.1, 0.02], [0.6, 0.4, 0.46], 21, { tone: "dark" });
      chunk(b, [0, 0.45, 0], [0.88, 0.62, 0.58], 22, { taper: 0.12 });
      chunk(b, [0, 0.72, -0.07], [0.78, 0.2, 0.48], 23, { snow: true, tone: "pale" });
      both((s) => spike(b, [s * 0.2, 0.55, -0.22], [s * 0.36, 1.06, -0.6], 0.12, 24 + s));
      spike(b, [0, 0.6, -0.22], [0.03, 1.22, -0.52], 0.13, 27);
    }),
  head: () =>
    build((b) => {
      chunk(b, [0, 0.04, 0.09], [0.38, 0.2, 0.34], 31, { tone: "dark" });
      chunk(b, [0, 0.22, 0.02], [0.48, 0.38, 0.44], 32, { snow: true });
      chunk(b, [0, 0.31, 0.2], [0.5, 0.12, 0.16], 33, { tone: "pale", rot: [0.25, 0, 0], snow: true });
      both((s) => spike(b, [s * 0.18, 0.3, -0.02], [s * 0.4, 0.62, -0.08], 0.075, 34 + s));
      fringe(b, [-0.12, 0, 0.21], [0.12, 0, 0.21], 4, 0.18, 0.04, 36);
    }),
  upper: () =>
    build((b) => {
      chunk(b, [0, -0.2, 0], [0.24, 0.36, 0.26], 41, { tone: "dark" });
      chunk(b, [0, 0.04, 0], [0.42, 0.34, 0.44], 42, { snow: true });
    }),
  foreL: () =>
    build((b) => {
      chunk(b, [0, -0.18, 0.01], [0.3, 0.38, 0.3], 51);
      chunk(b, [0, -0.42, 0.05], [0.34, 0.26, 0.32], 52, { tone: "pale" });
    }),
  /** Its right arm runs out into a blade of ice. */
  foreR: () =>
    build((b) => {
      chunk(b, [0, -0.16, 0.01], [0.3, 0.36, 0.3], 61);
      spike(b, [0, -0.28, 0.02], [0.01, -0.98, 0.14], 0.17, 62);
      spike(b, [0.08, -0.26, -0.04], [0.14, -0.6, -0.06], 0.08, 63);
    }),
  thigh: () => build((b) => chunk(b, [0, -0.2, 0], [0.3, 0.5, 0.33], 71, { tone: "dark" })),
  shin: () =>
    build((b) => {
      chunk(b, [0, -0.17, 0.01], [0.3, 0.42, 0.32], 81);
      chunk(b, [0, -0.42, 0.06], [0.36, 0.2, 0.48], 82, { tone: "pale", snow: true });
    }),
  /* its light */
  eyes: () => build((b) => both((s) => lit(b, [s * 0.105, 0.2, 0.235], [0.13, 0.06, 0.05], 91 + s, [0, 0, s * 0.42]))),
  core: () => build((b) => lit(b, [0, 0.42, 0.27], [0.12, 0.2, 0.07], 94, [0, 0, 0.3])),
  edge: () => build((b) => lit(b, [0.005, -0.55, 0.14], [0.03, 0.42, 0.05], 95, [-0.12, 0, 0])),
};

/* ------------------------------------------------------------------ the bulwark */

/** Its slab (torso frame). */
export const PLATE = { y: 0.42, z: 0.36, w: 0.92, h: 1 } as const;

export const bulwark = {
  torso: () =>
    build((b) => {
      chunk(b, [0, 0.1, 0], [0.76, 0.44, 0.54], 121, { tone: "dark" });
      chunk(b, [0, 0.46, 0], [1.04, 0.72, 0.64], 122, { taper: 0.12 });
      chunk(b, [0, 0.8, -0.05], [0.9, 0.22, 0.56], 123, { tone: "pale", snow: true });
      // The hollow the embers sit in.
      chunk(b, [0, 0.42, -0.33], [0.62, 0.62, 0.16], 124, { tone: "dark" });
      both((s) => spike(b, [s * 0.34, 0.6, -0.25], [s * 0.62, 1.14, -0.62], 0.13, 125 + s));
    }),
  upper: () =>
    build((b) => {
      chunk(b, [0, -0.2, 0], [0.3, 0.36, 0.32], 131, { tone: "dark" });
      chunk(b, [0, 0.07, 0], [0.58, 0.44, 0.58], 132, { snow: true });
      spike(b, [0, 0.2, 0.05], [0, 0.56, 0.02], 0.11, 133);
    }),
  /** half 0: the slab whole; -1, 1: the piece on that side once it has cracked. */
  plate: (half: -1 | 0 | 1) =>
    build((b) => {
      for (const s of half === 0 ? [-1, 1] : [half]) {
        chunk(b, [s * PLATE.w * 0.245, PLATE.y + s * 0.02, PLATE.z], [PLATE.w * 0.54, PLATE.h, 0.15], 141 + s, { tone: "pale" });
        chunk(b, [s * PLATE.w * 0.24, PLATE.y + PLATE.h / 2 - 0.02, PLATE.z], [PLATE.w * 0.46, 0.1, 0.2], 144 + s, { tone: "pale", snow: true });
        fringe(b, [s * 0.08, PLATE.y - PLATE.h / 2 + 0.05, PLATE.z], [s * 0.38, PLATE.y - PLATE.h / 2 + 0.08, PLATE.z], 3, 0.2, 0.06, 147 + s * 5);
      }
    }),
  /** The embers in its back: the weak spot. */
  embers: () =>
    build((b) => {
      const ember = (from: V3, to: V3, r: number, seed: number) => spike(b, from, to, r, seed, { ink: 0, paint: LIT });
      both((s) => ember([s * 0.13, 0.26, -0.38], [s * 0.2, 0.76, -0.62], 0.1, 161 + s));
      ember([0, 0.22, -0.4], [0, 0.6, -0.72], 0.11, 164);
    }),
};

/* ------------------------------------------------------------------ the wisp */

export const wisp = {
  body: () =>
    build((b) => {
      chunk(b, [0, 0, 0], [0.5, 0.46, 0.5], 171, { snow: true });
      chunk(b, [0, -0.01, 0.23], [0.3, 0.28, 0.12], 172, { tone: "dark" });
      fringe(b, [-0.13, -0.16, 0], [0.13, -0.16, 0], 3, 0.34, 0.07, 173);
      both((s) => spike(b, [s * 0.14, 0.14, -0.05], [s * 0.36, 0.46, -0.16], 0.075, 176 + s));
      spike(b, [0, 0.16, -0.08], [0, 0.58, -0.22], 0.08, 179);
    }),
  /** A knot of shards that wheels at each of its four corners. */
  shards: () =>
    build((b) => {
      for (let i = 0; i < 3; i += 1) {
        const q = (i / 3) * Math.PI * 2;
        const [x, z] = [Math.cos(q) * 0.12, Math.sin(q) * 0.12];
        spike(b, [x, -0.06, z], [x * 1.5, 0.16, z * 1.5], 0.045, 181 + i, { ink: 0.014 });
      }
    }),
  eye: () => build((b) => b.add(sphere(1), xf(IDENTITY, { p: [0, -0.01, 0.3], s: [0.095, 0.085, 0.04] }), LIT)),
  bolt: () =>
    build((b) => {
      spike(b, [0, 0, 0], [0, 0, 0.4], 0.1, 191, { ink: 0, paint: LIT });
      spike(b, [0, 0, 0], [0, 0, -0.26], 0.1, 192, { ink: 0, paint: LIT });
    }),
};

/* ------------------------------------------------------------------ the Frostwarden (its own units; the joints are open-bosses.ts's WK) */

const W = { ink: 0.05 } as const;
const wspike = (b: MeshBuilder, from: V3, to: V3, r: number, seed: number, look: Look = {}) => spike(b, from, to, r, seed, { ...W, ...look });
const wchunk = (b: MeshBuilder, at: V3, size: V3, seed: number, look: Look = {}) => chunk(b, at, size, seed, { ...W, ...look });

export const warden = {
  torso: (core: V3, relays: readonly V3[]) =>
    build((b) => {
      wchunk(b, [0, 0.35, 0.05], [2.7, 1.9, 1.9], 211, { tone: "dark" });
      wchunk(b, [0, 1.95, -0.1], [4, 2.3, 2.3], 212, { taper: 0.1 });
      wchunk(b, [0, 3.0, -0.25], [3.5, 0.65, 2.1], 213, { tone: "pale", snow: true });
      // The hollow its core burns in, ringed with shards.
      wchunk(b, [core[0], core[1], core[2] - 0.42], [1.9, 1.9, 0.6], 214, { tone: "dark" });
      for (let i = 0; i < 9; i += 1) {
        const q = (i / 9) * Math.PI * 2 + 0.2;
        const [x, y] = [Math.cos(q), Math.sin(q)];
        wspike(b, [core[0] + x * 0.62, core[1] + y * 0.62, core[2] - 0.3], [core[0] + x * (1.25 + (i % 3) * 0.22), core[1] + y * (1.15 + (i % 2) * 0.25), core[2] + 0.12], 0.24, 215 + i, { tone: "ice" });
      }
      for (const [i, [x, y, z]] of relays.entries()) wchunk(b, [x, y, z - 0.1], [0.7, 0.55, 0.24], 226 + i, { tone: "dark", ink: 0.03 });
      // The ridge of ice up its back.
      for (const [i, x] of [-1.5, -0.75, 0, 0.75, 1.5].entries()) wspike(b, [x, 2.2, -0.9], [x * 1.45, 4.7 - Math.abs(x) * 0.7, -2.1], 0.46, 230 + i);
      for (const [i, x] of [-1, 0, 1].entries()) wspike(b, [x, 1.0, -0.8], [x * 1.4, 1.9, -2.2], 0.4, 236 + i);
      fringe(b, [-1.0, -0.4, 0.8], [1.0, -0.4, 0.8], 6, 0.8, 0.17, 240, W);
    }),
  /** The vein of ice that feeds it, down its back; `torn`, only its ends are left. */
  vein: (torn: boolean) =>
    build((b) => {
      const line: V3[] = [[1.32, 0.75, -1.3], [1.5, 0.4, -1.42], [1.62, 0, -1.34], [1.66, -0.38, -1.06], [1.62, -0.66, -0.7], [1.54, -0.8, -0.35]];
      for (const [i, at] of line.entries()) if (!torn || i === 0 || i === 5) wchunk(b, at, [0.42, 0.46, 0.42], 250 + i, { tone: "pale", rot: [i * 0.7, i * 0.4, 0], ink: 0.035 });
      if (torn) wspike(b, [1.54, -0.8, -0.4], [1.75, -1.5, -0.7], 0.16, 257, { ink: 0.03 });
    }),
  head: () =>
    build((b) => {
      wchunk(b, [0, -0.5, 0.2], [1.25, 0.6, 1.05], 261, { tone: "dark" });
      wchunk(b, [0, 0.1, 0], [1.6, 1.15, 1.35], 262);
      wchunk(b, [0, 0.42, 0.58], [1.65, 0.34, 0.5], 263, { tone: "pale", rot: [0.25, 0, 0], snow: true });
      fringe(b, [-0.45, -0.7, 0.6], [0.45, -0.7, 0.6], 5, 0.7, 0.14, 264, { ink: 0.035 });
      // The crown.
      for (let i = 0; i < 8; i += 1) {
        const q = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const [x, z] = [Math.sin(q), Math.cos(q)];
        wspike(b, [x * 0.58, 0.5, z * 0.48 - 0.05], [x * 0.95, 1.35 + (i % 2) * 0.4, z * 0.8 - 0.1], 0.2, 270 + i);
      }
    }),
  upper: (side: number) =>
    build((b) => {
      wchunk(b, [0, -1.1, 0], [1.05, 1.5, 1.15], 281, { tone: "dark" });
      wchunk(b, [0, 0, 0], [1.95, 1.5, 1.95], 282, { snow: true });
      for (const [i, z] of [-0.5, 0, 0.5].entries()) wspike(b, [side * 0.55, 0.45, z], [side * 1.25, 1.35 - Math.abs(z) * 0.5, z * 1.5], 0.27, 284 + i);
    }),
  fore: (side: number) =>
    build((b) => {
      wchunk(b, [0, -0.6, 0.25], [1.6, 1.7, 1.6], 291);
      wchunk(b, [0, -1.65, 0.5], [1.95, 1.2, 1.95], 292, { tone: "pale", snow: true });
      for (const [i, x] of [-0.6, 0, 0.6].entries()) wspike(b, [x, -1.8, 1.2], [x * 1.1, -2.1, 1.85], 0.23, 294 + i);
      wspike(b, [side * 0.7, -0.5, 0], [side * 1.45, 0.05, -0.5], 0.28, 298);
    }),
  leg: (hipY: number) =>
    build((b) => {
      wchunk(b, [0, 1.95 - hipY, 0], [1.3, 1.8, 1.35], 301, { tone: "dark" });
      wchunk(b, [0, 1.0 - hipY, 0.15], [1.45, 1.3, 1.45], 302);
      wchunk(b, [0, 0.36 - hipY, 0.4], [1.75, 0.72, 2.15], 303, { tone: "pale", snow: true });
      wspike(b, [0, 1.5 - hipY, 0.7], [0, 2.3 - hipY, 1.25], 0.28, 304);
    }),
  /* its light */
  core: (at: V3) =>
    build((b) => {
      b.add(sphere(1), xf(IDENTITY, { p: [at[0], at[1], at[2] - 0.05], s: [0.62, 0.62, 0.36] }), LIT);
    }),
  eyes: () => build((b) => both((s) => lit(b, [s * 0.38, 0.12, 0.7], [0.5, 0.2, 0.16], 311 + s, [0, 0, s * 0.4]))),
  rune: () => build((b) => lit(b, [0, 0, 0.02], [0.4, 0.42, 0.16], 314, [0, 0, 0.6])),
};

/* ------------------------------------------------------------------ the Frosttusk (metres; its feet's middle at the origin, facing +z) */

/** Where its legs hang from (m) and how long they are. */
export const TUSKER = { hipX: 1.35, hipY: 3.5, frontZ: 1.55, backZ: -2.2, eye: [0.98, 5.35, 3.05] as V3, crest: [0, 6.9, -1.4] as V3 };

export const tusker = {
  body: () =>
    build((b) => {
      const c = (at: V3, size: V3, seed: number, look: Look = {}) => chunk(b, at, size, seed, { ink: 0.05, ...look });
      const s = (from: V3, to: V3, r: number, seed: number, look: Look = {}) => spike(b, from, to, r, seed, { ink: 0.045, ...look });
      c([0, 4.5, -1.9], [3.5, 3, 3.1], 411);
      c([0, 4.8, 0.4], [4, 3.4, 3.7], 412);
      c([0, 6.3, 0.7], [2.9, 1.5, 2.6], 413, { tone: "pale", snow: true });
      c([0, 6.05, -1.6], [2.4, 0.7, 2.5], 414, { tone: "pale", snow: true });
      // The head: a domed skull, a snowy brow, small ears, the trunk.
      c([0, 5.25, 2.6], [2.3, 2.3, 2.1], 421);
      c([0, 6.5, 2.4], [1.7, 1.15, 1.6], 422, { tone: "pale", snow: true });
      both((x) => c([x * 1.45, 5.35, 2.0], [0.34, 1.5, 1.2], 423 + x, { rot: [0, x * -0.5, x * 0.16] }));
      for (const [i, [y, z, w]] of ([[4.2, 3.6, 1.0], [3.35, 3.85, 0.84], [2.6, 3.95, 0.7], [1.95, 4.15, 0.58], [1.55, 4.6, 0.48]] as const).entries()) c([0, y, z], [w, 1, w], 425 + i, { tone: i % 2 ? "dark" : "ice", rot: [i * -0.16, 0, 0], ink: 0.04 });
      // The tusks: down, out, and up to a point.
      both((x) => {
        const line: V3[] = [[0.72, 4.35, 3.4], [1.12, 3.4, 4.1], [1.35, 2.8, 5.0], [1.25, 2.85, 5.9]];
        for (let i = 0; i < 3; i += 1) {
          const [p, q] = [line[i]!, line[i + 1]!];
          const at = new Vector3((x * (p[0] + q[0])) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2);
          const dir = new Vector3(x * (q[0] - p[0]), q[1] - p[1], q[2] - p[2]);
          const rot = new Euler().setFromRotationMatrix(new Matrix4().lookAt(dir, new Vector3(), new Vector3(0, 1, 0)));
          c([at.x, at.y, at.z], [0.42 - i * 0.05, 0.42 - i * 0.05, dir.length() * 1.2], 431 + i, { tone: "ivory", rot: [rot.x, rot.y, rot.z], ink: 0.04 });
        }
        s([x * 1.27, 2.84, 5.7], [x * 0.95, 3.75, 6.6], 0.18, 437, { tone: "ivory" });
      });
      // Its coat, frozen into icicles along the belly, the jaw and the ridge of its back.
      both((x) => fringe(b, [x * 1.7, 3.7, -3.0], [x * 1.85, 3.6, 1.9], 11, 1.25, 0.24, 440 + x * 20, { ink: 0.04 }));
      fringe(b, [-0.8, 4.3, 3.2], [0.8, 4.3, 3.2], 5, 0.8, 0.17, 480, { ink: 0.035 });
      both((x) => {
        for (const [i, z] of [-2.8, -1.7, -0.5].entries()) s([x * 1.1, 5.6, z], [x * 2.0, 7.1 - i * 0.15, z - 0.8], 0.34, 490 + i + x * 5);
      });
      s([0, 4.6, -3.3], [0, 3.4, -4.2], 0.2, 499);
    }),
  /** A leg from the hip down. */
  leg: () =>
    build((b) => {
      const c = (at: V3, size: V3, seed: number, look: Look = {}) => chunk(b, at, size, seed, { ink: 0.05, ...look });
      c([0, -0.8, 0], [1.45, 2.1, 1.55], 511);
      c([0, -2.2, 0], [1.15, 1.7, 1.25], 512, { tone: "dark" });
      c([0, -3.12, 0.08], [1.5, 0.76, 1.6], 513, { tone: "pale", snow: true });
      for (let i = 0; i < 7; i += 1) {
        const q = (i / 7) * Math.PI * 2;
        spike(b, [Math.sin(q) * 0.58, -1.5, Math.cos(q) * 0.62], [Math.sin(q) * 0.7, -2.5, Math.cos(q) * 0.75], 0.2, 515 + i, { ink: 0.04 });
      }
    }),
  /** The boulders it throws: 2.6 m across, standing on the origin. */
  boulder: (seed: number) =>
    build((b) => {
      chunk(b, [0, 1.3, 0], [2.7, 2.6, 2.7], 600 + seed, { ink: 0.05, snow: true });
      for (let i = 0; i < 4; i += 1) {
        const q = ((i + seed * 0.3) / 4) * Math.PI * 2;
        spike(b, [Math.sin(q) * 0.95, 1.5, Math.cos(q) * 0.95], [Math.sin(q) * 1.5, 2.7, Math.cos(q) * 1.5], 0.38, 610 + seed * 5 + i, { ink: 0.04 });
      }
    }),
  /** Red-hot cracks along its spine: dim, then blazing when it overheats. */
  spine: () =>
    build((b) => {
      for (const [i, z] of [-2.7, -2, -1.3, -0.6].entries()) {
        spike(b, [0.12 * (i % 2 ? 1 : -1), 6.1, z], [0.2 * (i % 2 ? 1 : -1), 7.35 - Math.abs(z + 1.6) * 0.3, z - 0.35], 0.3, 620 + i, { ink: 0, paint: LIT });
      }
    }),
  eye: () => build((b) => b.add(cylinder(8), xf(IDENTITY, { r: [Math.PI / 2, 0, 0], s: [0.17, 0.16, 0.12] }), LIT)),
};
