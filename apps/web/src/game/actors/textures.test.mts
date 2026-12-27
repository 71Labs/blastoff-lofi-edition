/**
 * The count badges' canvas font. Runs on game-core's vitest (see
 * session/__tests__/vitest.config.mjs).
 */
import { describe, expect, it } from "vitest";
import { badgeFont } from "./textures";

describe("badge font", () => {
  it("leads with the display family from next/font, then narrow fallbacks", () => {
    expect(badgeFont(79, " '__Gluten_a1', '__Gluten_Fallback_a1'")).toBe(
      `800 79px '__Gluten_a1', '__Gluten_Fallback_a1', "Arial Narrow", sans-serif`,
    );
  });

  it("falls back cleanly when the variable is missing", () => {
    expect(badgeFont(79, "")).toBe(`800 79px "Arial Narrow", sans-serif`);
  });
});
