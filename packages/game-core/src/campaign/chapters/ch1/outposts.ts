/**
 * Chapter 1, "The Silent Beacon": five rogue outposts in the island's quiet corners, where no camp
 * stood yet (campaign/encounters.ts runs them, kind "outpost"). Each is 2-4 foes; once it's
 * cleared its crew flag (a held "Raise the crew flag", objects.ts specials) goes up: 30 scrap and
 * a flask from the supply tin at its foot, the outpost taken (side.ts completion), Pema's "Flags
 * over the island" (chapters/ch1/quests.ts) counting it. In metres, x east and -z north.
 *
 *   outpost-lighthouse   Lighthouse yard: 2 sentries and a drone on the keeper's plateau, east of
 *                        the shed; the flag by the plateau's east edge.
 *   outpost-sea-stacks   The sea stacks: 2 sentries and a drone on the tallest stack's islet
 *                        (down its ladder from the lighthouse's zipline); the flag on its top.
 *   outpost-west-bay     West Bay: a Bulwark and 2 sentries on the beach south of the huts.
 *   outpost-airstrip     The airstrip fence: 3 sentries (one walking the fence) and a drone at the
 *                        gate in the old airstrip's fence, south of the Pipeline Road.
 *   outpost-back-road    The back road: 2 sentries and a drone by the Pipeline Track where it runs
 *                        behind Signal Hill toward West Bay.
 *
 * Every post stands on footing a body walks to (from the start, or from the foot of the stack's
 * ladder; drones over anything) at least 25 m from every beacon, clear of the roads
 * (test/campaign-secrets.test.ts).
 */
import { aimToward } from "../../../open-world/imath";
import type { EncounterDef, FoeSpawnDef } from "../../encounters";
import { clearedC } from "../../interactables";
import type { SpecialDef } from "../../objects";
import { ARCHETYPES, type StructureDef } from "../../structures";
import type { Traversal } from "../../traversal";

const m = (metres: number): number => Math.round(metres * 1000);

type XZ = { x: number; z: number };
const at = (x: number, z: number): XZ => ({ x: m(x), z: m(z) });
const facing = (from: XZ, to: XZ): number => aimToward(to.x - from.x, to.z - from.z);

function sentry(x: number, z: number, look: [number, number], patrol?: [number, number][]): FoeSpawnDef {
  const p = at(x, z);
  const s: FoeSpawnDef = { kind: "sentry", x: p.x, z: p.z, yaw: facing(p, at(look[0], look[1])) };
  if (patrol) s.patrol = patrol.map(([px, pz]) => at(px, pz));
  return s;
}

function crusher(x: number, z: number, look: [number, number]): FoeSpawnDef {
  const p = at(x, z);
  return { kind: "crusher", x: p.x, z: p.z, yaw: facing(p, at(look[0], look[1])) };
}

function drone(x: number, z: number, look: [number, number]): FoeSpawnDef {
  const p = at(x, z);
  return { kind: "drone", x: p.x, z: p.z, yaw: facing(p, at(look[0], look[1])) };
}

export interface OutpostDef {
  id: string;
  name: string;
  district: string | null;
  centre: [number, number];
  radius: number;
  activate: number;
  leash: number;
  reward: number;
  spawns: FoeSpawnDef[];
  /** Where its crew flag stands (metres); `deck`: on that traversal deck's top. */
  flag: [number, number];
  deck?: string;
}

