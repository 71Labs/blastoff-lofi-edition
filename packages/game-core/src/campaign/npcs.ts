/**
 * Campaign: the crew and the other talk points (a chapter authors them: chapters/ch1/npcs.ts;
 * story.ts resolves them; the sim runs them each tick). Integer millimetres, deterministic.
 *
 * A talk point is something an Interact press on your feet talks to or uses:
 *
 *   crew       a crew member: a kinematic body (a circle of bodyRadiusMilli, bodyHeightMilli tall)
 *              the player can't walk through and a car stops at; it never fights, and foes ignore
 *              it. Talking picks the first of its conversations whose condition holds (dialogue.ts).
 *   recording  a message left behind (Tashi's): no body, a conversation like a crew member's.
 *   prop       a thing with a conversation (the crew pod's staff) or a use (`use`: the workbench).
 *
 * Each has a home spot and spots per quest stage (`spots`: the last whose `when` holds wins, else
 * home), a talk radius, a facing, a `present` condition (absent: no body, no talk) and a prompt.
 * Its state (state.story.npcs): the spot it is at (-1 absent, 0 home, k the k-th of `spots`), where
 * that puts it, the way it faces (toward you while you talk), how many conversations it has
 * started, and whether you've met it. The talk point an Interact press would use is
 * state.story.talk: in reach (talkRadius horizontally, talkRiseMilli vertically), faced (within
 * FACING_CONE, unless you're nearly on top of it), the nearest, the lowest index on a tie; it
 * takes the press over the world objects' focus when its priority (60) is higher than the
 * object's (a lever 50, a cache 40, a door 30; a beacon's 100 is higher), or equal and nearer.
 */
import { standY } from "../open-world/footing";
import { aimToward } from "../open-world/imath";
import type { OpenWorld } from "../open-world/world";
import { type Condition, FACING_CONE, aimGap, checkCondition } from "./interactables";
import { freeOnFeet } from "./objects";
import type { CampaignWorldState } from "./sim";
import type { StoryEffect } from "./story";

/* ------------------------------------------------------------------ rules */

export interface NpcRules {
  bodyRadiusMilli: number;
  bodyHeightMilli: number;
  talkRadiusMilli: number;
  talkRiseMilli: number;
  /** A talk point's priority against the world objects' (objects.ts: beacon 100, lever 50, cache 40, log 35, door 30). */
  priority: number;
}

export const NPC_RULES_V1: Readonly<NpcRules> = Object.freeze({
  bodyRadiusMilli: 400,
  bodyHeightMilli: 1800,
  talkRadiusMilli: 2200,
  talkRiseMilli: 1500,
  priority: 60,
});

/* ------------------------------------------------------------------ what a chapter authors (mm) */

export type TalkPointKind = "crew" | "recording" | "prop";

export interface NpcSpotDef {
  /** Its spot while this holds (the last of `spots` whose condition holds wins; none: home). */
  when?: Condition;
  x: number;
  z: number;
  /** Its feet (default the ground or deck there). */
  y?: number;
  /** The way it faces (an aim step, 256 a turn). */
  yaw: number;
  /** Where it is, for the map and the journal ("The safehouse porch"). */
  label: string;
}

export interface NpcDef {
  id: string;
  kind: TalkPointKind;
  /** The roster (or community) model the client loads for it; null for a prop. */
  characterId: string | null;
  name: string;
  /** What it does for you, for the map and the journal. */
  role: string;
  district: string | null;
  home: NpcSpotDef;
  spots?: NpcSpotDef[];
  talkRadius?: number;
  /** The HUD's verb (default "Talk"). */
  prompt?: string;
  /** Other verbs while a condition holds (the last that holds wins). */
  prompts?: { when: Condition; prompt: string }[];
  /** Absent (no body, no talk) while this fails. */
  present?: Condition;
  /** A prop's use instead of a conversation (the workbench: openWorkbench). */
  use?: StoryEffect[];
}

/* ------------------------------------------------------------------ resolved */

