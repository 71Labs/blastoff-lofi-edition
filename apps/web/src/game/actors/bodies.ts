/**
 * Character bodies. The controller decides the pose; a body plays it.
 * - SkinnedBody: a SkeletonUtils clone of a roster GLB with its own AnimationMixer.
 *   Poses map to one or two actions (carrying = run legs + carry arms) and crossfade.
 * - StandInBody: the loading and failed-load stand-in: a tinted capsule, posed
 *   procedurally (the overhead portrait badge names it).
 *
 * The character you drive gets a procedural layer on top of the pose (setAim): the chest
 * twists toward the aim across the spine bones, and a shot kicks the body back for a moment.
 *
 * Nothing here allocates per frame.
 */
import {
  AnimationMixer,
  CapsuleGeometry,
  Group,
  LoopOnce,
  LoopPingPong,
  LoopRepeat,
  Mesh,
  MeshDepthMaterial,
  MeshLambertMaterial,
  Quaternion,
  Sphere,
  Vector3,
  type AnimationAction,
  type AnimationClip,
  type AnimationActionLoopStyles,
  type Bone,
  type Material,
  type Object3D,
  type SkinnedMesh,
} from "three";
import { boneNumbers, readBones } from "./bones";
import { ClimbRig } from "./climb-rig";
import { SeatRig, type SeatHands } from "./seat-rig";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { damp, type BasePose } from "./anim-logic";
import type { CharacterTemplate, ClipKey } from "./character-clips";
import { DISPLAY_HEIGHT, FIRE_KICK_LEAN, NATIVE_HEIGHT, OVERLAY_WEIGHTS, TIME_SCALES } from "./tuning";
import { ownPaint } from "./yeti";

export type OverlayKind = "scoop" | "hop" | "land";

/** The spine bones of the roster rigs (Meshy), hips up: the aim twist is spread over them. */
const SPINE_BONES = ["Spine", "Spine01", "Spine02"] as const;
const UP = new Vector3(0, 1, 0);

export interface Body {
  /** Added under the actor's group; feet at the origin, facing +Z. */
  readonly root: Object3D;
  /** Top of the body above the feet (m); the overhead marker and carried fuel sit above it. */
  readonly height: number;
  /** Switch pose (crossfading over `fade` seconds) or retune the current one. */
  setPose(pose: BasePose, fade: number, timeScale: number): void;
  /** A short one-shot blended on top of the current pose. */
  playOverlay(kind: OverlayKind): void;
  /**
   * The aiming layer, applied on every update until changed: `twist`
   * turns the chest toward the aim (radians, + is left), `kick` (0..1) is the fire gesture.
   */
  setAim(twist: number, kick: number): void;
  /** The island ladder layer, driven by height so hands stay still while holding a rung. */
  setClimb?(active: boolean, height: number): void;
  /** The island's driving layer: seated, feet on the pedals and hands on the wheel (`instant`: no ease in; `hands`: that car's wheel). */
  setSeat?(active: boolean, instant?: boolean, hands?: SeatHands): void;
  /** Advance animation by `dt` seconds; `time` is the loop clock (for procedural bodies). */
  update(dt: number, time: number): void;
  dispose(): void;
}

/* ------------------------------------------------------------ skinned body */

interface PoseLayer {
  clip: ClipKey;
  loop: AnimationActionLoopStyles;
  /** Follows the pose time scale (legs); other layers play at 1x. */
  scaled: boolean;
}

const LOOP_REPEAT = { loop: LoopRepeat, scaled: true } as const;

