/**
 * Fuel cells from fuel_cell.glb, two instanced draws in total:
 * - loose cells (RenderFrame.fuel), hovering and turning, popping in when they spawn or drop;
 * - carried cells, in a row above each carrier's portrait badge (the count badge sits beside it).
 */
import {
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type Material,
  type MeshStandardMaterial,
  type Object3D,
} from "three";
import type { RenderFrame } from "../contracts";
import type { ActorController, FrameContext } from "./actor-controller";
import { carrySlotOffset, popScale } from "./anim-logic";
import {
  CARRIED_CELL_SCALE,
  CARRY_ROW_GAP,
  CARRY_ROW_SPACING,
  LOOSE_CELL_HOVER,
  LOOSE_CELL_POOL,
  LOOSE_CELL_SCALE,
} from "./tuning";

const CARRIED_POOL = 6 * 3;
/** Recent spawn/drop times by cell id, for the pop-in. A small ring buffer, no growth. */
const POP_SLOTS = 24;
const Y_AXIS = new Vector3(0, 1, 0);

export class FuelLayer {
  readonly root = new Group();
  private readonly loose: InstancedMesh;
  private readonly carried: InstancedMesh;
  private readonly material: Material;
  /** The cell mesh's transform inside its GLB (scale and base offset), applied per instance. */
  private readonly base = new Matrix4();
  private readonly popIds = new Int32Array(POP_SLOTS).fill(-1);
  private readonly popTimes = new Float64Array(POP_SLOTS);
  private popNext = 0;
  private readonly matrix = new Matrix4();
  private readonly position = new Vector3();
  private readonly rotation = new Quaternion();
  private readonly scale = new Vector3();

  constructor(scene: Object3D) {
    this.root.name = "fuel-cells";
    scene.updateMatrixWorld(true);
    let source: Mesh | null = null;
    scene.traverse((object) => {
      if (!source && (object as Mesh).isMesh) source = object as Mesh;
    });
    const mesh = source as Mesh | null;
    if (!mesh) throw new Error("fuel_cell.glb has no mesh");
    this.base.copy(mesh.matrixWorld);
    const original = Array.isArray(mesh.material) ? mesh.material[0]! : mesh.material;
    this.material = original.clone();
    const lit = this.material as Partial<MeshStandardMaterial>;
    if (lit.emissiveIntensity !== undefined) (this.material as MeshStandardMaterial).emissiveIntensity = 1.25;

    this.loose = new InstancedMesh(mesh.geometry, this.material, LOOSE_CELL_POOL);
    this.carried = new InstancedMesh(mesh.geometry, this.material, CARRIED_POOL);
    for (const instanced of [this.loose, this.carried]) {
      instanced.instanceMatrix.setUsage(DynamicDrawUsage);
      // Instances move every frame; the base geometry's bounds would cull them wrongly.
      instanced.frustumCulled = false;
      instanced.count = 0;
      this.root.add(instanced);
    }
    this.loose.name = "fuel-loose";
    this.carried.name = "fuel-carried";
  }

  /** A cell just appeared (spawn) or fell loose (drop): pop it in. */
  notePop(cellId: number, time: number): void {
    this.popIds[this.popNext] = cellId;
    this.popTimes[this.popNext] = time;
    this.popNext = (this.popNext + 1) % POP_SLOTS;
  }

  clearPops(): void {
    this.popIds.fill(-1);
  }

  update(ctx: FrameContext, frame: RenderFrame, controllers: readonly ActorController[]): void {
    const time = ctx.time;
    const motion = ctx.reducedMotion ? 0 : 1;

    // Loose cells.
    const looseCount = Math.min(LOOSE_CELL_POOL, frame.fuel.length);
    for (let k = 0; k < looseCount; k += 1) {
      const cell = frame.fuel[k]!;
      const pop = popScale(time - this.popTime(cell.id, time));
      const bob = Math.sin(time * 2.6 + cell.id * 1.7) * 0.12 * motion;
      this.position.set(cell.position.x, cell.position.y + LOOSE_CELL_HOVER + bob, cell.position.z);
      this.rotation.setFromAxisAngle(Y_AXIS, time * 1.4 * motion + cell.id);
      this.scale.setScalar(LOOSE_CELL_SCALE * pop);
      this.write(this.loose, k);
    }
    this.loose.count = looseCount;
    this.loose.visible = looseCount > 0;
    this.loose.instanceMatrix.needsUpdate = true;

    // Carried cells: a row across the screen above each carrier's head.
    let carried = 0;
    for (let i = 0; i < controllers.length; i += 1) {
      const actor = controllers[i]!;
      if (!actor.visible || actor.carrying <= 0) continue;
      const n = Math.min(3, actor.carrying);
      const x = actor.group.position.x + actor.stackShiftX;
      const z = actor.group.position.z + actor.stackShiftZ;
      for (let k = 0; k < n && carried < CARRIED_POOL; k += 1) {
        const offset = carrySlotOffset(k, n, CARRY_ROW_SPACING);
        const bob = Math.sin(time * 4 + k * 1.3 + i) * 0.05 * motion;
        this.position.set(x + ctx.rightX * offset, actor.stackTop + CARRY_ROW_GAP + bob, z + ctx.rightZ * offset);
        this.rotation.setFromAxisAngle(Y_AXIS, time * 2 * motion + k);
        this.scale.setScalar(CARRIED_CELL_SCALE * Math.min(1, actor.scale));
        this.write(this.carried, carried);
        carried += 1;
      }
    }
    this.carried.count = carried;
    this.carried.visible = carried > 0;
    this.carried.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.material.dispose();
    this.loose.dispose();
    this.carried.dispose();
    this.root.clear();
  }

  private write(mesh: InstancedMesh, index: number): void {
    this.matrix.compose(this.position, this.rotation, this.scale).multiply(this.base);
    mesh.setMatrixAt(index, this.matrix);
  }

  /** When this cell last popped (the latest entry wins), or long ago. */
  private popTime(cellId: number, now: number): number {
    let latest = now - 10;
    for (let s = 0; s < POP_SLOTS; s += 1) {
      if (this.popIds[s] === cellId && this.popTimes[s]! > latest) latest = this.popTimes[s]!;
    }
    return latest;
  }
}
