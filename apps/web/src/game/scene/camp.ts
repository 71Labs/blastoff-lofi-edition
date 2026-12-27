/**
 * The yetis' camp, built in code: tents, fires, igloos, sledges, skis, prayer flags, the tea stall,
 * a snow yeti. The open world's shore and the battle arena's far bank both use them. Each stands on
 * y = 0, its front toward +z, in up to four builders by surface (see Kit). Geometry only: no loading.
 */
import { Matrix4, Quaternion, Vector3, type BufferGeometry } from "three";
import { MeshBuilder, box, color as colourOf, cone, cylinder, sphere, xf, type Paint } from "./builder";

export type PropRange = "small" | "mid" | "tall";

export interface Kit {
  matte: MeshBuilder;
  metal: MeshBuilder;
  wet: MeshBuilder;
  glow: MeshBuilder;
}

export interface Recipe {
  range: PropRange;
  build: (k: Kit) => void;
}

export const newKit = (): Kit => ({ matte: new MeshBuilder(), metal: new MeshBuilder(), wet: new MeshBuilder(), glow: new MeshBuilder() });

const PAINT = {
  wood: "#a9683a",
  woodDark: "#714425",
  plank: "#c98a52",
  steelDark: "#2b3964",
  black: "#172149",
  white: "#eef4ff",
  yellow: "#ffd23f",
} as const;
const LAMP = "#ffe79a";

const I = new Matrix4();
const UP = new Vector3(0, 1, 0);

/* ------------------------------------------------------------------ helpers */

/** A box centred at (x, y, z), w x h x d, turned by r (radians, XYZ). */
export function bx(b: MeshBuilder, x: number, y: number, z: number, w: number, h: number, d: number, paint: Paint, r: [number, number, number] = [0, 0, 0], frame: Matrix4 = I): void {
  b.add(box(), xf(frame, { p: [x, y, z], r, s: [w, h, d] }), paint);
}

/** A standing column from y0 to y1, radius r0 at the foot, r1 at the top. */
export function col(b: MeshBuilder, x: number, z: number, y0: number, y1: number, r0: number, r1: number, segments: number, paint: Paint, frame: Matrix4 = I): void {
  b.add(cylinder(segments, r1 / r0, 1), xf(frame, { p: [x, (y0 + y1) / 2, z], s: [r0, y1 - y0, r0] }), paint);
}

/** A round bar from a to c (radius r). */
export function tube(b: MeshBuilder, a: readonly [number, number, number], c: readonly [number, number, number], r: number, paint: Paint, segments = 6, frame: Matrix4 = I): void {
  const from = new Vector3(...a);
  const to = new Vector3(...c);
  const dir = to.clone().sub(from);
  const len = dir.length();
  if (len < 1e-5) return;
  const q = new Quaternion().setFromUnitVectors(UP, dir.normalize());
  const m = new Matrix4().compose(from.add(to).multiplyScalar(0.5), q, new Vector3(r, len, r));
  b.add(cylinder(segments), new Matrix4().multiplyMatrices(frame, m), paint);
}

/** A square bar from a to c (thick across). */
export function bar(b: MeshBuilder, a: readonly [number, number, number], c: readonly [number, number, number], thick: number, paint: Paint, frame: Matrix4 = I): void {
  const from = new Vector3(...a);
  const to = new Vector3(...c);
  const dir = to.clone().sub(from);
  const len = dir.length();
  if (len < 1e-5) return;
  const q = new Quaternion().setFromUnitVectors(UP, dir.normalize());
  const m = new Matrix4().compose(from.add(to).multiplyScalar(0.5), q, new Vector3(thick, len, thick));
  b.add(box(), new Matrix4().multiplyMatrices(frame, m), paint);
}

/** A primitive turned inside out: drawn a little bigger round a shape, it's the shape's ink line. */
export function ink(b: MeshBuilder, geometry: BufferGeometry, matrix: Matrix4, paint = "#0b1230"): void {
  const pos = geometry.getAttribute("position");
  const c = colourOf(paint);
  const positions: number[] = [];
  const colors: number[] = [];
  const p = new Vector3();
  for (let i = 0; i < pos.count; i += 1) {
    p.fromBufferAttribute(pos, i).applyMatrix4(matrix);
    positions.push(p.x, p.y, p.z);
    colors.push(c.r, c.g, c.b);
  }
  const index = geometry.getIndex();
  const at = (i: number): number => (index ? index.getX(i) : i);
  const indices: number[] = [];
  for (let i = 0; i < (index ? index.count : pos.count); i += 3) indices.push(at(i), at(i + 2), at(i + 1));
  b.addRaw(positions, new Array(positions.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), colors, indices);
}

