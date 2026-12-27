/**
 * three.js geometry and materials for the arena's dressing (dressing.ts holds the layout).
 * Everything static is merged, one geometry per material, in world space:
 *
 *   timber    boxes of snow, poles, gantries, flags and strings of prayer flags
 *   foliage   pines, bushes and ice crystals
 *   lights    string-light bulbs and their wire: unlit, they glow
 *   halos     a soft additive glow quad around each bulb
 *   gulls     birds, flying their orbits entirely in the vertex shader
 *   snow      falling flakes, and steam: soft puffs off the rockets, both moved by the shader
 *
 * Motion lives in the shaders and reads per-vertex attributes, so nothing allocates or touches a
 * buffer per frame: the scene only writes a time uniform.
 *
 *   aAnim  (cloth, bob, sway, phase): cloth wave amplitude (m), bob amplitude (m), sideways sway
 *          amplitude (m), phase (rad)
 *   aAlong distance along the cloth (m), so waves travel away from the pole
 *   aAxis  the direction cloth waves push (the cloth's normal)
 *
 * Build-time code allocates freely; it runs once per arena mount.
 */
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Matrix3,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NormalBlending,
  Shape,
  ShapeGeometry,
  ShaderMaterial,
  Uint32BufferAttribute,
  Vector2,
  Vector3,
  type IUniform,
} from "three";
import { box, color, cone, cylinder, mixHex, sphere, xf } from "../scene/builder";
import { CAMP, newKit } from "../scene/camp";
import { FOOT } from "../scene/foot";
import { FOLIAGE_TINTS, buildFoliageGeometry } from "../scene/foliage-meshes";
import {
  DRESSING_COLORS,
  GULL,
  MOTION,
  STEAM_FADE,
  TEAM_CLOTH,
  WIND,
  hash01,
  stringPoint,
  type DressingLayout,
  type FlagSpec,
  type GantrySpec,
  type GullSpec,
  type MastSpec,
  type P3,
  type PlanterSpec,
  type PuffSpec,
  type StringSpec,
} from "./dressing";
import { glow } from "../scene/glow";
import { lamp } from "../scene/light";

/* ------------------------------------------------------------------ merger */

interface Anim {
  cloth: number;
  bob: number;
  sway: number;
  phase: number;
  along: number;
  axis: readonly [number, number, number];
}

const STILL: Anim = { cloth: 0, bob: 0, sway: 0, phase: 0, along: 0, axis: [0, 0, 1] };

/** A colour for every vertex, from its world position and normal (or one hex). */
type Paint = string | ((world: Vector3, normal: Vector3, local: Vector3) => Color);

interface AddOptions {
  /** Default: the geometry's own color attribute (white if it has none). */
  paint?: Paint;
  /** Multiplies the colour (linear). */
  tint?: Color;
  anim?: Anim | ((world: Vector3, local: Vector3, index: number) => Anim);
  /** One extra float per vertex (the lights' twinkle phase). */
  extra?: number;
}

/**
 * Merges transformed geometries into one indexed BufferGeometry with position, normal,
 * color, aAnim, aAlong, aAxis and (optionally) aExtra.
 */
class Merger {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private anim: number[] = [];
  private along: number[] = [];
  private axis: number[] = [];
  private extra: number[] = [];
  private indices: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  add(geometry: BufferGeometry, matrix: Matrix4, options: AddOptions = {}): this {
    const pos = geometry.getAttribute("position");
    const nor = geometry.getAttribute("normal");
    const col = geometry.getAttribute("color");
    const normalMatrix = new Matrix3().getNormalMatrix(matrix);
    const base = this.vertexCount;
    const local = new Vector3();
    const world = new Vector3();
    const n = new Vector3();
    const c = new Color();
    const flat = typeof options.paint === "string" ? color(options.paint) : null;
    const animFn = typeof options.anim === "function" ? options.anim : null;
    const animFixed = typeof options.anim === "object" ? options.anim : STILL;
    for (let i = 0; i < pos.count; i++) {
      local.fromBufferAttribute(pos, i);
      world.copy(local).applyMatrix4(matrix);
      if (nor) n.fromBufferAttribute(nor, i).applyMatrix3(normalMatrix).normalize();
      else n.set(0, 1, 0);
      this.positions.push(world.x, world.y, world.z);
      this.normals.push(n.x, n.y, n.z);
      if (flat) c.copy(flat);
      else if (typeof options.paint === "function") c.copy(options.paint(world, n, local));
      else if (col) c.setRGB(col.getX(i), col.getY(i), col.getZ(i));
      else c.setRGB(1, 1, 1);
      if (options.tint) c.multiply(options.tint);
      this.colors.push(c.r, c.g, c.b);
      const a = animFn ? animFn(world, local, i) : animFixed;
      this.anim.push(a.cloth, a.bob, a.sway, a.phase);
      this.along.push(a.along);
      this.axis.push(a.axis[0], a.axis[1], a.axis[2]);
      this.extra.push(options.extra ?? 0);
    }
    const index = geometry.getIndex();
    const flip = matrix.determinant() < 0;
    const count = index ? index.count : pos.count;
    for (let i = 0; i < count; i += 3) {
      const a = index ? index.getX(i) : i;
      const b = index ? index.getX(i + 1) : i + 1;
      const d = index ? index.getX(i + 2) : i + 2;
      if (flip) this.indices.push(base + a, base + d, base + b);
      else this.indices.push(base + a, base + b, base + d);
    }
    return this;
  }

  build(withExtra = false): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute("aAnim", new Float32BufferAttribute(this.anim, 4));
    geometry.setAttribute("aAlong", new Float32BufferAttribute(this.along, 1));
    geometry.setAttribute("aAxis", new Float32BufferAttribute(this.axis, 3));
    if (withExtra) geometry.setAttribute("aExtra", new Float32BufferAttribute(this.extra, 1));
    geometry.setIndex(new Uint32BufferAttribute(this.indices, 1));
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    return geometry;
  }
}

