/**
 * The first battle's tips (hud/tips-model.ts): their order, what counts as doing each one,
 * and the once-per-device flag behind a guarded localStorage.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { BattleEvent } from "../../contracts";
import { TIPS, TIPS_SEEN_KEY, markTipsSeen, resetTipsSessionForTests, tipDone, tipsSeen } from "./tips-model";

const you = { team: 0 as const, slot: 0 as const };

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) };
}

afterEach(() => resetTipsSessionForTests());

describe("tips", () => {
  it("teach move, pick up, bank, fire, abilities in that order, each short enough for a phone card", () => {
    expect(TIPS.map((tip) => tip.id)).toEqual(["move", "pickup", "bank", "fire", "abilities"]);
    for (const tip of TIPS) {
      expect(tip.title.touch.length, tip.id).toBeLessThanOrEqual(26);
      expect(tip.line.touch.length, tip.id).toBeLessThanOrEqual(30);
      expect(tip.timeoutMs).toBeGreaterThan(5000);
    }
  });

  it("count only your own pickup, deposit, shot and ability", () => {
    const pickup: BattleEvent = { kind: "pickup", tick: 1, team: 0, slot: 0, cellId: 1, node: "mid", carrying: 1 };
    expect(tipDone("pickup", pickup, you)).toBe(true);
    expect(tipDone("pickup", { ...pickup, slot: 1 }, you)).toBe(false);
    expect(tipDone("bank", { kind: "deposit", tick: 1, team: 0, slot: 0, cellId: 1, node: "aBase", score: 1 }, you)).toBe(true);
    expect(tipDone("bank", { kind: "deposit", tick: 1, team: 1, slot: 0, cellId: 1, node: "bBase", score: 1 }, you)).toBe(false);
    const shot: BattleEvent = { kind: "shot", tick: 1, team: 0, slot: 0, aim: 0, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 1 }, target: null, result: "miss" };
    expect(tipDone("fire", shot, you)).toBe(true);
    expect(tipDone("abilities", { kind: "ability", tick: 1, team: 0, slot: 0, ability: "magnet", target: null }, you)).toBe(true);
    // The move tip is judged by distance, not events.
    expect(tipDone("move", pickup, you)).toBe(false);
  });
});

describe("the once-per-device flag", () => {
  it("is unset at first and set once the tips have run", () => {
    const storage = memoryStorage();
    expect(tipsSeen(storage)).toBe(false);
    markTipsSeen(storage);
    expect(storage.data.has(TIPS_SEEN_KEY)).toBe(true);
    resetTipsSessionForTests();
    expect(tipsSeen(storage)).toBe(true);
  });

  it("survives a storage that throws: the tips run, then not again this page load", () => {
    const broken = {
      getItem(): string | null {
        throw new Error("SecurityError");
      },
      setItem(): void {
        throw new Error("QuotaExceededError");
      },
    };
    expect(tipsSeen(broken)).toBe(false);
    expect(() => markTipsSeen(broken)).not.toThrow();
    expect(tipsSeen(broken)).toBe(true);
    expect(tipsSeen(null)).toBe(true);
  });
});
