/**
 * Campaign: dialogue, a node graph (a chapter authors it: chapters/ch1/dialogue.ts; story.ts
 * resolves it). Deterministic, JSON-safe content; the open conversation is state.dialogue.
 *
 *   conversation  who it is with (a talk point's id, or null: opened by a startDialogue effect),
 *                 when it may be had (a Condition), whether it is had once (`once`: not again once
 *                 its first line has been seen), and its lines in order.
 *   line          a node: a speaker (a talk point's id, "lofi", "tashi"), its text (at most
 *                 DIALOGUE_MAX_CHARS), `via` (a radio call, a recording), the next line (default
 *                 the one after it in its conversation; null ends it; "conv:line" jumps to another
 *                 conversation's), optional choices, a condition (`requires`: skipped to its next
 *                 when it fails) and effects (story.ts StoryEffect: the objects' Effects plus
 *                 startQuest, advanceQuest, giveCosmetic, openWorkbench and the rest), applied as it
 *                 is shown.
 *   choice        its text, the line it leads to (default the next), a condition (hidden when it
 *                 fails) and effects (applied when it is picked).
 *
 * Talking to a talk point opens the first of its conversations (in authored order) whose
 * condition holds and that isn't a spent `once` one. While a conversation is open the sim freezes
 * the world (foes, vehicles, fuses, the trial's clock: state.tick doesn't move) and the input
 * only drives the conversation: after minTicks on a line, an Interact, attack or jump press
 * advances it (or picks the highlighted choice); `choiceStep` moves the highlight, `choose` picks
 * a choice at once. Every line shown is kept in state.story.seen (its full id "conv:line",
 * sorted; saved). Events: dialogue-start (id: the talk point, text: the conversation),
 * dialogue-line (id: the line), dialogue-choice (id: the line, amount: the choice), dialogue-end.
 */
import { type Condition, checkCondition, setFlag } from "./interactables";
import type { CampaignWorldState } from "./sim";
import type { StoryCtx, StoryEffect } from "./story";

export const DIALOGUE_MAX_CHARS = 140;

export interface DialogueRules {
  /** A line can't be advanced before it has been shown this many ticks. */
  minTicks: number;
}

export const DIALOGUE_RULES_V1: Readonly<DialogueRules> = Object.freeze({ minTicks: 12 });

/* ------------------------------------------------------------------ what a chapter authors */

export type LineVia = "radio" | "recording";

export interface DialogueChoiceDef {
  text: string;
  /** A line id in this conversation, "conv:line" in another, null: the end; default the line after. */
  next?: string | null;
  requires?: Condition;
  effects?: StoryEffect[];
}

export interface DialogueLineDef {
  /** Unique in its conversation (default its 1-based place, "1", "2"...). */
  id?: string;
  speaker: string;
  text: string;
  via?: LineVia;
  next?: string | null;
  choices?: DialogueChoiceDef[];
  requires?: Condition;
  effects?: StoryEffect[];
}

export interface ConversationDef {
  id: string;
  /** The talk point it is had with (its id), or null (opened by a startDialogue effect). */
  with: string | null;
  when?: Condition;
  once?: boolean;
  lines: DialogueLineDef[];
}

/* ------------------------------------------------------------------ resolved */

export interface DialogueChoice {
  text: string;
  /** A line index, -1: the end. */
  next: number;
  requires?: Condition;
  effects: StoryEffect[];
}

export interface DialogueLine {
  /** "conv:line". */
  id: string;
  conversation: number;
  speaker: string;
  text: string;
  via: LineVia | null;
  /** A line index, -1: the end. */
  next: number;
  choices: DialogueChoice[];
  requires?: Condition;
  effects: StoryEffect[];
}

export interface Conversation {
  id: string;
  with: string | null;
  /** Its talk point (an index into story.npcs), -1 none. */
  npc: number;
  when?: Condition;
  once: boolean;
  /** Its first line (an index into lines) and how many it has. */
  first: number;
  count: number;
}

export interface ChapterDialogue {
  conversations: Conversation[];
  lines: DialogueLine[];
  /** Line index by full id. */
  lineIndex: Record<string, number>;
  /** Conversation index by id. */
  conversationIndex: Record<string, number>;
}

