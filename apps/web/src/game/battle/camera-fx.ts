/**
 * Pure camera helpers for the battle scene: event shake and the quality FPS probe.
 * No three.js or React here, so they can be unit tested (see __tests__/camera-fx.test.mjs).
 */
import type { BattleEvent, QualityTier } from "../contracts";

/* ------------------------------------------------------------------ shake */

/** Trauma (0..1) an event adds. Shake strength is trauma squared, so small hits stay subtle. */
export function shakeTraumaFor(event: BattleEvent, playerTeam: 0 | 1 = 0): number {
  switch (event.kind) {
    case "launch":
      return 0.7;
    case "knockdown":
      return event.team === playerTeam ? 0.4 : 0.3;
    case "hit":
      return event.team === playerTeam ? 0.25 : 0.18;
    case "overtime":
      return 0.2;
    default:
      return 0;
  }
}

export interface ShakeOptions {
  /** World-unit offset at full trauma. */
  maxOffset: number;
  /** Trauma lost per second. */
  decayPerSecond: number;
}

const DEFAULT_SHAKE: ShakeOptions = { maxOffset: 0.18, decayPerSecond: 2.4 };

/** Smooth pseudo-noise in [-1, 1] from a few incommensurate sines. */
function wobble(t: number, seed: number): number {
  return (Math.sin(t * 37.1 + seed) * 0.5 + Math.sin(t * 23.3 + seed * 2.1) * 0.3 + Math.sin(t * 51.7 + seed * 3.7) * 0.2);
}

/**
 * Trauma-based shake. `add` on events, `update` once per frame; the returned offset is
 * applied to both camera position and look target, so the view translates without rolling.
 * Reduced motion: `enabled = false` makes every offset zero and drops pending trauma.
 */
export class CameraShake {
  trauma = 0;
  enabled = true;
  private time = 0;
  readonly offset: [number, number, number] = [0, 0, 0];

  constructor(private readonly options: ShakeOptions = DEFAULT_SHAKE) {}

  add(amount: number): void {
    if (!this.enabled || amount <= 0) return;
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /** Advances by `dt` seconds and returns the current offset (a reused tuple). */
  update(dt: number): readonly [number, number, number] {
    const step = Math.max(0, Math.min(dt, 0.1));
    this.time += step;
    if (!this.enabled) this.trauma = 0;
    this.trauma = Math.max(0, this.trauma - this.options.decayPerSecond * step);
    const amount = this.trauma * this.trauma * this.options.maxOffset;
    if (amount === 0) {
      this.offset.fill(0);
      return this.offset;
    }
    this.offset[0] = amount * wobble(this.time, 1.3);
    this.offset[1] = amount * 0.6 * wobble(this.time, 4.9);
    this.offset[2] = amount * wobble(this.time, 8.2);
    return this.offset;
  }
}

/* -------------------------------------------------------------- FPS probe */

export interface FpsProbeOptions {
  /** Frames ignored first (shader compiles, texture uploads). */
  warmupFrames: number;
  /** Frames measured after the warmup. */
  sampleFrames: number;
}

const DEFAULT_PROBE: FpsProbeOptions = { warmupFrames: 30, sampleFrames: 90 };

/**
 * Tier after a probe. Uses the median frame time, so one-off hitches (asset loads) don't
 * count. Below 40 fps steps down one tier (below 28 fps goes straight to low). A low guess
 * that holds 57+ fps steps up to medium. Never steps up to high: DPR 2 and shadows are
 * opt-in from settings on phones.
 */
export function tierFromFrameTimes(frameTimes: readonly number[], current: QualityTier): QualityTier {
  if (frameTimes.length === 0) return current;
  const sorted = [...frameTimes].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const fps = median > 0 ? 1 / median : 60;
  if (fps < 28) return "low";
  if (fps < 40) return current === "high" ? "medium" : "low";
  if (fps >= 57 && current === "low") return "medium";
  return current;
}

/**
 * Collects frame times; `push` returns the chosen tier once enough frames are in, and
 * null before that (and after, so the caller acts only once).
 */
export class FpsProbe {
  private seen = 0;
  private done = false;
  private readonly samples: number[] = [];

  constructor(
    private readonly current: QualityTier,
    private readonly options: FpsProbeOptions = DEFAULT_PROBE,
  ) {}

  get finished(): boolean {
    return this.done;
  }

  push(dtSeconds: number): QualityTier | null {
    if (this.done) return null;
    this.seen += 1;
    if (this.seen <= this.options.warmupFrames) return null;
    // Longer gaps mean the tab was hidden or paused, not slow rendering.
    if (dtSeconds > 0 && dtSeconds < 0.5) this.samples.push(dtSeconds);
    if (this.samples.length < this.options.sampleFrames) return null;
    this.done = true;
    return tierFromFrameTimes(this.samples, this.current);
  }
}
