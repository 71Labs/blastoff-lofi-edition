/**
 * The Royale in the browser (docs/ROYALE.md, build step 4): the pure helpers
 * between game-core's royale sim and the client. No React, no three.js, no DOM, so they're
 * unit tested headless (__tests__/royale-logic.test.mts).
 *
 *   entrants       the match's 20 entrants: you (index 0) plus 19 bots at the level the seed
 *                  draws (Medium or Hard)
 *   input frame    the manual controller's input turned into the royale frame (the 3v3 sim
 *                  turns the world 90°; the royale sim is the world, x east and z south),
 *                  with the guns: reload, a slot, aim in, and the aim's rise from the view
 *   interpolation  where a body (and a car) is drawn between its last two ticks
 *   poses          which animation an entrant plays, from its sim state
 *   cars           the use key (G), the driving input (the stick as throttle and steer,
 *                  relative to the car) and the view swinging round behind the car
 *   HUD            the snapshot the minimal HUD reads: health, shield, alive, storm, loot,
 *                  your guns, ammo and reload, the car you drive and the one you could get into
 *
 * Owner: Royale client.
 */
import { AIM_STEPS, BUTTON, MOVE_MAX, aimStepFromYaw, aimYaw, orderOf, royale, type CommandKind, type ManualInput } from "@lofi/game-core";
import { KEY_BINDINGS, type ControlAction, type Stick } from "../../input/mapping";

/* ------------------------------------------------------------------ entrants */

/** Everyone in a match: you and 19 bots (docs/ROYALE.md: "you against about 20 AI"). */
export const ROYALE_ENTRANT_COUNT = 20;
/** You are always entrant 0. */
export const PLAYER_INDEX = 0;

/**
 * A difficulty per entrant: null for you (you drive), then every bot at the level the seed draws,
 * Medium or Hard (game-core royaleLevelForSeed; each bot varies a little around it).
 */
export function royaleDifficulties(seed: number, count = ROYALE_ENTRANT_COUNT): (royale.BotDifficulty | null)[] {
  return royale.royaleBotDifficulties(seed, count, [PLAYER_INDEX]);
}

/**
 * The entrants game-core's createRoyaleMatch takes. You land on `playerDrop` (an index into
 * world().dropPoints, picked on the drop map); without one, and for every bot, the entrant
 * drops "with the crowd" (game-core crowdDropPoint).
 */
export function royaleEntrants(count = ROYALE_ENTRANT_COUNT, playerDrop: number | null = null): royale.RoyaleEntrant[] {
  return Array.from({ length: count }, (_, i): royale.RoyaleEntrant => {
    if (i !== PLAYER_INDEX) return { id: `bot-${i}` };
    return playerDrop === null ? { id: "you" } : { id: "you", drop: playerDrop };
  });
}

/** A fresh match seed (uint32). */
export function randomRoyaleSeed(random: () => number = Math.random): number {
  return Math.floor(random() * 0x1_0000_0000) >>> 0;
}

/* --------------------------------------------------------------- input frame */

/**
 * The buttons the royale sim reads: fire, sprint, jump, and the use button that gets you into a
 * car and out of it, or swaps the gun in hand for one on the floor (game-core ROYALE_USE_BUTTON,
 * which is BUTTON.switch).
 */
const ROYALE_BUTTONS = BUTTON.fire | BUTTON.sprint | BUTTON.jump | royale.ROYALE_USE_BUTTON;

/** The weapon slot (RoyaleInput.slot) each of manual control's orders picks: keys 1, 2 and 3, a pad's d-pad up, left and right. */
export const ORDER_SLOT: Readonly<Record<CommandKind, number>> = { rush: 1, regroup: 2, defend: 3 };

