/**
 * Instanced scenery picked on the CPU each frame: every plant (or rock) keeps its matrix, an
 * optional tint and a bounding sphere; `update` keeps the ones inside the view frustum and the
 * tier's draw distance, and hands each to its level of detail (the full mesh near the camera,
 * a simplified copy further out). One InstancedMesh per part and level, so a kind costs the
 * same few draw calls wherever you look, and plants off-screen or far away cost nothing.
 *
 * Nothing allocates per frame. An instance buffer uploads only when its set changes, and then
 * only the used range.
 */
import { DynamicDrawUsage, Frustum, InstancedBufferAttribute, InstancedMesh, Matrix4, Vector3, type BufferGeometry, type Camera, type Material } from "three";

/** The camera's view for this frame: compute once, share with every set. */
export class CullView {
  readonly frustum = new Frustum();
  readonly eye = new Vector3();
  private readonly projScreen = new Matrix4();

  update(camera: Camera): void {
    camera.updateMatrixWorld();
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
  }

  /** Whether a sphere (centre, radius in m) is at least partly inside the view. */
  sees(x: number, y: number, z: number, radius: number): boolean {
    const planes = this.frustum.planes;
    for (let p = 0; p < 6; p += 1) {
      const plane = planes[p]!;
      if (plane.normal.x * x + plane.normal.y * y + plane.normal.z * z + plane.constant < -radius) return false;
    }
    return true;
  }
}

/** Anything that picks what it draws from the frame's view (CulledInstances, the structure batch). */
export interface CullSet {
  update(view: CullView): void;
}

/** The island's sets, updated together once a frame (an array, so the loop allocates nothing). */
export class CullRegistry {
  private readonly sets: CullSet[] = [];

  add(set: CullSet): void {
    if (!this.sets.includes(set)) this.sets.push(set);
  }

  delete(set: CullSet): void {
    const i = this.sets.indexOf(set);
    if (i >= 0) this.sets.splice(i, 1);
  }

  update(view: CullView): void {
    for (let i = 0; i < this.sets.length; i += 1) this.sets[i]!.update(view);
  }
}

export interface CullRange {
  /** Instances nearer than this (m) use the first level, the rest the second (when there is one). */
  lodDistance: number;
  /** Instances further than this (m) aren't drawn. */
  drawDistance: number;
  /** Extra radius for the view test (m): shadows cast from just off-screen. */
  margin: number;
}

export interface CulledPart {
  geometry: BufferGeometry;
  material: Material;
}

export class CulledInstances {
  /** Every mesh this set draws with (mount them all; empty ones hide themselves). */
  readonly meshes: InstancedMesh[] = [];
  /** Per level, the indices into `meshes` an instance at that level is written to. */
  private readonly levels: Int32Array[];
  private readonly counts: Int32Array;
  private readonly hashes: Int32Array;
  private readonly lastCounts: Int32Array;
  private readonly lastHashes: Int32Array;
  /** Per mesh, the instances picked this frame, in order. */
  private readonly picked: Int32Array[];

  /**
   * @param matrices  16 per instance (Matrix4.elements order)
   * @param spheres   4 per instance: the world centre and radius of its bounds (m)
   * @param colors    3 per instance (linear RGB), or null for no tint
   * @param levels    the parts drawn at each level, [near] or [near, far]; the same part object
   *                  listed at both levels is one mesh holding both levels' instances
   */
  constructor(
    readonly name: string,
    private readonly matrices: Float32Array,
    private readonly spheres: Float32Array,
    private readonly colors: Float32Array | null,
    levels: readonly (readonly CulledPart[])[],
    shadows: { cast: boolean; receive: boolean },
    public range: CullRange,
  ) {
    const capacity = spheres.length / 4;
    const byPart = new Map<CulledPart, number>();
    this.levels = levels.map((parts, level) =>
      Int32Array.from(
        parts.map((part, index) => {
          const known = byPart.get(part);
          if (known !== undefined) return known;
          const mesh = new InstancedMesh(part.geometry, part.material, capacity);
          mesh.name = `${name}-${level === 0 ? "near" : "far"}-${index}`;
          mesh.instanceMatrix.setUsage(DynamicDrawUsage);
          if (colors) {
            mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
            mesh.instanceColor.setUsage(DynamicDrawUsage);
          }
          // Culled here per instance; three's whole-mesh test would only ever see the island.
          mesh.frustumCulled = false;
          mesh.castShadow = shadows.cast;
          mesh.receiveShadow = shadows.receive;
          mesh.count = 0;
          mesh.visible = false;
          this.meshes.push(mesh);
          byPart.set(part, this.meshes.length - 1);
          return this.meshes.length - 1;
        }),
      ),
    );
    const n = this.meshes.length;
    this.counts = new Int32Array(n);
    this.hashes = new Int32Array(n);
    this.lastCounts = new Int32Array(n).fill(-1);
    this.lastHashes = new Int32Array(n);
    this.picked = this.meshes.map(() => new Int32Array(capacity));
  }

  update(view: CullView): void {
    const { matrices, spheres, colors, meshes, counts, hashes, levels, range } = this;
    const ex = view.eye.x;
    const ey = view.eye.y;
    const ez = view.eye.z;
    const far2 = range.drawDistance * range.drawDistance;
    const near2 = range.lodDistance * range.lodDistance;
    const lastLevel = levels.length - 1;
    counts.fill(0);
    hashes.fill(0);
    const n = spheres.length / 4;
    for (let i = 0; i < n; i += 1) {
      const cx = spheres[i * 4]!;
      const cy = spheres[i * 4 + 1]!;
      const cz = spheres[i * 4 + 2]!;
      const dx = cx - ex;
      const dy = cy - ey;
      const dz = cz - ez;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > far2 || !view.sees(cx, cy, cz, spheres[i * 4 + 3]! + range.margin)) continue;
      const level = levels[d2 < near2 ? 0 : lastLevel]!;
      for (let k = 0; k < level.length; k += 1) {
        const m = level[k]!;
        this.picked[m]![counts[m]!] = i;
        counts[m] = counts[m]! + 1;
        hashes[m] = (Math.imul(hashes[m]!, 31) + i + 1) | 0;
      }
    }
    for (let m = 0; m < meshes.length; m += 1) {
      const mesh = meshes[m]!;
      const count = counts[m]!;
      mesh.count = count;
      mesh.visible = count > 0;
      if (count === this.lastCounts[m] && hashes[m] === this.lastHashes[m]) continue;
      this.lastCounts[m] = count;
      this.lastHashes[m] = hashes[m]!;
      if (count === 0) continue;
      const picked = this.picked[m]!;
      // Element copies: a subarray() view per instance would allocate.
      const target = mesh.instanceMatrix.array as Float32Array;
      const tint = colors && mesh.instanceColor ? (mesh.instanceColor.array as Float32Array) : null;
      for (let slot = 0; slot < count; slot += 1) {
        const i = picked[slot]!;
        for (let j = 0; j < 16; j += 1) target[slot * 16 + j] = matrices[i * 16 + j]!;
        if (tint) for (let j = 0; j < 3; j += 1) tint[slot * 3 + j] = colors![i * 3 + j]!;
      }
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, count * 16);
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) {
        mesh.instanceColor.clearUpdateRanges();
        mesh.instanceColor.addUpdateRange(0, count * 3);
        mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  /** Frees the instance buffers (the parts' geometry and materials belong to the caller). */
  dispose(): void {
    for (const mesh of this.meshes) mesh.dispose();
  }
}
