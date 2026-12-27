/**
 * Campaign: the side activities' state and the 100% tracker (chapter 1: Boulder's lore, Juniper's
 * driving trials, Drift's fishing, Pema's beacon network; their quests are story quests,
 * chapters/ch1/quests.ts). state.side holds what isn't anywhere else:
 *
 *   bests     per trial course (chapter.trials order): its best time (ticks), -1 none. A finish
 *             under a medal time it hadn't reached pays the medal's scrap and a "trial-medal"
 *             event (index: the course, id: its id, amount: the medal, 1 bronze to 3 gold).
 *   catches   per fish species (chapter.fishing.species order): how many caught (fishing.ts).
 *   lore      journal entries unlocked (ids, sorted): a chapter's LoreDefs (story.lore) unlock the
 *             first tick their condition holds ("lore" event, id: the entry), so a save from
 *             before an entry existed catches up.
 *   fishing   the line out (fishing.ts), null none: not saved.
 *
 * A fresh state's side is all -1, 0, [] and null, and the sim hashes it only once it isn't.
 *
 * Tallies count what quests and the tracker ask for: beacons lit, species caught, gold medals,
 * medals of any kind, lore unlocked (the quests' "tally" objective). completion() is the
 * chapter's 100%: every category with its count and a weight; percent is 100 only when all of
 * it is done. Outposts count once their crew flags are up (their camps aren't camps); secrets are
 * the places of discovery found and the secret tins taken.
 */
import type { ChapterFishing, FishingState } from "./fishing";
import { fishingInts } from "./fishing";
import { type Condition, addItem, checkCondition } from "./interactables";
import type { CampaignWorldState } from "./sim";
import type { StoryCtx } from "./story";
import { type Medal, type TrialCourse, medalOf, medalScrapBetween } from "./trials";
import type { ChapterWorld } from "./world";

/* ------------------------------------------------------------------ state */

export interface SideState {
  /** Per trial course: its best (ticks), -1 none. */
  bests: number[];
  /** Per fish species: how many caught. */
  catches: number[];
  /** Lore entries unlocked (ids, sorted). */
  lore: string[];
  /** The line out, null none. */
  fishing: FishingState | null;
}

export function freshSide(courses: number, species: number): SideState {
  return { bests: new Array<number>(courses).fill(-1), catches: new Array<number>(species).fill(0), lore: [], fishing: null };
}

/** Whether the side state is a new game's. */
export function sideUntouched(s: SideState): boolean {
  return s.fishing === null && s.lore.length === 0 && s.bests.every((b) => b === -1) && s.catches.every((c) => c === 0);
}

const stringInts = (s: string, out: number[]): void => {
  out.push(s.length);
  for (let i = 0; i < s.length; i += 1) out.push(s.charCodeAt(i));
};

/** The ints that pin the side state in a state hash. */
export function sideInts(s: SideState): number[] {
  const out: number[] = [s.bests.length, ...s.bests, s.catches.length, ...s.catches, s.lore.length];
  for (const id of s.lore) stringInts(id, out);
  out.push(...fishingInts(s.fishing));
  return out;
}

/* ------------------------------------------------------------------ trials: bests and medals */

/** Course k's best (ticks), -1 none: the side's, or the trial tracker's while it's on that course (the better of the two). */
export function trialBest(state: Pick<CampaignWorldState, "side" | "trial">, k: number): number {
  const a = state.side?.bests[k] ?? -1;
  const b = state.trial && state.trial.id === k ? state.trial.bestTicks : -1;
  return a < 0 ? b : b < 0 ? a : Math.min(a, b);
}

/** A finish on course k in `ticks`: the best kept; a medal first reached pays its scrap ("trial-medal", "item"). */
export function recordTrial(courses: readonly TrialCourse[], state: CampaignWorldState, k: number, ticks: number, before: number): void {
  const course = courses[k];
  const side = state.side;
  if (!course || !side) return;
  while (side.bests.length < courses.length) side.bests.push(-1);
  const best = before < 0 ? ticks : Math.min(before, ticks);
  side.bests[k] = best;
  const was = medalOf(course, before);
  const now = medalOf(course, best);
  if (now <= was) return;
  state.events.push({ kind: "trial-medal", index: k, id: course.id, amount: now });
  const scrap = medalScrapBetween(course, was, now);
  if (scrap > 0) {
    addItem(state.inventory, "scrap", scrap);
    state.events.push({ kind: "item", index: -1, id: "scrap", amount: scrap });
  }
}