/** Poses to action layers. Falls back to plain clips when a layer clip is missing. */
const POSE_LAYERS: Record<BasePose, PoseLayer[]> = {
  idle: [{ clip: "idle", ...LOOP_REPEAT }],
  run: [{ clip: "run", ...LOOP_REPEAT }],
  carryIdle: [
    { clip: "idleLegs", ...LOOP_REPEAT },
    { clip: "carryArms", loop: LoopRepeat, scaled: false },
  ],
  carryRun: [
    { clip: "runLegs", ...LOOP_REPEAT },
    { clip: "carryArms", loop: LoopRepeat, scaled: false },
  ],
  deposit: [{ clip: "deposit", ...LOOP_REPEAT }],
  hit: [{ clip: "hit", loop: LoopOnce, scaled: true }],
  fall: [{ clip: "fall", loop: LoopOnce, scaled: true }],
  victory: [{ clip: "victory", loop: LoopPingPong, scaled: true }],
  defeat: [{ clip: "defeat", loop: LoopOnce, scaled: true }],
  jumpRise: [{ clip: "jumpRise", loop: LoopOnce, scaled: true }],
  jumpFall: [{ clip: "jumpFall", loop: LoopOnce, scaled: true }],
};

/** Layers whose phase carries over when swapping between the plain and the carrying pose. */
const PHASE_PARTNER: Partial<Record<ClipKey, ClipKey>> = {
  run: "runLegs",
  runLegs: "run",
  idle: "idleLegs",
  idleLegs: "idle",
};

const MAX_LAYERS = 2;

export class SkinnedBody implements Body {
  readonly root: Group;
  readonly height = DISPLAY_HEIGHT;
  private readonly model: Object3D;
  private readonly climbRig: ClimbRig;
  private readonly seatRig: SeatRig;
  private readonly mixer: AnimationMixer;
  private readonly actions = new Map<ClipKey, AnimationAction>();
  private readonly current: (AnimationAction | null)[] = [null, null];
  private readonly currentScaled: boolean[] = [false, false];
  private readonly next: (AnimationAction | null)[] = [null, null];
  private readonly nextScaled: boolean[] = [false, false];
  private pose: BasePose | null = null;
  private overlay: AnimationAction | null = null;
  private overlayLeft = 0;
  /** 0..1, spreads loop phases so a crew doesn't move in lockstep. */
  private readonly phase: number;
  /** The spine bones found in this rig, and what the mixer last wrote to each (see update). */
  private readonly spine: Object3D[] = [];
  private readonly spineRest: Quaternion[] = [];
  /** Materials made for this body alone (they hold its bones). */
  private readonly own: Material[] = [];
  private readonly twistStep = new Quaternion();
  private twist = 0;
  private kick = 0;

  constructor(
    scene: Object3D,
    private readonly template: CharacterTemplate,
    phaseSeed: number,
    castShadow: boolean,
  ) {
    this.phase = (phaseSeed * 0.618034) % 1;
    this.model = cloneSkinned(scene);
    this.model.position.y = template.footOffset;
    this.model.traverse((object) => {
      const mesh = object as SkinnedMesh;
      if (!mesh.isMesh) return;
      // Bind-pose bounds don't cover a knocked-down pose at 2x scale; six actors are
      // always on screen anyway.
      mesh.frustumCulled = false;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = castShadow;
      // (Or three measures it from every skinned vertex, for nothing: it's never culled.)
      mesh.boundingSphere = new Sphere(new Vector3(0, NATIVE_HEIGHT / 2, 0), NATIVE_HEIGHT);
      const paint = mesh.isSkinnedMesh ? ownPaint(mesh.material as Material) : null;
      if (!paint) return;
      const bones = boneNumbers(mesh.skeleton);
      readBones(paint, bones);
      mesh.material = paint;
      this.own.push(paint);
      const outline = mesh.geometry.userData.outline as number | undefined;
      if (!castShadow || !outline) return;
      // The map keeps what's nearest the sun, and the outline (not pushed out here) has exactly those faces.
      const depth = new MeshDepthMaterial();
      readBones(depth, bones);
      mesh.customDepthMaterial = depth;
      this.own.push(depth);
      mesh.onBeforeShadow = () => mesh.geometry.setDrawRange(outline, Infinity);
      mesh.onAfterShadow = () => mesh.geometry.setDrawRange(0, Infinity);
    });
    // Nothing reads a bone's Euler angles, and keeping them in step is most of what a pose costs.
    this.model.traverse((object) => {
      if ((object as Bone).isBone) object.quaternion._onChange(() => {});
    });
    this.root = new Group();
    this.root.name = "actor-body";
    this.root.scale.setScalar(template.scale);
    this.root.add(this.model);
    this.mixer = new AnimationMixer(this.model);
    this.climbRig = new ClimbRig(this.model, DISPLAY_HEIGHT / template.scale, template.footOffset);
    this.seatRig = new SeatRig(this.model, DISPLAY_HEIGHT / template.scale, template.footOffset);
    for (const name of SPINE_BONES) {
      const bone = this.model.getObjectByName(name);
      if (!bone) continue;
      this.spine.push(bone);
      this.spineRest.push(bone.quaternion.clone());
    }
  }