/** Resolves a chapter's conversations: ids unique, every next and choice leads to a line, speakers known, every line short enough. Throws on a broken graph. */
export function resolveDialogue(defs: readonly ConversationDef[], npcIds: readonly string[], speakers: readonly string[]): ChapterDialogue {
  const conversations: Conversation[] = [];
  const lines: DialogueLine[] = [];
  const lineIndex: Record<string, number> = {};
  const conversationIndex: Record<string, number> = {};
  const fail = (why: string): never => {
    throw new Error(`campaign dialogue: ${why}`);
  };
  const localIds = defs.map((c) => c.lines.map((l, k) => l.id ?? String(k + 1)));
  defs.forEach((c, ci) => {
    if (conversationIndex[c.id] !== undefined) fail(`conversation ${c.id} twice`);
    if (c.id.includes(":")) fail(`conversation id ${c.id} has a colon`);
    if (c.lines.length === 0) fail(`${c.id} has no lines`);
    conversationIndex[c.id] = ci;
    const npc = c.with === null ? -1 : npcIds.indexOf(c.with);
    if (c.with !== null && npc < 0) fail(`${c.id} is with ${c.with}, no such talk point`);
    const conv: Conversation = { id: c.id, with: c.with, npc, once: c.once === true, first: lines.length, count: c.lines.length };
    if (c.when) conv.when = c.when;
    conversations.push(conv);
    c.lines.forEach((_, k) => {
      const id = `${c.id}:${localIds[ci]![k]}`;
      if (lineIndex[id] !== undefined) fail(`line ${id} twice`);
      lineIndex[id] = lines.length + k;
    });
    lines.push(...c.lines.map((): DialogueLine => ({ id: "", conversation: ci, speaker: "", text: "", via: null, next: -1, choices: [], effects: [] })));
  });
  const target = (ci: number, ref: string | null | undefined, after: number): number => {
    if (ref === null) return -1;
    if (ref === undefined) return after;
    const full = ref.includes(":") ? ref : `${defs[ci]!.id}:${ref}`;
    const i = lineIndex[full];
    return i === undefined ? fail(`${defs[ci]!.id} leads to ${ref}, no such line`) : i;
  };
  defs.forEach((c, ci) => {
    const conv = conversations[ci]!;
    c.lines.forEach((l, k) => {
      const at = conv.first + k;
      const after = k + 1 < c.lines.length ? at + 1 : -1;
      if (!speakers.includes(l.speaker)) fail(`${c.id} line ${k + 1}: no speaker ${l.speaker}`);
      if (l.text.length === 0 || l.text.length > DIALOGUE_MAX_CHARS) fail(`${c.id} line ${k + 1} is ${l.text.length} characters`);
      const line: DialogueLine = {
        id: `${c.id}:${localIds[ci]![k]}`,
        conversation: ci,
        speaker: l.speaker,
        text: l.text,
        via: l.via ?? null,
        next: target(ci, l.next, after),
        choices: (l.choices ?? []).map((ch) => {
          if (ch.text.length === 0 || ch.text.length > DIALOGUE_MAX_CHARS) fail(`${c.id} line ${k + 1}: a choice is ${ch.text.length} characters`);
          const out: DialogueChoice = { text: ch.text, next: target(ci, ch.next, after), effects: ch.effects ?? [] };
          if (ch.requires) out.requires = ch.requires;
          return out;
        }),
        effects: l.effects ?? [],
      };
      if (l.requires) line.requires = l.requires;
      lines[at] = line;
    });
  });
  return { conversations, lines, lineIndex, conversationIndex };
}

/* ------------------------------------------------------------------ state */

/** The open conversation (state.dialogue). */
export interface DialogueState {
  conversation: number;
  /** The line shown (an index into the chapter's lines). */
  line: number;
  /** The talk point it is with (an index into story.npcs), -1 none (a radio call). */
  npc: number;
  /** The line's choices that are offered (their indices), and the highlighted one (an index into those). */
  choices: number[];
  choice: number;
  /** Ticks the line has been shown. */
  ticks: number;
}

export function dialogueInts(d: DialogueState | null): number[] {
  if (!d) return [0];
  return [1, d.conversation, d.line, d.npc, d.choice, d.ticks, d.choices.length, ...d.choices];
}

/** Whether a line has been seen (its full id). */
export const lineSeen = (state: CampaignWorldState, id: string): boolean => state.story.seen.includes(id);

/** The conversation talking to talk point `npc` would open now, or -1. */
export function pickConversation(dlg: ChapterDialogue, state: CampaignWorldState, npc: number): number {
  for (let c = 0; c < dlg.conversations.length; c += 1) {
    const conv = dlg.conversations[c]!;
    if (conv.npc !== npc || conv.npc < 0) continue;
    if (conv.once && lineSeen(state, dlg.lines[conv.first]!.id)) continue;
    if (conv.when && !checkCondition(conv.when, state)) continue;
    return c;
  }
  return -1;
}

/** Opens conversation c (with talk point npc, -1 none): its first line that may be shown. False if one is open already or none may be shown. */
export function openConversation(sc: StoryCtx, state: CampaignWorldState, c: number, npc: number): boolean {
  const dlg = sc.story.dialogue;
  const conv = dlg.conversations[c];
  if (!conv || state.dialogue) return false;
  state.dialogue = { conversation: c, line: -1, npc, choices: [], choice: 0, ticks: 0 };
  state.events.push({ kind: "dialogue-start", index: c, id: npc >= 0 ? sc.story.npcs[npc]!.id : "", text: conv.id });
  enterLine(sc, state, conv.first);
  return true;
}

