"use client";
/**
 * The open world on foot (the default view), inside the Canvas:
 *
 * - Input: the shared controller (game/input ManualController, attachController), wired as
 *   the island's IslandControls: WASD or the arrows move relative to the camera, Shift sprints,
 *   Space jumps, E interacts (grab a ladder or a ledge, ride a zipline, call or ride a lift, get
 *   in a vehicle, start a trial, open a door, pull a lever; held for a valve or a cache), C drops
 *   (let go, or hang from the edge you stand by; quits a trial when there's nothing to let go
 *   of), the left button or J strikes with the staff (crates break, barrels light; held 0.38 s,
 *   a heavy), the right button or K the heavy plasma strike, Q dodges (Space stays jump), the
 *   middle button or Tab locks on (and off), F rallies, R drinks a flask; click the view to look
 *   with the mouse (pointer lock; Esc lets go and pauses), or drag it; a pad's sticks, A jumps,
 *   X interacts, B dodges on your feet (lets go while you hold on, or by an edge outside a
 *   fight), RB strikes (held: a heavy), RT the heavy, LB rallies, R3 locks on, Y drinks. Touch:
 *   the shared floating stick on the left, a drag on the right looks, the HUD's Attack, Heavy,
 *   Dodge, Jump, Lock, Rally, Interact, Drop and Flask buttons. Keys 1-8 travel to the
 *   districts. Only movement, sprint, jump and the open world's own actions are bound
 *   (OPEN_KEY_BINDINGS): the digits are the travel keys here.
 * - Lock-on: a press takes the foe in the fight nearest the middle of the view (combat-view
 *   pickLockTarget; with none there, the sim's own pick in front of you); the camera keeps you and the target framed (combat-view lockView, eased; the arm
 *   longer, still pulled in by the solids), the HUD's reticle rides the target (written here,
 *   after the camera), and a flick of the mouse, the right stick or a drag switches to the next
 *   engaged foe that way (FlickDetector, nextLockTarget). The sim breaks the lock past 25 m or
 *   when the foe falls; then the next engaged foe takes it, if there is one.
 * - Bosses: in a big boss's fight (its bar up, or locked on to it) the arm is longer and higher
 *   (boss-view.ts BOSS_LOOK) so all of it stays in the frame; locked on, a big one is aimed at
 *   level (the lens looking up at it would dip into the floor) and the reticle sits on its chest.
 *   window.__owCam = {x, y, z, tx, ty, tz} holds the camera (captures).
 * - Falling (state.player.dead): the view slows to a third (walker.timeScale) while the
 *   knockdown plays; OpenWorldView fades and shows the card.
 * - At the wheel the stick is the controls, not a direction: W/S (the stick's vertical, or a
 *   pad's RT/LT) throttle and brake then reverse, A/D steer, Shift boosts, Space (the Jump
 *   button, pad A) holds the handbrake, E gets out. The camera rides behind the vehicle
 *   (drive-view.ts driveCamera): further back by kind and with speed, over the roof, lagging the turns,
 *   pulled in by the solids like the arm on foot; the mouse or a drag orbits it, and it comes
 *   back round behind ~1.5 s after you let go. A crash shakes it and thuds.
 * - The sim: the walker (walker.ts: game-core's campaign sim) at 60 Hz, fed once a frame before
 *   it steps.
 * - You: OpenHero. The vehicles: OpenVehicles (seated in yours). The traversal's moving parts:
 *   OpenTraversal. The trials' rings: OpenTrials. A line out: OpenFishing. The world objects: OpenObjects. The foes:
 *   OpenFoes. The bosses: OpenBosses. The sound: the runtime's soundscape (audio/soundscape.ts),
 *   run after the camera with the listener on it; at the wheel it gets the throttle, boost and
 *   handbrake, H (a pad's R3) holds the horn, and R (the flask's key, no use at the wheel) or a
 *   pad's d-pad right and left switch the radio's station. The sim's events shake the camera (a
 *   container landing or a seal slamming by how near; a boss falling is a moment of slow motion,
 *   victoryPace); a blast shakes the camera by how near it was, a crash at the wheel by how hard; a
 *   hit, a stagger, a bolt or a hit on you kicks it back a little by how near (foes-view
 *   kickFor; none under reduced motion); a pad rumbles with them (rumble-view.ts openRumble: hits
 *   dealt and taken, the dodge, blocks, blasts by distance, crashes, hard landings, a boss's slams
 *   and phases, death, pickups). The camera: the chase arm (open-chase.ts),
 *   stretched and steered per mode (cameraMode below; at the wheel driveCamera), which also writes
 *   where the sun's shadow box goes and the overlay's stats.
 *
 * - Talking (state.dialogue: the sim freezes the world): the stick and the presses drive the
 *   conversation instead (story-runtime.ts talkPress): Interact, Space, the attack button, a pad's
 *   Cross or Square, a click or a tap on the view show the whole line, then advance it (or pick
 *   the highlighted choice); up and down (W/S, the arrows, the stick, the d-pad) move the
 *   highlight. The camera eases round to a two-shot from the side, about 3.5 m out, both faces
 *   in it and the one speaking a little off-centre (story-view talkShot), on one side of the line
 *   for the whole conversation (the side with room for it), pulled in along its line when a wall
 *   is in the way (OpenChaseCamera clearance, traceArm), and back when it's over. The crew: OpenCrew. The rocket's beacon:
 *   OpenRocketBeacon.
 * - The workbench's sheet (story.bench): the camera turns to a three-quarter view of you, left of
 *   the sheet, so the staff's skin shows as you equip it.
 * - The chapter's ending (story.endingAt): the camera eases out to the rocket and round it while
 *   the beacon sweeps gold (story-view endingShot); your input waits, the sim runs on.
 *
 * Paused (or a dialog open), every key and finger is let go and nothing moves. Frozen (the
 * respawn's fade), the sim runs on but takes no input. Coming back from either, whatever is still
 * held (the pad's A that respawned you) is swallowed until it's let go: no jump on the way back.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { BUTTON, campaign, openWorld } from "@lofi/game-core";
import { Suspense, useCallback, useEffect, useMemo } from "react";
import { Vector3, type PerspectiveCamera } from "three";
import { wrapAngle } from "@/game/world/coords";
import { dampAngle } from "@/game/actors/anim-logic";
import { KEY_BINDINGS, MOUSE_SENSITIVITY, attachController, getManualController, playRumble, pollPads, setManualController, turnLook, type ControlAction, type ManualController } from "@/game/input";
import { openRumble } from "./rumble-view";
import { TOUCH_LOCK_RANGE, touchBuzz } from "./touch-assist";
import { chaseFov } from "@/game/battle/chase-camera";
import { FlickDetector, inFight, lockView, nextLockTarget, pickLockTarget, type LockView } from "./combat-view";
import { OpenBosses } from "./OpenBosses";
import { BOSS_LOOK, bossEventPlace, bossShake, isBigBoss, victoryPace } from "./boss-view";
import type { OpenBossesRuntime } from "./open-bosses";
import { OpenFoes } from "./OpenFoes";
import { OpenHero } from "./OpenHero";
import { foeEventPlace, isFinisher, kickFor } from "./foes-view";
import type { OpenFoesRuntime } from "./open-foes";
import { OpenObjects } from "./OpenObjects";
import type { OpenObjectsRuntime } from "./open-objects";
import { blastShake, eventPlace, type ToastQueue } from "./objects-view";
import type { OpenSoundscape } from "@/game/open-world/audio/soundscape";
import { OpenTraversal } from "./OpenTraversal";
import { Stages } from "./Stages";
import { OpenTrials } from "./OpenTrials";
import { OpenFishing } from "./OpenFishing";
import { OpenVehicles } from "./OpenVehicles";
import { DRIVE_FOLLOW, DRIVE_PITCH, DRIVE_RECENTRE_SECONDS, crashShake, driveCamera, driveThrottle } from "./drive-view";
import { OPEN_CHASE, type OpenChaseCamera } from "./open-chase";
import type { OpenVehiclesRuntime } from "./open-vehicles";
import type { OpenSettings } from "./settings";
import { EXIT_HOLD_SECONDS, HOLDING_MODES, facingOf, playPrompt } from "./traversal-view";
import { travelIndex, worldStick, type FoePose, type OpenWalker, type TravelSpot, type VehiclePose } from "./walker";
import { OpenCrew } from "./OpenCrew";
import { OpenRocketBeacon, ROCKET_HEIGHT } from "./OpenRocketBeacon";
import { sendPending, talkPress, type StoryRuntime } from "./story-runtime";
import { TALK_LOOK_Y, endingShot, talkShot, type Shot } from "./story-view";

/** Before the hero (-0.5) and the camera (-0.25). */
const SIM_FRAME_PRIORITY = -2;
/** Held when play comes back (from a menu, the fall's card, a respawn's fade): ignored until let go. */
const SWALLOWED_ACTIONS: readonly ControlAction[] = ["jump", "attack", "heavy", "dodge", "interact", "drop", "lock", "rally", "flask"];
const CAMERA_FRAME_PRIORITY = -0.25;

