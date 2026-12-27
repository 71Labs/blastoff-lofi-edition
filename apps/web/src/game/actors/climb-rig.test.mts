import { describe, expect, it } from "vitest";
import { Group, Quaternion, Vector3 } from "three";
import { ClimbRig, climbCycle } from "./climb-rig";

function rig() {
  const model = new Group();
  for (const side of ["Left", "Right"])
    for (const part of ["Arm", "ForeArm", "UpLeg", "Leg"]) {
      const bone = new Group();
      bone.name = side + part;
      model.add(bone);
    }
  return { model, layer: new ClimbRig(model) };
}

describe("ladder skeleton layer", () => {
  it("holds a rung without accumulating rotations and returns to the idle pose", () => {
    const { model, layer } = rig();
    const arm = model.getObjectByName("LeftArm")!;
    layer.set(true, 1.32);
    layer.restore();
    layer.apply(1);
    const held = arm.quaternion.clone();
    for (let n = 0; n < 200; n++) {
      layer.restore();
      layer.apply(1 / 60);
    }
    expect(held.angleTo(arm.quaternion)).toBeLessThan(0.0001);
    layer.set(false, 1.32);
    for (let n = 0; n < 120; n++) {
      layer.restore();
      layer.apply(1 / 60);
    }
    expect(arm.quaternion.angleTo(new Quaternion())).toBeLessThan(0.001);
  });
  it("alternates opposite hands and knees by distance, independent of frame time", () => {
    const { model, layer } = rig();
    layer.set(true, 0.15);
    layer.restore();
    layer.apply(1);
    const left = model.getObjectByName("LeftUpLeg")!.rotation.x;
    const right = model.getObjectByName("RightUpLeg")!.rotation.x;
    expect(Math.abs(right - left)).toBeGreaterThan(0.4);
    layer.set(true, 0.45);
    layer.restore();
    layer.apply(1);
    expect(model.getObjectByName("LeftUpLeg")!.rotation.x).toBeCloseTo(
      right,
      4,
    );
    expect(climbCycle(0.6) - climbCycle(0)).toBeCloseTo(Math.PI * 2);
  });
});

describe("ladder reach solver", () => {
  it("keeps the left and right hands on their own rails, in front of the body", () => {
    const model = new Group();
    for (const [prefix, side] of [
      ["Left", 1],
      ["Right", -1],
    ] as const) {
      const arm = new Group();
      arm.name = prefix + "Arm";
      arm.position.set(side * 0.15, 0.8, 0);
      const forearm = new Group();
      forearm.name = prefix + "ForeArm";
      forearm.position.set(0, -0.3, 0);
      const hand = new Group();
      hand.name = prefix + "Hand";
      hand.position.set(0, -0.3, 0);
      model.add(arm);
      arm.add(forearm);
      forearm.add(hand);
    }
    const layer = new ClimbRig(model);
    layer.set(true, 0.15);
    layer.restore();
    layer.apply(1);
    model.updateMatrixWorld(true);
    for (const [prefix, side] of [
      ["Left", 1],
      ["Right", -1],
    ] as const) {
      const hand = model
        .getObjectByName(prefix + "Hand")!
        .getWorldPosition(new Vector3());
      expect(hand.x * side).toBeGreaterThan(0.05);
      expect(hand.z).toBeGreaterThan(0.12);
      expect(hand.y).toBeGreaterThan(0.65);
    }
  });
});
