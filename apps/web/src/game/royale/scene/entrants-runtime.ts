/**
 * Every entrant on the island, outside React: one view per entrant (a roster rig clone with
 * its own mixer, or a capsule stand-in while the rig loads or if it fails), posed from the sim
 * once per frame (RoyaleEntrants calls update from a single useFrame).
 *
 * - Position: drawn between the body's last two ticks (royale-logic interpolateBody).
 * - Facing: a glider faces its glide; on the ground the shooter's stance from 3v3 manual
 *   control (actors/anim-logic combatStance): legs follow the run, the chest twists to the aim,
 *   back-pedalling past 115°. Your aim is the controller's yaw, so your body keeps up with the mouse.
 * - Pose: royale-logic royalePose → the battle's clips (characterTemplate): a fall in
 *   the air holds the jump's hang, Fly holds its peak, the knockdown plays, then the body
 *   shrinks away. A shot kicks the upper body back (fireKick); landings crouch.
 * - A body out of view or past the tier's view distance isn't drawn and its mixer waits; mixers
 *   further than 20 m step every other frame, past 45 m every third; guns get simpler too.
 * - Guns (held-gun.ts): the class in hand at its rarity, pointed along the aim, its reload, bolt and
 *   switch drawn between ticks. `muzzle` and `eject` give the effects where a shot and its case leave.
 * - Falling from the rocket: belly to the wind, arms out; head first in a dive; upright to land.
 *   Knocked out, a yeti is thrown the way it was hit and tumbles.
 * - Climbing: an idle-based procedural rig reaches alternating hands and feet by rung height,
 *   holds still on a rung and reverses on descent, with a smooth step over the top.
 * - Driving: sat in the car as it's drawn this frame (VehiclesRuntime.seat), facing and leaning
 *   with it, drawn at its kind's driver scale so the head clears the roof and shows in the
 *   windows (VehiclesRuntime.driver), on the idle with the seat layer (actors/seat-rig.ts: feet
 *   on the pedals, hands on that car's wheel); the rifle is put away and the car's shadow stands
 *   in for the body's.
 * - Swimming: the run clip slowed to a stroke (a slow tread when still), the body sunk and
 *   tipped forward round the waterline so the head and shoulders ride on the surface, facing
 *   where it swims. Bodies in the water (swimming or wading) get a soft foam ring at the
 *   waterline, stretched into a wake behind a swimmer on the move (one instanced draw).
 * - A blob shadow under each body (one instanced draw), sized by its height over the ground,
 *   so a glider sees where it will land.
 *
 * `display` publishes where each body is drawn, for the camera and the effects.
 *
 * Owner: Royale client.
 */
import type { GunKit } from "./gun-kit";
import { HeldGun, type GunDetail, type GunMotion } from "./held-gun";
import { RifleHold } from "./rifle-hold";
import { royale } from "@lofi/game-core";
import {
  CircleGeometry,
  Color,
  DynamicDrawUsage,
  Frustum,
  Group,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  Sphere,
  Vector3,
  type Camera,
  type Object3D,
  type Texture,
} from "three";
import type { CharacterId, QualityTier } from "../../contracts";
import { combatStance, dampAngle, fadeFor, fireKick, poseTimeScale, stabilizePose, type BasePose, type Stance } from "../../actors/anim-logic";
import { SkinnedBody, StandInBody, type Body } from "../../actors/bodies";
import type { CharacterTemplate } from "../../actors/character-clips";
import { yetiScene } from "../../actors/yeti";
import type { Dress } from "../../look/look-store";
import { blobTexture } from "../../scene/blob";
import { AIM_TURN_RATE, CHEST_HEIGHT, LAND_MIN_AIR, TURN_RATE } from "../../actors/tuning";
import { getCharacter } from "../../data/roster";
import type { RoyaleLoop } from "../session/royale-loop";
import { interpolateBody, knockoutScale, royalePose, tickSpeed, yawFromRoyaleAim, type RoyalePose } from "../session/royale-logic";
import type { VehiclesRuntime } from "./vehicles-runtime";
import { PAINT_2D, paintedTexture } from "@/game/canvas-2d";

