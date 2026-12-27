/**
 * The open world on phones: the tier a phone gets, the low tier's budgets, the
 * battery saver's pace, the frame budget at 30 fps, the touch buzz and the voice caps.
 */
import { describe, expect, it } from "vitest";
import { QUALITY_PRESETS } from "@/game/session/quality";
import { FrameBudget, MIN_FRAME_SCALE } from "@/game/session/graphics-budget";
import { RECOVERY_QUALITY } from "@/game/session/quality";
import { CAP_FRAME_MS, IDLE_FRAME_MS, frameDue, openTier } from "./device";
import { LOW_FOG, openSettings } from "./settings";
import { BUZZ_GAP_MS, buzzPattern } from "./touch-assist";
import { scaledCap } from "@/game/open-world/audio/voices";

describe("the open world's tier", () => {
  it("gives a phone low on auto, the GPU's tier elsewhere", () => {
    expect(openTier(null, "auto", "high", true)).toBe("low");
    expect(openTier(null, "auto", "medium", true)).toBe("low");
    expect(openTier(null, "auto", "high", false)).toBe("high");
    expect(openTier(null, "auto", "low", false)).toBe("low");
  });
  it("keeps the player's own pick, and ?tier= over everything", () => {
    expect(openTier(null, "medium", "low", true)).toBe("medium");
    expect(openTier("high", "low", "low", true)).toBe("high");
    expect(openTier("ultra", "auto", "medium", true)).toBe("low");
  });
});

describe("the low tier", () => {
  const low = openSettings(QUALITY_PRESETS.low);
  const medium = openSettings(QUALITY_PRESETS.medium);
  it("hides about half of what's 450 m away in the haze, and stops buildings there", () => {
    expect(Math.exp(-((450 * LOW_FOG) ** 2))).toBeCloseTo(0.5, 5);
    expect(low.fogDensity).toBe(LOW_FOG);
    expect(low.cull.structure.drawDistance).toBeLessThanOrEqual(450);
    expect(low.fogDensity).toBeGreaterThan(medium.fogDensity);
  });
  it("draws blob shadows, a smaller buffer, fewer plants, sparks and voices than medium", () => {
    expect(low.shadows).toBe(false);
    expect(low.pixelBudget).toBeLessThan(medium.pixelBudget);
    expect(low.maxDpr).toBeLessThanOrEqual(1.5);
    for (const kind of ["pine", "fir", "bush"] as const) expect(low.plantKeep[kind]).toBeLessThan(medium.plantKeep[kind]);
    expect(low.cull.tree.drawDistance).toBeLessThan(medium.cull.tree.drawDistance);
    expect(low.terrainLod[2]).toBeLessThan(medium.terrainLod[2]);
    expect(low.particles).toBeLessThan(1);
    expect(low.voices).toBeLessThan(1);
    expect(low.animLodDistance).toBeGreaterThan(0);
    expect(medium.animLodDistance).toBe(0);
  });
  it("keeps the rocket and the other landmarks across the island", () => {
    expect(low.cull.landmark.drawDistance).toBeGreaterThanOrEqual(1000);
  });
  it("after a GPU reset draws low at a pixel ratio of 1", () => {
    const safe = openSettings(RECOVERY_QUALITY);
    expect(safe.tier).toBe("low");
    expect(safe.maxDpr).toBe(1);
  });
});

describe("the battery saver", () => {
  it("draws every other frame on a 60 Hz screen, every fourth at 120 Hz", () => {
    const frames = (hz: number) => {
      let last = Number.NEGATIVE_INFINITY;
      let drawn = 0;
      for (let k = 0; k < hz; k += 1) {
        const now = (k * 1000) / hz;
        if (frameDue(now, last, CAP_FRAME_MS)) {
          last = now;
          drawn += 1;
        }
      }
      return drawn;
    };
    expect(frames(60)).toBe(30);
    expect(frames(120)).toBe(30);
    expect(frames(90)).toBe(30);
  });
  it("draws every frame uncapped, and slower still while a menu is up", () => {
    expect(frameDue(16.7, 0, 0)).toBe(true);
    expect(IDLE_FRAME_MS).toBeGreaterThan(CAP_FRAME_MS);
  });
  it("at 30 fps, the frame budget leaves the resolution alone", () => {
    const budget = new FrameBudget(1 / 30);
    for (let k = 0; k < 2000; k += 1) expect(budget.push(1 / 30)).toBeNull();
    expect(budget.scale).toBe(1);
  });
  it("at 30 fps aiming for 60, the old budget would have stepped down", () => {
    const budget = new FrameBudget();
    let lowest = 1;
    for (let k = 0; k < 2000; k += 1) {
      const next = budget.push(1 / 30);
      if (next !== null) lowest = Math.min(lowest, next);
    }
    expect(lowest).toBeLessThan(1);
    expect(lowest).toBeGreaterThanOrEqual(MIN_FRAME_SCALE);
  });
  it("a capped view the GPU can't keep at 30 still steps down", () => {
    const budget = new FrameBudget(1 / 30);
    let stepped = false;
    for (let k = 0; k < 400; k += 1) if (budget.push(1 / 18) !== null) stepped = true;
    expect(stepped).toBe(true);
  });
});

describe("touch", () => {
  it("buzzes the big moments only", () => {
    expect(buzzPattern("hurt", 1)).toBeGreaterThan(buzzPattern("hurt", 0) as number);
    expect(buzzPattern("light-hit-dealt", 1)).toBeNull();
    expect(buzzPattern("pickup-tick", 1)).toBeNull();
    expect(buzzPattern("block", 1)).toBeNull();
    expect(buzzPattern("explosion", 30)).toBeNull();
    expect(buzzPattern("explosion", 3)).toBeGreaterThan(30);
    expect(buzzPattern("perfect-dodge", 1)).toEqual([12, 40, 12]);
    expect(BUZZ_GAP_MS).toBeGreaterThanOrEqual(80);
  });
  it("halves each sound group's voices on low, keeping at least one", () => {
    expect(scaledCap(16, 0.5)).toBe(8);
    expect(scaledCap(3, 0.5)).toBe(2);
    expect(scaledCap(1, 0.5)).toBe(1);
    expect(scaledCap(6, 1)).toBe(6);
  });
});