/** The keys for traversal's interact and drop, the staff's strike and a flask, the heavy, the dodge, lock-on and Rally, and their keycaps. */
const OPEN_INTERACT_KEY = "KeyE";
const OPEN_DROP_KEY = "KeyC";
const OPEN_ATTACK_KEY = "KeyJ";
const OPEN_FLASK_KEY = "KeyR";
const OPEN_HEAVY_KEY = "KeyK";
const OPEN_DODGE_KEY = "KeyQ";
const OPEN_LOCK_KEY = "Tab";
const OPEN_RALLY_KEY = "KeyF";
/** At the wheel: the horn (held). */
const OPEN_HORN_KEY = "KeyH";
export const OPEN_INTERACT_KEYCAP = "E";
export const OPEN_DROP_KEYCAP = "C";
export const OPEN_ATTACK_KEYCAP = "J";
export const OPEN_FLASK_KEYCAP = "R";
export const OPEN_HEAVY_KEYCAP = "K";
export const OPEN_DODGE_KEYCAP = "Q";
export const OPEN_LOCK_KEYCAP = "Tab";
export const OPEN_RALLY_KEYCAP = "F";
export const OPEN_HORN_KEYCAP = "H";

/**
 * The open world's desktop keys: the battle's movement, Shift and Space, E interacts, C
 * drops, J strikes, K the heavy, Q dodges, Tab locks on, F rallies, R drinks (at the wheel: the
 * radio's next station), H the horn; nothing else (the digits travel).
 */
export const OPEN_KEY_BINDINGS: Readonly<Record<string, ControlAction>> = {
  ...Object.fromEntries(
    Object.entries(KEY_BINDINGS).filter(([, action]) => action === "forward" || action === "back" || action === "left" || action === "right" || action === "sprint" || action === "jump"),
  ),
  [OPEN_INTERACT_KEY]: "interact",
  [OPEN_DROP_KEY]: "drop",
  [OPEN_ATTACK_KEY]: "attack",
  [OPEN_FLASK_KEY]: "flask",
  [OPEN_HEAVY_KEY]: "heavy",
  [OPEN_DODGE_KEY]: "dodge",
  [OPEN_LOCK_KEY]: "lock",
  [OPEN_RALLY_KEY]: "rally",
  [OPEN_HORN_KEY]: "horn",
};

/** With the pointer locked (the first click locks it): the left button strikes, the right the heavy, the middle locks on. */
export const OPEN_MOUSE_BINDINGS: Readonly<Record<number, ControlAction>> = { 0: "attack", 1: "lock", 2: "heavy" };

/** Locked on, the view turns to keep the target framed this fast (1/s). */
const LOCK_TURN = 7;
/** Touch's lock assist leaves you unlocked this long (s) after you let go yourself. */
const TOUCH_RELOCK_SECONDS = 8;
/** A fall's slow motion: the sim's pace while the knockdown plays. */
const FALL_PACE = 0.32;

/**
 * The camera per mode: the arm's extra length, the pivot's extra height (m), the shoulder
 * offset's share, the lens' extra field of view (degrees), and how fast (1/s) the view turns to
 * face the way you face (the wall on a ladder or a ledge, along the cable on a zipline): for the
 * first STEER_SECONDS of a ladder or a ledge, all the way down a zipline.
 */
export interface CameraMode {
  arm: number;
  lift: number;
  shoulder: number;
  fov: number;
  steer: number;
}

const FREE: CameraMode = { arm: 0, lift: 0, shoulder: 1, fov: 0, steer: 0 };
const CAMERA_MODES: Readonly<Partial<Record<campaign.PlayerMode, CameraMode>>> = {
  ladder: { arm: 1.6, lift: 0.4, shoulder: 0.25, fov: 0, steer: 5 },
  ledge: { arm: 2.2, lift: 0.9, shoulder: 0.2, fov: 4, steer: 5 },
  mantle: { arm: 1.2, lift: 0.5, shoulder: 0.4, fov: 0, steer: 0 },
  zipline: { arm: 2.8, lift: 0.5, shoulder: 1.1, fov: 8, steer: 1.6 },
};
const STEER_SECONDS = 0.6;
/** How fast the camera eases between modes (1/s). */
const MODE_EASE = 4;

function cameraMode(mode: campaign.PlayerMode): CameraMode {
  return CAMERA_MODES[mode] ?? FREE;
}

export interface PlayStats {
  calls: number;
  tris: number;
  frameMs: number;
  x: number;
  y: number;
  z: number;
  speed: number;
  mode: string;
  /** At the wheel: the vehicle's speed (km/h), its health's share (0..1), its kind ("" on foot). */
  kmh: number;
  health: number;
  vehicle: string;
  /** Draw calls the vehicles, the world objects and the foes took. */
  vehicleCalls: number;
  objectCalls: number;
  foeCalls: number;
  bossCalls: number;
  /** Draw calls the crew took, and how many of them drew as skinned bodies. */
  crewCalls: number;
  crewSkinned: number;
  /** The renderer's textures and geometries in memory, and the drawing buffer's pixel ratio. */
  textures: number;
  geometries: number;
  dpr: number;
  /** The quality tier drawing, and whether the battery saver's 30 fps cap is on (OpenWorldView). */
  tier: string;
  capped: boolean;
  /** Frames drawn so far (the battery saver draws fewer than the display shows). */
  frames: number;
}

