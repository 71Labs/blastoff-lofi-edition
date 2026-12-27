/**
 * The side activities as the client shows them (game-core campaign/side.ts, trials.ts,
 * fishing.ts): pure maths over the chapter's content and the sim's state, no React, no three.js
 * (side-view.test.mts).
 *
 * - Trials: the panel under the pill while a course runs (`trialPanel`: its gates, the clock's
 *   medal still in reach, the targets) and the finish card (`trialResult`: the time, the medal it
 *   earned, a new best or a new medal and its scrap).
 * - Fishing: the reel's meter (`reelMeter`: the safe band 120 to 900 of 1000, the tension, the
 *   fish's run and how far it's reeled in), and a catch's card (`catchCard`).
 * - Cards: the events that put a card up (`sideCards`): a catch, a lore entry (Boulder's decodes at
 *   8, 16 and 24 fragments; Pema's network), a skin; the lore and the skin wait for a
 *   conversation to close.
 */
import { campaign } from "@lofi/game-core";

type Chapter = campaign.ChapterWorld;
type State = campaign.CampaignWorldState;

/* ------------------------------------------------------------------ trials */

export type Medal = campaign.Medal;

export interface MedalTarget {
  medal: 1 | 2 | 3;
  label: string;
  ticks: number;
}

/** A course's medal times, gold first (none without medals). */
export function medalTargets(course: Pick<campaign.TrialCourse, "medals">): MedalTarget[] {
  const m = course.medals;
  if (!m) return [];
  return [
    { medal: 3, label: "Gold", ticks: m.gold },
    { medal: 2, label: "Silver", ticks: m.silver },
    { medal: 1, label: "Bronze", ticks: m.bronze },
  ];
}

/** The best medal still in reach with the clock at `ticks` (0: none left, or no medals). */
export function medalInReach(course: Pick<campaign.TrialCourse, "medals">, ticks: number): Medal {
  const m = course.medals;
  if (!m) return 0;
  return ticks <= m.gold ? 3 : ticks <= m.silver ? 2 : ticks <= m.bronze ? 1 : 0;
}

export interface TrialPanelView {
  course: number;
  name: string;
  giver: string;
  /** At the wheel (gates on the roads) or on foot (rings). */
  drive: boolean;
  /** The checkpoints (the last is the finish), the next one (0-based). */
  gates: number;
  next: number;
  /** "Gate 3 of 10", "Ring 2 of 8 · Crane top", "Finish". */
  progress: string;
  best: number;
  /** The best's medal, and the best medal the clock can still make. */
  bestMedal: Medal;
  reach: Medal;
}

/** The trial under way as its panel shows it (null when none runs). */
export function trialPanel(chapter: Pick<Chapter, "trials">, state: Pick<State, "trial" | "side" | "tick">): TrialPanelView | null {
  const t = state.trial;
  const course = t.active ? chapter.trials[t.id] : undefined;
  if (!course) return null;
  const gates = course.checkpoints.length;
  const next = Math.min(t.next, gates - 1);
  const drive = course.drive !== undefined;
  const label = course.checkpoints[next]?.label;
  const progress = next === gates - 1 ? "Finish" : drive ? `Gate ${next + 1} of ${gates}` : `Ring ${next + 1} of ${gates - 1}${label ? ` · ${label}` : ""}`;
  const best = campaign.trialBest(state as State, t.id);
  return {
    course: t.id,
    name: course.name,
    giver: course.giver,
    drive,
    gates,
    next,
    progress,
    best,
    bestMedal: campaign.medalOf(course, best),
    reach: medalInReach(course, state.tick - t.startTick),
  };
}

export const sameTrialPanel = (a: TrialPanelView | null, b: TrialPanelView | null): boolean =>
  a === b || (a !== null && b !== null && a.course === b.course && a.next === b.next && a.best === b.best && a.reach === b.reach && a.progress === b.progress);

export interface TrialResult {
  course: number;
  name: string;
  ticks: number;
  /** The medal this run earned, and whether it's a medal you hadn't had (then the scrap it paid). */
  medal: Medal;
  newMedal: boolean;
  scrap: number;
  best: number;
  newBest: boolean;
}

