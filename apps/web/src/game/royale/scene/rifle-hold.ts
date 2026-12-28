/**
 * A yeti holding a gun: the gun is put at the shoulder, pointing exactly where it's aimed, then both
 * palms reach for it.
 *
 * - The arms start from one pose (every yeti has the same bones). The hips and legs keep whatever the
 *   body plays; the waist turns the chest side-on to the aim, and the head looks down it.
 * - The mixer only writes a bone when its own value changes, so each frame starts by putting the
 *   arms back to the mixer's last output (restore), and the pose goes on after the mixer step.
 */
import { Quaternion, Vector3, type Object3D } from "three";

/** Each arm bone's local turn (x, y, z, w). */
const ARMS: readonly (readonly [string, readonly [number, number, number, number]])[] = [
  ["LeftShoulder", [0.49003, 0.5349, -0.24527, 0.64311]],
  ["LeftArm", [0.43777, -0.28762, 0.43212, 0.7341]],
  ["LeftForeArm", [-0.15627, -0.0305, 0.15505, 0.97499]],
  ["LeftHand", [0.41381, -0.77248, -0.05807, 0.4782]],
  ["RightShoulder", [0.37694, -0.70409, 0.39567, 0.45345]],
  ["RightArm", [0.23454, -0.08443, -0.75806, 0.60267]],
  ["RightForeArm", [-0.36004, 0.00068, -0.38378, 0.85035]],
  ["RightHand", [0.35192, 0.35137, 0.14463, 0.85544]],
];

/** The trigger hand's palm on every gun, in its own coordinates (metres, muzzle toward +z). */
export const GUN_GRIP = new Vector3(0, 0.08, -0.23);
/** A held gun's size against the yetis' model height: big, to suit the paws. */
export const GUN_SCALE = 1.12;
/** The grip from between the shoulders, in model metres: ready at the chest, and up at the shoulder. */
const READY = { forward: 0.29, up: -0.09, left: -0.27 } as const;
const RAISED = { forward: 0.31, up: 0.03, left: -0.27 } as const;
/** Ready, the barrel dips this far and turns this far across the body (radians). */
const READY_DIP = 0.16;
const READY_TURN = 0.1;
/** The waist and the neck, from the hips up; "headfront" is the face. */
const WAIST = ["Spine", "Spine01", "Spine02"] as const;
/** The gun's shoulder stands back: the chest turns this far right of the aim (radians), and the waist this far to get there. */
const SIDE_ON = -0.3;
const WAIST_MAX = 1.5;
/** A run's lean is straightened by this share, so strafing doesn't tip it over sideways, into this much of a lean at the aim. */
const UPRIGHT = 0.75;
const INTO_AIM = 0.13;
/** The head turns this share of the way to look down the aim, at most this far (radians). */
const LOOK_SHARE = 0.9;
const LOOK_MAX = 1.3;
/** The gun turns no further than this from where the chest faces (radians). */
const TURN_MAX = 1.1;
/** From the hand bone's origin (the wrist) along the bone to the middle of the fist, in model metres. */
const PALM = 0.06;

const X = new Vector3(1, 0, 0);
const Z = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);
const IDENTITY = new Quaternion();
const v = new Vector3();
const from = new Vector3();
const to = new Vector3();
const pivot = new Vector3();
const target = new Vector3();
const forward = new Vector3();
const across = new Vector3();
const middle = new Vector3();
const parentScale = new Vector3();
const handQuat = new Quaternion();
const jointQuat = new Quaternion();
const parentQuat = new Quaternion();
const gunQuat = new Quaternion();
const tilt = new Quaternion();
const worldTurn = new Quaternion();
const localTurn = new Quaternion();

/** The short way round, no further than `most` (radians). */
function clampTurn(angle: number, most: number): number {
  return Math.max(-most, Math.min(most, Math.atan2(Math.sin(angle), Math.cos(angle))));
}

/** One arm (upper arm, forearm, hand): brings its palm toward a point in the world, CCD. */
export class ReachingArm {
  private readonly joints: readonly Object3D[];

  private constructor(
    readonly shoulder: Object3D,
    fore: Object3D,
    private readonly hand: Object3D,
  ) {
    this.joints = [fore, shoulder];
  }

  static find(model: Object3D, side: "Left" | "Right"): ReachingArm | null {
    const arm = model.getObjectByName(`${side}Arm`);
    const fore = model.getObjectByName(`${side}ForeArm`);
    const hand = model.getObjectByName(`${side}Hand`);
    return arm && fore && hand ? new ReachingArm(arm, fore, hand) : null;
  }

  palm(unit: number, out: Vector3): Vector3 {
    this.hand.getWorldPosition(out);
    this.hand.getWorldQuaternion(handQuat);
    return out.addScaledVector(v.copy(UP).applyQuaternion(handQuat), PALM * unit);
  }