/* ------------------------------------------------------------- primitives */

const UP = new Vector3(0, 1, 0);

function v3(p: P3): Vector3 {
  return new Vector3(p.x, p.y, p.z);
}

/** Matrix taking a unit, centred primitive's Y axis from a to b, with cross-section (w, d). */
function beam(a: Vector3, b: Vector3, w: number, d = w): Matrix4 {
  const dir = new Vector3().subVectors(b, a);
  const len = dir.length();
  const y = dir.normalize();
  const ref = Math.abs(y.z) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1);
  const x = new Vector3().crossVectors(y, ref).normalize();
  const z = new Vector3().crossVectors(x, y).normalize();
  const m = new Matrix4().makeBasis(x, y, z);
  m.setPosition(new Vector3().addVectors(a, b).multiplyScalar(0.5));
  return m.multiply(new Matrix4().makeScale(w, len, d));
}

/** A flat grid in local XY: x from 0 to `width`, y from 0 down to -`height`, facing +Z. */
function clothGrid(width: number, height: number, nu: number, nv: number): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      positions.push((width * i) / nu, (-height * j) / nv, 0);
      normals.push(0, 0, 1);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      indices.push(a, a + nu + 1, a + 1, a + 1, a + nu + 1, a + nu + 2);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(positions, 3));
  g.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  g.setIndex(indices);
  return g;
}

/** Midpoint-subdivides a triangle soup `levels` times (so a flat shape can bend with its cloth). */
function subdivide(geometry: BufferGeometry, levels: number): BufferGeometry {
  let g = geometry.index ? geometry.toNonIndexed() : geometry;
  for (let l = 0; l < levels; l++) {
    const src = g.getAttribute("position");
    const out: number[] = [];
    const p = [new Vector3(), new Vector3(), new Vector3()];
    for (let i = 0; i < src.count; i += 3) {
      p[0]!.fromBufferAttribute(src, i);
      p[1]!.fromBufferAttribute(src, i + 1);
      p[2]!.fromBufferAttribute(src, i + 2);
      const m01 = p[0]!.clone().add(p[1]!).multiplyScalar(0.5);
      const m12 = p[1]!.clone().add(p[2]!).multiplyScalar(0.5);
      const m20 = p[2]!.clone().add(p[0]!).multiplyScalar(0.5);
      for (const [a, b, c] of [
        [p[0]!, m01, m20],
        [m01, p[1]!, m12],
        [m20, m12, p[2]!],
        [m01, m12, m20],
      ] as const) {
        out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      }
    }
    g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(out, 3));
  }
  const n: number[] = [];
  for (let i = 0; i < g.getAttribute("position").count; i++) n.push(0, 0, 1);
  g.setAttribute("normal", new Float32BufferAttribute(n, 3));
  return g;
}

/** The bolt in a unit box (x right, y up), centred at (0.5, 0.5). */
let footCache: BufferGeometry | null = null;

/** A yeti's foot as a subdivided flat shape in local XY, centred at the origin, 1 m tall, facing +Z. */
function footGeometry(): BufferGeometry {
  if (!footCache) {
    const flat = new ShapeGeometry(FOOT.map((poly) => new Shape(poly.map(([x, y]) => new Vector2(x, y)))));
    footCache = subdivide(flat, 2);
    flat.dispose();
  }
  return footCache;
}

/** Points along a sagging string at roughly `step` metres apart (always both ends). */
function stringSamples(s: StringSpec, step: number): { t: number; p: Vector3 }[] {
  const span = Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y, s.to.z - s.from.z) + s.sag;
  const n = Math.max(2, Math.ceil(span / step));
  const out: { t: number; p: Vector3 }[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push({ t, p: v3(stringPoint(s, t)) });
  }
  return out;
}

/** A thin tube through `points` (segments of a 4-sided prism; the unit cylinder has radius 1). */
function addTube(m: Merger, points: Vector3[], radius: number, paint: string, options: Omit<AddOptions, "paint"> = {}): void {
  for (let i = 0; i + 1 < points.length; i++) {
    m.add(cylinder(4, 1, 1, true), beam(points[i]!, points[i + 1]!, radius), { ...options, paint });
  }
}

/* --------------------------------------------------------- static dressing */

/** Settled snow: white on top, blue on the sides. */
const snowPaint = (_w: Vector3, n: Vector3): Color => mixHex(DRESSING_COLORS.snowShade, DRESSING_COLORS.snow, 0.55 + n.y * 0.5).clone();

/** A box of planks heaped with snow. */
function addPlanter(m: Merger, p: PlanterSpec): void {
  const w = p.maxX - p.minX;
  const d = p.maxZ - p.minZ;
  const h = p.top - p.bottom;
  const cx = (p.minX + p.maxX) / 2;
  const cz = (p.minZ + p.maxZ) / 2;
  const root = new Matrix4();
  for (let k = 0; k < 3; k += 1) {
    m.add(box(), xf(root, { p: [cx, p.bottom + (h * (k + 0.5)) / 3 - 0.03, cz], s: [w - (k % 2) * 0.05, h / 3 - 0.035, d - (k % 2) * 0.05] }), { paint: k % 2 ? DRESSING_COLORS.timberPale : DRESSING_COLORS.timber });
  }
  for (const x of [p.minX, p.maxX]) for (const z of [p.minZ, p.maxZ]) m.add(box(), xf(root, { p: [x, p.bottom + h / 2 - 0.03, z], s: [0.14, h + 0.04, 0.14] }), { paint: DRESSING_COLORS.timberDark });
  // The heap: a long low mound a little wider than the box, lumps along it.
  m.add(sphere(2), xf(root, { p: [cx, p.top - 0.06, cz], s: [w * 0.54, 0.2, d * 0.56] }), { paint: snowPaint });
  const long = Math.max(w, d);
  const n = Math.max(2, Math.round(long / 1.1));
  for (let k = 0; k < n; k += 1) {
    const t = ((k + 0.5) / n - 0.5) * (long - 0.7);
    const s = 0.42 + 0.14 * hash01(k * 7 + Math.round(cx * 10));
    m.add(sphere(1), xf(root, { p: [w >= d ? cx + t : cx, p.top - 0.04, w >= d ? cz : cz + t], s: [s, 0.2, s] }), { paint: snowPaint });
  }
}

