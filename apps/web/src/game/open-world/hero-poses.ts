/**
 * The open-world hero's procedural layer, over the clip SkinnedBody plays (and its ClimbRig on
 * ladders): the poses traversal needs and the roster has no clip for, built the way ClimbRig and
 * SeatRig build theirs (a first guess about each bone's own x, then a few rounds of CCD in world
 * space so the hands land where they must on any rig).
 *
 *   breath   the calm idle's life (ui/select/idle-life.ts): a slow
 *            breath in the chest, a small weight sway, an unhurried head look. With the idle clip
 *            held on its calm opening frame (OpenHero), standing still never looks turned.
 *   hold     hands on goals the caller gives (world space): a ledge's edge (hanging, shimmying),
 *            a zipline trolley's grip (one hand), a top being climbed onto (a mantle), a fishing
 *            rod held in front at the waist (`front`: the solve starts from the arms forward and
 *            the elbows bent, not reaching up).
 *   legs     tucked (a zipline, a mantle) or hanging loose together (a ledge).
 *
 * Every frame: restore() before the body's update (the mixer only writes a bone whose value
 * changed, so a held pose would pile the turns up), then apply() after it. Each layer eases in
 * and out. Nothing allocates per frame.
 */
import { Quaternion, Vector3, type Object3D } from "three";
import { NECK_SHARE, idleLifePose } from "@/game/ui/select/idle-life";

const X = new Vector3(1, 0, 0);
const Z = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);
const LIFE_BONES = ["Spine", "Spine01", "Spine02", "neck", "Head"] as const;
/** Layers ease in and out at this rate (1/s). */
const EASE = 12;
const BREATH_EASE = 4;

export interface HeroPoseInput {
  /** The calm idle is playing: breathe (0..1 target). */
  breath: number;
  /** Hands on goals: "both" (a ledge, a mantle, a rod), "right" (a zipline's grip), or none. */
  hands: "none" | "both" | "right";
  /** The goals are in front at the waist (a rod), not overhead: the solve's first guess. */
  front?: boolean;
  /** The goals (world m): left and right. */
  left: Vector3;
  right: Vector3;
  /** Legs: 0 straight, 1 tucked up (a zipline), and loose together (a ledge: `hang` 1). */
  tuck: number;
  hang: number;
  /** Reduced motion: no breath, layers snap. */
  still: boolean;
}

interface Chain {
  upper: Object3D;
  lower: Object3D;
  end: Object3D;
  side: number;
}

export class HeroPoser {
  private readonly mixed = new Map<Object3D, Quaternion>();
  private readonly life: { name: (typeof LIFE_BONES)[number]; bone: Object3D }[] = [];
  private readonly arms: Chain[] = [];
  private readonly legs: Chain[] = [];
  private readonly turn = new Quaternion();
  private readonly pivot = new Vector3();
  private readonly from = new Vector3();
  private readonly to = new Vector3();
  private readonly parentRotation = new Quaternion();
  private readonly worldTurn = new Quaternion();
  private readonly localTurn = new Quaternion();
  private readonly side = new Vector3();
  private readonly forward = new Vector3();
  private readonly axis = new Vector3();
  private readonly bodyQuat = new Quaternion();
  private clock = 0;
  private breath = 0;
  private hold = 0;
  private holdRight = 0;
  private tuck = 0;
  private hang = 0;

  constructor(model: Object3D) {
    const keep = (bone: Object3D) => {
      if (!this.mixed.has(bone)) this.mixed.set(bone, bone.quaternion.clone());
    };
    for (const name of LIFE_BONES) {
      const bone = model.getObjectByName(name);
      if (!bone) continue;
      this.life.push({ name, bone });
      keep(bone);
    }
    for (const [prefix, side] of [
      ["Left", 1],
      ["Right", -1],
    ] as const) {
      for (const leg of [false, true]) {
        const upper = model.getObjectByName(prefix + (leg ? "UpLeg" : "Arm"));
        const lower = model.getObjectByName(prefix + (leg ? "Leg" : "ForeArm"));
        const end = model.getObjectByName(prefix + (leg ? "Foot" : "Hand"));
        if (!upper || !lower || !end) continue;
        (leg ? this.legs : this.arms).push({ upper, lower, end, side });
        keep(upper);
        keep(lower);
      }
    }
  }

  /** Puts back what the mixer (and the body's own layers) wrote: before the body's update. */
  restore(): void {
    for (const [bone, q] of this.mixed) bone.quaternion.copy(q);
  }

