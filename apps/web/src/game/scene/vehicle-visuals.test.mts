/**
 * The cars' look (scene/vehicle-visuals.ts): the shade per car and the wreck's char, the lean
 * into turns and under acceleration, the springs, the wreck's slump, the smoke and the dust.
 * Headless.
 */
import { openWorld } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import {
  CAR_TINTS,
  DAMAGE_SMOKE_SHARE,
  DUST_MIN_SPEED,
  MAX_BOUNCE,
  MAX_PITCH,
  MAX_ROLL,
  WRECK_TINT,
  WRECK_WISP_SECONDS,
  carTint,
  dustRate,
  easeLean,
  leanTarget,
  smokeDarkness,
  smokeRate,
  stepBounce,
  wreckSlump,
} from "@/game/scene/vehicle-visuals";

const R = openWorld.OPEN_WORLD_VEHICLE_RULES_V1;

describe("car tint", () => {
  it("shades each car a touch (the models are their real colours), and chars a wreck", () => {
    expect(carTint(0)).toBe(CAR_TINTS[0]);
    expect(carTint(CAR_TINTS.length + 2)).toBe(CAR_TINTS[2]);
    expect(carTint(-1)).toBe(CAR_TINTS[CAR_TINTS.length - 1]);
    // Only a touch: every channel of every shade stays near white, and the wreck's near black.
    const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    for (const tint of CAR_TINTS) for (const c of channels(tint)) expect(c).toBeGreaterThan(0.88);
    for (const c of channels(WRECK_TINT)) expect(c).toBeLessThan(0.3);
    // The fleet parks the two cars of a kind next to each other by id: they differ.
    for (let i = 0; i < 10; i += 2) expect(carTint(i)).not.toBe(carTint(i + 1));
  });
});

describe("body lean", () => {
  it("rolls out of a turn and pitches back speeding up, forward braking, within limits", () => {
    // A right turn at speed: the sim turns the heading down; three's yaw falls with it.
    const rate = -1.2;
    const speed = 17;
    const right = leanTarget(speed, rate, 0);
    // Out of a right turn the top tips to the car's left (+x): a negative roll about +z.
    expect(right.roll).toBeLessThan(0);
    expect(Math.abs(right.roll)).toBeLessThanOrEqual(MAX_ROLL);
    expect(leanTarget(speed, -rate, 0).roll).toBeGreaterThan(0);
    // Speeding up lifts the nose (a negative pitch); braking dips it.
    expect(leanTarget(speed, 0, 8).pitch).toBeLessThan(0);
    expect(leanTarget(speed, 0, -27).pitch).toBeGreaterThan(0);
    expect(Math.abs(leanTarget(speed, 0, -1000).pitch)).toBe(MAX_PITCH);
    expect(leanTarget(0, 0, 0)).toEqual({ roll: 0, pitch: 0 });
    expect(leanTarget(Number.NaN, 1, Number.NaN)).toEqual({ roll: 0, pitch: 0 });
    // The wheels are part of the models (they don't move), so the lean stays a few degrees.
    expect(MAX_ROLL).toBeLessThanOrEqual(0.06);
    expect(MAX_PITCH).toBeLessThanOrEqual(0.04);
  });

  it("eases toward the lean instead of jumping a tick's step", () => {
    const once = easeLean(0, 0.1, 1 / 60);
    expect(once).toBeGreaterThan(0);
    expect(once).toBeLessThan(0.1);
    let lean = 0;
    for (let i = 0; i < 120; i += 1) lean = easeLean(lean, 0.1, 1 / 60);
    expect(lean).toBeCloseTo(0.1, 4);
    expect(easeLean(0.05, 0.1, 0)).toBe(0.05);
  });

  it("bounces on its springs over a bump and settles, within MAX_BOUNCE", () => {
    const b = { offset: 0, velocity: 0 };
    stepBounce(b, 2, 1 / 60);
    expect(b.offset).toBeLessThan(0);
    let low = 0;
    for (let i = 0; i < 90; i += 1) {
      stepBounce(b, 0, 1 / 60);
      low = Math.min(low, b.offset);
      expect(Math.abs(b.offset)).toBeLessThanOrEqual(MAX_BOUNCE);
    }
    expect(low).toBeLessThan(-0.01);
    expect(Math.abs(b.offset)).toBeLessThan(0.002);
    // Nothing comes of nothing, or of a bad number.
    expect(stepBounce({ offset: 0, velocity: 0 }, 0, 1 / 60)).toEqual({ offset: 0, velocity: 0 });
    expect(stepBounce({ offset: 0, velocity: 0 }, Number.NaN, 1 / 60)).toEqual({ offset: 0, velocity: 0 });
  });

  it("slumps a wreck a few degrees, the same way each time for a car", () => {
    const a = wreckSlump(3);
    expect(wreckSlump(3)).toEqual(a);
    expect(Math.abs(a.roll)).toBeGreaterThan(0.04);
    expect(Math.abs(a.roll)).toBeLessThan(0.1);
    expect(Math.abs(a.pitch)).toBeLessThanOrEqual(0.03);
  });
});

describe("smoke", () => {
  it("starts under 40% of its kind's health, thickens and darkens toward a wreck, and a wreck keeps a wisp", () => {
    for (const kind of openWorld.VEHICLE_KIND_NAMES) {
      const max = openWorld.vehicleSpec(R, kind).health;
      expect(smokeRate(max, max, false)).toBe(0);
      expect(smokeRate(max * DAMAGE_SMOKE_SHARE, max, false)).toBe(0);
      const light = smokeRate(max * DAMAGE_SMOKE_SHARE - 1, max, false);
      const heavy = smokeRate(5, max, false);
      expect(light).toBeGreaterThan(0);
      expect(heavy).toBeGreaterThan(light);
      expect(smokeDarkness(5, max, false)).toBeGreaterThan(smokeDarkness(max * DAMAGE_SMOKE_SHARE - 1, max, false));
      expect(smokeDarkness(5, max, false)).toBeLessThanOrEqual(1);
    }
    // A truck on the SUV's 100 isn't smoking yet: a third of its health is left.
    expect(smokeRate(100, openWorld.vehicleSpec(R, "suv").health, false)).toBeGreaterThan(0);
    expect(smokeRate(400, openWorld.vehicleSpec(R, "truck").health, false)).toBe(0);
    const max = openWorld.vehicleSpec(R, "suv").health;
    const early = smokeRate(0, max, true, 1);
    const late = smokeRate(0, max, true, WRECK_WISP_SECONDS + 1);
    expect(early).toBeGreaterThan(late);
    expect(late).toBeGreaterThan(0);
    expect(smokeRate(10, 0, false)).toBe(0);
  });
});

describe("dust", () => {
  it("kicks up from the back tyres from DUST_MIN_SPEED, more the faster, and spurts pulling away", () => {
    expect(dustRate(0, 0)).toBe(0);
    expect(dustRate(DUST_MIN_SPEED - 0.5, 0)).toBe(0);
    expect(dustRate(8, 0)).toBeGreaterThan(dustRate(DUST_MIN_SPEED + 0.5, 0));
    expect(dustRate(-8, 0)).toBe(dustRate(8, 0));
    expect(dustRate(2, 10)).toBeGreaterThan(0);
    expect(dustRate(19, 0)).toBeLessThanOrEqual(12);
    expect(dustRate(Number.NaN, Number.NaN)).toBe(0);
  });
});
