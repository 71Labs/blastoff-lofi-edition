/**
 * Campaign: the story layer, put together: the crew and talk points (npcs.ts), the dialogue graph
 * (dialogue.ts), the quests (quests.ts), the workbench's upgrades and the cosmetics (upgrades.ts).
 * A chapter authors StoryDefs (chapters/ch1/npcs.ts, dialogue.ts, quests.ts); resolveStory checks
 * and resolves them (every id, every line and choice leads somewhere, every speaker known).
 *
 * The state is state.story (quests, the tracked quest, the lines seen, the talk points, the talk
 * focus, upgrades, cosmetics) and state.dialogue (the open conversation). StoryEffect is the
 * objects' Effect (objects.ts applyEffect) plus the story's own:
 *
 *   startQuest, advanceQuest, trackQuest   the quests (quests.ts)
 *   startDialogue                          opens a conversation (a radio call)
 *   giveCosmetic                           a staff skin owned ("cosmetic" event)
 *   unlockUpgrade                          a workbench tier unlocked ("upgrade-unlock" event)
 *   openWorkbench                          the workbench sheet ("workbench-open" event; sets the
 *                                          "workbench-used" flag)
 *   completeChapter                        the chapter's end: its flag ("chapter-complete") and
 *                                          a "chapter-complete" event
 *
 * Lore (side.ts LoreDef: journal entries a condition unlocks, chapter 1's Boulder decoding the
 * fragments) is the story's content too; its state is state.side.lore.
 *
 * stepStory runs at the end of every tick (and of a conversation's tick): the quests settle, the
 * talk points move to the spots their conditions give, and the talk focus is found. A fresh
 * state's story is fingerprinted when it is made (`fresh`), so the sim hashes the story only once
 * it differs from a new game's.
 */
import { standY } from "../open-world/footing";
import type { OpenWorld } from "../open-world/world";
import { type ConversationDef, type ChapterDialogue, type DialogueState, dialogueInts, endConversation, openConversation, pickConversation, resolveDialogue } from "./dialogue";
import type { ChapterEncounters } from "./encounters";
import { FNV_SEED, fnvInts, hex8 } from "./imath";
import { type Effect, setFlag } from "./interactables";
import { type ChapterNpc, type NpcDef, type NpcState, faceNpc, freshNpcs, npcInts, resolveNpcs, syncNpcs, talkFocus } from "./npcs";
import { type ObjectsCtx, applyEffect } from "./objects";
import { type QuestDef, type QuestState, advanceQuest, inactiveQuest, questInts, startQuest, stepQuests, trackQuest } from "./quests";
import { LORE_MAX_CHARS, type LoreDef } from "./side";
import type { CampaignWorldState } from "./sim";
import type { TrialCourse } from "./trials";
import { type CosmeticDef, type CosmeticState, type UpgradeDef, type UpgradeState, UPGRADES_V1, freshCosmetics, freshUpgrades } from "./upgrades";

/* ------------------------------------------------------------------ effects */

export type StoryEffect =
  | Effect
  | { kind: "startQuest"; quest: string }
  /** Completes the quest's current stage (or jumps to stage `to`, its id). */
  | { kind: "advanceQuest"; quest: string; to?: string }
  | { kind: "trackQuest"; quest: string }
  | { kind: "startDialogue"; conversation: string }
  | { kind: "giveCosmetic"; cosmetic: string }
  | { kind: "unlockUpgrade"; unlock: string }
  | { kind: "openWorkbench" }
  | { kind: "completeChapter" };

/** The flag the chapter's end sets, and the one the workbench's first use sets. */
export const CHAPTER_COMPLETE_FLAG = "chapter-complete";
export const WORKBENCH_USED_FLAG = "workbench-used";

/* ------------------------------------------------------------------ what a chapter authors */

export interface Speaker {
  name: string;
  characterId: string | null;
}

export interface StoryDefs {
  npcs: NpcDef[];
  conversations: ConversationDef[];
  quests: QuestDef[];
  upgrades?: readonly UpgradeDef[];
  cosmetics: CosmeticDef[];
  /** The skin owned and equipped in a new game. */
  defaultCosmetic: string;
  /** Voices that aren't talk points (the player). */
  speakers: Record<string, Speaker>;
  /** Journal entries unlocked by conditions (side.ts). */
  lore?: LoreDef[];
}

export interface ChapterStory {
  npcs: ChapterNpc[];
  dialogue: ChapterDialogue;
  quests: QuestDef[];
  upgrades: readonly UpgradeDef[];
  cosmetics: CosmeticDef[];
  defaultCosmetic: string;
  /** Every voice: the talk points (by id) and the authored ones. */
  speakers: Record<string, Speaker>;
  /** Journal entries unlocked by conditions (side.ts), in the order the journal shows them. */
  lore: LoreDef[];
}