/** A blob (low icosahedron) at (x, y, z) scaled (sx, sy, sz). */
export function blob(b: MeshBuilder, x: number, y: number, z: number, sx: number, sy: number, sz: number, paint: Paint, detail = 0, r: [number, number, number] = [0, 0, 0], frame: Matrix4 = I): void {
  b.add(sphere(detail), xf(frame, { p: [x, y, z], r, s: [sx, sy, sz] }), paint);
}

/** A flat ellipse lying on y (a disc a hair thick). */
export function disc(b: MeshBuilder, x: number, y: number, z: number, rx: number, rz: number, paint: Paint, segments = 10, turn = 0, frame: Matrix4 = I): void {
  b.add(cylinder(segments), xf(frame, { p: [x, y, z], r: [0, turn, 0], s: [rx, 0.012, rz] }), paint);
}

export const SNOW = "#f7fbff";
/** Prayer flags, in the order they hang. */
const PRAYER = ["#4f9ff0", SNOW, "#ff6b5b", "#4fecc1", "#ffd23f"] as const;

type Point = readonly [number, number, number];

/** A string of prayer flags from a to c, sagging, `n` flags on it. */
function prayerFlags(b: MeshBuilder, frame: Matrix4, a: Point, c: Point, n: number): void {
  const at = (t: number, sag = 0.25): Vector3 => new Vector3(a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t - Math.sin(t * Math.PI) * sag, a[2] + (c[2] - a[2]) * t);
  const yaw = Math.atan2(-(c[2] - a[2]), c[0] - a[0]);
  for (let k = 0; k < 4; k += 1) bar(b, at(k / 4).toArray(), at((k + 1) / 4).toArray(), 0.02, PAINT.woodDark, frame);
  for (let k = 0; k < n; k += 1) {
    const p = at((k + 0.5) / n);
    bx(b, p.x, p.y - 0.14, p.z, 0.24, 0.26, 0.015, PRAYER[k % PRAYER.length]!, [0, yaw, (k % 3) * 0.08 - 0.08], frame);
  }
}

/** Stones stacked about a pole `height` tall, snow on them, prayer flags strung down from its top to `reach` m out. */
export function cairn(b: MeshBuilder, frame: Matrix4, height: number, reach: number): void {
  const stones = ["#5a6488", "#76809f", "#8b96b8"];
  const lump = (x: number, y: number, z: number, w: number, h: number, r: [number, number, number], paint: string) => b.add(sphere(0), xf(frame, { p: [x, y, z], r, s: [w, h, w] }), paint);
  const rows: [n: number, r: number, y: number, size: number][] = [[7, 0.5, 0.14, 0.27], [5, 0.33, 0.42, 0.24], [3, 0.17, 0.68, 0.2]];
  rows.forEach(([n, r, y, size], row) => {
    for (let k = 0; k < n; k += 1) {
      const q = ((k + row * 0.5) / n) * Math.PI * 2;
      lump(Math.cos(q) * r, y, Math.sin(q) * r, size, size * 0.72, [k, q, 0], stones[(k + row) % 3]!);
    }
  });
  lump(0, 0.86, 0, 0.22, 0.09, [0, 0, 0], SNOW);
  col(b, 0, 0, 0, height, 0.055, 0.04, 6, PAINT.wood, frame);
  lump(0, height + 0.03, 0, 0.09, 0.09, [0, 0, 0], PAINT.yellow);
  for (let k = 0; k < 3; k += 1) {
    const q = (k / 3) * Math.PI * 2 + 0.5;
    prayerFlags(b, frame, [0, height - 0.1, 0], [Math.cos(q) * reach, 0.15, Math.sin(q) * reach], 9);
  }
}

/* ------------------------------------------------------------------ the pieces */