export interface PlayRuntime {
  walker: OpenWalker;
  controller: ManualController;
  camera: OpenChaseCamera;
  /** The vehicles and the world objects as drawn (OpenVehicles and OpenObjects set them). */
  vehicles: { current: OpenVehiclesRuntime | null };
  objects: { current: OpenObjectsRuntime | null };
  foes: { current: OpenFoesRuntime | null };
  bosses: { current: OpenBossesRuntime | null };
  /** The island's sound (run once a frame after the camera). */
  audio: OpenSoundscape;
  spots: TravelSpot[];
  /** Paused (the menu is open, the tab hidden): nothing moves. */
  paused: boolean;
  /** Frozen (fading out to a respawn): the sim runs on, your input doesn't reach it. */
  frozen: boolean;
  /** Suspended (a phone held upright, the view restoring after a GPU reset): nothing moves, no menu. */
  suspended: boolean;
  /** The HUD's toasts ("+5 scrap", "Saved"). */
  toasts: ToastQueue;
  /** The lock-on reticle (the HUD's): OpenPlay moves it onto the locked foe after the camera, every frame. */
  reticle: { current: HTMLElement | null };
  /** The story's client side: the dialogue sheet's typing, the crew's tags, the world marker, the compass, the ending. */
  story: StoryRuntime;
  /** At the wheel in a start ring or on a shoal: Interact held toward getting out (0..1; 1 gets out). */
  outHold: number;
  /** The vehicle you drove last (the map's parked car), -1 none. */
  parked: number;
  stats: PlayStats;
  /** Puts you in a district (index into spots), facing across it. */
  travel(index: number): void;
}

function dialogOpen(): boolean {
  return document.querySelector("dialog[open]") !== null;
}

