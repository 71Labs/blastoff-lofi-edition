/**
 * Chapter 1, "The Silent Beacon": its bosses' arenas (campaign/bosses.ts fights them; the
 * encounters that hold them are in chapters/ch1/encounters.ts). In metres, x east and -z north.
 *
 *   Rocket Dock    the Frostwarden's: the sunken bay (34 x 34 m, 4 m under the plaza, floor at
 *                  21 m) from (-17, -347) to (17, -313). Standing on its floor (1.5 m in from its
 *                  edges) wakes him; two seals (12 m wide, 6 m over the floor) close across the
 *                  foot of the south and north ramps while the fight is on, and the dock's jump pad
 *                  is dead. Vents: phase 1 four circles between the cover, phase 2 six in a new
 *                  layout (40% wider while the pipeline is live).
 *   Yard apron     the Frosttusk's: the Container Yard's south apron between the west and east
 *                  stacks, (44, 241.5) to (74, 265), the shed in its south. Container drop sites on
 *                  a 3 m grid over it (2.6 m boxes, 2.6 m high), those clear of the shed, the
 *                  lamps and the stacks.
 *
 * Feeds (soft gating): the relay feed is cut at the top of Signal Hill's relay mast (a held
 * lever: "relay-cut"); the pipeline is vented at the Pump Station ("pipeline-vented").
 */
import type { ArenaDef } from "../../encounters";
import type { BossDefs } from "../../bosses";

const m = (metres: number): number => Math.round(metres * 1000);
const rect = (minX: number, maxX: number, minZ: number, maxZ: number) => ({ minX: m(minX), maxX: m(maxX), minZ: m(minZ), maxZ: m(maxZ) });

export const CH1_BOSS_FLAGS = {
  relayCut: "relay-cut",
  dockwarden: "dockwarden-defeated",
  title: "title-unplugged",
  haulback: "haulback-defeated",
} as const;

/** The Rocket Dock's floor (mm). */
export const CH1_DOCK_FLOOR = m(21);

/** The Frostwarden's arena: the dock's floor; sealed. */
export const CH1_DOCK_ARENA: ArenaDef = {
  area: rect(-17, 17, -347, -313),
  wake: rect(-15.5, 15.5, -345.5, -314.5),
  wakeMaxY: CH1_DOCK_FLOOR + m(1.5),
  sealed: true,
};

/** The Frosttusk's arena: the yard's south apron; a soft leash (the encounter's). */
export const CH1_YARD_ARENA: ArenaDef = {
  area: rect(44, 74, 241.5, 265),
  wake: rect(45, 73, 242.5, 264),
  wakeMaxY: m(1000),
  sealed: false,
};

export const CH1_DOCKWARDEN_ENCOUNTER = "rocket-dock-guardian";
export const CH1_HAULBACK_ENCOUNTER = "container-yard-haulback";

/** Drop sites on a 3 m grid over the apron (resolveBosses keeps the clear ones). */
function yardSites(): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  for (let z = 244; z <= 262; z += 3) for (let x = 47; x <= 71; x += 3) out.push({ x: m(x), z: m(z) });
  return out;
}

export function ch1BossDefs(pipelineVented: string): BossDefs {
  const pt = (x: number, z: number) => ({ x: m(x), z: m(z) });
  return {
    siteSizeMilli: m(2.6),
    siteHeightMilli: m(2.6),
    arenas: [
      {
        encounter: CH1_HAULBACK_ENCOUNTER,
        seals: [],
        sites: yardSites(),
        vents: [],
        defeatedFlag: CH1_BOSS_FLAGS.haulback,
      },
      {
        encounter: CH1_DOCKWARDEN_ENCOUNTER,
        seals: [
          { id: "seal-dock-south", area: rect(-6, 6, -312.6, -311.4), yMax: CH1_DOCK_FLOOR + m(6) },
          { id: "seal-dock-north", area: rect(-6, 6, -348.6, -347.4), yMax: CH1_DOCK_FLOOR + m(6) },
        ],
        sites: [],
        vents: [
          [pt(-7, -321), pt(7, -321), pt(-6, -339), pt(6, -339)],
          [pt(0, -318), pt(-12.5, -327), pt(12.5, -327), pt(-12, -342), pt(12, -342), pt(0, -336)],
        ],
        defeatedFlag: CH1_BOSS_FLAGS.dockwarden,
        titleFlag: CH1_BOSS_FLAGS.title,
        armourFeed: CH1_BOSS_FLAGS.relayCut,
        ventFeed: pipelineVented,
      },
    ],
  };
}
