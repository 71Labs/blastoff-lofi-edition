/**
 * The geometry and materials of chapter 1's late objects, for open-objects.ts (built once each):
 *
 *   tin        Momo's golden tin: the caches' tin in gold, a dark paw stencil, its lid apart.
 *   hatches    the chamber's: a steel hatch set in the rock (a collar into the wall), its lid hinged
 *              at the top so it swings up and out, a dark hole behind; the Rocket Dock ramp's: a
 *              floor hatch flush in the ramp, its lid bolted down (bolt heads round it, two hasps).
 *   crew flag  a steel pole on a concrete foot with the outpost's supply tin by it, the halyard,
 *              the flag furled at its foot; the flag itself (FlagCloth): your crew's flag
 *              (a pale bolt on ice blue), every one in one instanced draw, climbing the pole
 *              and unfurling as it's raised, fluttering in the vertex shader once it's up.
 *   cracks     hairline cracks for a crack hint (glowing lines, a main crack and its branches).
 *   lamps      a cave lamp: a bracket and a cage (its bulb is the glow batch's lamp).
 *   chunks     rock chunks for a cracked wall coming down, and the rubble left after.
 *   fence      the old airstrip fence's chain-link: see-through quads (alpha-tested) over the
 *              runs between the posts, the open gate leaf and the fallen panel (outpost-art.ts).
 */
import {
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  PlaneGeometry,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3,
  BufferGeometry,
} from "three";
import { MeshBuilder, box, cylinder, sphere, torus, xf } from "@/game/scene/builder";
import { PAINT_2D, paintedTexture } from "@/game/canvas-2d";
import { PAINT, boxIn, columnIn } from "./greybox";
import { gapFrame, panelFrame, type FenceLayout } from "./outpost-art";
import { hash2 } from "./terrain-surface";
import { rockGeometry, rockPaint } from "./undercroft-art";

const IDENTITY = new Matrix4();

/* ------------------------------------------------------------------ the golden tin */

export const TIN = { w: 0.72, h: 0.42, d: 0.5, lid: 0.08 };
const GOLD = "#ffc508";
const GOLD_DARK = "#965b32";
const STENCIL = "#4d2e19";

/** A paw on a face (a pad and four toes, flat discs) facing +z in the frame. */
function pawStencil(b: MeshBuilder, frame: Matrix4, s: number, paint: string): void {
  const disc = (x: number, y: number, r: number, sy = 1) => b.add(cylinder(12), xf(frame, { p: [x * s, y * s, 0], r: [Math.PI / 2, 0, 0], s: [r * s, 0.012, r * s * sy] }), paint);
  disc(0, -0.05, 0.09, 0.85);
  disc(-0.105, 0.065, 0.04);
  disc(-0.04, 0.115, 0.042);
  disc(0.04, 0.115, 0.042);
  disc(0.105, 0.065, 0.04);
}

export function tinBodyGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, TIN.h / 2, 0, TIN.w, TIN.h, TIN.d, GOLD);
  boxIn(b, IDENTITY, 0, 0.03, 0, TIN.w + 0.03, 0.06, TIN.d + 0.03, GOLD_DARK);
  boxIn(b, IDENTITY, 0, TIN.h - 0.03, 0, TIN.w + 0.02, 0.04, TIN.d + 0.02, GOLD_DARK);
  for (const side of [-1, 1]) boxIn(b, IDENTITY, side * (TIN.w / 2 + 0.03), TIN.h * 0.6, 0, 0.05, 0.05, 0.22, GOLD_DARK);
  pawStencil(b, xf(IDENTITY, { p: [0, TIN.h * 0.5, TIN.d / 2 + 0.007] }), 0.9, STENCIL);
  return b.build();
}

/** The lid, its hinge at the origin along x, the lid out along +z. */
export function tinLidGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, TIN.lid / 2, TIN.d / 2, TIN.w + 0.04, TIN.lid, TIN.d + 0.04, GOLD_DARK);
  boxIn(b, IDENTITY, 0, TIN.lid + 0.004, TIN.d / 2, TIN.w - 0.06, 0.008, TIN.d - 0.06, GOLD);
  pawStencil(b, xf(IDENTITY, { p: [0, TIN.lid + 0.01, TIN.d / 2], r: [-Math.PI / 2, 0, 0] }), 1.2, STENCIL);
  return b.build();
}