/** A ridge tent, its open end toward +z, snow along the ridge. */
function tent(cloth: string, trim: string): Recipe {
  return {
    range: "mid",
    build: ({ matte }) => {
      const lean = 0.62;
      for (const side of [-1, 1]) {
        bx(matte, side * 0.56, 0.78, 0, 0.06, 1.9, 2.3, cloth, [0, 0, side * lean]);
        bx(matte, side * 0.57, 0.78, 1.1, 0.08, 1.92, 0.14, trim, [0, 0, side * lean]);
        bx(matte, side * 0.3, 1.26, -0.05, 0.07, 0.75, 2.2, SNOW, [0, 0, side * lean]);
        bar(matte, [side * 1.05, 0.04, 1.1], [side * 1.5, 0, 1.5], 0.03, PAINT.woodDark);
      }
      blob(matte, 0, 1.55, 0, 0.16, 0.1, 1.2, SNOW, 1);
      // The dark inside, a bedroll at the door.
      matte.add(cone(3), xf(I, { p: [0, 0.72, -0.85], r: [0, Math.PI / 2, 0], s: [1.05, 1.45, 0.4] }), "#131d44");
      tube(matte, [-0.4, 0.14, 0.7], [0.4, 0.14, 0.7], 0.14, trim, 7);
    },
  };
}

const campfire: Recipe = {
  range: "mid",
  build: ({ matte, glow }) => {
    for (let k = 0; k < 8; k += 1) {
      const q = (k / 8) * Math.PI * 2;
      blob(matte, Math.cos(q) * 0.55, 0.08, Math.sin(q) * 0.55, 0.17, 0.13, 0.15, k % 2 ? "#76809f" : "#5a6488", 0, [k, k * 2, 0]);
    }
    disc(matte, 0, 0.02, 0, 0.5, 0.5, "#19244c", 9);
    for (let k = 0; k < 4; k += 1) {
      const q = (k / 4) * Math.PI * 2 + 0.4;
      tube(matte, [Math.cos(q) * 0.42, 0.05, Math.sin(q) * 0.42], [-Math.cos(q) * 0.05, 0.42, -Math.sin(q) * 0.05], 0.06, PAINT.woodDark, 5);
    }
    glow.add(cone(5), xf(I, { p: [0, 0.42, 0], s: [0.26, 0.72, 0.26] }), "#ff6b3d");
    glow.add(cone(5), xf(I, { p: [0.05, 0.36, 0.05], r: [0, 0.6, 0.12], s: [0.17, 0.52, 0.17] }), "#ffd23f");
    // A kettle over it on a tripod.
    for (let k = 0; k < 3; k += 1) {
      const q = (k / 3) * Math.PI * 2;
      bar(matte, [Math.cos(q) * 0.75, 0, Math.sin(q) * 0.75], [0, 1.55, 0], 0.045, PAINT.wood);
    }
    bar(matte, [0, 1.5, 0], [0, 1.12, 0], 0.02, PAINT.black);
    blob(matte, 0, 0.98, 0, 0.17, 0.14, 0.17, "#2f3b63", 1);
  },
};

const logSeat: Recipe = {
  range: "small",
  build: ({ matte }) => {
    tube(matte, [-0.75, 0.2, 0], [0.75, 0.2, 0], 0.2, PAINT.wood, 7);
    for (const x of [-0.755, 0.755]) col(matte, x, 0, 0.19, 0.21, 0.01, 0.01, 3, PAINT.plank);
    blob(matte, 0.1, 0.39, 0, 0.6, 0.07, 0.17, SNOW, 1);
  },
};

/** A pair of skis stood in the snow, and their poles. */
function skis(paint: string, stripe: string): Recipe {
  return {
    range: "mid",
    build: ({ matte }) => {
      for (const x of [-0.12, 0.12]) {
        bx(matte, x, 0.9, 0, 0.13, 1.9, 0.035, (p) => colourOf(Math.abs(p.y - 1.2) < 0.16 ? stripe : paint), [0, 0, x * 0.5]);
        bx(matte, x * 1.55, 1.9, 0.05, 0.12, 0.22, 0.03, paint, [0.5, 0, x * 0.5]);
      }
      for (const x of [-0.42, 0.4]) {
        bar(matte, [x, 0, 0.05], [x * 0.8, 1.25, 0], 0.03, PAINT.steelDark);
        blob(matte, x * 0.8, 1.28, 0, 0.045, 0.08, 0.045, PAINT.black, 0);
      }
      blob(matte, 0, 0.02, 0, 0.55, 0.14, 0.32, SNOW, 1);
    },
  };
}