/**
 * A ManualInput the manual controller composed (game/input: its sticks and aim are in the 3v3
 * sim frame, where sim x = −world z and sim z = world x) in the royale frame, where the sim is
 * the world: moveX = 3v3 moveZ, moveZ = −3v3 moveX, and the aim turns a quarter (64 steps).
 * Exact on integers, so nothing is lost. The switch bit is the use button and stays. The guns
 * take manual control's spare inputs: dash (R, Ctrl or C; a pad's X or B) reloads, and an order
 * (keys 1, 2, 3; a pad's d-pad) takes that weapon slot in hand (ORDER_SLOT).
 */
export function royaleFrameInput(input: ManualInput): royale.RoyaleInput {
  const out: royale.RoyaleInput = {
    moveX: input.moveZ + 0,
    moveZ: -input.moveX + 0,
    aim: (((input.aim + AIM_STEPS / 4) % AIM_STEPS) + AIM_STEPS) % AIM_STEPS,
    buttons: input.buttons & ROYALE_BUTTONS,
  };
  if (input.ability) out.ability = input.ability;
  if ((input.buttons & BUTTON.dash) !== 0) out.gun = royale.GUN_BUTTON.reload;
  const order = orderOf(input.buttons);
  if (order) out.slot = ORDER_SLOT[order];
  return out;
}

/** The gun part of your input the HUD and the mouse add (game/royale/session/gun-input.ts). */
export interface GunControls {
  /** Aimed in (the right mouse button held, the touch Aim toggled on, a pad's left trigger). */
  aim: boolean;
  /** A press of reload (the touch Reload button) since the last frame. */
  reload: boolean;
  /** A slot to take in hand (1..3; 0: none), e.g. the mouse wheel or the touch Swap button. */
  slot: number;
  /** The aim's rise (aim-point.ts), or null. */
  rise: number | null;
}

/** `input` with the gun controls folded in (a slot the frame already picks wins). */
export function withGunControls(input: royale.RoyaleInput, gun: GunControls): royale.RoyaleInput {
  let bits = input.gun ?? 0;
  if (gun.aim) bits |= royale.GUN_BUTTON.aim;
  if (gun.reload) bits |= royale.GUN_BUTTON.reload;
  if (bits) input.gun = bits;
  if (!input.slot && gun.slot >= 1 && gun.slot <= royale.WEAPON_SLOTS) input.slot = gun.slot;
  if (gun.rise !== null && Number.isFinite(gun.rise)) input.rise = Math.max(-royale.RISE_MAX, Math.min(royale.RISE_MAX, Math.round(gun.rise))) + 0;
  return input;
}

/** The next slot holding a gun after the one in hand, `step` 1 forward or -1 back (the mouse wheel, the Swap button); 0 when there's no other. */
export function cycleSlot(weapons: readonly (royale.RoyaleWeapon | null)[], slot: number, step = 1): number {
  const n = weapons.length;
  for (let k = 1; k < n; k += 1) {
    const i = (((slot + step * k) % n) + n) % n;
    if (weapons[i]) return i + 1;
  }
  return 0;
}

/** The reticle's lines sit this far out at no spread, and open at most this much further (CSS px). */
export const SPREAD_GAP_MIN = 6;
export const SPREAD_GAP_MAX = 30;

/**
 * How far (CSS px) the reticle's lines open for a spread of `spread` sixteenths of an AIM step
 * (360/4096 degrees each), on a view `height` px tall with a vertical field of view `fov` degrees.
 */
export function spreadGap(spread: number, fov: number, height: number): number {
  if (!(spread > 0) || !(fov > 0) || !(height > 0)) return SPREAD_GAP_MIN;
  const half = Math.min(1.4, (spread * Math.PI * 2) / 4096);
  const px = (Math.tan(half) * (height / 2)) / Math.tan((fov * Math.PI) / 360);
  return SPREAD_GAP_MIN + Math.min(SPREAD_GAP_MAX, Math.max(0, px));
}

/** The royale aim for a world facing yaw to the sixteenth of a step: RoyaleInput.aim and .fine. */
export function royaleAim16(yaw: number): { aim: number; fine: number } {
  const turn = AIM_STEPS * 16;
  const step = Number.isFinite(yaw) ? Math.round((yaw * turn) / (2 * Math.PI)) : 0;
  const wrapped = ((step % turn) + turn) % turn;
  return { aim: wrapped >> 4, fine: wrapped & 15 };
}

