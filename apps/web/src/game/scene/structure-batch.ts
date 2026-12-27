/**
 * The pieces that let every building and prop model draw in one call (StructureModels):
 *
 *   packTiles     lays the models' textures out in one atlas (power-of-two tiles on a grid of
 *                 the biggest tile's size, so mip levels never mix two models)
 *   atlasUvs      moves a model's UVs into its tile
 *   withSurface   gives a model's vertices its roughness and metalness (aSurface)
 *   patchSurface  makes a material read them per vertex instead of its two uniforms
 *   StructureLods picks each instance's level every frame: the full model near the camera, the
 *                 far copy further out, nothing past the draw distance (the batched mesh culls
 *                 what's out of view itself, for the camera and the sun's shadow alike)
 *
 * No React and no DOM.
 */
import { paintMap } from "./painted";
import { addSnow } from "./snow-cover";
import { Float32BufferAttribute, type BatchedMesh, type BufferGeometry, type MeshStandardMaterial } from "three";
import type { CullRange, CullSet, CullView } from "./culled-instances";

export interface TileRect {
  x: number;
  y: number;
  size: number;
}

/**
 * Square power-of-two tiles (px) packed into slots of the biggest size, `columns` slots wide:
 * each smaller tile goes into a quarter of a free slot (split as needed). Returns the atlas size
 * and each tile's rectangle, in the order given.
 */
export function packTiles(sizes: readonly number[], columns = 4): { width: number; height: number; rects: TileRect[] } {
  if (sizes.length === 0) return { width: 0, height: 0, rects: [] };
  for (const size of sizes) if (!Number.isInteger(Math.log2(size))) throw new Error(`atlas tiles must be powers of two (got ${size})`);
  const slot = Math.max(...sizes);
  const order = sizes.map((size, i) => ({ size, i })).sort((a, b) => b.size - a.size || a.i - b.i);
  const free: TileRect[] = [];
  const rects: TileRect[] = new Array(sizes.length);
  let slots = 0;
  for (const { size, i } of order) {
    // The smallest free rectangle that fits, else a new slot.
    let best = -1;
    for (let k = 0; k < free.length; k += 1) if (free[k]!.size >= size && (best < 0 || free[k]!.size < free[best]!.size)) best = k;
    let rect: TileRect;
    if (best >= 0) rect = free.splice(best, 1)[0]!;
    else {
      rect = { x: (slots % columns) * slot, y: Math.floor(slots / columns) * slot, size: slot };
      slots += 1;
    }
    while (rect.size > size) {
      const half = rect.size / 2;
      free.push({ x: rect.x + half, y: rect.y, size: half }, { x: rect.x, y: rect.y + half, size: half }, { x: rect.x + half, y: rect.y + half, size: half });
      rect = { x: rect.x, y: rect.y, size: half };
    }
    rects[i] = rect;
  }
  return { width: Math.min(slots, columns) * slot, height: Math.ceil(slots / columns) * slot, rects };
}

/** A model's UVs (0..1 over its own texture) moved into its tile of a width x height atlas. */
export function atlasUvs(geometry: BufferGeometry, rect: TileRect, width: number, height: number): void {
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, (rect.x + uv.getX(i) * rect.size) / width, (rect.y + uv.getY(i) * rect.size) / height);
  uv.needsUpdate = true;
}

/** Every vertex's roughness and metalness, for patchSurface. */
export function withSurface(geometry: BufferGeometry, roughness: number, metalness: number): BufferGeometry {
  const count = geometry.getAttribute("position").count;
  const values = new Float32Array(count * 2);
  for (let i = 0; i < count; i += 1) {
    values[i * 2] = roughness;
    values[i * 2 + 1] = metalness;
  }
  geometry.setAttribute("aSurface", new Float32BufferAttribute(values, 2));
  return geometry;
}

/** The material takes its roughness and metalness from each vertex's aSurface (one material for every model). */
export function patchSurface(material: MeshStandardMaterial): MeshStandardMaterial {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec2 aSurface;\nvarying vec2 vSurface;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSurface = aSurface;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vSurface;")
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = vSurface.x;")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = vSurface.y;");
    paintMap(shader);
    addSnow(shader);
  };
  material.customProgramCacheKey = () => "structure-surface-snow-v2";
  return material;
}

/** One placed model: its batch instance, its two geometries, the centre of its bounds (m) and its range. */
export interface LodInstance {
  instance: number;
  near: number;
  far: number;
  x: number;
  y: number;
  z: number;
  range: CullRange;
}

const HIDDEN = -1;
/** Moving less than this (m) changes no level. */
const STILL = 0.5;

/** Each frame, each instance's level from its distance to the camera (only changes touch the batch). */
export class StructureLods implements CullSet {
  private readonly shown: Int32Array;
  /** Where the levels were last picked from: they hold until the camera has moved a little. */
  private x = Number.POSITIVE_INFINITY;
  private y = 0;
  private z = 0;

  constructor(
    private readonly mesh: BatchedMesh,
    private readonly instances: readonly LodInstance[],
  ) {
    this.shown = new Int32Array(instances.length).fill(-2);
  }

  update(view: CullView): void {
    const { eye } = view;
    if (Math.abs(eye.x - this.x) < STILL && Math.abs(eye.y - this.y) < STILL && Math.abs(eye.z - this.z) < STILL) return;
    this.x = eye.x;
    this.y = eye.y;
    this.z = eye.z;
    for (let i = 0; i < this.instances.length; i += 1) {
      const item = this.instances[i]!;
      const dx = item.x - eye.x;
      const dy = item.y - eye.y;
      const dz = item.z - eye.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      const { lodDistance, drawDistance } = item.range;
      const level = d2 > drawDistance * drawDistance ? HIDDEN : d2 < lodDistance * lodDistance ? item.near : item.far;
      if (level === this.shown[i]) continue;
      if (level === HIDDEN) this.mesh.setVisibleAt(item.instance, false);
      else {
        if (this.shown[i] === HIDDEN || this.shown[i] === -2) this.mesh.setVisibleAt(item.instance, true);
        this.mesh.setGeometryIdAt(item.instance, level);
      }
      this.shown[i] = level;
    }
  }
}
