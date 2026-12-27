import { describe, it, expect, vi, afterEach } from "vitest";
import { QUALITY_PRESETS, RECOVERY_QUALITY, detectQualityTier } from "../quality";
import {
  gameplayDpr,
  GAMEPLAY_PIXEL_BUDGET,
  RECOVERY_PIXEL_BUDGET,
} from "../graphics-budget";
describe("gameplay drawing buffer budget", () => {
  it("keeps small high-density phones crisp", () =>
    expect(gameplayDpr(390, 844, 3, 2)).toBe(2));
  for (const [w, h] of [
    [1979, 1139],
    [3840, 2160],
    [7680, 4320],
  ]) {
    it(`caps fullscreen ${w}×${h} drawing buffers`, () => {
      const dpr = gameplayDpr(w, h, 2, 2);
      expect(w * h * dpr * dpr).toBeLessThanOrEqual(GAMEPLAY_PIXEL_BUDGET + 1);
    });
  }
  it("uses a lower area and no supersampling after a graphics reset", () => {
    const dpr = gameplayDpr(1979, 1139, 2, 2, true);
    expect(dpr).toBeLessThanOrEqual(1);
    expect(1979 * 1139 * dpr * dpr).toBeLessThanOrEqual(
      RECOVERY_PIXEL_BUDGET + 1,
    );
  });
  it("sanitizes dimensions during mount without producing NaN", () => {
    expect(Number.isFinite(gameplayDpr(0, NaN, Infinity, 0))).toBe(true);
  });
});

afterEach(() => vi.unstubAllGlobals());
describe("graphics reset prevention", () => {
  it("keeps automatic quality within a conservative GPU budget even on many-core desktops", () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { hardwareConcurrency: 24, deviceMemory: 8 });
    expect(detectQualityTier()).toBe("medium");
    expect(QUALITY_PRESETS.medium.antialias).toBe(false);
    expect(QUALITY_PRESETS.low.shadows).toBe(false);
    expect(QUALITY_PRESETS.low.textureSize).toBe(512);
    expect(RECOVERY_QUALITY.antialias).toBe(false);
  });
  it("remembers safety for the browser session after a refresh", async () => {
    vi.resetModules();
    const values = new Map<string, string>();
    vi.stubGlobal("window", { sessionStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    } });
    const first = await import("../graphics-budget");
    expect(first.graphicsSafetyEnabled()).toBe(false);
    first.enableGraphicsSafety();
    vi.resetModules();
    const refreshed = await import("../graphics-budget");
    expect(refreshed.graphicsSafetyEnabled()).toBe(true);
  });
});
