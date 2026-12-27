import { Quaternion, Vector3, type Object3D } from "three";

const X = new Vector3(1, 0, 0);
const Z = new Vector3(0, 0, 1);

/**
 * Where a seated body's feet and hands go, as shares of its display height from its feet-origin
 * (x: its left, y: up, z: forward), the way ClimbRig places its hands and feet. An island car
 * (scene/vehicle-models.ts) places the body so its hips land on the seat, with the pedals
 * here and the steering wheel's rim where that kind has it (set's `hands`; these by default).
 */
const SEAT_GOALS = {
  foot: { x: 0.088, y: 0.355, z: 0.37 },
  hand: { x: 0.08, y: 0.63, z: 0.252 },
} as const;

/** Where the hands go instead of SEAT_GOALS.hand: up and forward, the same shares. */
export interface SeatHands {
  y: number;
  z: number;
}

/**
 * The island's driving pose: a procedural layer over the body's clip (like ClimbRig) that sits it
 * down. The thighs swing forward and the knees bend (a first guess about each bone's own x),
 * then a few rounds of CCD in world space put the feet on the pedals and the hands on the wheel
 * (SEAT_GOALS), so rigs with different bone axes all land there. The mixer's values come back
 * before every frame (restore), and the pose eases in and out.
 */
export class SeatRig {
  private readonly joints: { bone: Object3D; rest: Quaternion; side: number; part: string }[] = [];
  private readonly chains: { upper: Object3D; lower: Object3D; end: Object3D; side: number; leg: boolean; joints: readonly Object3D[] }[] = [];
  private readonly turn = new Quaternion();
  private readonly goal = new Vector3();
  private readonly pivot = new Vector3();
  private readonly from = new Vector3();
  private readonly to = new Vector3();
  private readonly parentRotation = new Quaternion();
  private readonly worldTurn = new Quaternion();
  private readonly localTurn = new Quaternion();
  private amount = 0;
  private target = 0;
  private readonly hands: { x: number; y: number; z: number } = { ...SEAT_GOALS.hand };

  constructor(
    private readonly model: Object3D,
    /** The body's display height in the model's own units (ClimbRig's nativeHeight). */
    private readonly nativeHeight = 1.2,
    private readonly footOffset = 0,
  ) {
    for (const [prefix, side] of [
      ["Left", 1],
      ["Right", -1],
    ] as const) {
      for (const part of ["Arm", "ForeArm", "UpLeg", "Leg"]) {
        const bone = model.getObjectByName(prefix + part);
        if (bone) this.joints.push({ bone, rest: bone.quaternion.clone(), side, part });
      }
      for (const leg of [false, true]) {
        const upper = model.getObjectByName(prefix + (leg ? "UpLeg" : "Arm"));
        const lower = model.getObjectByName(prefix + (leg ? "Leg" : "ForeArm"));
        const end = model.getObjectByName(prefix + (leg ? "Foot" : "Hand"));
        if (upper && lower && end) this.chains.push({ upper, lower, end, side, leg, joints: [lower, upper] });
      }
    }
  }

  /**
   * Sit down (or stand back up); `instant` skips the ease (a body that just appeared in a car);
   * `hands` puts them on this car's wheel (SEAT_GOALS.hand when left out).
   */
  set(active: boolean, instant = false, hands?: SeatHands): void {
    this.target = active ? 1 : 0;
    if (instant) this.amount = this.target;
    this.hands.y = hands && Number.isFinite(hands.y) ? hands.y : SEAT_GOALS.hand.y;
    this.hands.z = hands && Number.isFinite(hands.z) ? hands.z : SEAT_GOALS.hand.z;
  }

  /** Before the mixer step: the bones go back to what the mixer last wrote. */
  restore(): void {
    for (const joint of this.joints) joint.bone.quaternion.copy(joint.rest);
  }

  /** After the mixer step. */
  apply(dt: number): void {
    this.amount += (this.target - this.amount) * (1 - Math.exp(-12 * Math.max(0, dt)));
    if (Math.abs(this.amount - this.target) < 1e-3) this.amount = this.target;
    for (const joint of this.joints) {
      joint.rest.copy(joint.bone.quaternion);
      if (this.amount < 0.001) continue;
      const a = this.amount;
      // A first guess at the seated shape: thighs forward, knees bent, arms out to the wheel.
      if (joint.part === "UpLeg") this.turn.setFromAxisAngle(X, -1.45 * a);
      else if (joint.part === "Leg") this.turn.setFromAxisAngle(X, 0.55 * a);
      else if (joint.part === "Arm") {
        this.turn.setFromAxisAngle(Z, joint.side * -0.3 * a);
        joint.bone.quaternion.multiply(this.turn);
        this.turn.setFromAxisAngle(X, -0.95 * a);
      } else this.turn.setFromAxisAngle(X, -0.45 * a);
      joint.bone.quaternion.multiply(this.turn);
    }
    if (this.amount < 0.001 || this.chains.length === 0) return;
    // Then reach: feet to the pedals, hands to the wheel's rim. CCD in world space, so rigs
    // with different local bone axes all get there.
    this.model.updateWorldMatrix(true, true);
    const h = this.nativeHeight;
    for (const chain of this.chains) {
      const g = chain.leg ? SEAT_GOALS.foot : this.hands;
      this.goal.set(chain.side * g.x * h, g.y * h - this.footOffset, g.z * h);
      this.model.localToWorld(this.goal);
      for (let iteration = 0; iteration < 6; iteration += 1) {
        for (const joint of chain.joints) {
          joint.getWorldPosition(this.pivot);
          chain.end.getWorldPosition(this.from);
          this.from.sub(this.pivot).normalize();
          this.to.copy(this.goal).sub(this.pivot).normalize();
          this.worldTurn.setFromUnitVectors(this.from, this.to);
          joint.parent!.getWorldQuaternion(this.parentRotation);
          this.localTurn.copy(this.parentRotation).invert().multiply(this.worldTurn).multiply(this.parentRotation);
          this.turn.identity().slerp(this.localTurn, this.amount * 0.8);
          joint.quaternion.premultiply(this.turn);
          joint.updateWorldMatrix(false, true);
        }
      }
    }
  }
}