  /** After the body's update: records what it wrote, then lays the poses over it. `frame`: the hero (feet origin, facing +z). */
  apply(dt: number, frame: Object3D, p: HeroPoseInput): void {
    for (const [bone, q] of this.mixed) q.copy(bone.quaternion);
    const k = p.still ? 1 : 1 - Math.exp(-EASE * dt);
    const kb = p.still ? 1 : 1 - Math.exp(-BREATH_EASE * dt);
    this.breath += ((p.still ? 0 : p.breath) - this.breath) * kb;
    this.hold += ((p.hands === "both" ? 1 : 0) - this.hold) * k;
    this.holdRight += ((p.hands === "none" ? 0 : 1) - this.holdRight) * k;
    this.tuck += (p.tuck - this.tuck) * k;
    this.hang += (p.hang - this.hang) * k;
    if (!p.still) this.clock += dt;
    if (this.breath > 0.001) this.breathe(frame);
    if (this.tuck > 0.001 || this.hang > 0.001) this.legPose();
    if (this.holdRight > 0.001) {
      frame.updateWorldMatrix(true, true);
      for (const arm of this.arms) {
        const amount = arm.side < 0 ? this.holdRight : this.hold;
        if (amount < 0.001) {
          // The free hand on a zipline: out a little, relaxed.
          if (arm.side > 0) this.rotate(arm.upper, Z, 0.35 * this.holdRight);
          continue;
        }
        // Reach up first (ClimbRig's guess), so the solve bends the elbow the right way; for a
        // goal in front at the waist, the arm forward and the elbow bent.
        if (p.front) {
          this.rotate(arm.upper, Z, arm.side * -0.15 * amount);
          this.rotate(arm.upper, X, -0.75 * amount);
          this.rotate(arm.lower, X, -0.9 * amount);
        } else {
          this.rotate(arm.upper, Z, arm.side * -0.4 * amount);
          this.rotate(arm.upper, X, -1.9 * amount);
          this.rotate(arm.lower, X, -0.25 * amount);
        }
        arm.upper.updateWorldMatrix(false, true);
        this.solve(arm, arm.side > 0 ? p.left : p.right, amount);
      }
    }
  }

  private rotate(bone: Object3D, axis: Vector3, angle: number): void {
    if (angle === 0) return;
    bone.quaternion.multiply(this.turn.setFromAxisAngle(axis, angle));
  }

  /** CCD on the chain (elbow, then shoulder) toward a world goal, `amount` of the way each round. */
  private solve(chain: Chain, goal: Vector3, amount: number): void {
    for (let iteration = 0; iteration < 6; iteration += 1) {
      for (const joint of [chain.lower, chain.upper]) {
        joint.getWorldPosition(this.pivot);
        chain.end.getWorldPosition(this.from);
        this.from.sub(this.pivot).normalize();
        this.to.copy(goal).sub(this.pivot).normalize();
        this.worldTurn.setFromUnitVectors(this.from, this.to);
        joint.parent!.getWorldQuaternion(this.parentRotation);
        this.localTurn.copy(this.parentRotation).invert().multiply(this.worldTurn).multiply(this.parentRotation);
        this.turn.identity().slerp(this.localTurn, amount);
        joint.quaternion.premultiply(this.turn);
        joint.updateWorldMatrix(false, true);
      }
    }
  }

  /** Legs: thighs forward and knees bent (tuck), or a little bend, together (hang). */
  private legPose(): void {
    for (const leg of this.legs) {
      this.rotate(leg.upper, X, -1.25 * this.tuck - 0.12 * this.hang);
      this.rotate(leg.upper, Z, leg.side * 0.06 * this.hang);
      this.rotate(leg.lower, X, 1.55 * this.tuck + 0.3 * this.hang);
    }
  }

  /** The idle's life (ui/select/idle-life.ts), at `breath` strength. */
  private breathe(frame: Object3D): void {
    const pose = idleLifePose(this.clock, false);
    const w = this.breath;
    frame.getWorldQuaternion(this.bodyQuat);
    this.side.set(1, 0, 0).applyQuaternion(this.bodyQuat);
    this.forward.set(0, 0, 1).applyQuaternion(this.bodyQuat);
    for (const { name, bone } of this.life) {
      switch (name) {
        case "Spine":
          this.turnAbout(bone, this.forward, pose.spineLean * w);
          break;
        case "Spine01":
          this.turnAbout(bone, this.side, pose.spinePitch * w);
          break;
        case "Spine02":
          this.turnAbout(bone, this.side, pose.chestPitch * w);
          break;
        case "neck":
          this.turnAbout(bone, UP, pose.lookTurn * NECK_SHARE * w);
          this.turnAbout(bone, this.side, pose.lookNod * 0.5 * w);
          break;
        case "Head":
          this.turnAbout(bone, UP, pose.lookTurn * (1 - NECK_SHARE) * w);
          this.turnAbout(bone, this.side, pose.lookNod * 0.5 * w);
          break;
      }
    }
  }

  /** Turns `bone` by `angle` about a world axis through its own pivot. */
  private turnAbout(bone: Object3D, worldAxis: Vector3, angle: number): void {
    if (!bone.parent || angle === 0) return;
    bone.parent.getWorldQuaternion(this.parentRotation);
    this.axis.copy(worldAxis).applyQuaternion(this.parentRotation.invert());
    bone.quaternion.premultiply(this.turn.setFromAxisAngle(this.axis, angle));
  }
}
