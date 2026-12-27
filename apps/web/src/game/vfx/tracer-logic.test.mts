/**
 * Unit tests for the shot tracer maths (vfx-logic.ts). Run with every
 * web-side test (see session/__tests__/vitest.config.mjs).
 */
import { describe, expect, it } from "vitest";
import { simToWorld } from "../world/coords";
import {
  TRACER_MUZZLE,
  TRACER_REDUCED_ALPHA,
  TRACER_STYLE,
  TRACER_TRAVEL,
  shotTracerStyle,
  tracerAlpha,
  tracerEndpoints,
  tracerHead,
} from "./vfx-logic";

describe("tracer timing", () => {
  it("sends the head out fast, then holds the whole line", () => {
    expect(tracerHead(0, false)).toBe(0);
    expect(tracerHead(TRACER_TRAVEL / 2, false)).toBeGreaterThan(0.5);
    expect(tracerHead(TRACER_TRAVEL, false)).toBe(1);
    expect(tracerHead(0.9, false)).toBe(1);
    let last = 0;
    for (let t = 0; t <= TRACER_TRAVEL; t += 0.02) {
      const head = tracerHead(t, false);
      expect(head).toBeGreaterThanOrEqual(last);
      last = head;
    }
  });

  it("shows the whole line at once, fainter, under reduced motion", () => {
    expect(tracerHead(0, true)).toBe(1);
    expect(tracerAlpha(0.1, true)).toBeCloseTo(TRACER_REDUCED_ALPHA);
    expect(tracerAlpha(0.1, true)).toBeLessThan(tracerAlpha(0.1, false));
  });

  it("is full while the pulse flies, then fades to nothing", () => {
    expect(tracerAlpha(-0.1, false)).toBe(0);
    expect(tracerAlpha(TRACER_TRAVEL, false)).toBe(1);
    expect(tracerAlpha(0.7, false)).toBeGreaterThan(0);
    expect(tracerAlpha(0.7, false)).toBeLessThan(1);
    expect(tracerAlpha(1, false)).toBe(0);
  });

  it("fades out within about 150 ms, a miss sooner than a hit", () => {
    for (const style of Object.values(TRACER_STYLE)) {
      expect(style.life).toBeGreaterThanOrEqual(0.1);
      expect(style.life).toBeLessThanOrEqual(0.2);
    }
    expect(TRACER_STYLE.miss.life).toBeLessThan(TRACER_STYLE.hit.life);
    expect(TRACER_STYLE.miss.width).toBeLessThan(TRACER_STYLE.hit.width);
  });

  it("makes your own shot punchier: longer, wider, brighter, a hotter core, still within bounds", () => {
    for (const result of ["miss", "hit", "knockdown", "shield"] as const) {
      const theirs = shotTracerStyle(result, false);
      const mine = shotTracerStyle(result, true);
      expect(theirs).toEqual(TRACER_STYLE[result]);
      expect(mine.life).toBeGreaterThan(theirs.life);
      expect(mine.life).toBeLessThanOrEqual(0.25);
      expect(mine.width).toBeGreaterThan(theirs.width);
      expect(mine.alpha).toBeGreaterThanOrEqual(theirs.alpha);
      expect(mine.alpha).toBeLessThanOrEqual(1);
      expect(mine.core).toBeGreaterThanOrEqual(theirs.core);
      expect(mine.core).toBeLessThanOrEqual(1);
    }
  });
});

describe("tracerEndpoints", () => {
  const from = { x: 10_000, y: 0, z: 14_000 };
  const to = { x: 16_000, y: 0, z: 14_000 };

  it("runs chest to chest in world metres, starting clear of the shooter", () => {
    const a = { x: 0, y: 0, z: 0 };
    const b = { x: 0, y: 0, z: 0 };
    const length = tracerEndpoints(from, to, 1.35, TRACER_MUZZLE, a, b);
    const start = simToWorld(from.x, from.y, from.z);
    const end = simToWorld(to.x, to.y, to.z);
    expect(b).toEqual({ x: end.x, y: 1.35, z: end.z });
    expect(a.y).toBeCloseTo(1.35);
    // Sim +X is world −Z: the start moved the muzzle distance toward the target.
    expect(a.z).toBeCloseTo(start.z - TRACER_MUZZLE);
    expect(length).toBeCloseTo(6 - TRACER_MUZZLE);
  });

  it("keeps most of a point-blank shot", () => {
    const a = { x: 0, y: 0, z: 0 };
    const b = { x: 0, y: 0, z: 0 };
    const length = tracerEndpoints(from, { x: 10_800, y: 0, z: 14_000 }, 1.35, TRACER_MUZZLE, a, b);
    expect(length).toBeCloseTo(0.6);
    expect(tracerEndpoints(from, from, 1.35, TRACER_MUZZLE, a, b)).toBe(0);
  });
});
