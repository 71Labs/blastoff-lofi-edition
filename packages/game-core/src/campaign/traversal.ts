/**
 * Campaign: traversal. A chapter authors its ladders, ledges ("yellow-painted edges"),
 * ziplines, jump pads, lifts and the decks they reach as TraversalDefs (mm); this resolves them
 * against the placed world (heights from the terrain and the structures, each ladder's hang and
 * step-on points, each pad's launch, each lift car's dynamic slot) into a Traversal the sim
 * (sim.ts) runs on.
 *
 * The colliders traversal adds are PLATFORMS only: the decks (static) and the lift cars (one
 * dynamic slot each, raised by the lift's position). The world's solids are untouched.
 *
 * Platforms answer with the lowest index (open-world/colliders.ts platformAt), so where two
 * overlap the higher must come first: the decks go from the highest down, then the lift cars,
 * whose shafts overlap nothing (the chapter's test checks both).
 *
 * All the numbers a body moves by are in TRAVERSAL_RULES (per second) and come to per-tick steps
 * at the world's tick rate (traversalTicks).
 */
import { type Area, type PlatformDef, inShape } from "../open-world/colliders";
import { heightAt } from "../open-world/field";
import { standY } from "../open-world/footing";
import { jumpApex, tickRules } from "../open-world/rules";
import type { OpenWorld } from "../open-world/world";
import { FACE_DIRS, LADDER_HALF_WIDTH_MILLI, LADDER_STANDOFF_MILLI, type Ladder } from "./buildings";
import { floorDiv, lengthMilli } from "./imath";
import type { Climb, Facing } from "./structures";

/* ------------------------------------------------------------------ rules */

export interface TraversalRules {
  /** Ladders: climbing speed (mm/s), sprint's share of it (permille), and how near the foot (or the head, on the top) a body takes hold (mm). */
  climbMilliPerSecond: number;
  climbSprintPermille: number;
  ladderReachMilli: number;
  /** Ledges: a hanging body's feet this far under the ledge, its centre this far out from it (mm). */
  hangDropMilli: number;
  hangOutMilli: number;
  /** A ledge is grabbed when it is this far over the feet (mm), and the body this near in front of it. */
  grabLowMilli: number;
  grabHighMilli: number;
  grabReachMilli: number;
  /** A hang keeps this far in from a ledge's ends (mm). */
  ledgeEndMilli: number;
  shimmyMilliPerSecond: number;
  /** Climbing up from a hang ends this far in from the edge, after mantleMillis. */
  mantleInMilli: number;
  mantleMillis: number;
  /** Standing on a top, drop lowers you to hang from a ledge within this behind its edge (mm). */
  dropHangMilli: number;
  /** Stick and button presses are ignored for this long after taking hold (so a grab walked into doesn't climb at once), ms. */
  hangSettleMillis: number;
  /** A sprint-jump into something this low (over the ground under you) climbs onto it, taking lowMantleMillis. */
  lowWallMilli: number;
  lowMantleMillis: number;
  /** Ziplines: attach within zipAttachMilli of the start; you hang zipLiftMilli over the start's floor; speeds (mm/s) and their changes (mm/s²). */
  zipAttachMilli: number;
  zipLiftMilli: number;
  /** The cable runs this far over a rider's feet (for drawing it), mm. */
  zipCableOverMilli: number;
  zipEntryMilliPerSecond: number;
  zipMaxMilliPerSecond: number;
  zipAccelMilliPerSecond2: number;
  zipEndMilliPerSecond: number;
  zipBrakeMilliPerSecond2: number;
  /** Jump pads: the disc's radius (mm) and how high a launch rises by default (mm). */
  padRadiusMilli: number;
  padApexMilli: number;
  /** Lifts: default speed (mm/s), how long a rider stands on an automatic lift before it goes (ms), how near a call point counts (mm), how deep a car is (mm). */
  liftMilliPerSecond: number;
  liftAutoMillis: number;
  liftCallMilli: number;
  liftCarDepthMilli: number;
  /** A car's floor stands this far over the ground at the bottom (mm). */
  liftFloorMilli: number;
  /** After letting go of something, the same thing can't be taken again for this long (ms). */
  regrabMillis: number;
  /** A jump press waits this long for the body to be on its feet (ms). */
  jumpBufferMillis: number;
  /** In a launch (a pad, a zipline let go) the stick steers at this share of the run pace (permille). */
  airControlPermille: number;
}

