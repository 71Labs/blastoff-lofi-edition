/**
 * Chapter 1, "The Silent Beacon": the foes' camps and road patrols (campaign/encounters.ts runs
 * them; foes.ts fights them). In metres, x east and -z north. Eight camps:
 *
 *   crash-beach-boardwalk   2 sentries by the cove huts, east of the cracked ice (one walks
 *                           to the water and back): the first fight, 40 m from the start.
 *   coast-road-roadblock    3 sentries across the Coast Road north of Thaw Cove (two either side
 *                           of the carriageway facing south, one behind).
 *   motor-pool-yard         3 sentries and 2 drones in the fuel yard by the pumps (barrels close by).
 *   signal-hill-nest        3 drones over the summit road's last switchback, below the relay mast.
 *   crew-quarters-raid      3 sentries at the backyard gate behind house 3, only once you hold the
 *                           Motor Pool key (they came for it).
 *   pump-station-camp       a Bulwark (the first elite), 2 sentries (one patrolling the yard's east
 *                           side) and a drone by the tanks.
 *   blast-gate-guard        2 Bulwarks either side of Launch Avenue before the Blast Gate, facing
 *                           south down it, a sentry walking between them and a drone.
 *   container-yard-camp     3 sentries in the yard's west end, by the tower and the barrels.
 *
 * Two bosses (campaign/bosses.ts; their arenas in chapters/ch1/bosses.ts), appended after the
 * patrols (so every other foe keeps its index):
 *
 *   container-yard-haulback  the Frosttusk on the yard's south apron with two yard hands
 *                            (sentries): part of Flint's yard clear with the camp.
 *   rocket-dock-guardian     the Frostwarden on the Rocket Dock's floor, facing the south ramp.
 *
 * Five rogue outposts after those (chapters/ch1/outposts.ts, kind "outpost": cleared, their crew
 * flags go up): Lighthouse yard, the sea stacks, West Bay, the airstrip fence, the back road.
 *
 * Six road patrols, each a pair of sentries walking a stretch of road and back: Launch Avenue
 * (Crew Quarters to the Blast Gate), the Pipeline Road (Motor Pool to Crew Quarters), the Coast
 * Road east, the lighthouse spur, the pipeline track in the west, the beach track.
 *
 * Every post and patrol point stands on footing a body can walk to from the start (the nav grid
 * finds a way), at least 25 m from every beacon (so resting is never a fight); drones hover 5 m
 * over theirs (test/campaign-combat.test.ts checks it).
 */
import { aimToward } from "../../../open-world/imath";
import type { EncounterDef, FoeSpawnDef } from "../../encounters";
import { hasItem } from "../../interactables";
import type { Road } from "../../roads";
import { CH1_DOCK_ARENA, CH1_DOCKWARDEN_ENCOUNTER, CH1_HAULBACK_ENCOUNTER, CH1_YARD_ARENA } from "./bosses";
import { CH1_MOTOR_POOL_KEY } from "./interactables";
import { outpostEncounters } from "./outposts";

const m = (metres: number): number => Math.round(metres * 1000);

export interface Ch1EncounterContext {
  roads: readonly Road[];
  standY: (x: number, z: number) => number;
}

type XZ = { x: number; z: number };
const at = (x: number, z: number): XZ => ({ x: m(x), z: m(z) });
const facing = (from: XZ, to: XZ): number => aimToward(to.x - from.x, to.z - from.z);

function sentry(x: number, z: number, look: XZ, patrol?: XZ[]): FoeSpawnDef {
  const p = at(x, z);
  const s: FoeSpawnDef = { kind: "sentry", x: p.x, z: p.z, yaw: facing(p, look) };
  if (patrol) s.patrol = patrol;
  return s;
}

function crusher(x: number, z: number, look: XZ): FoeSpawnDef {
  const p = at(x, z);
  return { kind: "crusher", x: p.x, z: p.z, yaw: facing(p, look) };
}

