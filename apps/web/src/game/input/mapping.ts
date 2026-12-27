/**
 * The pure maths between a player's devices and one `ManualInput`. No DOM, no React, no
 * three.js.
 *
 * Yaw convention: `yaw` is a world facing yaw, the same as ActorFrame.facing: a model that
 * faces +Z turned by `yaw` looks along world (sin yaw, cos yaw). Team 0 looks at the rival
 * base with yaw π. A three.js camera looking the same way has rotation.y = yaw + π.
 *
 * Sticks are (right, forward) in −1..1, screen-up being forward. They become sim-frame
 * moveX/moveZ through the yaw (world/coords.ts: sim x = 20 − world z, sim z = world x + 14).
 */
import { BUTTON, MOVE_MAX, abilityCode, aimStepFromYaw, aimYaw, withOrder, type AbilityKind, type CommandKind, type ManualInput } from "@lofi/game-core";
import { wrapAngle } from "../world/coords";

/* ------------------------------------------------------------------ actions */

/** Everything a key, a mouse button, a touch button or a pad button can mean. */
export type ControlAction =
  | "forward"
  | "back"
  | "left"
  | "right"
  | "fire"
  | "sprint"
  | "jump"
  | "dash"
  | "switch"
  | "rush"
  | "regroup"
  | "defend"
  | "fly"
  | "magnet"
  | "freeze"
  /** The open world's traversal: take hold of or use what's in reach, and let go. No battle reads them. */
  | "interact"
  | "drop"
  /** The open world's staff strike and flask. No battle reads them. */
  | "attack"
  | "flask"
  /** The open world's combat: the heavy plasma strike, the dodge roll, lock-on and Rally. No battle reads them. */
  | "heavy"
  | "dodge"
  | "lock"
  | "rally"
  /** The open world at the wheel: the horn (held), and the car radio's next and previous station. No battle reads them. */
  | "horn"
  | "station-next"
  | "station-prev";

/** The one-shot actions: a press counts once (latched until a sim step uses it), holding does nothing more. */
export const ONE_SHOT_ACTIONS: readonly ControlAction[] = ["jump", "dash", "switch", "rush", "regroup", "defend", "fly", "magnet", "freeze"];

/**
 * One-shot actions with no ManualInput bit (the open world's interact, drop, attack, flask, heavy,
 * dodge, lock and Rally, and the car radio's stations): a press is latched until
 * ManualController.takePress (or the next read) takes it.
 */
export const PRESS_ACTIONS: readonly ControlAction[] = ["interact", "drop", "attack", "flask", "heavy", "dodge", "lock", "rally", "station-next", "station-prev"];

/** The orders, keyed by their action. */
export const ORDER_ACTIONS: Readonly<Partial<Record<ControlAction, CommandKind>>> = { rush: "rush", regroup: "regroup", defend: "defend" };

/** The abilities, keyed by their action. */
export const ABILITY_ACTIONS: Readonly<Partial<Record<ControlAction, AbilityKind>>> = { fly: "fly", magnet: "magnet", freeze: "freeze" };

/**
 * Desktop keys by KeyboardEvent.code (the physical key, so WASD stays put on any layout).
 * WASD or arrows move, Shift sprints, Space jumps, Ctrl or C dashes, Tab switches, 1/2/3
 * give Rush, Regroup and Defend, F flies, E pulls fuel in (Magnet) and Q freezes the rival
 * in your aim. The left mouse button fires (MOUSE_BINDINGS).
 */
export const KEY_BINDINGS: Readonly<Record<string, ControlAction>> = {
  KeyW: "forward",
  ArrowUp: "forward",
  KeyS: "back",
  ArrowDown: "back",
  KeyA: "left",
  ArrowLeft: "left",
  KeyD: "right",
  ArrowRight: "right",
  ShiftLeft: "sprint",
  ShiftRight: "sprint",
  Space: "jump",
  ControlLeft: "dash",
  ControlRight: "dash",
  KeyC: "dash",
  Tab: "switch",
  Digit1: "rush",
  Digit2: "regroup",
  Digit3: "defend",
  Numpad1: "rush",
  Numpad2: "regroup",
  Numpad3: "defend",
  KeyF: "fly",
  KeyE: "magnet",
  KeyQ: "freeze",
};

/** MouseEvent.button: 0 is the main (left) button. */
export const MOUSE_BINDINGS: Readonly<Record<number, ControlAction>> = { 0: "fire" };

/** The action a key means in `bindings` (default: KEY_BINDINGS), or null. */
export function actionForKey(code: string, bindings: Readonly<Record<string, ControlAction>> = KEY_BINDINGS): ControlAction | null {
  return Object.hasOwn(bindings, code) ? bindings[code]! : null;
}

/** The action a mouse button means in `bindings` (default: MOUSE_BINDINGS), or null. */
export function actionForMouseButton(button: number, bindings: Readonly<Record<number, ControlAction>> = MOUSE_BINDINGS): ControlAction | null {
  return Object.hasOwn(bindings, button) ? bindings[button]! : null;
}