  /** The cloned model, for material swaps. */
  get modelRoot(): Object3D {
    return this.model;
  }

  setPose(pose: BasePose, fade: number, timeScale: number): void {
    if (pose === this.pose) {
      for (let i = 0; i < MAX_LAYERS; i += 1) {
        const action = this.current[i];
        if (action && this.currentScaled[i]) action.setEffectiveTimeScale(timeScale);
      }
      return;
    }
    this.pose = pose;
    // Impacts cut any pickup scoop or hop short.
    if ((pose === "hit" || pose === "fall") && this.overlay) {
      this.overlay.fadeOut(0.06);
      this.overlay = null;
    }
    const layers = POSE_LAYERS[pose];
    let count = 0;
    for (const layer of layers) {
      const action = this.action(layer.clip, layer.loop) ?? this.fallbackAction(layer.clip);
      if (!action || count >= MAX_LAYERS) continue;
      this.next[count] = action;
      this.nextScaled[count] = layer.scaled;
      count += 1;
    }
    for (let i = count; i < MAX_LAYERS; i += 1) this.next[i] = null;

    // Fade out what is no longer needed.
    for (let i = 0; i < MAX_LAYERS; i += 1) {
      const old = this.current[i];
      if (old && !this.next.includes(old)) {
        if (fade > 0) old.fadeOut(fade);
        else old.stop();
      }
    }
    // Start what is new, keeping the stride phase when run swaps with run legs.
    for (let i = 0; i < count; i += 1) {
      const action = this.next[i]!;
      const scaled = this.nextScaled[i]!;
      if (this.current.includes(action)) {
        action.setEffectiveTimeScale(scaled ? timeScale : 1);
        continue;
      }
      const partnerTime = this.partnerTime(action);
      action.reset();
      action.setEffectiveWeight(1);
      action.setEffectiveTimeScale(scaled ? timeScale : 1);
      const clip = action.getClip();
      if (partnerTime !== null) action.time = partnerTime % clip.duration;
      else if (action.loop === LoopRepeat) action.time = this.phase * clip.duration;
      if (fade > 0) action.fadeIn(fade);
      action.play();
    }
    for (let i = 0; i < MAX_LAYERS; i += 1) {
      this.current[i] = this.next[i]!;
      this.currentScaled[i] = this.nextScaled[i]!;
    }
  }

  playOverlay(kind: OverlayKind): void {
    const action = this.action(kind, LoopOnce);
    if (!action) return;
    if (this.overlay && this.overlay !== action) this.overlay.fadeOut(0.08);
    action.reset();
    action.setEffectiveTimeScale(kind === "scoop" ? TIME_SCALES.scoop : kind === "hop" ? TIME_SCALES.hop : TIME_SCALES.land);
    action.setEffectiveWeight(OVERLAY_WEIGHTS[kind]);
    action.fadeIn(0.08);
    action.play();
    this.overlay = action;
    this.overlayLeft = action.getClip().duration / Math.max(0.01, action.getEffectiveTimeScale());
  }

