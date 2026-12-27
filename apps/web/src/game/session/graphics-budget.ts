import type { QualityTier } from "../contracts";

/** Cap drawing-buffer area, rather than blurring all small high-density phone screens. */
export const GAMEPLAY_PIXEL_BUDGET = 2_000_000;
/** The high tier (strong GPUs): a laptop's Retina screen at full sharpness, a 4K monitor still capped. */
export const HIGH_PIXEL_BUDGET = 4_000_000;
export const RECOVERY_PIXEL_BUDGET = 900_000;

/** The drawing-buffer area a tier may use (the frame budget lowers it further when frames run slow). */
export function pixelBudgetFor(tier: QualityTier): number {
  return tier === "high" ? HIGH_PIXEL_BUDGET : GAMEPLAY_PIXEL_BUDGET;
}

export function gameplayDpr(
  width: number,
  height: number,
  deviceDpr: number,
  maxDpr: number,
  recovering = false,
  budget = GAMEPLAY_PIXEL_BUDGET,
): number {
  const safe = (n: number, fallback: number) =>
    Number.isFinite(n) && n > 0 ? n : fallback;
  const pixels = safe(width, 1) * safe(height, 1);
  const requested = Math.min(
    safe(deviceDpr, 1),
    safe(maxDpr, 1),
    recovering ? 1 : 2,
  );
  return Math.min(
    requested,
    Math.sqrt(
      (recovering ? RECOVERY_PIXEL_BUDGET : budget) / pixels,
    ),
  );
}
let safety = false;
let restoredSafety = false;
const SAFETY_KEY = "lofi.graphics-safety.v1";
const listeners = new Set<() => void>();
/** Session-only: a graphics reset must not retry the same expensive configuration. */
export function enableGraphicsSafety(): void {
  if (safety) return;
  safety = true;
  try { window.sessionStorage.setItem(SAFETY_KEY, "1"); } catch { /* Storage can be disabled. */ }
  for (const listener of listeners) listener();
}
export function graphicsSafetyEnabled(): boolean {
  // A reload after a GPU reset must not go straight back to the configuration that failed.
  if (!restoredSafety && typeof window !== "undefined") {
    restoredSafety = true;
    try { safety ||= window.sessionStorage.getItem(SAFETY_KEY) === "1"; } catch { /* Use memory. */ }
  }
  return safety;
}
export function subscribeGraphicsSafety(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** How far the scene on screen has eased off to keep its pace: 0 is everything. (arena/config.ts says what each step gives up.) */
export const graphicsEase = { level: 0 };

/** The lowest the frame budget scales the pixel ratio (of what the pixel budget allows). */
export const MIN_FRAME_SCALE = 0.6;
/** Frames per judgement: about a second and a half at 60 Hz. */
const WINDOW_FRAMES = 90;
/** Good windows in a row before the resolution steps back up (about 9 s). */
const CALM_WINDOWS = 6;
/** Windows to leave the resolution alone after a step down that didn't help (about 30 s). */
const BACKOFF_WINDOWS = 20;
/** How long a scale, or an easing step taken back, that proved too much is left alone (about 90 s), so it doesn't pump. */
const CEILING_WINDOWS = 60;
const STEP = 0.85;
/** The pace a battle aims for: 60 fps. A faster display running at 60 keeps its resolution. */
const TARGET_FRAME = 1 / 60;

/**
 * Keeps battles smooth by trading resolution for frame rate, without a new renderer: when
 * the median frame runs well under 60 fps, the pixel ratio steps down 15% (to
 * MIN_FRAME_SCALE at most), and after a run of windows back at 60 it steps up again, to full.
 *
 * Every step down is a trial: if the next window isn't at least 10% faster, the resolution
 * wasn't what held the frames back (a browser capped at 30 fps in battery saver, or a busy
 * CPU), so it steps back up and leaves the resolution alone for a while. Only a GPU that
 * really is the bottleneck loses sharpness, and only as much as it needs. A step up that
 * runs slow again at once makes that scale a ceiling for a while, so the picture doesn't
 * pump between two sharpnesses.
 *
 * A view with `easing` steps to give (`ease`, 0 to that many: how often its mirror and shadows are
 * drawn) gives those first, a window each, and takes them back last. A step taken back that runs
 * slow again at once is given up for a while too. If neither they nor a step down in resolution
 * help, they all come back at once.
 *
 * `push(dtSeconds)` answers the new scale when it changes, else null. `target` is the frame
 * time aimed for (s): 1/60 by default; a view capped at 30 fps (the open world's battery saver)
 * aims for 1/30, so the cap's own pace never reads as a slow GPU.
 */
export class FrameBudget {
  scale = 1;
  ease = 0;
  constructor(
    private readonly target: number = TARGET_FRAME,
    private readonly easing = 0,
  ) {}
  private readonly frames: number[] = [];
  private calm = 0;
  private backoff = 0;
  /** The median frame just before a step down, while that step is on trial. */
  private trial: number | null = null;
  /** The median frame before anything was eased. */
  private uneased = 0;
  /** A scale that proved too much (step up only to below it), and windows until it lifts. */
  private ceiling = Number.POSITIVE_INFINITY;
  private ceilingLeft = 0;
  /** Windows since the last step up. */
  private sinceUp = Number.POSITIVE_INFINITY;
  /** The same for easing: the fewest steps to give up while a step taken back has proved too much, windows until that lifts, and windows since one was taken back. */
  private leastEase = 0;
  private leastEaseLeft = 0;
  private sinceBack = Number.POSITIVE_INFINITY;

  push(dt: number): number | null {
    // Pauses, hidden tabs and loading hitches aren't the renderer's pace.
    if (!(dt > 0) || dt > 0.25) return null;
    this.frames.push(dt);
    if (this.frames.length < WINDOW_FRAMES) return null;
    const sorted = this.frames.sort((a, b) => a - b).slice();
    this.frames.length = 0;
    const median = sorted[Math.floor(sorted.length / 2)]!;
    this.sinceUp += 1;
    if (this.ceilingLeft > 0 && --this.ceilingLeft === 0) this.ceiling = Number.POSITIVE_INFINITY;
    this.sinceBack += 1;
    if (this.leastEaseLeft > 0 && --this.leastEaseLeft === 0) this.leastEase = 0;

    if (this.trial !== null) {
      const before = this.trial;
      this.trial = null;
      if (median > before * 0.9) {
        // No real gain: put the resolution back and stop trying for a while.
        this.backoff = BACKOFF_WINDOWS;
        this.calm = 0;
        if (this.ease > 0 && median > this.uneased * 0.9) this.ease = 0;
        this.scale = Math.min(1, this.scale / STEP);
        return this.scale;
      }
    }
    if (this.backoff > 0) {
      this.backoff -= 1;
      return null;
    }
    if (median > this.target * 1.35) {
      this.calm = 0;
      if (this.ease < this.easing) {
        if (this.ease === 0) this.uneased = median;
        this.ease += 1;
        // Slow right after that step was taken back: it stays given up for now (that one only).
        if (this.sinceBack <= 2) {
          this.leastEase = this.ease;
          this.leastEaseLeft = CEILING_WINDOWS;
          this.sinceBack = Number.POSITIVE_INFINITY;
        }
        return null;
      }
      const next = Math.max(MIN_FRAME_SCALE, this.scale * STEP);
      if (next >= this.scale - 1e-6) return null;
      // Slow right after a step up: that scale is too much for now.
      if (this.sinceUp <= 2) {
        this.ceiling = this.scale;
        this.ceilingLeft = CEILING_WINDOWS;
      }
      this.trial = median;
      this.scale = next;
      return next;
    }
    if (median > this.target * 1.1 || (this.scale >= 1 && this.ease === 0)) {
      this.calm = 0;
      return null;
    }
    if (++this.calm < CALM_WINDOWS) return null;
    this.calm = 0;
    if (this.scale >= 1) {
      if (this.ease <= this.leastEase) return null;
      this.ease -= 1;
      this.sinceBack = 0;
      return null;
    }
    const up = Math.min(1, this.scale / STEP);
    if (up >= this.ceiling - 1e-6) return null;
    this.scale = up;
    this.sinceUp = 0;
    return up;
  }
}