function addMast(m: Merger, mast: MastSpec): void {
  const root = new Matrix4();
  m.add(cylinder(6, 0.8, 1, true), xf(root, { p: [mast.x, (mast.baseY + mast.topY) / 2, mast.z], s: [mast.radius, mast.topY - mast.baseY, mast.radius] }), { paint: DRESSING_COLORS.timber });
  // Lashings, a yellow knob, the bracket on the hull.
  for (const y of [mast.baseY + 0.9, mast.topY - 0.32]) m.add(cylinder(6), xf(root, { p: [mast.x, y, mast.z], s: [mast.radius * 1.35, 0.16, mast.radius * 1.35] }), { paint: DRESSING_COLORS.timberDark });
  m.add(sphere(1), xf(root, { p: [mast.x, mast.topY + 0.1, mast.z], s: 0.14 }), { paint: DRESSING_COLORS.finial });
  m.add(box(), xf(root, { p: [mast.x, mast.baseY + 0.45, mast.z], s: [0.36, 0.2, 0.36] }), { paint: DRESSING_COLORS.timberDark });
  addPennant(m, { x: mast.x, y: mast.topY - 0.05, z: mast.z }, mast.wind, 1.0, 0.55, DRESSING_COLORS.pennant, hash01(mast.x * 13 + mast.z * 7) * 6.28);
}

/** Frame for cloth flying from a pole: local +X downwind, +Y up, +Z the cloth normal. */
function clothFrame(origin: P3, wind: { x: number; z: number }): { m: Matrix4; normal: [number, number, number] } {
  const x = new Vector3(wind.x, 0, wind.z).normalize();
  const z = new Vector3().crossVectors(x, UP).normalize();
  const m = new Matrix4().makeBasis(x, UP, z).setPosition(origin.x, origin.y, origin.z);
  return { m, normal: [z.x, z.y, z.z] };
}

/** Cloth anim: no motion at the pole, full amplitude at the free edge (eased). */
function clothAnim(amplitude: number, length: number, phase: number, normal: readonly [number, number, number]) {
  return (_world: Vector3, local: Vector3): Anim => {
    const u = Math.min(1, Math.max(0, local.x / length));
    return { cloth: amplitude * Math.pow(u, 1.3), bob: 0, sway: 0, phase, along: Math.max(0, local.x), axis: normal };
  };
}

/** A triangular pennant flying from a pole. */
function addPennant(m: Merger, at: P3, wind: { x: number; z: number }, length: number, height: number, paint: string, phase: number): void {
  const { m: frame, normal } = clothFrame(at, wind);
  // Pennant: (0,0)-(0,-h)-(L,-h/2), as a grid so it can wave.
  const g = clothGrid(length, height, 6, 3);
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    // Taper toward the tip: squeeze y toward the centre line.
    const taper = 1 - x / length;
    pos.setY(i, -height / 2 + (y + height / 2) * taper);
  }
  const anim = clothAnim(MOTION.flag * 0.7, length, phase, normal);
  m.add(g, frame, { paint, anim });
  g.dispose();
}

function addFlag(m: Merger, f: FlagSpec): void {
  const root = new Matrix4();
  m.add(cylinder(8, 1, 1, false), xf(root, { p: [f.x, (f.baseY + f.topY) / 2, f.z], s: [0.06, f.topY - f.baseY, 0.06] }), { paint: DRESSING_COLORS.timber });
  m.add(sphere(1), xf(root, { p: [f.x, f.topY + 0.08, f.z], s: 0.12 }), { paint: DRESSING_COLORS.finial });
  m.add(box(), xf(root, { p: [f.x, f.baseY + 0.5, f.z], s: [0.3, 0.18, 0.3] }), { paint: DRESSING_COLORS.timberDark });
  const { m: frame, normal } = clothFrame({ x: f.x, y: f.topY - 0.06, z: f.z }, f.wind);
  const phase = hash01(Math.round(f.z * 100)) * 6.28;
  const anim = clothAnim(MOTION.flag, f.width, phase, normal);
  const cloth = clothGrid(f.width, f.height, 10, 5);
  m.add(cloth, new Matrix4().multiplyMatrices(frame, new Matrix4().makeTranslation(0.05, 0, 0)), { paint: TEAM_CLOTH[f.team], anim });
  cloth.dispose();
  const s = f.height * 0.78;
  for (const side of [1, -1]) {
    const foot = new Matrix4().makeTranslation(0.05 + f.width * 0.5, -f.height / 2, side * 0.05).multiply(new Matrix4().makeScale(side * s, s, 1));
    m.add(footGeometry(), new Matrix4().multiplyMatrices(frame, foot), { paint: DRESSING_COLORS.mark, anim });
  }
}