export function OpenPlay({
  runtime,
  settings,
  focus,
  castShadow,
  blob,
  reducedMotion,
  onPointerLock,
  later = true,
  onBuilt,
}: {
  runtime: PlayRuntime;
  settings: OpenSettings;
  /** Written every frame: where the sun's shadow box goes (m). */
  focus: { x: number; z: number };
  castShadow: boolean;
  blob: boolean;
  reducedMotion: boolean;
  onPointerLock: (locked: boolean) => void;
  /** Load what can wait (the vehicles' models): true once the island has drawn. */
  later?: boolean;
  /** Everything that loads up front has been built. */
  onBuilt?: () => void;
}) {
  const canvas = useThree((state) => state.gl.domElement);
  const gl = useThree((state) => state.gl);
  const camera = useThree((state) => state.camera) as PerspectiveCamera;
  const size = useThree((state) => state.size);
  const scene = useThree((state) => state.scene);
  const { walker, controller, camera: rig, stats } = runtime;
  // Development builds: window.__owGl = {gl, scene, camera} (memory accounting in perf runs, captures).
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return undefined;
    const w = window as { __owGl?: unknown };
    w.__owGl = { gl, scene, camera };
    return () => {
      w.__owGl = undefined;
    };
  }, [gl, scene, camera]);
  const viewYaw = useCallback(() => controller.yaw, [controller]);
  // The camera's mode blend: eased toward the mode's numbers, and when the mode began.
  const blend = useMemo(
    () => ({
      arm: 0,
      lift: 0,
      shoulder: 1,
      fov: 0,
      mode: walker.mode as campaign.PlayerMode,
      since: 0,
      time: 0,
      floors: new Float64Array(walker.chapter.traversal.lifts.length),
      /** Driving: the yaw and pitch the camera left last frame, when you last looked round yourself, the shake and the last event seen. */
      leftYaw: 0,
      leftPitch: 0,
      lookedAt: -10,
      shake: 0,
      /** The kick (0..1): a quick push back that dies away. */
      kick: 0,
      seenSeq: walker.seq,
      /** Locked on: the yaw the view was left at (a flick is how far you turned it since), and a lock to take again once its foe fell. */
      locked: -1,
      lockYaw: 0,
      relock: false,
      /** Dead for this long (s): the slow motion. */
      deadFor: 0,
      /** At the wheel in a start ring or on a shoal: how long Interact has been held since its press (s), -1 none. */
      outHeld: -1,
      /** Back from a menu, the fall's card or a respawn's fade: what's still held then is swallowed until let go. */
      swallow: false,
      swallowed: new Set<ControlAction>(),
      /** When (blend.time) a boss fell last: victory's slow motion. */
      victoryAt: -100,
      /** A big boss's fight pulls the camera back (eased 0..1). */
      big: 0,
      bigArm: 0,
      bigLift: 0,
      /** The highest you've been since you were last on something (m): a landing's drop, for the rumble. */
      airTop: 0,
      /** When (blend.time) you last let go of a lock yourself: touch's lock assist waits a while after. */
      unlockedAt: -100,
      /** Talking: the stick's last push (-1 up, 1 down, 0 back in the middle), the conversation's share of the camera (eased 0..1) and its shot. */
      talkPush: 0,
      talkOn: false,
      talkUp: false,
      talkDown: false,
      talk: 0,
      talkSide: 0,
      shot: { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0 } as Shot,
      /** The ending: its share of the camera (eased back to 0 after), where the camera was when it began, and its shot. */
      ending: 0,
      endingFrom: null as Shot | null,
      endingShot: { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0 } as Shot,
    }),
    [walker],
  );
  const flick = useMemo(() => new FlickDetector(), []);
  const cx = useMemo(() => campaign.combatCtxOf(walker.chapter), [walker]);

  useEffect(() => {
    setManualController(controller);
    const enabled = () => !runtime.paused && !dialogOpen();
    const detach = attachController(controller, canvas, { enabled, onPointerLock });
    // Without the pointer lock (refused, or not asked for yet), a mouse drag on the view looks.
    let drag: { id: number; x: number; y: number } | null = null;
    const press = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button === 0 && !controller.pointerLocked && enabled()) drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    const move = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return;
      if (!controller.pointerLocked && enabled()) {
        const look = turnLook({ yaw: controller.yaw, pitch: controller.pitch }, e.clientX - drag.x, e.clientY - drag.y, MOUSE_SENSITIVITY);
        controller.yaw = look.yaw;
        controller.pitch = look.pitch;
      }
      drag.x = e.clientX;
      drag.y = e.clientY;
    };
    const release = (e: PointerEvent) => {
      if (drag?.id === e.pointerId) drag = null;
    };
    // Talking: a click or a tap on the view moves the conversation on (and doesn't look, lock the pointer or strike).
    const talkTap = (e: PointerEvent) => {
      if (!runtime.walker.state.dialogue || !enabled()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      talkPress(runtime.story, runtime.walker);
    };
    const travel = (e: KeyboardEvent) => {
      if (e.repeat || e.altKey || e.metaKey || e.ctrlKey || !enabled() || runtime.walker.state.dialogue || runtime.story.endingAt >= 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("input, select, textarea, [contenteditable='true']")) return;
      const index = travelIndex(e.code);
      if (index < 0 || index >= runtime.spots.length) return;
      e.preventDefault();
      runtime.travel(index);
    };
    canvas.addEventListener("pointerdown", talkTap, { capture: true });
    canvas.addEventListener("pointerdown", press);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("keydown", travel);
    return () => {
      canvas.removeEventListener("pointerdown", talkTap, { capture: true });
      canvas.removeEventListener("pointerdown", press);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("keydown", travel);
      detach();
      if (getManualController() === controller) setManualController(null);
    };
  }, [canvas, controller, runtime, onPointerLock]);

  // The sim: this frame's input, then every tick the frame holds.
  useFrame((_, delta) => {
    if (runtime.paused || runtime.suspended || dialogOpen()) {
      controller.releaseAll();
      blend.swallow = true;
      walker.paused = true;
      walker.advance(delta);
      return;
    }
    walker.paused = false;
    // Dead: the view slows while the knockdown plays (not under reduced motion).
    if (walker.state.player.dead) {
      blend.deadFor += delta;
      walker.timeScale = reducedMotion ? 1 : Math.max(FALL_PACE, 1 - blend.deadFor * 3);
    } else if (blend.deadFor > 0 || walker.timeScale !== 1 || blend.time - blend.victoryAt < 3) {
      blend.deadFor = 0;
      // A boss just fell: a moment of slow motion.
      walker.timeScale = reducedMotion ? 1 : victoryPace(blend.time - blend.victoryAt);
    }
    if (runtime.frozen || runtime.story.endingAt >= 0) {
      controller.releaseAll();
      blend.swallow = true;
      walker.release();
      walker.advance(delta);
      return;
    }
    // The page's active pad (the one that last had input; a PlayStation pad's raw layout remapped).
    controller.pollPad(pollPads(), delta);
    // Held through a menu, the fall's card or a respawn's fade (a pad's A that respawned you): swallowed until let go.
    const swallowed = blend.swallowed;
    if (blend.swallow) {
      blend.swallow = false;
      swallowed.clear();
      for (const action of SWALLOWED_ACTIONS) if (controller.holding(action)) swallowed.add(action);
    }
    for (const action of swallowed) if (!controller.holding(action)) swallowed.delete(action);
    const held = (action: ControlAction) => controller.holding(action) && !swallowed.has(action);
    const pressed = (action: ControlAction) => controller.takePress(action) && !swallowed.has(action);
    // Talking: the presses move the conversation on, up and down the highlight; nothing else moves.
    if (walker.state.dialogue) {
      // Fresh presses only (what was held coming in doesn't count).
      const tap = (action: ControlAction) => controller.takePress(action);
      const padUp = controller.holding("rush");
      const padDown = controller.holding("fly");
      if (!blend.talkOn) {
        blend.talkOn = true;
        blend.talkUp = padUp;
        blend.talkDown = padDown;
      }
      const up = padUp && !blend.talkUp;
      const down = padDown && !blend.talkDown;
      blend.talkUp = padUp;
      blend.talkDown = padDown;
      const sy = controller.stick().y;
      // (Interact and attack are takes; the jump is a read's bit, and read() clears the takes: so after.)
      const pressedOn = tap("interact");
      const struck = tap("attack");
      const jumped = (controller.read().buttons & BUTTON.jump) !== 0;
      const advance = pressedOn || struck || jumped;
      // The d-pad's up and down, and the stick (W/S, the arrows) pushed past half way, once per push.
      let step = up ? -1 : down ? 1 : 0;
      const push = sy > 0.55 ? -1 : sy < -0.55 ? 1 : 0;
      if (push !== 0 && push !== blend.talkPush) step = push;
      blend.talkPush = Math.abs(sy) > 0.3 ? (push || blend.talkPush) : 0;
      for (const action of SWALLOWED_ACTIONS) controller.takePress(action);
      controller.takePress("station-next");
      controller.takePress("station-prev");
      walker.setInput(0, 0, false);
      walker.holdInteract(false);
      walker.holdAttack(false);
      runtime.audio.setHorn(false);
      // What's still held when it ends (the press that closed it) is swallowed until let go.
      blend.swallow = true;
      if (step !== 0) walker.choiceStep(step);
      if (advance) talkPress(runtime.story, walker);
      sendPending(runtime.story, walker);
      walker.advance(delta);
      return;
    }
    blend.talkPush = 0;
    blend.talkOn = false;
    const driving = walker.driving >= 0;
    if (driving) runtime.parked = walker.driving;
    // Locked on, the lock steers the view (and a turn of it is a flick).
    if (!driving && walker.state.player.lock < 0) controller.followMove(delta);
    // Interact, drop and the combat presses have no ManualInput bit: take them before read() clears them.
    const interact = pressed("interact");
    let drop = pressed("drop");
    const attack = pressed("attack");
    const flask = pressed("flask");
    const heavy = pressed("heavy");
    let dodge = pressed("dodge");
    const lock = pressed("lock");
    const rally = pressed("rally");
    const stationNext = pressed("station-next");
    const stationPrev = pressed("station-prev");
    // A pad's B is both: holding on (or by an edge or in a course, outside a fight) it lets go; on your feet, a dodge.
    if (drop && dodge) {
      const letGo = HOLDING_MODES.has(walker.mode) || walker.mode === "mantle" || (!inFight(walker.state, cx) && playPrompt(walker.chapter, walker.state).drop !== null);
      if (letGo) dodge = false;
      else drop = false;
    }
    const input = controller.read();
    const stick = controller.stick();
    const max = walker.rules.stickMax;
    if (driving) {
      // The stick raw: its vertical (or the pad's triggers) the throttle, its horizontal the steer.
      const triggers = controller.padTriggers();
      const boost = (input.buttons & BUTTON.sprint) !== 0 && triggers.left === 0;
      const throttle = driveThrottle(stick.y, triggers);
      walker.setInput(stick.x * max, throttle * max, boost, held("jump"));
      // The sound at the wheel: the engine's gas, the horn, the radio (R: the flask has no use here).
      runtime.audio.setDrive(throttle, stick.x, boost, held("jump"));
      runtime.audio.setHorn(held("horn"));
      if (flask || stationNext) runtime.audio.cycleRadio(1, walker);
      if (stationPrev) runtime.audio.cycleRadio(-1, walker);
    } else {
      const move = worldStick(stick.x, stick.y, controller.yaw, max);
      walker.setInput(move.dx, move.dz, (input.buttons & BUTTON.sprint) !== 0);
      if ((input.buttons & BUTTON.jump) !== 0 && !swallowed.has("jump")) walker.jump();
    }
    // At the wheel in a start ring or over a shoal, a press starts the trial or casts once it's
    // let go; Interact held EXIT_HOLD_SECONDS gets out instead (runtime.outHold: its progress).
    if (interact && driving && playPrompt(walker.chapter, walker.state).holdOut) blend.outHeld = 0;
    else if (interact) walker.interact();
    if (blend.outHeld >= 0) {
      if (!driving) blend.outHeld = -1;
      else if (held("interact")) {
        blend.outHeld += Math.min(0.1, delta);
        if (blend.outHeld >= EXIT_HOLD_SECONDS) {
          walker.getOut();
          blend.outHeld = -1;
        }
      } else {
        walker.interact();
        blend.outHeld = -1;
      }
    }
    runtime.outHold = blend.outHeld >= 0 ? Math.min(1, blend.outHeld / EXIT_HOLD_SECONDS) : 0;
    if (drop) walker.drop();
    // A pad's triggers are the throttle and brake at the wheel: strikes only on foot.
    if (!driving) {
      if (attack) walker.attack();
      if (heavy) walker.heavy();
      if (dodge) walker.dodge();
      if (rally) walker.rally();
      // Locking on takes the foe in the middle of the view (else the sim's pick, in front of you); locked, a press lets go.
      if (lock || blend.relock) {
        const was = walker.state.player.lock;
        const pick = was < 0 ? pickLockTarget(walker.state, cx, controller.yaw) : -1;
        if (pick >= 0) walker.setLock(pick);
        else if (lock) walker.lock();
        if (lock && was >= 0) blend.unlockedAt = blend.time;
      }
      // Touch: the first strike at a foe in front of you locks on to it (the camera frames the
      // fight, a thumb can't aim a camera mid-combo); not again for a while after you let go.
      if ((attack || heavy) && controller.lastDevice === "touch" && walker.state.player.lock < 0 && blend.time - blend.unlockedAt > TOUCH_RELOCK_SECONDS) {
        const pick = pickLockTarget(walker.state, cx, controller.yaw);
        const f = pick >= 0 ? walker.state.foes[pick] : undefined;
        const b = walker.state.player.body;
        if (f && Math.hypot(f.x - b.x, f.z - b.z) <= TOUCH_LOCK_RANGE) walker.setLock(pick);
      }
    }
    blend.relock = false;
    if (!driving) runtime.audio.setHorn(false);
    if (flask && !driving) walker.flask();
    walker.holdInteract(held("interact"));
    walker.holdAttack(!driving && held("attack"));
    walker.advance(delta);
  }, SIM_FRAME_PRIORITY);

  // The camera, after the hero: the arm behind your shoulder, the lens, the shadow box and the stats.
  useFrame((_, delta) => {
    const feet = walker.drawn(scratchFeet);
    const dt = Math.min(0.1, Math.max(0, delta));
    const live = !walker.paused;
    // The mode's camera: eased in and out, and the view turned to face the way you do.
    const mode = walker.mode;
    if (live) blend.time += dt;
    if (mode !== blend.mode) {
      if (mode === "drive") {
        // Getting in: the view behind the vehicle, looking a little down.
        blend.lookedAt = -10;
        controller.pitch = DRIVE_PITCH;
      }
      blend.mode = mode;
      blend.since = blend.time;
    }
    // At the wheel: the vehicle as drawn is what the arm follows.
    const car = walker.driving;
    const vehicle = car >= 0 ? walker.state.vehicles[car] : undefined;
    let want = cameraMode(mode);
    let pace = 0;
    if (vehicle) {
      const pose = runtime.vehicles.current?.pose(car) ?? walker.vehicleDrawn(car, scratchPose);
      const spec = openWorld.vehicleSpec(campaign.CAMPAIGN_VEHICLE_RULES, vehicle.kind);
      pace = Math.abs(vehicle.speed) / spec.topMilliPerSecond;
      want = driveCamera(vehicle.kind, spec.heightMilli / 1000, pace);
      feet.x = pose.x;
      feet.y = pose.y;
      feet.z = pose.z;
      // You looked round (the mouse, a drag, the pad's stick moved the view since last frame)?
      if (Math.abs(controller.yaw - blend.leftYaw) > 1e-5 || Math.abs(controller.pitch - blend.leftPitch) > 1e-5) blend.lookedAt = blend.time;
      if (live && blend.time - blend.lookedAt > DRIVE_RECENTRE_SECONDS) {
        controller.yaw = reducedMotion ? pose.yaw : dampAngle(controller.yaw, pose.yaw, DRIVE_FOLLOW, dt);
        controller.pitch += (DRIVE_PITCH - controller.pitch) * (1 - Math.exp(-2 * dt));
      }
    }
    // Crashes at the wheel: a shake and a thud, harder the harder it hit. A blast shakes it by how
    // near it was. The world objects' events play their sounds, quieter the further away.
    let heavyTick = -1;
    let finisherTick = -1;
    for (const e of walker.log) {
      if (e.seq <= blend.seenSeq) continue;
      // The locked foe fell: the next engaged one near takes the lock (the sim picks it).
      if (e.kind === "unlock" && walker.state.foes[e.index]?.mode === "dead" && anyEngagedNear(walker.state, cx)) blend.relock = true;
      if (e.kind === "strike" && e.id === "heavy") heavyTick = e.tick;
      else if (e.kind === "strike" && isFinisher(e.amount ?? 0, cx.rules)) finisherTick = e.tick;
      if (e.kind === "reflect") heavyTick = e.tick;
      // The bosses' events: their sounds, a shake for what lands near you, victory's slow motion.
      const bossPlace = bossEventPlace(walker.chapter, walker.state, e);
      // The pad's rumble, by how near it was.
      const felt = bossPlace ?? foeEventPlace(walker.state, e) ?? eventPlace(walker.chapter, e);
      const rumble = openRumble(e, {
        distance: felt ? Math.hypot(felt.x - feet.x, felt.y - feet.y, felt.z - feet.z) : 0,
        heavy: heavyTick === e.tick,
        car,
        fall: e.kind === "land" ? blend.airTop - walker.curr.y : 0,
      });
      if (rumble) {
        playRumble(rumble.preset, rumble.amount);
        // Playing by touch: the phone buzzes for the big ones.
        if (controller.lastDevice === "touch") touchBuzz(rumble.preset, rumble.amount, performance.now());
      }
      if (bossPlace) {
        const distance = Math.hypot(bossPlace.x - feet.x, bossPlace.y - feet.y, bossPlace.z - feet.z);
        blend.shake = Math.max(blend.shake, bossShake(e, distance));
        if (e.kind === "boss-defeated") blend.victoryAt = blend.time;
        continue;
      }
      // The foes' events: a kick when one lands near you.
      const foePlace = foeEventPlace(walker.state, e);
      if (foePlace || e.kind === "player-hurt" || e.kind === "perfect-dodge" || e.kind === "reflect") {
        const heavy = heavyTick === e.tick;
        const distance = foePlace ? Math.hypot(foePlace.x - feet.x, foePlace.y - feet.y, foePlace.z - feet.z) : 0;
        blend.kick = Math.max(blend.kick, kickFor(e, heavy, distance, !heavy && finisherTick === e.tick));
        if (foePlace) continue;
      }
      if ((e.kind === "crash" || e.kind === "ram") && e.index === car) {
        blend.shake = Math.max(blend.shake, crashShake(e.speed ?? 0));
        continue;
      }
      if (e.kind === "wreck" && e.index === car) {
        blend.shake = 1;
        continue;
      }
      if (e.kind === "explode") {
        const place = eventPlace(walker.chapter, e);
        const distance = place ? Math.hypot(place.x - feet.x, place.y - feet.y, place.z - feet.z) : 0;
        blend.shake = Math.max(blend.shake, blastShake(distance));
      }
    }
    blend.seenSeq = walker.seq;
    // In the air: the top of the jump or the fall; standing on something, where you stand.
    blend.airTop = mode === "air" ? Math.max(blend.airTop, walker.curr.y) : walker.curr.y;
    // Locked on: the view keeps you and the target framed; a flick of it switches targets.
    let armWant = want.arm;
    let shoulderWant = want.shoulder;
    let liftWant = want.lift;
    const lockIndex = walker.state.player.lock;
    const target = lockIndex >= 0 && !vehicle ? walker.state.foes[lockIndex] : undefined;
    // A big boss's fight (its bar up, or locked on to it): the arm longer and higher, so it stays in the frame.
    if (live && !vehicle) {
      const bar = campaign.bossBar(walker.chapter, walker.state);
      const big = target && isBigBoss(target.kind) ? target.kind : bar && isBigBoss(bar.kind) && bar.mode !== "alert" ? bar.kind : null;
      const kk = reducedMotion ? 1 : 1 - Math.exp(-1.5 * dt);
      if (big) {
        blend.bigArm = BOSS_LOOK[big].arm;
        blend.bigLift = BOSS_LOOK[big].lift;
      }
      blend.big += ((big ? 1 : 0) - blend.big) * kk;
      armWant += blend.bigArm * blend.big;
      liftWant += blend.bigLift * blend.big;
    }
    if (target && live) {
      const pose = walker.foeDrawn(lockIndex, scratchFoe);
      // Framed at its chest; a big one from over your shoulder, level (the lens looking up at a
      // tall boss would dip into the floor and pull in): the arm's pull-back and lift fit it all.
      const targetY = pose.y + (isBigBoss(target.kind) ? 1.6 : BOSS_LOOK[target.kind].chest);
      if (blend.locked < 0) {
        flick.reset();
        blend.lockYaw = controller.yaw;
      }
      // How far you turned the view since it was left (the mouse, the right stick, a drag): a flick switches.
      const turned = wrapAngle(controller.yaw - blend.lockYaw);
      const dir = blend.locked === lockIndex ? flick.push(turned, dt) : 0;
      if (dir !== 0) {
        const next = nextLockTarget(walker.state, cx, controller.yaw, dir);
        if (next >= 0) walker.setLock(next);
      }
      blend.locked = walker.state.player.lock;
      const view = lockView(feet, pose, targetY, controller.yaw, OPEN_CHASE.armLength + blend.arm, OPEN_CHASE.shoulder * blend.shoulder, scratchLock);
      controller.yaw = reducedMotion ? view.yaw : dampAngle(controller.yaw, view.yaw, LOCK_TURN, dt);
      controller.pitch = reducedMotion ? view.pitch : controller.pitch + (view.pitch - controller.pitch) * (1 - Math.exp(-LOCK_TURN * 0.6 * dt));
      blend.lockYaw = controller.yaw;
      armWant += view.arm;
      shoulderWant *= view.shoulder;
    } else if (!target) {
      blend.locked = -1;
    }
    const k = reducedMotion ? 1 : 1 - Math.exp(-MODE_EASE * dt);
    blend.arm += (armWant - blend.arm) * k;
    blend.lift += (liftWant - blend.lift) * k;
    blend.shoulder += (shoulderWant - blend.shoulder) * k;
    blend.fov += (want.fov - blend.fov) * k;
    if (live && want.steer > 0 && (mode === "zipline" || blend.time - blend.since < STEER_SECONDS)) {
      controller.yaw = dampAngle(controller.yaw, facingOf(walker.body.yaw), want.steer, dt);
    }
    walker.chapter.traversal.lifts.forEach((lift, i) => {
      blend.floors[i] = (lift.bottom + walker.liftDrawn(i)) / 1000;
    });
    rig.update(delta, {
      x: feet.x,
      y: feet.y,
      z: feet.z,
      yaw: controller.yaw,
      pitch: controller.pitch,
      teleports: walker.teleports,
      liftFloors: blend.floors,
      armExtra: blend.arm,
      liftExtra: blend.lift,
      shoulderScale: blend.shoulder,
    });
    blend.leftYaw = controller.yaw;
    blend.leftPitch = controller.pitch;
    camera.position.set(rig.position.x, rig.position.y, rig.position.z);
    camera.lookAt(rig.target.x, rig.target.y, rig.target.z);
    // Talking: the camera frames whoever speaks; the ending: out to the rocket.
    storyCamera(runtime, feet, dt, reducedMotion, blend, camera, rig);
    // window.__owCam = {x, y, z, tx, ty, tz} holds the camera there (captures).
    const held = (window as { __owCam?: { x: number; y: number; z: number; tx: number; ty: number; tz: number } }).__owCam;
    if (held) {
      camera.position.set(held.x, held.y, held.z);
      camera.lookAt(held.tx, held.ty, held.tz);
    }
    camera.updateMatrixWorld();
    // The shake: a quick jitter that dies away (none under reduced motion).
    if (blend.shake > 0.001 && live) {
      if (!reducedMotion) {
        const a = blend.shake * blend.shake * 0.22;
        const t = blend.time * 41;
        camera.position.x += Math.sin(t) * a;
        camera.position.y += Math.sin(t * 1.37 + 1.1) * a * 0.8;
        camera.position.z += Math.sin(t * 0.83 + 2.3) * a;
      }
      blend.shake *= Math.exp(-5 * dt);
    }
    // The kick: back along the view and a touch down, gone in about a tenth of a second.
    if (blend.kick > 0.001 && live) {
      if (!reducedMotion) {
        const dx = rig.target.x - rig.position.x;
        const dy = rig.target.y - rig.position.y;
        const dz = rig.target.z - rig.position.z;
        const len = Math.hypot(dx, dy, dz) || 1;
        const k = blend.kick * 0.22;
        camera.position.x -= (dx / len) * k;
        camera.position.y -= (dy / len) * k + blend.kick * 0.05;
        camera.position.z -= (dz / len) * k;
      }
      blend.kick *= Math.exp(-16 * dt);
    }
    const fov = chaseFov(size.width, size.height, OPEN_CHASE) + blend.fov;
    if (camera.fov !== fov || camera.near !== OPEN_CHASE.near) {
      camera.fov = fov;
      camera.near = OPEN_CHASE.near;
      camera.updateProjectionMatrix();
    }
    // The reticle on the locked foe (its centre on the screen), hidden when there's none or it's behind you.
    const reticle = runtime.reticle.current;
    if (reticle) {
      const on = target !== undefined && walker.state.player.lock === lockIndex;
      let shown = false;
      if (on) {
        const pose = walker.foeDrawn(lockIndex, scratchFoe);
        scratchV.set(pose.x, pose.y + BOSS_LOOK[target.kind].chest, pose.z).project(camera);
        if (scratchV.z < 1 && Math.abs(scratchV.x) < 1.2 && Math.abs(scratchV.y) < 1.2) {
          reticle.style.transform = `translate3d(${(((scratchV.x + 1) / 2) * size.width).toFixed(1)}px, ${(((1 - scratchV.y) / 2) * size.height).toFixed(1)}px, 0)`;
          shown = true;
        }
      }
      if (reticle.dataset.on !== String(shown)) reticle.dataset.on = String(shown);
    }
    // The sun's shadow box: round you, a little ahead of where you look.
    focus.x = feet.x + Math.sin(controller.yaw) * 10;
    focus.z = feet.z + Math.cos(controller.yaw) * 10;
    const info = gl.info.render;
    stats.calls = info.calls;
    stats.tris = info.triangles;
    stats.frameMs = delta * 1000;
    stats.x = feet.x;
    stats.y = feet.y;
    stats.z = feet.z;
    stats.speed = walker.speed;
    stats.mode = walker.mode;
    stats.kmh = vehicle ? (Math.abs(vehicle.speed) / 1000) * 3.6 : 0;
    stats.health = vehicle ? vehicle.health / openWorld.vehicleSpec(campaign.CAMPAIGN_VEHICLE_RULES, vehicle.kind).health : 0;
    stats.vehicle = vehicle ? vehicle.kind : "";
    stats.vehicleCalls = runtime.vehicles.current?.drawCalls ?? 0;
    stats.objectCalls = runtime.objects.current?.drawCalls ?? 0;
    stats.foeCalls = runtime.foes.current?.drawCalls ?? 0;
    stats.bossCalls = runtime.bosses.current?.drawCalls ?? 0;
    stats.crewCalls = runtime.story.crew.drawCalls;
    stats.crewSkinned = runtime.story.crew.skinned;
    stats.frames += 1;
    stats.textures = gl.info.memory.textures;
    stats.geometries = gl.info.memory.geometries;
    stats.dpr = gl.getPixelRatio();
    // The sound, the listener where the camera is now, looking where it looks.
    camera.getWorldDirection(scratchV);
    runtime.audio.frame(delta, walker, { x: camera.position.x, y: camera.position.y, z: camera.position.z, fx: scratchV.x, fy: scratchV.y, fz: scratchV.z });
  }, CAMERA_FRAME_PRIORITY);

  return (
    <>
      {/* The cars and boats download once the island has drawn (they're parked; the sim has them all along). */}
      {later ? (
        <Suspense fallback={null}>
          <OpenVehicles walker={walker} tier={settings.tier} shadows={castShadow} reducedMotion={reducedMotion} runtimeRef={runtime.vehicles} />
        </Suspense>
      ) : null}
      <Stages onDone={onBuilt}>
      <OpenHero walker={walker} vehicles={runtime.vehicles} viewYaw={viewYaw} castShadow={castShadow} blob={blob} cameraAt={camera.position} reducedMotion={reducedMotion} />
      <OpenTraversal chapter={walker.chapter} walker={walker} settings={settings} />
      <OpenTrials walker={walker} reducedMotion={reducedMotion} />
      <OpenFishing walker={walker} vehicles={runtime.vehicles} reducedMotion={reducedMotion} />
      <OpenObjects walker={walker} settings={settings} reducedMotion={reducedMotion} runtimeRef={runtime.objects} />
      <OpenFoes walker={walker} settings={settings} reducedMotion={reducedMotion} runtimeRef={runtime.foes} />
      <OpenBosses walker={walker} settings={settings} reducedMotion={reducedMotion} runtimeRef={runtime.bosses} />
      <OpenRocketBeacon walker={walker} story={runtime.story} reducedMotion={reducedMotion} />
      </Stages>
      {/* The crew load once the island has drawn (their spots are the sim's all along). */}
      {later ? <OpenCrew walker={walker} story={runtime.story} settings={settings} castShadow={castShadow} reducedMotion={reducedMotion} /> : null}
    </>
  );
}