export const TRAVERSAL_RULES_V1: Readonly<TraversalRules> = Object.freeze({
  climbMilliPerSecond: 2500,
  climbSprintPermille: 1500,
  ladderReachMilli: 600,
  hangDropMilli: 2100,
  hangOutMilli: 450,
  grabLowMilli: 1700,
  grabHighMilli: 2700,
  grabReachMilli: 700,
  ledgeEndMilli: 300,
  shimmyMilliPerSecond: 1500,
  mantleInMilli: 600,
  mantleMillis: 500,
  dropHangMilli: 900,
  hangSettleMillis: 200,
  lowWallMilli: 1400,
  lowMantleMillis: 250,
  zipAttachMilli: 1200,
  zipLiftMilli: 500,
  zipCableOverMilli: 2300,
  zipEntryMilliPerSecond: 4000,
  zipMaxMilliPerSecond: 12_000,
  zipAccelMilliPerSecond2: 6000,
  zipEndMilliPerSecond: 4000,
  zipBrakeMilliPerSecond2: 8000,
  padRadiusMilli: 1200,
  padApexMilli: 4500,
  liftMilliPerSecond: 4000,
  liftAutoMillis: 500,
  liftCallMilli: 2500,
  liftCarDepthMilli: 250,
  liftFloorMilli: 150,
  regrabMillis: 500,
  jumpBufferMillis: 133,
  airControlPermille: 250,
});

/** Traversal's per-tick steps at a tick rate (mm a tick, ticks). */
export interface TraversalTicks {
  climb: number;
  climbSprint: number;
  shimmy: number;
  mantle: number;
  lowMantle: number;
  hangSettle: number;
  liftAuto: number;
  regrab: number;
  jumpBuffer: number;
}

const perTick = (perSecond: number, hz: number): number => Math.max(1, Math.round(perSecond / hz));
const ticksOf = (ms: number, hz: number): number => Math.max(1, Math.round((ms * hz) / 1000));

export function traversalTicks(rules: Readonly<TraversalRules>, hz: number): TraversalTicks {
  const climb = perTick(rules.climbMilliPerSecond, hz);
  return {
    climb,
    climbSprint: Math.round((climb * rules.climbSprintPermille) / 1000),
    shimmy: perTick(rules.shimmyMilliPerSecond, hz),
    mantle: ticksOf(rules.mantleMillis, hz),
    lowMantle: ticksOf(rules.lowMantleMillis, hz),
    hangSettle: ticksOf(rules.hangSettleMillis, hz),
    liftAuto: ticksOf(rules.liftAutoMillis, hz),
    regrab: ticksOf(rules.regrabMillis, hz),
    jumpBuffer: ticksOf(rules.jumpBufferMillis, hz),
  };
}

/* ------------------------------------------------------------------ what a chapter authors (mm) */

export interface XZ {
  x: number;
  z: number;
}

export interface XYZ {
  x: number;
  y: number;
  z: number;
}

/** A static deck: a walkable platform (a catwalk, a mast's ring, a cab's floor, a shelf). */
export interface DeckDef {
  id: string;
  area: Area;
  y: number;
}

/** A ladder up a face: the face's middle and the way it looks (out), the top it reaches and where you step on. */
export interface LadderDef {
  id: string;
  /** The structure it's on (CampaignStructure.id), or null. */
  structure: string | null;
  facing: Facing;
  faceX: number;
  faceZ: number;
  /** The floor at its foot (default: the ground there, standY). */
  bottom?: number;
  top: number;
  topX: number;
  topZ: number;
}

/** A ledge: a straight edge along x or z at height y; `facing` is the way its face looks (the hanging side). */
export interface LedgeDef {
  id: string;
  a: XZ;
  b: XZ;
  y: number;
  facing: Facing;
}