function addGantry(m: Merger, g: GantrySpec): void {
  const h = g.half;
  const post = 0.17;
  const corners = [
    [g.x - h, g.z - h],
    [g.x + h, g.z - h],
    [g.x + h, g.z + h],
    [g.x - h, g.z + h],
  ] as const;
  const root = new Matrix4();
  for (const [x, z] of corners) {
    m.add(box(), xf(root, { p: [x, (g.baseY + g.topY) / 2, z], s: [post, g.topY - g.baseY, post] }), { paint: DRESSING_COLORS.timber });
  }
  // Rings every ~1.3 m and a zig-zag brace on each face.
  const levels = Math.max(2, Math.round((g.topY - g.baseY) / 1.3));
  for (let l = 0; l <= levels; l++) {
    const y = g.baseY + ((g.topY - g.baseY) * l) / levels;
    for (let k = 0; k < 4; k++) {
      const [ax, az] = corners[k]!;
      const [bx, bz] = corners[(k + 1) % 4]!;
      m.add(box(), beam(new Vector3(ax, y, az), new Vector3(bx, y, bz), 0.1), { paint: DRESSING_COLORS.timberPale });
      if (l < levels) {
        const y1 = g.baseY + ((g.topY - g.baseY) * (l + 1)) / levels;
        const flip = (l + k) % 2 === 0;
        m.add(box(), beam(new Vector3(flip ? ax : bx, y, flip ? az : bz), new Vector3(flip ? bx : ax, y1, flip ? bz : az), 0.07), { paint: DRESSING_COLORS.timberDark });
      }
    }
  }
  // Floor planks at the bottom, a roof deep in snow on top, brackets back to the hull.
  m.add(box(), xf(root, { p: [g.x, g.baseY - 0.1, g.z], s: [2 * h + 0.3, 0.2, 2 * h + 0.3] }), { paint: DRESSING_COLORS.timberPale });
  m.add(box(), xf(root, { p: [g.x, g.topY + 0.05, g.z], s: [2 * h + 0.42, 0.14, 2 * h + 0.42] }), { paint: DRESSING_COLORS.timberDark });
  m.add(sphere(2), xf(root, { p: [g.x, g.topY + 0.1, g.z], s: [h * 1.36, 0.36, h * 1.36] }), { paint: snowPaint });
  const hullX = g.x - h - 0.28;
  const bracketY = g.baseY + 0.65;
  for (const dz of [-h, h]) {
    m.add(box(), beam(new Vector3(hullX, bracketY, g.z + dz), new Vector3(g.x - h, bracketY, g.z + dz), 0.2), { paint: DRESSING_COLORS.timberDark });
  }
  // The umbilical arm toward the rocket's nose, with a strut and a clamp.
  const armA = new Vector3(g.x - h, g.armY, g.z);
  const armB = new Vector3(g.armToX, g.armY, g.z);
  m.add(box(), beam(armA, armB, 0.26, 0.22), { paint: DRESSING_COLORS.timberPale });
  m.add(box(), beam(new Vector3(g.x - h, g.armY - 0.14, g.z), new Vector3(g.armToX + 0.2, g.armY - 0.14, g.z), 0.08, 0.24), { paint: DRESSING_COLORS.timber });
  m.add(box(), beam(new Vector3(g.x - h, g.armY - 1.1, g.z), new Vector3((g.x - h + g.armToX) / 2, g.armY - 0.1, g.z), 0.09), { paint: DRESSING_COLORS.timber });
  m.add(cylinder(10, 1, 1, false), xf(root, { p: [g.armToX, g.armY, g.z], s: [0.2, 0.34, 0.2] }), { paint: DRESSING_COLORS.clamp });
  // Roof pole with the team's pennant.
  m.add(cylinder(8, 1, 1, false), xf(root, { p: [g.x, (g.topY + g.mastTopY) / 2, g.z], s: [0.06, g.mastTopY - g.topY, 0.06] }), { paint: DRESSING_COLORS.timber });
  m.add(sphere(1), xf(root, { p: [g.x, g.mastTopY + 0.08, g.z], s: 0.13 }), { paint: DRESSING_COLORS.finial });
  addPennant(m, { x: g.x, y: g.mastTopY - 0.05, z: g.z }, WIND, 1.25, 0.7, TEAM_CLOTH[g.team], g.team * 2.4);
}

/** Prayer flags: one every `spacing` metres along the string, `width` wide, hanging `height`. */
const PENNANT = { spacing: 0.6, width: 0.42, height: 0.46 } as const;

/** A string of prayer flags (its bulbs go with the lights). */
function addBunting(m: Merger, s: StringSpec, index: number): void {
  if (!s.wireWithLights) addTube(m, stringSamples(s, 0.6).map((q) => q.p), 0.022, DRESSING_COLORS.string);
  if (!s.pennants) return;
  const dir = new Vector3(s.to.x - s.from.x, 0, s.to.z - s.from.z).normalize();
  const normal = new Vector3().crossVectors(dir, UP).normalize();
  const axis: [number, number, number] = [normal.x, normal.y, normal.z];
  const flat = Math.hypot(s.to.x - s.from.x, s.to.z - s.from.z);
  const { spacing, width, height } = PENNANT;
  const count = Math.floor((flat - 0.4) / spacing);
  const start = (flat - count * spacing) / 2;
  const g = clothGrid(width, height, 2, 3);
  for (let k = 0; k < count; k++) {
    const t0 = (start + k * spacing) / flat;
    const t1 = (start + k * spacing + width) / flat;
    const a = v3(stringPoint(s, t0));
    const b = v3(stringPoint(s, t1));
    // Hang it from its two top corners on the string (the top edge follows the sag).
    const x = new Vector3().subVectors(b, a);
    const len = x.length();
    x.normalize();
    const y = new Vector3().crossVectors(normal, x).normalize();
    const frame = new Matrix4().makeBasis(x, y, normal).setPosition(a.x, a.y - 0.02, a.z).multiply(new Matrix4().makeScale(len / width, 1, 1));
    const along0 = t0 * flat + index * 7.3;
    const phase = hash01(index * 97 + k) * 0.8;
    m.add(g, frame, {
      paint: DRESSING_COLORS.flags[k % DRESSING_COLORS.flags.length]!,
      anim: (_w, local) => ({ cloth: MOTION.pennant * Math.min(1, -local.y / height), bob: 0, sway: 0, phase, along: along0 + local.x, axis }),
    });
  }
  g.dispose();
}

/** Snow boxes, poles, gantries, flags and prayer flags: one geometry. */
export function buildTimberGeometry(layout: DressingLayout): BufferGeometry {
  const m = new Merger();
  for (const p of layout.planters) addPlanter(m, p);
  for (const mast of layout.masts) addMast(m, mast);
  for (const g of layout.gantries) addGantry(m, g);
  for (const f of layout.flags) addFlag(m, f);
  layout.strings.forEach((s, i) => addBunting(m, s, i));
  return m.build();
}