/**
 * A finish (its "trial-finish" event) as the card shows it: `events` the ones logged with it
 * (the same tick: "trial-medal" and its "item" scrap).
 */
export function trialResult(chapter: Pick<Chapter, "trials">, finish: campaign.WorldEvent, events: readonly campaign.WorldEvent[], best: number): TrialResult | null {
  const course = chapter.trials[finish.index];
  if (finish.kind !== "trial-finish" || !course) return null;
  const ticks = finish.ticks ?? 0;
  const medalEvent = events.find((e) => e.kind === "trial-medal" && e.index === finish.index);
  const scrap = medalEvent ? events.filter((e) => e.kind === "item" && e.id === "scrap" && (e.amount ?? 0) > 0).reduce((n, e) => n + (e.amount ?? 0), 0) : 0;
  return {
    course: finish.index,
    name: course.name,
    ticks,
    medal: campaign.medalOf(course, ticks),
    newMedal: medalEvent !== undefined,
    scrap,
    best: best < 0 ? ticks : best,
    newBest: best < 0 || ticks <= best,
  };
}

/* ------------------------------------------------------------------ fishing */

export interface ReelMeter {
  phase: campaign.FishingPhase;
  /** 0..1 of the line's strength: the tension, the safe band's ends. */
  tension: number;
  min: number;
  max: number;
  /** Where the tension sits: under the band (it slips), in it, near the top (it'll snap) or over. */
  zone: "slack" | "safe" | "strain";
  /** The fish is running (pulling the line out). */
  running: boolean;
  /** Reeled in, 0..1. */
  progress: number;
  /** A bite's hook window left (0..1), -1 when there's no bite. */
  hook: number;
}

/** Of the band's width, the top share that reads as strain (it's about to snap). */
export const STRAIN_SHARE = 0.18;

/** The line out as the reel's meter shows it. */
export function reelMeter(v: campaign.FishingView, hookTicks: number): ReelMeter {
  const full = 1000;
  const top = v.tensionMax - (v.tensionMax - v.tensionMin) * STRAIN_SHARE;
  const zone = v.tension < v.tensionMin ? "slack" : v.tension > top ? "strain" : "safe";
  return {
    phase: v.phase,
    tension: Math.max(0, Math.min(1, v.tension / full)),
    min: v.tensionMin / full,
    max: v.tensionMax / full,
    zone: v.phase === "reel" ? zone : "safe",
    running: v.running,
    progress: Math.max(0, Math.min(1, v.progress / campaign.FISH_PROGRESS)),
    hook: v.phase === "bite" && hookTicks > 0 ? Math.max(0, Math.min(1, v.hookLeft / hookTicks)) : -1,
  };
}

/** The meter in whole steps (the HUD re-renders on a step, not every tick). */
export function meterKey(m: ReelMeter | null): string {
  if (!m) return "";
  const q = (x: number) => Math.round(x * 100);
  return `${m.phase}:${q(m.tension)}:${m.zone}:${m.running ? 1 : 0}:${q(m.progress)}:${m.hook < 0 ? -1 : Math.round(m.hook * 20)}`;
}