export const CH1_OUTPOSTS: readonly OutpostDef[] = [
  {
    id: "outpost-lighthouse",
    name: "Lighthouse yard",
    district: "lighthouse",
    centre: [356, -312],
    radius: 12,
    activate: 12,
    leash: 36,
    reward: 25,
    spawns: [sentry(352, -309, [340, -312]), sentry(360, -316, [350, -325], [[364, -306], [360, -316]]), drone(356, -313, [340, -312])],
    flag: [366, -302],
  },
  {
    id: "outpost-sea-stacks",
    name: "The sea stacks",
    district: null,
    centre: [362, -394],
    radius: 12,
    activate: 10,
    leash: 30,
    reward: 30,
    spawns: [sentry(366, -386.6, [362, -380]), sentry(354.8, -394, [345, -394]), drone(360, -386.8, [362, -380])],
    flag: [359.5, -396.5],
    deck: "sea-stack-3-top",
  },
  {
    id: "outpost-west-bay",
    name: "West Bay",
    district: null,
    centre: [-352, 78],
    radius: 12,
    activate: 12,
    leash: 36,
    reward: 35,
    spawns: [crusher(-354, 76, [-330, 90]), sentry(-347, 82, [-330, 100]), sentry(-358, 84, [-340, 100], [[-350, 90], [-358, 84]])],
    flag: [-345, 69],
  },
  {
    id: "outpost-airstrip",
    name: "The airstrip fence",
    district: null,
    centre: [206, 122],
    radius: 14,
    activate: 12,
    leash: 40,
    reward: 35,
    spawns: [sentry(203, 118, [190, 122]), sentry(203, 127, [190, 122]), sentry(210, 110, [210, 135], [[210, 135], [210, 110]]), drone(206, 122, [190, 122])],
    flag: [213, 124],
  },
  {
    id: "outpost-back-road",
    name: "The back road",
    district: null,
    centre: [-262, 138],
    radius: 12,
    activate: 12,
    leash: 36,
    reward: 30,
    spawns: [sentry(-258, 141, [-255, 160]), sentry(-266, 135, [-262, 160], [[-266, 145], [-266, 135]]), drone(-262, 138, [-255, 160])],
    flag: [-270, 129],
  },
];

/** The flag each outpost's crew flag sets once it's up. */
export const outpostFlag = (id: string): string => `taken:${id}`;
/** A crew flag's interactable id. */
export const crewFlagId = (id: string): string => `crew-flag-${id.replace("outpost-", "")}`;

/** The outposts as encounters (appended after every other encounter). */
export function outpostEncounters(): EncounterDef[] {
  return CH1_OUTPOSTS.map((o) => ({
    id: o.id,
    name: o.name,
    kind: "outpost" as const,
    district: o.district,
    x: m(o.centre[0]),
    z: m(o.centre[1]),
    radius: m(o.radius),
    activateRadius: m(o.activate),
    leashRadius: m(o.leash),
    spawns: o.spawns,
    reward: o.reward,
  }));
}

/** Their crew flags. */
export function outpostSpecials(traversal: Traversal): SpecialDef[] {
  return CH1_OUTPOSTS.map((o) => {
    const sp: SpecialDef = {
      id: crewFlagId(o.id),
      kind: "crew-flag",
      district: o.district,
      x: m(o.flag[0]),
      z: m(o.flag[1]),
      prompt: "Raise the crew flag",
      lockedPrompt: "Clear the outpost first",
      requires: clearedC(o.id),
      holdTicks: 90,
      once: true,
      effects: [
        { kind: "setFlag", flag: outpostFlag(o.id) },
        { kind: "give", item: "scrap", n: 30 },
        { kind: "give", item: "flasks", n: 1 },
        { kind: "message", text: `Crew flag up over ${o.name}: 30 scrap and a flask from the supply tin.` },
      ],
    };
    if (o.deck) {
      const d = traversal.decks.find((x) => x.id === o.deck);
      if (!d) throw new Error(`chapter 1 outposts: no deck ${o.deck}`);
      sp.y = d.y;
    }
    return sp;
  });
}

/** The outposts' dressing: cover, the old airstrip (its runway and a broken fence with a gate). */
export function outpostStructures(): StructureDef[] {
  const S = (kind: "crate" | "barrels" | "windsock" | "runway", x: number, z: number, v = 0, d?: number): StructureDef => {
    const a = ARCHETYPES[kind];
    return { kind, district: null, x: m(x), z: m(z), w: a.w, d: d !== undefined ? m(d) : a.d, h: a.h, facing: 0, variant: v, shape: a.shape, solid: a.solid };
  };
  const fence = (z: number): StructureDef => ({ kind: "block", block: "barrier", district: null, x: m(198), z: m(z), w: m(1), d: m(24), h: m(2.2), facing: 0, variant: 1, shape: "box", solid: true });
  return [
    S("crate", 368, -318, 1),
    S("barrels", 346, -303, 2),
    S("crate", -361, 70, 2),
    S("barrels", -341, 90, 0),
    // A short strip (70 m of the island's 86 m runway), level enough here.
    S("runway", 180, 135, 0, 70),
    S("windsock", 186, 90),
    fence(108),
    fence(136.5),
    fence(165),
    S("crate", 216, 116, 0),
    S("crate", -254, 131, 1),
    S("barrels", -273, 143, 1),
  ];
}