/** A zipline: you stand at `from` (y: its floor) and come off at `to` (y: its floor; default the ground there). */
export interface ZiplineDef {
  id: string;
  from: XYZ;
  to: XZ & { y?: number };
  /** How far the middle hangs under the straight line (mm). */
  sag: number;
}

/** A jump pad at (x, z) on the ground, throwing you to land at `to` (y: what you land on; default the ground there). */
export interface PadDef {
  id: string;
  x: number;
  z: number;
  to: XZ & { y?: number };
  /** How high the launch rises over the pad (mm; default the rules' padApexMilli). */
  apex?: number;
}

/** A lift: a car (its floor's area) that runs between `bottom` (default: the ground under it plus liftFloorMilli) and `top`. */
export interface LiftDef {
  id: string;
  area: Area;
  bottom?: number;
  top: number;
  /** mm/s (default the rules' liftMilliPerSecond). */
  speed?: number;
  /** Goes by itself when you step on (else Interact). */
  auto: boolean;
}

export interface TraversalDefs {
  decks: readonly DeckDef[];
  ladders: readonly LadderDef[];
  ledges: readonly LedgeDef[];
  ziplines: readonly ZiplineDef[];
  pads: readonly PadDef[];
  lifts: readonly LiftDef[];
}

/* ------------------------------------------------------------------ resolved */

/** A ladder (facing, face, hang point, bottom, top, step-on point) with its id and what it's on. */
export interface TraversalLadder extends Ladder {
  id: string;
  structure: string | null;
  /** The climb it comes from (Climb.id), or null for one the chapter's traversal adds. */
  climb: string | null;
}

export interface TraversalLedge {
  id: string;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  y: number;
  facing: Facing;
  /** Out (the hanging side) and along (a to b), unit steps. */
  nx: number;
  nz: number;
  tx: number;
  tz: number;
  length: number;
}

export interface TraversalZipline {
  id: string;
  /** Feet at the start (on its floor) and at the end (on its floor), mm. */
  a: XYZ;
  b: XYZ;
  sag: number;
  /** Horizontal length (mm). */
  length: number;
}

export interface TraversalPad {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  to: XYZ;
  /** The launch: per tick (mm), and how many ticks it flies to `to`. */
  vx: number;
  vy: number;
  vz: number;
  flightTicks: number;
}

export interface TraversalLift {
  id: string;
  /** Its dynamic slot (and the index of its state in the sim). */
  slot: number;
  area: Area;
  /** The car floor's height at the bottom and the top (mm); travel = top - bottom. */
  bottom: number;
  top: number;
  travel: number;
  /** mm per tick. */
  step: number;
  auto: boolean;
  /** Its car's platform (index into the world's colliders.platforms). */
  platform: number;
}

export interface TraversalDeck {
  id: string;
  area: Area;
  y: number;
  /** Its platform (index into the world's colliders.platforms). */
  platform: number;
}

export interface Traversal {
  rules: Readonly<TraversalRules>;
  ladders: TraversalLadder[];
  ledges: TraversalLedge[];
  ziplines: TraversalZipline[];
  pads: TraversalPad[];
  lifts: TraversalLift[];
  decks: TraversalDeck[];
}

/** The tag traversal's platforms carry (structures' colliders carry their structure's index). */
export const TRAVERSAL_TAG = 1_000_000;

/** Turns facing quarter turns into the outward unit step. */
export function faceDir(facing: Facing): readonly [number, number] {
  return FACE_DIRS[facing]!;
}

/** A ladder up a face, from where the face is: the hang point a body's radius plus the standoff out. */
export function ladderOnFace(def: LadderDef, world: OpenWorld): TraversalLadder {
  const [nx, nz] = faceDir(def.facing);
  const out = world.rules.bodyRadiusMilli + LADDER_STANDOFF_MILLI;
  const x = def.faceX + nx * out;
  const z = def.faceZ + nz * out;
  return {
    id: def.id,
    structure: def.structure,
    climb: null,
    facing: def.facing,
    faceX: def.faceX,
    faceZ: def.faceZ,
    x,
    z,
    bottom: def.bottom ?? standY(world, x, z),
    top: def.top,
    topX: def.topX,
    topZ: def.topZ,
    halfWidth: LADDER_HALF_WIDTH_MILLI,
  };
}

