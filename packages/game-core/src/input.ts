/**
 * What a player's controller says to the sim: one `ManualInput` per tick, and the integer aim
 * table.
 *
 * Integers only. No floating-point trig (sin, cos, atan2, hypot) anywhere in this module:
 * the aim table is literal data. The two yaw helpers (aimStepFromYaw, aimYaw) only scale by
 * π and are for clients (camera to aim step, aim step to a rendered heading), not the sim.
 */
import type { CommandKind } from "./strategy";

/** One tick of a player's input, in the sim frame (the client converts camera-relative sticks). */
export interface ManualInput {
  /** Stick along sim X (toward team 1's base), int8 −127..127. */
  moveX: number;
  /** Stick along sim Z (toward the upper deck), int8 −127..127. */
  moveZ: number;
  /** Aim direction: an index into AIM_VECTORS, 0..255. */
  aim: number;
  /** BUTTON bits (0–4) plus an order in bits 5–6 (orderOf / withOrder), 0..127. */
  buttons: number;
  /** An ability pressed this tick (ABILITY_CODES: 1 fly, 2 magnet, 3 freeze), 0 or absent for none. One-shot like fire. */
  ability?: number;
}

/** The ability codes of ManualInput.ability, index = code (0: none). */
export const ABILITY_CODES = [null, "fly", "magnet", "freeze"] as const;
export type AbilityCode = 0 | 1 | 2 | 3;

/** The ability an input presses, or null. */
export function abilityOf(input: Pick<ManualInput, "ability">): "fly" | "magnet" | "freeze" | null {
  const code = input.ability ?? 0;
  return Number.isInteger(code) && code >= 1 && code <= 3 ? ABILITY_CODES[code]! : null;
}

/** The code of an ability, for ManualInput.ability. */
export function abilityCode(kind: "fly" | "magnet" | "freeze"): AbilityCode {
  return ABILITY_CODES.indexOf(kind) as AbilityCode;
}

/**
 * Button bits. Fire, dash, jump and switch are one-shot (the client latches them until a
 * step consumes them); sprint is held. Bits 5–6 carry an order (ORDER_MASK).
 */
export const BUTTON = { fire: 1, sprint: 2, dash: 4, jump: 8, switch: 16 } as const;

/** The largest stick value on either axis (int8 without −128, so the stick is symmetric). */
export const MOVE_MAX = 127;
/** Aim steps per full turn (AIM_VECTORS has one entry each). */
export const AIM_STEPS = 256;
/** AIM_VECTORS are unit vectors scaled by this (2^12). */
export const AIM_SCALE = 4096;
/** Every button and order bit together: buttons are 7 bits. */
export const BUTTONS_MAX = 127;
/** Bits 5–6 of `buttons`: 0 none, 1 Rush, 2 Regroup, 3 Defend. */
export const ORDER_MASK = 0b0110_0000;
export const ORDER_SHIFT = 5;
const ORDER_CODES: readonly (CommandKind | null)[] = [null, "rush", "regroup", "defend"];

/** The order folded into `buttons`, or null for none. */
export function orderOf(buttons: number): CommandKind | null {
  return ORDER_CODES[(buttons & ORDER_MASK) >> ORDER_SHIFT] ?? null;
}

/** `buttons` with its order bits set to `order` (null clears them); every other button is kept. */
export function withOrder(buttons: number, order: CommandKind | null): number {
  const code = ORDER_CODES.indexOf(order);
  if (code < 0) throw new RangeError(`unknown order ${String(order)}`);
  return (buttons & BUTTONS_MAX & ~ORDER_MASK) | (code << ORDER_SHIFT);
}

const intIn = (value: unknown, min: number, max: number): boolean =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/** Whether `value` is a well-formed ManualInput (integers, each field in range). */
export function isManualInput(value: unknown): value is ManualInput {
  if (typeof value !== "object" || value === null) return false;
  const input = value as Record<string, unknown>;
  return (
    intIn(input.moveX, -MOVE_MAX, MOVE_MAX) &&
    intIn(input.moveZ, -MOVE_MAX, MOVE_MAX) &&
    intIn(input.aim, 0, AIM_STEPS - 1) &&
    intIn(input.buttons, 0, BUTTONS_MAX) &&
    (input.ability === undefined || intIn(input.ability, 0, ABILITY_CODES.length - 1))
  );
}