/** The BUTTON bit for an action, or 0 (movement and orders have none). */
export function buttonBit(action: ControlAction): number {
  switch (action) {
    case "fire":
      return BUTTON.fire;
    case "sprint":
      return BUTTON.sprint;
    case "dash":
      return BUTTON.dash;
    case "jump":
      return BUTTON.jump;
    case "switch":
      return BUTTON.switch;
    default:
      return 0;
  }
}

/* ------------------------------------------------------------------- sticks */

export interface Stick {
  /** −1 (left) .. 1 (right). */
  x: number;
  /** −1 (back) .. 1 (forward). */
  y: number;
}

/** Movement keys held → a stick, diagonals normalised to length 1 (no faster diagonal run). */
export function keyboardStick(held: { has(action: ControlAction): boolean }): Stick {
  const x = (held.has("right") ? 1 : 0) - (held.has("left") ? 1 : 0);
  const y = (held.has("forward") ? 1 : 0) - (held.has("back") ? 1 : 0);
  if (x !== 0 && y !== 0) return { x: x * Math.SQRT1_2, y: y * Math.SQRT1_2 };
  return { x, y };
}

/** Default radial dead zone for analogue sticks (fraction of full tilt). */
export const DEAD_ZONE = 0.15;

/**
 * A radial dead zone with rescale: inside `deadZone` the stick is centred; beyond it the
 * length ramps from 0 to 1, so there is no jump at the edge. The result never passes 1.
 */
export function applyDeadZone(stick: Stick, deadZone = DEAD_ZONE): Stick {
  const length = Math.hypot(stick.x, stick.y);
  if (!Number.isFinite(length) || length <= deadZone) return { x: 0, y: 0 };
  const scaled = Math.min(1, (length - deadZone) / (1 - deadZone));
  return { x: (stick.x / length) * scaled, y: (stick.y / length) * scaled };
}

/** Clamps a stick to length 1. */
export function clampStick(stick: Stick): Stick {
  const length = Math.hypot(stick.x, stick.y);
  if (!Number.isFinite(length)) return { x: 0, y: 0 };
  return length > 1 ? { x: stick.x / length, y: stick.y / length } : stick;
}

/**
 * A floating touch stick: the finger's offset from where it first landed, over `radius`
 * CSS px, screen-down being back. Dead zone applied, length at most 1. `over` is how far
 * past the rim the finger is pulled (1.0 = on the rim), for push-to-sprint.
 */
export function touchStick(originX: number, originY: number, x: number, y: number, radius: number, deadZone = DEAD_ZONE): Stick & { over: number } {
  const r = Math.max(1, radius);
  const raw = { x: (x - originX) / r, y: -(y - originY) / r };
  const over = Math.hypot(raw.x, raw.y);
  const stick = applyDeadZone(clampStick(raw), deadZone);
  return { ...stick, over: Number.isFinite(over) ? over : 0 };
}

/** Pulling the touch stick this far past its rim (× radius) sprints. */
export const TOUCH_SPRINT_OVER = 1.35;

/* ------------------------------------------------------- camera → sim frame */

/**
 * A camera-relative stick to the sim's moveX/moveZ (int8, length at most 127).
 *
 * With the camera looking along world (sin yaw, cos yaw), forward moves that way and right
 * moves along world (−cos yaw, sin yaw). A world move maps to the sim as coords.ts says:
 * sim dx = −world dz, sim dz = world dx. Team 0 looking at the rival base (yaw π) pushing
 * forward gets moveX +127 (toward team 1's base); pushing right gets moveZ +127 (the deck).
 */
export function cameraRelativeMove(stick: Stick, yaw: number): { moveX: number; moveZ: number } {
  const { x: right, y: forward } = clampStick(stick);
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  const worldX = -right * cos + forward * sin;
  const worldZ = right * sin + forward * cos;
  let moveX = Math.round(-worldZ * MOVE_MAX);
  let moveZ = Math.round(worldX * MOVE_MAX);
  // Rounding both axes up can make a diagonal 0.2% longer than full tilt: trim the larger
  // axis (both when they're equal, so an exact diagonal stays exact).
  while (moveX * moveX + moveZ * moveZ > MOVE_MAX * MOVE_MAX) {
    const x = Math.abs(moveX);
    const z = Math.abs(moveZ);
    if (x >= z) moveX -= Math.sign(moveX);
    if (z >= x) moveZ -= Math.sign(moveZ);
  }
  // +0, never −0 (the input log compares integers).
  return { moveX: moveX + 0, moveZ: moveZ + 0 };
}

/** The aim step (0..255) for a world facing yaw: aimStepFromYaw(yaw − π/2) (input.ts). */
export function aimFromWorldYaw(yaw: number): number {
  return aimStepFromYaw(yaw - Math.PI / 2);
}

/** The world facing yaw an aim step points along, in (−π, π]. */
export function worldYawFromAim(step: number): number {
  return wrapAngle(aimYaw(step) + Math.PI / 2);
}

/* --------------------------------------------------------------------- look */

