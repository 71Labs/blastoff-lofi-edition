/**
 * Unit tests for the pure camera helpers (camera-fx.ts). The web app has no test runner,
 * so these run with game-core's vitest pointed at this folder:
 *
 *   pnpm --filter @lofi/game-core exec vitest run --dir ../../apps/web/src/game/battle
 */
import { describe, expect, it } from "vitest";
import { CameraShake, FpsProbe, shakeTraumaFor, tierFromFrameTimes } from "../camera-fx.ts";

const frames = (fps, n) => Array.from({ length: n }, () => 1 / fps);

describe("tierFromFrameTimes", () => {
  it("keeps the tier at a steady 60 fps", () => {
    expect(tierFromFrameTimes(frames(60, 90), "medium")).toBe("medium");
    expect(tierFromFrameTimes(frames(60, 90), "high")).toBe("high");
  });
  it("steps down one tier between 28 and 40 fps", () => {
    expect(tierFromFrameTimes(frames(35, 90), "high")).toBe("medium");
    expect(tierFromFrameTimes(frames(35, 90), "medium")).toBe("low");
  });
  it("goes straight to low below 28 fps", () => {
    expect(tierFromFrameTimes(frames(20, 90), "high")).toBe("low");
  });
  it("lifts a low guess to medium, never to high", () => {
    expect(tierFromFrameTimes(frames(60, 90), "low")).toBe("medium");
    expect(tierFromFrameTimes(frames(120, 90), "medium")).toBe("medium");
  });
  it("ignores a few long hitches (median)", () => {
    const times = [...frames(60, 80), ...frames(5, 10)];
    expect(tierFromFrameTimes(times, "medium")).toBe("medium");
  });
});

describe("FpsProbe", () => {
  it("answers once after warmup plus samples", () => {
    const probe = new FpsProbe("medium", { warmupFrames: 2, sampleFrames: 3 });
    const out = [0.05, 0.05, 0.05, 0.05, 0.05, 0.05].map((dt) => probe.push(dt));
    expect(out).toEqual([null, null, null, null, "low", null]);
    expect(probe.finished).toBe(true);
  });
  it("skips paused gaps", () => {
    const probe = new FpsProbe("medium", { warmupFrames: 0, sampleFrames: 2 });
    expect(probe.push(2)).toBe(null);
    expect(probe.push(1 / 60)).toBe(null);
    expect(probe.push(1 / 60)).toBe("medium");
  });
});

describe("CameraShake", () => {
  it("decays to rest", () => {
    const shake = new CameraShake();
    shake.add(shakeTraumaFor({ kind: "launch", tick: 0, team: 0 }));
    expect(shake.trauma).toBeGreaterThan(0);
    for (let i = 0; i < 120; i++) shake.update(1 / 60);
    expect(shake.trauma).toBe(0);
    expect(shake.offset.every((v) => v === 0)).toBe(true);
  });
  it("stays bounded by maxOffset", () => {
    const shake = new CameraShake({ maxOffset: 0.3, decayPerSecond: 0 });
    shake.add(5);
    for (let i = 0; i < 200; i++) {
      const [x, y, z] = shake.update(1 / 60);
      expect(Math.abs(x)).toBeLessThanOrEqual(0.3);
      expect(Math.abs(y)).toBeLessThanOrEqual(0.3);
      expect(Math.abs(z)).toBeLessThanOrEqual(0.3);
    }
  });
  it("does nothing with reduced motion", () => {
    const shake = new CameraShake();
    shake.enabled = false;
    shake.add(1);
    expect(shake.update(1 / 60)).toEqual([0, 0, 0]);
  });
  it("ignores quiet events", () => {
    expect(shakeTraumaFor({ kind: "spawn", tick: 0, cellId: 1, node: 0 })).toBe(0);
    expect(shakeTraumaFor({ kind: "hit", tick: 0, team: 0, slot: 0, node: 0, by: null })).toBeGreaterThan(
      shakeTraumaFor({ kind: "hit", tick: 0, team: 1, slot: 0, node: 0, by: null }),
    );
  });
});
