/**
 * Render-only hit-stop (battle/hit-stop.ts): the impact frame is drawn, the next frames hold
 * for the requested time, back-to-back triggers don't stack, and it can be switched off.
 */
import { describe, expect, it } from "vitest";
import { HIT_STOP_COOLDOWN_MS, HitStop } from "../hit-stop";

/** Which of the frames at these times would be drawn. */
function drawn(stop: HitStop, times: number[]): boolean[] {
  return times.map((t) => stop.shouldRender(t));
}

describe("HitStop", () => {
  it("draws every frame until triggered", () => {
    expect(drawn(new HitStop(), [0, 16, 33, 50])).toEqual([true, true, true, true]);
  });

  it("draws the impact frame, then holds for the hold time, then draws again", () => {
    const stop = new HitStop();
    stop.trigger(100, 50);
    // Frames at 60 Hz: 100 is the impact, 116/133 hold, 150 draws again.
    expect(drawn(stop, [100, 116, 133, 150, 166])).toEqual([true, false, false, true, true]);
  });

  it("ignores a second trigger inside the cooldown, and takes one after it", () => {
    const stop = new HitStop();
    stop.trigger(0, 50);
    drawn(stop, [0, 16]);
    stop.trigger(100, 50);
    expect(drawn(stop, [116, 133])).toEqual([true, true]);
    stop.trigger(HIT_STOP_COOLDOWN_MS + 10, 50);
    expect(drawn(stop, [HIT_STOP_COOLDOWN_MS + 16, HIT_STOP_COOLDOWN_MS + 33])).toEqual([true, false]);
  });

  it("does nothing while disabled (reduced motion)", () => {
    const stop = new HitStop();
    stop.enabled = false;
    stop.trigger(0, 50);
    expect(drawn(stop, [0, 16, 33])).toEqual([true, true, true]);
  });
});