/** Pines, bushes and ice crystals: one geometry. */
export function buildFoliageGeometryMerged(layout: DressingLayout): BufferGeometry {
  const m = new Merger();
  const pine = buildFoliageGeometry("pine");
  const bush = buildFoliageGeometry("bush");
  const crystals = (["crystals-a", "crystals-b", "crystals-c"] as const).map((id) => {
    const kit = newKit();
    CAMP[id].build(kit);
    return kit.wet.build();
  });
  const root = new Matrix4();
  for (const p of layout.plants) {
    const g = p.kind === "crystal" ? crystals[p.variant % 3]! : p.kind === "pine" ? pine : bush;
    const sway = g.getAttribute("aSway");
    const phase = hash01(Math.round(p.x * 100) * 31 + Math.round(p.z * 100)) * 6.28;
    // The generators' aSway weight (0 at the root, 1 at a bough's tip) scales the sway.
    m.add(g, xf(root, { p: [p.x, p.y - 0.05, p.z], r: [0, p.yaw, 0], s: p.scale }), {
      ...(p.kind === "crystal" ? {} : { tint: new Color(FOLIAGE_TINTS[p.kind][p.variant % 4]!) }),
      anim: (_world, _local, i) => ({ cloth: 0, bob: 0, sway: MOTION.leaf * (sway ? sway.getX(i) : 0) * Math.min(1, p.scale * 1.4), phase, along: 0, axis: [0, 0, 1] }),
    });
  }
  for (const g of [pine, bush, ...crystals]) g.dispose();
  return m.build();
}

/* ------------------------------------------------------------------ lights */

/** A string-light bulb: where it hangs, its size, colour and twinkle phase. */
export interface BulbSpot {
  x: number;
  y: number;
  z: number;
  radius: number;
  color: string;
  phase: number;
}

/**
 * Every bulb: along the bunting (between pennants) and the under-deck festoon, marquee
 * bulbs on the planters' front lips, a beacon on each gantry mast and bulbs under the arms.
 */
export function bulbSpots(layout: DressingLayout): BulbSpot[] {
  const out: BulbSpot[] = [];
  const bulb = (x: number, y: number, z: number, radius = 0.075, hex?: string): void => {
    const n = out.length;
    out.push({ x, y, z, radius, color: hex ?? DRESSING_COLORS.bulbs[n % DRESSING_COLORS.bulbs.length]!, phase: hash01(n * 13 + 5) * 6.28 });
  };
  for (const s of layout.strings) {
    if (!s.bulbs) continue;
    const flat = Math.hypot(s.to.x - s.from.x, s.to.z - s.from.z);
    const spacing = s.pennants ? PENNANT.spacing : 0.55;
    const count = Math.floor((flat - 0.4) / spacing);
    // On bunting, bulbs sit in the gaps between pennants (one before each, one after the last).
    const gap = PENNANT.width + (PENNANT.spacing - PENNANT.width) / 2 - PENNANT.spacing;
    const start = (flat - count * spacing) / 2 + (s.pennants ? gap : spacing / 2);
    for (let k = 0; k <= count; k++) {
      const t = (start + k * spacing) / flat;
      if (t <= 0.02 || t >= 0.98) continue;
      const p = stringPoint(s, t);
      bulb(p.x, p.y - 0.09, p.z);
    }
  }
  for (const p of layout.planters) {
    if (!p.bulbs) continue;
    const alongX = p.out.x === 0;
    const length = alongX ? p.maxX - p.minX : p.maxZ - p.minZ;
    const front = alongX ? (p.out.z > 0 ? p.maxZ : p.minZ) + p.out.z * 0.05 : (p.out.x > 0 ? p.maxX : p.minX) + p.out.x * 0.05;
    const count = Math.floor(length / 0.42);
    for (let k = 0; k < count; k++) {
      const a = (alongX ? p.minX : p.minZ) + (length * (k + 0.5)) / count;
      if (alongX) bulb(a, p.top - 0.08, front, 0.06);
      else bulb(front, p.top - 0.08, a, 0.06);
    }
  }
  for (const g of layout.gantries) {
    bulb(g.x, g.mastTopY + 0.3, g.z, 0.14, DRESSING_COLORS.beacon);
    for (let k = 0; k < 4; k++) {
      const x = g.x - g.half - 0.2 - ((g.x - g.half - 0.2 - g.armToX) * (k + 0.5)) / 4;
      bulb(x, g.armY - 0.25, g.z, 0.065);
    }
  }
  return out;
}

/** Bulbs (aExtra = twinkle phase) and the festoon wires (aExtra = -1, steady): one unlit geometry. */
export function buildLightsGeometry(layout: DressingLayout): BufferGeometry {
  const m = new Merger();
  const root = new Matrix4();
  for (const s of layout.strings) {
    if (s.bulbs && s.wireWithLights) addTube(m, stringSamples(s, 0.5).map((q) => q.p), 0.02, DRESSING_COLORS.wire, { extra: -1 });
  }
  for (const b of bulbSpots(layout)) {
    // Bulbs are a few pixels across: a 20-triangle icosahedron is plenty.
    m.add(sphere(0), xf(root, { p: [b.x, b.y, b.z], s: [b.radius, b.radius * 1.15, b.radius] }), { paint: b.color, extra: b.phase });
  }
  return m.build(true);
}

/** Halo size relative to its bulb. */
export const HALO_SCALE = 4.2;

