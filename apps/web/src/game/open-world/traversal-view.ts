/**
 * The open world's traversal as the client sees it: pure maths over game-core's campaign sim
 * state and chapter content (no three.js, no React).
 *
 * - `traversalPrompt`: what Interact (E) and Drop (C) would do this tick, for the HUD's prompt
 *   chip and the touch buttons ("Grab ladder", "Ride zipline", "Call lift", "Let go"...; "No
 *   power" by a lift that has none, locked); `playPrompt` puts game-core's focusFor first (the
 *   vehicles: "Drive", "Sail"; the trials: "Start course"; the world objects: "Open gate", "Turn
 *   valve", a locked one's line, a hold's progress), then the traversal; at the wheel focusFor
 *   first too ("Start trial", "Cast" from a boat: a press does that, Interact held 0.5 s gets
 *   out, `holdOut`), else "Get out"; "Quit course" on C while a trial runs; with a line out the
 *   fishing's ("Hook it", "Reel", "Reel in"). The sim
 *   keeps its reach tests private, so this repeats them from the traversal content with the same
 *   rules and radii (sim.ts stepFree's order: lift, zipline, ladder, ledge), without the sim's
 *   finer checks (a hang's clearance): the prompt can promise a grab the sim then refuses, never
 *   the other way round.
 * - Zipline cables: where the cable runs over a rider (`cablePoint`), the same curve the sim moves
 *   you along, lifted by zipCableOverMilli.
 * - `facingOf`: a sim body's yaw (an aim step) as a model's facing yaw (radians, +z at 0).
 *
 * Distances in the sim are mm; everything handed out here is metres.
 */
import { AIM_VECTORS, campaign } from "@lofi/game-core";

type Chapter = Pick<campaign.ChapterWorld, "traversal" | "world"> & { objects?: campaign.ChapterObjects };
type State = campaign.CampaignWorldState;

const MM = 0.001;

/** What a press would do now: a short verb phrase, or null when it would do nothing. */
export interface TraversalPrompt {
  interact: string | null;
  drop: string | null;
  /** Interact would only say `interact` (a locked door, a lift with no power). */
  locked?: boolean;
  /** A held interaction (a valve, a cache): how far it is held, 0..1 (null: a press). */
  hold?: number | null;
  /**
   * At the wheel in a driving trial's start ring or over a shoal from a boat: a press of Interact
   * does `interact` ("Start trial", "Cast") and holding it EXIT_HOLD_SECONDS does this ("Get out").
   */
  holdOut?: string;
  /** How far Interact is held toward `holdOut` (0..1; the client's, OpenPlay's runtime.outHold). */
  outHeld?: number;
}

/** At the wheel in a start ring or on a shoal, Interact held this long (s) gets out instead. */
export const EXIT_HOLD_SECONDS = 0.5;

/** What a lift with no power says (locked). */
export const NO_POWER = "No power";

/** The modes you hold on in: Interact shows on touch, and Drop lets go. */
export const HOLDING_MODES: ReadonlySet<campaign.PlayerMode> = new Set(["ladder", "ledge", "zipline"]);

function onFeet(b: { mode: string }): boolean {
  return b.mode === "land" || b.mode === "wade";
}

function canTake(state: State, system: campaign.RegrabSystem, index: number): boolean {
  const r = state.player.regrab;
  return !(r.ticks > 0 && r.system === system && r.index === index);
}

/** The lift whose car you stand on (as sim.ts liftUnder), or -1. */
export function liftUnder(chapter: Chapter, state: State): number {
  const b = state.player.body;
  if (!onFeet(b)) return -1;
  const lifts = chapter.traversal.lifts;
  for (let i = 0; i < lifts.length; i += 1) {
    const l = lifts[i]!;
    if (b.y === l.bottom + state.lifts[i]!.pos && campaign.inArea(l.area, b.x, b.z)) return i;
  }
  return -1;
}

