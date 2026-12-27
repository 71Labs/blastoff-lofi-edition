/**
 * Campaign: quests, a stage machine (a chapter authors them: chapters/ch1/quests.ts; story.ts
 * resolves them; the sim steps them at the end of every tick, and after a conversation's tick).
 *
 * A quest has stages; a stage has objectives; an objective has a goal, the text the tracker shows,
 * a target for the compass (null none; unset: the talk point's spot, the encounter's centre, the
 * area's centre), and may be optional. A goal is one of
 *
 *   talk        a conversation with a talk point started after the stage began has ended
 *   flag        a flag is set (or, with value false, not)
 *   item        at least `min` of an item (its progress counts toward min)
 *   encounter   an encounter cleared (state.cleared)
 *   boss        a boss's encounter cleared, or (with `foe`) that kind of foe in it down
 *   trial       a trial's best time under `underTicks` (side.ts trialBest: kept per course)
 *   area        the player's body within `radius` of (x, z) (and minY..maxY; `driving`: at a wheel)
 *   tally       at least `min` of a side tally (side.ts: beacons lit, crew flags raised, fish species caught, gold
 *               medals, medals, lore entries; its progress counts toward min)
 *   any / all   of these
 *
 * Progress latches: an objective once done stays done. When every objective that isn't optional
 * is done, the stage's onComplete effects run and the next stage begins (its onEnter effects run;
 * a talk objective's baseline is the talk point's conversations so far); after the last, the
 * quest is complete: its rewards (story.ts StoryEffect: scrap, items, flags, cosmetics, upgrade
 * unlocks, the next quest) run. A quest starts by a startQuest effect, by itself in a new game
 * (`auto`), or when its `starts` condition first holds. Stages settle in one tick as far as their
 * objectives already hold (a save from before quests catches up).
 *
 * The tracked quest (state.story.tracked) is the one the HUD's tracker and compass follow: a new
 * main quest takes it, a side quest takes it when nothing is tracked; when it completes the next
 * active main quest (else the first active one) does. Events: quest-start, quest-stage (amount:
 * the stage), quest-complete, objective-update (text: the objective's id, amount: its progress).
 * The journal (journal()) is each started quest's summary and the journal lines of the stages
 * reached, then its `done` line.
 */
import type { FoeKind } from "./combat";
import { type Condition, type Item, checkCondition, hasFlag, itemCount } from "./interactables";
import { type Tally, tallyCount, trialBest } from "./side";
import type { CampaignWorldState, WorldEventKind } from "./sim";
import type { StoryCtx, StoryEffect } from "./story";

/* ------------------------------------------------------------------ what a chapter authors (mm) */

export type Objective =
  | { kind: "talk"; npc: string }
  | { kind: "flag"; flag: string; value?: boolean }
  | { kind: "item"; item: Item; min: number }
  | { kind: "encounter"; encounter: string }
  | { kind: "boss"; encounter: string; foe?: FoeKind }
  | { kind: "trial"; trial: string; underTicks: number }
  | { kind: "area"; x: number; z: number; radius: number; minY?: number; maxY?: number; driving?: boolean }
  | { kind: "tally"; tally: Tally; min: number }
  | { kind: "any"; of: readonly Objective[] }
  | { kind: "all"; of: readonly Objective[] };

export type ObjectiveKind = Objective["kind"];

export interface ObjectiveTarget {
  x: number;
  y: number;
  z: number;
}

export interface ObjectiveDef {
  id: string;
  /** The tracker's line ("Climb the relay mast to Pema"). */
  text: string;
  goal: Objective;
  /** The compass's target; null none; unset: derived from the goal. */
  target?: ObjectiveTarget | null;
  optional?: boolean;
}

export interface QuestStageDef {
  id: string;
  /** Added to the journal when the stage is reached. */
  journal: string;
  objectives: ObjectiveDef[];
  onEnter?: StoryEffect[];
  onComplete?: StoryEffect[];
}