/** A soft additive glow quad around every bulb (camera-facing in the shader). */
export function buildHaloGeometry(layout: DressingLayout): BufferGeometry {
  const positions: number[] = [];
  const corner: number[] = [];
  const colors: number[] = [];
  const halo: number[] = [];
  const indices: number[] = [];
  bulbSpots(layout).forEach((b, k) => {
    const c = color(b.color);
    for (const [cx, cy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      positions.push(b.x, b.y, b.z);
      corner.push(cx, cy);
      colors.push(c.r, c.g, c.b);
      halo.push(b.radius * HALO_SCALE, b.phase);
    }
    const i = k * 4;
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("aCorner", new Float32BufferAttribute(corner, 2));
  geometry.setAttribute("aColor", new Float32BufferAttribute(colors, 3));
  geometry.setAttribute("aHalo", new Float32BufferAttribute(halo, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/* ------------------------------------------------------------------- gulls */

/** One seagull in local space: forward +Z, up +Y, wings along X. */
function gullLocal(): BufferGeometry {
  const m = new Merger();
  const root = new Matrix4();
  m.add(sphere(1), xf(root, { p: [0, 0, 0], s: [0.12, 0.1, 0.33] }), { paint: DRESSING_COLORS.gull });
  m.add(sphere(1), xf(root, { p: [0, 0.07, 0.29], s: 0.095 }), { paint: DRESSING_COLORS.gull });
  m.add(cone(6), xf(root, { p: [0, 0.055, 0.42], r: [Math.PI / 2, 0, 0], s: [0.03, 0.11, 0.03] }), { paint: DRESSING_COLORS.gullBeak });
  m.add(box(), xf(root, { p: [0, 0.02, -0.36], s: [0.15, 0.025, 0.16] }), { paint: DRESSING_COLORS.gull });
  // Wings: stations out from the body, swept back toward the tips; tips plum.
  const stations: [number, number, number][] = [
    // [x, leading z, trailing z]
    [0.07, 0.14, -0.13],
    [0.33, 0.12, -0.14],
    [0.54, 0.02, -0.16],
    [GULL.span / 2, -0.06, -0.2],
  ];
  for (const side of [1, -1]) {
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    stations.forEach(([x, lead, trail], i) => {
      positions.push(side * x, 0.03, lead, side * x, 0.03, trail);
      const c = color(i === stations.length - 1 ? DRESSING_COLORS.gullTip : DRESSING_COLORS.gullWing);
      colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
      if (i > 0) {
        // Wound so the top face fronts +Y on both sides (the mirrored side flips the order).
        const a = (i - 1) * 2;
        if (side > 0) indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        else indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    });
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(positions, 3));
    g.setAttribute("normal", new Float32BufferAttribute(positions.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute("color", new Float32BufferAttribute(colors, 3));
    g.setIndex(indices);
    m.add(g, root);
    g.dispose();
  }
  return m.build();
}

/**
 * All gulls merged: each copy carries its orbit in aOrbit (centre x, y, z, radius) and
 * aFly (speed, phase, wing weight, 0). The shader flies them; nothing moves on the CPU.
 */
export function buildGullsGeometry(gulls: readonly GullSpec[]): BufferGeometry {
  const one = gullLocal();
  const count = one.getAttribute("position").count;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const orbit: number[] = [];
  const fly: number[] = [];
  const indices: number[] = [];
  const pos = one.getAttribute("position");
  const nor = one.getAttribute("normal");
  const col = one.getAttribute("color");
  const index = one.getIndex()!;
  gulls.forEach((g, k) => {
    const base = k * count;
    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      positions.push(x, pos.getY(i), pos.getZ(i));
      normals.push(nor.getX(i), nor.getY(i), nor.getZ(i));
      colors.push(col.getX(i), col.getY(i), col.getZ(i));
      orbit.push(g.cx, g.cy, g.cz, g.radius);
      fly.push(g.speed, g.phase, Math.max(0, Math.abs(x) - 0.07), 0);
    }
    for (let i = 0; i < index.count; i++) indices.push(base + index.getX(i));
  });
  one.dispose();
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  geometry.setAttribute("aOrbit", new Float32BufferAttribute(orbit, 4));
  geometry.setAttribute("aFly", new Float32BufferAttribute(fly, 4));
  geometry.setIndex(new Uint32BufferAttribute(indices, 1));
  return geometry;
}

/* ------------------------------------------------------------------- steam */

/** One billboard quad per puff slot; the shader moves, sizes and fades it. */
export function buildSteamGeometry(puffs: readonly PuffSpec[]): BufferGeometry {
  const positions: number[] = [];
  const corner: number[] = [];
  const dir: number[] = [];
  const path: number[] = [];
  const size: number[] = [];
  const indices: number[] = [];
  puffs.forEach((p, k) => {
    for (const [cx, cy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      positions.push(p.origin.x, p.origin.y, p.origin.z);
      corner.push(cx, cy);
      dir.push(p.dir.x, p.dir.z, p.phase);
      path.push(p.out0, p.out1, p.rise, p.drift);
      size.push(p.s0, p.s1, p.rate, 0);
    }
    const b = k * 4;
    indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("aCorner", new Float32BufferAttribute(corner, 2));
  geometry.setAttribute("aDir", new Float32BufferAttribute(dir, 3));
  geometry.setAttribute("aPath", new Float32BufferAttribute(path, 4));
  geometry.setAttribute("aSize", new Float32BufferAttribute(size, 4));
  geometry.setIndex(indices);
  return geometry;
}

/* --------------------------------------------------------------- materials */

export interface DressingUniforms {
  /** Ambient clock: cloth, bobbing, sway and twinkle. Frozen on low and with reduced motion. */
  uTime: IUniform<number>;
  /** Gull clock (slowed with reduced motion) and how much they flap (0 with reduced motion). */
  uGullTime: IUniform<number>;
  uFlap: IUniform<number>;
  /** Steam clock (slowed with reduced motion). */
  uSteamTime: IUniform<number>;
}

export function makeDressingUniforms(): DressingUniforms {
  return { uTime: { value: 0 }, uGullTime: { value: 0 }, uFlap: { value: 1 }, uSteamTime: { value: 0 } };
}

const MOTION_PARS = /* glsl */ `
attribute vec4 aAnim;
attribute float aAlong;
attribute vec3 aAxis;
uniform float uTime;
varying float vCloth;
`;

/** Computes dressOffset and shades the cloth's ripples; runs right after color_vertex. */
const MOTION_VERTEX = /* glsl */ `
  // What waves is cloth: light comes through it (CLOTH, scene/light.ts).
  vCloth = step(0.0001, aAnim.x);
  float clothArg = uTime * 4.2 - aAlong * 2.6 + aAnim.w;
  float clothWave = sin( clothArg ) * 0.75 + sin( clothArg * 1.9 + 1.3 ) * 0.25;
  float clothSlope = cos( clothArg ) * 0.75 + cos( clothArg * 1.9 + 1.3 ) * 0.475;
  vec3 dressOffset = aAxis * clothWave * aAnim.x;
  dressOffset.y += sin( uTime * 1.25 + aAnim.w ) * aAnim.y;
  dressOffset.x += sin( uTime * 1.45 + aAnim.w ) * aAnim.z;
  dressOffset.z += cos( uTime * 1.2 + aAnim.w * 1.3 ) * 0.6 * aAnim.z;
  #ifdef USE_COLOR
    vColor.rgb *= 1.0 + clothSlope * aAnim.x * 1.6;
  #endif
`;

function patchMotion(material: MeshLambertMaterial, uniforms: DressingUniforms, key: string): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${MOTION_PARS}`)
      .replace("#include <color_vertex>", `#include <color_vertex>\n${MOTION_VERTEX}`)
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n  transformed += dressOffset;");
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vCloth;");
  };
  material.defines = { ...material.defines, CLOTH: "vCloth" };
  material.customProgramCacheKey = () => key;
}

/** Timber, snow and cloth (double-sided for the cloth). */
export function makeTimberMaterial(uniforms: DressingUniforms): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ name: "arena-dressing-timber", vertexColors: true, side: DoubleSide });
  patchMotion(material, uniforms, "arena-dressing-timber");
  return material;
}

/** One-sided: the ink round a pine is the same shape inside out. */
export function makeFoliageMaterial(uniforms: DressingUniforms): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ name: "arena-dressing-foliage", vertexColors: true });
  patchMotion(material, uniforms, "arena-dressing-foliage");
  return material;
}

/** Unlit bulbs that twinkle by their phase (aExtra; -1 = the wire, steady). */
export function makeLightsMaterial(uniforms: DressingUniforms): MeshBasicMaterial {
  const material = new MeshBasicMaterial({ name: "arena-dressing-lights", vertexColors: true, toneMapped: false });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aExtra;\nuniform float uTime;")
      .replace(
        "#include <color_vertex>",
        `#include <color_vertex>
  #ifdef USE_COLOR
    if ( aExtra >= 0.0 ) vColor.rgb *= 0.86 + 0.3 * ( 0.5 + 0.5 * sin( uTime * 2.2 + aExtra ) );
  #endif`,
      );
  };
  material.customProgramCacheKey = () => "arena-dressing-lights";
  return lamp(material);
}

const HALO_VERTEX = /* glsl */ `
attribute vec2 aCorner;
attribute vec3 aColor;
attribute vec2 aHalo;
uniform float uTime;
varying vec2 vCorner;
varying vec3 vTint;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  // Toward the camera a little, so the bulb's own lip or wire never cuts the glow.
  mv.xyz += normalize( -mv.xyz ) * aHalo.x * 0.5;
  mv.xy += aCorner * aHalo.x;
  gl_Position = projectionMatrix * mv;
  vCorner = aCorner;
  vTint = aColor * ( 0.86 + 0.3 * ( 0.5 + 0.5 * sin( uTime * 2.2 + aHalo.y ) ) );
}
`;

const HALO_FRAGMENT = /* glsl */ `
uniform float uIntensity;
varying vec2 vCorner;
varying vec3 vTint;
void main() {
  float a = 1.0 - smoothstep( 0.0, 1.0, length( vCorner ) );
  a = a * a * uIntensity;
  if ( a < 0.003 ) discard;
  gl_FragColor = vec4( vTint, a );
  #include <colorspace_fragment>
}
`;

/** Additive glow around the bulbs, twinkling with them. */
export function makeHaloMaterial(uniforms: DressingUniforms): ShaderMaterial {
  return glow(new ShaderMaterial({
    name: "arena-dressing-halos",
    vertexShader: HALO_VERTEX,
    fragmentShader: HALO_FRAGMENT,
    uniforms: { uTime: uniforms.uTime, uIntensity: { value: 0.75 } },
    transparent: true,
    depthWrite: false,
        toneMapped: false,
  }));
}

/** Gulls fly their orbits in the vertex shader (normals turned with them). */
export function makeGullMaterial(uniforms: DressingUniforms): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ name: "arena-dressing-gulls", vertexColors: true, side: DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGullTime = uniforms.uGullTime;
    shader.uniforms.uFlap = uniforms.uFlap;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
attribute vec4 aOrbit;
attribute vec4 aFly;
uniform float uGullTime;
uniform float uFlap;`,
      )
      .replace(
        "#include <beginnormal_vertex>",
        `float gullTh = aFly.y + aFly.x * uGullTime;
  vec3 gullF = normalize( vec3( -sin( gullTh ), 0.0, cos( gullTh ) ) * sign( aFly.x ) );
  vec3 gullC = -vec3( cos( gullTh ), 0.0, sin( gullTh ) );
  vec3 gullUp = normalize( vec3( 0.0, 1.0, 0.0 ) * cos( ${GULL.bank.toFixed(3)} ) + gullC * sin( ${GULL.bank.toFixed(3)} ) );
  vec3 gullR = normalize( cross( gullUp, gullF ) );
  gullUp = cross( gullF, gullR );
  vec3 gullCentre = aOrbit.xyz + vec3( cos( gullTh ) * aOrbit.w, sin( uGullTime * ${GULL.bobRate.toFixed(3)} + aFly.y ) * ${GULL.bob.toFixed(3)}, sin( gullTh ) * aOrbit.w );
  // Glide with a slight dihedral; flap in bursts.
  float gullBurst = smoothstep( 0.1, 0.7, sin( uGullTime * 0.37 + aFly.y * 2.0 ) ) * uFlap;
  float gullAngle = 0.14 + gullBurst * 0.6 * sin( uGullTime * ${GULL.flapRate.toFixed(3)} + aFly.y * 5.0 );
  vec3 gullLocal = position;
  vec3 gullN = normal;
  if ( aFly.z > 0.0 ) {
    float s = sign( position.x );
    gullLocal.x = s * ( 0.07 + aFly.z * cos( gullAngle ) );
    gullLocal.y = position.y + aFly.z * sin( gullAngle );
    gullN = vec3( -s * sin( gullAngle ), cos( gullAngle ), 0.0 );
  }
  vec3 objectNormal = gullR * gullN.x + gullUp * gullN.y + gullF * gullN.z;`,
      )
      .replace("#include <begin_vertex>", "vec3 transformed = gullCentre + gullR * gullLocal.x + gullUp * gullLocal.y + gullF * gullLocal.z;");
  };
  material.customProgramCacheKey = () => "arena-dressing-gulls";
  return material;
}

const STEAM_VERTEX = /* glsl */ `
attribute vec2 aCorner;
attribute vec3 aDir;
attribute vec4 aPath;
attribute vec4 aSize;
uniform float uSteamTime;
uniform vec2 uWind;
varying vec2 vCorner;
varying float vAlpha;
void main() {
  float u = fract( uSteamTime * aSize.z + aDir.z );
  float outward = mix( aPath.x, aPath.y, u );
  vec3 centre = position + vec3( aDir.x * outward, aPath.z * ( 1.0 - ( 1.0 - u ) * ( 1.0 - u ) ), aDir.y * outward );
  centre.xz += uWind * aPath.w * u * u;
  float s = mix( aSize.x, aSize.y, u );
  vec4 mv = modelViewMatrix * vec4( centre, 1.0 );
  mv.xy += aCorner * s;
  gl_Position = projectionMatrix * mv;
  vCorner = aCorner;
  vAlpha = smoothstep( 0.0, ${STEAM_FADE.in.toFixed(3)}, u ) * ( 1.0 - smoothstep( ${STEAM_FADE.outStart.toFixed(3)}, 1.0, u ) );
}
`;

const STEAM_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uShade;
uniform float uOpacity;
varying vec2 vCorner;
varying float vAlpha;
void main() {
  // A soft cartoon puff: three overlapping lobes, lit from above.
  vec2 p = vCorner;
  float d = min( length( p - vec2( 0.0, 0.12 ) ), min( length( p - vec2( -0.34, -0.12 ) ) * 1.15, length( p - vec2( 0.34, -0.14 ) ) * 1.2 ) );
  float a = ( 1.0 - smoothstep( 0.5, 0.9, d ) ) * vAlpha * uOpacity;
  if ( a < 0.004 ) discard;
  float lit = clamp( 0.6 + p.y * 0.5, 0.0, 1.0 );
  // A touch over white so tone mapping still lands on a bright toy cream.
  gl_FragColor = vec4( mix( uShade, uColor, lit ) * 1.12, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function makeSteamMaterial(uniforms: DressingUniforms): ShaderMaterial {
  return new ShaderMaterial({
    name: "arena-dressing-steam",
    vertexShader: STEAM_VERTEX,
    fragmentShader: STEAM_FRAGMENT,
    uniforms: {
      uSteamTime: uniforms.uSteamTime,
      uWind: { value: new Vector2(WIND.x, WIND.z) },
      uColor: { value: new Color(DRESSING_COLORS.steam) },
      uShade: { value: new Color(DRESSING_COLORS.steamShade) },
      uOpacity: { value: 0.96 },
    },
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
  });
}

/* ------------------------------------------------------------ falling snow */

/** The box of air the snow falls through, centred over the arena (m). */
const SNOWFALL = { x: 56, y: 22, z: 66 } as const;

/** `count` flakes at stable places in that box: xyz, and a size-and-phase roll. */
export function buildSnowGeometry(count: number): BufferGeometry {
  const at = new Float32Array(count * 3);
  const roll = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    at[i * 3] = hash01(i * 3 + 1) * SNOWFALL.x;
    at[i * 3 + 1] = hash01(i * 7 + 2) * SNOWFALL.y;
    at[i * 3 + 2] = hash01(i * 11 + 3) * SNOWFALL.z;
    roll[i] = hash01(i * 17 + 4);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(at, 3));
  geometry.setAttribute("aRoll", new Float32BufferAttribute(roll, 1));
  return geometry;
}

/** Soft round flakes that drift down on the breeze and wrap round. They fall on the steam's clock. */
export function makeSnowMaterial(uniforms: DressingUniforms): ShaderMaterial {
  return new ShaderMaterial({
    name: "arena-snowfall",
    uniforms: { uSteamTime: uniforms.uSteamTime },
    vertexShader: /* glsl */ `
attribute float aRoll;
uniform float uSteamTime;
varying float vAlpha;
const vec3 AIR = vec3(${SNOWFALL.x.toFixed(1)}, ${SNOWFALL.y.toFixed(1)}, ${SNOWFALL.z.toFixed(1)});
void main() {
  float t = uSteamTime;
  vec3 p = position + vec3(t * 0.7 + sin(t * 0.8 + aRoll * 40.0) * 0.5, -t * (0.9 + aRoll * 0.8), t * 0.5 + cos(t * 0.6 + aRoll * 31.0) * 0.5);
  p = mod(p, AIR) - AIR * vec3(0.5, 0.14, 0.5);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float far = -mv.z;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp((0.055 + 0.05 * aRoll) * projectionMatrix[1][1] * 520.0 / max(far, 0.1), 1.5, 14.0);
  vAlpha = 0.85 * smoothstep(1.0, 3.0, far) * (1.0 - smoothstep(30.0, 60.0, far));
}
`,
    fragmentShader: /* glsl */ `
varying float vAlpha;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(1.0, 1.0, 1.0, vAlpha * (1.0 - smoothstep(0.55, 1.0, r)));
}
`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
}