/** Bodies further than this from the camera (m) aren't drawn, per tier. */
export const VIEW_DISTANCE: Record<QualityTier, number> = { low: 85, medium: 110, high: 150 };
/** How much of a gun is drawn by its distance (m): every part, one lighter piece, then its outline. Yours is always whole. */
const GUN_FULL: Record<QualityTier, number> = { low: 5, medium: 8, high: 14 };
const GUN_MID: Record<QualityTier, number> = { low: 18, medium: 28, high: 45 };
/** Mixer update rates by distance (m): every frame within NEAR, every other within MID, else every third. */
const MIXER_NEAR = 20;
const MIXER_MID = 45;
/** A body waiting off-screen catches up at most this much animation at once (s). */
const MAX_MIXER_DEBT = 0.4;
/** Falling from the rocket: belly to the wind, head down in a dive, and nearly upright as it brakes (radians, about its middle). */
const FALL_LEAN = 1.18;
const DIVE_LEAN = 2.35;
const BRAKE_LEAN = 0.2;
/** Its middle (m), and how quickly it tips over (per second). */
const FALL_PIVOT = 1.05;
const FALL_RATE = 4.5;
/** The sink of a plain fall and of a full dive (m/s); it brakes under this height (m). */
const FALL_SINK = 5;
const DIVE_SINK = 10.5;
const BRAKE_HEIGHT = 11;
/** Forward lean while flying (radians, from the feet). */
const FLY_LEAN = 0.18;
const SHADOW_RADIUS = 0.75;
/** Swimming: the body sinks this much further than the sim's swim depth (m) and tips forward this far (radians), round the waterline. */
const SWIM_SINK = 0.22;
const SWIM_LEAN = 0.35;
/** How fast the body tips into and out of the swim (per second). */
const SWIM_BLEND_RATE = 9;
/** The run clip's speed while swimming: a stroke on the move, a slow tread when still. */
const SWIM_STROKE_SCALE = 0.55;
const SWIM_TREAD_SCALE = 0.28;
/** A slight lean back off the ladder while the hands hold its rails (radians). */
const CLIMB_LEAN = -0.08;
/** The foam ring at the waterline (m): its radius, and the wake's stretch behind a moving swimmer. */
const WAKE_RADIUS = 0.95;
const WAKE_STRETCH = 0.75;

export interface EntrantDisplay {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  visible: Uint8Array;
}

const MM = 0.001;

class EntrantView {
  readonly group = new Group();
  /** group -> lift -> lean -> drop -> body: lift and drop put the lean's pivot at the waterline while swimming (0 otherwise). */
  readonly lift = new Group();
  readonly lean = new Group();
  readonly drop = new Group();
  weapon: HeldGun | null = null;
  body: Body | null = null;
  skinned = false;
  pose: BasePose | null = null;
  royalePose: RoyalePose = "glide";
  calmSince = 0;
  facing = 0;
  readonly stance: Stance = { bodyYaw: 0, twist: 0, reverse: false };
  mixerDebt = 0;
  airborneSince = -1;
  outAt = -1;
  inView = false;
  /** 0 on its feet, 1 swimming (eased between). */
  swimBlend = 0;
  /** Its gun raised from low ready to level, 0..1 (aimed in, or just fired; eased). */
  raise = 0;
  /** Its aim up from level (radians), and when it last shot (its last shot says, for a rival). */
  pitch = 0;
  pitchAt = Number.NEGATIVE_INFINITY;
  /** 1 while it falls from the rocket (eased), its lean (radians) and how far into a dive it is (0..1). */
  fall = 0;
  fallLean = BRAKE_LEAN;
  dive = 0;
  arms: RifleHold | null = null;
  /** Knocked out: thrown this fast (m/s) from where it stood, this far so far (m), turned this far over (radians). */
  readonly fling = { on: false, vx: 0, vy: 0, vz: 0, x: 0, y: 0, z: 0, over: 0, turns: 0, air: 0, flight: 1 };

  constructor(readonly index: number, readonly character: CharacterId) {
    this.group.name = `royale-entrant-${index}`;
    this.group.rotation.order = "YXZ";
    this.group.add(this.lift);
    this.lift.add(this.lean);
    this.lean.add(this.drop);
  }

  setBody(body: Body, skinned: boolean): void {
    if (this.weapon) {
      this.weapon.restore();
      this.weapon.root.removeFromParent();
      this.weapon = null;
    }
    if (this.body) {
      this.drop.remove(this.body.root);
      this.body.dispose();
    }
    this.arms = null;
    this.body = body;
    this.skinned = skinned;
    this.pose = null;
    this.drop.add(body.root);
  }
}

