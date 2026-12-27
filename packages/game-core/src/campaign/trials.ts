/**
 * Campaign: trials. A trial is a timed course of checkpoint rings a crew member sets (chapter
 * 1's Nima: "Nine Lives" through the Container Yard: chapters/ch1/trials.ts); the sim
 * (sim.ts) keeps one TrialState for the player:
 *
 *   start        Interact on your feet within startReachMilli of a course's start marker (not
 *                taken by a vehicle in reach first) starts it, the clock at that tick; Interact
 *                there again restarts it.
 *   checkpoints  in order: the next one counts when your body is within its `radius`
 *                horizontally and its `rise` vertically (rings at a pad, on a stack's top, at a
 *                ledge's hang, mid-zipline); the last is the finish.
 *   finish       records the time in ticks (lastTicks; bestTicks keeps the best) and ends it.
 *   reset        more than offCourseMilli from the course's line (the leg from the last
 *                checkpoint passed, or the start, to the next) ends it, as does a drop press
 *                that does nothing else (quit: on your feet with no edge to hang from, swimming,
 *                in the air, at the wheel).
 *
 * A driving course (`drive`: chapter 1's Juniper sets three) runs at the wheel instead:
 *
 *   start        Interact at the wheel of a vehicle the course allows (`drive.kinds`, unset any car,
 *                never a boat), nearly stopped (DRIVE_TRIAL_RULES.startSpeedMilliPerSecond), its
 *                centre within the start ring (startReachMilli, startRiseMilli): the clock starts
 *                (Interact there again restarts it; elsewhere Interact gets out as ever).
 *   gates        the checkpoints, on the roads: the driver's seat (the vehicle's centre) through each.
 *   reset        getting out (or thrown out of a wreck), off the course's line by more than its
 *                offCourseMilli, a death; a drop press at the wheel quits it.
 *
 * Medals (`medals`, ticks: gold <= silver <= bronze) grade a course's best time: medalOf. A medal
 * first reached pays its scrap (`medalScrap`, per tier: a gold first time pays all three) and a
 * "trial-medal" event; the best per course is kept (side.ts SideState.bests; saved).
 *
 * Integer millimetres in the content; the off-course test is a squared distance in doubles
 * (exact enough, and the same everywhere: + - * / only).
 */
import type { VehicleKind } from "../open-world/vehicles";

export interface TrialPoint {
  x: number;
  y: number;
  z: number;
}

export interface TrialCheckpoint extends TrialPoint {
  id: string;
  /** What it is, for the HUD ("Jump pad", "Ledge", "Crane top"...). */
  label: string;
  /** Your body counts as through it within this horizontally (mm)... */
  radius: number;
  /** ...and within this of its y (mm). */
  rise: number;
}

/** A course run at the wheel. */
export interface TrialDrive {
  /** The kinds it may be driven in (unset: any car, never a boat). */
  kinds?: readonly VehicleKind[];
}

/** Medal times (ticks at the chapter's rate): a best at or under one earns it. gold <= silver <= bronze. */
export interface TrialMedals {
  gold: number;
  silver: number;
  bronze: number;
}

export interface TrialCourse {
  id: string;
  name: string;
  /** The crew member who sets it. */
  giver: string;
  /** The start marker: Interact by it (feet on its y; a driving course: the vehicle's centre in its ring). */
  start: TrialPoint;
  /** In order; the last is the finish. */
  checkpoints: TrialCheckpoint[];
  /** A driving course (see the file comment); unset: on foot. */
  drive?: TrialDrive;
  medals?: TrialMedals;
  /** Scrap a medal pays when first reached: bronze, silver, gold. */
  medalScrap?: readonly [number, number, number];
  /** More than this (mm) off the course's line resets it (default TRIAL_RULES.offCourseMilli). */
  offCourseMilli?: number;
}

export interface DriveTrialRules {
  /** The vehicle's centre within this of the start ring's centre (mm), horizontally... */
  startReachMilli: number;
  /** ...and its y within this of the ring's (mm)... */
  startRiseMilli: number;
  /** ...going no faster than this (mm/s, either way). */
  startSpeedMilliPerSecond: number;
}

export const DRIVE_TRIAL_RULES: Readonly<DriveTrialRules> = Object.freeze({ startReachMilli: 6000, startRiseMilli: 3000, startSpeedMilliPerSecond: 1500 });

/** The medals: 0 none, 1 bronze, 2 silver, 3 gold. */
export type Medal = 0 | 1 | 2 | 3;

export interface TrialRules {
  startReachMilli: number;
  offCourseMilli: number;
}

export const TRIAL_RULES: Readonly<TrialRules> = Object.freeze({ startReachMilli: 2500, offCourseMilli: 60_000 });

/** The player's trial: which course (an index into chapter.trials, -1 none yet), running or not, the next checkpoint, its clock and times (ticks, -1 none). */
export interface TrialState {
  id: number;
  active: boolean;
  next: number;
  startTick: number;
  bestTicks: number;
  lastTicks: number;
}

