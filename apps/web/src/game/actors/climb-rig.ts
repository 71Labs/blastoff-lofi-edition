import { Quaternion, Vector3, type Object3D } from "three";

const X = new Vector3(1, 0, 0);
const Z = new Vector3(0, 0, 1);

/** Distance-driven hand-over-hand cycle. A pause holds the same rung; descending reverses it. */
export function climbCycle(height: number): number {
  return (height / 0.6) * Math.PI * 2;
}

/** A procedural layer over idle, with the mixer's previous values restored before every frame. */
export class ClimbRig {
  private readonly joints: {
    bone: Object3D;
    rest: Quaternion;
    side: number;
    part: string;
  }[] = [];
  private readonly turn = new Quaternion();
  private readonly chains: {
    upper: Object3D;
    lower: Object3D;
    end: Object3D;
    side: number;
    leg: boolean;
    joints: readonly Object3D[];
  }[] = [];
  private readonly goal = new Vector3();
  private readonly pivot = new Vector3();
  private readonly from = new Vector3();
  private readonly to = new Vector3();
  private readonly parentRotation = new Quaternion();
  private readonly worldTurn = new Quaternion();
  private readonly localTurn = new Quaternion();
  private amount = 0;
  private target = 0;
  private phase = 0;

  constructor(
    private readonly model: Object3D,
    private readonly nativeHeight = 1.2,
    private readonly footOffset = 0,
  ) {
    for (const [prefix, side] of [
      ["Left", 1],
      ["Right", -1],
    ] as const) {
      for (const part of ["Arm", "ForeArm", "UpLeg", "Leg"]) {
        const bone = model.getObjectByName(prefix + part);
        if (bone)
          this.joints.push({ bone, rest: bone.quaternion.clone(), side, part });
      }
      for (const leg of [false, true]) {
        const upper = model.getObjectByName(prefix + (leg ? "UpLeg" : "Arm"));
        const lower = model.getObjectByName(prefix + (leg ? "Leg" : "ForeArm"));
        const end = model.getObjectByName(prefix + (leg ? "Foot" : "Hand"));
        if (upper && lower && end)
          this.chains.push({
            upper,
            lower,
            end,
            side,
            leg,
            joints: [lower, upper],
          });
      }
    }
  }

  set(active: boolean, height: number): void {
    this.target = active ? 1 : 0;
    this.phase = climbCycle(height);
  }

  restore(): void {
    for (const joint of this.joints) joint.bone.quaternion.copy(joint.rest);
  }

  apply(dt: number): void {
    this.amount += (this.target - this.amount) * (1 - Math.exp(-14 * dt));
    for (const joint of this.joints) {
      joint.rest.copy(joint.bone.quaternion);
      if (this.amount < 0.001) continue;
      const cycle = Math.sin(this.phase + (joint.side < 0 ? 0 : Math.PI));
      // Arms reach overhead toward the rail; opposite knees lift to the next rung.
      if (joint.part === "Arm") {
        this.turn.setFromAxisAngle(Z, joint.side * -0.5 * this.amount);
        joint.bone.quaternion.multiply(this.turn);
        this.turn.setFromAxisAngle(X, (-1.75 + cycle * 0.32) * this.amount);
      } else if (joint.part === "ForeArm") {
        this.turn.setFromAxisAngle(X, (-0.65 - cycle * 0.3) * this.amount);
      } else if (joint.part === "UpLeg") {
        this.turn.setFromAxisAngle(
          X,
          (-0.35 - Math.max(0, -cycle) * 0.6) * this.amount,
        );
      } else {
        this.turn.setFromAxisAngle(
          X,
          (0.5 + Math.max(0, -cycle) * 0.65) * this.amount,
        );
      }
      joint.bone.quaternion.multiply(this.turn);
    }
    if (this.amount < 0.001 || this.chains.length === 0) return;
    // Place actual hands on the two rails and feet on alternating rungs. CCD works
    // in world space, so rigs with different local bone axes still reach the ladder.
    this.model.updateWorldMatrix(true, true);
    for (const chain of this.chains) {
      const step = Math.sin(this.phase + (chain.side < 0 ? 0 : Math.PI));
      const h = this.nativeHeight;
      this.goal.set(
        chain.side * (chain.leg ? 0.085 : 0.13) * h,
        (chain.leg ? 0.08 + Math.max(0, -step) * 0.15 : 0.76 + step * 0.085) *
          h -
          this.footOffset,
        (chain.leg ? 0.14 : 0.19) * h,
      );
      this.model.localToWorld(this.goal);
      for (let iteration = 0; iteration < 6; iteration++) {
        for (const joint of chain.joints) {
          joint.getWorldPosition(this.pivot);
          chain.end.getWorldPosition(this.from);
          this.from.sub(this.pivot).normalize();
          this.to.copy(this.goal).sub(this.pivot).normalize();
          this.worldTurn.setFromUnitVectors(this.from, this.to);
          joint.parent!.getWorldQuaternion(this.parentRotation);
          this.localTurn
            .copy(this.parentRotation)
            .invert()
            .multiply(this.worldTurn)
            .multiply(this.parentRotation);
          this.turn.identity().slerp(this.localTurn, this.amount * 0.7);
          joint.quaternion.premultiply(this.turn);
          joint.updateWorldMatrix(false, true);
        }
      }
    }
  }
}