/** Shows line i (or the first after it that may be shown): seen, its effects, its choices; past the end, the conversation ends. */
function enterLine(sc: StoryCtx, state: CampaignWorldState, i: number): void {
  const dlg = sc.story.dialogue;
  let at = i;
  for (let guard = 0; at >= 0 && guard <= dlg.lines.length; guard += 1) {
    const l = dlg.lines[at]!;
    if (!l.requires || checkCondition(l.requires, state)) break;
    at = l.next;
  }
  const d = state.dialogue;
  if (!d) return;
  if (at < 0) {
    endConversation(sc, state);
    return;
  }
  const l = dlg.lines[at]!;
  d.line = at;
  d.ticks = 0;
  d.choice = 0;
  d.choices = [];
  setFlag(state.story.seen, l.id);
  state.events.push({ kind: "dialogue-line", index: at, id: l.id });
  for (const e of l.effects) sc.apply(state, e);
  // The effects may have ended it (a teleport doesn't; nothing else should).
  if (!state.dialogue) return;
  l.choices.forEach((ch, k) => {
    if (!ch.requires || checkCondition(ch.requires, state)) d.choices.push(k);
  });
}

/** Ends the open conversation: the talk point faces its spot's way again; a "dialogue-end" event. */
export function endConversation(sc: StoryCtx, state: CampaignWorldState): void {
  const d = state.dialogue;
  if (!d) return;
  state.dialogue = null;
  const conv = sc.story.dialogue.conversations[d.conversation]!;
  if (d.npc >= 0) sc.faceNpc(state, d.npc, null);
  state.events.push({ kind: "dialogue-end", index: d.conversation, id: d.npc >= 0 ? sc.story.npcs[d.npc]!.id : "", text: conv.id });
}

/** What the open conversation reads this tick. */
export interface DialogueInput {
  /** Interact, attack or jump pressed. */
  advance: boolean;
  /** Pick the offered choice at this place at once. */
  choose?: number;
  /** -1 / +1: move the highlight. */
  choiceStep?: number;
}

/** One tick of the open conversation. */
export function stepDialogue(sc: StoryCtx, state: CampaignWorldState, inp: DialogueInput, rules: Readonly<DialogueRules> = DIALOGUE_RULES_V1): void {
  const d = state.dialogue;
  if (!d) return;
  d.ticks += 1;
  const dlg = sc.story.dialogue;
  const l = dlg.lines[d.line]!;
  if (d.choices.length > 0 && inp.choiceStep !== undefined && inp.choiceStep !== 0) {
    const n = d.choices.length;
    d.choice = (((d.choice + Math.sign(inp.choiceStep)) % n) + n) % n;
  }
  if (d.ticks < rules.minTicks) return;
  let pick = -1;
  if (d.choices.length > 0) {
    if (inp.choose !== undefined && Number.isInteger(inp.choose) && inp.choose >= 0 && inp.choose < d.choices.length) pick = inp.choose;
    else if (inp.advance) pick = d.choice;
    if (pick < 0) return;
    const k = d.choices[pick]!;
    const ch = l.choices[k]!;
    state.events.push({ kind: "dialogue-choice", index: d.line, id: l.id, amount: k });
    for (const e of ch.effects) sc.apply(state, e);
    if (state.dialogue) enterLine(sc, state, ch.next);
    return;
  }
  if (inp.advance) enterLine(sc, state, l.next);
}

/* ------------------------------------------------------------------ for the client */

export interface DialogueView {
  conversation: string;
  line: string;
  speaker: string;
  /** The speaker's name and model (null: a prop or an unknown voice). */
  name: string;
  characterId: string | null;
  text: string;
  via: LineVia | null;
  choices: { text: string; index: number }[];
  /** The highlighted choice (an index into choices). */
  choice: number;
  /** Whether a press advances it now. */
  ready: boolean;
  /** The talk point it is with, -1 none. */
  npc: number;
}

/** What the dialogue sheet shows now, or null. */
export function dialogueView(sc: StoryCtx, state: CampaignWorldState, rules: Readonly<DialogueRules> = DIALOGUE_RULES_V1): DialogueView | null {
  const d = state.dialogue;
  if (!d) return null;
  const dlg = sc.story.dialogue;
  const l = dlg.lines[d.line]!;
  const who = sc.story.speakers[l.speaker];
  return {
    conversation: dlg.conversations[d.conversation]!.id,
    line: l.id,
    speaker: l.speaker,
    name: who?.name ?? l.speaker,
    characterId: who?.characterId ?? null,
    text: l.text,
    via: l.via,
    choices: d.choices.map((k, i) => ({ text: l.choices[k]!.text, index: i })),
    choice: d.choice,
    ready: d.ticks >= rules.minTicks,
    npc: d.npc,
  };
}
