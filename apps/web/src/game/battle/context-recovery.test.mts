import { afterEach, describe, expect, it, vi } from "vitest";
import {
  watchContextRecovery,
  CONTEXT_RECOVERY_WAIT_MS,
  ContextRecoveryBudget,
} from "./context-recovery";
afterEach(() => vi.useRealTimers());
function fixture() {
  vi.useFakeTimers();
  const canvas = new EventTarget();
  const visibility = Object.assign(new EventTarget(), {
    visibilityState: "visible",
  });
  const onLost = vi.fn(),
    onRestored = vi.fn(),
    onStalled = vi.fn();
  const stop = watchContextRecovery({
    canvas,
    visibility,
    onLost,
    onRestored,
    onStalled,
  });
  return { canvas, visibility, onLost, onRestored, onStalled, stop };
}
describe("graphics context recovery lifecycle", () => {
  it("permits in-place restoration and cancels fallback when the browser restores it", () => {
    const f = fixture();
    const loss = new Event("webglcontextlost", { cancelable: true });
    f.canvas.dispatchEvent(loss);
    expect(loss.defaultPrevented).toBe(true);
    expect(f.onLost).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(500);
    f.canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(f.onRestored).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(10000);
    expect(f.onStalled).not.toHaveBeenCalled();
    f.stop();
  });
  it("requests a lighter renderer when restoration stalls", () => {
    const f = fixture();
    f.canvas.dispatchEvent(new Event("webglcontextlost"));
    vi.advanceTimersByTime(CONTEXT_RECOVERY_WAIT_MS);
    expect(f.onStalled).toHaveBeenCalledOnce();
    f.stop();
  });
  it("allows a slower browser restore without discarding its renderer", () => {
    const f = fixture();
    f.canvas.dispatchEvent(new Event("webglcontextlost"));
    vi.advanceTimersByTime(4000);
    expect(f.onStalled).not.toHaveBeenCalled();
    f.canvas.dispatchEvent(new Event("webglcontextrestored"));
    vi.advanceTimersByTime(CONTEXT_RECOVERY_WAIT_MS);
    expect(f.onRestored).toHaveBeenCalledOnce();
    expect(f.onStalled).not.toHaveBeenCalled();
    f.stop();
  });
  it("does not time out a hidden tab or leak callbacks after unmount", () => {
    const f = fixture();
    f.visibility.visibilityState = "hidden";
    f.canvas.dispatchEvent(new Event("webglcontextlost"));
    vi.advanceTimersByTime(10000);
    expect(f.onStalled).not.toHaveBeenCalled();
    f.visibility.visibilityState = "visible";
    f.visibility.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(CONTEXT_RECOVERY_WAIT_MS - 1);
    expect(f.onStalled).not.toHaveBeenCalled();
    f.stop();
    vi.advanceTimersByTime(10000);
    f.canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(f.onRestored).not.toHaveBeenCalled();
    expect(f.onStalled).not.toHaveBeenCalled();
  });
  it("handles a second real loss after successful restoration", () => {
    const f = fixture();
    f.canvas.dispatchEvent(new Event("webglcontextlost"));
    f.canvas.dispatchEvent(new Event("webglcontextrestored"));
    f.canvas.dispatchEvent(new Event("webglcontextlost"));
    vi.advanceTimersByTime(CONTEXT_RECOVERY_WAIT_MS);
    expect(f.onLost).toHaveBeenCalledTimes(2);
    expect(f.onStalled).toHaveBeenCalledOnce();
    f.stop();
  });
});

describe("automatic renderer retry budget", () => {
  it("bounds immediate repeated failures", () => {
    const b = new ContextRecoveryBudget();
    b.lost(0); expect(b.retry()).toBe(true);
    b.drawn(100); b.lost(200); expect(b.retry()).toBe(true);
    b.drawn(300); b.lost(400); expect(b.retry()).toBe(false);
  });
  it("does not penalize another reset after stable gameplay", () => {
    const b = new ContextRecoveryBudget();
    for (let i = 0; i < 5; i++) {
      b.lost(i * 20_000);
      expect(b.retry()).toBe(true);
      b.drawn(i * 20_000 + 100);
      b.drawn(i * 20_000 + 200); // Repeated notifications must not restart stability.
    }
  });
});