export interface NpcSpot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  label: string;
  when?: Condition;
}

export interface ChapterNpc {
  id: string;
  kind: TalkPointKind;
  characterId: string | null;
  name: string;
  role: string;
  district: string | null;
  /** Home first (index 0), then the authored spots. */
  spots: NpcSpot[];
  talkRadius: number;
  prompt: string;
  prompts: { when: Condition; prompt: string }[];
  present?: Condition;
  use?: StoryEffect[];
  /** A crew member stands in the way (a kinematic body); a recording and a prop don't. */
  body: boolean;
}

export function resolveNpcs(defs: readonly NpcDef[], world: OpenWorld, rules: Readonly<NpcRules> = NPC_RULES_V1): ChapterNpc[] {
  const ids = new Set<string>();
  return defs.map((d) => {
    if (ids.has(d.id)) throw new Error(`campaign npcs: ${d.id} twice`);
    ids.add(d.id);
    const spot = (s: NpcSpotDef): NpcSpot => {
      const out: NpcSpot = { x: s.x, y: s.y ?? standY(world, s.x, s.z), z: s.z, yaw: ((s.yaw % 256) + 256) % 256, label: s.label };
      if (s.when) out.when = s.when;
      return out;
    };
    const npc: ChapterNpc = {
      id: d.id,
      kind: d.kind,
      characterId: d.characterId,
      name: d.name,
      role: d.role,
      district: d.district,
      spots: [spot(d.home), ...(d.spots ?? []).map(spot)],
      talkRadius: d.talkRadius ?? rules.talkRadiusMilli,
      prompt: d.prompt ?? "Talk",
      prompts: (d.prompts ?? []).map((p) => ({ ...p })),
      body: d.kind === "crew",
    };
    if (d.present) npc.present = d.present;
    if (d.use) npc.use = d.use;
    return npc;
  });
}

/* ------------------------------------------------------------------ state */

export interface NpcState {
  /** -1 absent, 0 home, k: its k-th authored spot. */
  spot: number;
  /** Where that spot puts it (its feet), and the way it faces. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Conversations started with it. */
  talks: number;
  met: boolean;
}

/** The spot npc should be at now: -1 absent, else the last authored spot whose condition holds, else home (0). */
export function npcSpotFor(npc: ChapterNpc, state: CampaignWorldState): number {
  if (npc.present && !checkCondition(npc.present, state)) return -1;
  for (let k = npc.spots.length - 1; k >= 1; k -= 1) {
    const w = npc.spots[k]!.when;
    if (!w || checkCondition(w, state)) return k;
  }
  return 0;
}

function placeAt(npc: ChapterNpc, st: NpcState, k: number): void {
  const s = npc.spots[Math.max(0, k)]!;
  st.spot = k;
  st.x = s.x;
  st.y = s.y;
  st.z = s.z;
  st.yaw = s.yaw;
}

/** Every talk point at the spot its conditions give (in a fresh state: no talks, not met). */
export function freshNpcs(npcs: readonly ChapterNpc[], state: CampaignWorldState): NpcState[] {
  return npcs.map((npc) => {
    const st: NpcState = { spot: 0, x: 0, y: 0, z: 0, yaw: 0, talks: 0, met: false };
    placeAt(npc, st, npcSpotFor(npc, state));
    return st;
  });
}

/** Moves every talk point to the spot its conditions give now (an "npc-move" event for each that moved). Not while one is in a conversation. */
export function syncNpcs(npcs: readonly ChapterNpc[], state: CampaignWorldState): void {
  const talking = state.dialogue?.npc ?? -1;
  npcs.forEach((npc, i) => {
    if (i === talking) return;
    const st = state.story.npcs[i]!;
    const k = npcSpotFor(npc, state);
    if (k === st.spot) return;
    placeAt(npc, st, k);
    state.events.push({ kind: "npc-move", index: i, id: npc.id, amount: k });
  });
}

