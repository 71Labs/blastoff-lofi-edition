/**
 * One battle agent on screen. Reads its ActorFrame every frame (never React state),
 * decides the pose, places the body (fan-out offset, knockdown fall, ramp hop, pop-in)
 * and turns it smoothly. The Actors runtime calls update() for all six in one useFrame.
 *
 * The character you drive (ActorFrame.controlled) stands like a
 * third-person shooter's: it faces its aim, its chest twists toward it while it runs,
 * it back-pedals away from it (combatStance), plays the jump poses from its height above
 * the ground with a landing crouch, and kicks back on each shot. It gets no ramp hop.
 */
import { Group, type Camera } from "three";
import type { ActorFrame, TeamId, WorldVec3 } from "../contracts";
import { KNOCKED_SECONDS } from "../session";
import { ARENA_LAYOUT } from "@lofi/game-core";
import {
  FALL_PATHS,
  aimTwist,
  airPhase,
  chooseBasePose,
  combatStance,
  damp,
  dampAngle,
  easeOffset,
  fadeFor,
  fallFacing,
  fallPosition,
  fallScale,
  fireKick,
  hopOffset,
  isClimbStart,
  popScale,
  poseTimeScale,
  stabilizePose,
  type AirPhase,
  type BasePose,
  type FallPath,
  type PoseInput,
  type Stance,
} from "./anim-logic";
import type { Body } from "./bodies";
import {
  AIM_TURN_RATE,
  DISPLAY_HEIGHT,
  FAN_MAX_SPEED,
  FAN_RATE,
  HOP_COOLDOWN,
  LAND_MIN_AIR,
  LEVEL_SPEED,
  TURN_RATE,
} from "./tuning";

/** Per-frame inputs shared by every actor. Filled in place by the runtime. */
export interface FrameContext {
  /** Loop clock (s). Stops while paused, so animation freezes with the battle. */
  time: number;
  /** Clock delta since the previous frame, clamped to 0.1 s. */
  dt: number;
  finished: boolean;
  reducedMotion: boolean;
  cameraX: number;
  cameraZ: number;
  /** Camera right vector on the ground plane (unit), for rows that read left to right. */
  rightX: number;
  rightZ: number;
  cameraY: number;
  /** CSS pixels one metre covers one metre from the camera: viewport height / (2 tan(fov / 2)); 0 if unknown. */
  viewScale: number;
  /** The camera as last drawn (for screen-space layout of the overhead badges); null if unknown. */
  camera: Camera | null;
  /** Canvas size in CSS pixels; 0 if unknown. */
  viewWidth: number;
  viewHeight: number;
}

const GROUND_Y = ARENA_LAYOUT.groundY;
const UPPER_Y = ARENA_LAYOUT.upperY;
const FAR_PAST = -1e6;

export class ActorController {
  readonly index: number;
  readonly team: TeamId;
  /** Placed at the display position with the display yaw; the body hangs under it. */
  readonly group = new Group();

  /* Published for overlays, fuel and VFX (read after update). */
  visible = false;
  /** Uniform body scale (pop-in, shrinking into the pit). */
  scale = 1;
  /** World Y of the floor under the feet: the drawn Y without the ramp hop. */
  groundY = 0;
  headY = 0;
  /**
   * World Y of the top of what floats over the head: the head itself until the overlays
   * place the portrait badge, then the badge's top. The carried fuel row stacks on it.
   */
  stackTop = 0;
  /**
   * World offset of the portrait badge from the head, set by the overlays when crowded
   * badges spread into a row; the carried row and its count badge follow it.
   */
  stackShiftX = 0;
  stackShiftZ = 0;
  carrying = 0;
  /** Shimmer: spawn protection or the rest of the knockdown recovery (both can't be pulsed). */
  shielded = false;
  ringVisible = false;
  /** Ring decal orientation: heading and slope (radians, positive = climbing forward). */
  ringYaw = 0;
  ringSlope = 0;
  /** The player drives this one (its marker), and the world yaw it aims along. */
  controlled = false;
  aimYaw = 0;