/** Resolves and checks a chapter's story on its world (throws on anything that doesn't resolve). */
export function resolveStory(defs: StoryDefs, world: OpenWorld): ChapterStory {
  const npcs = resolveNpcs(defs.npcs, world);
  const speakers: Record<string, Speaker> = {};
  for (const n of npcs) speakers[n.id] = { name: n.name, characterId: n.characterId };
  for (const [id, s] of Object.entries(defs.speakers)) speakers[id] = s;
  const dialogue = resolveDialogue(
    defs.conversations,
    npcs.map((n) => n.id),
    Object.keys(speakers),
  );
  const fail = (why: string): never => {
    throw new Error(`campaign story: ${why}`);
  };
  const questIds = new Set<string>();
  for (const q of defs.quests) {
    if (questIds.has(q.id)) fail(`quest ${q.id} twice`);
    questIds.add(q.id);
    if (q.stages.length === 0) fail(`quest ${q.id} has no stages`);
    const stageIds = new Set<string>();
    for (const s of q.stages) {
      if (stageIds.has(s.id)) fail(`quest ${q.id}: stage ${s.id} twice`);
      stageIds.add(s.id);
      if (s.objectives.length === 0) fail(`quest ${q.id}: stage ${s.id} has no objectives`);
      if (s.objectives.every((o) => o.optional)) fail(`quest ${q.id}: stage ${s.id} has only optional objectives`);
      const objIds = new Set<string>();
      for (const o of s.objectives) {
        if (objIds.has(o.id)) fail(`quest ${q.id}: objective ${o.id} twice`);
        objIds.add(o.id);
      }
    }
  }
  const cosmetics = new Set(defs.cosmetics.map((c) => c.id));
  if (!cosmetics.has(defs.defaultCosmetic)) fail(`no cosmetic ${defs.defaultCosmetic}`);
  const upgrades = defs.upgrades ?? UPGRADES_V1;
  const unlocks = new Set(upgrades.flatMap((u) => u.tiers.map((t) => t.unlock).filter((x): x is string => x !== undefined)));
  // Every effect's reference resolves.
  const npcIds = new Set(npcs.map((n) => n.id));
  const check = (e: StoryEffect, where: string): void => {
    if ((e.kind === "startQuest" || e.kind === "advanceQuest" || e.kind === "trackQuest") && !questIds.has(e.quest)) fail(`${where}: no quest ${e.quest}`);
    if (e.kind === "advanceQuest" && e.to !== undefined && !defs.quests.find((q) => q.id === e.quest)!.stages.some((s) => s.id === e.to)) fail(`${where}: no stage ${e.to}`);
    if (e.kind === "startDialogue" && dialogue.conversationIndex[e.conversation] === undefined) fail(`${where}: no conversation ${e.conversation}`);
    if (e.kind === "giveCosmetic" && !cosmetics.has(e.cosmetic)) fail(`${where}: no cosmetic ${e.cosmetic}`);
    if (e.kind === "unlockUpgrade" && !unlocks.has(e.unlock)) fail(`${where}: no upgrade unlock ${e.unlock}`);
  };
  const goalNpcs = (g: QuestDef["stages"][number]["objectives"][number]["goal"], where: string): void => {
    if (g.kind === "talk" && !npcIds.has(g.npc)) fail(`${where}: no talk point ${g.npc}`);
    if (g.kind === "any" || g.kind === "all") for (const x of g.of) goalNpcs(x, where);
  };
  for (const q of defs.quests) {
    for (const e of q.rewards) check(e, `quest ${q.id}`);
    for (const s of q.stages) {
      for (const e of [...(s.onEnter ?? []), ...(s.onComplete ?? [])]) check(e, `quest ${q.id} ${s.id}`);
      for (const o of s.objectives) goalNpcs(o.goal, `quest ${q.id} ${s.id}`);
    }
  }
  for (const l of dialogue.lines) {
    for (const e of l.effects) check(e, l.id);
    for (const c of l.choices) for (const e of c.effects) check(e, l.id);
  }
  for (const n of npcs) for (const e of n.use ?? []) check(e, n.id);
  const loreIds = new Set<string>();
  for (const l of defs.lore ?? []) {
    if (loreIds.has(l.id)) fail(`lore ${l.id} twice`);
    loreIds.add(l.id);
    if (l.title.length === 0 || l.text.length === 0 || l.text.length > LORE_MAX_CHARS) fail(`lore ${l.id} is ${l.text.length} characters`);
    if (l.from !== null && !npcIds.has(l.from)) fail(`lore ${l.id}: no talk point ${l.from}`);
  }
  return { npcs, dialogue, quests: defs.quests, upgrades, cosmetics: defs.cosmetics, defaultCosmetic: defs.defaultCosmetic, speakers, lore: (defs.lore ?? []).map((l) => ({ ...l })) };
}