  setAim(twist: number, kick: number): void {
    this.twist = Number.isFinite(twist) ? twist : 0;
    this.kick = Number.isFinite(kick) ? kick : 0;
  }

  setClimb(active: boolean, height: number): void {
    this.climbRig.set(active, height);
  }

  setSeat(active: boolean, instant = false, hands?: SeatHands): void {
    this.seatRig.set(active, instant, hands);
  }

  update(dt: number): void {
    if (this.overlay) {
      this.overlayLeft -= dt;
      if (this.overlayLeft <= 0.12) {
        this.overlay.fadeOut(0.12);
        this.overlay = null;
      }
    }
    // Put back what the mixer wrote last frame before it writes again: a bone no playing
    // clip animates would otherwise keep adding the twist every frame.
    for (let i = 0; i < this.spine.length; i += 1) this.spine[i]!.quaternion.copy(this.spineRest[i]!);
    // The procedural layers go back in the reverse of the order they go on.
    this.seatRig.restore();
    this.climbRig.restore();
    this.mixer.update(dt);
    this.climbRig.apply(dt);
    this.seatRig.apply(dt);
    // Twist about each spine bone's own axis (bones point along +Y, up the spine), a share each.
    const share = this.spine.length > 0 ? this.twist / this.spine.length : 0;
    if (share !== 0) this.twistStep.setFromAxisAngle(UP, share);
    for (let i = 0; i < this.spine.length; i += 1) {
      const bone = this.spine[i]!;
      this.spineRest[i]!.copy(bone.quaternion);
      if (share !== 0) bone.quaternion.multiply(this.twistStep);
    }
    // The fire gesture: a quick lean back from the feet.
    this.root.rotation.x = -this.kick * FIRE_KICK_LEAN;
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model);
    this.model.traverse((object) => {
      const skinned = object as SkinnedMesh;
      if (skinned.isSkinnedMesh) skinned.skeleton.dispose();
    });
    for (const material of this.own) material.dispose();
    this.root.remove(this.model);
  }

  private action(key: ClipKey, loop: AnimationActionLoopStyles): AnimationAction | null {
    const cached = this.actions.get(key);
    if (cached) return cached;
    const clip: AnimationClip | undefined = this.template.clips[key];
    if (!clip) return null;
    const action = this.mixer.clipAction(clip);
    action.setLoop(loop, Infinity);
    action.clampWhenFinished = loop === LoopOnce;
    this.actions.set(key, action);
    return action;
  }

  /** Missing masked layers fall back to the whole clip they came from. */
  private fallbackAction(key: ClipKey): AnimationAction | null {
    if (key === "runLegs") return this.action("run", LoopRepeat);
    if (key === "idleLegs") return this.action("idle", LoopRepeat);
    if (key === "deposit" || key === "victory") return this.action("idle", LoopRepeat);
    if (key === "jumpRise" || key === "jumpFall") return this.action("idle", LoopRepeat);
    return null;
  }

  private partnerTime(action: AnimationAction): number | null {
    const key = this.keyOf(action);
    const partnerKey = key ? PHASE_PARTNER[key] : undefined;
    if (!partnerKey) return null;
    const partner = this.actions.get(partnerKey);
    return partner && this.current.includes(partner) ? partner.time : null;
  }

  private keyOf(action: AnimationAction): ClipKey | null {
    for (const [key, candidate] of this.actions) if (candidate === action) return key;
    return null;
  }
}

/* ---------------------------------------------------------- stand-in body */

const CAPSULE_RADIUS = 0.46;
let capsuleGeometry: CapsuleGeometry | null = null;
let capsuleUsers = 0;

/**
 * A tinted capsule (the overhead portrait badge names it). Posed procedurally: bob while
 * running, recoil on a hit, lie back when knocked down, hop on a win.
 */
