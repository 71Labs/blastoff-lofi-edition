/** A body's bones as numbers for its shader (bones.ts). */
import { Bone, Skeleton } from "three";
import { describe, expect, it } from "vitest";
import { boneNumbers } from "./bones";

function rig() {
  const [hips, head] = [new Bone(), new Bone()];
  hips.add(head);
  head.position.y = 1;
  hips.updateMatrixWorld(true);
  const skeleton = new Skeleton([hips, head]);
  const bones = boneNumbers(skeleton);
  /** What three does before it draws the body. */
  const draw = () => {
    hips.updateMatrixWorld(true);
    skeleton.update();
  };
  return { hips, bones, draw };
}

describe("a body's bones", () => {
  it("follow the skeleton, sixteen numbers a bone", () => {
    const { hips, bones, draw } = rig();
    hips.position.set(3, 0, -2);
    draw();
    expect(bones).toHaveLength(32);
    expect([bones[12], bones[14], bones[28], bones[30]]).toEqual([3, -2, 3, -2]);
  });

  it("keep the last good pose through one that isn't numbers, then follow again", () => {
    const { hips, bones, draw } = rig();
    hips.position.x = 3;
    draw();
    const good = [...bones];
    for (const spoil of [() => (hips.position.x = NaN), () => hips.quaternion.set(NaN, 0, 0, 1)]) {
      spoil();
      draw();
      expect([...bones]).toEqual(good);
    }
    hips.position.x = 5;
    hips.quaternion.identity();
    draw();
    expect(bones[12]).toBe(5);
    expect(bones.every(Number.isFinite)).toBe(true);
  });
});
