/**
 * The far bank as ONE merged geometry (one draw call): ice cliffs under snow with icicles along
 * their edges, frozen waterfalls, ice breaking through the lake, pines, and the yetis' camp
 * (scene/camp.ts). Flat faces painted by how they meet the light, an ink shell round the big
 * shapes. `aGlow` marks what shines (fires, lamps); the high tier haloes those spots.
 *
 * Build-time only (allocates freely, never per frame). No React.
 */
import { BufferGeometry, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, PlaneGeometry, Vector3, Float32BufferAttribute } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { MeshBuilder, color, frameAt, mixHex, sphere, xf, type Paint } from "../scene/builder";
import { CAMP, newKit } from "../scene/camp";
import { buildFoliageGeometry } from "../scene/foliage-meshes";
import { CAMP_PIECES, SURROUNDINGS_COLORS, type BankItem, type LakeLayout } from "./surroundings";

const C = SURROUNDINGS_COLORS.bank;

/** A glow spot for the high tier's halos: world position and size (m). */
export interface GlowSpot {
  x: number;
  y: number;
  z: number;
  size: number;
}

/** The same few numbers from the same seed. */
function dice(seed: number): () => number {
  let s = Math.imul(seed + 11, 0x9e3779b1);
  return () => {
    s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x297a2d39;
    return ((s ^ (s >>> 12)) >>> 0) / 4294967296;
  };
}

/** Three flat tones by how a face meets the sun (from the front left, above). */
const tones = (set: readonly string[]): Paint => (_, n) => {
  const lit = -n.x * 0.5 + n.y * 0.55 + n.z * 0.65;
  return color(lit > 0.45 ? set[0]! : lit > -0.05 ? set[1]! : set[2]!);
};

type Ring = Vector3[];

/** Flat-shaded walls between two rings of the same count (`flip` turns them inside out). */
function wall(b: MeshBuilder, low: Ring, high: Ring, paint: Paint, flip = false): void {
  const n = new Vector3();
  const e = new Vector3();
  for (let i = 0; i < low.length; i += 1) {
    const j = (i + 1) % low.length;
    const quad = [low[i]!, high[i]!, high[j]!, low[j]!];
    if (flip) quad.reverse();
    for (const tri of [[0, 1, 2], [0, 2, 3]] as const) face(b, quad[tri[0]]!, quad[tri[1]]!, quad[tri[2]]!, paint, n, e);
  }
}

function face(b: MeshBuilder, p: Vector3, q: Vector3, r: Vector3, paint: Paint, n = new Vector3(), e = new Vector3()): void {
  n.subVectors(q, p).cross(e.subVectors(r, p));
  if (n.lengthSq() < 1e-9) return;
  n.normalize();
  const colors: number[] = [];
  for (const v of [p, q, r]) {
    const c = typeof paint === "string" ? color(paint) : paint(v, n);
    colors.push(c.r, c.g, c.b);
  }
  b.addRaw([p.x, p.y, p.z, q.x, q.y, q.z, r.x, r.y, r.z], [n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z], colors, [0, 1, 2]);
}

/** A lid over a ring: a fan to its middle, raised by `rise`. */
function lid(b: MeshBuilder, ring: Ring, rise: number, paint: Paint, flip = false): void {
  const mid = ring.reduce((s, p) => s.add(p), new Vector3()).divideScalar(ring.length);
  mid.y += rise;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    if (flip) face(b, mid, p, q, paint);
    else face(b, mid, q, p, paint);
  });
}

const grown = (ring: Ring, by: number, lift = 0): Ring => {
  const mid = ring.reduce((s, p) => s.add(p), new Vector3()).divideScalar(ring.length);
  return ring.map((p) => {
    const d = new Vector3(p.x - mid.x, 0, p.z - mid.z);
    const l = d.length() || 1;
    return new Vector3(p.x + (d.x / l) * by, p.y + lift, p.z + (d.z / l) * by);
  });
};