/* ------------------------------------------------------------------ state */

export interface StoryState {
  /** Per quest (story.quests order). */
  quests: QuestState[];
  /** The tracked quest (an index), -1 none. */
  tracked: number;
  /** Lines seen (their full ids, sorted). */
  seen: string[];
  /** Per talk point (story.npcs order). */
  npcs: NpcState[];
  /** The talk point an Interact press would talk to (an index), -1 none: found at the end of each tick (not hashed: it follows from the rest). */
  talk: number;
  upgrades: UpgradeState;
  cosmetics: CosmeticState;
  /** A new game's story fingerprint (storyKey): the sim hashes the story once it differs from it. */
  fresh: string;
}

/** A story with nothing in it (a chapter without one). */
export function emptyStory(): StoryState {
  const s: StoryState = { quests: [], tracked: -1, seen: [], npcs: [], talk: -1, upgrades: { levels: [], unlocked: [] }, cosmetics: { owned: [], equipped: "" }, fresh: "" };
  s.fresh = storyKey(s, null);
  return s;
}

const stringInts = (s: string, out: number[]): void => {
  out.push(s.length);
  for (let i = 0; i < s.length; i += 1) out.push(s.charCodeAt(i));
};

/** The ints that pin the story (not the talk focus, not `fresh`) and the open conversation. */
export function storyInts(st: StoryState, dialogue: DialogueState | null): number[] {
  const out: number[] = [st.quests.length];
  for (const q of st.quests) out.push(...questInts(q));
  out.push(st.tracked, st.seen.length);
  for (const id of st.seen) stringInts(id, out);
  out.push(st.npcs.length);
  for (const n of st.npcs) out.push(...npcInts(n));
  out.push(st.upgrades.levels.length, ...st.upgrades.levels, st.upgrades.unlocked.length);
  for (const id of st.upgrades.unlocked) stringInts(id, out);
  out.push(st.cosmetics.owned.length);
  for (const id of st.cosmetics.owned) stringInts(id, out);
  stringInts(st.cosmetics.equipped, out);
  out.push(...dialogueInts(dialogue));
  return out;
}

export function storyKey(st: StoryState, dialogue: DialogueState | null): string {
  return hex8(fnvInts(FNV_SEED, storyInts(st, dialogue)));
}

/** Whether a state's story (and conversation) is still a new game's. */
export function storyUntouched(state: Pick<CampaignWorldState, "story" | "dialogue">): boolean {
  return storyKey(state.story, state.dialogue) === state.story.fresh;
}

/* ------------------------------------------------------------------ the context */

/** What the story needs from the sim (sim.ts builds it once per chapter). */
export interface StoryCtx {
  story: ChapterStory;
  world: OpenWorld;
  objects: ObjectsCtx | null;
  encounters: ChapterEncounters | null;
  trials: readonly TrialCourse[];
  /** Index by id. */
  npcIndex: Record<string, number>;
  questIndex: Record<string, number>;
  standY: (x: number, z: number) => number;
  /** Applies a StoryEffect (applyStoryEffect). */
  apply: (state: CampaignWorldState, e: StoryEffect) => void;
  faceNpc: (state: CampaignWorldState, i: number, toward: { x: number; z: number } | null) => void;
}

export function storyCtx(story: ChapterStory, world: OpenWorld, objects: ObjectsCtx | null, encounters: ChapterEncounters | null, trials: readonly TrialCourse[]): StoryCtx {
  const npcIndex: Record<string, number> = {};
  story.npcs.forEach((n, i) => (npcIndex[n.id] = i));
  const questIndex: Record<string, number> = {};
  story.quests.forEach((q, i) => (questIndex[q.id] = i));
  const sc: StoryCtx = {
    story,
    world,
    objects,
    encounters,
    trials,
    npcIndex,
    questIndex,
    standY: (x, z) => standY(world, x, z),
    apply: (state, e) => applyStoryEffect(sc, state, e),
    faceNpc: (state, i, toward) => faceNpc(story.npcs, state, i, toward),
  };
  return sc;
}

