/**
 * A standing hero's life, as pure maths (open-world/hero-poses.ts applies it to the bones).
 * The roster's own idle clip is a big look-around: the hips swing about 90° and the head up to
 * 140° while the feet stay planted, which reads as the body twisting. So the hero holds the
 * clip's calm opening pose (feet planted, chest square, head forward) and this adds the motion:
 * a slow breath in the chest, a small weight sway in the lower spine, and an unhurried head
 * look that never strays far from the camera. All angles are small, so nothing bends.
 */

/** Degrees to radians. */
const DEG = Math.PI / 180;

/** One breath (seconds), and how far the chest and upper spine pitch with it. */
export const BREATH_SECONDS = 3.8;
const CHEST_BREATH = 1.6 * DEG;
const SPINE_BREATH = 0.7 * DEG;
/** The weight sway: a slow side-to-side lean of the lower spine. */
const SWAY_SECONDS = 6.4;
const SWAY_LEAN = 1.1 * DEG;
/** The head look: turn and nod, from two slow waves so it never visibly repeats. */
const LOOK_TURN = 9 * DEG;
const LOOK_NOD = 2.2 * DEG;
/** How much of the head's turn the neck takes (the rest is the head's own). */
export const NECK_SHARE = 0.4;

export interface IdleLifePose {
  /** Pitch of the chest (Spine02) and the spine just below (Spine01), about the body's side axis. */
  chestPitch: number;
  spinePitch: number;
  /** Lean of the lower spine about the body's forward axis. */
  spineLean: number;
  /** The head's look: turn about up, nod about the side axis (split between neck and head). */
  lookTurn: number;
  lookNod: number;
}

export const STILL_POSE: IdleLifePose = { chestPitch: 0, spinePitch: 0, spineLean: 0, lookTurn: 0, lookNod: 0 };

const wave = (t: number, period: number, phase = 0): number => Math.sin((t / period) * 2 * Math.PI + phase);

/** The idle offsets at `t` seconds; the still pose under reduced motion. */
export function idleLifePose(t: number, reducedMotion: boolean): IdleLifePose {
  if (reducedMotion || !Number.isFinite(t)) return STILL_POSE;
  // A breath rises faster than it falls: bias the sine toward the inhale.
  const breath = wave(t, BREATH_SECONDS) + 0.25 * wave(t, BREATH_SECONDS / 2, Math.PI / 2);
  const look = 0.65 * wave(t, 7.3) + 0.35 * wave(t, 4.1, 1.3);
  const nod = 0.6 * wave(t, 5.3, 0.7) + 0.4 * wave(t, 2.9, 2.1);
  return {
    chestPitch: (CHEST_BREATH * breath) / 1.25,
    spinePitch: (SPINE_BREATH * breath) / 1.25,
    spineLean: SWAY_LEAN * wave(t, SWAY_SECONDS, 0.4),
    lookTurn: LOOK_TURN * look,
    lookNod: LOOK_NOD * nod,
  };
}
