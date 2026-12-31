"use client";
/**
 * You in the open world: Lofi (the roster rig, actors/bodies.ts SkinnedBody with the battle's
 * clips, actors/character-clips.ts), posed from the walker every frame, drawn between its last
 * two ticks, his feet on the sim's height.
 *
 * - Pose: idle, held on the clip's calm opening frame with the Home hero's breath over it
 *   (hero-poses.ts; the clip itself swings the hips round and reads as turned); run, its clip
 *   faster as you go faster (sprinting runs it about 1.4x); in the air (a jump, a pad's launch,
 *   a fall) the jump's rise and fall, and the landing crouch after a real drop (actors/anim-logic).
 * - Traversal (the sim's player mode): a ladder climbs hand over hand on the island's ClimbRig; a
 *   ledge hangs from both hands on its edge, legs loose, the hands walking along it as you
 *   shimmy; a mantle puts both hands on the top and tucks the legs as you rise; a zipline hangs
 *   from one hand on the trolley's grip, legs tucked; a lift stands calm. Hanging, he's drawn
 *   lower so his hands reach the edge or the grip (the sim's body is shorter than the model).
 *   Facing is the sim's while you hold on (into the wall, along the cable).
 * - The story staff (staff.ts addStaffParts) rides slung diagonally across his back, on
 *   the chest bone, so his hands stay free to climb, and comes into his right hand to fight. It
 *   wears the skin equipped at the workbench (state.story.cosmetics.equipped: story-view
 *   staffSkin's shaft, caps and lights), changed the moment it's equipped. Until it's his
 *   (story-view hasStaff: chapter 1 starts with it in the cracked ice, drawn there by
 *   OpenCrew) there's none, on his back or in his hands, and a strike is a bare-handed shove
 *   (combat-view shoveReach: both hands drawn in, thrust out on the sim's hit frame, his weight
 *   leaning into it), not a swing.
 * - Combat (hero-combat.ts, combat-view.ts): his combat clips, loaded lazily, laid over the body
 *   by the sim's action (state.player.combat), on a clock that follows the sim's ticks (held by
 *   a hitstop): a light plays its combo step's swing (1, 2 or 3) with the contact on the sim's
 *   hit frame; a heavy, the third swing slowed into a held wind-up; Rally, the staff raised high;
 *   the dodge, the roll (root motion stripped) over the sim's 0.34 s, turned the way it goes.
 *   Each crossfades in and back out to the walk and run. The staff is in his right hand (along
 *   his fist) through the swings and Rally, slung otherwise. A flask: the drink (the right hand
 *   to his mouth with a glowing flask, the head tipped back) for its 0.9 s. A hit on him: a
 *   flinch (the roster's hit clip); dead, the knockdown, held. In a fight he faces the way the
 *   sim does (an attack's auto-face, the locked foe while he stands); otherwise where he goes.
 *   Until the clips load (or if they don't), a strike is the procedural swing: off his back, a
 *   flat sweep from his right across the front to his left and back over his shoulder.
 * - Fishing (a line out): Drift's rod in both hands (rod-pose.ts): the right fist on the grip
 *   at his waist, the left on the butt below it, the rod whipping forward on the cast, dipping on
 *   a bite and bending lower under the reel's strain; his fist's place goes to OpenFishing, which
 *   draws the rod through it and the line from its tip.
 * - Swimming (the island's look): the body sinks to the waterline and tips forward round it, the
 *   run clip slowed to a stroke (a tread when still).
 * - At the wheel: sat in the car as it's drawn this frame (open-vehicles.ts seat: the hips on
 *   its seat, tilting and leaning with its body), drawn at the kind's driver scale so the head
 *   clears the roof, on the idle with the island's seat layer (actors/seat-rig.ts: feet on the
 *   pedals, hands on the wheel). In a boat he stands at the console.
 * - Facing: turns toward where you move (smoothly), and keeps it when you stop; at the start
 *   and after a teleport, the way the camera looks (your back to it).
 * - A soft blob shadow on whatever is under you where the sun's shadows are off (low and
 *   medium); none in the water.
 * - Hidden when the camera's arm is pulled right in to your head.
 *
 * The body, its mixer and its materials are made in an effect and disposed in its cleanup, so
 * React's development remount never reuses an uncached mixer (the campaign's StrictMode bug).
 */
import { useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { campaign, openWorld } from "@lofi/game-core";
import { useEffect, useMemo } from "react";
import { CircleGeometry, Color, CylinderGeometry, Group, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, Vector3, type Object3D } from "three";
import { dampAngle, fadeFor, poseTimeScale, stabilizePose, type BasePose } from "@/game/actors/anim-logic";
import { SkinnedBody } from "@/game/actors/bodies";
import { characterTemplate } from "@/game/actors/character-clips";
import { YETI_URL, yetiScene } from "@/game/actors/yeti";
import { useLookStore } from "@/game/look/look-store";
import { AIM_TURN_RATE, LAND_MIN_AIR } from "@/game/actors/tuning";
import { blobTexture } from "@/game/scene/blob";
import { addStaffParts, disposeObject } from "./staff";
import { dodgeClipTime, shoveReach, strikeClipTime } from "./combat-view";
import { ClipLayer, loadCombatClips, type BoundClip, type CombatClips, type LayerEntry } from "./hero-combat";
import { HeroPoser, type HeroPoseInput } from "./hero-poses";
import type { OpenVehiclesRuntime } from "./open-vehicles";
import { TROLLEY_GRIP_DROP } from "./OpenTraversal";
import { facingOf } from "./traversal-view";
import { SIM_HZ, type Feet, type OpenWalker } from "./walker";
import { hasStaff, staffSkin } from "./story-view";
import { heldRod, rodDirection, rodElevation, rodGoals } from "./rod-pose";


/**
 * Paints the staff (staff.ts addStaffParts: a shaft, two end caps and two end lights, on
 * three materials of its own) in a skin's colours: the long cylinder is the shaft, the short
 * ones the caps, the gems the lights (their glow too).
 */
export function paintStaff(staff: Object3D, id: string): void {
  const s = staffSkin(id);
  staff.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const m = mesh.material as MeshStandardMaterial;
    if (!m || Array.isArray(m)) return;
    const height = (mesh.geometry as CylinderGeometry).parameters?.height;
    if (mesh.geometry.type === "CylinderGeometry") m.color.set(height !== undefined && height > 1 ? s.shaft : s.caps);
    else {
      m.color.set(s.lights);
      m.emissive.set(s.lights);
      m.emissiveIntensity = s.glow;
    }
  });
}
/** After the sim (-2), before the camera (-0.25). */
const HERO_FRAME_PRIORITY = -0.5;