const scratchFeet = { x: 0, y: 0, z: 0 };
const scratchPose: VehiclePose = { x: 0, y: 0, z: 0, yaw: 0 };
const scratchFoe: FoePose = { x: 0, y: 0, z: 0, yaw: 0 };
const scratchV = new Vector3();
const scratchLock: LockView = { yaw: 0, pitch: 0, arm: 0, shoulder: 1 };

const scratchTalkA = { x: 0, y: 0, z: 0 };
const scratchTalkB = { x: 0, y: 0, z: 0 };
const scratchShot: Shot = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0 };
const scratchTarget = new Vector3();
/** The conversation's shot eases in at this rate (1/s), and from one speaker to the other at this one. */
const TALK_EASE = 3;
const TALK_SWITCH = 5;
/** At the workbench the lens is this far behind Lofi, to his left and up (m), aiming this far to his right so he stands left of the sheet. */
const BENCH_BACK = 2.4;
const BENCH_SIDE = 0.9;
const BENCH_UP = 2.6;
const BENCH_SHIFT = 2.5;
/** The ending's camera hands back at this rate (1/s). */
const ENDING_BACK = 1.5;

interface StoryBlend {
  talk: number;
  /** The conversation's side of the line (1 or -1; 0: none chosen yet). */
  talkSide: number;
  shot: Shot;
  ending: number;
  endingFrom: Shot | null;
  endingShot: Shot;
}

