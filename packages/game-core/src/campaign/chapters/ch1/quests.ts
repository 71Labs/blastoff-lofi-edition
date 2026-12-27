/**
 * Chapter 1, "The Silent Beacon": its quests (campaign/quests.ts runs them). The main chain is
 * the plan's eight beats, one quest each, each starting the next when it completes:
 *
 *   1 Out of the ice     Thaw Cove: take the staff from the ice (Pema's radio call), climb the
 *                          lifeguard tower for a look, clear the boardwalk sentries, find Drift.
 *   2 Wheels               past the Coast Road roadblock (clear it, or drive on past it), then Juniper
 *                          at the Motor Pool.
 *   3 A signal in the      up Signal Hill, the mast's lift and ladders to Pema on the second ring;
 *     wreckage             she explains the relay feeding the Frostwarden; ride the zipline down to
 *                          the Crew Quarters (cutting the relay at the top is optional: it weakens
 *                          him; leaving it live keeps the "Unplugged" title in reach).
 *   4 Safehouse            Boulder at the Crew Quarters safehouse, then the workbench.
 *   5 Pressure             the Pump Station: down its Bulwark (the first elite); venting the
 *                          pipeline (the three valves) is optional: it weakens the Frostwarden's
 *                          second phase, opens the pump yard's pressure gates and powers the Blast
 *                          Gate's lever (the gate itself stands open).
 *   6 Lights at the gate   Pema inside the Blast Gate, the floodlight lever on the east lookout, the
 *                          jump pad onto the east wall for a look at the Rocket Dock.
 *   7 The Frostwarden       the Rocket Dock's guardian.
 *   8 The Silent Beacon    up the gantry (its lift has power now) and restore the beacon at its
 *                          controls; Tashi's recorded message; the chapter is complete.
 *
 * Side quests the crew give (each offered in conversation, a choice to take it on): Nima's
 * "Nine Lives" (finish it, then under 1:20), Momo's paw caches (4, then all 8), Flint's
 * yard clear (the camp and the Frosttusk: unlocks the staff's top tier), Boulder's signal (8, 16 and
 * 24 fragments, each decoded in turn: a lore entry each, chapters/ch1/lore.ts), Juniper's trials
 * (finish her three driving courses, then gold on each: the "Racing stripe" skin), Drift's
 * fishing (his rod; a first fish, then all six species: the "Gold Fin" skin) and Pema's beacon
 * network (light all six beacons: a flask slot and a lore entry), Pema's "Flags over the
 * island" (raise the crew flag over all five outposts: the "Crew colours" skin). A hidden one gives
 * the "Unplugged" staff skin when the Frostwarden falls with both feeds live, another the "Golden
 * paw" when Momo's golden tin is opened in the Undercroft. The side quests come after the
 * rest in the list (so every earlier quest keeps its index; the outposts' and the golden tin's
 * last). In metres, x east and -z north.
 */
import { flagIs } from "../../interactables";
import type { ObjectiveDef, QuestDef, QuestStageDef } from "../../quests";
import type { Road } from "../../roads";
import type { StoryEffect } from "../../story";
import type { Traversal } from "../../traversal";
import type { Pier } from "../../world";
import { CH1_BOSS_FLAGS, CH1_DOCKWARDEN_ENCOUNTER, CH1_HAULBACK_ENCOUNTER } from "./bosses";
import { ch1FishingDefs } from "./fishing";
import { CH1_FLAGS } from "./interactables";
import { CH1_UNDERCROFT_FLAGS } from "./undercroft";
import { CH1_COSMETICS, CH1_NINE_LIVES_PAR_TICKS, CH1_QUEST_IDS, CH1_SAFEHOUSE, CH1_TRIAL_IDS, CH1_TRIAL_MEDALS } from "./story-ids";

export { CH1_COSMETICS, CH1_NINE_LIVES_PAR_TICKS, CH1_QUEST_IDS } from "./story-ids";

const m = (metres: number): number => Math.round(metres * 1000);
const Q = CH1_QUEST_IDS;

