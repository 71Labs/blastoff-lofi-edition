/** Browser context-loss lifecycle, independent of React/Three so real event ordering is testable. */
export const CONTEXT_RECOVERY_WAIT_MS = 6000;
const CONTEXT_RECOVERY_STABLE_MS = 10_000;

/** Bound repeated immediate failures, not the number of GPU resets over the whole session. */
export class ContextRecoveryBudget {
  private attempts = 0;
  private drawnAt: number | null = null;
  drawn(now: number): void { this.drawnAt ??= now; }
  lost(now: number): void {
    if (this.drawnAt !== null && now - this.drawnAt >= CONTEXT_RECOVERY_STABLE_MS) this.attempts = 0;
    this.drawnAt = null;
  }
  retry(): boolean { return this.attempts++ < 2; }
  reset(): void { this.attempts = 0; this.drawnAt = null; }
}
export function watchContextRecovery(options: {
  canvas: EventTarget;
  visibility: EventTarget & { visibilityState: string };
  onLost(): void;
  onRestored(): void;
  onStalled(): void;
  waitMs?: number;
}): () => void {
  let lost = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const arm = () => {
    clear();
    if (lost && options.visibility.visibilityState === "visible") {
      timer = setTimeout(() => {
        timer = undefined;
        if (!stopped && lost) options.onStalled();
      }, options.waitMs ?? CONTEXT_RECOVERY_WAIT_MS);
    }
  };
  const onLost = (event: Event) => {
    // WebGL requires the loss event to be canceled to permit restoration.
    event.preventDefault();
    if (lost || stopped) return;
    lost = true;
    options.onLost();
    arm();
  };
  const onRestored = () => {
    if (!lost || stopped) return;
    lost = false;
    clear();
    options.onRestored();
  };
  options.canvas.addEventListener("webglcontextlost", onLost);
  options.canvas.addEventListener("webglcontextrestored", onRestored);
  options.visibility.addEventListener("visibilitychange", arm);
  return () => {
    stopped = true;
    clear();
    options.canvas.removeEventListener("webglcontextlost", onLost);
    options.canvas.removeEventListener("webglcontextrestored", onRestored);
    options.visibility.removeEventListener("visibilitychange", arm);
  };
}