/** The royale aim step for a world facing yaw (a model facing +Z turned by `yaw` looks along (sin, cos)). */
export function royaleAimFromYaw(yaw: number): number {
  return aimStepFromYaw(yaw);
}

/** The world facing yaw a royale aim step points along, in [0, 2π). */
export function yawFromRoyaleAim(step: number): number {
  return aimYaw(step);
}

function wrap(angle: number): number {
  const turn = Math.PI * 2;
  const a = angle % turn;
  return a <= -Math.PI ? a + turn : a > Math.PI ? a - turn : a;
}

/* ------------------------------------------------------------- interpolation */

/** Millimetres to metres. */
export const MM = 0.001;
/** A body that moved further than this in one tick (mm) is drawn where it is, not swept there. */
export const SNAP_MILLI = 3000;

/**
 * Where a body is drawn between two ticks, metres: prev + (curr − prev) × alpha, or curr
 * when it jumped further than SNAP_MILLI in that tick. Writes into `out`.
 */
export function interpolateBody(
  prev: ArrayLike<number>,
  curr: ArrayLike<number>,
  index: number,
  alpha: number,
  out: { x: number; y: number; z: number },
): { x: number; y: number; z: number } {
  const o = index * 3;
  const px = prev[o]!;
  const py = prev[o + 1]!;
  const pz = prev[o + 2]!;
  const dx = curr[o]! - px;
  const dy = curr[o + 1]! - py;
  const dz = curr[o + 2]! - pz;
  const t = dx * dx + dy * dy + dz * dz > SNAP_MILLI * SNAP_MILLI ? 1 : Math.max(0, Math.min(1, alpha));
  out.x = (px + dx * t) * MM;
  out.y = (py + dy * t) * MM;
  out.z = (pz + dz * t) * MM;
  return out;
}

/** Ground speed over the last tick, m/s (0 after a snap). */
export function tickSpeed(prev: ArrayLike<number>, curr: ArrayLike<number>, index: number, simHz: number): number {
  const o = index * 3;
  const dx = curr[o]! - prev[o]!;
  const dz = curr[o + 2]! - prev[o + 2]!;
  const d = Math.hypot(dx, dz);
  return d > SNAP_MILLI ? 0 : d * MM * simHz;
}

/* -------------------------------------------------------------------- poses */

/**
 * What an entrant plays, from its sim state:
 *   glide     on the way down from the rocket
 *   fly       Fly's jetpack
 *   jumpRise  / jumpFall: a jump, a fall or a hover
 *   swim      in deep water (the run clip, slowed, the body tipped forward at the waterline)
 *   climb     on a ladder (the run clip, hand over hand, at the climb's pace; still when you hold on)
 *   drive     at the wheel of a car: seated (the idle, legs and hands posed onto the seat and wheel)
 *   hit       a shot hit while standing about (a short flinch)
 *   run       / idle on the ground
 *   fall      knocked out: the knockdown, then
 *   gone      it disappears
 */
export type RoyalePose = "glide" | "fly" | "jumpRise" | "jumpFall" | "swim" | "climb" | "drive" | "hit" | "run" | "idle" | "fall" | "gone";

/** A knocked-out body plays the knockdown this long (s), then shrinks away over KO_SHRINK_SECONDS. */
export const KO_FALL_SECONDS = 2.2;
export const KO_SHRINK_SECONDS = 0.35;
/** The flinch after a hit (s); only while standing or walking slowly. */
export const HIT_POSE_SECONDS = 0.3;
/** Faster than this (m/s) a body runs. */
export const RUN_SPEED = 0.4;
const HIT_FLINCH_MAX_SPEED = 1.2;