/** A new game's story: the `auto` quests begun (their events dropped), every talk point at its spot. */
export function freshStory(sc: StoryCtx, state: CampaignWorldState): StoryState {
  const story = sc.story;
  state.story = {
    quests: story.quests.map((q) => inactiveQuest(q.id)),
    tracked: -1,
    seen: [],
    npcs: [],
    talk: -1,
    upgrades: freshUpgrades(story.upgrades),
    cosmetics: freshCosmetics(story.defaultCosmetic),
    fresh: "",
  };
  state.story.npcs = freshNpcs(story.npcs, state);
  const events = state.events;
  state.events = [];
  for (const q of story.quests) if (q.auto) startQuest(sc, state, q.id);
  state.events = events;
  // The talk points where the begun quests put them.
  state.story.npcs = freshNpcs(story.npcs, state);
  state.story.fresh = storyKey(state.story, null);
  return state.story;
}

/* ------------------------------------------------------------------ effects */

/** Applies a story effect (an object's Effect through objects.ts applyEffect). */
export function applyStoryEffect(sc: StoryCtx, state: CampaignWorldState, e: StoryEffect): void {
  switch (e.kind) {
    case "startQuest":
      startQuest(sc, state, e.quest);
      return;
    case "advanceQuest":
      advanceQuest(sc, state, e.quest, e.to);
      return;
    case "trackQuest":
      trackQuest(sc, state, e.quest);
      return;
    case "startDialogue": {
      const c = sc.story.dialogue.conversationIndex[e.conversation];
      if (c !== undefined && !state.dialogue) openConversation(sc, state, c, sc.story.dialogue.conversations[c]!.npc);
      return;
    }
    case "giveCosmetic": {
      const c = state.story.cosmetics;
      if (c.owned.includes(e.cosmetic)) return;
      c.owned.push(e.cosmetic);
      state.events.push({ kind: "cosmetic", index: -1, id: e.cosmetic });
      return;
    }
    case "unlockUpgrade":
      if (setFlag(state.story.upgrades.unlocked, e.unlock)) state.events.push({ kind: "upgrade-unlock", index: -1, id: e.unlock });
      return;
    case "openWorkbench":
      if (setFlag(state.flags, WORKBENCH_USED_FLAG)) state.events.push({ kind: "flag", index: -1, id: WORKBENCH_USED_FLAG, amount: 1 });
      state.events.push({ kind: "workbench-open", index: -1 });
      return;
    case "completeChapter":
      if (setFlag(state.flags, CHAPTER_COMPLETE_FLAG)) {
        state.events.push({ kind: "flag", index: -1, id: CHAPTER_COMPLETE_FLAG, amount: 1 });
        state.events.push({ kind: "chapter-complete", index: -1, id: CHAPTER_COMPLETE_FLAG });
      }
      return;
    default:
      if (sc.objects) applyEffect(sc.objects, state, e, -1);
      else if (e.kind === "setFlag" || e.kind === "toggleFlag") setFlag(state.flags, e.flag, e.kind === "toggleFlag" ? !state.flags.includes(e.flag) : (e.value ?? true));
  }
}

/* ------------------------------------------------------------------ talking and the tick */

/**
 * An Interact press with talk point i in focus: a prop with a use applies it; otherwise its
 * conversation opens (the talk point met, its conversations counted, turned toward you). False
 * when it has nothing to say.
 */
export function pressTalk(sc: StoryCtx, state: CampaignWorldState, i: number): boolean {
  const npc = sc.story.npcs[i];
  const st = state.story.npcs[i];
  if (!npc || !st || st.spot < 0 || state.dialogue) return false;
  if (npc.use) {
    state.events.push({ kind: "interact", index: i, id: npc.id });
    st.met = true;
    for (const e of npc.use) applyStoryEffect(sc, state, e);
    return true;
  }
  const c = pickConversation(sc.story.dialogue, state, i);
  if (c < 0) return false;
  st.met = true;
  st.talks += 1;
  state.hold = { target: -1, ticks: 0 };
  faceNpc(sc.story.npcs, state, i, { x: state.player.body.x, z: state.player.body.z });
  openConversation(sc, state, c, i);
  return true;
}

/** Ends the open conversation at once (a respawn, the client leaving): its remaining lines unseen. */
export function closeDialogue(sc: StoryCtx, state: CampaignWorldState): void {
  endConversation(sc, state);
}

/** The story's tick: the quests settle, the talk points move to their spots, the talk focus is found. */
export function stepStory(sc: StoryCtx, state: CampaignWorldState): void {
  stepQuests(sc, state);
  syncNpcs(sc.story.npcs, state);
  state.story.talk = talkFocus(sc.story.npcs, state);
}