/* ------------------------------------------------------------------ hatches */

export const WALL_HATCH = { w: 1.1, h: 1.3, sill: 0.25, collar: 0.9 };

/** A hatch set in a wall: its collar (a steel frame running back into the rock), facing +z, its sill `sill` over the floor. */
export function wallHatchFrameGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  const { w, h, sill, collar } = WALL_HATCH;
  const t = 0.14;
  const z = -collar / 2;
  boxIn(b, IDENTITY, -w / 2 - t / 2, sill + h / 2, z, t, h + 2 * t, collar, PAINT.steelDark);
  boxIn(b, IDENTITY, w / 2 + t / 2, sill + h / 2, z, t, h + 2 * t, collar, PAINT.steelDark);
  boxIn(b, IDENTITY, 0, sill + h + t / 2, z, w + 2 * t, t, collar, PAINT.steelDark);
  boxIn(b, IDENTITY, 0, sill - t / 2, z, w + 2 * t, t, collar, PAINT.steelDark);
  // Hazard paint round its mouth, and the hinge's knuckles along the top.
  boxIn(b, IDENTITY, 0, sill + h + t + 0.04, 0.01, w + 2 * t, 0.08, 0.04, PAINT.yellow);
  for (const x of [-w * 0.32, w * 0.32]) b.add(cylinder(8), xf(IDENTITY, { p: [x, sill + h, 0.04], r: [0, 0, Math.PI / 2], s: [0.05, 0.22, 0.05] }), PAINT.steel);
  return b.build();
}

/** The dark way through behind a wall hatch (glow batch: drawn black). */
export function hatchHoleGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, WALL_HATCH.sill + WALL_HATCH.h / 2, -0.12, WALL_HATCH.w, WALL_HATCH.h, 0.04, "#fafcff");
  return b.build();
}

/** A wall hatch's lid, its hinge at the origin along x, hanging down (-y) in front of the hole; a wheel on its face. */
export function wallHatchLidGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  const { w, h } = WALL_HATCH;
  boxIn(b, IDENTITY, 0, -h / 2, 0.04, w + 0.06, h + 0.06, 0.08, PAINT.steel);
  boxIn(b, IDENTITY, 0, -h / 2, 0.085, w - 0.16, h - 0.16, 0.02, PAINT.steelDark);
  b.add(torus(0.17, 0.025, 6, 16), xf(IDENTITY, { p: [0, -h / 2, 0.13] }), PAINT.yellow);
  for (let k = 0; k < 2; k += 1) boxIn(b, IDENTITY, 0, -h / 2, 0.13, 0.34, 0.03, 0.03, PAINT.yellow, [0, 0, (k * Math.PI) / 2]);
  return b.build();
}

/** A floor hatch flush in the ground, bolted shut from below: its rim, the lid, bolt heads round it, two hasps and a dull red tag. */
export function boltedHatchGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  const s = 1.1;
  boxIn(b, IDENTITY, 0, 0.03, 0, s + 0.3, 0.06, s + 0.3, PAINT.concreteDark);
  boxIn(b, IDENTITY, 0, 0.07, 0, s, 0.04, s, PAINT.steel);
  for (let k = 0; k < 4; k += 1) boxIn(b, IDENTITY, 0, 0.095, 0, s - 0.1, 0.012, 0.06, PAINT.steelDark, [0, (k * Math.PI) / 4, 0]);
  const n = 5;
  for (let i = 0; i < n; i += 1) {
    const t = -s / 2 + 0.08 + ((s - 0.16) * i) / (n - 1);
    for (const [x, z] of [
      [t, -s / 2 + 0.06],
      [t, s / 2 - 0.06],
      [-s / 2 + 0.06, t],
      [s / 2 - 0.06, t],
    ] as const) {
      b.add(cylinder(6), xf(IDENTITY, { p: [x, 0.1, z], s: [0.03, 0.03, 0.03] }), PAINT.steelDark);
    }
  }
  for (const x of [-0.28, 0.28]) {
    boxIn(b, IDENTITY, x, 0.11, s / 2 + 0.02, 0.1, 0.03, 0.34, PAINT.steelDark);
    b.add(torus(0.05, 0.015, 4, 10), xf(IDENTITY, { p: [x, 0.13, s / 2 + 0.12] }), PAINT.steel);
  }
  boxIn(b, IDENTITY, 0.28, 0.1, s / 2 + 0.2, 0.08, 0.012, 0.11, PAINT.red);
  return b.build();
}