export interface QuestDef {
  id: string;
  title: string;
  /** Who gives it (a talk point's id), null: the story itself. */
  giver: string | null;
  /** On the main path (the tracker prefers it). */
  main?: boolean;
  /** Not shown in the tracker or the journal (a title's bookkeeping). */
  hidden?: boolean;
  /** Started in a new game. */
  auto?: boolean;
  /** Started the first tick this holds. */
  starts?: Condition;
  /** The journal's first line. */
  summary: string;
  /** The journal's last line, once complete. */
  done: string;
  stages: QuestStageDef[];
  rewards: StoryEffect[];
}

/* ------------------------------------------------------------------ state */

export type QuestStatus = "inactive" | "active" | "complete";
export const QUEST_STATUSES: readonly QuestStatus[] = ["inactive", "active", "complete"];

export interface QuestState {
  id: string;
  status: QuestStatus;
  /** The current stage (stages.length once complete; 0 while inactive). */
  stage: number;
  /** Per objective of the current stage: done (latched), progress (an item's count toward min, else 0/1), baseline (a talk's: the talk point's conversations when the stage began). */
  done: number[];
  progress: number[];
  base: number[];
}

export function inactiveQuest(id: string): QuestState {
  return { id, status: "inactive", stage: 0, done: [], progress: [], base: [] };
}

export function questInts(q: QuestState): number[] {
  return [QUEST_STATUSES.indexOf(q.status), q.stage, q.done.length, ...q.done, ...q.progress, ...q.base];
}


/* ------------------------------------------------------------------ goals */

function emit(state: CampaignWorldState, kind: WorldEventKind, index: number, id: string, amount?: number, text?: string): void {
  const e: CampaignWorldState["events"][number] = { kind, index, id };
  if (amount !== undefined) e.amount = amount;
  if (text !== undefined) e.text = text;
  state.events.push(e);
}

/** A goal's progress now (0..of) and what counts as done (of). */
function goalProgress(sc: StoryCtx, state: CampaignWorldState, g: Objective, base: number): [number, number] {
  switch (g.kind) {
    case "talk": {
      const i = sc.npcIndex[g.npc] ?? -1;
      const st = state.story.npcs[i];
      // A conversation started after the stage began, and over (no conversation open with it).
      const done = st !== undefined && st.talks > base && state.dialogue?.npc !== i;
      return [done ? 1 : 0, 1];
    }
    case "flag":
      return [hasFlag(state.flags, g.flag) === (g.value ?? true) ? 1 : 0, 1];
    case "item":
      return [Math.min(g.min, itemCount(state.inventory, g.item)), g.min];
    case "encounter":
      return [state.cleared.includes(g.encounter) ? 1 : 0, 1];
    case "boss": {
      if (state.cleared.includes(g.encounter)) return [1, 1];
      if (g.foe === undefined) return [0, 1];
      const ce = sc.encounters;
      const e = ce ? ce.defs.findIndex((d) => d.id === g.encounter) : -1;
      if (!ce || e < 0) return [0, 1];
      for (let k = 0; k < ce.count[e]!; k += 1) {
        const f = state.foes[ce.first[e]! + k];
        if (f && f.kind === g.foe && (f.mode === "dead" || f.hp <= 0)) return [1, 1];
      }
      return [0, 1];
    }
    case "trial": {
      const k = sc.trials.findIndex((t) => t.id === g.trial);
      const best = k >= 0 ? trialBest(state, k) : -1;
      return [best >= 0 && best <= g.underTicks ? 1 : 0, 1];
    }
    case "tally":
      return [Math.min(g.min, tallyCount(sc, state, g.tally)), g.min];
    case "area": {
      const p = state.player;
      const b = p.body;
      const dx = b.x - g.x;
      const dz = b.z - g.z;
      const ok =
        dx * dx + dz * dz <= g.radius * g.radius && (g.minY === undefined || b.y >= g.minY) && (g.maxY === undefined || b.y <= g.maxY) && (g.driving !== true || p.mode === "drive");
      return [ok ? 1 : 0, 1];
    }
    case "any":
      return [g.of.some((x) => goalMet(sc, state, x, base)) ? 1 : 0, 1];
    case "all":
      return [g.of.every((x) => goalMet(sc, state, x, base)) ? 1 : 0, 1];
  }
}

function goalMet(sc: StoryCtx, state: CampaignWorldState, g: Objective, base: number): boolean {
  const [p, of] = goalProgress(sc, state, g, base);
  return p >= of;
}