/** What a lost fish says (fish-lost's why). */
export function lostLine(why: string | undefined): string | null {
  switch (why) {
    case "missed":
      return "Missed the bite";
    case "slack":
      return "Too slack: it slipped the hook";
    case "snap":
      return "Too tight: the line snapped";
    case "away":
      return "It got away";
    case "hit":
      return "Line lost";
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ cards */

export type SideCard =
  | { kind: "catch"; id: string; name: string; blurb: string; caught: number; first: boolean; scrap: number; species: number }
  | { kind: "lore"; id: string; title: string; text: string; from: string | null; fromName: string | null; fragments: number | null }
  | { kind: "skin"; id: string; name: string; blurb: string };

/** Boulder's decodes: how many fragments each needs (the journal's "8 of 24"). */
const LORE_FRAGMENTS: Readonly<Record<string, number>> = {
  [campaign.CH1_LORE_IDS.rollCall]: 8,
  [campaign.CH1_LORE_IDS.secondSignal]: 16,
  [campaign.CH1_LORE_IDS.core]: 24,
};

/** The cards a tick's events put up, in order (a catch, a lore entry, a skin). */
export function sideCards(chapter: Pick<Chapter, "fishing" | "story">, events: readonly campaign.WorldEvent[]): SideCard[] {
  const out: SideCard[] = [];
  for (const e of events) {
    if (e.kind === "fish-catch") {
      const sp = chapter.fishing?.species[e.index];
      if (!sp) continue;
      const first = e.text === "new";
      const scrap = first ? sp.scrap : 0;
      out.push({ kind: "catch", id: sp.id, name: sp.name, blurb: sp.blurb, caught: e.amount ?? 1, first, scrap, species: e.index });
    } else if (e.kind === "lore") {
      const d = chapter.story?.lore.find((l) => l.id === e.id);
      if (!d) continue;
      const fromName = d.from ? (chapter.story?.npcs.find((n) => n.id === d.from)?.name ?? null) : null;
      out.push({ kind: "lore", id: d.id, title: d.title, text: d.text, from: d.from, fromName, fragments: LORE_FRAGMENTS[d.id] ?? null });
    } else if (e.kind === "cosmetic") {
      const c = chapter.story?.cosmetics.find((k) => k.id === e.id);
      if (!c) continue;
      out.push({ kind: "skin", id: c.id, name: c.name, blurb: c.blurb });
    }
  }
  return out;
}

/** A card that reads at length (lore, a skin) waits for the game: it's a dialog. A catch's is a toast-card. */
export const modalCard = (c: SideCard): boolean => c.kind !== "catch";

/* ------------------------------------------------------------------ the catch log */

export interface CatchRow {
  id: string;
  /** Null until caught: a silhouette and "???". */
  name: string | null;
  blurb: string | null;
  caught: number;
  where: string;
}

/** The journal's catch log: every species in order, its shoals, a silhouette until caught. */
export function catchRows(chapter: Pick<Chapter, "fishing">, state: State): CatchRow[] {
  const f = chapter.fishing;
  if (!f) return [];
  return campaign.catchLog(f, state).map((c) => ({ id: c.id, name: c.name, blurb: c.blurb, caught: c.caught, where: c.shoals.join(", ") }));
}

/* ------------------------------------------------------------------ the line in the world */

/** The float lands at least this far and at most this far out (m), toward the shoal. */
export const CAST_MIN = 4;
export const CAST_MAX = 9;

/**
 * Where the float lands (m, on the water): from where you stand toward the shoal's middle, clamped
 * to CAST_MIN..CAST_MAX out; over the shoal itself (a boat in it) straight ahead of `facing`.
 */
export function castLanding(from: { x: number; z: number }, shoal: { x: number; z: number }, facing: number, waterY: number): { x: number; y: number; z: number } {
  let dx = shoal.x - from.x;
  let dz = shoal.z - from.z;
  const d = Math.hypot(dx, dz);
  if (d < CAST_MIN) {
    dx = Math.sin(facing);
    dz = Math.cos(facing);
    const out = (CAST_MIN + CAST_MAX) / 2;
    return { x: from.x + dx * out, y: waterY, z: from.z + dz * out };
  }
  const out = Math.min(CAST_MAX, d);
  return { x: from.x + (dx / d) * out, y: waterY, z: from.z + (dz / d) * out };
}

/** The float in flight, `t` of the way (0..1) from the rod's tip to where it lands: an arc `lift` m over the straight line at its middle. */
export function castArc(tip: { x: number; y: number; z: number }, land: { x: number; y: number; z: number }, t: number, lift: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  const k = Math.max(0, Math.min(1, t));
  out.x = tip.x + (land.x - tip.x) * k;
  out.z = tip.z + (land.z - tip.z) * k;
  out.y = tip.y + (land.y - tip.y) * k + 4 * lift * k * (1 - k);
  return out;
}