/* ------------------------------------------------------------------ building */

/**
 * The platforms traversal adds, in their order (built before the world is): the decks from the
 * highest down, then the lift cars (one slot each). A car's floor only ever shares an edge with
 * a deck, and on that edge the deck answers first.
 */
export function traversalPlatforms(defs: TraversalDefs, world: Pick<OpenWorld, "field">, rules: Readonly<TraversalRules> = TRAVERSAL_RULES_V1): { platforms: PlatformDef[]; slots: number; liftBottoms: number[]; deckOrder: number[] } {
  const platforms: PlatformDef[] = [];
  const deckOrder = defs.decks.map((_, i) => i).sort((p, q) => defs.decks[q]!.y - defs.decks[p]!.y || p - q);
  for (const i of deckOrder) {
    const d = defs.decks[i]!;
    platforms.push({ area: d.area, y: d.y, tag: TRAVERSAL_TAG + platforms.length });
  }
  const liftBottoms: number[] = [];
  defs.lifts.forEach((lift, i) => {
    const bottom = lift.bottom ?? groundUnderArea(world, lift.area) + rules.liftFloorMilli;
    liftBottoms.push(bottom);
    platforms.push({ area: lift.area, y: bottom, slot: i, tag: TRAVERSAL_TAG + platforms.length });
  });
  return { platforms, slots: defs.lifts.length, liftBottoms, deckOrder };
}

/** The terrain under the middle of an area (a lift's car rests on it; the colliders aren't built yet). */
function groundUnderArea(world: Pick<OpenWorld, "field">, area: Area): number {
  const c = areaCentre(area);
  return heightAt(world.field, c.x, c.z);
}

export function areaCentre(area: Area): XZ {
  if (area.shape === "cylinder") return { x: area.x, z: area.z };
  return { x: floorDiv(area.minX + area.maxX, 2), z: floorDiv(area.minZ + area.maxZ, 2) };
}

/** Whether (x, z) is in an area grown by `margin`. */
export function inArea(area: Area, x: number, z: number, margin = 0): boolean {
  if (area.shape === "cylinder") return inShape({ round: 1, minX: 0, maxX: 0, minZ: 0, maxZ: 0, x: area.x, z: area.z, radius: area.radius }, x, z, margin);
  return x >= area.minX - margin && x <= area.maxX + margin && z >= area.minZ - margin && z <= area.maxZ + margin;
}

/** The launch that throws a body from a pad at height y0 to land `dx`, `dz` away on a floor at y1, rising `apex` (as the sim integrates: y += vy, then vy -= gravity). */
export function padLaunch(world: OpenWorld, dx: number, dz: number, y0: number, y1: number, apex: number): { vx: number; vy: number; vz: number; flightTicks: number } {
  const t = tickRules(world.rules);
  let vy = 1;
  while (jumpApex(vy, t.gravity) < apex) vy += 1;
  if (y0 + jumpApex(vy, t.gravity) < y1 + 500) throw new Error("traversal: a pad's launch doesn't rise half a metre over where it lands");
  let y = y0;
  let v = vy;
  let n = 0;
  for (;;) {
    n += 1;
    const cur = v;
    const next = y + cur;
    v = Math.max(cur - t.gravity, -t.maxFall);
    if (cur <= 0 && next <= y1) break;
    y = next;
  }
  return { vx: Math.round(dx / n), vy, vz: Math.round(dz / n), flightTicks: n };
}