/** A talk goal's talk point (the first talk inside an any/all), for its baseline and target. */
function talkNpcOf(g: Objective): string | null {
  if (g.kind === "talk") return g.npc;
  if (g.kind === "any" || g.kind === "all") {
    for (const x of g.of) {
      const n = talkNpcOf(x);
      if (n !== null) return n;
    }
  }
  return null;
}

/* ------------------------------------------------------------------ the machine */

function questIndex(sc: StoryCtx, id: string): number {
  return sc.questIndex[id] ?? -1;
}

/** Begins stage k of quest qi: its objectives fresh (a talk's baseline the talk point's conversations so far), its onEnter effects. */
function enterStage(sc: StoryCtx, state: CampaignWorldState, qi: number, k: number): void {
  const def = sc.story.quests[qi]!;
  const q = state.story.quests[qi]!;
  const stage = def.stages[k]!;
  q.stage = k;
  q.done = stage.objectives.map(() => 0);
  q.progress = stage.objectives.map(() => 0);
  q.base = stage.objectives.map((o) => {
    const npc = talkNpcOf(o.goal);
    const i = npc === null ? -1 : (sc.npcIndex[npc] ?? -1);
    return i >= 0 ? state.story.npcs[i]!.talks : 0;
  });
  for (const e of stage.onEnter ?? []) sc.apply(state, e);
}

/** Starts quest `id` (inactive only): its first stage; it takes the tracker if it is main or nothing is tracked. False if it can't. */
export function startQuest(sc: StoryCtx, state: CampaignWorldState, id: string): boolean {
  const qi = questIndex(sc, id);
  const q = state.story.quests[qi];
  if (!q || q.status !== "inactive") return false;
  const def = sc.story.quests[qi]!;
  q.status = "active";
  emit(state, "quest-start", qi, def.id, 0, def.title);
  if (!def.hidden) {
    const tracked = state.story.tracked >= 0 ? sc.story.quests[state.story.tracked] : undefined;
    const trackedLive = tracked !== undefined && state.story.quests[state.story.tracked]!.status === "active";
    if (!trackedLive || (def.main && !tracked?.main)) state.story.tracked = qi;
  }
  enterStage(sc, state, qi, 0);
  return true;
}

/** The tracker's next quest after one completes: the first active main one, else the first active one shown, else -1. */
function nextTracked(sc: StoryCtx, state: CampaignWorldState): number {
  const qs = state.story.quests;
  const defs = sc.story.quests;
  for (let i = 0; i < qs.length; i += 1) if (qs[i]!.status === "active" && defs[i]!.main && !defs[i]!.hidden) return i;
  for (let i = 0; i < qs.length; i += 1) if (qs[i]!.status === "active" && !defs[i]!.hidden) return i;
  return -1;
}

/** Completes quest qi's current stage: its onComplete effects, then the next stage or the quest's end (its rewards). */
function finishStage(sc: StoryCtx, state: CampaignWorldState, qi: number, to?: number): void {
  const def = sc.story.quests[qi]!;
  const q = state.story.quests[qi]!;
  const stage = def.stages[q.stage]!;
  for (const e of stage.onComplete ?? []) sc.apply(state, e);
  const next = to ?? q.stage + 1;
  if (next < def.stages.length) {
    enterStage(sc, state, qi, next);
    emit(state, "quest-stage", qi, def.id, next, def.stages[next]!.id);
    return;
  }
  q.status = "complete";
  q.stage = def.stages.length;
  q.done = [];
  q.progress = [];
  q.base = [];
  emit(state, "quest-complete", qi, def.id, def.stages.length, def.title);
  if (state.story.tracked === qi) state.story.tracked = -1;
  for (const e of def.rewards) sc.apply(state, e);
  if (state.story.tracked === -1 || state.story.quests[state.story.tracked]?.status !== "active") state.story.tracked = nextTracked(sc, state);
}

/** Moves quest `id` on (an advanceQuest effect): its current stage complete, or straight to stage `to` (its id). False if it isn't active. */
export function advanceQuest(sc: StoryCtx, state: CampaignWorldState, id: string, to?: string): boolean {
  const qi = questIndex(sc, id);
  const q = state.story.quests[qi];
  if (!q || q.status !== "active") return false;
  const def = sc.story.quests[qi]!;
  const k = to === undefined ? undefined : def.stages.findIndex((s) => s.id === to);
  if (k !== undefined && k < 0) return false;
  finishStage(sc, state, qi, k);
  return true;
}