export interface PoseFacts {
  stage: royale.RoyaleStage;
  airborne: boolean;
  flying: boolean;
  /** Vertical speed while airborne, mm per tick (up is positive). */
  vy: number;
  /** Ground speed, m/s. */
  speed: number;
  /** Seconds since its last hit (Infinity for none). */
  sinceHit: number;
  /** Seconds since it was knocked out (0 while in). */
  sinceOut: number;
  /** In deep water (the sim's body.swimming). */
  swimming?: boolean;
  /** On a ladder (the sim's body.climbing >= 0). */
  climbing?: boolean;
  /** At the wheel of a car (the sim's body.vehicle >= 0): seated, whatever hits the car. */
  driving?: boolean;
}

export function royalePose(facts: PoseFacts): RoyalePose {
  if (facts.stage === "out") return facts.sinceOut < KO_FALL_SECONDS + KO_SHRINK_SECONDS ? "fall" : "gone";
  if (facts.stage === "glide") return "glide";
  if (facts.driving) return "drive";
  if (facts.flying) return "fly";
  if (facts.climbing) return "climb";
  if (facts.airborne) return facts.vy > 0 ? "jumpRise" : "jumpFall";
  if (facts.swimming) return "swim";
  if (facts.sinceHit < HIT_POSE_SECONDS && facts.speed < HIT_FLINCH_MAX_SPEED) return "hit";
  return facts.speed > RUN_SPEED ? "run" : "idle";
}

/** A knocked-out body's scale: whole through the knockdown, then shrinking to nothing. */
export function knockoutScale(sinceOut: number): number {
  if (!(sinceOut > KO_FALL_SECONDS)) return 1;
  return Math.max(0, 1 - (sinceOut - KO_FALL_SECONDS) / KO_SHRINK_SECONDS);
}

/* --------------------------------------------------------------------- cars */

/**
 * The key that gets you into a car and out of it (KeyboardEvent.code) and its keycap. F, C and Q
 * are the abilities.
 */
export const ROYALE_USE_KEY = "KeyE";
export const ROYALE_USE_KEYCAP = "E";
/** The abilities' keys. */
export const ROYALE_ABILITY_KEYCAPS = { fly: "F", magnet: "C", freeze: "Q" } as const;
/** Reload: R (manual control's dash, which the royale sim reads as reload: royaleFrameInput). */
export const ROYALE_RELOAD_KEY = "KeyR";
export const ROYALE_RELOAD_KEYCAP = "R";

/**
 * Royale's desktop keys: manual control's (KEY_BINDINGS) plus E as the use button (Magnet moves to C) (the switch
 * action, whose bit is game-core's ROYALE_USE_BUTTON) and R as reload (dash). Tab, 3v3's switch,
 * is left to the browser here, so in and out of a car is E alone (a pad's Y, its switch button,
 * works too). Keys 1, 2 and 3 (the orders) take a weapon slot in hand.
 */
export const ROYALE_KEY_BINDINGS: Readonly<Record<string, ControlAction>> = (() => {
  const keys: Record<string, ControlAction> = { ...KEY_BINDINGS, KeyC: "magnet", [ROYALE_USE_KEY]: "switch", [ROYALE_RELOAD_KEY]: "dash" };
  delete keys.Tab;
  return keys;
})();

const finite = (value: number): number => (Number.isFinite(value) ? value : 0);
const unit = (value: number): number => Math.max(-1, Math.min(1, value));

/**
 * A movement stick (right +x, forward +y, length at most 1) as a car's throttle and steer, each
 * −1..1: up and down is the throttle, left and right the steer. The disc the stick moves in maps
 * onto the square, so a diagonal (W and D on a keyboard, a stick pushed into its corner) is full
 * throttle and full steer, not 71% of each; straight pushes are unchanged.
 */
export function driveStick(stick: Stick): { throttle: number; steer: number } {
  const x = finite(stick.x);
  const y = finite(stick.y);
  const length = Math.min(1, Math.hypot(x, y));
  const most = Math.max(Math.abs(x), Math.abs(y));
  if (!(length > 0) || !(most > 0)) return { throttle: 0, steer: 0 };
  const k = length / most;
  return { throttle: unit(y * k) + 0, steer: unit(x * k) + 0 };
}

