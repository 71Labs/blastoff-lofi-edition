/**
 * Pure animation curves for the arena: the winning rocket's launch, score-driven glow and
 * event flares. No three.js; the scene samples these every frame.
 */

/** Rumble on the plinth before liftoff. */
export const IGNITION_SECONDS = 0.9;
/** Liftoff acceleration: about 58 m of climb by the end of the 4.5 s outro. */
export const LAUNCH_ACCEL = 9;
const SHAKE_AMPLITUDE = 0.06;

export interface LaunchPose {
  /** Metres above the plinth. */
  lift: number;
  /** Lateral rumble offsets, metres. */
  shakeX: number;
  shakeZ: number;
  /** Small wobble about the vertical axis, radians. */
  wobble: number;
  /** 0..1 engine intensity (drives the glow). */
  engine: number;
}

export function emptyLaunchPose(): LaunchPose {
  return { lift: 0, shakeX: 0, shakeZ: 0, wobble: 0, engine: 0 };
}

/**
 * Rocket pose `seconds` after the launch started (negative = not launched). Reduced
 * motion keeps the climb (it is the outcome signal) but drops the rumble and wobble.
 */
export function rocketLaunchPose(seconds: number, reducedMotion: boolean, out: LaunchPose = emptyLaunchPose()): LaunchPose {
  if (!(seconds >= 0)) {
    out.lift = 0;
    out.shakeX = 0;
    out.shakeZ = 0;
    out.wobble = 0;
    out.engine = 0;
    return out;
  }
  const flight = Math.max(0, seconds - IGNITION_SECONDS);
  out.lift = 0.5 * LAUNCH_ACCEL * flight * flight;
  out.engine = Math.min(1, seconds / IGNITION_SECONDS);
  if (reducedMotion) {
    out.shakeX = 0;
    out.shakeZ = 0;
    out.wobble = 0;
    return out;
  }
  // Rumble builds through ignition, then fades over the first second of flight.
  const build = Math.min(1, seconds / IGNITION_SECONDS);
  const fade = Math.max(0, 1 - flight);
  const amp = SHAKE_AMPLITUDE * build * fade;
  out.shakeX = amp * Math.sin(seconds * 71);
  out.shakeZ = amp * Math.cos(seconds * 53);
  out.wobble = 0.03 * build * fade * Math.sin(seconds * 23);
  return out;
}

/** How charged a team's rocket looks: 0 at no fuel, 1 at the fuel needed to win. */
export function scoreCharge(deposited: number, fuelToWin: number): number {
  if (!(fuelToWin > 0)) return 0;
  return Math.min(1, Math.max(0, deposited / fuelToWin));
}

/**
 * A one-shot flare: 1 at `age` 0 easing to 0 at `duration`. Returns 0 before it starts
 * (negative or NaN age) and after it ends.
 */
export function flare(age: number, duration: number): number {
  if (!(age >= 0) || age >= duration) return 0;
  const t = 1 - age / duration;
  return t * t;
}

/** Slow 0..1 breathing pulse for idle glows. */
export function breathe(time: number, period: number, phase = 0): number {
  return 0.5 + 0.5 * Math.sin((time / period + phase) * Math.PI * 2);
}

/** Emissive intensity of a team's pads: brighter as fuel comes in, a kick on each deposit. */
export function padGlow(charge: number, depositFlare: number, launchEngine: number): number {
  return 0.7 + 1.3 * charge + 1.6 * depositFlare + 2 * launchEngine;
}

/** Emissive intensity of a rocket body (a team-colour tint, so it stays subtle). */
export function rocketGlow(charge: number, launchEngine: number): number {
  return 0.03 + 0.22 * charge * charge + 0.35 * launchEngine;
}
