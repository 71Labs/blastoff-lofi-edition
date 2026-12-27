/**
 * Open world: the rules a body moves by, as integers (mm, mm per second, permille).
 * Speeds and gravity are per second and `tickHz` turns them into per-tick steps (tickRules), so
 * the same world runs at any tick rate (the campaign's is 60 Hz).
 *
 * A jump is given by its apex: the take-off speed per tick is the one whose apex under the
 * sim's integration (y += vy, then vy -= gravity) comes nearest jumpApexMilli, so a jump is as
 * high at 60 Hz as at 30 Hz.
 *
 * Heights that are shapes of the world, not rates (a step up, a step down, wading and swimming
 * depths, the slope limit) are the same at every tick rate.
 */
import { roundDiv } from "./imath";

export interface OpenWorldRules {
  /** Ticks per second. */
  tickHz: number;
  /** A full stick on either axis: input dx, dz run -stickMax..stickMax. */
  stickMax: number;

  /* ---- the body */
  /** A body keeps this far from solids (mm). */
  bodyRadiusMilli: number;
  /** A body's height: solids whose span meets feet..feet + this stop it (mm). */
  bodyHeightMilli: number;

  /* ---- pace (mm per second, permille) */
  runMilliPerSecond: number;
  sprintPermille: number;
  wadePermille: number;
  swimPermille: number;

  /* ---- steps and the air */
  /** Highest rise a walking body takes in one tick; higher blocks (mm). */
  stepUpMilli: number;
  /** Deepest drop a walking body follows in one tick; deeper and it falls (mm). */
  stepDownMilli: number;
  /** How high a jump from flat ground rises (mm). */
  jumpApexMilli: number;
  /** Gravity, mm per second per second. */
  gravityMilliPerSecond2: number;
  maxFallMilliPerSecond: number;

  /* ---- footing */
  /** Water up to this deep is wadeable (slow); deeper, a body swims (mm). */
  wadeDepthMilli: number;
  /** A swimmer floats with its feet this far under the surface (mm). */
  swimDepthMilli: number;
  /** Ground steeper than this (rise per run, permille) can't be stood on. */
  maxSlopePermille: number;
  /** A deck at least this high over the water lets a swimmer pass under it (mm). */
  deckHeadroomMilli: number;
  /** A body this far or more under a deck's top is under it, not on it (mm). */
  deckUnderMilli: number;
  /** A body this far under a platform's top or higher (over its area) stands on it (mm). */
  topSnapMilli: number;

  /* ---- sight and clear walks */
  /** Sight is sampled this often along a line (mm). */
  sightStepMilli: number;
  /** A clear walk is sampled this often (mm). */
  walkStepMilli: number;
}

export const OPEN_WORLD_RULES_V1: Readonly<OpenWorldRules> = Object.freeze({
  tickHz: 30,
  stickMax: 1000,
  bodyRadiusMilli: 350,
  bodyHeightMilli: 1800,
  runMilliPerSecond: 5100,
  sprintPermille: 1350,
  wadePermille: 550,
  swimPermille: 430,
  stepUpMilli: 450,
  stepDownMilli: 300,
  jumpApexMilli: 896,
  gravityMilliPerSecond2: 25_200,
  maxFallMilliPerSecond: 13_500,
  wadeDepthMilli: 900,
  swimDepthMilli: 1000,
  maxSlopePermille: 700,
  deckHeadroomMilli: 600,
  deckUnderMilli: 450,
  topSnapMilli: 450,
  sightStepMilli: 1000,
  walkStepMilli: 400,
});

/** The same rules at another tick rate (the campaign runs at 60). */
export function withTickHz(rules: Readonly<OpenWorldRules>, tickHz: number): OpenWorldRules {
  if (!Number.isInteger(tickHz) || tickHz <= 0) throw new RangeError("open-world rules: tickHz must be a positive integer");
  return { ...rules, tickHz };
}

/** The per-tick steps of a set of rules (mm per tick, mm per tick per tick). */
export interface TickRules {
  run: number;
  jump: number;
  gravity: number;
  maxFall: number;
}

/** How high a jump at `jump` mm a tick rises with `gravity` mm a tick per tick: the sum of v, v - g, v - 2g... while positive. */
export function jumpApex(jump: number, gravity: number): number {
  if (jump <= 0) return 0;
  const n = Math.floor((jump - 1) / gravity) + 1;
  return n * jump - (gravity * n * (n - 1)) / 2;
}

/** The take-off speed (mm a tick) whose apex comes nearest `apex` (the lower on a tie). */
function jumpFor(apex: number, gravity: number): number {
  if (apex <= 0) return 0;
  // jumpApex grows with the speed and jumpApex(apex) >= apex: the first speed reaching it, or the one before.
  let lo = 1;
  let hi = apex;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (jumpApex(mid, gravity) >= apex) hi = mid;
    else lo = mid + 1;
  }
  return lo > 1 && apex - jumpApex(lo - 1, gravity) <= jumpApex(lo, gravity) - apex ? lo - 1 : lo;
}

/** The rules' steps per tick at their tickHz (speeds rounded half away from zero; the jump from its apex). */
export function tickRules(rules: Readonly<OpenWorldRules>): TickRules {
  const hz = rules.tickHz;
  const gravity = Math.max(1, roundDiv(rules.gravityMilliPerSecond2, hz * hz));
  return {
    run: roundDiv(rules.runMilliPerSecond, hz),
    jump: jumpFor(rules.jumpApexMilli, gravity),
    gravity,
    maxFall: roundDiv(rules.maxFallMilliPerSecond, hz),
  };
}
