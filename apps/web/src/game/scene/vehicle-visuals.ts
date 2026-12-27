/**
 * The cars' look in numbers: pure helpers for open-world/open-vehicles.ts, tested headless
 * (vehicle-visuals.test.mts). Nothing here changes the sim: the roll, pitch, bounce and dust are
 * drawn only.
 *
 *   tint       a touch of shade per car (the models are their real colours), and a wreck's char
 *   body       the roll into a turn (from the sim's own turn rate) and the pitch as it speeds
 *              up or brakes, eased so a tick's step never jolts it; a little bounce on its
 *              springs over bumps; a wreck's slump. The wheels are part of each model (they
 *              don't turn), so the lean stays small: a few degrees at most
 *   smoke      how much a hurt car smokes (from under DAMAGE_SMOKE_SHARE of its kind's
 *              health), and a wreck's wisp after its burst
 *   dust       how much dust the back tyres kick up, by speed and how hard it's speeding up
 */

/* ------------------------------------------------------------------ tint */

/**
 * Each model is already its real colour, so a car's instance colour only shades it a touch: the
 * two cars of a kind don't look stamped from one mould. Multipliers (sRGB), by car id in turn.
 */
export const CAR_TINTS = ["#ffffff", "#e9eef6", "#f7eee4", "#eef4ea"] as const;

/** A car's shade by its id. */
export function carTint(id: number): string {
  const n = CAR_TINTS.length;
  return CAR_TINTS[((Math.trunc(id) % n) + n) % n]!;
}

/** A wreck: charred near black (a multiplier on its model's colours). */
export const WRECK_TINT = "#3a312c";

/* ------------------------------------------------------------------ body */

/** Roll per (m/s × rad/s) of sideways acceleration, and the most it leans (radians). */
const ROLL_PER_LATERAL = 0.006;
export const MAX_ROLL = 0.05;
/** Pitch per m/s² of acceleration (nose up speeding up, down braking), and the most (radians). */
const PITCH_PER_ACCEL = 0.004;
export const MAX_PITCH = 0.035;
/** How fast the body settles toward its lean (per second). */
const LEAN_RATE = 7;

const clamp = (value: number, limit: number): number => Math.max(-limit, Math.min(limit, Number.isFinite(value) ? value : 0));

/**
 * Where the body leans for a speed (m/s, + forward), a turn rate (rad/s, + left) and an
 * acceleration (m/s², + speeding up forward): it rolls out of the turn (a right turn tips its top
 * to the left, +x, which is a negative roll about +z) and pitches back as it speeds up (nose up is
 * a negative pitch about +x), dipping its nose under the brakes.
 */
export function leanTarget(speed: number, rate: number, accel: number): { roll: number; pitch: number } {
  return {
    roll: clamp(ROLL_PER_LATERAL * speed * rate, MAX_ROLL) + 0,
    pitch: clamp(-PITCH_PER_ACCEL * accel, MAX_PITCH) + 0,
  };
}

/** Eases `current` toward `target` at LEAN_RATE over `dt` seconds (reduced motion: halfway to none). */
export function easeLean(current: number, target: number, dt: number, rate = LEAN_RATE): number {
  if (!(dt > 0)) return current;
  return current + (target - current) * (1 - Math.exp(-rate * Math.min(0.25, dt)));
}

/**
 * The springs: the body bounces this much (m) per m/s of sudden climb or drop under the car (the
 * ground's rise from one frame to the next), springing back at BOUNCE_RATE and settling over
 * about half a second, never more than MAX_BOUNCE.
 */
const BOUNCE_PER_JOLT = 0.035;
export const MAX_BOUNCE = 0.08;
const BOUNCE_RATE = 13;
const BOUNCE_DAMPING = 7;

/** A body's bounce on its springs: its offset (m, + up) and its speed. */
export interface Bounce {
  offset: number;
  velocity: number;
}

/**
 * Steps a body's bounce `dt` seconds on: `jolt` (m/s) is how suddenly the ground under it
 * changed its climb this frame (a bump kicks the body down onto its springs, a crest lets it
 * float up), then the spring pulls it back to rest. Mutates and returns `b`.
 */