export interface TrialView {
  id: string;
  index: number;
  name: string;
  giver: string;
  /** At the wheel, and the vehicle kinds it allows (null: any car). */
  drive: boolean;
  kinds: string[] | null;
  best: number;
  medal: Medal;
  medals: { gold: number; silver: number; bronze: number } | null;
  gates: number;
  /** Running now: the next gate and the clock (ticks); else -1, -1. */
  next: number;
  clock: number;
}

/** Every course as the HUD and the journal show it. */
export function trialViews(chapter: ChapterWorld, state: CampaignWorldState): TrialView[] {
  return chapter.trials.map((c, k) => {
    const best = trialBest(state, k);
    const live = state.trial.active && state.trial.id === k;
    return {
      id: c.id,
      index: k,
      name: c.name,
      giver: c.giver,
      drive: c.drive !== undefined,
      kinds: c.drive?.kinds ? [...c.drive.kinds] : null,
      best,
      medal: medalOf(c, best),
      medals: c.medals ? { ...c.medals } : null,
      gates: c.checkpoints.length,
      next: live ? state.trial.next : -1,
      clock: live ? state.tick - state.trial.startTick : -1,
    };
  });
}

/* ------------------------------------------------------------------ lore */

export interface LoreDef {
  id: string;
  title: string;
  /** The entry (at most LORE_MAX_CHARS). */
  text: string;
  /** Who it came from (a talk point's id), null: found. */
  from: string | null;
  /** Unlocked the first tick this holds. */
  when: Condition;
}

export const LORE_MAX_CHARS = 320;

/** Unlocks every lore entry whose condition now holds ("lore" event each). */
export function stepLore(lore: readonly LoreDef[], state: CampaignWorldState): void {
  const side = state.side;
  if (!side || lore.length === 0) return;
  for (const d of lore) {
    if (side.lore.includes(d.id) || !checkCondition(d.when, state)) continue;
    let i = 0;
    while (i < side.lore.length && side.lore[i]! < d.id) i += 1;
    side.lore.splice(i, 0, d.id);
    state.events.push({ kind: "lore", index: lore.indexOf(d), id: d.id });
  }
}

export interface LoreEntry {
  id: string;
  title: string;
  text: string;
  from: string | null;
}

/** The journal's lore: the entries unlocked, in authored order. */
export function loreJournal(lore: readonly LoreDef[], state: CampaignWorldState): LoreEntry[] {
  return lore.filter((d) => state.side?.lore.includes(d.id)).map((d) => ({ id: d.id, title: d.title, text: d.text, from: d.from }));
}

/* ------------------------------------------------------------------ tallies */

export type Tally = "beacons" | "species" | "golds" | "medals" | "lore" | "outposts";

/** How many a tally counts now. */
export function tallyCount(sc: Pick<StoryCtx, "objects" | "trials">, state: CampaignWorldState, t: Tally): number {
  switch (t) {
    case "beacons": {
      const o = sc.objects?.objects;
      return o ? o.beacons.filter((b) => state.props.used[b.interactable] === 1).length : 0;
    }
    case "species":
      return state.side ? state.side.catches.filter((c) => c > 0).length : 0;
    case "golds":
      return sc.trials.filter((c, k) => medalOf(c, trialBest(state, k)) === 3).length;
    case "medals":
      return sc.trials.filter((c, k) => medalOf(c, trialBest(state, k)) > 0).length;
    case "lore":
      return state.side ? state.side.lore.length : 0;
    case "outposts": {
      const o = sc.objects?.objects;
      return o ? o.interactables.filter((it, i) => it.kind === "crew-flag" && state.props.used[i] === 1).length : 0;
    }
  }
}

/* ------------------------------------------------------------------ 100% */

export type CompletionId = "main" | "side" | "caches" | "fragments" | "logs" | "beacons" | "trials" | "medals" | "species" | "camps" | "bosses" | "outposts" | "secrets";

/** Each category's share of 100% (they sum to 100). */
export const COMPLETION_WEIGHTS: Readonly<Record<CompletionId, number>> = Object.freeze({
  main: 28,
  side: 13,
  caches: 7,
  fragments: 8,
  logs: 5,
  beacons: 6,
  trials: 4,
  medals: 7,
  species: 6,
  camps: 5,
  bosses: 5,
  outposts: 4,
  secrets: 2,
});

