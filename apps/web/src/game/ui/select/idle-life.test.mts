import { describe, expect, it } from "vitest";
import { BREATH_SECONDS, STILL_POSE, idleLifePose } from "./idle-life";

const DEG = Math.PI / 180;
const samples = Array.from({ length: 2400 }, (_, i) => i * 0.025);

describe("idleLifePose", () => {
  it("holds still under reduced motion and for a bad clock", () => {
    expect(idleLifePose(12.3, true)).toEqual(STILL_POSE);
    expect(idleLifePose(Number.NaN, false)).toEqual(STILL_POSE);
  });

  it("keeps every angle small, so the body never twists or bends", () => {
    for (const t of samples) {
      const pose = idleLifePose(t, false);
      expect(Math.abs(pose.chestPitch)).toBeLessThanOrEqual(2 * DEG);
      expect(Math.abs(pose.spinePitch)).toBeLessThanOrEqual(1 * DEG);
      expect(Math.abs(pose.spineLean)).toBeLessThanOrEqual(1.5 * DEG);
      expect(Math.abs(pose.lookTurn)).toBeLessThanOrEqual(10 * DEG);
      expect(Math.abs(pose.lookNod)).toBeLessThanOrEqual(3 * DEG);
    }
  });

  it("moves smoothly: no jump between frames at 60 fps", () => {
    for (const t of samples) {
      const a = idleLifePose(t, false);
      const b = idleLifePose(t + 1 / 60, false);
      for (const key of Object.keys(a) as (keyof typeof a)[]) expect(Math.abs(b[key] - a[key])).toBeLessThan(0.2 * DEG);
    }
  });

  it("breathes once per breath period", () => {
    const at = (t: number) => idleLifePose(t, false).chestPitch;
    expect(at(1.1)).toBeCloseTo(at(1.1 + BREATH_SECONDS), 10);
    expect(Math.abs(at(0.5) - at(0.5 + BREATH_SECONDS / 2))).toBeGreaterThan(0.5 * DEG);
  });
});