function liftPrompt(chapter: Chapter, state: State): string | null {
  const tr = chapter.traversal;
  const b = state.player.body;
  const on = liftUnder(chapter, state);
  if (on >= 0) {
    const st = state.lifts[on]!;
    if (!campaign.liftPowered(chapter.objects, state, on)) return NO_POWER;
    // A moving car takes no press; an automatic one goes by itself.
    if (st.pos !== st.goal || tr.lifts[on]!.auto) return null;
    return st.pos === 0 ? "Ride lift up" : "Ride lift down";
  }
  const call = tr.rules.liftCallMilli;
  for (let i = 0; i < tr.lifts.length; i += 1) {
    const lift = tr.lifts[i]!;
    const c = campaign.areaCentre(lift.area);
    const dx = b.x - c.x;
    const dz = b.z - c.z;
    if (dx * dx + dz * dz > call * call) continue;
    for (const end of [0, lift.travel]) {
      if (Math.abs(b.y - (lift.bottom + end)) > 1000) continue;
      if (!campaign.liftPowered(chapter.objects, state, i)) return NO_POWER;
      // The sim takes the first end in reach: the car already there (or on its way) needs no call.
      return state.lifts[i]!.goal === end ? null : "Call lift";
    }
  }
  return null;
}

function zipPrompt(chapter: Chapter, state: State): string | null {
  const tr = chapter.traversal;
  const b = state.player.body;
  const reach = tr.rules.zipAttachMilli;
  for (let i = 0; i < tr.ziplines.length; i += 1) {
    const z = tr.ziplines[i]!;
    if (!canTake(state, "zipline", i)) continue;
    const dx = b.x - z.a.x;
    const dz = b.z - z.a.z;
    if (dx * dx + dz * dz <= reach * reach && Math.abs(b.y - z.a.y) <= 1000) return "Ride zipline";
  }
  return null;
}

function ladderPrompt(chapter: Chapter, state: State): string | null {
  const tr = chapter.traversal;
  const b = state.player.body;
  const reach2 = tr.rules.ladderReachMilli * tr.rules.ladderReachMilli;
  const stepUp = chapter.world.rules.stepUpMilli;
  for (let i = 0; i < tr.ladders.length; i += 1) {
    const l = tr.ladders[i]!;
    if (!canTake(state, "ladder", i)) continue;
    const fx = b.x - l.x;
    const fz = b.z - l.z;
    if (fx * fx + fz * fz <= reach2 && Math.abs(b.y - l.bottom) <= stepUp) return "Grab ladder";
    const tx = b.x - l.topX;
    const tz = b.z - l.topZ;
    if (tx * tx + tz * tz <= reach2 && b.y === l.top) return "Climb down";
  }
  return null;
}

/** A ledge in front of you within reach of your hands (Interact), or an edge you stand by (Drop hangs from it). */
function ledgePrompts(chapter: Chapter, state: State): { grab: boolean; hang: boolean } {
  const r = chapter.traversal.rules;
  const b = state.player.body;
  let grab = false;
  let hang = false;
  for (let i = 0; i < chapter.traversal.ledges.length; i += 1) {
    const l = chapter.traversal.ledges[i]!;
    const { t, d } = campaign.ledgeLocal(l, b.x, b.z);
    if (t < r.ledgeEndMilli || t > l.length - r.ledgeEndMilli) continue;
    const over = l.y - b.y;
    if (canTake(state, "ledge", i) && d >= 0 && d <= r.grabReachMilli && over >= r.grabLowMilli && over <= r.grabHighMilli) grab = true;
    if (d <= 0 && d >= -r.dropHangMilli && Math.abs(over) <= 300) hang = true;
  }
  return { grab, hang };
}

/** What Interact and Drop would do now (null: nothing). */
export function traversalPrompt(chapter: Chapter, state: State): TraversalPrompt {
  const p = state.player;
  if (HOLDING_MODES.has(p.mode)) return { interact: null, drop: "Let go" };
  if ((p.mode !== "ground" && p.mode !== "lift") || !onFeet(p.body)) return { interact: null, drop: null };
  const ledge = ledgePrompts(chapter, state);
  const interact = liftPrompt(chapter, state) ?? zipPrompt(chapter, state) ?? ladderPrompt(chapter, state) ?? (ledge.grab ? "Grab ledge" : null);
  const out: TraversalPrompt = { interact, drop: ledge.hang ? "Hang from edge" : null };
  if (interact === NO_POWER) out.locked = true;
  return out;
}

/** A hold's progress in this many steps (the HUD re-renders on a step, not every tick). */
const HOLD_STEPS = 24;

/**
 * What E and C would do now, in the sim's order (stepFree): game-core's focusFor first (getting
 * into a vehicle, a trial's start marker, the world object in focus: its prompt, locked or not,
 * and a hold's progress), then the traversal; "Get out" at the wheel, and "Quit course" on C
 * while a trial runs and C would do nothing else.
 */
