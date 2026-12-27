/**
 * Chapter 1, "The Silent Beacon": the crew and the other talk points (campaign/npcs.ts runs
 * them). In metres, x east and -z north; a spot on a deck takes the deck's height from the
 * placed traversal (so a moved mast takes Pema with it). Lofi is the player.
 *
 *   Pema        Signal Hill: the relay mast's second ring (82 m up, the zipline hub), then the
 *               Crew Quarters safehouse (from "Safehouse"), then inside the Blast Gate (from
 *               "Lights at the gate"), then the safehouse again once the beacon is restored.
 *   Flint      the Container Yard's east lane; the safehouse once his yard is clear.
 *   Juniper       the Motor Pool, by the beacon and the cars.
 *   Nima      by his "Nine Lives" marker south of the crane.
 *   Momo  the Crew Quarters market stalls (his caches are everywhere else).
 *   Boulder      the safehouse at the Crew Quarters (east of house 12, by the beacon).
 *   Drift    on Meltwater Cove's pier, fishing off its north side.
 *   Tashi        a recorded message at the beacon controls on the gantry's top (once the
 *               Frostwarden has fallen): no body.
 *   the pod     the cracked ice at Thaw Cove, where the staff is (gone once taken).
 *   workbench   the safehouse's workbench: Interact opens it (no conversation).
 *
 * Every spot stands on footing a body reaches, clear of solids, roads, the traversal's points,
 * the beacons, the vehicles' spots and every interactable (test/campaign-quests.test.ts).
 */
import { aimToward } from "../../../open-world/imath";
import { flagIs, questAt } from "../../interactables";
import type { NpcDef, NpcSpotDef } from "../../npcs";
import type { Traversal } from "../../traversal";
import type { Pier } from "../../world";
import { CH1_BEACON_FLAG, CH1_QUEST_IDS as Q, CH1_SAFEHOUSE, CH1_STAFF_FLAG } from "./story-ids";

export { CH1_BEACON_FLAG, CH1_SAFEHOUSE, CH1_STAFF_FLAG } from "./story-ids";

const m = (metres: number): number => Math.round(metres * 1000);

export interface Ch1NpcContext {
  traversal: Traversal;
  piers: readonly Pier[];
}


function byId<X extends { id: string }>(list: readonly X[], id: string): X {
  const x = list.find((e) => e.id === id);
  if (!x) throw new Error(`chapter 1 npcs: no ${id}`);
  return x;
}

/** A spot at (x, z) metres facing (fx, fz) metres, on the ground (or y mm). */
function spot(label: string, x: number, z: number, fx: number, fz: number, y?: number): NpcSpotDef {
  const s: NpcSpotDef = { x: m(x), z: m(z), yaw: aimToward(m(fx - x), m(fz - z)), label };
  if (y !== undefined) s.y = y;
  return s;
}


export function ch1NpcDefs(ctx: Ch1NpcContext): NpcDef[] {
  const ring = byId(ctx.traversal.decks, "mast-ring-2-n");
  const gantryLanding = byId(ctx.traversal.decks, "gantry-landing");
  const pier = byId(ctx.piers, "cove-pier");
  // Drift a third of the way out along the pier, on its line.
  const px = (pier.a.x + Math.round(((pier.b.x - pier.a.x) * 35) / 100)) / 1000;
  const pz = (pier.a.z + Math.round(((pier.b.z - pier.a.z) * 35) / 100)) / 1000;
  const along = { x: (pier.b.x - pier.a.x) / 1000, z: (pier.b.z - pier.a.z) / 1000 };
  const safe = (who: "boulder" | "pema" | "flint", label = "The safehouse, Crew Quarters"): NpcSpotDef => spot(label, CH1_SAFEHOUSE[who][0], CH1_SAFEHOUSE[who][1], 20, -8);
  return [
    {
      id: "pod",
      kind: "prop",
      characterId: null,
      name: "Cracked ice",
      role: "Where you came down, and your staff with you.",
      district: "crash-beach",
      home: spot("The cracked ice, Thaw Cove", 307.6, 367, 312, 368),
      prompt: "Take your staff",
      present: flagIs(CH1_STAFF_FLAG, false),
      talkRadius: m(2.4),
    },
    {
      id: "drift",
      kind: "crew",
      characterId: "drift",
      name: "Drift",
      role: "Fishing off the cove pier, keeping an eye on the ice.",
      district: "crash-beach",
      home: spot("Meltwater Cove pier", px, pz, px + along.z, pz - along.x, pier.a.y),
    },
    {
      id: "juniper",
      kind: "crew",
      characterId: "juniper",
      name: "Juniper",
      role: "Keeps the Motor Pool's cars running and sets its driving trials.",
      district: "motor-pool",
      home: spot("Motor Pool, by the beacon", 312, 66, 321, 66),
    },
    {
      id: "pema",
      kind: "crew",
      characterId: "pema",
      name: "Pema",
      role: "Reads the signals and keeps the beacon network.",
      district: "signal-hill",
      home: spot("Relay mast, second ring", -249.3, -13.8, -246, -12.4, ring.y),
      spots: [
        { ...safe("pema"), when: questAt(Q.safehouse, 1) },
        { ...spot("Inside the Blast Gate", -7.5, -253, 0, -244), when: questAt(Q.gate, 1) },
        { ...safe("pema"), when: questAt(Q.beacon, 3) },
      ],
    },
    {
      id: "boulder",
      kind: "crew",
      characterId: "boulder",
      name: "Boulder",
      role: "Decodes the beacon's signal from the fragments you bring him.",
      district: "crew-quarters",
      home: safe("boulder"),
    },
    {
      id: "workbench",
      kind: "prop",
      characterId: null,
      name: "Workbench",
      role: "Scrap in, a better staff out.",
      district: "crew-quarters",
      home: spot("The safehouse, Crew Quarters", CH1_SAFEHOUSE.bench[0], CH1_SAFEHOUSE.bench[1], 10, -12.6),
      prompt: "Use workbench",
      use: [{ kind: "openWorkbench" }],
    },
    {
      id: "momo",
      kind: "crew",
      characterId: "momo",
      name: "Momo",
      role: "Knows the island's forgotten routes, and where he hid his supply tins.",
      district: "crew-quarters",
      home: spot("Crew Quarters market", 62, -29.4, 62, -33),
    },
    {
      id: "flint",
      kind: "crew",
      characterId: "flint",
      name: "Flint",
      role: "Watches over the Container Yard.",
      district: "container-yard",
      home: spot("Container Yard, east lane", 108, 188.5, 100, 188.5),
      spots: [{ ...safe("flint"), when: { kind: "questDone", quest: Q.yard } }],
    },
    {
      id: "nima",
      kind: "crew",
      characterId: "nima",
      name: "Nima",
      role: "Sets the Nine Lives climbing course.",
      district: "container-yard",
      home: spot("By the Nine Lives marker", 86, 247, 82, 250),
    },
    {
      id: "tashi",
      kind: "recording",
      characterId: "tashi",
      name: "Tashi",
      role: "Left a message at the beacon controls.",
      district: "launch-plaza",
      // Clear of the gantry ladder's head (east), Momo's tin (west) and the lift's landing (south).
      home: spot("Beacon controls, the gantry's top", 18, -410.6, 0, -410, gantryLanding.y),
      talkRadius: m(1.8),
      prompt: "Restore the beacon",
      prompts: [{ when: flagIs(CH1_BEACON_FLAG), prompt: "Play Tashi's message" }],
      present: questAt(Q.beacon, 2),
    },
  ];
}