export class StandInBody implements Body {
  readonly root: Group;
  readonly height = DISPLAY_HEIGHT;
  private readonly pivot: Group;
  private readonly material: MeshLambertMaterial;
  private pose: BasePose = "idle";
  private poseTime = 0;
  private timeScale = 1;
  private lean = 0;
  private tilt = 0;
  private squash = 1;
  private hopLeft = 0;
  private twist = 0;
  private kick = 0;

  constructor(color: string, castShadow: boolean) {
    capsuleGeometry ??= new CapsuleGeometry(CAPSULE_RADIUS, DISPLAY_HEIGHT - CAPSULE_RADIUS * 2, 6, 14);
    capsuleUsers += 1;
    this.root = new Group();
    this.root.name = "actor-stand-in";
    this.pivot = new Group();
    this.root.add(this.pivot);
    this.material = new MeshLambertMaterial({ color });
    const body = new Mesh(capsuleGeometry, this.material);
    body.position.y = DISPLAY_HEIGHT / 2;
    body.castShadow = castShadow;
    this.pivot.add(body);
  }

  setPose(pose: BasePose, _fade: number, timeScale: number): void {
    this.timeScale = timeScale;
    if (pose === this.pose) return;
    this.pose = pose;
    this.poseTime = 0;
  }

  playOverlay(kind: OverlayKind): void {
    if (kind === "hop") this.hopLeft = 0.44;
    else this.squash = 0.82;
  }

  setAim(twist: number, kick: number): void {
    this.twist = Number.isFinite(twist) ? twist : 0;
    this.kick = Number.isFinite(kick) ? kick : 0;
  }

  update(dt: number, time: number): void {
    this.poseTime += dt;
    let lean = 0;
    let tilt = 0;
    let lift = 0;
    let squash = 1;
    switch (this.pose) {
      case "run":
      case "carryRun":
        lean = 0.18;
        lift = Math.abs(Math.sin(time * 9 * this.timeScale)) * 0.14;
        break;
      case "deposit":
        lean = 0.35 + Math.sin(this.poseTime * 6) * 0.12;
        break;
      case "hit":
        tilt = -0.35 * Math.max(0, 1 - this.poseTime * 2);
        squash = 0.9;
        break;
      case "fall":
        tilt = -Math.PI / 2 * Math.min(1, this.poseTime / 0.35);
        break;
      case "victory":
        lift = Math.abs(Math.sin(this.poseTime * 5)) * 0.5;
        break;
      case "defeat":
        lean = 0.4;
        squash = 0.92;
        break;
      case "jumpRise":
        squash = 1.08;
        break;
      case "jumpFall":
        lean = 0.1;
        break;
      default:
        squash = 1 + Math.sin(time * 2.4) * 0.015;
        break;
    }
    this.lean = damp(this.lean, lean, 12, dt);
    // Lying down is instant enough; getting up eases.
    this.tilt = damp(this.tilt, tilt, this.pose === "fall" ? 20 : 8, dt);
    this.squash = damp(this.squash, squash, 14, dt);
    if (this.hopLeft > 0) {
      this.hopLeft = Math.max(0, this.hopLeft - dt);
      lift += Math.sin((Math.PI * this.hopLeft) / 0.44) * 0.35;
    }
    this.pivot.position.y = lift;
    // The capsule is round: half the aim twist reads as a turn without spinning it.
    this.pivot.rotation.set(this.lean + this.tilt - this.kick * FIRE_KICK_LEAN * 2, this.twist * 0.5, 0);
    this.pivot.scale.set(1, this.squash, 1);
  }

  dispose(): void {
    this.material.dispose();
    capsuleUsers -= 1;
    if (capsuleUsers <= 0) {
      capsuleGeometry?.dispose();
      capsuleGeometry = null;
      capsuleUsers = 0;
    }
  }
}