export function idleTrial(): TrialState {
  return { id: -1, active: false, next: 0, startTick: 0, bestTicks: -1, lastTicks: -1 };
}

/** The ints that pin a trial in a state hash. */
export function trialInts(t: TrialState): number[] {
  return [t.id, t.active ? 1 : 0, t.next, t.startTick, t.bestTicks, t.lastTicks];
}

/** The course on foot whose start marker is within reach of feet at (x, y, z), or -1 (the nearest on a tie of reach; never a driving course). */
export function trialStartAt(courses: readonly TrialCourse[], x: number, y: number, z: number, rules: Readonly<TrialRules> = TRIAL_RULES): number {
  let best = -1;
  let bestD = 0;
  const reach2 = rules.startReachMilli * rules.startReachMilli;
  for (let i = 0; i < courses.length; i += 1) {
    if (courses[i]!.drive) continue;
    const s = courses[i]!.start;
    if (Math.abs(y - s.y) > 1500) continue;
    const d = (x - s.x) * (x - s.x) + (z - s.z) * (z - s.z);
    if (d > reach2 || (best >= 0 && d >= bestD)) continue;
    best = i;
    bestD = d;
  }
  return best;
}

/** Whether a driving course may be driven in a vehicle of this kind. */
export function trialAllows(course: TrialCourse, kind: VehicleKind): boolean {
  if (!course.drive) return false;
  return course.drive.kinds ? course.drive.kinds.includes(kind) : kind !== "boat";
}

/**
 * The driving course whose start ring a vehicle of `kind` with its centre at (x, y, z) going
 * `speed` mm/s is in, or -1: one that allows the kind, the vehicle nearly stopped, the nearest
 * start on a tie.
 */
export function driveTrialStartAt(courses: readonly TrialCourse[], kind: VehicleKind, x: number, y: number, z: number, speed: number, rules: Readonly<DriveTrialRules> = DRIVE_TRIAL_RULES): number {
  if (Math.abs(speed) > rules.startSpeedMilliPerSecond) return -1;
  let best = -1;
  let bestD = 0;
  const reach2 = rules.startReachMilli * rules.startReachMilli;
  for (let i = 0; i < courses.length; i += 1) {
    const c = courses[i]!;
    if (!trialAllows(c, kind) || Math.abs(y - c.start.y) > rules.startRiseMilli) continue;
    const d = (x - c.start.x) * (x - c.start.x) + (z - c.start.z) * (z - c.start.z);
    if (d > reach2 || (best >= 0 && d >= bestD)) continue;
    best = i;
    bestD = d;
  }
  return best;
}

/** The medal a time earns on a course (0 none: no medals, no time, or slower than bronze). */
export function medalOf(course: TrialCourse, ticks: number): Medal {
  const m = course.medals;
  if (!m || ticks < 0) return 0;
  return ticks <= m.gold ? 3 : ticks <= m.silver ? 2 : ticks <= m.bronze ? 1 : 0;
}

/** The scrap reaching `to` from `from` pays (each tier between, once). */
export function medalScrapBetween(course: TrialCourse, from: Medal, to: Medal): number {
  let n = 0;
  for (let k = from + 1; k <= to; k += 1) n += course.medalScrap?.[k - 1] ?? 0;
  return n;
}

/** Whether a body at (x, y, z) is through checkpoint c. */
export function throughCheckpoint(c: TrialCheckpoint, x: number, y: number, z: number): boolean {
  const dx = x - c.x;
  const dz = z - c.z;
  return dx * dx + dz * dz <= c.radius * c.radius && Math.abs(y - c.y) <= c.rise;
}

/** Where the leg to checkpoint `next` begins: the checkpoint before it, or the start. */
export function legFrom(course: TrialCourse, next: number): TrialPoint {
  return next > 0 ? course.checkpoints[Math.min(next, course.checkpoints.length) - 1]! : course.start;
}

/** The squared distance (mm²) from (x, y, z) to the segment a..b. */
export function segmentDistance2(a: TrialPoint, b: TrialPoint, x: number, y: number, z: number): number {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const uz = b.z - a.z;
  const px = x - a.x;
  const py = y - a.y;
  const pz = z - a.z;
  const len2 = ux * ux + uy * uy + uz * uz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, (px * ux + py * uy + pz * uz) / len2)) : 0;
  const dx = px - ux * t;
  const dy = py - uy * t;
  const dz = pz - uz * t;
  return dx * dx + dy * dy + dz * dz;
}

/** Whether a body at (x, y, z) is off the course on its leg to checkpoint `next`. */
export function offCourse(course: TrialCourse, next: number, x: number, y: number, z: number, rules: Readonly<TrialRules> = TRIAL_RULES): boolean {
  const to = course.checkpoints[Math.min(next, course.checkpoints.length - 1)]!;
  const off = course.offCourseMilli ?? rules.offCourseMilli;
  return segmentDistance2(legFrom(course, next), to, x, y, z) > off * off;
}