/* ------------------------------------------------------------------ the crew flag */

export const FLAG_POLE = { h: 5.2, foot: 1.0, cloth: { w: 1.7, h: 1.05 } };

/** The pole on its concrete foot, a cleat and the halyard up it, and the outpost's supply tin by it (origin at its foot). */
export function flagPoleGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  const { h } = FLAG_POLE;
  boxIn(b, IDENTITY, 0, 0.12, 0, 0.7, 0.24, 0.7, PAINT.concrete);
  columnIn(b, IDENTITY, 0, 0, 0.2, h, 0.055, 0.04, 10, "#c8d0e5");
  b.add(sphere(1), xf(IDENTITY, { p: [0, h + 0.05, 0], s: 0.085 }), PAINT.yellow);
  boxIn(b, IDENTITY, 0, h - 0.06, 0.07, 0.04, 0.06, 0.06, PAINT.steelDark);
  // The halyard: a thin line up the pole's side, a cleat at hand height.
  boxIn(b, IDENTITY, 0.075, (0.9 + h) / 2, 0, 0.012, h - 0.9, 0.012, "#d5dcec");
  boxIn(b, IDENTITY, 0.07, 0.95, 0, 0.04, 0.16, 0.05, PAINT.steelDark);
  // The supply tin at its foot (a little crate of the crew's, banded ice blue).
  boxIn(b, IDENTITY, 0.75, 0.22, 0.35, 0.55, 0.44, 0.4, PAINT.steel);
  boxIn(b, IDENTITY, 0.75, 0.3, 0.35, 0.57, 0.08, 0.42, PAINT.ice);
  boxIn(b, IDENTITY, 0.75, 0.46, 0.35, 0.58, 0.04, 0.43, PAINT.steelDark);
  return b.build();
}

/** The flag furled: an ice-blue roll lashed to the pole's foot (origin at its middle, along y). */
export function furledFlagGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  columnIn(b, IDENTITY, 0, 0, -0.5, 0.5, 0.075, 0.06, 10, PAINT.ice);
  for (const y of [-0.3, 0.05, 0.38]) columnIn(b, IDENTITY, 0, 0, y - 0.02, y + 0.02, 0.085, 0.085, 10, "#d5dcec");
  return b.build();
}

const BOLT: readonly (readonly [number, number])[] = [
  [0.1, 0.66],
  [-0.3, 0.02],
  [-0.04, 0.02],
  [-0.16, -0.66],
  [0.3, 0.06],
  [0.04, 0.06],
  [0.22, 0.66],
];