/**
 * The story's camera, after the chase arm: in a conversation with someone there, over the
 * listener's shoulder at the one speaking (eased in, between the two as they take turns, and
 * back out after); in the chapter's ending, out to the rocket.
 */
function storyCamera(runtime: PlayRuntime, feet: { x: number; y: number; z: number }, dt: number, reduced: boolean, blend: StoryBlend, camera: PerspectiveCamera, rig: OpenChaseCamera): void {
  const walker = runtime.walker;
  const d = walker.state.dialogue;
  const st = walker.chapter.story;
  const npcState = d && d.npc >= 0 ? walker.state.story.npcs[d.npc] : undefined;
  let want = 0;
  if (d && st && npcState && npcState.spot >= 0) {
    want = 1;
    const npc = st.npcs[d.npc]!;
    const line = st.dialogue.lines[d.line];
    const them = { x: npcState.x / 1000, y: npcState.y / 1000, z: npcState.z / 1000 };
    if (npc.kind === "prop") {
      // A prop (the cracked ice) has no face: the shot is on you, from your side, clear of it.
      let dx = them.x - feet.x;
      let dz = them.z - feet.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      // A three-quarter view of you from the side away from it, the prop at the frame's edge.
      const a = 0.85;
      const rx = -dx * Math.cos(a) + dz * Math.sin(a);
      const rz = -dz * Math.cos(a) - dx * Math.sin(a);
      scratchShot.x = feet.x + rx * 3.1;
      scratchShot.z = feet.z + rz * 3.1;
      scratchShot.y = feet.y + TALK_LOOK_Y + 0.3;
      scratchShot.tx = feet.x + dx * 0.5;
      scratchShot.tz = feet.z + dz * 0.5;
      scratchShot.ty = feet.y + TALK_LOOK_Y - 0.1;
      clearShot(scratchShot, feet, feet, rig);
    } else {
      // A two-shot from the side of the line between you, on one side for the whole conversation
      // (the cut never crosses it): the side with room for the lens, else the one it's on now.
      if (blend.talkSide === 0) blend.talkSide = pickTalkSide(them, feet, rig);
      const theySpeak = line?.speaker === npc.id;
      Object.assign(scratchTalkA, theySpeak ? them : feet);
      Object.assign(scratchTalkB, theySpeak ? feet : them);
      talkShot(scratchTalkA, scratchTalkB, theySpeak ? blend.talkSide : -blend.talkSide, scratchShot);
      clearShot(scratchShot, them, feet, rig);
    }
    const k = blend.talk < 0.02 || reduced ? 1 : 1 - Math.exp(-TALK_SWITCH * dt);
    for (const key of ["x", "y", "z", "tx", "ty", "tz"] as const) blend.shot[key] += (scratchShot[key] - blend.shot[key]) * k;
  }
  if (want === 0 && runtime.story.bench) {
    // The workbench: from over your shoulder, high, your back (the staff slung across it) left of the sheet.
    want = 1;
    const f = facingOf(walker.body.yaw);
    const fx = Math.sin(f);
    const fz = Math.cos(f);
    // Your right as you face the bench (a body facing +z has its right at -x).
    const rx = -fz;
    const rz = fx;
    scratchShot.x = feet.x - fx * BENCH_BACK - rx * BENCH_SIDE;
    scratchShot.z = feet.z - fz * BENCH_BACK - rz * BENCH_SIDE;
    scratchShot.y = feet.y + BENCH_UP;
    scratchShot.tx = feet.x + rx * BENCH_SHIFT + fx * 0.4;
    scratchShot.tz = feet.z + rz * BENCH_SHIFT + fz * 0.4;
    scratchShot.ty = feet.y + 1.1;
    const k = blend.talk < 0.02 || reduced ? 1 : 1 - Math.exp(-TALK_SWITCH * dt);
    for (const key of ["x", "y", "z", "tx", "ty", "tz"] as const) blend.shot[key] += (scratchShot[key] - blend.shot[key]) * k;
  }
  if (!d) blend.talkSide = 0;
  blend.talk = reduced ? want : blend.talk + (want - blend.talk) * (1 - Math.exp(-TALK_EASE * dt));
  if (blend.talk < 0.001) blend.talk = 0;
  // The ending.
  const endingAt = runtime.story.endingAt;
  if (endingAt >= 0) {
    if (!blend.endingFrom) blend.endingFrom = { x: rig.position.x, y: rig.position.y, z: rig.position.z, tx: rig.target.x, ty: rig.target.y, tz: rig.target.z };
    const rocket = campaign.CH1_ROCKET_AT;
    const foot = { x: rocket.x / 1000, y: openWorld.standY(walker.world, rocket.x, rocket.z) / 1000, z: rocket.z / 1000 };
    endingShot(reduced ? 99 : (performance.now() - endingAt) / 1000, blend.endingFrom, foot, ROCKET_HEIGHT, blend.endingShot);
    blend.ending = 1;
  } else {
    blend.endingFrom = null;
    blend.ending = reduced ? 0 : blend.ending * Math.exp(-ENDING_BACK * dt);
    if (blend.ending < 0.001) blend.ending = 0;
  }
  if (blend.talk <= 0 && blend.ending <= 0) return;
  const t = blend.talk * blend.talk * (3 - 2 * blend.talk);
  const e = blend.ending * blend.ending * (3 - 2 * blend.ending);
  const mix = (a: number, b: number, c: number) => a + (b - a) * t + (c - (a + (b - a) * t)) * e;
  const s = blend.shot;
  const g = blend.endingShot;
  camera.position.set(mix(rig.position.x, s.x, g.x), mix(rig.position.y, s.y, g.y), mix(rig.position.z, s.z, g.z));
  scratchTarget.set(mix(rig.target.x, s.tx, g.tx), mix(rig.target.y, s.ty, g.ty), mix(rig.target.z, s.tz, g.tz));
  camera.lookAt(scratchTarget);
}