/** Mouse look, radians per CSS px of pointer-lock movement. */
export const MOUSE_SENSITIVITY = 0.0025;
/** Touch look (right-side drag), radians per CSS px. */
export const TOUCH_LOOK_SENSITIVITY = 0.006;
/** Gamepad right stick at full tilt, radians per second. */
export const PAD_LOOK_SPEED = 3.2;
/** Pitch limits, radians: positive looks up. */
export const PITCH_MIN = -0.6;
export const PITCH_MAX = 0.75;

export interface Look {
  yaw: number;
  pitch: number;
}

/**
 * Turns the view by a pointer delta (CSS px, screen-down positive): right turns right
 * (yaw decreases, see the convention above), up looks up. Pitch is clamped; yaw wraps.
 */
export function turnLook(look: Look, dx: number, dy: number, sensitivity: number): Look {
  const safe = (value: number) => (Number.isFinite(value) ? value : 0);
  return {
    yaw: wrapAngle(look.yaw - safe(dx) * sensitivity),
    pitch: Math.min(PITCH_MAX, Math.max(PITCH_MIN, look.pitch - safe(dy) * sensitivity)),
  };
}

/* ------------------------------------------------------------------ gamepad */

/** What one standard-mapping gamepad says this frame. */
export interface PadState {
  move: Stick;
  look: Stick;
  held: Set<ControlAction>;
  /** The analogue triggers (LT, RT), 0..1 (0 on a pad without them): a car's brake and throttle. */
  triggers: { left: number; right: number };
}

/**
 * The W3C "standard" gamepad layout: left stick moves, right stick looks, RT or RB fires,
 * LT or L3 sprints, A jumps, B or X dashes, Y switches, d-pad up/left/right give Rush,
 * Regroup and Defend. Sticks get the radial dead zone. X is also interact and B also drop (the
 * open world's traversal), RB also attack, RT also heavy and Y also a flask (its staff and
 * flasks); B is also dodge, LB also Rally and R3 also lock-on (its combat); at the wheel R3 is the
 * horn and the d-pad's left and right the radio's stations (L3 boosts there); the battles read
 * none of those.
 */
export function readPad(axes: readonly number[], buttons: readonly { pressed: boolean; value?: number }[], deadZone = DEAD_ZONE): PadState {
  const axis = (index: number) => (Number.isFinite(axes[index]) ? axes[index]! : 0);
  const down = (index: number) => {
    const button = buttons[index];
    return !!button && (button.pressed || (button.value ?? 0) > 0.5);
  };
  const held = new Set<ControlAction>();
  if (down(7) || down(5)) held.add("fire");
  // The open world: RB the staff (held: a heavy), RT the heavy plasma strike.
  if (down(5)) held.add("attack");
  if (down(7)) held.add("heavy");
  if (down(6) || down(10)) held.add("sprint");
  if (down(0)) held.add("jump");
  if (down(1) || down(2)) held.add("dash");
  if (down(2)) held.add("interact");
  if (down(1)) {
    held.add("drop");
    held.add("dodge");
  }
  if (down(3)) {
    held.add("switch");
    held.add("flask");
  }
  if (down(12)) held.add("rush");
  if (down(14)) {
    held.add("regroup");
    held.add("station-prev");
  }
  if (down(15)) {
    held.add("defend");
    held.add("station-next");
  }
  // Abilities: d-pad down flies, L-bumper freezes, right-stick click pulls fuel in.
  if (down(13)) held.add("fly");
  if (down(4)) {
    held.add("freeze");
    held.add("rally");
  }
  if (down(11)) {
    held.add("magnet");
    held.add("lock");
    held.add("horn");
  }
  const trigger = (index: number) => {
    const value = buttons[index]?.value ?? (buttons[index]?.pressed ? 1 : 0);
    return Number.isFinite(value) && value > deadZone ? Math.min(1, value) : 0;
  };
  return {
    move: applyDeadZone({ x: axis(0), y: -axis(1) }, deadZone),
    look: applyDeadZone({ x: axis(2), y: -axis(3) }, deadZone),
    held,
    triggers: { left: trigger(6), right: trigger(7) },
  };
}

/* -------------------------------------------------------------------- input */

/**
 * One ManualInput from a sampled control state: the stick through the camera yaw, the aim
 * from the yaw, held buttons (sprint, fire) plus this frame's one-shot bits and order.
 */
export function composeInput(params: { stick: Stick; yaw: number; held: number; pressed: number; order: CommandKind | null; ability?: AbilityKind | null }): ManualInput {
  const { moveX, moveZ } = cameraRelativeMove(params.stick, params.yaw);
  const bits = (params.held | params.pressed) & (BUTTON.fire | BUTTON.sprint | BUTTON.dash | BUTTON.jump | BUTTON.switch);
  const input: ManualInput = { moveX, moveZ, aim: aimFromWorldYaw(params.yaw), buttons: withOrder(bits, params.order) };
  if (params.ability) input.ability = abilityCode(params.ability);
  return input;
}
