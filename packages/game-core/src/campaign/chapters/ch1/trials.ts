/**
 * Chapter 1, "The Silent Beacon": trials. Nima's "Nine Lives" runs through the Container Yard
 * and down to Thaw Cove: nine checkpoints and the finish, placed on the yard's traversal
 * (campaign/trials.ts: start by Interact at the marker, the rings in order, the clock stops at
 * the finish; more than 60 m off the course's line, or a drop that does nothing else, resets it).
 *
 *   start        the open ground south of the crane, between the shed and the stacks
 *   1  Pad       the jump pad by the north stacks (pad-containers-2) ...
 *   2  Landing   ... onto the high stack it throws you to
 *   3  Ledge     down, south along the lane, and hang from the low stack's yellow edge
 *                (ledge-containers-2) near its west end
 *   4  Ledge top shimmy east and climb up onto its top
 *   5  Pad       off the stack, west to the other jump pad (pad-containers-1) ...
 *   6  Landing   ... onto its stack
 *   7  Crane     north up the lane to the foot of the crane's ladder
 *   8  Cab       climb to the cab deck, 40 m up
 *   9  Line      ride the zipline toward Thaw Cove: a ring halfway down it
 *   finish       the zipline's end on the beach
 *
 * Built from the placed traversal (so moving a pad or the crane moves the course with it), mm.
 *
 * Juniper's three driving trials (campaign/trials.ts `drive`: Interact at the wheel, stopped in the
 * start ring; the gates are on the roads, 8 m round and 4 m up; getting out, or more than 30 m
 * off the course's line, resets it), built on the roads' samples (so a moved road moves them):
 *
 *   coast-sprint       any car: the Coast Road from just north of the Motor Pool's car row,
 *                      north past the lighthouse turn, to the Blast Gate approach (about 410 m)
 *   pipeline-run       an SUV or a pickup: the Pipeline Track's dirt from north of the Pump
 *                      Station up to the Pipeline Road, then east on it to the Crew Quarters
 *                      (about 280 m)
 *   signal-hill-climb  any car: the Signal Hill Road from its foot up both hairpins to the summit
 *                      (about 260 m at up to 18%)
 *
 * Medal times: story-ids.ts CH1_TRIAL_MEDALS.
 */
import type { Road } from "../../roads";
import type { Traversal } from "../../traversal";
import { ledgePoint, zipFeetY, zipPoint } from "../../traversal";
import type { TrialCheckpoint, TrialCourse } from "../../trials";
import { CH1_TRIAL_IDS, CH1_TRIAL_MEDALS } from "./story-ids";

const m = (metres: number): number => Math.round(metres * 1000);

export interface Ch1TrialContext {
  traversal: Traversal;
  /** The ground (or deck) a body stands on at (x, z) mm. */
  standY: (x: number, z: number) => number;
  /** The roads (Juniper's driving trials run on them; without them there are none). */
  roads?: readonly Road[];
}

function byId<X extends { id: string }>(list: readonly X[], id: string): X {
  const x = list.find((e) => e.id === id);
  if (!x) throw new Error(`chapter 1 trials: no ${id}`);
  return x;
}

function ring(id: string, label: string, x: number, y: number, z: number, radius: number, rise: number): TrialCheckpoint {
  return { id, label, x, y, z, radius: m(radius), rise: m(rise) };
}

/** Nima's "Nine Lives" through the Container Yard. */
export function nineLives(ctx: Ch1TrialContext): TrialCourse {
  const tr = ctx.traversal;
  const rules = tr.rules;
  const padNorth = byId(tr.pads, "pad-containers-2");
  const padWest = byId(tr.pads, "pad-containers-1");
  const ledge = byId(tr.ledges, "ledge-containers-2");
  const ladder = byId(tr.ladders, "ladder-crane");
  const line = byId(tr.ziplines, "zip-crane-beach");
  const hangY = ledge.y - rules.hangDropMilli;
  const hang = ledgePoint(ledge, m(1.6), rules.hangOutMilli);
  const top = ledgePoint(ledge, m(6), -rules.mantleInMilli);
  const mid = zipPoint(line, Math.floor(line.length / 2));
  const midY = zipFeetY(line, Math.floor(line.length / 2), rules.zipLiftMilli);
  const startX = m(82);
  const startZ = m(250);
  return {
    id: CH1_TRIAL_IDS.nineLives,
    name: "Nine Lives",
    giver: "Nima",
    medals: { ...CH1_TRIAL_MEDALS["nine-lives"] },
    medalScrap: [5, 10, 15],
    start: { x: startX, y: ctx.standY(startX, startZ), z: startZ },
    checkpoints: [
      ring("pad-north", "Jump pad", padNorth.x, padNorth.y, padNorth.z, 2.5, 2),
      ring("stack-north", "Stack top", padNorth.to.x, padNorth.to.y, padNorth.to.z, 3, 1.5),
      // Hanging only: the ground under it is 0.5 m lower than the hang, outside the ring's rise.
      ring("ledge", "Ledge", hang.x, hangY, hang.z, 2, 0.3),
      ring("ledge-top", "Ledge top", top.x, ledge.y, top.z, 2.2, 1),
      ring("pad-west", "Jump pad", padWest.x, padWest.y, padWest.z, 2.5, 2),
      ring("stack-west", "Stack top", padWest.to.x, padWest.to.y, padWest.to.z, 3, 1.5),
      ring("crane-foot", "Crane ladder", ladder.x, ladder.bottom, ladder.z, 2.2, 1.5),
      ring("crane-cab", "Crane cab", ladder.topX, ladder.top, ladder.topZ, 3, 1.5),
      ring("zipline", "Zipline", mid.x, midY, mid.z, 4, 3),
      ring("finish", "Finish", line.b.x, line.b.y, line.b.z, 4, 2.5),
    ],
  };
}

