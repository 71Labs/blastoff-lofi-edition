/** Which full models the island opens with, and that the room kept for the others is right. */
import { readFileSync } from "node:fs";
import { campaign } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { STRUCTURE_MODEL_IDS, worldModel } from "@/game/scene/structure-models";
import { HEAD_START, metresToFull, openingModels, placementsByModel, soonest } from "./building-order";
import { openSettings } from "./settings";
import { travelSpots } from "./walker";

const chapter = campaign.buildChapter1();
const start = { x: chapter.spawns.start.x / 1000, z: chapter.spawns.start.z / 1000 };
const tiers = (["low", "medium", "high"] as const).map((tier) => [tier, placementsByModel(chapter, openSettings({ tier } as never).cull)] as const);
const publicFile = (url: string) => new URL(`../../../public${url}`, import.meta.url);

describe("the buildings' full models", () => {
  it.each(tiers)("opens with every one you'd see in full within the head start of any place you can begin (%s)", (_tier, placements) => {
    const every = [start, ...travelSpots(chapter)];
    for (const { x, z } of every) {
      const first = openingModels(placements, [{ x, z }]);
      for (const [id, placed] of placements) expect(first.includes(id), `${id} from ${x}, ${z}`).toBe(metresToFull(placed, x, z) < HEAD_START);
      const metres = soonest(placements, x, z).map((id) => metresToFull(placements.get(id)!, x, z));
      expect(metres).toEqual([...metres].sort((a, b) => a - b));
    }
    // Somewhere you can go at once counts as much as where you start.
    const both = openingModels(placements, [every[0]!, every[1]!]);
    for (const place of every.slice(0, 2)) for (const id of openingModels(placements, [place])) expect(both).toContain(id);
  });

  it("leaves most of them for later at the start", () => {
    for (const [, placements] of tiers) expect(openingModels(placements, [start]).length).toBeLessThan(STRUCTURE_MODEL_IDS.length / 2);
  });

  it.each(STRUCTURE_MODEL_IDS)("%s: the list's counts are the file's, so there's room for it in the batch", (id) => {
    const model = worldModel(id);
    const raw = readFileSync(publicFile(model.url.split("?")[0]!));
    const glb = JSON.parse(raw.subarray(20, 20 + raw.readUInt32LE(12)).toString());
    const [part] = glb.meshes[0].primitives;
    expect(glb.accessors[part.attributes.POSITION].count).toBe(model.vertices);
    expect(glb.accessors[part.indices].count).toBe(model.triangles * 3);
  });
});