export function stepBounce(b: Bounce, jolt: number, dt: number): Bounce {
  if (!(dt > 0)) return b;
  const step = Math.min(0.05, dt);
  if (Number.isFinite(jolt)) b.velocity -= Math.max(-3, Math.min(3, jolt)) * BOUNCE_PER_JOLT * BOUNCE_RATE;
  b.velocity += (-BOUNCE_RATE * BOUNCE_RATE * b.offset - 2 * BOUNCE_DAMPING * b.velocity) * step;
  b.offset += b.velocity * step;
  if (b.offset > MAX_BOUNCE || b.offset < -MAX_BOUNCE) {
    b.offset = Math.max(-MAX_BOUNCE, Math.min(MAX_BOUNCE, b.offset));
    b.velocity = 0;
  }
  if (Math.abs(b.offset) < 1e-5 && Math.abs(b.velocity) < 1e-4) {
    b.offset = 0;
    b.velocity = 0;
  }
  return b;
}

/** A wreck slumps: this much lower on its burst tyres (m), tipped by a few degrees that differ from car to car. */
export const WRECK_SINK = 0.1;
export function wreckSlump(id: number): { roll: number; pitch: number } {
  const a = Math.sin(id * 12.9898 + 4.1) * 43758.5453;
  const b = Math.sin(id * 78.233 + 1.7) * 43758.5453;
  const u = a - Math.floor(a);
  const v = b - Math.floor(b);
  return { roll: (u < 0.5 ? -1 : 1) * (0.05 + v * 0.04), pitch: (v - 0.5) * 0.06 };
}

/* ------------------------------------------------------------------ smoke */

/** Under this share of its health a car smokes. */
export const DAMAGE_SMOKE_SHARE = 0.4;
/** A wreck's thin wisp (puffs a second): heavier for WRECK_WISP_SECONDS after the burst, then a trickle. */
export const WRECK_WISP_SECONDS = 20;

/**
 * Puffs a second from a car's engine: none while it's healthy; from DAMAGE_SMOKE_SHARE down it
 * smokes harder the closer it is to a wreck; a wreck keeps a little smoke going (`sinceWreck`
 * seconds after it blew).
 */
export function smokeRate(health: number, maxHealth: number, wrecked: boolean, sinceWreck = 0): number {
  if (wrecked) return sinceWreck < WRECK_WISP_SECONDS ? 3 : 1.1;
  if (!(maxHealth > 0)) return 0;
  const share = Math.max(0, health) / maxHealth;
  if (share >= DAMAGE_SMOKE_SHARE) return 0;
  return 3 + 9 * (1 - share / DAMAGE_SMOKE_SHARE);
}

/** How dark a hurt car's smoke is, 0 (grey) to 1 (black): from a third dark as it starts smoking, to black near a wreck. */
export function smokeDarkness(health: number, maxHealth: number, wrecked: boolean): number {
  if (wrecked) return 0.85;
  if (!(maxHealth > 0)) return 0;
  const toWreck = Math.max(0, Math.min(1, 1 - health / maxHealth / DAMAGE_SMOKE_SHARE));
  return 0.3 + 0.7 * toWreck;
}

/* ------------------------------------------------------------------- dust */

/** Under this speed (m/s) the tyres kick up no dust. */
export const DUST_MIN_SPEED = 3;

/**
 * Puffs a second off each back tyre for a car doing `speed` m/s (either way) and speeding up by
 * `accel` m/s²: from DUST_MIN_SPEED, more the faster it goes, and a spurt as it pulls away hard.
 */
export function dustRate(speed: number, accel: number): number {
  const v = Number.isFinite(speed) ? Math.abs(speed) : 0;
  const a = Number.isFinite(accel) ? Math.max(0, accel * Math.sign(speed || 1)) : 0;
  const pull = v > 0.5 && v < 10 ? Math.min(6, a * 0.5) : 0;
  if (v < DUST_MIN_SPEED) return pull;
  return Math.min(12, 2 + (v - DUST_MIN_SPEED) * 0.6) + pull;
}
