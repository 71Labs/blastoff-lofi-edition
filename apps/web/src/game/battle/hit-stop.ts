/**
 * Render-only hit-stop: on a knockdown you land or take, the picture holds for a beat
 * (HIT_STOP_MS) while the sim, the clock and the HUD run on. The impact frame itself is
 * drawn first, so the hold shows the hit landing, then the next frames catch up.
 * Pure (time is passed in), tested in __tests__/hit-stop.test.mts.
 */

/** At most one hold in this long, ms, so a flurry of knockdowns never stutters the view. */
export const HIT_STOP_COOLDOWN_MS = 400;

export class HitStop {
  private armedMs = 0;
  private holdUntil = -Infinity;
  private lastStart = -Infinity;
  enabled = true;

  /** Ask for a hold of `ms`, starting after the next drawn frame. Ignored while cooling down or disabled. */
  trigger(nowMs: number, ms: number): void {
    if (!this.enabled || ms <= 0 || nowMs - this.lastStart < HIT_STOP_COOLDOWN_MS) return;
    this.lastStart = nowMs;
    this.armedMs = ms;
  }

  /** Called once per frame before drawing: false while the picture holds. */
  shouldRender(nowMs: number): boolean {
    if (this.armedMs > 0) {
      // Draw this frame (the impact), then hold from here.
      this.holdUntil = nowMs + this.armedMs;
      this.armedMs = 0;
      return true;
    }
    return nowMs >= this.holdUntil;
  }

  reset(): void {
    this.armedMs = 0;
    this.holdUntil = -Infinity;
    this.lastStart = -Infinity;
  }
}
