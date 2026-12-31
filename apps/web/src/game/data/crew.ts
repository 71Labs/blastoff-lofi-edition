/**
 * Who's who: names, roles, what each yeti is good at, and the rival crews' introductions. Plain
 * facts with no engine behind them, so the front page can show the crew without loading the game.
 * data/roster.ts and data/house-crews.ts add the parts that play.
 */
import type { CharacterId, Lineup, PlanRole } from "../contracts";
import { ART } from "../ui/art-manifest";

export const ROLE_SUMMARY: Readonly<Record<PlanRole, string>> = {
  Runner: "Grabs one cell and sprints home over the upper deck.",
  Collector: "Hauls three cells at a time along the safe lanes.",
  Engineer: "Steady two-cell runs on the safe lanes.",
  Defender: "Shadows your collector and shields the carrier.",
  Support: "Sticks with your collector to keep the route clear.",
  Disruptor: "Hunts the rival carrying the most fuel and pulses them.",
};

export interface Yeti {
  id: CharacterId;
  name: string;
  role: PlanRole;
  /** #rrggbb: tints their portrait and chips. */
  accent: string;
  portraitUrl: string;
  /** What their perk (game-core's PERKS) is called, and what it's like to play with: the good, then the catch. */
  perk: { name: string; line: string };
}

const yeti = (id: CharacterId, name: string, role: PlanRole, accent: string, perk: string, line: string): Yeti => ({ id, name, role, accent, portraitUrl: ART.portraits[id], perk: { name: perk, line } });

const YETIS: Readonly<Record<CharacterId, Yeti>> = {
  lofi: yeti("lofi", "Lofi", "Support", "#7cc4ff", "Rally", "Shields sooner, but carries two cells, not three."),
  tashi: yeti("tashi", "Tashi", "Engineer", "#4fc3ae", "Ice builder", "Unloads faster, but feels hits more."),
  pema: yeti("pema", "Pema", "Collector", "#f28fb8", "Steady hands", "Unloads fastest of all. A little slower with empty hands."),
  boulder: yeti("boulder", "Boulder", "Defender", "#8894b8", "Stonewall", "Shields sooner, but stuns attackers for less time."),
  drift: yeti("drift", "Drift", "Runner", "#ffd27a", "Tailwind", "Faster with a cell in hand, slower without."),
  shiver: yeti("shiver", "Shiver", "Disruptor", "#9a86d6", "Cold snap", "Pulses more often, but feels hits more."),
  howl: yeti("howl", "Howl", "Support", "#d9924a", "Encore", "A shield that stuns attackers. A little slower with empty hands."),
  momo: yeti("momo", "Momo", "Engineer", "#ffb98a", "Pack mule", "Quicker with a full pack, but slower to unload."),
  static: yeti("static", "Static", "Disruptor", "#7cf0d0", "Overclock", "Quicker everywhere, but pulses a bit less often."),
  juniper: yeti("juniper", "Juniper", "Runner", "#7fc47c", "Sharp turns", "Quicker with empty hands, but slower to unload."),
  nima: yeti("nima", "Nima", "Runner", "#ff9d6e", "Snowball", "Shakes off hits, but slower with a cell in hand."),
  shade: yeti("shade", "Shade", "Collector", "#c9a7ff", "Shadow step", "Quicker everywhere, but feels hits more."),
  echo: yeti("echo", "Echo", "Support", "#6f8cff", "Broadcast", "Shields from furthest away, but less often."),
  flint: yeti("flint", "Flint", "Defender", "#5f7fd6", "Thick hide", "Shakes off hits, but a little slower."),
  dorje: yeti("dorje", "Dorje", "Defender", "#ff8a5b", "Captain’s call", "Shields from further away, but a little slower."),
};

/** The Miner's: Lofi with gold fur and a lamp, for holding Bitcoin on Sui. A look, not one of the crew. */
export const MINER_ACCENT = "#ffa81c";

/** Everyone, Lofi first. */
export const CREW: readonly Yeti[] = Object.values(YETIS);

export function getYeti(id: CharacterId): Yeti {
  return YETIS[id];
}

export interface Rivals {
  id: string;
  name: string;
  blurb: string;
  difficulty: "easy" | "normal" | "hard";
  lineup: Lineup;
}

/** The rival crews, easiest first. */
export const RIVALS = [
  { id: "snow-pups", name: "Snow Pups", blurb: "Two careful collectors and a bodyguard who sticks close.", difficulty: "easy", lineup: ["shade", "momo", "flint"] },
  { id: "icewall", name: "Icewall", blurb: "A big hauler, a guard who fetches singles and a bodyguard. Hard to rob.", difficulty: "normal", lineup: ["shade", "dorje", "howl"] },
  { id: "avalanche", name: "Avalanche", blurb: "Two runners on the upper deck and a disruptor. Fast and risky.", difficulty: "normal", lineup: ["drift", "nima", "shiver"] },
  { id: "frostbite", name: "Frostbite", blurb: "A collector, an escort and a disruptor who hunts your carriers.", difficulty: "hard", lineup: ["juniper", "echo", "static"] },
] as const satisfies readonly Rivals[];