/**
 * Your input while you drive (game-core's contract, docs/ROYALE.md "Cars"): moveZ is the
 * throttle (+ forward; − brakes, then reverses) and moveX the steer (+ turns right, from the
 * seat), both from the stick relative to the car, not the camera. Of the buttons only the use
 * button (getting out) carries over: aim, fire, jump and abilities do nothing at the wheel.
 * `aim` is kept as given (the sim points a driver along its car).
 */
export function royaleDriveInput(stick: Stick, buttons: number, aim: number): ManualInput {
  const { throttle, steer } = driveStick(stick);
  return {
    moveX: Math.round(steer * MOVE_MAX) + 0,
    moveZ: Math.round(throttle * MOVE_MAX) + 0,
    aim: (((Math.round(finite(aim)) % AIM_STEPS) + AIM_STEPS) % AIM_STEPS) + 0,
    buttons: buttons & royale.ROYALE_USE_BUTTON,
  };
}

/** A car's heading (0..4095, game-core vehicles.ts) as a world yaw for a model facing +z (three.js rotation.y), radians. */
export function vehicleYaw(heading: number): number {
  return (heading * Math.PI * 2) / royale.VEHICLE_HEADING_STEPS;
}

/** Between two headings (steps) the short way round; the result may leave 0..4095 (it's only drawn). */
export function interpolateHeading(prev: number, curr: number, alpha: number): number {
  const turn = royale.VEHICLE_HEADING_STEPS;
  let d = (curr - prev) % turn;
  if (d > turn / 2) d -= turn;
  if (d < -turn / 2) d += turn;
  return prev + d * Math.max(0, Math.min(1, finite(alpha)));
}

/** Per car in RoyaleLoop.vehiclePrev / vehicleCurr: x, y, z (mm), then the heading. */
export const VEHICLE_STRIDE = 4;

/**
 * Where a car is drawn between two ticks: metres, and its world yaw (vehicleYaw), from the loop's
 * per-car arrays (VEHICLE_STRIDE numbers a car). Like a body, it snaps when it moved further than
 * SNAP_MILLI in that tick. Writes into `out`.
 */
export function interpolateVehicle(
  prev: ArrayLike<number>,
  curr: ArrayLike<number>,
  index: number,
  alpha: number,
  out: { x: number; y: number; z: number; yaw: number },
): { x: number; y: number; z: number; yaw: number } {
  const o = index * VEHICLE_STRIDE;
  const px = prev[o]!;
  const py = prev[o + 1]!;
  const pz = prev[o + 2]!;
  const dx = curr[o]! - px;
  const dy = curr[o + 1]! - py;
  const dz = curr[o + 2]! - pz;
  const t = dx * dx + dy * dy + dz * dz > SNAP_MILLI * SNAP_MILLI ? 1 : Math.max(0, Math.min(1, finite(alpha)));
  out.x = (px + dx * t) * MM;
  out.y = (py + dy * t) * MM;
  out.z = (pz + dz * t) * MM;
  out.yaw = vehicleYaw(interpolateHeading(prev[o + 3]!, curr[o + 3]!, t));
  return out;
}

/**
 * At the wheel the view swings round behind the car at this rate (per second) once you haven't
 * turned it yourself for DRIVE_LOOK_HOLD seconds; the pitch settles on DRIVE_PITCH (a little down
 * the road) the same way.
 */
export const DRIVE_FOLLOW_RATE = 3;
export const DRIVE_LOOK_HOLD = 1.2;
export const DRIVE_PITCH = -0.16;

/**
 * The view while you drive: `sinceLook` seconds after you last turned it yourself (the mouse, a
 * look drag, a pad's right stick), the yaw eases toward the car's (behind it, the short way
 * round) and the pitch toward DRIVE_PITCH; while you look about, it stays where you put it.
 * Writes into `view`.
 */