const COMPLETION_LABELS: Readonly<Record<CompletionId, string>> = Object.freeze({
  main: "Main story",
  side: "Side quests",
  caches: "Momo's caches",
  fragments: "Signal fragments",
  logs: "Audio logs",
  beacons: "Beacons lit",
  trials: "Trials finished",
  medals: "Gold medals",
  species: "Fish species",
  camps: "Camps cleared",
  bosses: "Bosses defeated",
  outposts: "Outposts taken",
  secrets: "Secrets found",
});

export interface CompletionItem {
  id: CompletionId;
  label: string;
  done: number;
  of: number;
  weight: number;
}

export interface Completion {
  items: CompletionItem[];
  /** Out of 100 000 (each category: floor(weight × 1000 × done / of)). */
  points: number;
  /** floor(points / 1000): 100 only when everything is done. */
  percent: number;
}

/** The chapter's 100% (a pure function of the content and the state). */
export function completion(chapter: ChapterWorld, state: CampaignWorldState): Completion {
  const story = chapter.story;
  const o = chapter.objects;
  const quests = story?.quests ?? [];
  const qs = state.story?.quests ?? [];
  const done = (pred: (i: number) => boolean, ids: readonly number[]): number => ids.filter(pred).length;
  const indices = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
  const mainQ = indices(quests.length).filter((i) => quests[i]!.main === true);
  const sideQ = indices(quests.length).filter((i) => quests[i]!.main !== true && quests[i]!.hidden !== true);
  const complete = (i: number): boolean => qs[i]?.status === "complete";
  const kindOf = (k: string): number[] => (o ? indices(o.interactables.length).filter((i) => o.interactables[i]!.kind === k) : []);
  const used = (i: number): boolean => state.props.used[i] === 1;
  const caches = kindOf("cache");
  const logs = kindOf("log");
  const beacons = kindOf("beacon");
  const frags = indices(o?.fragments.length ?? 0);
  const courses = chapter.trials;
  const medalled = indices(courses.length).filter((k) => courses[k]!.medals !== undefined);
  const species = indices(chapter.fishing?.species.length ?? 0);
  const defs = chapter.encounters?.defs ?? [];
  const camps = indices(defs.length).filter((e) => defs[e]!.kind === "camp");
  // An outpost is taken once its crew flag is up (its camp cleared first).
  const flags = kindOf("crew-flag");
  // Secrets: the places of discovery found, the secret tins taken.
  const finds = o?.discoveries ?? [];
  const tins = kindOf("tin");
  const bosses = indices(defs.length).filter((e) => defs[e]!.kind === "boss");
  const cleared = (e: number): boolean => state.cleared.includes(defs[e]!.id);
  const counts: Record<CompletionId, [number, number]> = {
    main: [done(complete, mainQ), mainQ.length],
    side: [done(complete, sideQ), sideQ.length],
    caches: [done(used, caches), caches.length],
    fragments: [done((k) => state.props.fragments[k] === 1, frags), frags.length],
    logs: [done(used, logs), logs.length],
    beacons: [done(used, beacons), beacons.length],
    trials: [done((k) => trialBest(state, k) >= 0, indices(courses.length)), courses.length],
    medals: [done((k) => medalOf(courses[k]!, trialBest(state, k)) === 3, medalled), medalled.length],
    species: [done((k) => (state.side?.catches[k] ?? 0) > 0, species), species.length],
    camps: [done(cleared, camps), camps.length],
    bosses: [done(cleared, bosses), bosses.length],
    outposts: [done(used, flags), flags.length],
    secrets: [finds.filter((d) => state.flags.includes(d.flag)).length + done(used, tins), finds.length + tins.length],
  };
  const items: CompletionItem[] = [];
  let points = 0;
  let weights = 0;
  for (const id of Object.keys(COMPLETION_WEIGHTS) as CompletionId[]) {
    const [d, of] = counts[id];
    if (of === 0) continue;
    const w = COMPLETION_WEIGHTS[id];
    items.push({ id, label: COMPLETION_LABELS[id], done: d, of, weight: w });
    points += Math.floor((w * 1000 * Math.min(d, of)) / of);
    weights += w;
  }
  // A chapter without some categories is graded on the rest (scaled to 100 000).
  if (weights > 0 && weights !== 100) points = Math.floor((points * 100) / weights);
  return { items, points, percent: Math.floor(points / 1000) };
}

/** What the fishing context reads of the side state (for the client: the species count). */
export function speciesCaught(fishing: ChapterFishing | undefined, state: CampaignWorldState): number {
  return fishing ? fishing.species.filter((_, i) => (state.side?.catches[i] ?? 0) > 0).length : 0;
}