  private body: Body | null = null;
  private pose: BasePose | null = null;
  private initialized = false;
  private yaw = 0;
  /** Fan-out offset (metres) from the gameplay position. */
  private readonly offset = { x: 0, z: 0 };
  private prevY = 0;
  private prevVy = 0;
  private hopAt = FAR_PAST;
  private popAt = FAR_PAST;
  private lastTime = 0;
  /** The loop clock moved on the last update (false while the intro is held or paused). */
  private running = false;
  private wasKnocked = false;
  private wasRecovering = false;
  private knockedAt = FAR_PAST;
  private recoveringAt = FAR_PAST;
  private fallPath: FallPath | null = null;
  private readonly fallFrom: WorldVec3 = { x: 0, y: 0, z: 0 };
  private readonly fallAt: WorldVec3 = { x: 0, y: 0, z: 0 };
  private pendingPickup = false;
  /** Last time the raw pose was not idle (for stabilizePose). */
  private activeAt = FAR_PAST;
  /* The character you drive. */
  private readonly stance: Stance = { bodyYaw: 0, twist: 0, reverse: false };
  private twist = 0;
  private prevHeight = 0;
  private air: AirPhase | null = null;
  private airAt = FAR_PAST;
  private wasFiring = false;
  private shotAt = FAR_PAST;
  private readonly poseInput: PoseInput = {
    motion: "idle",
    carrying: 0,
    stunned: false,
    knocked: false,
    recovering: false,
    recoveringFor: 0,
    finished: false,
  };

  constructor(index: number) {
    this.index = index;
    this.team = index < 3 ? 0 : 1;
    this.group.name = `actor-${this.team}-${index % 3}`;
    this.group.visible = false;
  }

  /**
   * Mount a body. `animateIn` pops it in (a model replacing its loading stand-in). The pop
   * runs on the loop clock, so with the clock stopped the body swaps in at full size
   * instead of holding the pop's first frame (a dot) until the clock starts.
   */
  attach(body: Body, animateIn: boolean): void {
    if (this.body === body) return;
    if (this.body) this.group.remove(this.body.root);
    this.body = body;
    this.group.add(body.root);
    this.pose = null;
    if (animateIn && this.running) this.popAt = this.lastTime;
  }

  detach(body: Body): void {
    if (this.body !== body) return;
    this.group.remove(body.root);
    this.body = null;
    this.pose = null;
  }

  requestPickup(): void {
    this.pendingPickup = true;
  }

  /** Forget per-battle state (a new battle reuses the controller). */
  reset(): void {
    this.initialized = false;
    this.pose = null;
    this.offset.x = 0;
    this.offset.z = 0;
    this.prevVy = 0;
    this.hopAt = FAR_PAST;
    this.popAt = FAR_PAST;
    this.running = false;
    this.wasKnocked = false;
    this.wasRecovering = false;
    this.knockedAt = FAR_PAST;
    this.recoveringAt = FAR_PAST;
    this.fallPath = null;
    this.pendingPickup = false;
    this.activeAt = FAR_PAST;
    this.ringSlope = 0;
    this.stance.reverse = false;
    this.twist = 0;
    this.prevHeight = 0;
    this.air = null;
    this.airAt = FAR_PAST;
    this.wasFiring = false;
    this.shotAt = FAR_PAST;
    this.controlled = false;
  }

  hide(): void {
    this.visible = false;
    this.ringVisible = false;
    this.shielded = false;
    this.carrying = 0;
    this.controlled = false;
    this.group.visible = false;
  }

