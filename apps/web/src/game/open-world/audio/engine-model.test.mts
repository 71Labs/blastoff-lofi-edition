import { describe, expect, it } from "vitest";
import { ENGINE_SPECS, RATE_MAX, RATE_MIN, crashWeight, engineMix, freshEngine, landingThud, scrapeAmount, stepEngine, tyreMix, type EngineKind } from "./engine-model";

const KINDS: EngineKind[] = ["sports", "muscle", "suv", "pickup", "truck", "boat"];

/** Full throttle from a standstill to top speed over `seconds`, at 60 Hz: each frame's state. */
function run(kind: EngineKind, seconds: number) {
  const s = freshEngine(kind);
  const frames = [];
  const n = Math.round(seconds * 60);
  for (let i = 0; i <= n; i += 1) {
    stepEngine(s, kind, { pace: i / n, throttle: 1, boost: false, dt: 1 / 60 });
    frames.push({ ...s, mix: engineMix(s, kind, false) });
  }
  return { s, frames };
}

describe("the engine's RPM and gears", () => {
  it("climbs through every gear on the way to top speed, an upshift at each band's top", () => {
    for (const kind of KINDS) {
      const { s } = run(kind, 12);
      expect(s.gear, kind).toBe(ENGINE_SPECS[kind].gears.length - 1);
      expect(s.shifts, kind).toBe(ENGINE_SPECS[kind].gears.length - 1);
    }
  });

  it("dips the RPM and the drive loop's gain at an upshift, then pulls up again", () => {
    const { frames } = run("sports", 12);
    const shift = frames.findIndex((f, i) => i > 0 && f.gear > frames[i - 1]!.gear);
    expect(shift).toBeGreaterThan(0);
    const before = frames[shift - 1]!;
    const during = frames[shift + 3]!;
    expect(during.rpm).toBeLessThan(before.rpm);
    expect(during.mix.driveGain).toBeLessThan(before.mix.driveGain);
    // A second later it's revving up again in the new gear.
    expect(frames[shift + 60]!.rpm).toBeGreaterThan(during.rpm);
  });

  it("keeps the drive loop's rate within 0.6–1.8 at any speed, boost or not", () => {
    for (const kind of KINDS) {
      const s = freshEngine(kind);
      for (let i = 0; i < 400; i += 1) {
        const pace = (i % 200) / 150;
        stepEngine(s, kind, { pace, throttle: i % 3 === 0 ? 0 : 1, boost: i % 5 === 0, dt: 1 / 60 });
        const m = engineMix(s, kind, i % 5 === 0, i % 2 === 0 ? 0 : 7000);
        expect(m.driveRate).toBeGreaterThanOrEqual(RATE_MIN);
        expect(m.driveRate).toBeLessThanOrEqual(RATE_MAX);
      }
    }
  });

  it("crossfades idle into drive with equal power as the RPM rises", () => {
    const idle = engineMix(freshEngine("muscle"), "muscle", false);
    expect(idle.idleGain).toBeGreaterThan(0.7);
    expect(idle.driveGain).toBe(0);
    const s = freshEngine("muscle");
    s.rpm = 3000;
    s.load = 0;
    const mid = engineMix(s, "muscle", false);
    expect(mid.driveGain).toBeGreaterThan(0.3);
    expect(mid.idleGain).toBeLessThan(0.75);
  });

  it("revs a little standing still on the gas, and the throttle lifts the drive loop", () => {
    const s = freshEngine("sports");
    for (let i = 0; i < 60; i += 1) stepEngine(s, "sports", { pace: 0, throttle: 1, boost: false, dt: 1 / 60 });
    expect(s.rpm).toBeGreaterThan(ENGINE_SPECS.sports.idleRpm * 1.5);
    const coast = freshEngine("sports");
    coast.rpm = s.rpm;
    expect(engineMix(s, "sports", false).driveGain).toBeGreaterThan(engineMix(coast, "sports", false).driveGain);
  });

  it("lifts the pitch with boost", () => {
    const s = freshEngine("sports");
    s.rpm = 4000;
    expect(engineMix(s, "sports", true).driveRate).toBeGreaterThan(engineMix(s, "sports", false).driveRate);
  });

  it("uses the manifest's rpmRef for the rate", () => {
    const s = freshEngine("suv");
    s.rpm = 3000;
    expect(engineMix(s, "suv", false, 3000).driveRate).toBeCloseTo(1, 5);
    expect(engineMix(s, "suv", false, 2500).driveRate).toBeCloseTo(1.2, 5);
  });
});

describe("tyres, wind, contact, crashes", () => {
  const base = { speed: 20, yawRate: 0, accel: 0, handbrake: false, paved: true, top: 30, boat: false };
  it("squeals in a hard turn or on the handbrake, and not going straight", () => {
    expect(tyreMix(base).skid).toBe(0);
    expect(tyreMix({ ...base, yawRate: 0.9 }).skid).toBeGreaterThan(0.5);
    expect(tyreMix({ ...base, handbrake: true }).skid).toBeGreaterThan(0.5);
    expect(tyreMix({ ...base, speed: 2, handbrake: true }).skid).toBe(0);
    expect(tyreMix({ ...base, accel: -25 }).skid).toBeGreaterThan(0.2);
  });

  it("off the road: gravel by speed and hardly a squeal; a boat has neither", () => {
    const dirt = tyreMix({ ...base, paved: false, yawRate: 0.9 });
    expect(dirt.gravel).toBeGreaterThan(0.6);
    expect(dirt.skid).toBeLessThan(0.3);
    expect(tyreMix({ ...base, paved: false, speed: 0 }).gravel).toBe(0);
    const boat = tyreMix({ ...base, boat: true, paved: false, handbrake: true });
    expect(boat.skid + boat.gravel).toBe(0);
  });

  it("rushes the wind with speed", () => {
    expect(tyreMix({ ...base, speed: 5 }).wind).toBe(0);
    expect(tyreMix({ ...base, speed: 30 }).wind).toBeGreaterThan(tyreMix({ ...base, speed: 18 }).wind);
  });

  it("scrapes when the car moves much less than its speed says", () => {
    expect(scrapeAmount(0.3, 0.3)).toBe(0);
    expect(scrapeAmount(0.1, 0.3)).toBeGreaterThan(0.9);
    expect(scrapeAmount(0, 0.01)).toBe(0);
  });

  it("thuds a landing by the fall it stopped", () => {
    expect(landingThud(-1, 0)).toBe(0);
    expect(landingThud(-6, 0)).toBeGreaterThan(0.3);
    expect(landingThud(-12, 0)).toBe(1);
  });

  it("weighs a crash by its speed", () => {
    expect(crashWeight(4000).heavy).toBe(false);
    expect(crashWeight(12000).heavy).toBe(true);
    expect(crashWeight(20000).volume).toBe(1);
  });
});