/** Moving faster than this (m/s) runs; slower stands. */
const RUN_OVER = 0.4;
/** Swimming: sunk this much further than the sim's swim depth (m), tipped forward this far round the waterline (radians); eased at this rate (1/s). */
const SWIM_SINK = 0.22;
const SWIM_LEAN = 0.35;
const SWIM_BLEND_RATE = 9;
const SWIM_STROKE_SCALE = 0.55;
const SWIM_TREAD_SCALE = 0.28;
/** The camera this near your head (m) hides you. */
const HIDE_DISTANCE = 1.15;
const HEAD_HEIGHT = 1.25;
const SHADOW_RADIUS = 0.75;
/** A shadow fades out this high over what's under you (m). */
const SHADOW_FADE = 6;
const MM = 0.001;
/** Holding on, the hero turns to the sim's facing at this rate (1/s); a snap (a grab) turns at once. */
const HOLD_TURN_RATE = 14;
/** Hanging: drawn lower so the hands reach, eased at this rate (1/s). */
const HANG_EASE = 10;
/** A ledge's hands: this far either side of the middle (m), stepping this far as you shimmy, a step each this far. */
const HAND_SPREAD = 0.24;
const SHIMMY_STEP = 0.08;
const SHIMMY_STRIDE = 0.35;
/** The staff: its share of the story's 2.8 m staff, and where it sits on the back (m from the feet, facing +z; radians). */
const STAFF_SCALE = 0.6;
/** The story staff's own length (m, before STAFF_SCALE). */
const STAFF_LENGTH = 2.8;
const STAFF_AT = { x: 0, y: 1.32, z: -0.3, roll: 0.78, pitch: -0.08 };
/** A strike's swing (s), and its phases' shares: the staff comes off the back, sweeps, goes back. */
const STRIKE_SECONDS = 0.4;
const STRIKE_DRAW = 0.18;
const STRIKE_SWEEP = 0.5;
const STRIKE_BACK = 0.3;
/** The sweep's arc (radians round the hero, 0 straight ahead, + to his left), its tilt down, and the grip: this far from the staff's middle toward its back end (m, scaled). */
const SWEEP_FROM = (-115 * Math.PI) / 180;
const SWEEP_TO = (75 * Math.PI) / 180;
const SWEEP_TILT = -0.18;
const GRIP_OFFSET = 0.25;
/** The modes he holds on in (no breath, the sim's facing). */
const HOLDING = new Set(["ladder", "ledge", "zipline", "mantle"]);
/** Standing at a boat's console, drawn this much smaller (the boat is 1.6 m to its gunwale). */
const BOAT_SCALE = 0.82;
/** Combat clips fade in this fast and back out to the walk and run this slowly (s). */
const CLIP_IN = 0.07;
const CLIP_OUT = 0.2;
/** A hit's flinch (s), and how much of the hit clip it plays; the flinch's weight. */
const FLINCH_SECONDS = 0.38;
const FLINCH_SHARE = 0.55;
const FLINCH_WEIGHT = 0.85;
/** In a fight he turns to the sim's facing this fast (1/s). */
const FIGHT_TURN_RATE = 22;
/**
 * The staff in his fist: it carries on the line from his shoulder through his hand (the clip's
 * wrists don't hold a weapon's angle steadily, the arm's line does), gripped this far from its
 * butt (m, at the staff's scale); the flask sits this far up his fingers.
 */
const STAFF_BUTT = 0.16;
const HAND_FINGERS = new Vector3(0, 1, 0);
/** The flask: in his right hand while he drinks; to his mouth over the drink's middle. */
const FLASK_COLOR = "#4fecc1";
/**
 * The bare-handed shove (no staff yet), in his frame (m from the feet, facing +z): the hands
 * this far either side of the middle at this height, from this far in front (drawn in) to this
 * far (arms out), a little higher out; his weight leans this far into it (radians; a heavy more).
 */
const SHOVE_SPREAD = 0.17;
const SHOVE_Y = 1.36;
const SHOVE_RISE = 0.05;
const SHOVE_IN = 0.22;
const SHOVE_OUT = 0.9;
const SHOVE_LEAN = 0.13;
const SHOVE_HEAVY_LEAN = 0.2;