  update(ctx: FrameContext, actor: ActorFrame, targetOffsetX: number, targetOffsetZ: number): void {
    const { time, dt, finished } = ctx;
    this.lastTime = time;
    this.running = dt > 0;
    if (!this.initialized) {
      this.initialized = true;
      this.yaw = actor.facing;
      this.prevY = actor.position.y;
      this.ringYaw = actor.facing;
    }

    // Edges on the sim flags. The sim's counters freeze when it finishes, so ignore them then.
    const knocked = actor.knocked && !finished;
    const recovering = actor.recovering && !finished;
    if (knocked && !this.wasKnocked) {
      this.knockedAt = time;
      this.fallPath = FALL_PATHS.get(actor.node) ?? null;
      // The fall starts where the victim was drawn: knockedFrom is the last node it reached,
      // metres back along the deck or up the ramp it was on, so starting there would first
      // snap it back to that node.
      const drawn = this.group.position;
      const from = this.visible && !this.wasRecovering ? drawn : (actor.knockedFrom ?? this.fallPath?.from ?? actor.position);
      this.fallFrom.x = from.x;
      this.fallFrom.y = from.y;
      this.fallFrom.z = from.z;
    }
    // Get up and pop in when the fall ends, even without a recovering phase (a kit's
    // recovery can be shorter than the fall).
    if ((recovering && !this.wasRecovering) || (!knocked && this.wasKnocked)) this.recoveringAt = time;
    this.wasKnocked = knocked;
    this.wasRecovering = recovering;
    const falling = knocked && this.fallPath !== null;

    // The character you drive: the stance toward the aim, the jump, the shot.
    const controlled = actor.controlled && !finished;
    const air = controlled && !knocked ? airPhase(actor.height, this.prevHeight, this.air) : null;
    this.air = air;
    if (air && this.prevHeight <= 0) this.airAt = time;
    const landed = !air && this.prevHeight > 0 && time - this.airAt >= LAND_MIN_AIR && !knocked;
    this.prevHeight = air ? actor.height : 0;
    const firing = controlled && actor.firing;
    if (firing && !this.wasFiring) this.shotAt = time;
    this.wasFiring = firing;
    if (controlled) combatStance(actor.facing, actor.aimYaw, actor.speed, this.stance.reverse, this.stance);
    else this.stance.reverse = false;

    // Pose (the input object is reused: no per-frame allocation).
    const input = this.poseInput;
    input.motion = actor.motion;
    input.carrying = actor.carrying;
    input.stunned = actor.stunned;
    input.knocked = knocked;
    input.recovering = recovering;
    input.recoveringFor = time - this.recoveringAt;
    input.finished = finished;
    input.air = air;
    const raw = chooseBasePose(input);
    if (raw !== "idle" && raw !== "carryIdle") this.activeAt = time;
    const pose = finished ? raw : stabilizePose(this.pose, raw, time - this.activeAt);
    const body = this.body;
    if (body) {
      // Back-pedalling runs the legs backwards.
      const backwards = this.stance.reverse && (pose === "run" || pose === "carryRun");
      body.setPose(pose, fadeFor(this.pose, pose), poseTimeScale(pose, actor.speed) * (backwards ? -1 : 1));
      this.pose = pose;
      if (this.pendingPickup && !knocked) body.playOverlay("scoop");
      else if (landed) body.playOverlay("land");
    }
    this.pendingPickup = false;

    // Fan-out eases in and out at a capped speed; a falling actor drops it. With the clock
    // stopped (the held intro, a pause) nothing can ease, so it's applied at once: teammates
    // stacked on their spawn node show as three bodies, not one.
    const fanTarget = falling ? 0 : 1;
    if (dt > 0) {
      easeOffset(this.offset, targetOffsetX * fanTarget, targetOffsetZ * fanTarget, FAN_RATE, FAN_MAX_SPEED, dt);
    } else {
      this.offset.x = targetOffsetX * fanTarget;
      this.offset.z = targetOffsetZ * fanTarget;
    }

    // Vertical speed: a hop when an agent steps onto a ramp or off the deck.
    const vy = dt > 0 ? (actor.position.y - this.prevY) / dt : this.prevVy;
    // The character you drive jumps for real: no procedural hop on top.
    const steady = !knocked && !recovering && !finished && actor.speed > 0 && !controlled;
    if (steady && dt > 0 && isClimbStart(this.prevVy, vy) && time - this.hopAt > HOP_COOLDOWN) {
      this.hopAt = time;
      body?.playOverlay("hop");
    }
    if (dt > 0) this.prevVy = vy;
    this.prevY = actor.position.y;

    // Position and scale.
    let scale = 1;
    let x: number;
    let y: number;
    let z: number;
    let groundY: number;
    if (falling) {
      const t = time - this.knockedAt;
      fallPosition(t, KNOCKED_SECONDS, this.fallFrom, this.fallPath!, this.fallAt);
      x = this.fallAt.x;
      y = this.fallAt.y;
      z = this.fallAt.z;
      groundY = y;
      scale = fallScale(t, KNOCKED_SECONDS);
    } else {
      x = actor.position.x + this.offset.x;
      groundY = actor.position.y;
      y = groundY + (ctx.reducedMotion ? 0 : hopOffset(time - this.hopAt));
      z = actor.position.z + this.offset.z;
    }
    if (!knocked) scale *= popScale(time - this.recoveringAt);
    scale *= popScale(time - this.popAt);

    // Facing: backwards off the deck when knocked, at the camera for the end pose, toward
    // the aim for the character you drive, otherwise along the path.
    if (falling) {
      this.yaw = dampAngle(this.yaw, fallFacing(this.fallFrom, this.fallPath!), 25, dt);
    } else if (pose === "victory" || pose === "defeat") {
      this.yaw = dampAngle(this.yaw, Math.atan2(ctx.cameraX - x, ctx.cameraZ - z), TURN_RATE * 0.5, dt);
    } else if (controlled && !knocked && !recovering && !actor.stunned) {
      this.yaw = dampAngle(this.yaw, this.stance.bodyYaw, AIM_TURN_RATE, dt);
    } else if (actor.speed > 0) {
      this.yaw = dampAngle(this.yaw, actor.facing, TURN_RATE, dt);
    }

    this.group.position.set(x, y, z);
    this.group.rotation.set(0, this.yaw, 0);
    this.group.scale.setScalar(Math.max(1e-3, scale));
    this.visible = scale > 0.02;
    this.group.visible = this.visible;
    // The chest turns the rest of the way to the aim (from the body as drawn, so it stays on
    // target while the legs are still turning); a shot kicks it back.
    const aiming = controlled && !knocked && !recovering && !actor.stunned;
    const twistTarget = aiming ? aimTwist(this.yaw, actor.aimYaw) : 0;
    this.twist = dt > 0 ? damp(this.twist, twistTarget, 18, dt) : twistTarget;
    body?.setAim(this.twist, controlled ? fireKick(time - this.shotAt) : 0);
    // Frozen (the Freeze ability): the body holds its pose inside the ice; time stands still for it.
    body?.update(actor.frozen ? 0 : dt, time);

    // Published state.
    this.scale = scale;
    this.groundY = groundY;
    this.headY = y + (body?.height ?? DISPLAY_HEIGHT) * scale;
    this.stackTop = this.headY;
    this.stackShiftX = 0;
    this.stackShiftZ = 0;
    this.carrying = knocked ? 0 : actor.carrying;
    this.shielded = !knocked && !finished && (actor.protected || recovering);
    this.ringVisible = this.visible && !falling;
    this.controlled = actor.controlled;
    this.aimYaw = actor.aimYaw;
    if (actor.speed > 0) this.ringYaw = actor.facing;
    const onFlat = Math.abs(actor.position.y - GROUND_Y) < 0.05 || Math.abs(actor.position.y - UPPER_Y) < 0.05;
    const slopeTarget = onFlat ? 0 : actor.speed > 0 && Math.abs(vy) > LEVEL_SPEED ? Math.atan2(vy, actor.speed) : this.ringSlope;
    this.ringSlope = damp(this.ringSlope, slopeTarget, 12, dt);
  }
}