export interface Ch1QuestContext {
  roads: readonly Road[];
  traversal: Traversal;
  /** The piers (the fishing quest's compass points at the pier's shoal; without them, nowhere). */
  piers?: readonly Pier[];
}

/** A time as the tracker shows it: m:ss.s. */
function clock(ticks: number): string {
  const tenths = Math.ceil(ticks / 6);
  const sec = Math.floor(tenths / 10);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}.${tenths % 10}`;
}

function road(ctx: Ch1QuestContext, id: string): Road {
  const r = ctx.roads.find((x) => x.id === id);
  if (!r) throw new Error(`chapter 1 quests: no road ${id}`);
  return r;
}

function byId<X extends { id: string }>(list: readonly X[], id: string): X {
  const x = list.find((e) => e.id === id);
  if (!x) throw new Error(`chapter 1 quests: no ${id}`);
  return x;
}

const obj = (id: string, text: string, goal: ObjectiveDef["goal"], o: Partial<ObjectiveDef> = {}): ObjectiveDef => ({ id, text, goal, ...o });
const stage = (id: string, journal: string, objectives: ObjectiveDef[], o: Partial<QuestStageDef> = {}): QuestStageDef => ({ id, journal, objectives, ...o });
const area = (x: number, z: number, radius: number, o: { minY?: number; maxY?: number; driving?: boolean } = {}): ObjectiveDef["goal"] => ({ kind: "area", x: m(x), z: m(z), radius: m(radius), ...o });
const scrap = (n: number): StoryEffect => ({ kind: "give", item: "scrap", n });
const next = (quest: string): StoryEffect => ({ kind: "startQuest", quest });
const skin = (cosmetic: string): StoryEffect => ({ kind: "giveCosmetic", cosmetic });
/** A trial finished at all (an hour is "at all"), or under a time. */
const trial = (id: string, underTicks = 3600 * 60): ObjectiveDef["goal"] => ({ kind: "trial", trial: id, underTicks });


export function ch1QuestDefs(ctx: Ch1QuestContext): QuestDef[] {
  const coast = road(ctx, "coast-road");
  // Past the roadblock: the Coast Road 55 m on toward the Motor Pool.
  const past = { x: coast.xs[44]! / 1000, z: coast.zs[44]! / 1000 };
  const wallPad = byId(ctx.traversal.pads, "pad-blast-gate");
  const gantry = byId(ctx.traversal.decks, "gantry-landing");
  const T = CH1_TRIAL_IDS;
  const MD = CH1_TRIAL_MEDALS;
  const shallows = ctx.piers ? ch1FishingDefs({ piers: ctx.piers }).shoals.find((x) => x.id === "pier-shallows")! : null;
  return [
    /* ---------------------------------------------------------------- the main chain */
    {
      id: Q.arrival,
      title: "Out of the ice",
      giver: null,
      main: true,
      auto: true,
      summary: "Ten thousand winters in the ice, and I wake up at Thaw Cove. The island's beacon is dark and the family is scattered.",
      done: "Drift pointed the way north: Juniper is holding out at the Motor Pool.",
      stages: [
        stage("staff", "My staff is still stuck in the ice.", [obj("staff", "Pull your staff from the ice", { kind: "talk", npc: "pod" })]),
        stage("climb", "Pema got through on the radio: don't go to the rocket, find the family first. Climb high and look around.", [
          // The tower's top (its signal fragment is there too).
          obj("climb", "Climb the lifeguard tower for a look", area(318, 390.65, 2.5, { minY: m(3.5) })),
        ]),
        stage("boardwalk", "Ice golems on the boardwalk. They woke when the beacon went dark.", [
          obj("boardwalk", "Clear the golems off the boardwalk", { kind: "encounter", encounter: "crash-beach-boardwalk" }),
        ]),
        stage("drift", "Drift is fishing off the cove pier. He'll know where the others went.", [obj("drift", "Find Drift on the cove pier", { kind: "talk", npc: "drift" })]),
      ],
      rewards: [scrap(20), next(Q.wheels)],
    },
    {
      id: Q.wheels,
      title: "Wheels",
      giver: "drift",
      main: true,
      summary: "Juniper is at the Motor Pool up the Coast Road. Take a car; there's a roadblock on the way.",
      done: "Juniper sent me up Signal Hill: Pema is reading the relay at the mast.",
      stages: [
        stage("roadblock", "The golems have blocked the Coast Road. Clear them or drive on past.", [
          obj(
            "roadblock",
            "Get past the Coast Road roadblock",
            // The compass points at the roadblock (the any's first part).
            { kind: "any", of: [{ kind: "encounter", encounter: "coast-road-roadblock" }, area(past.x, past.z, 15), area(320, 40, 60)] },
          ),
        ]),
        stage("juniper", "Through. Now the Motor Pool, and Juniper.", [obj("juniper", "Find Juniper at the Motor Pool", { kind: "talk", npc: "juniper" })]),
      ],
      rewards: [scrap(25), next(Q.signal)],
    },
    {
      id: Q.signal,
      title: "A signal in the wreckage",
      giver: "juniper",
      main: true,
      summary: "The relay on Signal Hill is sending power somewhere. Pema is up the mast reading it.",
      done: "Pema explained the relay. Boulder has a safehouse at the Crew Quarters.",
      stages: [
        stage("summit", "West up the switchbacks to the summit.", [obj("summit", "Head up Signal Hill", area(-240, -20, 35, { minY: m(55) }))]),
        stage("pema", "Pema is on the mast's second ring: the lift, then the ladder.", [obj("pema", "Ride the lift and climb the mast to Pema", { kind: "talk", npc: "pema" })]),
        stage("down", "The relay feeds the Frostwarden's armour. The feed lever is at the mast's top. The zipline goes down to the Crew Quarters.", [
          obj("zipline", "Ride the zipline down to the Crew Quarters", area(40, -20, 65), { target: { x: m(-4), y: m(13.5), z: m(-25) } }),
          obj("relay", "Cut the relay feed at the mast's top (weakens the Frostwarden)", { kind: "flag", flag: CH1_FLAGS.relayCut }, { optional: true, target: { x: m(-245), y: m(93), z: m(-10) } }),
        ]),
      ],
      rewards: [scrap(30), next(Q.safehouse)],
    },
    {
      id: Q.safehouse,
      title: "Safehouse",
      giver: "pema",
      main: true,
      summary: "Boulder keeps a safehouse at the Crew Quarters, by the beacon.",
      done: "Boulder worked it out: the Frostwarden draws on two feeds, the relay and the Pump Station's pipeline.",
      stages: [
        stage("boulder", "Find Boulder at the safehouse.", [obj("boulder", "Meet Boulder at the safehouse", { kind: "talk", npc: "boulder" })]),
        stage("workbench", "The safehouse has a workbench: scrap makes the staff hit harder.", [
          obj("workbench", "Check the workbench", { kind: "flag", flag: "workbench-used" }, { target: { x: m(CH1_SAFEHOUSE.bench[0]), y: m(CH1_SAFEHOUSE.y), z: m(CH1_SAFEHOUSE.bench[1]) } }),
        ]),
      ],
      rewards: [scrap(20), next(Q.pressure)],
    },
    {
      id: Q.pressure,
      title: "Pressure",
      giver: "boulder",
      main: true,
      summary: "A Bulwark guards the Pump Station, south-west along the pipeline. The pipeline feeds the Frostwarden.",
      done: "The Bulwark is down. Pema has gone ahead to the Blast Gate.",
      stages: [
        stage("crusher", "The Pump Station's Bulwark: break its guard with a heavy, or hit it from behind. The valves vent the pipeline.", [
          obj("crusher", "Take down the Bulwark at the Pump Station", { kind: "boss", encounter: "pump-station-camp", foe: "crusher" }),
          obj("vent", "Turn the three valves to vent the pipeline (weakens the Frostwarden)", { kind: "flag", flag: CH1_FLAGS.vented }, { optional: true, target: { x: m(-150), y: m(19), z: m(-200) } }),
        ]),
      ],
      rewards: [scrap(40), next(Q.gate)],
    },
    {
      id: Q.gate,
      title: "Lights at the gate",
      giver: "boulder",
      main: true,
      summary: "Pema is waiting inside the Blast Gate, at the head of Launch Avenue.",
      done: "Floodlights on, eyes on the dock. The Frostwarden is down there.",
      stages: [
        stage("pema", "Pema is inside the Blast Gate. Two Bulwarks stand guard outside it.", [obj("pema", "Meet Pema inside the Blast Gate", { kind: "talk", npc: "pema" })]),
        stage("floodlights", "The dock is dark. The floodlight lever is on top of the east lookout.", [
          obj("floodlights", "Throw the floodlights on the east lookout", { kind: "flag", flag: CH1_FLAGS.floodlights }, { target: { x: m(18), y: m(28.4), z: m(-240) } }),
        ]),
        stage("wall", "From the east wall you can see the whole Rocket Dock. The jump pad goes up.", [
          obj("wall", "Take the jump pad onto the east wall", { kind: "area", x: wallPad.to.x, z: wallPad.to.z, radius: m(4), minY: wallPad.to.y - m(0.5) }),
        ]),
      ],
      rewards: [scrap(30), next(Q.dockwarden)],
    },
    {
      id: Q.dockwarden,
      title: "The Frostwarden",
      giver: "pema",
      main: true,
      summary: "A giant in a crown of ice holds the Rocket Dock. Watch the wind-ups; hit him while he recovers.",
      done: "The Frostwarden fell. The gantry's lift has power again.",
      stages: [stage("fight", "Down into the Rocket Dock.", [obj("dockwarden", "Defeat the Frostwarden", { kind: "boss", encounter: CH1_DOCKWARDEN_ENCOUNTER })])],
      rewards: [next(Q.beacon)],
    },
    {
      id: Q.beacon,
      title: "The Silent Beacon",
      giver: "pema",
      main: true,
      summary: "The beacon's controls are at the top of the rocket's gantry.",
      done: "The beacon sweeps gold again. Tashi left a message: he's gone to Lantern Market.",
      stages: [
        stage("gantry", "Up the gantry: the lift, or the long way by its ladder.", [
          obj("gantry", "Climb the gantry", area(17.5, -410, 6, { minY: gantry.y - m(1.5) })),
        ]),
        stage("restore", "Restore the beacon at the controls.", [obj("restore", "Restore the beacon", { kind: "talk", npc: "tashi" })]),
      ],
      rewards: [scrap(100), skin(CH1_COSMETICS.beacon), { kind: "completeChapter" }],
    },
    /* ---------------------------------------------------------------- a title's skin */
    {
      id: Q.unplugged,
      title: "Unplugged",
      giver: null,
      hidden: true,
      starts: flagIs(CH1_BOSS_FLAGS.title),
      summary: "The Frostwarden fell with both feeds live.",
      done: "Unplugged.",
      stages: [stage("title", "Unplugged.", [obj("title", "Unplugged", { kind: "flag", flag: CH1_BOSS_FLAGS.title })])],
      rewards: [skin(CH1_COSMETICS.unplugged)],
    },
    /* ---------------------------------------------------------------- side quests */
    {
      id: Q.nineLives,
      title: "Nine Lives",
      giver: "nima",
      summary: "Nima's climbing course through the Container Yard: pads, a ledge, the crane and its zipline.",
      done: "Under 1:20. Nima was impressed, out loud.",
      stages: [
        stage("run", "Start at Nima's marker south of the crane.", [obj("run", "Finish Nine Lives", { kind: "trial", trial: "nine-lives", underTicks: 3600 * 60 })]),
        stage("par", "Now under 1:20.", [obj("par", "Finish Nine Lives in under 1:20", { kind: "trial", trial: "nine-lives", underTicks: CH1_NINE_LIVES_PAR_TICKS })]),
        stage("report", "Tell Nima.", [obj("report", "Tell Nima your time", { kind: "talk", npc: "nima" })]),
      ],
      rewards: [scrap(40), skin(CH1_COSMETICS.nineLives)],
    },
    {
      id: Q.caches,
      title: "Paw prints",
      giver: "momo",
      summary: "Momo hid eight supply tins round the island before the shutdown, a paw on every lid.",
      done: "All eight tins found. Momo's routes are mine now.",
      stages: [
        stage("half", "Momo said to start with the Motor Pool alley.", [obj("half", "Find 4 of Momo's caches", { kind: "item", item: "caches", min: 4 }, { target: null })]),
        stage("all", "Four down. The high ones are worth the climb.", [obj("all", "Find all 8 of Momo's caches", { kind: "item", item: "caches", min: 8 }, { target: null })]),
        stage("report", "Tell Momo.", [obj("report", "Tell Momo", { kind: "talk", npc: "momo" })]),
      ],
      rewards: [scrap(40), skin(CH1_COSMETICS.paw)],
    },
    {
      id: Q.yard,
      title: "Yard clear",
      giver: "flint",
      summary: "Flint wants the Container Yard back: its camp cleared and the Frosttusk stopped.",
      done: "The yard is quiet. Flint unlocked the staff's top tier at the workbench.",
      stages: [
        stage("camp", "Golems hold the yard's west end.", [obj("camp", "Clear the Container Yard camp", { kind: "encounter", encounter: "container-yard-camp" })]),
        stage("haulback", "The Frosttusk is out on the south apron. When it overheats, hit it with everything.", [
          obj("haulback", "Take down the Frosttusk", { kind: "boss", encounter: CH1_HAULBACK_ENCOUNTER }),
        ]),
        stage("report", "Tell Flint.", [obj("report", "Tell Flint the yard is clear", { kind: "talk", npc: "flint" })]),
      ],
      rewards: [scrap(30), { kind: "unlockUpgrade", unlock: "staff-3" }, skin(CH1_COSMETICS.yard)],
    },
    {
      id: Q.fragments,
      title: "What the beacon said",
      giver: "boulder",
      summary: "Boulder wants the cyan signal fragments: high on masts, roofs and the tops of things.",
      done: "All 24 decoded. The ice was never stealing our heat. It was keeping the core cold.",
      stages: [
        stage("eight", "Bring Boulder fragments.", [obj("eight", "Find 8 signal fragments", { kind: "item", item: "fragments", min: 8 }, { target: null })]),
        stage("tell8", "Eight. Boulder can start decoding.", [obj("tell8", "Bring Boulder 8 fragments", { kind: "talk", npc: "boulder" })]),
        stage("sixteen", "The beacon was counting the crew. More.", [obj("sixteen", "Find 16 signal fragments", { kind: "item", item: "fragments", min: 16 }, { target: null })]),
        stage("tell16", "Sixteen.", [obj("tell16", "Bring Boulder 16 fragments", { kind: "talk", npc: "boulder" })]),
        stage("all", "Someone sent the second signal from below Lantern Market. The rest of it.", [obj("all", "Find all 24 signal fragments", { kind: "item", item: "fragments", min: 24 }, { target: null })]),
        stage("tell24", "All of them.", [obj("tell24", "Bring Boulder all 24 fragments", { kind: "talk", npc: "boulder" })]),
      ],
      rewards: [scrap(40), skin(CH1_COSMETICS.signal)],
    },
    {
      id: Q.trials,
      title: "Juniper's trials",
      giver: "juniper",
      summary: "Juniper set three courses for the Motor Pool's cars: the Coast Road, the Pipeline and the Signal Hill climb.",
      done: "Three golds. Juniper painted a racing stripe on my staff.",
      stages: [
        stage("run", "Stop in a course's start ring at the wheel and press Interact. Get out, or leave the road, and the clock starts over.", [
          obj("coast", "Finish the Coast Road sprint", trial(T.coast)),
          obj("pipeline", "Finish the Pipeline run in an SUV or a pickup", trial(T.pipeline)),
          obj("hill", "Finish the Signal Hill climb", trial(T.hill)),
        ]),
        stage("gold", "All three done. Now Juniper wants golds.", [
          obj("coast-gold", `Gold on the Coast Road sprint (${clock(MD["coast-sprint"].gold)})`, trial(T.coast, MD["coast-sprint"].gold)),
          obj("pipeline-gold", `Gold on the Pipeline run (${clock(MD["pipeline-run"].gold)})`, trial(T.pipeline, MD["pipeline-run"].gold)),
          obj("hill-gold", `Gold on the Signal Hill climb (${clock(MD["signal-hill-climb"].gold)})`, trial(T.hill, MD["signal-hill-climb"].gold)),
        ]),
        stage("report", "Tell Juniper.", [obj("report", "Tell Juniper about the golds", { kind: "talk", npc: "juniper" })]),
      ],
      rewards: [scrap(50), skin(CH1_COSMETICS.racing)],
    },
    {
      id: Q.fishing,
      title: "Gone fishing",
      giver: "drift",
      summary: "Drift lent me his spare rod. Six kinds of fish in these waters, he says, and he's caught them all.",
      done: "All six in the log. Drift gave me his Gold Fin wrap.",
      stages: [
        stage("first", "Cast where the water ripples, off the pier or from a boat. When it bites, hook it; hold to reel, let go when the line's tight.", [
          obj("first", "Catch a fish", { kind: "tally", tally: "species", min: 1 }, { target: shallows ? { x: shallows.x, y: 0, z: shallows.z } : null }),
        ]),
        stage("all", "Some only bite far out: the reef, the sea stacks, the sea caves. Take the boat.", [
          obj("all", "Catch all 6 kinds of fish", { kind: "tally", tally: "species", min: 6 }, { target: null }),
        ]),
        stage("report", "Tell Drift.", [obj("report", "Show Drift the catch log", { kind: "talk", npc: "drift" })]),
      ],
      rewards: [scrap(40), skin(CH1_COSMETICS.goldFin)],
    },
    {
      id: Q.network,
      title: "The beacon network",
      giver: "pema",
      summary: "Pema wants every beacon on the island lit: six of them, all on one network.",
      done: "All six beacons lit and talking. Pema packed me an extra flask.",
      stages: [
        stage("light", "Each beacon I light is a place to rest and travel to.", [obj("light", "Light all 6 beacons", { kind: "tally", tally: "beacons", min: 6 })]),
        stage("report", "Tell Pema.", [obj("report", "Tell Pema the network is up", { kind: "talk", npc: "pema" })]),
      ],
      rewards: [
        { kind: "give", item: "maxFlasks", n: 1 },
        { kind: "give", item: "flasks", n: 1 },
        scrap(30),
        { kind: "message", text: "Pema's flask: one more flask." },
      ],
    },
    {
      id: Q.outposts,
      title: "Flags over the island",
      giver: "pema",
      summary: "The Deep Freeze holds five quiet corners of the island. Pema wants the crew's flag flying over every one.",
      done: "All five flags up. From the network, Pema can see the whole island again.",
      stages: [
        stage("raise", "Clear an outpost, then raise the crew flag over it. Lighthouse yard, the sea stacks, West Bay, the airstrip fence, the back road.", [
          obj("raise", "Raise the crew flag over all 5 outposts", { kind: "tally", tally: "outposts", min: 5 }),
        ]),
        stage("report", "Tell Pema.", [obj("report", "Tell Pema the flags are up", { kind: "talk", npc: "pema" })]),
      ],
      rewards: [scrap(50), skin(CH1_COSMETICS.crew)],
    },
    {
      id: Q.goldenTin,
      title: "The golden tin",
      giver: null,
      hidden: true,
      starts: flagIs(CH1_UNDERCROFT_FLAGS.tin),
      summary: "Momo's golden tin, under the plaza.",
      done: "The golden tin.",
      stages: [stage("tin", "The golden tin.", [obj("tin", "The golden tin", { kind: "flag", flag: CH1_UNDERCROFT_FLAGS.tin })])],
      rewards: [skin(CH1_COSMETICS.goldenPaw)],
    },
  ];
}
