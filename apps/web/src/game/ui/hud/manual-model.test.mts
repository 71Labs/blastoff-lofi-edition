/**
 * The battle HUD's pure helpers (hud/manual-model.ts): recharge rings, the
 * switch-to-a-card plan, the twin-stick geometry and the desktop prompt's visibility.
 */
import { describe, expect, it } from "vitest";
import {
  ARC_GAP,
  FIRE_SIZE,
  KEY_LEGEND,
  TOUCH_ARC,
  cooldownLabel,
  isReady,
  knobOffset,
  rechargeProgress,
  ringOffset,
  showClickToPlay,
  switchPresses,
  thumbArc,
  type PlayPromptInput,
} from "./manual-model";

describe("recharge rings", () => {
  it("are full when ready or before the first use", () => {
    expect(rechargeProgress(0, 2)).toBe(1);
    expect(rechargeProgress(0, 0)).toBe(1);
    expect(rechargeProgress(1, 0)).toBe(1);
    expect(rechargeProgress(Number.NaN, 2)).toBe(1);
  });

  it("fill as the cooldown runs out", () => {
    expect(rechargeProgress(2, 2)).toBe(0);
    expect(rechargeProgress(1.5, 2)).toBeCloseTo(0.25);
    expect(rechargeProgress(0.5, 2)).toBeCloseTo(0.75);
    // A total that lags a fresh cooldown never goes below empty.
    expect(rechargeProgress(3, 2)).toBe(0);
  });

  it("map progress to a dash offset", () => {
    expect(ringOffset(1, 100)).toBe(0);
    expect(ringOffset(0, 100)).toBe(100);
    expect(ringOffset(0.25, 100)).toBe(75);
    expect(ringOffset(2, 100)).toBe(0);
    expect(ringOffset(Number.NaN, 100)).toBe(100);
  });

  it("say when ready and how long is left", () => {
    expect(isReady(0)).toBe(true);
    expect(isReady(0.01)).toBe(false);
    expect(cooldownLabel(0)).toBe("");
    expect(cooldownLabel(1.23)).toBe("1.3");
    expect(cooldownLabel(0.04)).toBe("0.1");
    expect(cooldownLabel(12.2)).toBe("13");
  });
});

describe("switching to a crew card", () => {
  const up = [false, false, false] as const;

  it("needs no press for the character you already drive", () => {
    expect(switchPresses(1, 1, up)).toBe(0);
  });

  it("follows the switch order: next slot, then the one after", () => {
    expect(switchPresses(0, 1, up)).toBe(1);
    expect(switchPresses(0, 2, up)).toBe(2);
    expect(switchPresses(2, 0, up)).toBe(1);
    expect(switchPresses(1, 0, up)).toBe(2);
  });

  it("skips a teammate who is down, and can't reach one", () => {
    expect(switchPresses(0, 2, [false, true, false])).toBe(1);
    expect(switchPresses(0, 1, [false, true, false])).toBeNull();
  });
});

describe("the twin-stick overlay", () => {
  const arc = thumbArc(FIRE_SIZE, ARC_GAP, TOUCH_ARC);
  const fire = { x: 0, y: 0, size: FIRE_SIZE };

  it("keeps every target at 56 px or more", () => {
    expect(FIRE_SIZE).toBeGreaterThanOrEqual(56);
    for (const button of arc) expect(button.size).toBeGreaterThanOrEqual(56);
  });

  it("rings Fire without any two buttons touching", () => {
    const all = [fire, ...arc];
    for (let i = 0; i < all.length; i += 1) {
      for (let j = i + 1; j < all.length; j += 1) {
        const [a, b] = [all[i]!, all[j]!];
        // At least 6 px between their edges.
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.size / 2 + b.size / 2 + 6);
      }
    }
  });

  it("puts the arc left of and above Fire, toward the thumb", () => {
    for (const button of arc) {
      expect(button.x).toBeLessThanOrEqual(4);
      expect(button.y).toBeLessThanOrEqual(0);
    }
    expect(arc.map((button) => button.name)).toEqual(["jump", "dash", "switch"]);
  });

  it("clamps the stick knob to the stick's reach", () => {
    expect(knobOffset(100, 100, 120, 100, 56)).toEqual({ x: 20, y: 0 });
    const far = knobOffset(0, 0, 300, 400, 50);
    expect(far.x).toBeCloseTo(30);
    expect(far.y).toBeCloseTo(40);
    expect(knobOffset(10, 10, 10, 10, 56)).toEqual({ x: 0, y: 0 });
  });
});

describe("click to play", () => {
  const base: PlayPromptInput = {
    desktop: true,
    status: "live",
    loading: false,
    locked: false,
    menuOpen: false,
    sceneFailed: false,
  };

  it("shows on desktop while the battle runs without the pointer lock", () => {
    expect(showClickToPlay(base)).toBe(true);
    expect(showClickToPlay({ ...base, status: "intro" })).toBe(true);
  });

  it("stays away once locked, on touch, behind a menu or after the battle", () => {
    expect(showClickToPlay({ ...base, locked: true })).toBe(false);
    expect(showClickToPlay({ ...base, desktop: false })).toBe(false);
    expect(showClickToPlay({ ...base, menuOpen: true })).toBe(false);
    expect(showClickToPlay({ ...base, sceneFailed: true })).toBe(false);
    expect(showClickToPlay({ ...base, loading: true })).toBe(false);
    expect(showClickToPlay({ ...base, status: "outro" })).toBe(false);
    expect(showClickToPlay({ ...base, status: null })).toBe(false);
  });

  it("lists every control in the key legend, each with its pad buttons", () => {
    expect(KEY_LEGEND.map((entry) => entry.action)).toEqual(["Move", "Aim", "Fire", "Sprint", "Jump", "Dash", "Switch", "Abilities", "Orders"]);
    expect(KEY_LEGEND.every((entry) => entry.pad)).toBe(true);
  });
});
