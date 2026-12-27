/**
 * Chapter 1, "The Silent Beacon": its story put together (campaign/story.ts resolves it): the crew
 * and talk points (npcs.ts), what they say (dialogue.ts), the quests (quests.ts), the workbench's
 * upgrades (campaign/upgrades.ts UPGRADES_V1), the staff skins and the journal's lore (lore.ts).
 */
import type { Road } from "../../roads";
import { CHAPTER_COMPLETE_FLAG, type StoryDefs, WORKBENCH_USED_FLAG } from "../../story";
import type { Traversal } from "../../traversal";
import type { Pier } from "../../world";
import { UPGRADES_V1 } from "../../upgrades";
import { ch1Conversations } from "./dialogue";
import { ch1Lore } from "./lore";
import { ch1NpcDefs } from "./npcs";
import { ch1QuestDefs } from "./quests";
import { CH1_BEACON_FLAG, CH1_COSMETICS, CH1_STAFF_FLAG } from "./story-ids";

export interface Ch1StoryContext {
  traversal: Traversal;
  piers: readonly Pier[];
  roads: readonly Road[];
}

/** The story's own flags (the objects' and the bosses' are CH1_FLAGS). */
export const CH1_STORY_FLAGS = {
  staff: CH1_STAFF_FLAG,
  beacon: CH1_BEACON_FLAG,
  workbench: WORKBENCH_USED_FLAG,
  complete: CHAPTER_COMPLETE_FLAG,
} as const;

export function ch1StoryDefs(ctx: Ch1StoryContext): StoryDefs {
  const C = CH1_COSMETICS;
  return {
    npcs: ch1NpcDefs({ traversal: ctx.traversal, piers: ctx.piers }),
    conversations: ch1Conversations(),
    quests: ch1QuestDefs({ roads: ctx.roads, traversal: ctx.traversal, piers: ctx.piers }),
    upgrades: UPGRADES_V1,
    cosmetics: [
      { id: C.standard, name: "Standard issue", blurb: "The staff as it came out of the ice." },
      { id: C.beacon, name: "Beacon gold", blurb: "Restore the beacon." },
      { id: C.unplugged, name: "Unplugged", blurb: "Beat the Frostwarden with both his feeds live." },
      { id: C.yard, name: "Yard colours", blurb: "Clear the Container Yard for Flint." },
      { id: C.signal, name: "Signal hum", blurb: "Bring Boulder all 24 signal fragments." },
      { id: C.paw, name: "Paw wrap", blurb: "Find all of Momo's caches." },
      { id: C.nineLives, name: "Nine Lives", blurb: "Beat Nima's time on Nine Lives." },
      { id: C.racing, name: "Racing stripe", blurb: "Take gold on all three of Juniper's driving trials." },
      { id: C.goldFin, name: "Gold Fin", blurb: "Catch all six kinds of fish for Drift." },
      { id: C.crew, name: "Crew colours", blurb: "Raise the crew flag over all five outposts for Pema." },
      { id: C.goldenPaw, name: "Golden paw", blurb: "Find Momo's golden tin." },
    ],
    defaultCosmetic: C.standard,
    speakers: { lofi: { name: "Lofi", characterId: "lofi" } },
    lore: ch1Lore(),
  };
}