const scratchPivot = { x: 0, y: 0, z: 0 };
const scratchLens = { x: 0, y: 0, z: 0 };
const scratchSide: Shot = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0 };
/** The two-shot's lens comes no nearer the pair's middle than this (m), whatever's in the way. */
const TALK_MIN_ARM = 1.4;

/** The pair's middle at head height (m): the two-shot's lens is traced out from it. */
function talkPivot(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  scratchPivot.x = (a.x + b.x) / 2;
  scratchPivot.z = (a.z + b.z) / 2;
  scratchPivot.y = Math.max(a.y, b.y) + TALK_LOOK_Y;
  return scratchPivot;
}

/** The side of the line (the crew member speaking: 1 or -1) with more room for the lens; on a tie, the one the camera is on. */
function pickTalkSide(them: { x: number; y: number; z: number }, you: { x: number; y: number; z: number }, rig: OpenChaseCamera): number {
  const room = (side: number) => {
    talkShot(them, you, side, scratchSide);
    const p = talkPivot(them, you);
    const want = Math.hypot(scratchSide.x - p.x, scratchSide.y - p.y, scratchSide.z - p.z);
    return Math.min(want, rig.clearance(p, scratchSide)) / want;
  };
  const left = room(1);
  const right = room(-1);
  if (Math.abs(left - right) > 0.05) return left > right ? 1 : -1;
  talkShot(them, you, 1, scratchSide);
  const dLeft = Math.hypot(scratchSide.x - rig.position.x, scratchSide.z - rig.position.z);
  talkShot(them, you, -1, scratchSide);
  const dRight = Math.hypot(scratchSide.x - rig.position.x, scratchSide.z - rig.position.z);
  return dLeft <= dRight ? 1 : -1;
}

