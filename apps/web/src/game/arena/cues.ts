/**
 * Readability cues for the battle deck, as pure rules: which half of the floor leans toward
 * which team colour, how fast a deposit ring pulses as a carrier with fuel comes home, and
 * how bright a fuel spawner's beam is while a cell waits on it or while it respawns.
 *
 * No three.js or React: kit.ts bakes the floor rules into vertex colours, and ArenaProps
 * samples the glow rules every frame (glow.ts draws them). Unit tested in cues.test.mts.
 */
import type { TeamId } from "@lofi/game-core";

/* ------------------------------------------------------------ team halves */

/**
 * The floor's team lean along world z: 0 on the neutral centre band (the spawners), easing
 * up to 1 toward each base. Team 0's base is at +z and team 1's at -z (world/coords.ts).
 */
export const TEAM_HALF = {
  /** Half-width of the neutral band around the centre line, metres. */
  neutral: 2.5,
  /** Distance from the centre line where the lean is full, metres. */
  full: 12,
  /** How far a full-strength floor leans toward its team colour (0..1). Subtle on purpose. */
  strength: 0.17,
  /**
   * Floor on a channel the team colour lacks (blue's red) dips only this far
   * relative to the lean: a cool half reads periwinkle under the warm sunset light, not grey.
   */
  floorDip: 0.55,
} as const;

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Which team's half a world z belongs to, and how strongly (0 = neutral centre). */
export function teamHalf(z: number): { team: TeamId; weight: number } {
  return { team: z >= 0 ? 0 : 1, weight: smoothstep(TEAM_HALF.neutral, TEAM_HALF.full, Math.abs(z)) };
}

/**
 * Multiplier that leans a floor colour toward `team` (linear RGB in, linear RGB out). The
 * team colour is normalised to the floor's own luminance first, so the half takes on a
 * hue without going darker (no grey cast); `amount` is 0..1 of TEAM_HALF.strength.
 */
export function teamTintFactor(teamLinear: readonly [number, number, number], amount: number): [number, number, number] {
  const [r, g, b] = teamLinear;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const k = Math.min(1, Math.max(0, amount)) * TEAM_HALF.strength;
  if (!(luminance > 0) || k === 0) return [1, 1, 1];
  // Cap the boost (no channel blows past white) and the dip (no channel goes muddy).
  const lean = (c: number): number => 1 + k * (Math.min(Math.max(c / luminance, TEAM_HALF.floorDip), 3) - 1);
  return [lean(r), lean(g), lean(b)];
}

/* ------------------------------------------------------- contact shading */

/** Soft occlusion weight: 1 touching an occluder, easing to 0 at `reach` metres. */
export function occlusionFalloff(distance: number, reach: number): number {
  if (!(reach > 0)) return 0;
  return 1 - smoothstep(0, reach, Math.max(0, distance));
}

/* ---------------------------------------------------------- deposit rings */

export const DEPOSIT_PULSE = {
  /** Idle breathing with no carrier on its way. */
  idleHz: 0.4,
  /** A carrier standing at the ring. */
  nearHz: 2.6,
  /** A carrier further than this doesn't hurry the ring. */
  farMetres: 16,
  /** At or inside this distance the ring pulses at nearHz. */
  nearMetres: 2.5,
} as const;

/** 0 with no carrier (or one beyond farMetres), easing up to 1 as it reaches the ring. */
export function carrierProximity(distance: number | null): number {
  if (distance === null || !(distance < DEPOSIT_PULSE.farMetres)) return 0;
  return 1 - smoothstep(DEPOSIT_PULSE.nearMetres, DEPOSIT_PULSE.farMetres, distance);
}

/** Pulse rate of a deposit ring, Hz: faster as the nearest own carrier with fuel approaches. */
export function depositPulseHz(distance: number | null): number {
  const p = carrierProximity(distance);
  return DEPOSIT_PULSE.idleHz + (DEPOSIT_PULSE.nearHz - DEPOSIT_PULSE.idleHz) * p;
}

/** Advances a 0..1 pulse phase by `dt` seconds at `hz` (keeps the wave continuous when the rate changes). */
export function advancePhase(phase: number, dt: number, hz: number): number {
  const step = Math.max(0, Number.isFinite(dt) ? dt : 0) * Math.max(0, hz);
  const next = (phase + step) % 1;
  return next < 0 ? next + 1 : next;
}

/** A smooth 0..1 wave from a 0..1 phase (0 at phase 0, 1 at half a cycle). */
export function pulseWave(phase: number): number {
  return 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
}

/** The bits of an actor frame the deposit rule reads. */
export interface CarrierLike {
  team: TeamId;
  carrying: number;
  knocked: boolean;
  position: { x: number; z: number };
}

/**
 * XZ distance from (x, z) to the nearest `team` actor carrying fuel (a knocked-down one
 * isn't on its way), or null when none is. Reads the first `count` entries.
 */
export function nearestCarrierDistance(actors: readonly CarrierLike[], team: TeamId, x: number, z: number, count = actors.length): number | null {
  let best: number | null = null;
  for (let i = 0; i < count && i < actors.length; i++) {
    const a = actors[i]!;
    if (a.team !== team || !(a.carrying > 0) || a.knocked) continue;
    const d = Math.hypot(a.position.x - x, a.position.z - z);
    if (best === null || d < best) best = d;
  }
  return best;
}

export interface GlowLevels {
  /** The flat ring on the floor. */
  halo: number;
  /** The upright part: a deposit ring's light fence, a spawner's beam. */
  column: number;
}

/**
 * A deposit ring's glow. Animated (medium and up, no reduced motion): it breathes with
 * `wave`, deeper and brighter as a carrier gets close. Static: one steady glow that only
 * steps up with the carrier's proximity, so the cue survives without the pulse.
 */
export function depositGlow(proximity: number, wave: number, animate: boolean, out: GlowLevels = { halo: 0, column: 0 }): GlowLevels {
  const p = Math.min(1, Math.max(0, proximity));
  if (!animate) {
    out.halo = 0.75 + 0.35 * p;
    out.column = 0.6 + 0.4 * p;
    return out;
  }
  const w = Math.min(1, Math.max(0, wave));
  out.halo = 0.6 + 0.25 * p + (0.2 + 0.35 * p) * w;
  out.column = 0.45 + 0.3 * p + (0.2 + 0.4 * p) * w;
  return out;
}

/**
 * A fuel spawner's glow: a bright beam and halo while a cell waits on it (gently breathing
 * when animated), only a dim halo while it respawns. `kick` (0..1) is the flare when a
 * cell appears.
 */
export function spawnerGlow(armed: boolean, wave: number, kick: number, animate: boolean, out: GlowLevels = { halo: 0, column: 0 }): GlowLevels {
  const k = Math.min(1, Math.max(0, kick));
  if (!armed) {
    out.halo = 0.22 + 0.6 * k;
    out.column = 0.8 * k;
    return out;
  }
  const w = animate ? Math.min(1, Math.max(0, wave)) : 0.5;
  out.halo = 0.85 + 0.15 * w + 0.6 * k;
  out.column = 0.8 + 0.2 * w + 0.6 * k;
  return out;
}