export function driveFollow(view: { yaw: number; pitch: number }, carYaw: number, dt: number, sinceLook: number): { yaw: number; pitch: number } {
  if (!(sinceLook >= DRIVE_LOOK_HOLD)) return view;
  const k = 1 - Math.exp(-DRIVE_FOLLOW_RATE * Math.max(0, Math.min(0.25, finite(dt))));
  view.yaw = wrap(view.yaw + wrap(carYaw - view.yaw) * k);
  view.pitch += (DRIVE_PITCH - view.pitch) * k;
  return view;
}

/* ------------------------------------------------------------------- the storm */

export interface StormView {
  /** The phase running, 1-based (the collapse is the last). */
  phase: number;
  phases: number;
  stage: royale.RoyaleStorm["stage"];
  /** Whole seconds left in this stage (0 once closed). */
  secondsLeft: number;
  /** What the countdown counts to, in words. */
  label: string;
  damagePerSecond: number;
}

/** The storm in HUD terms: the phase, what's coming and when. */
export function stormView(storm: royale.RoyaleStorm, simHz: number): StormView {
  const phases = storm.circles.length - 1;
  const label = storm.stage === "wait" ? "Blizzard moves in" : storm.stage === "shrink" ? "Blizzard closing" : "Blizzard closed in";
  return {
    phase: Math.min(storm.phase, phases),
    phases,
    stage: storm.stage,
    secondsLeft: storm.stage === "closed" ? 0 : Math.ceil(Math.max(0, storm.ticksLeft) / simHz),
    label,
    damagePerSecond: storm.damagePerSecond,
  };
}

/** m:ss for a countdown. */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.ceil(Number.isFinite(seconds) ? seconds : 0));
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

/* --------------------------------------------------------------------- HUD */

export type RoyaleStatus = "ready" | "live" | "over";

/** Why your shot didn't leave (shown by the reticle for a moment after you press fire), or null. */
export type FireBlock = "swimming" | "climbing" | "empty" | null;

/** What the reticle says when a press of fire did nothing. */
export const FIRE_BLOCK_LABEL: Record<Exclude<FireBlock, null>, string> = {
  swimming: "Can't fire while swimming",
  climbing: "Can't fire while climbing",
  empty: "Out of ammo: walk over some",
};

/** A blocked press of fire shows its reason this long (s). */
export const FIRE_BLOCK_SECONDS = 1.2;

/** Why a press of fire this tick does nothing for `b` (swimming, climbing, or the gun in hand out of rounds), or null. */
export function fireBlock(b: royale.RoyaleBody, state?: royale.RoyaleState): FireBlock {
  if (b.stage !== "ground") return null;
  if (b.swimming) return "swimming";
  if (b.climbing >= 0) return "climbing";
  const held = b.weapons[b.slot];
  if (state && held && b.vehicle < 0 && royale.roundsFor(state, b, held) === 0) return "empty";
  return null;
}

/** Gun class names for the HUD, index = class (game-core WEAPON_CLASSES order). */
export const WEAPON_LABELS = ["Popper", "Flurry", "Frostline", "Avalanche", "Icicle"] as const;
/** Rarity names, index = tier (WEAPON_TIERS order). */
export const TIER_LABELS = ["Common", "Rare", "Epic", "Legendary"] as const;
/** Ammo kind names, index = kind (AMMO_KINDS order). */
export const AMMO_LABELS = ["Light", "Medium", "Shells", "Heavy"] as const;