const skiRack: Recipe = {
  range: "mid",
  build: ({ matte }) => {
    for (const x of [-1.3, 1.3]) {
      bar(matte, [x, 0, -0.4], [x, 1.25, 0], 0.07, PAINT.wood);
      bar(matte, [x, 0, 0.4], [x, 1.25, 0], 0.07, PAINT.wood);
    }
    tube(matte, [-1.45, 1.22, 0], [1.45, 1.22, 0], 0.05, PAINT.woodDark);
    blob(matte, 0, 1.29, 0, 1.4, 0.06, 0.09, SNOW, 1);
    const paints = ["#ff6b5b", "#ffd23f", "#4f9ff0"];
    for (let k = 0; k < 6; k += 1) bx(matte, -1.0 + k * 0.4, 0.95, -0.36, 0.13, 1.95, 0.035, paints[Math.floor(k / 2)]!, [0.32, 0, 0]);
  },
};

/** A wooden sledge, loaded and roped. */
function sledge(load: string): Recipe {
  return {
    range: "mid",
    build: ({ matte }) => {
      for (const x of [-0.36, 0.36]) {
        bx(matte, x, 0.07, 0, 0.07, 0.08, 2.0, PAINT.woodDark);
        bar(matte, [x, 0.07, 1.0], [x, 0.42, 1.3], 0.07, PAINT.woodDark);
        for (const z of [-0.7, 0, 0.7]) bx(matte, x, 0.2, z, 0.06, 0.24, 0.06, PAINT.woodDark);
      }
      for (let k = 0; k < 5; k += 1) bx(matte, -0.32 + k * 0.16, 0.34, -0.05, 0.13, 0.05, 1.95, PAINT.plank);
      bx(matte, 0, 0.6, -0.45, 0.62, 0.46, 0.7, PAINT.wood);
      tube(matte, [-0.34, 0.55, 0.35], [0.34, 0.55, 0.35], 0.2, load, 8);
      blob(matte, 0, 0.86, -0.45, 0.34, 0.08, 0.38, SNOW, 1);
      for (const z of [-0.62, -0.28]) bx(matte, 0, 0.6, z, 0.65, 0.49, 0.035, "#ffd23f");
    },
  };
}

/** A cairn of stones and a pole, prayer flags strung down from it. */
const flagCairn: Recipe = { range: "mid", build: ({ matte }) => cairn(matte, I, 3.4, 2.6) };

/** The tea stall: planks, a snowed-in roof, a pot on the boil. */
const teaStall: Recipe = {
  range: "mid",
  build: ({ matte, glow }) => {
    for (const [x, z] of [[-1.7, -1.1], [1.7, -1.1], [-1.7, 1.1], [1.7, 1.1]] as const) col(matte, x, z, 0, 2.5, 0.09, 0.08, 6, PAINT.woodDark);
    for (const side of [-1, 1]) {
      bx(matte, 0, 2.83, side * 0.78, 4.1, 0.09, 1.85, PAINT.wood, [side * 0.42, 0, 0]);
      bx(matte, 0, 2.97, side * 0.7, 4.0, 0.2, 1.62, SNOW, [side * 0.42, 0, 0]);
    }
    blob(matte, 0, 3.32, 0, 2.0, 0.16, 0.3, SNOW, 1);
    bx(matte, 0, 0.52, 1.25, 3.2, 1.04, 0.5, PAINT.wood);
    bx(matte, 0, 1.07, 1.3, 3.4, 0.08, 0.65, PAINT.plank);
    for (const x of [-1.1, 0, 1.1]) {
      col(matte, x, 2.0, 0, 0.42, 0.2, 0.22, 7, PAINT.wood);
      blob(matte, x, 0.44, 2.0, 0.2, 0.05, 0.2, SNOW, 0);
    }
    bx(matte, 0, 1.15, -1.0, 3.0, 0.06, 0.32, PAINT.woodDark);
    bx(matte, 0, 1.55, -1.0, 3.0, 0.06, 0.32, PAINT.woodDark);
    // Tins on the shelves, the pot and its cups on the counter.
    for (let k = 0; k < 10; k += 1) col(matte, -1.3 + k * 0.29, -1.0, k < 5 ? 1.18 : 1.58, (k < 5 ? 1.18 : 1.58) + 0.24, 0.09, 0.09, 6, PRAYER[k % PRAYER.length]!);
    blob(matte, -0.9, 1.3, 1.3, 0.24, 0.2, 0.24, "#ff6b5b", 1);
    col(matte, -0.9, 1.3, 1.46, 1.54, 0.07, 0.05, 6, "#ffd23f");
    for (const x of [-0.3, 0.05, 0.4]) col(matte, x, 1.35, 1.11, 1.23, 0.06, 0.075, 6, SNOW);
    prayerFlags(matte, I, [-1.8, 2.45, 1.3], [1.8, 2.45, 1.3], 13);
    for (const x of [-1.55, 1.55]) blob(glow, x, 2.05, 1.25, 0.1, 0.14, 0.1, LAMP);
    blob(glow, 0, 2.3, 0, 0.14, 0.1, 0.14, LAMP);
  },
};