/** Turns talk point i toward (x, z) (a conversation), or back to its spot's facing. */
export function faceNpc(npcs: readonly ChapterNpc[], state: CampaignWorldState, i: number, toward: { x: number; z: number } | null): void {
  const st = state.story.npcs[i];
  const npc = npcs[i];
  if (!st || !npc || st.spot < 0) return;
  if (toward === null) st.yaw = npc.spots[st.spot]!.yaw;
  else if (toward.x !== st.x || toward.z !== st.z) st.yaw = aimToward(toward.x - st.x, toward.z - st.z);
}

/** The HUD's verb for a talk point now. */
export function npcPrompt(npc: ChapterNpc, state: CampaignWorldState): string {
  for (let k = npc.prompts.length - 1; k >= 0; k -= 1) if (checkCondition(npc.prompts[k]!.when, state)) return npc.prompts[k]!.prompt;
  return npc.prompt;
}

/* ------------------------------------------------------------------ talking */

/**
 * The talk point an Interact press would talk to now, or -1: the player on its feet (on the
 * ground or a lift), a present talk point within its talkRadius horizontally and talkRiseMilli of
 * the feet, faced (within FACING_CONE, unless within 0.3 m), the nearest, the lowest index on a tie.
 */
export function talkFocus(npcs: readonly ChapterNpc[], state: CampaignWorldState, rules: Readonly<NpcRules> = NPC_RULES_V1): number {
  if (!freeOnFeet(state) || state.player.dead || state.dialogue) return -1;
  const b = state.player.body;
  let best = -1;
  let bestD = 0;
  for (let i = 0; i < npcs.length; i += 1) {
    const st = state.story.npcs[i]!;
    if (st.spot < 0) continue;
    const r = npcs[i]!.talkRadius;
    const dx = st.x - b.x;
    const dz = st.z - b.z;
    if (Math.abs(dx) > r || Math.abs(dz) > r || Math.abs(st.y - b.y) > rules.talkRiseMilli) continue;
    const d2 = dx * dx + dz * dz;
    if (d2 > r * r) continue;
    if (d2 > 300 * 300 && aimGap(aimToward(dx, dz), b.yaw) > FACING_CONE) continue;
    if (best >= 0 && d2 >= bestD) continue;
    best = i;
    bestD = d2;
  }
  return best;
}

/** The squared horizontal distance from the player to talk point i (for ranking it against an object). */
export function talkDistance2(state: CampaignWorldState, i: number): number {
  const st = state.story.npcs[i]!;
  const b = state.player.body;
  return (st.x - b.x) * (st.x - b.x) + (st.z - b.z) * (st.z - b.z);
}

/* ------------------------------------------------------------------ bodies */

/**
 * The crew member whose room (its radius plus `radius`) a body moving from (bx, bz) to (x, z)
 * with its feet at y (`height` tall) ends inside and nearer it than before, or -1.
 */
export function npcWalkedInto(npcs: readonly ChapterNpc[], state: CampaignWorldState, x: number, y: number, z: number, bx: number, bz: number, radius: number, height: number, rules: Readonly<NpcRules> = NPC_RULES_V1): number {
  if (x === bx && z === bz) return -1;
  const room = rules.bodyRadiusMilli + radius;
  for (let i = 0; i < npcs.length; i += 1) {
    const st = state.story.npcs[i]!;
    if (!npcs[i]!.body || st.spot < 0) continue;
    const dx = x - st.x;
    const dz = z - st.z;
    if (Math.abs(dx) >= room || Math.abs(dz) >= room) continue;
    if (y >= st.y + rules.bodyHeightMilli || y + height <= st.y) continue;
    const now = dx * dx + dz * dz;
    const was = (bx - st.x) * (bx - st.x) + (bz - st.z) * (bz - st.z);
    if (now < room * room && now < was) return i;
  }
  return -1;
}

export function npcInts(st: NpcState): number[] {
  return [st.spot, st.yaw, st.talks, st.met ? 1 : 0];
}