function drone(x: number, z: number, look: XZ): FoeSpawnDef {
  const p = at(x, z);
  return { kind: "drone", x: p.x, z: p.z, yaw: facing(p, look) };
}

function camp(id: string, name: string, district: string, x: number, z: number, radius: number, activate: number, leash: number, reward: number, spawns: FoeSpawnDef[], extra: Partial<EncounterDef> = {}): EncounterDef {
  return { id, name, kind: "camp", district, x: m(x), z: m(z), radius: m(radius), activateRadius: m(activate), leashRadius: m(leash), spawns, reward, ...extra };
}

function road(ctx: Ch1EncounterContext, id: string): Road {
  const r = ctx.roads.find((x) => x.id === id);
  if (!r) throw new Error(`chapter 1 encounters: no road ${id}`);
  return r;
}

/** A road's sample i (mm) and its way along there (toward sample i + 1) as a unit-ish vector (per mille). */
function roadAt(r: Road, i: number): { p: XZ; dx: number; dz: number } {
  const a = Math.max(0, Math.min(r.xs.length - 2, i));
  const dx = r.xs[a + 1]! - r.xs[a]!;
  const dz = r.zs[a + 1]! - r.zs[a]!;
  const len = Math.max(1, Math.round(Math.sqrt(dx * dx + dz * dz)));
  return { p: { x: r.xs[i]!, z: r.zs[i]! }, dx: Math.round((dx * 1000) / len), dz: Math.round((dz * 1000) / len) };
}

const off = (p: XZ, dx: number, dz: number, along: number, side: number): XZ => ({ x: p.x + Math.round((dx * along - dz * side) / 1000), z: p.z + Math.round((dz * along + dx * side) / 1000) });

/** A pair walking road `id` from sample a to sample b and back (one 3 m behind the other). */
function roadPatrol(ctx: Ch1EncounterContext, id: string, name: string, roadId: string, a: number, b: number, reward: number): EncounterDef {
  const r = road(ctx, roadId);
  const A = roadAt(r, a);
  const B = roadAt(r, b);
  const p0 = off(A.p, A.dx, A.dz, 0, 1500);
  const p1 = off(B.p, B.dx, B.dz, 0, 1500);
  const behind = off(A.p, A.dx, A.dz, -3000, -1500);
  const route = [p1, p0];
  const cx = Math.round((p0.x + p1.x) / 2);
  const cz = Math.round((p0.z + p1.z) / 2);
  const half = Math.round(Math.sqrt((p1.x - p0.x) ** 2 + (p1.z - p0.z) ** 2) / 2);
  return {
    id,
    name,
    kind: "patrol",
    district: null,
    x: cx,
    z: cz,
    radius: half + m(8),
    activateRadius: m(6),
    leashRadius: half + m(35),
    spawns: [
      { kind: "sentry", x: p0.x, z: p0.z, yaw: facing(p0, p1), patrol: route },
      { kind: "sentry", x: behind.x, z: behind.z, yaw: facing(behind, p1), patrol: route },
    ],
    reward,
  };
}