/** One pillar of a cliff at (x, z): faceted, leaning in as it climbs, a snow cap hanging over its edge in icicles. */
function pillar(b: MeshBuilder, x: number, z: number, r: number, h: number, seed: number, set: readonly string[]): void {
  const roll = dice(seed);
  const sides = 6 + (seed % 2);
  const turn = roll() * 6;
  const jag = Array.from({ length: sides }, () => 0.84 + roll() * 0.3);
  const ring = (y: number, k: number): Ring =>
    Array.from({ length: sides }, (_, i) => {
      const q = turn + (i / sides) * Math.PI * 2;
      const rr = r * k * jag[i]! * (0.95 + roll() * 0.1);
      return new Vector3(x + Math.cos(q) * rr, y, z + Math.sin(q) * rr);
    });
  const rings = [ring(-0.6, 1.12), ring(h * (0.3 + roll() * 0.1), 1), ring(h * (0.62 + roll() * 0.1), 0.92), ring(h, 0.84)];
  const paint = tones(set);
  for (let i = 0; i < 3; i += 1) wall(b, rings[i]!, rings[i + 1]!, paint);
  // The ink round it: the same shape a little bigger, inside out.
  const shell = rings.map((q) => grown(q, 0.13));
  for (let i = 0; i < 3; i += 1) wall(b, shell[i]!, shell[i + 1]!, C.ink, true);
  // The cap: twice the corners, every other one hanging down as an icicle.
  const top = rings[3]!;
  const edge: Ring = [];
  const high: Ring = [];
  top.forEach((p, i) => {
    const q = top[(i + 1) % sides]!;
    for (let k = 0; k < 4; k += 1) {
      const m = p.clone().lerp(q, k / 4);
      edge.push(new Vector3(m.x, h - (k % 2 === 0 ? 0.25 : 0.9 + roll() * 1.5), m.z));
      high.push(new Vector3(m.x, h + 0.3, m.z));
    }
  });
  const snow: Paint = (_, n) => mixHex(C.snowShade, C.snow, 0.7 + n.x * -0.4 + n.z * 0.4 + n.y * 0.4);
  const low = grown(edge, 0.22);
  const hi = grown(high, 0.12);
  wall(b, low, hi, snow);
  lid(b, hi, 0.35 + r * 0.08, snow);
  wall(b, grown(edge, 0.36, -0.14), grown(high, 0.26, 0.12), C.ink, true);
  lid(b, grown(high, 0.26, 0.12), 0.5 + r * 0.08, C.ink, true);
}

function cliff(b: MeshBuilder, it: BankItem): void {
  const roll = dice(it.variant * 17 + 3);
  // A tall one at the back, shoulders either side and a step in front.
  const n = 3;
  for (let i = 0; i < n; i += 1) {
    const u = i / (n - 1) - 0.5;
    const mid = 1 - Math.abs(u) * 0.55;
    pillar(b, u * it.w * 0.66, -it.d * 0.14 + roll() * 0.8, it.w * (0.25 + roll() * 0.05), it.h * mid * (0.86 + roll() * 0.16), it.variant * 31 + i, C.rock);
  }
  pillar(b, (roll() - 0.5) * it.w * 0.55, it.d * 0.34, it.w * 0.17, it.h * (0.26 + roll() * 0.16), it.variant * 31 + 7, it.variant % 2 ? C.ice : C.rock);
}

/** A waterfall frozen where it fell: long tapering sheets over a dark cleft, heaped ice at the foot. */
function fall(b: MeshBuilder, it: BankItem): void {
  const roll = dice(it.variant * 13 + 5);
  pillar(b, 0, -it.d * 0.55, it.w * 0.62, it.h, it.variant + 90, C.rock);
  const strips = 9;
  const paint = tones(C.ice);
  for (let i = 0; i < strips; i += 1) {
    const u = (i + 0.5) / strips - 0.5;
    const x = u * it.w * 0.84;
    const r = (it.w / strips) * (0.62 + roll() * 0.2);
    const foot = i % 3 === 1 ? it.h * (0.12 + roll() * 0.2) : 0;
    const z = it.d * (0.06 + 0.12 * Math.cos(u * 3) + roll() * 0.06);
    const make = (y: number, k: number): Ring => Array.from({ length: 5 }, (_, s) => new Vector3(x + Math.cos((s / 5) * Math.PI * 2 + i) * r * k, y, z + Math.sin((s / 5) * Math.PI * 2 + i) * r * k));
    const rings = [make(foot, foot > 0 ? 0.08 : 1.25), make(it.h * 0.45, 0.95), make(it.h * (0.94 - Math.abs(u) * 0.08), 0.8)];
    for (let s = 0; s < 2; s += 1) wall(b, rings[s]!, rings[s + 1]!, paint);
    lid(b, rings[2]!, 0.3, C.snow);
  }
  for (let i = 0; i < 5; i += 1) shard(b, (i / 4 - 0.5) * it.w * 0.95, it.d * (0.34 + roll() * 0.2), 0.6 + roll() * 0.5, 0.7 + roll() * 1.2, it.variant * 5 + i);
}

/** A block of ice, tilted, snow on top. */
function shard(b: MeshBuilder, x: number, z: number, r: number, h: number, seed: number): void {
  const roll = dice(seed * 3 + 1);
  const sides = 5;
  const lean = [(roll() - 0.5) * 0.9 * r, (roll() - 0.5) * 0.9 * r] as const;
  const ring = (y: number, k: number, t: number): Ring =>
    Array.from({ length: sides }, (_, i) => {
      const q = seed + (i / sides) * Math.PI * 2;
      const rr = r * k * (0.85 + ((i * 7 + seed) % 5) * 0.06);
      return new Vector3(x + lean[0] * t + Math.cos(q) * rr, y + (t > 0 ? Math.cos(q + seed) * r * 0.25 : 0), z + lean[1] * t + Math.sin(q) * rr);
    });
  const low = ring(-0.3, 1.1, 0);
  const high = ring(h, 0.72, 1);
  wall(b, low, high, tones(C.ice));
  lid(b, high, 0.1, C.snow);
  wall(b, grown(low, 0.07), grown(high, 0.07, 0.05), C.ink, true);
}