  /** Brings the palm to `target` (world), a share `weight` of the way. */
  reach(target: Vector3, unit: number, rounds = 5, weight = 1): void {
    if (!(weight > 0.001)) return;
    this.shoulder.updateWorldMatrix(true, true);
    for (let iteration = 0; iteration < rounds; iteration += 1) {
      for (const joint of this.joints) {
        joint.getWorldPosition(pivot);
        this.palm(unit, from).sub(pivot);
        to.copy(target).sub(pivot);
        if (from.lengthSq() < 1e-10 || to.lengthSq() < 1e-10) continue;
        worldTurn.setFromUnitVectors(from.normalize(), to.normalize());
        joint.parent!.getWorldQuaternion(jointQuat);
        localTurn.copy(jointQuat).invert().multiply(worldTurn).multiply(jointQuat);
        joint.quaternion.premultiply(localTurn.slerp(IDENTITY, 1 - Math.min(1, weight)));
        joint.updateWorldMatrix(false, true);
      }
    }
  }
}

/** Where a gun points and what's moving it this frame. */
export interface GunPose {
  /** The aim: a world facing yaw, and up from level (radians). */
  yaw: number;
  pitch: number;
  /** 0 ready at the chest, 1 up at the shoulder. */
  raise: number;
  /** Back along the barrel (metres), and the muzzle's rise, its turn and its roll (radians), about the grip. */
  back: number;
  rise: number;
  turn: number;
  roll: number;
}

export class RifleHold {
  private readonly bones: { bone: Object3D; held: Quaternion; mixed: Quaternion }[] = [];
  private readonly trunk: { bone: Object3D; mixed: Quaternion }[] = [];
  private readonly waist: Object3D[] = [];
  private readonly head: Object3D | null;
  private readonly face: Object3D | null;
  private readonly right: ReachingArm | null;
  private readonly left: ReachingArm | null;
  private posed = false;

  /** `model` is the skinned character (its bones are found by name). */
  constructor(model: Object3D) {
    for (const [name, turn] of ARMS) {
      const bone = model.getObjectByName(name);
      if (bone) this.bones.push({ bone, held: new Quaternion(...turn).normalize(), mixed: bone.quaternion.clone() });
    }
    for (const name of WAIST) {
      const bone = model.getObjectByName(name);
      if (bone) this.waist.push(bone);
    }
    this.head = model.getObjectByName("Head") ?? null;
    this.face = model.getObjectByName("headfront") ?? null;
    for (const bone of this.head ? [...this.waist, this.head] : this.waist) this.trunk.push({ bone, mixed: bone.quaternion.clone() });
    this.right = ReachingArm.find(model, "Right");
    this.left = ReachingArm.find(model, "Left");
  }

  /** Every arm bone is there: it can hold a gun. */
  get ready(): boolean {
    return this.bones.length === ARMS.length && this.right !== null && this.left !== null;
  }

  /** Before the mixer step: the arms go back to what the mixer last wrote. */
  restore(): void {
    if (!this.posed) return;
    for (const entry of this.bones) entry.bone.quaternion.copy(entry.mixed);
    for (const entry of this.trunk) entry.bone.quaternion.copy(entry.mixed);
    this.posed = false;
  }

  /** Turns `bone` about the world's `axis` by `angle`. */
  private turn(bone: Object3D, axis: Vector3, angle: number): void {
    bone.parent!.getWorldQuaternion(jointQuat);
    worldTurn.setFromAxisAngle(axis, angle);
    bone.quaternion.premultiply(localTurn.copy(jointQuat).invert().multiply(worldTurn).multiply(jointQuat));
    bone.updateWorldMatrix(false, true);
  }

  /** Where the chest faces, level; leaves the middle of the shoulders in `middle`. */
  private chest(left: ReachingArm, right: ReachingArm): number {
    left.shoulder.updateWorldMatrix(true, false);
    right.shoulder.updateWorldMatrix(true, false);
    left.shoulder.getWorldPosition(from);
    right.shoulder.getWorldPosition(to);
    middle.addVectors(from, to).multiplyScalar(0.5);
    across.subVectors(from, to).setY(0).normalize();
    return Math.atan2(-across.z, across.x);
  }

  /** Squares up to the aim, whatever the body's clip is doing: the chest side-on, the eyes down it. */
  private squareUp(left: ReachingArm, right: ReachingArm, yaw: number, pitch: number): void {
    const { waist, head, face } = this;
    const hips = waist[0];
    if (hips) {
      this.chest(left, right);
      hips.getWorldPosition(from);
      to.subVectors(middle, from).normalize();
      forward.set(Math.sin(yaw) * INTO_AIM, 1, Math.cos(yaw) * INTO_AIM).normalize().lerp(to, 1 - UPRIGHT).normalize();
      worldTurn.setFromUnitVectors(to, forward);
      hips.parent!.getWorldQuaternion(jointQuat);
      hips.quaternion.premultiply(localTurn.copy(jointQuat).invert().multiply(worldTurn).multiply(jointQuat));
      hips.updateWorldMatrix(false, true);
    }
    const off = clampTurn(yaw + SIDE_ON - this.chest(left, right), WAIST_MAX);
    for (const bone of waist) this.turn(bone, UP, off / waist.length);
    if (!head || !face) return;
    head.getWorldPosition(from);
    face.getWorldPosition(to);
    forward.subVectors(to, from);
    this.turn(head, UP, LOOK_SHARE * clampTurn(yaw - Math.atan2(forward.x, forward.z), LOOK_MAX));
    face.getWorldPosition(to);
    forward.subVectors(to, from);
    const up = Math.atan2(forward.y, Math.hypot(forward.x, forward.z));
    this.turn(head, across.set(-Math.cos(yaw), 0, Math.sin(yaw)), LOOK_SHARE * clampTurn(pitch - up, 0.7));
  }