/** Updates an active quest's objectives (latching), and finishes its stage when every required one is done; true when it moved on. */
function settleQuest(sc: StoryCtx, state: CampaignWorldState, qi: number): boolean {
  const def = sc.story.quests[qi]!;
  const q = state.story.quests[qi]!;
  if (q.status !== "active") return false;
  const stage = def.stages[q.stage]!;
  let required = true;
  stage.objectives.forEach((o, k) => {
    if (q.done[k] === 1) return;
    const [p] = goalProgress(sc, state, o.goal, q.base[k]!);
    const met = goalMet(sc, state, o.goal, q.base[k]!);
    if (met) {
      q.done[k] = 1;
      q.progress[k] = p;
      emit(state, "objective-update", qi, def.id, p, o.id);
    } else {
      if (p !== q.progress[k]) {
        q.progress[k] = p;
        emit(state, "objective-update", qi, def.id, p, o.id);
      }
      if (!o.optional) required = false;
    }
  });
  if (!required) return false;
  finishStage(sc, state, qi);
  return true;
}

/** The quests' tick: those whose `starts` now holds begin; every active one settles as far as it goes. */
export function stepQuests(sc: StoryCtx, state: CampaignWorldState): void {
  const defs = sc.story.quests;
  const qs = state.story.quests;
  const limit = defs.reduce((n, d) => n + d.stages.length + 1, 1);
  for (let round = 0; round < limit; round += 1) {
    let moved = false;
    for (let i = 0; i < defs.length; i += 1) {
      const d = defs[i]!;
      if (qs[i]!.status === "inactive" && d.starts && checkCondition(d.starts, state)) moved = startQuest(sc, state, d.id) || moved;
    }
    for (let i = 0; i < defs.length; i += 1) moved = settleQuest(sc, state, i) || moved;
    if (!moved) return;
  }
}

/** Makes quest `id` the tracked one (active, shown); false if it can't be. */
export function trackQuest(sc: StoryCtx, state: CampaignWorldState, id: string): boolean {
  const qi = questIndex(sc, id);
  if (qi < 0 || state.story.quests[qi]!.status !== "active" || sc.story.quests[qi]!.hidden) return false;
  state.story.tracked = qi;
  return true;
}

/* ------------------------------------------------------------------ for the client */

export interface ObjectiveView {
  id: string;
  text: string;
  kind: ObjectiveKind;
  optional: boolean;
  done: boolean;
  progress: number;
  of: number;
  target: ObjectiveTarget | null;
}

export interface QuestView {
  id: string;
  index: number;
  title: string;
  giver: string | null;
  main: boolean;
  status: QuestStatus;
  stage: number;
  stageId: string | null;
  stages: number;
  objectives: ObjectiveView[];
}

/** The compass target an objective points at now (its own, or derived from the goal). */
function targetOf(sc: StoryCtx, state: CampaignWorldState, o: ObjectiveDef): ObjectiveTarget | null {
  return o.target !== undefined ? o.target : goalTarget(sc, state, o.goal);
}