export interface RoyaleHudSnapshot {
  status: RoyaleStatus;
  paused: boolean;
  /** The bots' level this match (the seed draws it): Medium or Hard. */
  level: royale.RoyaleLevel;
  /** Match seconds (sim time). */
  seconds: number;
  health: number;
  shield: number;
  maxHealth: number;
  maxShield: number;
  /** Entrants still in, of `total`. */
  alive: number;
  total: number;
  storm: StormView;
  /** You stand outside the safe circle (the storm is hurting you). */
  outside: boolean;
  /** Your stage: on the rocket's glide, on the island, or knocked out. */
  stage: royale.RoyaleStage;
  /** Your guns by slot (null: empty; the last is the pistol), and the slot in hand. */
  weapons: (royale.RoyaleWeapon | null)[];
  slot: number;
  /** The gun in hand: its class (WEAPON_CLASSES index; -1 none), rarity, rounds in the magazine, the magazine's size and the reserve of its ammo. */
  gun: number;
  gunTier: number;
  mag: number;
  magazine: number;
  reserve: number;
  /** Rounds in reserve per ammo kind (AMMO_KINDS order). */
  ammo: number[];
  /** 0..1 through a reload (null: not reloading), and the seconds left in it. */
  reload: number | null;
  reloadSeconds: number;
  /** Bringing a gun up after a switch. */
  drawing: boolean;
  /** Aimed in, and how far its aim has settled (0..1; the sniper's scope steadies). */
  aiming: boolean;
  settled: number;
  /** The aim-in view: field of view as a share of the hip's (1 from the hip). */
  zoom: number;
  /** A shot's spread now, in sixteenths of an AIM step (the reticle opens with it). */
  spread: number;
  /** The floor gun a press of the use key would take in hand (no car in reach): its class and rarity, or null. */
  swap: { gun: number; tier: number } | null;
  headshots: number;
  charges: royale.RoyaleCharges;
  /** Seconds until you can use an ability again (0: ready). */
  abilityCooldown: number;
  /** The gun in hand's recharge (its pump, its bolt), 0..1 (1: ready to fire). */
  fireReady: number;
  /** Your Fly is running. */
  flying: boolean;
  frozen: boolean;
  /** You're in deep water: slower, and no shots or abilities. */
  swimming: boolean;
  /** You're on a ladder: no shots. */
  climbing: boolean;
  /** You're standing on a climbable structure's top (a deck, a porch, a roof). */
  onTop: boolean;
  /** You pressed fire just now and it couldn't (and why), or null. */
  fireBlocked: FireBlock;
  /** The car you drive (its index in state.vehicles), or -1 on foot. */
  vehicle: number;
  /** Its health and the most it can have (its kind's; 0 on foot): the car takes the shots meant for you. */
  carHealth: number;
  carMaxHealth: number;
  /** Its kind (null on foot): the plate names it (VEHICLE_KIND_LABEL). */
  carKind: royale.VehicleKind | null;
  /** The car a press of the use key would get you into (game-core vehicleToEnter), or -1: the "Get in" prompt. */
  canEnter: number;
  knockouts: number;
  damageDealt: number;
  /** Your finishing place once you're out (or the winner's 1), else null. */
  placement: number | null;
  /** You won (the last one standing). */
  won: boolean;
  /** Who knocked you out: an entrant index, or null (the storm, or you're still in). */
  knockedOutBy: number | null;
}

/** Each kind of car's name on the HUD's plate. */
export const VEHICLE_KIND_LABEL: Readonly<Record<royale.VehicleKind, string>> = {
  sports: "Sports car",
  muscle: "Muscle car",
  suv: "SUV",
  pickup: "Pickup",
  truck: "Heavy truck",
};

/** A car's health bar shows plates of this much health (a big car's of BIG_CAR_SEGMENT: a truck's 900 would be 18 slivers). */
export const CAR_SEGMENT = 50;
export const BIG_CAR_SEGMENT = 100;

/** How many plates a car's bar shows for its kind's health: 4 for a sports car to 9 for the truck. */
export function carSegments(maxHealth: number): number {
  const segment = maxHealth > 400 ? BIG_CAR_SEGMENT : CAR_SEGMENT;
  return Math.max(1, Math.round((Number.isFinite(maxHealth) ? maxHealth : 0) / segment));
}

/**
 * The HUD's view of the match for entrant `index` (`fireBlocked`: a press of fire that did nothing
 * just now; `moving`: on the move, for the spread).
 */