interface HeroRig {
  group: Group;
  lift: Group;
  lean: Group;
  drop: Group;
  body: SkinnedBody;
  shadow: Mesh<CircleGeometry, MeshBasicMaterial>;
  pose: BasePose | null;
  calmSince: number;
  airborneSince: number;
  facing: number;
  teleports: number;
  swimBlend: number;
  time: number;
  poser: HeroPoser;
  pose3: HeroPoseInput;
  staff: Group;
  /** The chest bone the staff rides (null until the first frame calibrates it), and the hands' overhead reach (m over the feet). */
  staffBone: Object3D | null;
  reach: number;
  hangOffset: number;
  snaps: number;
  mode: string;
  /** The staff slung (its matrix in the chest bone's frame), the last strike's start (s, -1 none) and the log seen. */
  slung: Matrix4 | null;
  strikeAt: number;
  seenSeq: number;
  /** The combat clips laid over the body (null until they load, or if they don't). */
  layer: ClipLayer | null;
  bound: { clips: CombatClips; combo: BoundClip; roll: BoundClip; hit: BoundClip | null; fall: BoundClip | null } | null;
  /** The clips playing: the newest last, the one before fading out under it. */
  slots: (LayerEntry & { key: string; staff: boolean })[];
  /** The action's clock (s), following the sim's; its key (the action and the tick it began). */
  clock: number;
  actionKey: string;
  /** When he was last hurt (s, -1 none), and how long he's been down (s of real time: the knockdown plays through the fall's slow motion; -1 up). */
  hurtAt: number;
  deadAt: number;
  /** How much the staff is in his hand (0 slung .. 1). */
  inHand: number;
  flask: Mesh<CylinderGeometry, MeshStandardMaterial>;
  hand: Object3D | null;
  shoulder: Object3D | null;
  head: Object3D | null;
  /** The front of his face at the chin (the rig's headfront): where the flask goes. */
  face: Object3D | null;
}