export function playPrompt(chapter: campaign.ChapterWorld, state: State): TraversalPrompt {
  const p = state.player;
  const running = state.trial.active;
  // A line out: Interact hooks and reels, a jump, drop or dodge reels in.
  const line = fishingPrompt(state);
  if (line) return line;
  if (p.mode === "drive") {
    // game-core's focus first: a start ring ("Start trial", "Restart trial") or a shoal from a boat ("Cast"); held, Interact gets out.
    const focus = campaign.focusFor(chapter, state);
    const drop = running ? (chapter.trials[state.trial.id]?.drive ? "Quit trial" : "Quit course") : null;
    if (focus && (focus.kind === "trial" || focus.kind === "fish")) return { interact: focus.prompt, drop, holdOut: "Get out" };
    return { interact: "Get out", drop };
  }
  const base = traversalPrompt(chapter, state);
  const out: TraversalPrompt = { interact: base.interact, drop: base.drop ?? (running && !HOLDING_MODES.has(p.mode) ? "Quit course" : null) };
  const focus = campaign.focusFor(chapter, state);
  if (!focus) {
    if (base.locked) out.locked = true;
    return out;
  }
  out.interact = focus.prompt;
  if (focus.kind !== "object") return out;
  if (focus.locked) out.locked = true;
  else if (focus.holdTicks > 0) out.hold = Math.floor((focus.held / focus.holdTicks) * HOLD_STEPS) / HOLD_STEPS;
  return out;
}

/** Two prompts are the same (the HUD re-renders only on a change). */
export function samePrompt(a: TraversalPrompt, b: TraversalPrompt): boolean {
  return a.interact === b.interact && a.drop === b.drop && (a.locked ?? false) === (b.locked ?? false) && (a.hold ?? null) === (b.hold ?? null) && (a.holdOut ?? null) === (b.holdOut ?? null) && (a.outHeld ?? 0) === (b.outHeld ?? 0);
}

/**
 * With a line out (game-core fishing): waiting, C (or a jump, a dodge) reels in; on a bite,
 * Interact hooks it; on the hook, Interact held reels. Null with no line out.
 */
export function fishingPrompt(state: Pick<State, "side">): TraversalPrompt | null {
  const f = state.side?.fishing;
  if (!f) return null;
  if (f.phase === "bite") return { interact: "Hook it", drop: "Reel in" };
  if (f.phase === "reel") return { interact: "Reel", drop: "Let it go", hold: 0 };
  return { interact: null, drop: "Reel in" };
}

/* ------------------------------------------------------------------ geometry */

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

/**
 * A zipline's cable over its rider at `s` mm along it (m). Past either end (s < 0, s > length)
 * it carries on straight, level, out to the anchor posts.
 */
export function cablePoint(line: campaign.TraversalZipline, s: number, rules: Readonly<campaign.TraversalRules>, out: Point3): Point3 {
  const c = Math.max(0, Math.min(line.length, s));
  const at = campaign.zipPoint(line, c);
  const over = s - c;
  const ux = (line.b.x - line.a.x) / line.length;
  const uz = (line.b.z - line.a.z) / line.length;
  out.x = (at.x + ux * over) * MM;
  out.z = (at.z + uz * over) * MM;
  out.y = (campaign.zipFeetY(line, c, rules.zipLiftMilli) + rules.zipCableOverMilli) * MM;
  return out;
}

/** A sim body's yaw (an aim step, 256 a turn) as a model's facing (radians: 0 looks +z, π/2 +x). */
export function facingOf(yaw: number): number {
  const v = AIM_VECTORS[((yaw % AIM_VECTORS.length) + AIM_VECTORS.length) % AIM_VECTORS.length] ?? AIM_VECTORS[0]!;
  return Math.atan2(v[0], v[1]);
}

/**
 * Which way a lift's top landing is from its car (a unit step along x or z, mm axes): the nearest
 * deck level with its top. Its guide rails and the car's frame go on the far side.
 */
export function liftLanding(lift: campaign.TraversalLift, decks: readonly campaign.TraversalDeck[]): { x: number; z: number } {
  const c = campaign.areaCentre(lift.area);
  let best = Number.POSITIVE_INFINITY;
  let out = { x: 0, z: -1 };
  for (const d of decks) {
    if (d.y !== lift.top) continue;
    const at = campaign.areaCentre(d.area);
    const ux = at.x - c.x;
    const uz = at.z - c.z;
    const dist = Math.hypot(ux, uz);
    if (dist >= best) continue;
    best = dist;
    out = Math.abs(ux) >= Math.abs(uz) ? { x: Math.sign(ux) || 1, z: 0 } : { x: 0, z: Math.sign(uz) || 1 };
  }
  return out;
}
