/**
 * Pure maths for the battle effects: effect lifetimes, particle budgets, arcs and the
 * fallback rocket climb. No React, no three.js; vfx-logic.test.mts covers it.
 */
import type { WorldVec3 } from "../contracts";
import { simToWorld } from "../world/coords";

/** The medium tier's particle cap; effect recipes are tuned for it and scale from it. */
const REFERENCE_BUDGET = 64;

/** Particle count for an effect on this tier: scaled from the medium tier, at least 1. */
export function scaledCount(base: number, maxParticles: number): number {
  return Math.max(1, Math.round((base * Math.max(1, maxParticles)) / REFERENCE_BUDGET));
}

/**
 * Initial velocity that carries a particle from `from` to `to` in `seconds` under a
 * constant vertical acceleration `gravity` (negative pulls down). Writes into `out`.
 */
export function ballisticVelocity(from: WorldVec3, to: WorldVec3, seconds: number, gravity: number, out: WorldVec3): WorldVec3 {
  const t = Math.max(1e-3, seconds);
  out.x = (to.x - from.x) / t;
  out.z = (to.z - from.z) / t;
  out.y = (to.y - from.y) / t - 0.5 * gravity * t;
  return out;
}

/** Particle opacity over its life (0..1): a fast fade-in, then a fade-out over the last 45%. */
export function particleAlpha(t: number): number {
  if (t <= 0 || t >= 1) return 0;
  const fadeIn = Math.min(1, t / 0.06);
  const fadeOut = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
  return fadeIn * fadeOut;
}

/** Ring radius over its life: eases out from r0 to r1. Reduced motion holds it near r1. */
export function ringRadius(t: number, r0: number, r1: number, reducedMotion: boolean): number {
  if (reducedMotion) return r0 + (r1 - r0) * 0.75;
  const u = Math.min(1, Math.max(0, t));
  const eased = 1 - Math.pow(1 - u, 3);
  return r0 + (r1 - r0) * eased;
}

/** Ring and beam opacity over life: full at first, then fading out. */
export function shapeAlpha(t: number): number {
  if (t < 0 || t >= 1) return 0;
  const fadeIn = Math.min(1, t / 0.05);
  return fadeIn * Math.pow(1 - t, 1.4);
}

/**
 * Matches the Arena's launch (arena/motion.ts: IGNITION_SECONDS 0.9, LAUNCH_ACCEL 9): the
 * rocket rumbles on its plinth, then climbs at a constant acceleration.
 */
export const LAUNCH_IGNITION_SECONDS = 0.9;
const LAUNCH_ACCELERATION = 9;

/**
 * Height of the launching rocket above its pad `t` seconds after the launch event. Used
 * only when the Arena's rocket object can't be found (see findRocket in vfx-system.ts),
 * so the exhaust still climbs on a plausible curve.
 */
export function launchHeight(t: number): number {
  if (t <= LAUNCH_IGNITION_SECONDS) return 0;
  const u = t - LAUNCH_IGNITION_SECONDS;
  return 0.5 * LAUNCH_ACCELERATION * u * u;
}

/* ----------------------------------------------------------------- tracers */

/** What an aimed pulse did (game-core ShotRecord["result"]), which styles its tracer. */
export type TracerResult = "hit" | "knockdown" | "shield" | "miss";

/**
 * Tracer look per result: lifetime (s), ribbon half-width (m), opacity and how much of the
 * core burns white (0..1). A miss is a short, thin fade; a hit lands bright; a knockdown
 * hits hardest; a shield is cut off by the block.
 */
export const TRACER_STYLE: Record<TracerResult, { life: number; width: number; alpha: number; core: number }> = {
  miss: { life: 0.12, width: 0.06, alpha: 0.6, core: 0.4 },
  hit: { life: 0.16, width: 0.1, alpha: 0.95, core: 0.8 },
  knockdown: { life: 0.18, width: 0.12, alpha: 1, core: 1 },
  shield: { life: 0.15, width: 0.09, alpha: 0.85, core: 0.6 },
};
/** Your own shots burn a little longer, wider and hotter than everyone else's (shotTracerStyle). */
const MINE_TRACER = { life: 1.15, width: 1.3, alpha: 0.1, core: 0.2 } as const;

/**
 * A shot's tracer style: TRACER_STYLE for its result, and for your own shot (`mine`) a punchier
 * line: MINE_TRACER's longer life and wider ribbon, more opacity and a hotter core (each at most 1).
 */
export function shotTracerStyle(result: TracerResult, mine: boolean): { life: number; width: number; alpha: number; core: number } {
  const base = TRACER_STYLE[result];
  if (!mine) return base;
  return {
    life: base.life * MINE_TRACER.life,
    width: base.width * MINE_TRACER.width,
    alpha: Math.min(1, base.alpha + MINE_TRACER.alpha),
    core: Math.min(1, base.core + MINE_TRACER.core),
  };
}

/** Reduced motion: a still, fainter line (no travelling pulse) at this share of the opacity. */
export const TRACER_REDUCED_ALPHA = 0.55;
/** The pulse's head reaches the end of the line over this share of its life. */
export const TRACER_TRAVEL = 0.35;
/** Brightness ramps up over this share of the line behind the head. */
export const TRACER_TAIL = 0.6;
/** The line starts this far out from the shooter's chest, clear of its body (m). */
export const TRACER_MUZZLE = 0.45;

/** How far along the line (0..1) the pulse's head is, `t` (0..1) into the tracer's life. */
export function tracerHead(t: number, reducedMotion: boolean): number {
  if (reducedMotion || t >= TRACER_TRAVEL) return 1;
  if (!(t > 0)) return 0;
  const u = t / TRACER_TRAVEL;
  return 1 - (1 - u) * (1 - u);
}

/** Tracer opacity over its life (0..1): full while the pulse flies, then fading out. */
export function tracerAlpha(t: number, reducedMotion: boolean): number {
  if (t < 0 || t >= 1) return 0;
  const scale = reducedMotion ? TRACER_REDUCED_ALPHA : 1;
  if (t <= TRACER_TRAVEL) return scale;
  return scale * Math.pow(1 - (t - TRACER_TRAVEL) / (1 - TRACER_TRAVEL), 1.5);
}

/**
 * A tracer's ends in world metres from a shot's sim points (mm: the shooter's feet and the
 * target's, or the end of its range): both raised to `height` (the chest), the start
 * moved `muzzle` metres along the line, off the shooter's body (less on a very short
 * shot). Returns the drawn length.
 */
export function tracerEndpoints(
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
  height: number,
  muzzle: number,
  outFrom: WorldVec3,
  outTo: WorldVec3,
): number {
  simToWorld(from.x, from.y, from.z, outFrom);
  simToWorld(to.x, to.y, to.z, outTo);
  outFrom.y += height;
  outTo.y += height;
  const dx = outTo.x - outFrom.x;
  const dy = outTo.y - outFrom.y;
  const dz = outTo.z - outFrom.z;
  const length = Math.hypot(dx, dy, dz);
  if (!(length > 1e-6)) return 0;
  const lead = Math.min(muzzle, length * 0.25);
  outFrom.x += (dx / length) * lead;
  outFrom.y += (dy / length) * lead;
  outFrom.z += (dz / length) * lead;
  return length - lead;
}