/* ------------------------------------------------------------------ Juniper's driving trials */

/** A driving gate at road sample k: 8 m round, 4 m up. */
function gate(road: Road, k: number, id: string, label: string): TrialCheckpoint {
  const i = Math.max(0, Math.min(road.xs.length - 1, k));
  return { id, label, x: road.xs[i]!, y: road.ys[i]!, z: road.zs[i]!, radius: m(8), rise: m(4) };
}

function gates(road: Road, ks: readonly number[], names: Record<number, string> = {}): TrialCheckpoint[] {
  return ks.map((k, i) => gate(road, k, `${road.id}-${k}`, names[k] ?? `Gate ${i + 1}`));
}

const startOf = (road: Road, k: number): { x: number; y: number; z: number } => ({ x: road.xs[k]!, y: road.ys[k]!, z: road.zs[k]! });

const DRIVE_OFF_COURSE_MILLI = m(30);
const DRIVE_MEDAL_SCRAP: readonly [number, number, number] = [10, 15, 25];

/** The Coast Road sprint: north from the Motor Pool to the Blast Gate approach, any car. */
export function coastSprint(roads: readonly Road[]): TrialCourse {
  const r = byId(roads, "coast-road");
  const ks = [100, 112, 124, 136, 145, 154, 166, 178, 186, 194];
  const cps = gates(r, ks, { 154: "Lighthouse turn" });
  cps[cps.length - 1]!.label = "Finish";
  return {
    id: CH1_TRIAL_IDS.coast,
    name: "Coast Road sprint",
    giver: "Juniper",
    start: startOf(r, 89),
    checkpoints: cps,
    drive: {},
    medals: { ...CH1_TRIAL_MEDALS["coast-sprint"] },
    medalScrap: DRIVE_MEDAL_SCRAP,
    offCourseMilli: DRIVE_OFF_COURSE_MILLI,
  };
}

/** The Pipeline run: up the Pipeline Track's dirt from the Pump Station, then east on the Pipeline Road to the Crew Quarters; an SUV or a pickup. */
export function pipelineRun(roads: readonly Road[]): TrialCourse {
  const track = byId(roads, "pipeline-track");
  const road = byId(roads, "pipeline-road");
  const up = gates(track, [120, 112, 104, 96]);
  const junction = gate(track, 88, "pipeline-track-88", "Pipeline Road");
  const east = gates(road, [88, 80, 72, 64]);
  const cps = [...up, junction, ...east];
  cps.forEach((c, i) => {
    if (c.label.startsWith("Gate")) c.label = `Gate ${i + 1}`;
  });
  cps[cps.length - 1]!.label = "Finish";
  return {
    id: CH1_TRIAL_IDS.pipeline,
    name: "Pipeline run",
    giver: "Juniper",
    start: startOf(track, 128),
    checkpoints: cps,
    drive: { kinds: ["suv", "pickup"] },
    medals: { ...CH1_TRIAL_MEDALS["pipeline-run"] },
    medalScrap: DRIVE_MEDAL_SCRAP,
    offCourseMilli: DRIVE_OFF_COURSE_MILLI,
  };
}

/** The Signal Hill climb: the switchback road from its foot to the summit, any car. */
export function signalHillClimb(roads: readonly Road[]): TrialCourse {
  const r = byId(roads, "signal-hill-road");
  const cps = gates(r, [10, 19, 26, 35, 44, 53, 61, 73], { 26: "First hairpin", 61: "Second hairpin" });
  cps[cps.length - 1]!.label = "Summit";
  return {
    id: CH1_TRIAL_IDS.hill,
    name: "Signal Hill climb",
    giver: "Juniper",
    start: startOf(r, 2),
    checkpoints: cps,
    drive: {},
    medals: { ...CH1_TRIAL_MEDALS["signal-hill-climb"] },
    medalScrap: DRIVE_MEDAL_SCRAP,
    offCourseMilli: DRIVE_OFF_COURSE_MILLI,
  };
}

/** Chapter 1's trials: Nine Lives, then (with the roads) Juniper's three. */
export function ch1TrialDefs(ctx: Ch1TrialContext): TrialCourse[] {
  const out = [nineLives(ctx)];
  if (ctx.roads) out.push(coastSprint(ctx.roads), pipelineRun(ctx.roads), signalHillClimb(ctx.roads));
  return out;
}
