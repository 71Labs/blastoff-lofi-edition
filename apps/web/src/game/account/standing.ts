/** What counts on the island's board, from its save. Pure, and shared with the server (server/progress.ts). */

/** The parts of a save (game-core CampaignSaveV3) it reads. */
export interface IslandProgress {
  story?: { quests?: Record<string, { status?: unknown }> };
  beacons?: readonly string[];
  collected?: readonly string[];
  camps?: readonly unknown[];
}

/** More than the island has of either: a save that says otherwise isn't one it wrote. */
const MOST_QUESTS = 24;
const MOST_FINDS = 200;

/** Quests finished, and things found: beacons lit, outposts cleared, everything picked up. */
export function islandTally(save: IslandProgress): [quests: number, finds: number] {
  const quests = Object.values(save.story?.quests ?? {}).filter((quest) => quest?.status === "complete").length;
  const finds = [save.beacons, save.collected, save.camps].reduce((sum, list) => sum + new Set(list ?? []).size, 0);
  return [Math.min(quests, MOST_QUESTS), Math.min(finds, MOST_FINDS)];
}