  /**
   * After the mixer step (and anything layered on the spine): puts `gun` at the shoulder. It must be
   * a child of `parent`, the group that holds the character in model metres. Then grab() brings the
   * paws to it. False, doing nothing, when not `ready`.
   */
  place(gun: Object3D, parent: Object3D, pose: GunPose): boolean {
    const { right, left } = this;
    if (!this.ready || !right || !left) return false;
    for (const entry of this.bones) {
      entry.mixed.copy(entry.bone.quaternion);
      entry.bone.quaternion.copy(entry.held);
    }
    for (const entry of this.trunk) entry.mixed.copy(entry.bone.quaternion);
    this.posed = true;
    parent.updateWorldMatrix(true, true);
    parent.getWorldScale(parentScale);
    parent.getWorldQuaternion(parentQuat);
    const unit = parentScale.y;
    this.squareUp(left, right, pose.yaw, pose.pitch);

    const chest = this.chest(left, right) - SIDE_ON;
    const raise = Math.max(0, Math.min(1, pose.raise));
    const yaw = chest + clampTurn(pose.yaw - chest, TURN_MAX);
    forward.set(Math.sin(yaw), 0, Math.cos(yaw));
    across.set(Math.cos(yaw), 0, -Math.sin(yaw));
    const mix = (key: keyof typeof READY): number => (READY[key] + (RAISED[key] - READY[key]) * raise) * unit;
    middle.addScaledVector(forward, mix("forward")).addScaledVector(across, mix("left"));
    middle.y += mix("up");

    // Its own axes turned to the aim (x to the left, y up, z ahead), then the kick and the reload's tip.
    gunQuat.setFromAxisAngle(UP, yaw + pose.turn + READY_TURN * (1 - raise));
    gunQuat.multiply(tilt.setFromAxisAngle(X, -(pose.pitch * (0.4 + 0.6 * raise) + pose.rise - READY_DIP * (1 - raise))));
    if (pose.roll !== 0) gunQuat.multiply(tilt.setFromAxisAngle(Z, pose.roll));
    // The grip stays put as it tips; the kick pushes it back.
    v.copy(GUN_GRIP).multiplyScalar(GUN_SCALE * unit).applyQuaternion(gunQuat);
    middle.sub(v).addScaledVector(v.set(0, 0, 1).applyQuaternion(gunQuat), -pose.back * unit);
    gun.quaternion.copy(parentQuat).invert().multiply(gunQuat);
    gun.scale.setScalar(GUN_SCALE);
    gun.position.copy(parent.worldToLocal(middle));
    gun.updateWorldMatrix(false, false);
    return true;
  }

  /**
   * Falling from the rocket, in place of a gun: arms out on the wind, shaking in it, or swept back in
   * a dive (0..1). `parent` as for place(); `lean` holds the body, tipped to the wind.
   */
  spread(parent: Object3D, dive: number, time: number): void {
    const { right, left } = this;
    if (!this.ready || !right || !left) return;
    for (const entry of this.bones) entry.mixed.copy(entry.bone.quaternion);
    for (const entry of this.trunk) entry.mixed.copy(entry.bone.quaternion);
    this.posed = true;
    parent.updateWorldMatrix(true, false);
    parent.getWorldScale(parentScale);
    parent.getWorldQuaternion(parentQuat);
    const unit = parentScale.y;
    for (const [arm, side] of [
      [left, 1],
      [right, -1],
    ] as const) {
      const shake = Math.sin(time * 31 + side) * 0.012 + Math.sin(time * 19.3 + side * 2) * 0.012;
      // Out and up past the head, or back along the flanks.
      target.set(side * (0.42 - 0.22 * dive), 0.16 - 0.46 * dive + shake, -0.02 - 0.12 * dive + shake);
      target.multiplyScalar(unit).applyQuaternion(parentQuat);
      arm.shoulder.updateWorldMatrix(true, false);
      arm.shoulder.getWorldPosition(from);
      arm.reach(target.add(from), unit, 4);
    }
  }

  /** The paws take the gun: the right its grip, the left `support` (gun space). `rounds`: how hard they try. */
  grab(gun: Object3D, support: Vector3, rounds = 5): void {
    const unit = parentScale.y;
    this.right?.reach(gun.localToWorld(target.copy(GUN_GRIP)), unit, rounds);
    this.left?.reach(gun.localToWorld(target.copy(support)), unit, rounds);
  }
}
