/**
 * The 3v3 battle recoil kick (battle/gun-feel.ts): a critically damped spring that settles
 * the same at any frame rate, and a kick that peaks small and is gone in about 0.2 s.
 */
import { describe, expect, it } from "vitest";
import { RECOIL_MAX, RecoilKick, Spring } from "../gun-feel";

function run(spring: Spring, seconds: number, hz: number): number {
  const dt = 1 / hz;
  for (let t = 0; t < Math.round(seconds * hz); t += 1) spring.step(dt);
  return spring.value;
}

describe("Spring", () => {
  it("settles an impulse the same at 30 and 144 Hz", () => {
    const a = new Spring(600);
    const b = new Spring(600);
    a.velocity = 1;
    b.velocity = 1;
    // 1/6 s is a whole number of frames at both rates.
    expect(run(a, 1 / 6, 30)).toBeCloseTo(run(b, 1 / 6, 144), 6);
  });

  it("never overshoots its rest (critically damped) and comes back to it", () => {
    const s = new Spring(600);
    s.value = 0.5;
    let min = Infinity;
    for (let t = 0; t < 120; t += 1) min = Math.min(min, s.step(1 / 60));
    expect(min).toBeGreaterThanOrEqual(0);
    expect(s.value).toBeLessThan(1e-6);
  });

  it("ignores a bad or empty step", () => {
    const s = new Spring();
    s.value = 1;
    expect(s.step(Number.NaN)).toBe(1);
    expect(s.step(0)).toBe(1);
  });
});

describe("RecoilKick", () => {
  it("kicks the view up, to alternating sides, and is back near rest by 0.25 s", () => {
    const kick = new RecoilKick();
    kick.fire();
    let peak = 0;
    const firstSide = Math.sign(kick.update(1 / 60).roll);
    for (let t = 0; t < 5; t += 1) peak = Math.max(peak, kick.update(1 / 60).pitch);
    expect(peak).toBeGreaterThan(0.005);
    expect(peak).toBeLessThanOrEqual(RECOIL_MAX.pitch);
    for (let t = 0; t < 9; t += 1) kick.update(1 / 60);
    expect(Math.abs(kick.update(0).pitch)).toBeLessThan(peak * 0.15);
    // Once it has settled, the next shot rolls and turns the other way.
    for (let t = 0; t < 60; t += 1) kick.update(1 / 60);
    kick.fire();
    const next = kick.update(1 / 60);
    expect(firstSide).not.toBe(0);
    expect(Math.sign(next.roll)).toBe(-firstSide);
    expect(Math.sign(next.yaw)).toBe(-firstSide);
  });

  it("clamps a fast spray to small angles", () => {
    const kick = new RecoilKick();
    let worst = { pitch: 0, roll: 0, yaw: 0 };
    for (let t = 0; t < 60; t += 1) {
      kick.fire(3);
      const pose = kick.update(1 / 60);
      worst = { pitch: Math.max(worst.pitch, Math.abs(pose.pitch)), roll: Math.max(worst.roll, Math.abs(pose.roll)), yaw: Math.max(worst.yaw, Math.abs(pose.yaw)) };
    }
    expect(worst.pitch).toBeLessThanOrEqual(RECOIL_MAX.pitch);
    expect(worst.roll).toBeLessThanOrEqual(RECOIL_MAX.roll);
    expect(worst.yaw).toBeLessThanOrEqual(RECOIL_MAX.yaw);
  });

  it("does nothing when off (reduced motion)", () => {
    const kick = new RecoilKick();
    kick.enabled = false;
    kick.fire();
    expect(kick.update(1 / 60)).toEqual({ pitch: 0, roll: 0, yaw: 0 });
  });
});
