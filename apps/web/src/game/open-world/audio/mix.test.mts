import { describe, expect, it } from "vitest";
import { GROUP_MIX, admit, audibility, distanceGain, loudest } from "./mix";

describe("the mix", () => {
  it("follows the inverse distance model, flat inside ref and past max", () => {
    expect(distanceGain(2, 5, 50, 1)).toBe(1);
    expect(distanceGain(10, 5, 50, 1)).toBeCloseTo(0.5, 5);
    expect(distanceGain(80, 5, 50, 1)).toBeCloseTo(distanceGain(50, 5, 50, 1), 9);
  });

  it("silences a voice past its group's reach", () => {
    const g = GROUP_MIX.object;
    expect(audibility(1, g.maxDistance + 1, g)).toBe(0);
    expect(audibility(1, 1, g)).toBe(1);
  });

  it("admits into room, cuts the quietest for a louder one, drops a quieter one", () => {
    expect(admit([0.5, 0.2], 0.1, 3)).toBe(-1);
    expect(admit([0.5, 0.2, 0.9], 0.3, 3)).toBe(1);
    expect(admit([0.5, 0.2, 0.9], 0.1, 3)).toBe(-2);
    expect(admit([], 1, 0)).toBe(-2);
  });

  it("keeps the loudest few, loudest first, silent ones never", () => {
    expect(loudest([0.1, 0.9, 0, 0.5], 2)).toEqual([1, 3]);
    expect(loudest([0, 0], 4)).toEqual([]);
    expect(loudest([0.5, 0.5, 0.5], 2)).toEqual([0, 1]);
  });
});
