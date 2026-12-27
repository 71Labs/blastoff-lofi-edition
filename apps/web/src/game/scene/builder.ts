/**
 * A small merge-as-you-go geometry builder for the island's toy props and plants: add
 * primitives with a transform and a colour (or a colour function), get back ONE indexed
 * BufferGeometry with position, normal and color attributes (plus an optional per-vertex
 * sway weight for wind). Everything static on the island is built through this so each
 * material is one draw call.
 *
 * Build-time only: it allocates freely and is never called per frame.
 */
import {
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Matrix3,
  Matrix4,
  Quaternion,
  TorusGeometry,
  Uint32BufferAttribute,
  Vector3,
  BoxGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

/** A colour for every vertex, or one computed from its object-space position and normal. */
export type Paint = string | ((position: Vector3, normal: Vector3) => Color);

const colorCache = new Map<string, Color>();

/** A shared linear Color for an sRGB hex (do not mutate). */
export function color(hex: string): Color {
  let c = colorCache.get(hex);
  if (!c) {
    c = new Color(hex);
    colorCache.set(hex, c);
  }
  return c;
}

const scratchColor = new Color();

/** Linear blend of two hex colours (returns a scratch Color: copy it if you keep it). */
export function mixHex(a: string, b: string, t: number): Color {
  return scratchColor.copy(color(a)).lerp(color(b), Math.min(1, Math.max(0, t)));
}

/** Bottom-to-top gradient on object-space y, brightened on faces that look up (baked toy lighting). */
export function gradient(bottom: string, top: string, y0: number, y1: number, topLight = 0.12): Paint {
  return (p, n) => {
    const c = mixHex(bottom, top, (p.y - y0) / Math.max(1e-6, y1 - y0));
    const lift = 1 + topLight * n.y;
    return c.multiplyScalar(lift);
  };
}

export class MeshBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  add(geometry: BufferGeometry, matrix: Matrix4, paint: Paint): this {
    const pos = geometry.getAttribute("position");
    const nor = geometry.getAttribute("normal");
    const normalMatrix = new Matrix3().getNormalMatrix(matrix);
    const base = this.vertexCount;
    const p = new Vector3();
    const n = new Vector3();
    const flat = typeof paint === "string" ? color(paint) : null;
    for (let i = 0; i < pos.count; i += 1) {
      p.fromBufferAttribute(pos, i).applyMatrix4(matrix);
      n.fromBufferAttribute(nor, i).applyMatrix3(normalMatrix).normalize();
      this.positions.push(p.x, p.y, p.z);
      this.normals.push(n.x, n.y, n.z);
      const c = flat ?? (paint as (position: Vector3, normal: Vector3) => Color)(p, n);
      this.colors.push(c.r, c.g, c.b);
    }
    const index = geometry.getIndex();
    // A mirrored transform flips the winding; keep faces pointing out.
    const flip = matrix.determinant() < 0;
    if (index) {
      for (let i = 0; i < index.count; i += 3) {
        const a = index.getX(i);
        const b = index.getX(i + 1);
        const c = index.getX(i + 2);
        if (flip) this.indices.push(base + a, base + c, base + b);
        else this.indices.push(base + a, base + b, base + c);
      }
    } else {
      for (let i = 0; i < pos.count; i += 3) {
        if (flip) this.indices.push(base + i, base + i + 2, base + i + 1);
        else this.indices.push(base + i, base + i + 1, base + i + 2);
      }
    }
    return this;
  }

  /** Appends raw triangles (object space), e.g. a hand-made strip. */
  addRaw(positions: number[], normals: number[], colors: number[], indices: number[]): this {
    const base = this.vertexCount;
    this.positions.push(...positions);
    this.normals.push(...normals);
    this.colors.push(...colors);
    for (const i of indices) this.indices.push(base + i);
    return this;
  }

  /** One geometry; `sway` (object-space position -> 0..1) adds an aSway attribute for wind. */
  build(sway?: (x: number, y: number, z: number) => number): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(this.colors, 3));
    if (sway) {
      const values = new Float32Array(this.vertexCount);
      for (let i = 0; i < values.length; i += 1) values[i] = sway(this.positions[i * 3]!, this.positions[i * 3 + 1]!, this.positions[i * 3 + 2]!);
      geometry.setAttribute("aSway", new Float32BufferAttribute(values, 1));
    }
    geometry.setIndex(new Uint32BufferAttribute(this.indices, 1));
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    return geometry;
  }
}

