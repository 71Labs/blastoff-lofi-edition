/**
 * Chapter 1, "The Silent Beacon": the journal's lore (campaign/side.ts LoreDef: each unlocks the
 * first tick its condition holds). Short, warm and a little strange: what the silent beacon was
 * saying, the rocket, and where Tashi went.
 *
 *   the roll call        Boulder, at the first 8 fragments decoded
 *   the second signal    Boulder, at 16
 *   holding the core     Boulder, at all 24
 *   the network          Pema, once all six beacons are lit
 *   the way under        Tashi's audio log in the Undercroft, heard
 */
import { hasItem, questAt, questIsDone } from "../../interactables";
import type { LoreDef } from "../../side";
import { CH1_QUEST_IDS as Q } from "./story-ids";

export const CH1_LORE_IDS = {
  rollCall: "lore-roll-call",
  secondSignal: "lore-second-signal",
  core: "lore-holding-the-core",
  network: "lore-the-network",
  underplaza: "lore-the-way-under",
} as const;

export function ch1Lore(): LoreDef[] {
  const L = CH1_LORE_IDS;
  return [
    {
      id: L.rollCall,
      title: "The roll call",
      from: "boulder",
      // Past the "tell 8" stage (the third stage reached).
      when: questAt(Q.fragments, 3),
      text: "Boulder, from eight fragments: before it went dark, the beacon was reading out names. The whole crew, one by one, Tashi's first. Beside each name, the same time: the minute the rocket was meant to leave. It wasn't calling for help. It was counting us home.",
    },
    {
      id: L.secondSignal,
      title: "The second signal",
      from: "boulder",
      when: questAt(Q.fragments, 5),
      text: "From sixteen: a second voice under the beacon's, sent from somewhere beneath Lantern Market. It knew the shutdown codes. It said one word, over and over, very gently: wait. Boulder played it three times, then didn't say anything for a while.",
    },
    {
      id: L.core,
      title: "Cooling the core",
      from: "boulder",
      when: questIsDone(Q.fragments),
      text: "All twenty-four. The rocket's core is overheating, and the old ice froze the island over to keep it cold. The beacon kept its light on so somebody would come and understand. Tashi did. He left to find whoever asked us to wait.",
    },
    {
      id: L.network,
      title: "The network",
      from: "pema",
      when: questIsDone(Q.network),
      text: "Lit end to end, the six beacons hum one note. Pema says the network was built to carry a single message across the sea and back. She doesn't know whose. She thinks Tashi does.",
    },
    {
      id: L.underplaza,
      title: "The way under",
      from: null,
      when: hasItem("log:log-undercroft-tashi"),
      text: "Tashi, recorded in the Undercroft: the golems never come down here, so this is how he reached the dock. He left the lift's valve shut so they wouldn't follow, and Momo's golden tin alone. Up the ladder, through the hatch. Keep the light on.",
    },
  ];
}
