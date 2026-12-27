/**
 * CulledInstances (culled-instances.ts): only instances in view and in range are drawn, near
 * ones at the first level and the rest at the second, and buffers upload only when the drawn
 * set changes.
 */
import { describe, expect, it } from "vitest";
import { BoxGeometry, Matrix4, MeshBasicMaterial, PerspectiveCamera, Vector3 } from "three";
import { CullRegistry, CullView, CulledInstances, type CulledPart } from "@/game/scene/culled-instances";

/** Instances along -z (in front of a camera at the origin looking down -z), plus one behind it. */
const SPOTS = [-5, -20, -40, -90, 30];

function fixture(colors = false) {
  const n = SPOTS.length;
  const matrices = new Float32Array(n * 16);
  const spheres = new Float32Array(n * 4);
  SPOTS.forEach((z, i) => {
    new Matrix4().makeTranslation(0, 0, z).toArray(matrices, i * 16);
    spheres.set([0, 0, z, 1], i * 4);
  });
  const tints = colors ? Float32Array.from({ length: n * 3 }, (_, i) => i / (n * 3)) : null;
  const material = new MeshBasicMaterial();
  const near: CulledPart = { geometry: new BoxGeometry(), material };
  const far: CulledPart = { geometry: new BoxGeometry(), material };
  const shared: CulledPart = { geometry: new BoxGeometry(), material };
  const set = new CulledInstances("test", matrices, spheres, tints, [[near, shared], [far, shared]], { cast: false, receive: false }, { lodDistance: 25, drawDistance: 60, margin: 0 });
  const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
  camera.position.set(0, 0, 0);
  camera.lookAt(new Vector3(0, 0, -1));
  const view = new CullView();
  view.update(camera);
  return { set, view, camera };
}

const zOf = (mesh: { instanceMatrix: { array: ArrayLike<number> } }, slot: number) => mesh.instanceMatrix.array[slot * 16 + 14];

describe("the island culled instances", () => {
  it("draws what's in view and in range, near at full detail and the rest simplified", () => {
    const { set, view } = fixture();
    set.update(view);
    const [near, shared, far] = set.meshes;
    // Behind the camera (+30) and past the draw distance (-90) aren't drawn.
    expect(near!.count).toBe(2);
    expect([zOf(near!, 0), zOf(near!, 1)]).toEqual([-5, -20]);
    expect(far!.count).toBe(1);
    expect(zOf(far!, 0)).toBe(-40);
    // A part listed at both levels is one mesh holding both levels' instances.
    expect(set.meshes).toHaveLength(3);
    expect(shared!.count).toBe(3);
    expect(near!.frustumCulled).toBe(false);
  });

  it("hides empty meshes and follows the camera", () => {
    const { set, view, camera } = fixture();
    camera.lookAt(new Vector3(0, 0, 1));
    view.update(camera);
    set.update(view);
    const [near, shared, far] = set.meshes;
    // Only the one behind the original view (+30 m, past the 25 m detail range) is ahead now.
    expect(near!.visible).toBe(false);
    expect(far!.count).toBe(1);
    expect(zOf(far!, 0)).toBe(30);
    expect(shared!.count).toBe(1);
  });

  it("uploads only when the drawn set changes, and only the used range", () => {
    const { set, view, camera } = fixture(true);
    set.update(view);
    const near = set.meshes[0]!;
    const version = near.instanceMatrix.version;
    expect(near.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 2 * 16 }]);
    expect(near.instanceColor!.array[3]).toBeCloseTo(3 / 15);
    set.update(view);
    expect(near.instanceMatrix.version).toBe(version);
    camera.position.set(0, 0, -30);
    view.update(camera);
    set.update(view);
    expect(near.instanceMatrix.version).toBeGreaterThan(version);
  });

  it("updates every registered set once a frame", () => {
    const { set, view } = fixture();
    const registry = new CullRegistry();
    registry.add(set);
    registry.add(set);
    registry.update(view);
    expect(set.meshes[0]!.count).toBe(2);
    registry.delete(set);
    set.meshes[0]!.count = 0;
    registry.update(view);
    expect(set.meshes[0]!.count).toBe(0);
    set.dispose();
  });
});