/* ---------------------------------------------------------------- transforms */

export type Vec3Tuple = [number, number, number];

export interface Xf {
  /** Translation. */
  p?: Vec3Tuple;
  /** Euler rotation (radians, XYZ). */
  r?: Vec3Tuple;
  /** Scale (uniform or per axis). */
  s?: Vec3Tuple | number;
}

const tmpQ = new Quaternion();
const tmpE = new Euler();
const tmpP = new Vector3();
const tmpS = new Vector3();

/** parent * T * R * S. */
export function xf(parent: Matrix4, t: Xf): Matrix4 {
  const local = new Matrix4();
  tmpP.set(...(t.p ?? [0, 0, 0]));
  tmpQ.setFromEuler(tmpE.set(...(t.r ?? [0, 0, 0])));
  if (typeof t.s === "number") tmpS.setScalar(t.s);
  else tmpS.set(...(t.s ?? [1, 1, 1]));
  local.compose(tmpP, tmpQ, tmpS);
  return new Matrix4().multiplyMatrices(parent, local);
}

/** A frame at (x, y, z) turned `yaw` radians about +y. */
export function frameAt(x: number, y: number, z: number, yaw = 0): Matrix4 {
  return xf(new Matrix4(), { p: [x, y, z], r: [0, yaw, 0] });
}

/* ---------------------------------------------------------------- primitives */

const geometryCache = new Map<string, BufferGeometry>();

function cached(key: string, make: () => BufferGeometry): BufferGeometry {
  let g = geometryCache.get(key);
  if (!g) {
    g = make();
    geometryCache.set(key, g);
  }
  return g;
}

/** Unit box (1 x 1 x 1, centred). */
export const box = (): BufferGeometry => cached("box", () => new BoxGeometry(1, 1, 1));

/** Bevels under this radius (m) build square while `leanBevels` runs: a window frame's 4 cm round-over. */
const SMALL_BEVEL = 0.1;
let smallBevels = true;

/** A box of real size with rounded edges (toy bevel). Centred. */
export function roundedBox(w: number, h: number, d: number, radius = 0.12, segments = 1): BufferGeometry {
  if (!smallBevels && radius < SMALL_BEVEL) return cached(`box:${w.toFixed(3)}:${h.toFixed(3)}:${d.toFixed(3)}`, () => new BoxGeometry(w, h, d));
  const r = Math.min(radius, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001);
  const key = `rbox:${w.toFixed(2)}:${h.toFixed(2)}:${d.toFixed(2)}:${r.toFixed(3)}:${segments}`;
  return cached(key, () => new RoundedBoxGeometry(w, h, d, segments, Math.max(0.001, r)));
}

/** Unit-height cylinder (radius 1 at top and bottom unless tapered), base at y = -0.5. */
export function cylinder(segments = 12, top = 1, bottom = 1, openEnded = false): BufferGeometry {
  return cached(`cyl:${segments}:${top}:${bottom}:${openEnded}`, () => new CylinderGeometry(top, bottom, 1, segments, 1, openEnded));
}

/** Unit cone, base radius 1, height 1, centred. */
export function cone(segments = 12): BufferGeometry {
  return cached(`cone:${segments}`, () => new ConeGeometry(1, 1, segments));
}

/** Unit sphere (icosahedron). */
export function sphere(detail = 1): BufferGeometry {
  return cached(`ico:${detail}`, () => new IcosahedronGeometry(1, detail));
}

export function torus(radius: number, tube: number, radial = 6, tubular = 24): BufferGeometry {
  return cached(`torus:${radius}:${tube}:${radial}:${tubular}`, () => new TorusGeometry(radius, tube, radial, tubular));
}