/** Your crew's flag: a band at the hoist and a bolt. */
function crewFlagTexture(): DataTexture {
  const w = 256;
  const h = 160;
  const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
  if (!canvas) return blankTexture();
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d", PAINT_2D)!;
  g.fillStyle = PAINT.ice;
  g.fillRect(0, 0, w, h);
  g.fillStyle = PAINT.iceDeep;
  g.fillRect(0, 0, w * 0.12, h);
  g.fillStyle = "#ecf0f8";
  g.beginPath();
  const cx = w * 0.5;
  const cy = h * 0.5;
  const s = h * 0.62;
  BOLT.forEach(([x, y], i) => {
    const px = cx + x * s;
    const py = cy - y * s;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  });
  g.closePath();
  g.fill();
  // Kept as pixels in memory (canvas-2d.ts): a GPU reset would blank a canvas-backed texture.
  const texture = paintedTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** One transparent texel: what a texture is without a document (server render, tests). */
function blankTexture(): DataTexture {
  const texture = new DataTexture(new Uint8Array(4), 1, 1);
  texture.needsUpdate = true;
  return texture;
}

const FLUTTER_VERTEX_HEAD = /* glsl */ `
attribute vec2 aFlag;
uniform float uTime;
`;

/**
 * The crew flags: one instanced draw. Each instance's matrix puts the cloth's hoist (its local x
 * 0, its top y 0) on the pole; aFlag (x: how hard it flutters, 0..1; y: its phase) moves it.
 */
export class FlagCloth {
  readonly mesh: InstancedMesh;
  private readonly geometry: PlaneGeometry;
  private readonly material: MeshStandardMaterial;
  private readonly texture: DataTexture;
  private readonly flag: InstancedBufferAttribute;
  private readonly time = { value: 0 };

  constructor(readonly capacity: number, envIntensity: number) {
    const { w, h } = FLAG_POLE.cloth;
    this.geometry = new PlaneGeometry(w, h, 16, 6);
    this.geometry.translate(w / 2, -h / 2, 0);
    this.flag = new InstancedBufferAttribute(new Float32Array(Math.max(1, capacity) * 2), 2).setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("aFlag", this.flag);
    this.texture = crewFlagTexture();
    this.material = new MeshStandardMaterial({ name: "open-crew-flag", map: this.texture, side: DoubleSide, roughness: 0.78, metalness: 0, envMapIntensity: envIntensity });
    const time = this.time;
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = time;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\n${FLUTTER_VERTEX_HEAD}`)
        .replace(
          "#include <beginnormal_vertex>",
          /* glsl */ `
float flagK = clamp(position.x / ${w.toFixed(3)}, 0.0, 1.0);
float flagA = uTime * 7.0 - position.x * 4.2 + aFlag.y;
float flagWave = sin(flagA);
float flagDz = (cos(flagA) * -4.2 * flagK + flagWave / ${w.toFixed(3)}) * 0.16 * aFlag.x;
vec3 objectNormal = normalize(vec3(-flagDz, 0.0, 1.0));
#ifdef USE_TANGENT
  vec3 objectTangent = vec3(tangent.xyz);
#endif`,
        )
        .replace(
          "#include <begin_vertex>",
          /* glsl */ `
vec3 transformed = vec3(position);
transformed.z += flagWave * 0.16 * flagK * aFlag.x;
transformed.y += sin(uTime * 5.1 - position.x * 3.0 + aFlag.y) * 0.035 * flagK * aFlag.x;
transformed.x -= (1.0 - cos(flagWave * 0.16 * aFlag.x)) * flagK * 0.5;`,
        );
    };
    this.material.customProgramCacheKey = () => "open-crew-flag-flutter-v1";
    this.mesh = new InstancedMesh(this.geometry, this.material, Math.max(1, capacity));
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.name = "open-crew-flags";
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
  }

  /** The clock the flutter runs on (s). */
  set clock(t: number) {
    this.time.value = t;
  }

  /** Sets instance `i` (its matrix, how hard it flutters, its phase). */
  set(i: number, matrix: Matrix4, flutter: number, phase: number): void {
    this.mesh.setMatrixAt(i, matrix);
    const a = this.flag.array as Float32Array;
    a[i * 2] = flutter;
    a[i * 2 + 1] = phase;
  }

  /** `n` instances drawn this frame. */
  end(n: number): void {
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    if (n === 0) return;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.flag.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}

/* ------------------------------------------------------------------ hairline cracks */

/**
 * Hairline cracks over a w x h face (in the xy plane facing +z, round the origin): a main crack
 * wandering from near the top down to the foot, and a few branches off it. Thin lines a hair
 * proud of the face, for the glow batch.
 */