/** An igloo of cut blocks, its door toward +z. */
const igloo: Recipe = {
  range: "mid",
  build: ({ matte }) => {
    const rows = 5;
    for (let row = 0; row < rows; row += 1) {
      const q0 = (row / rows) * 1.32;
      const q1 = ((row + 1) / rows) * 1.32;
      const y = (Math.sin(q0) + Math.sin(q1)) * 0.86;
      const r = (Math.cos(q0) + Math.cos(q1)) * 0.86;
      const n = Math.max(5, Math.round(r * 7));
      for (let k = 0; k < n; k += 1) {
        const q = ((k + (row % 2) * 0.5) / n) * Math.PI * 2;
        if (row < 3 && Math.abs(Math.atan2(Math.cos(q), Math.sin(q))) < 0.42) continue;
        bx(matte, Math.cos(q) * r, y, Math.sin(q) * r, 0.26, 0.38, ((Math.PI * 2 * r) / n) * 0.95, (k * 7 + row * 3) % 4 === 0 ? "#cfe4ff" : (k + row) % 3 === 0 ? "#e2effe" : SNOW, [0, -q, 0], I);
      }
    }
    blob(matte, 0, 1.62, 0, 0.62, 0.2, 0.62, SNOW, 1);
    // The way in: an arch of blocks, dark inside.
    for (let k = 0; k <= 6; k += 1) {
      const q = (k / 6) * Math.PI;
      bx(matte, Math.cos(q) * 0.62, 0.35 + Math.sin(q) * 0.62, 1.85, 0.26, 0.36, 0.75, k % 2 ? "#cfe4ff" : SNOW, [0, 0, q]);
    }
    blob(matte, 0, 0.42, 1.55, 0.55, 0.58, 0.2, "#131d44", 1);
    blob(matte, 0, 0, 0, 2.05, 0.16, 2.05, SNOW, 1);
  },
};

/** A yeti somebody built out of snow. */
const snowYeti: Recipe = {
  range: "small",
  build: ({ matte }) => {
    blob(matte, 0, 0.42, 0, 0.52, 0.48, 0.48, SNOW, 1);
    blob(matte, 0, 1.0, 0, 0.42, 0.38, 0.38, "#eaf3ff", 1);
    blob(matte, 0, 1.44, 0.02, 0.27, 0.27, 0.25, SNOW, 1);
    blob(matte, 0, 1.42, 0.17, 0.18, 0.19, 0.12, "#7cc4ff", 1);
    for (const x of [-0.07, 0.07]) blob(matte, x, 1.47, 0.28, 0.035, 0.03, 0.03, PAINT.black, 0);
    bx(matte, 0, 1.35, 0.29, 0.15, 0.03, 0.03, "#2c479c");
    for (const side of [-1, 1]) {
      bar(matte, [side * 0.35, 1.05, 0], [side * 0.85, 1.35, 0.1], 0.05, PAINT.woodDark);
      bar(matte, [side * 0.7, 1.24, 0.07], [side * 0.82, 1.5, 0.05], 0.03, PAINT.woodDark);
    }
    col(matte, 0, 0, 1.2, 1.27, 0.29, 0.29, 9, "#ff6b5b");
    bx(matte, 0.17, 1.05, 0.33, 0.12, 0.34, 0.04, "#ff6b5b", [0.1, 0, 0.1]);
  },
};