/** Resolves a chapter's traversal on its world (built with traversalPlatforms' platforms after `platformBase` others). */
export function buildTraversal(defs: TraversalDefs, world: OpenWorld, climbs: readonly Climb[], platformBase: number, rules: Readonly<TraversalRules> = TRAVERSAL_RULES_V1): Traversal {
  const { liftBottoms, deckOrder } = traversalPlatforms(defs, world, rules);
  const hz = world.rules.tickHz;
  const ladders: TraversalLadder[] = climbs.map((c) => ({ ...c.ladder, id: c.id, structure: c.structure, climb: c.id }));
  for (const def of defs.ladders) ladders.push(ladderOnFace(def, world));
  const ledges = defs.ledges.map((def): TraversalLedge => {
    const [nx, nz] = faceDir(def.facing);
    const along = def.b.x - def.a.x !== 0 ? 0 : 1;
    if ((along === 0 && def.b.z !== def.a.z) || (along === 0 && nx !== 0) || (along === 1 && nz !== 0)) throw new Error(`traversal: ledge ${def.id} must run along x or z, its face across it`);
    const length = Math.abs(def.b.x - def.a.x) + Math.abs(def.b.z - def.a.z);
    if (length <= 0) throw new Error(`traversal: ledge ${def.id} has no length`);
    return {
      id: def.id,
      ax: def.a.x,
      az: def.a.z,
      bx: def.b.x,
      bz: def.b.z,
      y: def.y,
      facing: def.facing,
      nx,
      nz,
      tx: Math.sign(def.b.x - def.a.x),
      tz: Math.sign(def.b.z - def.a.z),
      length,
    };
  });
  const ziplines = defs.ziplines.map((def): TraversalZipline => {
    const b = { x: def.to.x, y: def.to.y ?? standY(world, def.to.x, def.to.z), z: def.to.z };
    const length = lengthMilli(b.x - def.from.x, b.z - def.from.z);
    if (length <= 0) throw new Error(`traversal: zipline ${def.id} has no length`);
    return { id: def.id, a: { ...def.from }, b, sag: def.sag, length };
  });
  const pads = defs.pads.map((def): TraversalPad => {
    const y = standY(world, def.x, def.z);
    const to = { x: def.to.x, y: def.to.y ?? standY(world, def.to.x, def.to.z), z: def.to.z };
    const launch = padLaunch(world, to.x - def.x, to.z - def.z, y, to.y, def.apex ?? rules.padApexMilli);
    return { id: def.id, x: def.x, y, z: def.z, radius: rules.padRadiusMilli, to, ...launch };
  });
  const lifts = defs.lifts.map((def, i): TraversalLift => {
    const bottom = liftBottoms[i]!;
    if (def.top <= bottom) throw new Error(`traversal: lift ${def.id} must rise`);
    return { id: def.id, slot: i, area: def.area, bottom, top: def.top, travel: def.top - bottom, step: perTick(def.speed ?? rules.liftMilliPerSecond, hz), auto: def.auto, platform: platformBase + defs.decks.length + i };
  });
  const decks = deckOrder.map((i, k): TraversalDeck => ({ ...defs.decks[i]!, platform: platformBase + k }));
  return { rules, ladders, ledges, ziplines, pads, lifts, decks };
}

/* ------------------------------------------------------------------ geometry the sim and the renderer share */

/** A zipline's rider: feet over the horizontal distance s along it (lifted at the start, sagging in the middle, on the end's floor at the end). */
export function zipFeetY(line: TraversalZipline, s: number, liftMilli: number): number {
  const L = line.length;
  const c = s <= 0 ? 0 : s >= L ? L : s;
  const a = line.a.y + liftMilli;
  return a + floorDiv((line.b.y - a) * c, L) - floorDiv(4 * line.sag * c * (L - c), L * L);
}

/** Where along a zipline (x, z) is at horizontal distance s. */
export function zipPoint(line: TraversalZipline, s: number): XZ {
  const L = line.length;
  const c = s <= 0 ? 0 : s >= L ? L : s;
  return { x: line.a.x + floorDiv((line.b.x - line.a.x) * c, L), z: line.a.z + floorDiv((line.b.z - line.a.z) * c, L) };
}

/** A point on a ledge, `t` along it, pushed `out` along its facing. */
export function ledgePoint(l: TraversalLedge, t: number, out: number): XZ {
  return { x: l.ax + l.tx * t + l.nx * out, z: l.az + l.tz * t + l.nz * out };
}

/** Where (x, z) is from a ledge: `t` along it (from a), `d` out in front of its face (negative behind it, over the top). */
export function ledgeLocal(l: TraversalLedge, x: number, z: number): { t: number; d: number } {
  const rx = x - l.ax;
  const rz = z - l.az;
  return { t: rx * l.tx + rz * l.tz, d: rx * l.nx + rz * l.nz };
}