export function ch1EncounterDefs(ctx: Ch1EncounterContext): EncounterDef[] {
  const coast = roadAt(road(ctx, "coast-road"), 30);
  const south = { x: coast.p.x - coast.dx * 10, z: coast.p.z - coast.dz * 10 };
  const block = (along: number, side: number): FoeSpawnDef => {
    const p = off(coast.p, coast.dx, coast.dz, along, side);
    return { kind: "sentry", x: p.x, z: p.z, yaw: facing(p, south) };
  };
  return [
    camp("crash-beach-boardwalk", "Thaw Cove boardwalk", "crash-beach", 342, 357, 12, 10, 35, 15, [
      sentry(338, 357, at(304, 346), [at(348, 362), at(338, 357)]),
      sentry(346, 353, at(304, 346)),
    ]),
    {
      ...camp("coast-road-roadblock", "Coast Road roadblock", "crash-beach", 0, 0, 12, 10, 35, 25, [block(0, 3500), block(0, -3500), block(5000, 0)]),
      x: coast.p.x,
      z: coast.p.z,
    },
    camp("motor-pool-yard", "Motor Pool fuel yard", "motor-pool", 290, 30, 18, 12, 45, 50, [
      sentry(292, 22, at(310, 22)),
      sentry(286, 36, at(270, 36), [at(286, 22), at(294, 16), at(286, 36)]),
      sentry(294, 40, at(306, 60)),
      drone(290, 28, at(310, 30)),
      drone(298, 36, at(310, 50)),
    ]),
    camp("signal-hill-nest", "Signal Hill wisp nest", "signal-hill", -205, -25, 14, 12, 40, 40, [
      drone(-203, -31, at(-190, -20)),
      drone(-208, -20, at(-190, -10)),
      drone(-200, -20, at(-190, -20)),
    ]),
    camp(
      "crew-quarters-raid",
      "Crew Quarters raid",
      "crew-quarters",
      50,
      -66,
      12,
      10,
      35,
      30,
      [sentry(52, -64, at(46, -54)), sentry(44, -68, at(46, -54)), sentry(58, -62, at(46, -54))],
      { requires: hasItem(`key:${CH1_MOTOR_POOL_KEY}`) },
    ),
    camp("pump-station-camp", "Pump Station camp", "pump-station", -133, -210, 14, 12, 40, 40, [
      crusher(-134, -208, at(-150, -208)),
      sentry(-130, -217, at(-140, -230)),
      sentry(-138, -214, at(-150, -214), [at(-132, -201), at(-138, -214)]),
      drone(-132, -210, at(-150, -205)),
    ]),
    camp("blast-gate-guard", "Blast Gate guard", "launch-plaza", 0, -224, 14, 12, 38, 60, [
      crusher(-5, -228, at(-5, -200)),
      crusher(5, -228, at(5, -200)),
      sentry(0, -220, at(0, -200), [at(8, -214), at(-8, -214), at(0, -220)]),
      drone(0, -232, at(0, -200)),
    ]),
    camp("container-yard-camp", "Container Yard camp", "container-yard", 22, 252, 14, 10, 35, 30, [
      sentry(12, 246, at(30, 230)),
      sentry(28, 260, at(40, 270)),
      sentry(30, 246, at(40, 230), [at(36, 262), at(30, 246)]),
    ]),
    roadPatrol(ctx, "patrol-launch-avenue", "Launch Avenue patrol", "launch-avenue", 85, 100, 10),
    roadPatrol(ctx, "patrol-pipeline-road", "Pipeline Road patrol", "pipeline-road", 22, 36, 10),
    roadPatrol(ctx, "patrol-coast-road", "Coast Road patrol", "coast-road", 100, 118, 10),
    roadPatrol(ctx, "patrol-lighthouse-spur", "Lighthouse spur patrol", "lighthouse-spur", 6, 22, 10),
    roadPatrol(ctx, "patrol-pipeline-track", "Pipeline track patrol", "pipeline-track", 40, 56, 10),
    roadPatrol(ctx, "patrol-beach-track", "Beach track patrol", "beach-track", 40, 58, 10),
    {
      ...camp(CH1_HAULBACK_ENCOUNTER, "Frosttusk", "container-yard", 59, 253, 14, 12, 40, 80, [
        { kind: "haulback", x: m(59), z: m(249), yaw: facing(at(59, 249), at(59, 230)) },
        sentry(50, 245, at(50, 230)),
        sentry(68, 245, at(68, 230)),
      ]),
      kind: "boss",
      arena: CH1_YARD_ARENA,
    },
    {
      ...camp(CH1_DOCKWARDEN_ENCOUNTER, "The Frostwarden", "launch-plaza", 0, -330, 17, 16, 60, 150, [{ kind: "dockwarden", x: 0, z: m(-342), yaw: facing(at(0, -342), at(0, -313)) }]),
      kind: "boss",
      arena: CH1_DOCK_ARENA,
    },
    // The five outposts (outposts.ts), after everything else.
    ...outpostEncounters(),
  ];
}