/** A shot keeps the gun up at the shoulder this long (s); it comes up and goes down at these rates (per s). */
const RAISE_HOLD_SECONDS = 1.6;
const RAISE_RATE = 22;
const LOWER_RATE = 7;
/** A rival's gun keeps its last shot's rise this long (s). */
const PITCH_HOLD_SECONDS = 1.2;
/** A knocked-out yeti falls this fast (m/s², a touch over the real thing) and bounces this much. */
const FLING_GRAVITY = 15;
const FLING_BOUNCE = 0.28;

/** Your character hides while the camera is closer than this to its head (m); a rival, closer than this. */
const PLAYER_HIDE_DISTANCE = 1.15;
const RIVAL_HIDE_DISTANCE = 0.9;
/** Roughly where the head sits above the feet (m). */
const PLAYER_HEAD_HEIGHT = 1.25;

export class EntrantsRuntime {
  readonly root = new Group();
  readonly views: EntrantView[];
  readonly display: EntrantDisplay;
  readonly shadows: InstancedMesh;
  readonly wakes: InstancedMesh;
  reducedMotion = false;
  tier: QualityTier = "medium";
  /** Your aim from the controller, a world facing yaw and up from level (null: use the sim's). */
  playerAim: { yaw: number; pitch: number } | null = null;
  /** The cars as drawn this frame: a driver sits in its own (RoyaleEntrants sets it every frame). */
  vehicles: VehiclesRuntime | null = null;

  private readonly motion: GunMotion = { yaw: 0, pitch: 0, reload: null, sinceShot: Number.POSITIVE_INFINITY, cycle: 1, draw: 1, raise: 0 };
  private readonly frustum = new Frustum();
  private readonly projScreen = new Matrix4();
  private readonly sphere = new Sphere(new Vector3(), 1.6);
  private readonly drawn = { x: 0, y: 0, z: 0 };
  private readonly seatAt = new Vector3();
  private readonly matrix = new Matrix4();
  private readonly quaternion = new Quaternion();
  private readonly scale = new Vector3();
  private readonly position = new Vector3();
  private readonly shadowTexture: Texture;
  private readonly shadowMaterial: MeshBasicMaterial;
  private readonly shadowGeometry: CircleGeometry;
  private readonly wakeTexture: Texture;
  private readonly wakeMaterial: MeshBasicMaterial;
  private readonly wakeGeometry: CircleGeometry;
  private readonly turn = new Quaternion();
  private readonly up = new Vector3(0, 1, 0);
  /** The island's ladders (a climber faces its own). */
  private readonly climbs = royale.world().climbs;
  private castShadows = false;
  private frame = 0;
  private lastTime = 0;
  private disposed = false;
  private loop: RoyaleLoop | null = null;

  constructor(characters: readonly CharacterId[]) {
    this.root.name = "royale-entrants";
    this.views = characters.map((character, index) => new EntrantView(index, character));
    for (const view of this.views) {
      const standIn = new StandInBody(getCharacter(view.character).accent, false);
      view.setBody(standIn, false);
      this.root.add(view.group);
    }
    const n = this.views.length;
    this.display = { x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), visible: new Uint8Array(n) };