const snowballs: Recipe = {
  range: "small",
  build: ({ matte }) => {
    for (const [x, y, z] of [[-0.2, 0.13, -0.12], [0.1, 0.13, -0.16], [-0.06, 0.13, 0.12], [0.24, 0.13, 0.1], [0.02, 0.35, -0.03]] as const) blob(matte, x, y, z, 0.15, 0.15, 0.15, y > 0.2 ? "#eaf3ff" : SNOW, 1);
  },
};

/** A hole cut in the ice: the blue water, a stool, a rod and the day's catch. */
const fishingHole: Recipe = {
  range: "mid",
  build: ({ matte, wet }) => {
    disc(wet, 0, 0.03, 0, 0.55, 0.55, "#2c74b8", 10);
    for (let k = 0; k < 9; k += 1) {
      const q = (k / 9) * Math.PI * 2;
      blob(matte, Math.cos(q) * 0.62, 0.06, Math.sin(q) * 0.62, 0.2, 0.12, 0.16, k % 2 ? "#cfe4ff" : SNOW, 0, [0, q, 0]);
    }
    col(matte, 0, 1.25, 0, 0.42, 0.2, 0.22, 7, PAINT.wood);
    bar(matte, [0.35, 0.1, 0.95], [0.1, 1.25, 0.1], 0.03, PAINT.woodDark);
    bar(matte, [0.1, 1.25, 0.1], [0, 0.05, 0], 0.01, PAINT.white);
    bx(matte, -0.85, 0.17, 0.75, 0.5, 0.32, 0.4, PAINT.plank, [0, 0.4, 0]);
    for (const x of [-0.97, -0.75]) blob(matte, x, 0.38, 0.75, 0.06, 0.06, 0.2, "#4f9ff0", 0, [0, 0.3, 0]);
  },
};

/** Shards of clear ice standing in the snow. */
function crystals(variant: number): Recipe {
  return {
    range: "small",
    build: ({ matte, wet }) => {
      const n = 4 + variant;
      for (let k = 0; k < n; k += 1) {
        const q = k * 2.4 + variant;
        const r = k === 0 ? 0 : 0.2 + 0.05 * ((k * 3) % 3);
        const h = k === 0 ? 0.85 + variant * 0.12 : 0.36 + 0.1 * ((k * 5) % 4);
        const lean: [number, number, number] = [Math.sin(q) * r * 1.6, q, -Math.cos(q) * r * 1.6];
        const foot: [number, number, number] = [Math.cos(q) * r, h * 0.3, Math.sin(q) * r];
        const ice: Paint = (_, normal) => colourOf(normal.x + normal.z * 0.6 > 0.25 ? "#e4f3ff" : normal.x + normal.z * 0.6 > -0.35 ? "#9fd0fb" : "#5b9fe8");
        wet.add(cylinder(5, 0.8), xf(I, { p: foot, r: lean, s: [0.1 + h * 0.06, h * 0.7, 0.1 + h * 0.06] }), ice);
        wet.add(cone(5), xf(I, { p: [foot[0] - lean[2] * h * 0.42, h * 0.78, foot[2] + lean[0] * h * 0.42], r: lean, s: [0.08 + h * 0.05, h * 0.3, 0.08 + h * 0.05] }), ice);
      }
      blob(matte, 0, 0, 0, 0.5, 0.1, 0.5, SNOW, 1);
    },
  };
}

export const CAMP = {
  "tent-coral": tent("#ff6b5b", "#ffd23f"),
  "tent-blue": tent("#4f9ff0", "#f4f9ff"),
  "tent-yellow": tent("#ffd23f", "#2c479c"),
  campfire,
  "log-seat": logSeat,
  "skis-coral": skis("#ff6b5b", "#f4f9ff"),
  "skis-yellow": skis("#ffd23f", "#ff6b5b"),
  "skis-blue": skis("#4f9ff0", "#f4f9ff"),
  "ski-rack": skiRack,
  "sledge-coral": sledge("#ff6b5b"),
  "sledge-yellow": sledge("#ffd23f"),
  "sledge-blue": sledge("#4f9ff0"),
  "flag-cairn": flagCairn,
  "tea-stall": teaStall,
  igloo,
  "snow-yeti": snowYeti,
  snowballs,
  "fishing-hole": fishingHole,
  "crystals-a": crystals(0),
  "crystals-b": crystals(1),
  "crystals-c": crystals(2),
} satisfies Record<string, Recipe>;