export function OpenHero({
  walker,
  vehicles,
  viewYaw,
  castShadow,
  blob,
  cameraAt,
  reducedMotion,
}: {
  walker: OpenWalker;
  /** The vehicles as drawn: at the wheel you sit in yours. */
  vehicles: { current: OpenVehiclesRuntime | null };
  /** The view's yaw now (input/mapping.ts convention): you face it at the start and after a teleport. */
  viewYaw: () => number;
  castShadow: boolean;
  blob: boolean;
  cameraAt: { x: number; y: number; z: number };
  reducedMotion: boolean;
}) {
  const { scene, animations } = useGLTF(YETI_URL, false);
  const template = useMemo(() => characterTemplate(scene, animations), [scene, animations]);
  const dress = useLookStore((s) => s.dress);
  const holder = useMemo(() => new Group(), []);
  const rig = useMemo(() => ({ current: null as HeroRig | null }), []);
  const feet = useMemo<Feet>(() => ({ x: 0, y: 0, z: 0 }), []);
  const cx = useMemo(() => campaign.combatCtxOf(walker.chapter), [walker]);
  // The combat clips: fetched once (after the hero is up), then bound to him on the next frame.
  const clips = useMemo(() => ({ current: null as CombatClips | null }), []);
  useEffect(() => {
    let alive = true;
    void loadCombatClips().then((loaded) => {
      if (alive) clips.current = loaded;
    });
    return () => {
      alive = false;
    };
  }, [clips]);

  useEffect(() => {
    const body = new SkinnedBody(yetiScene(scene, "lofi", dress), template, 0, castShadow);
    const group = new Group();
    const lift = new Group();
    const lean = new Group();
    const drop = new Group();
    group.name = "open-hero";
    group.add(lift);
    lift.add(lean);
    lean.add(drop);
    drop.add(body.root);
    const shadowMaterial = new MeshBasicMaterial({
      name: "open-hero-shadow",
      map: blobTexture(),
      transparent: true,
      depthWrite: false,
      color: new Color("#131d44"),
      opacity: 0.42,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const shadowGeometry = new CircleGeometry(SHADOW_RADIUS, 20);
    shadowGeometry.rotateX(-Math.PI / 2);
    const shadow = new Mesh(shadowGeometry, shadowMaterial);
    shadow.renderOrder = 2;
    shadow.frustumCulled = false;
    holder.add(group, shadow);
    const staff = new Group();
    staff.name = "open-hero-staff";
    addStaffParts(staff);
    staff.traverse((o) => {
      const mesh = o as Mesh;
      if (mesh.isMesh) mesh.castShadow = castShadow;
    });
    // The flask he drinks from: a small glowing bottle in his hand (one draw, only while he drinks).
    const flaskGeometry = new CylinderGeometry(0.05, 0.075, 0.24, 12);
    const flaskMaterial = new MeshStandardMaterial({ name: "open-hero-flask", color: new Color(FLASK_COLOR), emissive: new Color(FLASK_COLOR), emissiveIntensity: 0.9, roughness: 0.25, metalness: 0 });
    const flask = new Mesh(flaskGeometry, flaskMaterial);
    flask.name = "open-hero-flask";
    flask.visible = false;
    holder.add(flask);
    const model = body.modelRoot;
    rig.current = {
      group,
      lift,
      lean,
      drop,
      body,
      shadow,
      pose: null,
      calmSince: 0,
      airborneSince: -1,
      facing: viewYaw(),
      teleports: walker.teleports,
      swimBlend: walker.body.mode === "swim" ? 1 : 0,
      time: 0,
      poser: new HeroPoser(body.modelRoot),
      pose3: { breath: 0, hands: "none", left: new Vector3(), right: new Vector3(), tuck: 0, hang: 0, still: false },
      staff,
      staffBone: null,
      reach: 2.5,
      hangOffset: 0,
      snaps: walker.snaps,
      mode: walker.mode,
      slung: null,
      strikeAt: -1,
      seenSeq: walker.seq,
      layer: null,
      bound: null,
      slots: [],
      clock: 0,
      actionKey: "",
      hurtAt: -1,
      deadAt: -1,
      inHand: 0,
      flask,
      hand: model.getObjectByName("RightHand") ?? null,
      shoulder: model.getObjectByName("RightArm") ?? null,
      head: model.getObjectByName("Head") ?? null,
      face: model.getObjectByName("headfront") ?? model.getObjectByName("Head") ?? null,
    };
    return () => {
      rig.current = null;
      staff.removeFromParent();
      disposeObject(staff);
      holder.remove(group, shadow, flask);
      flaskGeometry.dispose();
      flaskMaterial.dispose();
      body.dispose();
      shadowGeometry.dispose();
      shadowMaterial.map?.dispose();
      shadowMaterial.dispose();
    };
  }, [scene, template, dress, castShadow, holder, rig, walker, viewYaw]);
  const seatAt = useMemo(() => new Vector3(), []);
  const seatTurn = useMemo(() => ({ position: new Vector3(), quaternion: new Quaternion(), scale: new Vector3() }), []);
  // The staff's skin: the equipped one, put on when it changes (a string compare a frame).
  const skin = useMemo(() => ({ id: "", staff: null as Group | null }), []);
  useFrame(() => {
    const r = rig.current;
    if (!r) return;
    const id = walker.state.story?.cosmetics.equipped ?? "";
    if (id === skin.id && skin.staff === r.staff) return;
    skin.id = id;
    skin.staff = r.staff;
    paintStaff(r.staff, id);
  });

  useFrame((_, delta) => {
    const r = rig.current;
    if (!r) return;
    // A hitstop (walker.holdView) holds the pose: no time passes for him while it lasts; a fall's slow motion slows him.
    const dt = walker.viewHeld ? 0 : Math.min(delta, 0.1) * walker.timeScale;
    const live = !walker.paused;
    if (live) r.time += dt;
    const time = r.time;
    const b = walker.body;
    const player = walker.state.player;
    const mode = walker.mode;
    const data = player.modeData;
    const tr = walker.chapter.traversal;
    const p = walker.drawn(feet);
    const speed = walker.speed;
    const holding = HOLDING.has(mode);
    // At the wheel: sat in the vehicle as it's drawn this frame.
    const car = walker.driving;
    const vehicle = car >= 0 ? walker.state.vehicles[car] : undefined;
    const runtime = vehicles.current;
    const seated = vehicle !== undefined && runtime !== null && runtime.seat(car, vehicle.kind, seatAt);
    const layout = seated ? runtime!.layout(vehicle!.kind) : null;
    const moving = !holding && !seated && speed > RUN_OVER;
    const snapped = r.snaps !== walker.snaps || r.mode !== mode;
    r.snaps = walker.snaps;
    r.mode = mode;
    if (r.teleports !== walker.teleports) {
      r.teleports = walker.teleports;
      r.facing = viewYaw();
    }
    // In a fight: the sim's facing (a strike's auto-face, the locked foe while he stands); a dodge, the way it rolls.
    const fight = player.combat;
    const free = !holding && !seated && !player.dead;
    // The staff: his once it's taken from the pod (none on his back or in his hands before).
    const armed = hasStaff(walker.chapter.id, walker.state.flags);
    r.staff.visible = armed;
    const acting = free && fight.action !== "idle";
    if (holding) r.facing = snapped || reducedMotion ? facingOf(b.yaw) : dampAngle(r.facing, facingOf(b.yaw), HOLD_TURN_RATE, dt);
    else if (acting && fight.action === "dodge") r.facing = reducedMotion ? Math.atan2(fight.dodgeX, fight.dodgeZ) : dampAngle(r.facing, Math.atan2(fight.dodgeX, fight.dodgeZ), FIGHT_TURN_RATE * 2, dt);
    else if (acting || (free && player.lock >= 0 && !moving)) r.facing = reducedMotion ? facingOf(b.yaw) : dampAngle(r.facing, facingOf(b.yaw), FIGHT_TURN_RATE, dt);
    else if (moving) r.facing = dampAngle(r.facing, Math.atan2(walker.heading.x, walker.heading.z), AIM_TURN_RATE, dt);
    // A line out: he turns to the way the sim cast it (the rod and the line agree).
    else if (free && walker.state.side?.fishing) r.facing = reducedMotion ? facingOf(b.yaw) : dampAngle(r.facing, facingOf(b.yaw), HOLD_TURN_RATE, dt);

    const swimming = mode === "swim";
    const airborne = mode === "air";
    const blendStep = reducedMotion ? 1 : 1 - Math.exp(-SWIM_BLEND_RATE * dt);
    r.swimBlend += ((swimming ? 1 : 0) - r.swimBlend) * blendStep;
    if (Math.abs(r.swimBlend) < 1e-3) r.swimBlend = 0;
    const sink = SWIM_SINK * r.swimBlend;
    const pivot = (walker.rules.swimDepthMilli * MM + SWIM_SINK) * r.swimBlend;

    // Hanging (a ledge, a zipline): lower, so the hands reach the edge or the grip.
    const hangY = mode === "ledge" ? tr.rules.hangDropMilli * MM : mode === "zipline" ? tr.rules.zipCableOverMilli * MM - TROLLEY_GRIP_DROP : null;
    const hangWant = hangY === null ? 0 : Math.min(0, hangY - r.reach);
    r.hangOffset = snapped || reducedMotion ? hangWant : r.hangOffset + (hangWant - r.hangOffset) * (1 - Math.exp(-HANG_EASE * dt));
    r.group.position.set(p.x, p.y - sink + r.hangOffset, p.z);
    r.group.rotation.set(0, r.facing, 0);
    r.group.scale.setScalar(1);
    if (seated) {
      // On the seat (a boat: at its console), turned, tilted and leaning with the body.
      runtime!.bodyMatrix(car)!.decompose(seatTurn.position, seatTurn.quaternion, seatTurn.scale);
      r.group.position.copy(seatAt);
      r.group.quaternion.copy(seatTurn.quaternion);
      r.group.scale.setScalar(layout ? layout.driverScale : BOAT_SCALE);
      const pose = runtime!.pose(car);
      if (pose) r.facing = pose.yaw;
    }
    r.body.setSeat(seated && layout !== null, snapped, layout?.hands);
    r.lift.position.y = pivot;
    r.drop.position.y = -pivot;
    r.lean.rotation.x = SWIM_LEAN * r.swimBlend;

    // The clip: idle held on its calm opening frame under every hold, run, the jump's rise and fall.
    const base: BasePose = airborne ? (b.vy > 0 ? "jumpRise" : "jumpFall") : swimming || moving ? "run" : "idle";
    if (base !== "idle") r.calmSince = time;
    const pose = stabilizePose(r.pose, base, time - r.calmSince);
    const timeScale = pose === "idle" ? 0 : swimming ? (moving ? SWIM_STROKE_SCALE : SWIM_TREAD_SCALE) : poseTimeScale(pose, speed);
    if (pose !== r.pose) {
      r.body.setPose(pose, reducedMotion ? 0 : fadeFor(r.pose, pose), timeScale);
      r.pose = pose;
    } else if (pose === "run") {
      r.body.setPose(pose, 0, timeScale);
    }
    if (airborne && r.airborneSince < 0) r.airborneSince = time;
    if (!airborne && r.airborneSince >= 0) {
      if (time - r.airborneSince > LAND_MIN_AIR && !swimming && !holding) r.body.playOverlay("land");
      r.airborneSince = -1;
    }
    // Ladders: the island's hand-over-hand layer, driven by the height climbed.
    const ladder = data.kind === "ladder" ? tr.ladders[data.ladder] : undefined;
    r.body.setClimb(mode === "ladder", ladder ? p.y - ladder.bottom * MM : 0);

    // The hands, the legs and the breath (hero-poses.ts).
    const q = r.pose3;
    q.still = reducedMotion;
    q.hands = "none";
    q.tuck = 0;
    q.hang = 0;
    q.breath = pose === "idle" && !holding && !swimming && !seated && mode !== "air" && !acting && !player.dead ? 1 : 0;
    // The hero's left (its +x) in the world.
    const lx = Math.cos(r.facing);
    const lz = -Math.sin(r.facing);
    if (data.kind === "ledge") {
      const l = tr.ledges[data.ledge]!;
      const side = lx * l.tx + lz * l.tz >= 0 ? 1 : -1;
      const phase = ((data.t * MM) / SHIMMY_STRIDE) * Math.PI;
      for (const [hand, s] of [
        [q.left, 1],
        [q.right, -1],
      ] as const) {
        const along = data.t * MM + side * s * HAND_SPREAD + SHIMMY_STEP * Math.sin(phase + (s > 0 ? 0 : Math.PI));
        hand.set(l.ax * MM + l.tx * along + l.nx * 0.05, l.y * MM + 0.03, l.az * MM + l.tz * along + l.nz * 0.05);
      }
      q.hands = "both";
      q.hang = 1;
    } else if (data.kind === "mantle") {
      // Hands on the top, just past where you rise (the edge), either side of you.
      const dx = (data.toX - data.fromX) * MM;
      const dz = (data.toZ - data.fromZ) * MM;
      const d = Math.hypot(dx, dz) || 1;
      const ex = data.fromX * MM + (dx / d) * Math.min(d, 0.55);
      const ez = data.fromZ * MM + (dz / d) * Math.min(d, 0.55);
      const y = data.toY * MM + 0.03;
      q.left.set(ex + lx * HAND_SPREAD, y, ez + lz * HAND_SPREAD);
      q.right.set(ex - lx * HAND_SPREAD, y, ez - lz * HAND_SPREAD);
      q.hands = "both";
      q.tuck = 0.55;
    } else if (data.kind === "zipline") {
      q.right.set(p.x, p.y + tr.rules.zipCableOverMilli * MM - TROLLEY_GRIP_DROP, p.z);
      q.left.copy(q.right);
      q.hands = "right";
      q.tuck = 1;
    }
    // The combat clips, bound once they've loaded.
    if (!r.layer && clips.current) {
      const c = clips.current;
      r.layer = new ClipLayer(r.body.modelRoot);
      r.bound = {
        clips: c,
        combo: r.layer.bind(c.combo),
        roll: r.layer.bind(c.roll),
        hit: template.clips.hit ? r.layer.bind(template.clips.hit) : null,
        fall: template.clips.fall ? r.layer.bind(template.clips.fall) : null,
      };
    }
    // What happened: a strike (the procedural swing, without the clips), a hit on him.
    for (const e of walker.log) {
      if (e.seq <= r.seenSeq) continue;
      if (e.kind === "strike" && !r.bound && armed) r.strikeAt = time;
      if (e.kind === "player-hurt") r.hurtAt = time;
    }
    r.seenSeq = walker.seq;
    if (!player.dead) r.deadAt = -1;
    else if (r.deadAt < 0) r.deadAt = 0;
    else if (live) r.deadAt += Math.min(delta, 0.1);
    // The action's clock: its seconds by the sim's ticks, held through a hitstop and eased back after.
    const simT = (fight.t + (walker.viewHeld ? 0 : walker.alpha)) / SIM_HZ;
    const key = fight.action === "idle" ? "" : `${fight.action}:${walker.state.tick - fight.t}`;
    if (key !== r.actionKey) {
      r.actionKey = key;
      r.clock = simT;
    } else if (live) {
      r.clock += dt;
      if (!walker.viewHeld) r.clock += (simT - r.clock) * Math.min(1, 10 * dt);
    }
    const ticks = cx.ticks;
    const want = combatClip(r, fight, player.dead, free, ticks, time, armed);
    stepSlots(r, want, dt, reducedMotion || snapped);
    const top = r.slots[r.slots.length - 1];
    const handWant = top && top.staff ? top.weight : 0;
    r.inHand = reducedMotion ? handWant : r.inHand + (handWant - r.inHand) * Math.min(1, 18 * dt);
    if (r.inHand < 0.002) r.inHand = 0;

    // Without the clips: a strike swings the staff off his back procedurally, his right hand on its grip.
    const swing = r.strikeAt >= 0 && !holding && !seated && !swimming ? (time - r.strikeAt) / STRIKE_SECONDS : -1;
    if (swing >= 1 || (swing < 0 && r.strikeAt >= 0)) r.strikeAt = -1;
    const swinging = swing >= 0 && swing < 1 && r.slung !== null && armed;
    if (swinging) {
      r.drop.updateWorldMatrix(true, false);
      staffSwing(swing, swingLocal, swingGrip);
      q.right.copy(swingGrip).applyMatrix4(r.drop.matrixWorld);
      q.hands = "right";
    }
    // A flask: his right hand up to his mouth over the drink's middle (the flask in it), his head tipped back.
    const drink = free && fight.action === "flask" ? Math.min(1, r.clock / (ticks.flask / SIM_HZ)) : -1;
    const sip = drink < 0 ? 0 : drink < 0.25 ? drink / 0.25 : drink > 0.8 ? Math.max(0, (1 - drink) / 0.2) : 1;
    if (drink >= 0 && r.face) {
      r.face.getWorldPosition(scratchA);
      const fx = Math.sin(r.facing);
      const fz = Math.cos(r.facing);
      // From the flask held out at the chest to his lips (just over the chin, in front of the face).
      const out = 0.32 - 0.2 * sip;
      const side = 0.14 * (1 - sip);
      q.right.set(scratchA.x + fx * out - lx * side, scratchA.y - 0.42 + 0.47 * sip, scratchA.z + fz * out - lz * side);
      q.hands = "right";
    }
    // A line out: the rod in both hands (on his feet, or standing at a boat's console).
    const line = walker.state.side?.fishing ?? null;
    const rodHeld = line !== null && !player.dead && (free || (seated && layout === null));
    q.front = rodHeld;
    if (rodHeld) {
      rodDirection(r.facing, rodElevation(line, walker.state.tick, walker.alpha, walker.chapter.fishing?.rules.castTicks ?? 30), rodDir);
      rodGoals(r.group.position, r.facing, r.group.scale.x, rodDir, q.right, q.left);
      q.hands = "both";
    }
    // No staff yet: a light or a heavy is a shove, both hands thrust out on the hit, his weight behind them.
    const heavy = fight.action === "heavy";
    if (!armed && free && !rodHeld && (heavy || fight.action === "light")) {
      const out = heavy ? shoveReach(r.clock, ticks.heavyHit / SIM_HZ, ticks.heavy / SIM_HZ) : shoveReach(r.clock, ticks.lightHit / SIM_HZ, ticks.light / SIM_HZ);
      r.lean.rotation.x += (heavy ? SHOVE_HEAVY_LEAN : SHOVE_LEAN) * out;
      r.drop.updateWorldMatrix(true, false);
      const y = SHOVE_Y + SHOVE_RISE * out;
      const z = SHOVE_IN + (SHOVE_OUT - SHOVE_IN) * out;
      q.left.set(SHOVE_SPREAD, y, z).applyMatrix4(r.drop.matrixWorld);
      q.right.set(-SHOVE_SPREAD, y, z).applyMatrix4(r.drop.matrixWorld);
      q.hands = "both";
      q.front = true;
    }
    if (live) {
      r.poser.restore();
      r.layer?.restore();
      r.body.update(dt);
      r.layer?.apply(r.slots);
      r.poser.apply(dt, r.drop, q);
      if (sip > 0 && r.head) {
        // The head tips back to drink (put back with the poser's own bones next frame).
        r.head.rotateX(-0.32 * sip);
      }
      if (!r.staffBone) {
        calibrate(r);
        r.slung = r.staff.matrix.clone();
      }
    }
    // His right fist on the rod's grip, for OpenFishing to draw the rod through.
    if (rodHeld && r.hand) {
      const held = heldRod(walker);
      r.hand.updateWorldMatrix(true, false);
      r.hand.getWorldPosition(held.grip);
      r.hand.getWorldQuaternion(blendA.quaternion);
      held.grip.addScaledVector(scratchB.copy(HAND_FINGERS).applyQuaternion(blendA.quaternion), 0.05 * r.group.scale.x);
      held.dir.copy(rodDir);
      held.scale = r.group.scale.x;
      held.on = true;
    }
    // The flask in his hand while he drinks.
    r.flask.visible = drink >= 0 && drink < 0.97 && r.hand !== null;
    if (r.flask.visible && r.hand) {
      r.hand.updateWorldMatrix(true, false);
      r.hand.getWorldPosition(r.flask.position);
      r.hand.getWorldQuaternion(blendA.quaternion);
      scratchB.copy(HAND_FINGERS).applyQuaternion(blendA.quaternion);
      r.flask.position.addScaledVector(scratchB, 0.06);
      // Upright in his fist; at his lips its neck turns to them and its base tips up and out.
      r.flask.rotation.set(0, r.facing, 0);
      r.flask.rotateX(-1.9 * sip);
      r.flask.position.x += Math.sin(r.facing) * 0.08 * sip;
      r.flask.position.z += Math.cos(r.facing) * 0.08 * sip;
      r.flask.scale.setScalar(r.group.scale.x);
    }
    if (r.slung && r.staffBone && r.staffBone !== r.drop) {
      const bone = r.staffBone;
      if (r.inHand > 0 && r.hand && r.shoulder) {
        // Slung (as it rides the chest now) to his fist (along the hand), into the bone's frame.
        bone.updateWorldMatrix(true, false);
        r.hand.updateWorldMatrix(true, false);
        scratchM.multiplyMatrices(bone.matrixWorld, r.slung).decompose(blendA.position, blendA.quaternion, blendA.scale);
        handStaff(r.shoulder, r.hand, r.group.scale.x, blendB);
        blendA.position.lerp(blendB.position, r.inHand);
        blendA.quaternion.slerp(blendB.quaternion, r.inHand);
        blendA.scale.lerp(blendB.scale, r.inHand);
        scratchM.compose(blendA.position, blendA.quaternion, blendA.scale);
        r.staff.matrix.copy(scratchD.copy(bone.matrixWorld).invert().multiply(scratchM));
      } else if (swinging) {
        // Blend from slung (as it rides the chest now) to the swing (in the hero's frame), into the bone's frame.
        bone.updateWorldMatrix(true, false);
        const w = swingWeight(swing);
        scratchM.multiplyMatrices(bone.matrixWorld, r.slung).decompose(blendA.position, blendA.quaternion, blendA.scale);
        scratchD.multiplyMatrices(r.drop.matrixWorld, swingLocal).decompose(blendB.position, blendB.quaternion, blendB.scale);
        blendA.position.lerp(blendB.position, w);
        blendA.quaternion.slerp(blendB.quaternion, w);
        blendA.scale.lerp(blendB.scale, w);
        scratchM.compose(blendA.position, blendA.quaternion, blendA.scale);
        r.staff.matrix.copy(scratchD.copy(bone.matrixWorld).invert().multiply(scratchM));
      } else {
        r.staff.matrix.copy(r.slung);
      }
    }

    // Hidden when the lens is at your head.
    const head = Math.hypot(p.x - cameraAt.x, p.y + HEAD_HEIGHT - cameraAt.y, p.z - cameraAt.z);
    r.group.visible = head > HIDE_DISTANCE;

    // The blob shadow on what's under you.
    const under = openWorld.groundUnder(walker.world, b.x, b.z, b.y) * MM;
    const height = Math.max(0, p.y - under);
    const show = blob && !seated && !swimming && r.swimBlend === 0 && height < SHADOW_FADE;
    r.shadow.visible = show;
    if (show) {
      const k = 1 - height / SHADOW_FADE;
      r.shadow.position.set(p.x, under + 0.04, p.z);
      r.shadow.scale.setScalar(0.7 + 0.3 * k);
      r.shadow.material.opacity = 0.42 * k;
    }
  }, HERO_FRAME_PRIORITY);

  return <primitive object={holder} dispose={null} />;
}

const scratchA = new Vector3();
const rodDir = new Vector3();
const scratchB = new Vector3();
const scratchM = new Matrix4();
const scratchD = new Matrix4();
const swingLocal = new Matrix4();
const swingGrip = new Vector3();
const blendA = { position: new Vector3(), quaternion: new Quaternion(), scale: new Vector3() };
const blendB = { position: new Vector3(), quaternion: new Quaternion(), scale: new Vector3() };
const swingDir = new Vector3();
const swingQuat = new Quaternion();
const UP = new Vector3(0, 1, 0);

type Slot = HeroRig["slots"][number];
type Want = Omit<Slot, "weight"> & { weight: number };

/**
 * The combat clip the hero shows now, if any: dead, the knockdown (held at its end); a light,
 * its combo step's swing; a heavy, the third swing slowed into its wind-up (neither without the
 * staff: the shove is procedural); Rally, the staff raised (the third swing's top); a dodge, the
 * roll; reeling, or hurt just now, a flinch.
 */
function combatClip(r: HeroRig, c: campaign.PlayerCombat, dead: boolean, free: boolean, t: campaign.CombatTicks, now: number, armed: boolean): Want | null {
  const b = r.bound;
  if (!b) return null;
  if (dead) return b.fall ? { key: "dead", clip: b.fall, time: Math.min(b.fall.clip.duration, r.deadAt), weight: 1, staff: false } : null;
  if (!free) return null;
  const swings = b.clips.swings;
  const s = Math.max(0, r.clock);
  switch (c.action) {
    case "light":
      // Without the staff: the shove (OpenHero's frame), no swing.
      if (!armed) return null;
      return { key: r.actionKey, clip: b.combo, time: strikeClipTime(swings[Math.min(swings.length - 1, c.combo)]!, s, t.lightHit / SIM_HZ, t.light / SIM_HZ, false), weight: 1, staff: true };
    case "heavy":
      if (!armed) return null;
      return { key: r.actionKey, clip: b.combo, time: strikeClipTime(swings[swings.length - 1]!, s, t.heavyHit / SIM_HZ, t.heavy / SIM_HZ, true), weight: 1, staff: true };
    case "rally":
      return { key: r.actionKey, clip: b.combo, time: swings[swings.length - 1]!.top, weight: 1, staff: armed };
    case "dodge":
      return { key: r.actionKey, clip: b.roll, time: dodgeClipTime(b.clips.rollWindow, s, t.dodgeMove / SIM_HZ, t.dodge / SIM_HZ), weight: 1, staff: false };
    case "hit":
      return b.hit ? { key: r.actionKey, clip: b.hit, time: Math.min(1, s / (t.hit / SIM_HZ)) * b.hit.clip.duration * FLINCH_SHARE, weight: FLINCH_WEIGHT, staff: false } : null;
    case "flask":
      return null;
    default:
      break;
  }
  if (b.hit && r.hurtAt >= 0 && now - r.hurtAt < FLINCH_SECONDS) {
    return { key: `hurt:${r.hurtAt}`, clip: b.hit, time: ((now - r.hurtAt) / FLINCH_SECONDS) * b.hit.clip.duration * FLINCH_SHARE, weight: FLINCH_WEIGHT, staff: false };
  }
  return null;
}

/** The clips playing: a new one goes on top and fades in, the rest fade out under it (snap: at once). */
function stepSlots(r: HeroRig, want: Want | null, dt: number, snap: boolean): void {
  const slots = r.slots;
  let top = slots[slots.length - 1];
  if (want && (!top || top.key !== want.key)) {
    if (slots.length >= 2) slots.shift();
    top = { ...want, weight: snap ? want.weight : 0 };
    slots.push(top);
  }
  for (const slot of slots) {
    const live = slot === top && want !== null;
    if (live) {
      slot.time = want.time;
      slot.clip = want.clip;
      slot.staff = want.staff;
    }
    const target = live ? want.weight : 0;
    const rate = target > slot.weight ? 1 / CLIP_IN : 1 / CLIP_OUT;
    slot.weight = snap ? target : target > slot.weight ? Math.min(target, slot.weight + rate * dt) : Math.max(target, slot.weight - rate * dt);
  }
  for (let i = slots.length - 1; i >= 0; i -= 1) {
    const slot = slots[i]!;
    if (slot.weight <= 0 && !(slot === top && want !== null)) slots.splice(i, 1);
  }
}

/** The staff in his right fist (world): on from his shoulder through his hand, its butt just behind the fist. */
function handStaff(shoulder: Object3D, hand: Object3D, scale: number, out: { position: Vector3; quaternion: Quaternion; scale: Vector3 }): void {
  hand.getWorldPosition(scratchA);
  shoulder.getWorldPosition(scratchB);
  swingDir.subVectors(scratchA, scratchB);
  if (swingDir.lengthSq() < 1e-8) swingDir.set(0, 0, 1);
  swingDir.normalize();
  out.position.copy(scratchA).addScaledVector(swingDir, (STAFF_LENGTH / 2 - STAFF_BUTT) * STAFF_SCALE * scale);
  out.quaternion.setFromUnitVectors(UP, swingDir);
  out.scale.setScalar(STAFF_SCALE * scale);
}

/** How much of the way from slung to swung the staff is, `t` (0..1) into a strike. */
function swingWeight(t: number): number {
  const s = (k: number) => {
    const c = Math.max(0, Math.min(1, k));
    return c * c * (3 - 2 * c);
  };
  if (t < STRIKE_DRAW) return s(t / STRIKE_DRAW);
  if (t > 1 - STRIKE_BACK) return s((1 - t) / STRIKE_BACK);
  return 1;
}

/**
 * The staff `t` (0..1) into a strike, in the hero's frame (facing +z, his left +x): `out` its
 * matrix (its middle, its shaft along its local y, scaled), `grip` where his right hand holds it.
 */
function staffSwing(t: number, out: Matrix4, grip: Vector3): void {
  const u = Math.max(0, Math.min(1, (t - STRIKE_DRAW * 0.6) / STRIKE_SWEEP));
  const sweep = 1 - (1 - u) * (1 - u) * (1 - u);
  const phi = SWEEP_FROM + (SWEEP_TO - SWEEP_FROM) * sweep;
  const cos = Math.cos(SWEEP_TILT);
  swingDir.set(Math.sin(phi) * cos, Math.sin(SWEEP_TILT), Math.cos(phi) * cos).normalize();
  grip.set(0.34 * Math.sin(phi * 0.8) - 0.06, 1.1, 0.2 + 0.24 * Math.cos(phi * 0.8));
  swingQuat.setFromUnitVectors(UP, swingDir);
  scratchA.copy(grip).addScaledVector(swingDir, GRIP_OFFSET * (STAFF_SCALE / 0.6));
  out.compose(scratchA, swingQuat, scratchB.setScalar(STAFF_SCALE));
}

/**
 * Once the body has its first pose: how far overhead his hands reach (shoulder height plus the
 * arm's length, m over the feet), and the staff fixed to his chest bone where STAFF_AT puts it
 * (slung across his back, whatever that bone's own axes are).
 */
function calibrate(r: HeroRig): void {
  const model = r.body.modelRoot;
  const chest = model.getObjectByName("Spine02") ?? model.getObjectByName("Spine01") ?? model.getObjectByName("Spine");
  r.drop.updateWorldMatrix(true, true);
  const arm = model.getObjectByName("LeftArm");
  const fore = model.getObjectByName("LeftForeArm");
  const hand = model.getObjectByName("LeftHand");
  if (arm && fore && hand) {
    const shoulder = r.drop.worldToLocal(arm.getWorldPosition(scratchA)).y;
    const length = arm.getWorldPosition(scratchA).distanceTo(fore.getWorldPosition(scratchB)) + fore.getWorldPosition(scratchA).distanceTo(hand.getWorldPosition(scratchB));
    if (Number.isFinite(shoulder) && length > 0.1) r.reach = shoulder + length * 0.95;
  }
  if (!chest) {
    r.drop.add(r.staff);
    r.staff.position.set(STAFF_AT.x, STAFF_AT.y, STAFF_AT.z);
    r.staff.rotation.set(STAFF_AT.pitch, 0, STAFF_AT.roll);
    r.staff.scale.setScalar(STAFF_SCALE);
    r.staffBone = r.drop;
    return;
  }
  // The placement in the hero's frame, then brought into the bone's.
  scratchD.makeRotationZ(STAFF_AT.roll).premultiply(scratchM.makeRotationX(STAFF_AT.pitch)).scale(scratchA.setScalar(STAFF_SCALE)).setPosition(STAFF_AT.x, STAFF_AT.y, STAFF_AT.z);
  scratchD.premultiply(r.drop.matrixWorld);
  scratchM.copy(chest.matrixWorld).invert().multiply(scratchD);
  r.staff.matrixAutoUpdate = false;
  r.staff.matrix.copy(scratchM);
  chest.add(r.staff);
  r.staffBone = chest;
}

useGLTF.preload(YETI_URL, false);
// (Its own loader, which keeps what it loads.) With the body, not after it.
if (typeof window !== "undefined") void loadCombatClips();