export function crackGeometry(w: number, h: number, seed: number): BufferGeometry {
  const b = new MeshBuilder();
  let k = 0;
  const r = () => hash2(k++, seed, 97);
  const line = (x0: number, y0: number, angle: number, pieces: number, width: number, depth: number): void => {
    let x = x0;
    let y = y0;
    let a = angle;
    for (let i = 0; i < pieces; i += 1) {
      a += (r() - 0.5) * 0.9;
      const len = 0.18 + 0.3 * r();
      const dx = Math.cos(a) * len;
      const dy = Math.sin(a) * len;
      if (Math.abs(x + dx) > w / 2 || Math.abs(y + dy) > h / 2) break;
      b.add(box(), xf(IDENTITY, { p: [x + dx / 2, y + dy / 2, 0], r: [0, 0, a], s: [len + width, width, 0.02] }), "#fafcff");
      x += dx;
      y += dy;
      // A branch now and then, thinner, off to one side.
      if (depth > 0 && r() < 0.18) line(x, y, a + (r() < 0.5 ? -1 : 1) * (0.6 + 0.5 * r()), 3 + Math.floor(r() * 5), width * 0.7, depth - 1);
    }
  };
  line((r() - 0.5) * w * 0.3, h / 2 - 0.15, -Math.PI / 2 + (r() - 0.5) * 0.4, 18, 0.04, 2);
  line(-w * 0.3, h * (r() - 0.3) * 0.6, -0.4 + (r() - 0.5) * 0.4, 8, 0.03, 1);
  line(w * 0.32, -h * 0.1, Math.PI + 0.3, 7, 0.03, 1);
  return b.build();
}

/* ------------------------------------------------------------------ cave lamps */

/** A cave lamp on a wall facing +z: a bracket out of the rock and a cage round the bulb (the bulb, at (0, 0, LAMP_OUT), is the glow batch's). */
export const LAMP_OUT = 0.32;
export function caveLampGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, 0, 0.04, 0.16, 0.22, 0.08, PAINT.steelDark);
  boxIn(b, IDENTITY, 0, 0.1, LAMP_OUT / 2, 0.04, 0.04, LAMP_OUT, PAINT.steelDark);
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * Math.PI * 2;
    boxIn(b, IDENTITY, Math.cos(a) * 0.1, 0, LAMP_OUT + Math.sin(a) * 0.1, 0.015, 0.24, 0.015, PAINT.steelDark);
  }
  b.add(torus(0.1, 0.012, 4, 12), xf(IDENTITY, { p: [0, 0.11, LAMP_OUT], r: [Math.PI / 2, 0, 0] }), PAINT.steelDark);
  b.add(cylinder(8, 0.4, 1), xf(IDENTITY, { p: [0, 0.14, LAMP_OUT], s: [0.12, 0.06, 0.12] }), PAINT.steelDark);
  return b.build();
}

/* ------------------------------------------------------------------ rock chunks */

/** A rock chunk about `size` across (low poly, flat shaded, rock-coloured). */
export function rockChunkGeometry(size: number, seed: number): BufferGeometry {
  const g = new IcosahedronGeometry(size / 2, 0);
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i += 1) {
    const v = new Vector3().fromBufferAttribute(pos, i);
    const j = 0.7 + 0.5 * hash2(Math.round(v.x * 100), Math.round(v.y * 100) + Math.round(v.z * 37), seed);
    pos.setXYZ(i, v.x * j, v.y * j * 0.8, v.z * j);
  }
  g.computeVertexNormals();
  const b = new MeshBuilder();
  b.add(g, IDENTITY, rockPaint(-size, size * 1.2));
  g.dispose();
  return b.build();
}

/** What's left where a cracked wall came down: a low heap of rock across its foot (w wide), in its frame. */
export function rubbleGeometry(w: number, seed: number): BufferGeometry {
  const b = new MeshBuilder();
  const n = Math.max(5, Math.round(w * 2.2));
  for (let i = 0; i < n; i += 1) {
    const r = (j: number) => hash2(i, j, seed);
    const size = 0.35 + 0.5 * r(1);
    const g = rockChunkGeometry(size, seed + i);
    b.add(g, xf(IDENTITY, { p: [(r(2) - 0.5) * w, size * 0.25, (r(3) - 0.5) * 1.6], r: [r(4) * 3, r(5) * 6, r(6) * 3] }), rockPaint(-1, 1.5));
    g.dispose();
  }
  return b.build();
}