    this.shadowTexture = blobTexture();
    this.shadowGeometry = new CircleGeometry(SHADOW_RADIUS, 20);
    this.shadowGeometry.rotateX(-Math.PI / 2);
    this.shadowMaterial = new MeshBasicMaterial({
      name: "royale-blob-shadow",
      map: this.shadowTexture,
      transparent: true,
      depthWrite: false,
      color: new Color("#22306b"),
      opacity: 0.42,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.shadows = new InstancedMesh(this.shadowGeometry, this.shadowMaterial, n);
    this.shadows.name = "royale-blob-shadows";
    this.shadows.instanceMatrix.setUsage(DynamicDrawUsage);
    this.shadows.frustumCulled = false;
    this.shadows.renderOrder = 2;
    this.shadows.count = 0;
    this.root.add(this.shadows);

    this.wakeTexture = ringTexture();
    this.wakeGeometry = new CircleGeometry(WAKE_RADIUS, 28);
    this.wakeGeometry.rotateX(-Math.PI / 2);
    this.wakeMaterial = new MeshBasicMaterial({
      name: "royale-wake",
      map: this.wakeTexture,
      transparent: true,
      depthWrite: false,
      color: new Color("#f4fdff"),
      opacity: 0.7,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.wakes = new InstancedMesh(this.wakeGeometry, this.wakeMaterial, n);
    this.wakes.name = "royale-wakes";
    this.wakes.instanceMatrix.setUsage(DynamicDrawUsage);
    this.wakes.frustumCulled = false;
    this.wakes.renderOrder = 3;
    this.wakes.count = 0;
    this.root.add(this.wakes);
  }

  /** The yetis and their guns are in: everyone swaps their stand-in for their own yeti. `shadows`: they cast real ones, and the blobs go. `dress`: what you, the first of them, wear as Lofi. */
  attach(scene: Object3D, template: CharacterTemplate, kit: GunKit, shadows: boolean, dress: Dress | null = null): () => void {
    for (const view of this.views) {
      const body = new SkinnedBody(yetiScene(scene, view.character, view.index === 0 ? dress : null), template, view.index, shadows);
      view.setBody(body, true);
      // The gun sits under the body's root, which holds the model in model metres.
      view.weapon = new HeldGun(body.modelRoot, kit, shadows);
      view.arms = new RifleHold(body.modelRoot);
      body.root.add(view.weapon.root);
    }
    this.castShadows = shadows;
    return () => {
      if (this.disposed) return;
      for (const view of this.views) {
        view.setBody(new StandInBody(getCharacter(view.character).accent, false), false);
      }
    };
  }

  muzzle(i: number, out: Vector3): Vector3 | null {
    return this.views[i]?.weapon?.muzzle(out) ?? null;
  }

  /** Where entrant i's spent case leaves its gun and which way (world), when its gun is drawn up close (false otherwise). */
  eject(i: number, position: Vector3, direction: Vector3): boolean {
    const view = this.views[i];
    return view !== undefined && view.inView && (view.weapon?.eject(position, direction) ?? false);
  }

  /** Draws the match as of this frame. `dt` comes from the loop's clock (0 while paused). */
  update(loop: RoyaleLoop, camera: Camera): void {
    if (loop !== this.loop) {
      // A new match (Play again): forget what the last one left behind.
      this.loop = loop;
      this.lastTime = loop.time;
      for (const view of this.views) {
        view.outAt = -1;
        view.airborneSince = -1;
        view.pose = null;
        view.group.scale.setScalar(1);
        view.fling.on = false;
        view.fall = 0;
      }
    }
    const dt = Math.max(0, Math.min(0.1, loop.time - this.lastTime));
    this.lastTime = loop.time;
    this.frame += 1;
    const state = loop.state;
    const simHz = state.rules.simHz;
    const time = loop.time;
    const viewDistance = VIEW_DISTANCE[this.tier];
    camera.updateMatrixWorld();
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    const over = loop.status === "over";
    const waterY = royale.WATER_LEVEL_MILLI * MM;
    const swimDepth = state.rules.swimDepthMilli * MM;
    const blendStep = this.reducedMotion ? 1 : 1 - Math.exp(-SWIM_BLEND_RATE * dt);
    let shadowCount = 0;
    let wakeCount = 0;

    for (const event of loop.frameEvents) {
      if (event.kind === "shot" && event.pellet === 0) {
        const view = this.views[event.who];
        if (!view) continue;
        view.pitch = Math.atan2(event.vy, Math.hypot(event.vx, event.vz));
        view.pitchAt = time;
      } else if (event.kind === "knockout") {
        const view = this.views[event.victim];
        if (view) this.throwDown(view, event.px, event.py, event.pz, simHz);
      }
    }

    for (const view of this.views) {
      const i = view.index;
      const b = state.bodies[i];
      const bodyView = view.body;
      if (!b || !bodyView) continue;
      const p = interpolateBody(loop.prev, loop.curr, i, loop.alpha, this.drawn);
      const speed = loop.status === "live" ? tickSpeed(loop.prev, loop.curr, i, simHz) : 0;
      const player = i === loop.playerIndex;
      // At the wheel: sat in the car as it's drawn this frame (its lean included).
      const car = b.stage === "ground" ? b.vehicle : -1;
      const driving = car >= 0 && this.vehicles !== null && this.vehicles.seat(car, this.seatAt);
      if (driving) {
        p.x = this.seatAt.x;
        p.y = this.seatAt.y;
        p.z = this.seatAt.z;
      }

      // Knocked out: remember when (render time), so the fall plays out even after the match ends.
      if (b.stage === "out" && view.outAt < 0) view.outAt = time;
      const sinceOut = view.outAt >= 0 ? time - view.outAt : 0;
      const hitTick = loop.lastHitTick[i]!;
      const sinceHit = hitTick >= 0 ? (state.tick - hitTick) / simHz : Number.POSITIVE_INFINITY;
      const swimming = b.stage === "ground" && b.swimming && !b.airborne;
      const climb = b.stage === "ground" && b.climbing >= 0 ? this.climbs[b.climbing] : undefined;
      const raw = royalePose({ stage: b.stage, airborne: b.airborne, flying: b.flyTicks > 0, vy: b.vy, speed, sinceHit, sinceOut, swimming, climbing: climb !== undefined, driving });
      view.royalePose = raw;

      // Facing.
      const dx = loop.curr[i * 3]! - loop.prev[i * 3]!;
      const dz = loop.curr[i * 3 + 2]! - loop.prev[i * 3 + 2]!;
      const moving = dx * dx + dz * dz > 4;
      const moveYaw = moving ? Math.atan2(dx, dz) : view.facing;
      const aimYaw = player && this.playerAim ? this.playerAim.yaw : yawFromRoyaleAim(b.aim);
      const aimPitch = player && this.playerAim ? this.playerAim.pitch : time - view.pitchAt < PITCH_HOLD_SECONDS ? view.pitch : 0;
      let target = view.facing;
      let twist = 0;
      if (driving) {
        // Facing down the car, turning with it (no easing: the car's own turn is smooth).
        view.facing = this.vehicles!.display.yaw[car]!;
        target = view.facing;
        view.stance.reverse = false;
      } else if (climb) {
        // Face the ladder: into its face.
        const [nx, nz] = royale.FACE_DIRS[climb.ladder.facing]!;
        target = Math.atan2(-nx, -nz);
        view.stance.reverse = false;
      } else if (b.stage === "glide" || raw === "fly" || raw === "swim") {
        target = moving ? moveYaw : view.facing;
        view.stance.reverse = false;
      } else if (b.stage === "ground" && b.frozenTicks === 0) {
        combatStance(moveYaw, aimYaw, moving ? Math.max(speed, 0.5) : 0, view.stance.reverse, view.stance);
        target = view.stance.bodyYaw;
        twist = view.stance.twist;
      }
      view.facing = dampAngle(view.facing, target, player ? AIM_TURN_RATE : TURN_RATE, dt);

      // Visibility and the mixer's rate.
      const distance = Math.hypot(p.x - camera.position.x, p.y - camera.position.y, p.z - camera.position.z);
      this.sphere.center.set(p.x, p.y + 1.15, p.z);
      const gone = raw === "gone";
      const inView = !gone && (player || (distance < viewDistance && this.frustum.intersectsSphere(this.sphere)));
      view.inView = inView;
      // In a tight spot the camera's arm pulls in to the shoulder: hide whoever is right at the
      // lens (you, or a rival brushing past) rather than fill the screen with a helmet.
      const headGap = Math.hypot(p.x - camera.position.x, p.y + PLAYER_HEAD_HEIGHT - camera.position.y, p.z - camera.position.z);
      const tooClose = headGap < (player ? PLAYER_HIDE_DISTANCE : RIVAL_HIDE_DISTANCE);
      view.group.visible = inView && !tooClose;
      this.display.x[i] = p.x;
      this.display.y[i] = p.y;
      this.display.z[i] = p.z;
      this.display.visible[i] = gone ? 0 : 1;
      if (!inView) {
        if (view.weapon) view.weapon.root.visible = false;
        view.mixerDebt = Math.min(MAX_MIXER_DEBT, view.mixerDebt + dt);
        continue;
      }
      if (view.fling.on && b.stage === "out") {
        this.tumble(view, p, dt);
        this.display.x[i] = p.x;
        this.display.y[i] = p.y;
        this.display.z[i] = p.z;
      }
      // Falling from the rocket: belly to the wind, head first in a dive, upright as it brakes.
      const falling = b.stage === "glide" && b.landedTick === null;
      const ease = this.reducedMotion ? 1 : 1 - Math.exp(-FALL_RATE * dt);
      if (falling) {
        const sink = -b.vy * MM * simHz;
        const above = p.y - Math.max(royale.standHeightAtMilli(Math.round(p.x * 1000), Math.round(p.z * 1000)) * MM, waterY);
        const dive = above < BRAKE_HEIGHT ? 0 : Math.max(0, Math.min(1, (sink - FALL_SINK) / (DIVE_SINK - FALL_SINK)));
        view.dive += (dive - view.dive) * ease;
        const lean = this.reducedMotion ? BRAKE_LEAN : above < BRAKE_HEIGHT ? BRAKE_LEAN : FALL_LEAN + (DIVE_LEAN - FALL_LEAN) * dive;
        view.fallLean += (lean - view.fallLean) * ease;
      }
      view.fall += ((falling ? 1 : 0) - view.fall) * (falling ? ease : this.reducedMotion ? 1 : 1 - Math.exp(-14 * dt));
      if (!falling && view.fall < 0.01) view.fall = 0;
      // Swimming: sink and tip forward round the waterline (eased in and out).
      view.swimBlend += ((raw === "swim" ? 1 : 0) - view.swimBlend) * blendStep;
      if (Math.abs(view.swimBlend) < 1e-3) view.swimBlend = 0;
      const sink = SWIM_SINK * view.swimBlend;
      const pivot = (swimDepth + SWIM_SINK) * view.swimBlend;
      // Ease across the lip during the final two rungs rather than teleport onto the deck.
      if (climb) {
        const mantle = Math.max(0, Math.min(1, (p.y - climb.ladder.top * MM + 0.6) / 0.6));
        const smooth = mantle * mantle * (3 - 2 * mantle);
        p.x += (climb.ladder.topX * MM - p.x) * smooth;
        p.z += (climb.ladder.topZ * MM - p.z) * smooth;
      }
      view.group.position.set(p.x, p.y - sink, p.z);
      this.display.x[i] = p.x;
      this.display.z[i] = p.z;
      bodyView.setClimb?.(raw === "climb", p.y - (climb?.ladder.bottom ?? 0) * MM);
      const seated = driving ? this.vehicles!.driver(car) : null;
      bodyView.setSeat?.(driving, false, seated?.hands);
      view.group.rotation.y = view.facing;
      // A driver leans with its car's body.
      view.group.rotation.x = driving ? this.vehicles!.display.pitch[car]! : 0;
      view.group.rotation.z = driving ? this.vehicles!.display.roll[car]! : 0;
      const thrown = view.fling.on ? 1 : view.fall;
      const middle = pivot + (FALL_PIVOT - pivot) * thrown;
      view.lift.position.y = middle;
      view.drop.position.y = -middle;
      const lean = raw === "fly" && moving ? FLY_LEAN : raw === "climb" ? CLIMB_LEAN : 0;
      const tipped = lean + (SWIM_LEAN - lean) * view.swimBlend;
      view.lean.rotation.x = view.fling.on ? view.fling.over : tipped + (view.fallLean - tipped) * view.fall;
      // It rocks on the wind, and banks into its turns.
      const rock = this.reducedMotion ? 0 : view.fall * (Math.sin(time * 2.1 + i) * 0.07 + Math.sin(time * 5.3 + i * 2) * 0.03);
      view.lean.rotation.z = rock;
      view.group.scale.setScalar(b.stage === "out" ? Math.max(0.001, knockoutScale(sinceOut)) : (seated?.scale ?? 1));

      // The pose.
      const base: BasePose = over && b.stage !== "out" && state.result?.winner === i ? "victory" : basePoseFor(raw);
      const calm = base === "idle";
      if (!calm) view.calmSince = time;
      const pose = stabilizePose(view.pose, base, time - view.calmSince);
      const reverse = view.stance.reverse && pose === "run";
      const timeScale =
        raw === "swim"
          ? moving
            ? SWIM_STROKE_SCALE
            : SWIM_TREAD_SCALE
          : raw === "climb"
            ? 1
            : poseTimeScale(pose, speed) * (reverse ? -1 : 1);
      if (pose !== view.pose) {
        bodyView.setPose(pose, this.reducedMotion ? 0 : fadeFor(view.pose, pose), timeScale);
        view.pose = pose;
      } else if (pose === "run") {
        bodyView.setPose(pose, 0, timeScale);
      }
      // Landings crouch (a jump, a fall or the drop).
      const inAir = b.stage === "glide" || b.airborne;
      if (inAir && view.airborneSince < 0) view.airborneSince = time;
      if (!inAir && view.airborneSince >= 0) {
        if (time - view.airborneSince > LAND_MIN_AIR && b.stage === "ground") bodyView.playOverlay("land");
        view.airborneSince = -1;
      }
      const shotTick = loop.lastShotTick[i]!;
      const sinceShot = shotTick >= 0 ? (state.tick - shotTick + loop.alpha) / simHz : Number.POSITIVE_INFINITY;
      bodyView.setAim(b.stage === "ground" && !driving ? twist : 0, this.reducedMotion || driving ? 0 : fireKick(sinceShot));

      view.weapon?.restore();
      view.arms?.restore();
      // Mixer: full rate up close (and always yours), slower further out.
      view.mixerDebt += dt;
      const every = player || distance < MIXER_NEAR ? 1 : distance < MIXER_MID ? 2 : 3;
      const bodyUpdated = (this.frame + i) % every === 0;
      if (bodyUpdated) {
        bodyView.update(view.mixerDebt, time);
        view.mixerDebt = 0;
      }

      // The gun goes away at the wheel (the hands are on it), in the water and on a ladder.
      const held = b.weapons[b.slot] ?? null;
      const motion = this.motion;
      const spec = held ? state.rules.weapons[royale.WEAPON_CLASSES[held.gun]!] : null;
      motion.reload = b.reloadTicks > 0 && b.reloadTotal > 0 ? Math.min(1, (b.reloadTotal - b.reloadTicks + loop.alpha) / b.reloadTotal) : null;
      motion.sinceShot = sinceShot;
      motion.cycle = spec ? spec.fireTicks / simHz : 1;
      motion.draw = spec && b.drawTicks > 0 ? Math.max(0, 1 - (b.drawTicks - loop.alpha) / Math.max(1, spec.drawTicks)) : 1;
      // Aimed in, or firing, the gun is up at the shoulder; it settles back to the chest after.
      const raiseTo = b.aimTicks > 0 || sinceShot < RAISE_HOLD_SECONDS ? 1 : 0;
      view.raise = this.reducedMotion ? raiseTo : view.raise + (raiseTo - view.raise) * (1 - Math.exp(-(raiseTo ? RAISE_RATE : LOWER_RATE) * dt));
      motion.raise = view.raise;
      motion.yaw = aimYaw;
      motion.pitch = aimPitch;
      const armed = held !== null && b.stage === "ground" && !b.swimming && b.climbing < 0 && !over && !driving;
      const detail: GunDetail = player || distance < GUN_FULL[this.tier] ? "full" : distance < GUN_MID[this.tier] ? "mid" : "far";
      view.weapon?.update(bodyView.root, armed ? held.gun : -1, held?.tier ?? 0, detail, motion, this.reducedMotion);
      if (falling && !this.reducedMotion && (player || distance < MIXER_MID)) view.arms?.spread(bodyView.root, view.dive, time + i);

      // In the water: a foam ring at the waterline, drawn out into a wake behind a swimmer on the move.
      if (b.stage === "ground" && !b.airborne && (swimming || b.wading)) {
        const pulse = this.reducedMotion ? 1 : 1 + 0.05 * Math.sin(time * 3.1 + i * 1.7);
        const size = (swimming ? 1 : 0.72) * pulse;
        const stretch = swimming && moving ? 1 + WAKE_STRETCH : 1;
        const back = swimming && moving ? WAKE_RADIUS * WAKE_STRETCH * 0.5 : 0;
        this.turn.setFromAxisAngle(this.up, view.facing);
        this.position.set(p.x - Math.sin(view.facing) * back, waterY + 0.03, p.z - Math.cos(view.facing) * back);
        this.scale.set(size, 1, size * stretch);
        this.matrix.compose(this.position, this.turn, this.scale);
        this.wakes.setMatrixAt(wakeCount, this.matrix);
        wakeCount += 1;
      }

      // Its blob shadow on the ground (or the water) under it: none for a swimmer (its wake shows
      // instead) or a driver (the car's covers it).
      if (b.stage !== "out" && !swimming && !driving) {
        const ground = Math.max(royale.standHeightAtMilli(Math.round(p.x * 1000), Math.round(p.z * 1000)) * MM, 0);
        const height = Math.max(0, p.y - ground);
        // On its feet it casts a real one; in the air this one says where it will land.
        if (this.castShadows && height < 1.5) continue;
        const size = Math.max(0.35, 1 - height / 14);
        this.position.set(p.x, ground + 0.05, p.z);
        this.scale.set(size, 1, size);
        this.matrix.compose(this.position, this.quaternion, this.scale);
        this.shadows.setMatrixAt(shadowCount, this.matrix);
        shadowCount += 1;
      }
    }
    this.shadows.count = shadowCount;
    this.shadows.instanceMatrix.needsUpdate = true;
    this.wakes.count = wakeCount;
    this.wakes.instanceMatrix.needsUpdate = true;
  }

  /** Where entrant `i`'s chest is drawn (for tracers and hit flashes), metres. */
  /** Knocked out by a push of (px, py, pz) mm a tick: thrown that way, over backwards if it's hard enough. */
  private throwDown(view: EntrantView, px: number, py: number, pz: number, simHz: number): void {
    const { fling } = view;
    fling.on = !this.reducedMotion;
    fling.vx = px * MM * simHz;
    fling.vz = pz * MM * simHz;
    const flat = Math.hypot(fling.vx, fling.vz);
    fling.vy = Math.max(1.6, py * MM * simHz + 1.8 + flat * 0.32);
    fling.x = fling.y = fling.z = fling.over = fling.air = 0;
    fling.flight = (2 * fling.vy) / FLING_GRAVITY;
    fling.turns = flat > 5.5 ? 1 : 0;
    // It goes over backwards, so it faces what hit it.
    if (flat > 0.5) view.facing = Math.atan2(-fling.vx, -fling.vz);
  }

  /** Moves a thrown yeti on by `dt` and puts it at `p`. */
  private tumble(view: EntrantView, p: { x: number; y: number; z: number }, dt: number): void {
    const { fling } = view;
    fling.vy -= FLING_GRAVITY * dt;
    fling.x += fling.vx * dt;
    fling.y += fling.vy * dt;
    fling.z += fling.vz * dt;
    fling.air += dt;
    const x = p.x + fling.x;
    const z = p.z + fling.z;
    const ground = royale.standHeightAtMilli(Math.round(x * 1000), Math.round(z * 1000)) * MM;
    if (p.y + fling.y < ground && fling.vy < 0) {
      // A wall or a drop underfoot: it stops there rather than climb it.
      if (ground - p.y > 1.5) {
        fling.x -= fling.vx * dt;
        fling.z -= fling.vz * dt;
        fling.vx = fling.vz = 0;
      } else fling.y = ground - p.y;
      fling.vy = -fling.vy * FLING_BOUNCE;
      fling.vx *= 0.35;
      fling.vz *= 0.35;
      if (fling.vy < 0.5) fling.vy = 0;
    }
    const t = Math.min(1, fling.air / fling.flight);
    fling.over = -fling.turns * Math.PI * 2 * t * (2 - t);
    p.x += fling.x;
    p.y += fling.y;
    p.z += fling.z;
  }

  chest(i: number, out: Vector3): Vector3 {
    return out.set(this.display.x[i]!, this.display.y[i]! + CHEST_HEIGHT, this.display.z[i]!);
  }

  dispose(): void {
    this.disposed = true;
    for (const view of this.views) view.body?.dispose();
    this.shadowGeometry.dispose();
    this.shadowMaterial.dispose();
    this.shadowTexture.dispose();
    this.shadows.dispose();
    this.wakeGeometry.dispose();
    this.wakeMaterial.dispose();
    this.wakeTexture.dispose();
    this.wakes.dispose();
  }
}

function basePoseFor(pose: RoyalePose): BasePose {
  switch (pose) {
    case "glide":
    case "jumpFall":
      return "jumpFall";
    case "fly":
    case "jumpRise":
      return "jumpRise";
    case "hit":
      return "hit";
    case "run":
    case "swim":
      return "run";
    case "climb":
    case "drive":
      return "idle";
    case "fall":
    case "gone":
      return "fall";
    default:
      return "idle";
  }
}

/** A soft foam ring: clear in the middle, bright round 70% of the radius, fading out at the rim. */
function ringTexture(): Texture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", PAINT_2D);
  if (context) {
    const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, "rgba(255,255,255,0)");
    gradient.addColorStop(0.42, "rgba(255,255,255,0.12)");
    gradient.addColorStop(0.68, "rgba(255,255,255,0.95)");
    gradient.addColorStop(0.8, "rgba(255,255,255,0.45)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  return paintedTexture(canvas);
}
