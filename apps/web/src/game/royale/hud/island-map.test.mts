/** The baked Royale map (scripts/map/bake.mjs) still shows today's island, and its files are there. */
import { existsSync } from "node:fs";
import { royale } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { ISLAND_MAP } from "./island-map-manifest";

describe("the baked island map", () => {
  it("was drawn from the current world", () => {
    const world = royale.world();
    expect(ISLAND_MAP.worldVersion, "run scripts/map/bake.mjs").toBe(world.version);
    expect(ISLAND_MAP.worldHash, "run scripts/map/bake.mjs").toBe(world.hash);
  });

  it("has both sides on disk", () => {
    for (const url of Object.values(ISLAND_MAP.files)) expect(existsSync(new URL(`../../../../public${url}`, import.meta.url)), url).toBe(true);
  });
});
