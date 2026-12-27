/**
 * Chapter 1, "The Silent Beacon": Drift's fishing (campaign/fishing.ts runs it). Casting needs
 * his spare rod (the "fishing-rod" flag his offer sets). Six shoals, two a cast reaches from the
 * cove pier and four out on the water by boat (Meltwater Cove's boat is moored by the pier; the
 * sea-cave boat waits in the north-west coves; all the water between is one sea), and six species.
 * In metres, x east and -z north; the pier's two follow the pier.
 *
 *   pier-shallows  off the pier's north side, 60% of the way out (Drift's side)   perch, snapper
 *   pier-end       7 m past the pier's end                                          snapper, perch, mackerel
 *   cove-mouth     where Meltwater Cove opens to the sea                              mackerel, perch, snapper
 *   east-reef      off the Motor Pool's shore                                       mackerel, eel, tuna
 *   sea-stacks     among the north-east sea stacks, under the lighthouse            eel, grouper, tuna
 *   sea-caves      in the north-west sea-cave coves                                 grouper, eel, tuna
 *
 * The species run from easy (the perch never runs) to the Sunfin sturgeon (long runs, out at the far
 * shoals only, and rare there).
 */
import { flagIs } from "../../interactables";
import type { FishSpeciesDef, FishingDefs, ShoalDef } from "../../fishing";
import type { Pier } from "../../world";
import { CH1_FISHING_FLAG } from "./story-ids";

export { CH1_FISHING_FLAG } from "./story-ids";

const m = (metres: number): number => Math.round(metres * 1000);

export interface Ch1FishingContext {
  piers: readonly Pier[];
}

export const CH1_SPECIES: readonly FishSpeciesDef[] = [
  { id: "lagoon-perch", name: "Cove char", blurb: "Small, striped and curious. Drift swears they follow the boat home.", reel: 12, period: 240, runTicks: 0, pull: 0, take: 0, scrap: 10 },
  { id: "pier-snapper", name: "Pier icefish", blurb: "Lives under the boards. Bites anything shiny, including Drift's buttons.", reel: 10, period: 150, runTicks: 30, pull: 7, take: 3, scrap: 12 },
  { id: "silver-mackerel", name: "Silver grayling", blurb: "Fast and flashy. Never stops running for long.", reel: 12, period: 80, runTicks: 20, pull: 9, take: 4, scrap: 15 },
  { id: "cave-grouper", name: "Cave sculpin", blurb: "Big, slow and stubborn. Lives where the cliffs meet the sea.", reel: 8, period: 200, runTicks: 60, pull: 9, take: 3, scrap: 20 },
  { id: "lighthouse-eel", name: "Lighthouse eel", blurb: "Glows a little at night. Twists like a cable when it's hooked.", reel: 9, period: 70, runTicks: 25, pull: 10, take: 3, scrap: 20 },
  { id: "sunfin-tuna", name: "Sunfin sturgeon", blurb: "Gold along the fins and rare as a quiet day. The one Drift still talks about.", reel: 8, period: 140, runTicks: 55, pull: 10, take: 3, scrap: 30 },
];

function byId<X extends { id: string }>(list: readonly X[], id: string): X {
  const x = list.find((e) => e.id === id);
  if (!x) throw new Error(`chapter 1 fishing: no ${id}`);
  return x;
}

const shoal = (id: string, name: string, district: string | null, x: number, z: number, from: ShoalDef["from"], fish: [string, number][], radius = 12): ShoalDef => ({
  id,
  name,
  district,
  x,
  z,
  radius: m(radius),
  from,
  fish: fish.map(([species, weight]) => ({ species, weight })),
});

export function ch1FishingDefs(ctx: Ch1FishingContext): FishingDefs {
  const pier = byId(ctx.piers, "cove-pier");
  const dx = pier.b.x - pier.a.x;
  const dz = pier.b.z - pier.a.z;
  const len = Math.sqrt(dx * dx + dz * dz);
  // Along the pier, and its north side's normal (+x, -z here).
  const ux = dx / len;
  const uz = dz / len;
  const at = (t: number, along: number, out: number): [number, number] => [Math.round(pier.a.x + dx * t + ux * along + uz * out), Math.round(pier.a.z + dz * t + uz * along - ux * out)];
  const [nx, nz] = at(0.6, 0, m(6));
  const [ex, ez] = at(1, m(7), 0);
  return {
    species: CH1_SPECIES.map((s) => ({ ...s })),
    shoals: [
      shoal("pier-shallows", "Pier shallows", "crash-beach", nx, nz, "pier", [
        ["lagoon-perch", 60],
        ["pier-snapper", 40],
      ], 8),
      shoal("pier-end", "The pier's end", "crash-beach", ex, ez, "pier", [
        ["pier-snapper", 50],
        ["lagoon-perch", 30],
        ["silver-mackerel", 20],
      ], 8),
      shoal("cove-mouth", "Meltwater Cove mouth", "crash-beach", m(400), m(420), "boat", [
        ["silver-mackerel", 50],
        ["lagoon-perch", 30],
        ["pier-snapper", 20],
      ]),
      shoal("east-reef", "Motor Pool reef", "motor-pool", m(445), m(40), "boat", [
        ["silver-mackerel", 45],
        ["lighthouse-eel", 35],
        ["sunfin-tuna", 20],
      ]),
      shoal("sea-stacks", "The sea stacks", "lighthouse", m(385), m(-345), "boat", [
        ["lighthouse-eel", 50],
        ["cave-grouper", 30],
        ["sunfin-tuna", 20],
      ]),
      shoal("sea-caves", "Sea-cave coves", null, m(-330), m(-395), "boat", [
        ["cave-grouper", 60],
        ["lighthouse-eel", 25],
        ["sunfin-tuna", 15],
      ]),
    ],
    requires: flagIs(CH1_FISHING_FLAG),
  };
}