/** A cracked wall standing (w across, h tall, d thick; its foot's middle at the origin, w along x): the cliff's rock, its faces nearly flat (the cracks lie on them). */
export function crackedRockGeometry(w: number, h: number, d: number, seed: number): BufferGeometry {
  const g = rockGeometry(w, h, d, seed, 0.12);
  const b = new MeshBuilder();
  b.add(g, IDENTITY, rockPaint(-1.5, h));
  g.dispose();
  return b.build();
}

/* ------------------------------------------------------------------ the fence's chain-link */

/** A diamond chain-link tile (transparent between the wires). */
export function chainLinkTexture(): DataTexture {
  const n = 64;
  const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
  if (!canvas) return blankTexture();
  {
    canvas.width = n;
    canvas.height = n;
    const g = canvas.getContext("2d", PAINT_2D)!;
    g.clearRect(0, 0, n, n);
    g.strokeStyle = "#b0bcd9";
    g.lineWidth = 5;
    g.lineCap = "round";
    for (const [x0, y0, x1, y1] of [
      [0, 0, n, n],
      [n, 0, 0, n],
      [-n / 2, n / 2, n / 2, n * 1.5],
      [n / 2, -n / 2, n * 1.5, n / 2],
      [n / 2, -n / 2, -n / 2, n / 2],
      [n * 1.5, n / 2, n / 2, n * 1.5],
    ] as const) {
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
    }
  }
  const texture = paintedTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** The chain-link's metres per tile. */
const LINK = 0.32;

/** The fence's see-through quads (metre UVs over LINK): each bay between two posts (its corners on their own ground), the gate leaf and the fallen panel. */
export function chainLinkGeometry(layout: FenceLayout): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const corner = new Vector3();
  const normal = new Vector3();
  /** A quad from its four corners (world), its u along it from `u0` (m) and v up it (m). */
  const quad = (c: Vector3[], u0: number, u1: number, v0: number, v1: number) => {
    const base = positions.length / 3;
    normal.subVectors(c[1]!, c[0]!).cross(corner.subVectors(c[3]!, c[0]!)).normalize();
    const uv: [number, number][] = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
    c.forEach((p, k) => {
      positions.push(p.x, p.y, p.z);
      normals.push(normal.x, normal.y, normal.z);
      uvs.push(uv[k]![0] / LINK, uv[k]![1] / LINK);
    });
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (const r of layout.runs) {
    let along = 0;
    for (let k = 0; k + 1 < r.posts.length; k += 1) {
      const p = r.posts[k]!;
      const q = r.posts[k + 1]!;
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      quad([new Vector3(p.x, p.y + 0.12, p.z), new Vector3(q.x, q.y + 0.12, q.z), new Vector3(q.x, q.y + r.h - 0.06, q.z), new Vector3(p.x, p.y + r.h - 0.06, p.z)], along, along + len, 0.12, r.h - 0.06);
      along += len;
    }
  }
  const m = new Matrix4();
  for (const g of layout.gaps) {
    const len = Math.hypot(g.bx - g.ax, g.bz - g.az) * (g.kind === "gate" ? 0.96 : 0.9);
    gapFrame(g, m);
    const at = (x: number, y: number) => new Vector3(x, y, 0).applyMatrix4(m);
    quad([at(0, 0.1), at(len, 0.1), at(len, g.h - 0.12), at(0, g.h - 0.12)], 0, len, 0.1, g.h - 0.12);
  }
  const g = new BufferGeometry();
  g.setIndex(indices);
  g.setAttribute("position", new Float32BufferAttribute(positions, 3));
  g.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  g.computeBoundingSphere();
  return g;
}

/** The gate leaf's and the fallen panel's frames (tubes), in world space, for the solid batch. */
export function gapFramesGeometry(layout: FenceLayout): BufferGeometry | null {
  if (layout.gaps.length === 0) return null;
  const b = new MeshBuilder();
  const m = new Matrix4();
  for (const g of layout.gaps) panelFrame(b, gapFrame(g, m), Math.hypot(g.bx - g.ax, g.bz - g.az) * (g.kind === "gate" ? 0.96 : 0.9), g.h - 0.1);
  return b.build();
}
