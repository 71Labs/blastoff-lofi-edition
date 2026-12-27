/**
 * Unit tests for the pure effect maths. Run with game-core's vitest (see
 * actors/anim-logic.test.mts for the command).
 */
import {
  LAUNCH_IGNITION_SECONDS,
  ballisticVelocity,
  launchHeight,
  particleAlpha,
  ringRadius,
  scaledCount,
  shapeAlpha,
} from "./vfx-logic";

describe("scaledCount", () => {
  it("scales from the medium budget and never drops to zero", () => {
    expect(scaledCount(12, 64)).toBe(12);
    expect(scaledCount(12, 128)).toBe(24);
    expect(scaledCount(12, 24)).toBe(5);
    expect(scaledCount(1, 24)).toBe(1);
    expect(scaledCount(3, 0)).toBe(1);
  });
});

describe("ballisticVelocity", () => {
  it("lands on the target at the given time", () => {
    const from = { x: 0, y: 1.8, z: 16 };
    const to = { x: 4.5, y: 2.2, z: 16 };
    const g = -10;
    const t = 0.45;
    const v = ballisticVelocity(from, to, t, g, { x: 0, y: 0, z: 0 });
    expect(from.x + v.x * t).toBeCloseTo(to.x);
    expect(from.z + v.z * t).toBeCloseTo(to.z);
    expect(from.y + v.y * t + 0.5 * g * t * t).toBeCloseTo(to.y);
    // It arcs upward first.
    expect(v.y).toBeGreaterThan(0);
  });
});

describe("lifetimes", () => {
  it("fades particles in fast and out at the end", () => {
    expect(particleAlpha(0)).toBe(0);
    expect(particleAlpha(0.3)).toBe(1);
    expect(particleAlpha(0.9)).toBeLessThan(0.3);
    expect(particleAlpha(1)).toBe(0);
  });

  it("fades rings and beams out", () => {
    expect(shapeAlpha(-0.1)).toBe(0);
    expect(shapeAlpha(0.1)).toBeGreaterThan(0.8);
    expect(shapeAlpha(0.99)).toBeLessThan(0.05);
    expect(shapeAlpha(1)).toBe(0);
  });

  it("expands rings, but holds them still for reduced motion", () => {
    expect(ringRadius(0, 0.5, 3, false)).toBeCloseTo(0.5);
    expect(ringRadius(1, 0.5, 3, false)).toBeCloseTo(3);
    expect(ringRadius(0.5, 0.5, 3, false)).toBeGreaterThan(1.75);
    expect(ringRadius(0, 0.5, 3, true)).toBe(ringRadius(1, 0.5, 3, true));
  });
});

describe("launchHeight", () => {
  it("waits for ignition, then climbs faster and faster", () => {
    expect(launchHeight(0)).toBe(0);
    expect(launchHeight(LAUNCH_IGNITION_SECONDS)).toBe(0);
    const a = launchHeight(1);
    const b = launchHeight(2);
    const c = launchHeight(3);
    expect(a).toBeGreaterThan(0);
    expect(c - b).toBeGreaterThan(b - a);
    // Well off the top of the portrait frame by the end of the 4.5 s outro (the Arena's curve).
    expect(launchHeight(4.5)).toBeCloseTo(0.5 * 9 * 3.6 * 3.6);
    expect(launchHeight(4.5)).toBeGreaterThan(40);
  });
});