/**
 * A valid ManualInput from loose client numbers: sticks rounded and clamped to ±127, aim
 * rounded and wrapped into 0..255, buttons truncated to their 7 bits. NaN becomes 0.
 */
export function clampInput(input: ManualInput): ManualInput {
  const whole = (value: number): number => (Number.isFinite(value) ? Math.round(value) : 0);
  const stick = (value: number): number => Math.max(-MOVE_MAX, Math.min(MOVE_MAX, whole(value))) + 0;
  const clamped: ManualInput = {
    moveX: stick(input.moveX),
    moveZ: stick(input.moveZ),
    aim: (((whole(input.aim) % AIM_STEPS) + AIM_STEPS) % AIM_STEPS) + 0,
    buttons: (Number.isFinite(input.buttons) ? Math.trunc(input.buttons) : 0) & BUTTONS_MAX,
  };
  const ability = whole(input.ability ?? 0);
  if (ability >= 1 && ability < ABILITY_CODES.length) clamped.ability = ability;
  return clamped;
}

/* ------------------------------------------------------------------- aiming */

/**
 * The aim table: step s is the integer unit vector [x, z] × 4096 at sim yaw s × 2π / 256,
 * where sim yaw is the same angle pose.ts uses (yaw = atan2(dx, dz)), so [x, z] = [sin, cos].
 *
 * - Step 0 faces sim +Z (from the lower lane, z = 6, toward the upper deck, z = 22).
 * - Step 64 faces sim +X (from team 0's base toward team 1's).
 * - Step 128 faces −Z; step 192 faces −X.
 * - Steps increase from +Z toward +X: a positive turn about +Y (counter-clockwise seen from
 *   above), the same direction as a three.js yaw.
 *
 * In world terms (apps/web world/coords.ts, which turns the sim +90° about Y), step s faces
 * world yaw s × 2π / 256 + π/2: step 0 is world +X, step 64 world −Z. A client converts a
 * world camera yaw with `aimStepFromYaw(worldYaw − π/2)`.
 *
 * Generated offline once (one octant from Math.round(4096 × sin / cos), the rest by exact
 * symmetry) and embedded as literals, so the sim never evaluates trig. Opposite steps negate
 * (s + 128 → [−x, −z]), a quarter turn maps [x, z] to [z, −x], and every length is 4096 ± 1.
 */