/** A goal's place: a talk point where it stands, an encounter's centre, an area's centre, a trial's marker, the nearest unlit beacon; any or all: its first part that has one. */
function goalTarget(sc: StoryCtx, state: CampaignWorldState, g: Objective): ObjectiveTarget | null {
  if (g.kind === "any" || g.kind === "all") {
    for (const x of g.of) {
      const t = goalTarget(sc, state, x);
      if (t) return t;
    }
    return null;
  }
  const npc = talkNpcOf(g);
  if (npc !== null) {
    const st = state.story.npcs[sc.npcIndex[npc] ?? -1];
    return st && st.spot >= 0 ? { x: st.x, y: st.y, z: st.z } : null;
  }
  if (g.kind === "encounter" || g.kind === "boss") {
    const d = sc.encounters?.defs.find((x) => x.id === g.encounter);
    return d ? { x: d.x, y: sc.standY(d.x, d.z), z: d.z } : null;
  }
  if (g.kind === "area") return { x: g.x, y: g.minY ?? sc.standY(g.x, g.z), z: g.z };
  if (g.kind === "trial") {
    const t = sc.trials.find((x) => x.id === g.trial);
    return t ? { ...t.start } : null;
  }
  if (g.kind === "tally" && g.tally === "beacons" && sc.objects) {
    // The nearest beacon not yet lit.
    const b = state.player.body;
    let best: ObjectiveTarget | null = null;
    let bestD = 0;
    for (const bc of sc.objects.objects.beacons) {
      if (state.props.used[bc.interactable] === 1) continue;
      const d = (bc.at.x - b.x) * (bc.at.x - b.x) + (bc.at.z - b.z) * (bc.at.z - b.z);
      if (best && d >= bestD) continue;
      best = { ...bc.at };
      bestD = d;
    }
    return best;
  }
  if (g.kind === "tally" && g.tally === "outposts" && sc.objects) {
    // The nearest crew flag not yet raised.
    const b = state.player.body;
    let best: ObjectiveTarget | null = null;
    let bestD = 0;
    sc.objects.objects.interactables.forEach((it, i) => {
      if (it.kind !== "crew-flag" || state.props.used[i] === 1) return;
      const d = (it.pos.x - b.x) * (it.pos.x - b.x) + (it.pos.z - b.z) * (it.pos.z - b.z);
      if (best && d >= bestD) return;
      best = { ...it.pos };
      bestD = d;
    });
    return best;
  }
  return null;
}

/** Quest i as the tracker and the journal show it. */
export function questView(sc: StoryCtx, state: CampaignWorldState, i: number): QuestView {
  const def = sc.story.quests[i]!;
  const q = state.story.quests[i]!;
  const stage = q.status === "active" ? def.stages[q.stage] : undefined;
  return {
    id: def.id,
    index: i,
    title: def.title,
    giver: def.giver,
    main: def.main === true,
    status: q.status,
    stage: q.stage,
    stageId: stage?.id ?? null,
    stages: def.stages.length,
    objectives: (stage?.objectives ?? []).map((o, k) => {
      const done = q.done[k] === 1;
      const [p, of] = done ? [q.progress[k]!, q.progress[k]!] : goalProgress(sc, state, o.goal, q.base[k]!);
      return { id: o.id, text: o.text, kind: o.goal.kind, optional: o.optional === true, done, progress: done ? Math.max(p, of) : p, of: done ? Math.max(p, of) : of, target: done ? null : targetOf(sc, state, o) };
    }),
  };
}

/** The tracked quest, or null. */
export function trackedQuest(sc: StoryCtx, state: CampaignWorldState): QuestView | null {
  const i = state.story.tracked;
  return i >= 0 && state.story.quests[i]?.status === "active" ? questView(sc, state, i) : null;
}

/** Where the compass points: the tracked quest's first required objective not done that has a target, else its first optional one; null none. */
export function compassTarget(sc: StoryCtx, state: CampaignWorldState): (ObjectiveTarget & { objective: string; quest: string }) | null {
  const v = trackedQuest(sc, state);
  if (!v) return null;
  for (const optional of [false, true]) {
    for (const o of v.objectives) if (!o.done && o.optional === optional && o.target) return { ...o.target, objective: o.id, quest: v.id };
  }
  return null;
}

export interface JournalEntry {
  id: string;
  title: string;
  main: boolean;
  status: QuestStatus;
  /** The summary, each reached stage's line, and the done line once complete. */
  lines: string[];
}

/** The journal: every started quest that isn't hidden (main ones first, then in authored order). */
export function journal(sc: StoryCtx, state: CampaignWorldState): JournalEntry[] {
  const out: JournalEntry[] = [];
  const defs = sc.story.quests;
  for (const main of [true, false]) {
    defs.forEach((d, i) => {
      const q = state.story.quests[i]!;
      if (q.status === "inactive" || d.hidden || (d.main === true) !== main) return;
      const reached = q.status === "complete" ? d.stages.length : q.stage + 1;
      const lines = [d.summary, ...d.stages.slice(0, reached).map((s) => s.journal)];
      if (q.status === "complete") lines.push(d.done);
      out.push({ id: d.id, title: d.title, main, status: q.status, lines });
    });
  }
  return out;
}