function berg(b: MeshBuilder, it: BankItem): void {
  shard(b, 0, 0, it.w * 0.34, it.h, it.variant);
  shard(b, it.w * 0.34, it.d * 0.12, it.w * 0.22, it.h * 0.55, it.variant + 4);
  shard(b, -it.w * 0.32, it.d * 0.2, it.w * 0.18, it.h * 0.4, it.variant + 9);
}

let pine: BufferGeometry | null = null;
let fir: BufferGeometry | null = null;

/** Pines on a hummock of snow. */
function pines(out: Out, it: BankItem): void {
  out.solid.add(sphere(1), xf(out.f, { p: [0, -0.35, 0], s: [it.w * 0.56, 1.0, it.d * 0.56] }), (_, n) => mixHex(C.snowShade, C.snow, 0.55 + n.y * 0.5));
  pine ??= buildFoliageGeometry("pine");
  fir ??= buildFoliageGeometry("fir");
  const n = 3 + (it.variant % 2);
  for (let i = 0; i < n; i += 1) {
    const q = (i / n) * Math.PI * 2 + it.variant;
    const k = (it.h / 7) * (i === 0 ? 1 : 0.66 + 0.1 * ((i + it.variant) % 3));
    out.parts.push({ geometry: (i + it.variant) % 2 ? fir : pine, matrix: xf(out.f, { p: [Math.cos(q) * it.w * 0.27, 0.25, Math.sin(q) * it.d * 0.27], r: [0, q * 2, 0], s: k }), glow: 0 });
  }
}

interface Out {
  /** Hand-made faces, already in the item's own frame. */
  solid: MeshBuilder;
  parts: { geometry: BufferGeometry; matrix: Matrix4; glow: number }[];
  f: Matrix4;
  spots: GlowSpot[];
}

function piece(out: Out, it: BankItem): void {
  const kind = CAMP_PIECES[it.variant]!;
  const kit = newKit();
  CAMP[kind].build(kit);
  for (const key of ["matte", "metal", "wet", "glow"] as const) {
    if (kit[key].vertexCount > 0) out.parts.push({ geometry: kit[key].build(), matrix: out.f, glow: key === "glow" ? 1 : 0 });
  }
  if (kit.glow.vertexCount === 0) return;
  const p = new Vector3(0, kind === "campfire" ? 0.6 : 2.1, kind === "campfire" ? 0 : 1.2).applyMatrix4(out.f);
  out.spots.push({ x: p.x, y: p.y, z: p.z, size: kind === "campfire" ? 2.6 : 1.8 });
}

/** position, normal, color and aGlow only, moved into place, indexed. */
function placed(geometry: BufferGeometry, matrix: Matrix4, glow: number): BufferGeometry {
  const g = new BufferGeometry();
  for (const name of ["position", "normal", "color"] as const) g.setAttribute(name, geometry.getAttribute(name).clone());
  g.setIndex(geometry.getIndex()!.clone());
  g.applyMatrix4(matrix);
  g.setAttribute("aGlow", new Float32BufferAttribute(new Float32Array(geometry.getAttribute("position").count).fill(glow), 1));
  return g;
}

export interface BankMesh {
  geometry: BufferGeometry;
  spots: GlowSpot[];
}

/** Builds the bank into one geometry. Each piece's front turns toward the arena. */
export function buildBank(items: readonly BankItem[], lake: LakeLayout): BankMesh {
  const parts: BufferGeometry[] = [];
  const spots: GlowSpot[] = [];
  const { cx, cz } = lake.footprint;
  for (const it of items) {
    const f = frameAt(it.x, lake.level, it.z, Math.atan2(cx - it.x, cz - it.z) + it.yaw);
    const own = new MeshBuilder();
    const world = new MeshBuilder();
    const out: Out = { solid: world, parts: [], f, spots };
    if (it.kind === "cliff") cliff(own, it);
    else if (it.kind === "fall") fall(own, it);
    else if (it.kind === "berg") berg(own, it);
    else if (it.kind === "pines") pines(out, it);
    else piece(out, it);
    if (own.vertexCount > 0) parts.push(placed(own.build(), f, 0));
    if (world.vertexCount > 0) parts.push(placed(world.build(), new Matrix4(), 0));
    for (const part of out.parts) parts.push(placed(part.geometry, part.matrix, part.glow));
  }
  const geometry = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!geometry) throw new Error("the arena's bank did not merge");
  geometry.computeBoundingSphere();
  return { geometry, spots };
}

/** Instanced camera-facing quads, one per glow spot (aGlowSpot = x, y, z, size). */
export function buildGlowGeometry(spots: readonly GlowSpot[]): InstancedBufferGeometry {
  const quad = new PlaneGeometry(1, 1);
  const geometry = new InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute("position", quad.getAttribute("position"));
  geometry.setAttribute("uv", quad.getAttribute("uv"));
  const data = new Float32Array(spots.length * 4);
  spots.forEach((s, i) => data.set([s.x, s.y, s.z, s.size], i * 4));
  geometry.setAttribute("aGlowSpot", new InstancedBufferAttribute(data, 4));
  geometry.instanceCount = spots.length;
  return geometry;
}