export const AIM_VECTORS: readonly (readonly [number, number])[] = Object.freeze(
  (
    [
      [0, 4096], [101, 4095], [201, 4091], [301, 4085], [401, 4076], [501, 4065], [601, 4052], [700, 4036],
      [799, 4017], [897, 3996], [995, 3973], [1092, 3948], [1189, 3920], [1285, 3889], [1380, 3857], [1474, 3822],
      [1567, 3784], [1660, 3745], [1751, 3703], [1842, 3659], [1931, 3612], [2019, 3564], [2106, 3513], [2191, 3461],
      [2276, 3406], [2359, 3349], [2440, 3290], [2520, 3229], [2598, 3166], [2675, 3102], [2751, 3035], [2824, 2967],
      [2896, 2896], [2967, 2824], [3035, 2751], [3102, 2675], [3166, 2598], [3229, 2520], [3290, 2440], [3349, 2359],
      [3406, 2276], [3461, 2191], [3513, 2106], [3564, 2019], [3612, 1931], [3659, 1842], [3703, 1751], [3745, 1660],
      [3784, 1567], [3822, 1474], [3857, 1380], [3889, 1285], [3920, 1189], [3948, 1092], [3973, 995], [3996, 897],
      [4017, 799], [4036, 700], [4052, 601], [4065, 501], [4076, 401], [4085, 301], [4091, 201], [4095, 101],
      [4096, 0], [4095, -101], [4091, -201], [4085, -301], [4076, -401], [4065, -501], [4052, -601], [4036, -700],
      [4017, -799], [3996, -897], [3973, -995], [3948, -1092], [3920, -1189], [3889, -1285], [3857, -1380], [3822, -1474],
      [3784, -1567], [3745, -1660], [3703, -1751], [3659, -1842], [3612, -1931], [3564, -2019], [3513, -2106], [3461, -2191],
      [3406, -2276], [3349, -2359], [3290, -2440], [3229, -2520], [3166, -2598], [3102, -2675], [3035, -2751], [2967, -2824],
      [2896, -2896], [2824, -2967], [2751, -3035], [2675, -3102], [2598, -3166], [2520, -3229], [2440, -3290], [2359, -3349],
      [2276, -3406], [2191, -3461], [2106, -3513], [2019, -3564], [1931, -3612], [1842, -3659], [1751, -3703], [1660, -3745],
      [1567, -3784], [1474, -3822], [1380, -3857], [1285, -3889], [1189, -3920], [1092, -3948], [995, -3973], [897, -3996],
      [799, -4017], [700, -4036], [601, -4052], [501, -4065], [401, -4076], [301, -4085], [201, -4091], [101, -4095],
      [0, -4096], [-101, -4095], [-201, -4091], [-301, -4085], [-401, -4076], [-501, -4065], [-601, -4052], [-700, -4036],
      [-799, -4017], [-897, -3996], [-995, -3973], [-1092, -3948], [-1189, -3920], [-1285, -3889], [-1380, -3857], [-1474, -3822],
      [-1567, -3784], [-1660, -3745], [-1751, -3703], [-1842, -3659], [-1931, -3612], [-2019, -3564], [-2106, -3513], [-2191, -3461],
      [-2276, -3406], [-2359, -3349], [-2440, -3290], [-2520, -3229], [-2598, -3166], [-2675, -3102], [-2751, -3035], [-2824, -2967],
      [-2896, -2896], [-2967, -2824], [-3035, -2751], [-3102, -2675], [-3166, -2598], [-3229, -2520], [-3290, -2440], [-3349, -2359],
      [-3406, -2276], [-3461, -2191], [-3513, -2106], [-3564, -2019], [-3612, -1931], [-3659, -1842], [-3703, -1751], [-3745, -1660],
      [-3784, -1567], [-3822, -1474], [-3857, -1380], [-3889, -1285], [-3920, -1189], [-3948, -1092], [-3973, -995], [-3996, -897],
      [-4017, -799], [-4036, -700], [-4052, -601], [-4065, -501], [-4076, -401], [-4085, -301], [-4091, -201], [-4095, -101],
      [-4096, 0], [-4095, 101], [-4091, 201], [-4085, 301], [-4076, 401], [-4065, 501], [-4052, 601], [-4036, 700],
      [-4017, 799], [-3996, 897], [-3973, 995], [-3948, 1092], [-3920, 1189], [-3889, 1285], [-3857, 1380], [-3822, 1474],
      [-3784, 1567], [-3745, 1660], [-3703, 1751], [-3659, 1842], [-3612, 1931], [-3564, 2019], [-3513, 2106], [-3461, 2191],
      [-3406, 2276], [-3349, 2359], [-3290, 2440], [-3229, 2520], [-3166, 2598], [-3102, 2675], [-3035, 2751], [-2967, 2824],
      [-2896, 2896], [-2824, 2967], [-2751, 3035], [-2675, 3102], [-2598, 3166], [-2520, 3229], [-2440, 3290], [-2359, 3349],
      [-2276, 3406], [-2191, 3461], [-2106, 3513], [-2019, 3564], [-1931, 3612], [-1842, 3659], [-1751, 3703], [-1660, 3745],
      [-1567, 3784], [-1474, 3822], [-1380, 3857], [-1285, 3889], [-1189, 3920], [-1092, 3948], [-995, 3973], [-897, 3996],
      [-799, 4017], [-700, 4036], [-601, 4052], [-501, 4065], [-401, 4076], [-301, 4085], [-201, 4091], [-101, 4095],
    ] as [number, number][]
  ).map((vector) => Object.freeze(vector) as readonly [number, number]),
);

/**
 * Client only (floating point): the aim step nearest a sim yaw in radians (pose.ts's
 * convention, atan2(dx, dz)). For a world yaw (three.js), pass `worldYaw − π/2`.
 */
export function aimStepFromYaw(simYaw: number): number {
  if (!Number.isFinite(simYaw)) return 0;
  const step = Math.round((simYaw * AIM_STEPS) / (2 * Math.PI));
  return (((step % AIM_STEPS) + AIM_STEPS) % AIM_STEPS) + 0;
}

/** Client only (floating point): the sim yaw in radians an aim step faces, in [0, 2π). */
export function aimYaw(step: number): number {
  return ((((step % AIM_STEPS) + AIM_STEPS) % AIM_STEPS) * 2 * Math.PI) / AIM_STEPS;
}