export function royaleHud(state: royale.RoyaleState, index: number, status: RoyaleStatus, paused: boolean, fireBlocked: FireBlock = null, moving = false): RoyaleHudSnapshot {
  const b = state.bodies[index]!;
  const r = state.rules;
  const held = royale.heldWeapon(state, b);
  const spec = held?.rules;
  const aiming = b.aimTicks > 0 && spec !== undefined;
  const swap = b.stage === "ground" && royale.vehicleToEnter(state, b) < 0 ? royale.weaponToSwap(state, b) : null;
  const won = state.result !== null && state.result.winner === index;
  const car = b.stage === "ground" && b.vehicle >= 0 ? state.vehicles[b.vehicle] : undefined;
  return {
    status,
    paused,
    level: royale.royaleLevelForSeed(state.seed),
    seconds: state.tick / r.simHz,
    health: b.health,
    shield: b.shield,
    maxHealth: r.maxHealth,
    maxShield: r.maxShield,
    alive: state.alive,
    total: state.bodies.length,
    storm: stormView(state.storm, r.simHz),
    outside: b.stage === "ground" && !royale.insideStorm(state.storm, b.x, b.z),
    stage: b.stage,
    weapons: b.weapons.map((w) => (w ? { ...w } : null)),
    slot: b.slot,
    gun: held ? held.weapon.gun : -1,
    gunTier: held ? held.weapon.tier : 0,
    mag: held ? held.weapon.mag : 0,
    magazine: spec ? spec.magazine : 0,
    reserve: spec ? (b.ammo[spec.ammo] ?? 0) : 0,
    ammo: [...b.ammo],
    reload: b.reloadTicks > 0 && b.reloadTotal > 0 ? Math.round(((b.reloadTotal - b.reloadTicks) / b.reloadTotal) * 100) / 100 : null,
    reloadSeconds: b.reloadTicks / r.simHz,
    drawing: b.drawTicks > 0,
    aiming,
    settled: aiming ? Math.min(1, b.aimTicks / Math.max(1, spec.aimSettleTicks)) : 0,
    zoom: aiming ? spec.zoomPermille / 1000 : 1,
    spread: spec ? royale.gunSpread(spec, b.aimTicks, b.bloom, moving, b.airborne) : 0,
    swap: swap ? { gun: swap.gun, tier: swap.tier } : null,
    headshots: b.headshots,
    charges: { ...b.charges },
    abilityCooldown: b.abilityCooldown / r.simHz,
    fireReady: spec ? Math.round((1 - Math.min(1, b.fireCooldown / spec.fireTicks)) * 20) / 20 : 1,
    flying: b.flyTicks > 0,
    frozen: b.frozenTicks > 0,
    swimming: b.stage === "ground" && b.swimming,
    climbing: b.stage === "ground" && b.climbing >= 0,
    onTop: b.stage === "ground" && !b.airborne && b.climbing < 0 && royale.topAt(royale.royaleSpace(), b.x, b.z, b.y) >= 0,
    fireBlocked,
    vehicle: car ? car.id : -1,
    carHealth: car ? car.health : 0,
    carMaxHealth: car ? royale.vehicleSpec(r, car.kind).health : 0,
    carKind: car ? car.kind : null,
    canEnter: royale.vehicleToEnter(state, b),
    knockouts: b.knockouts,
    damageDealt: b.damageDealt,
    placement: won ? 1 : b.placement,
    won,
    knockedOutBy: b.knockedOutBy,
  };
}

/** The end card's headline: the win, or your place. */
export function placementTitle(placement: number | null, total: number, won: boolean): string {
  if (won) return "Blasted off!";
  return placement === null ? "Knocked out" : `#${placement} of ${total}`;
}

/** The end card's line under the headline. */
export function placementLine(hud: Pick<RoyaleHudSnapshot, "won" | "knockouts" | "knockedOutBy" | "placement">): string {
  const kos = `${hud.knockouts} knockout${hud.knockouts === 1 ? "" : "s"}`;
  if (hud.won) return `Last one standing, with ${kos}.`;
  const by = hud.knockedOutBy === null ? "The blizzard caught you" : "A rival knocked you out";
  return `${by}. ${kos[0]!.toUpperCase()}${kos.slice(1)}.`;
}