/** Pulls the two-shot's lens in along its line from the pair's middle until it's clear of the solids (a wall, a container), never nearer than TALK_MIN_ARM. */
function clearShot(shot: Shot, a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, rig: OpenChaseCamera): void {
  const p = talkPivot(a, b);
  scratchLens.x = shot.x;
  scratchLens.y = shot.y;
  scratchLens.z = shot.z;
  const want = Math.hypot(shot.x - p.x, shot.y - p.y, shot.z - p.z);
  if (want < 1e-3) return;
  const clear = rig.clearance(p, scratchLens);
  if (clear >= want - 0.05) return;
  const k = Math.max(TALK_MIN_ARM, clear - 0.1) / want;
  shot.x = p.x + (shot.x - p.x) * k;
  shot.y = p.y + (shot.y - p.y) * k;
  shot.z = p.z + (shot.z - p.z) * k;
}

/** Whether an engaged foe is within the lock's range (another lock press would find one, if it's in front). */
function anyEngagedNear(state: campaign.CampaignWorldState, cx: campaign.CombatCtx): boolean {
  const b = state.player.body;
  const range = cx.rules.lockRangeMilli;
  return state.foes.some((f, i) => campaign.foeEngaged(f) && cx.present(state, i) && Math.hypot(f.x - b.x, f.z - b.z) <= range);
}
