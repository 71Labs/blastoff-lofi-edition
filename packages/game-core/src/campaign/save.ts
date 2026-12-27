/**
 * Campaign: saves, version 3. A save is one compact JSON-safe object: progress across chapters
 * (unlocked, selected, cleared, checkpoints) plus a chapter's persistent state:
 *
 *   chapter      the chapter's id ("ch1"): a save for another chapter restores a fresh state
 *   respawn      the beacon rested at last (its id), null: the chapter's start
 *   pos          where the player stood, only when it stood on its feet on the ground (not on a lift,
 *                a ladder, a line, at the wheel, in a trial) clear of every vehicle's spot (the
 *                vehicles go back to their spots); null: at the respawn point
 *   hp, flags, inventory
 *   toggled      doors the other way from how they start, levers and valves on
 *   beacons      lit beacons (fast travel)
 *   collected    caches searched, audio logs played, fragments picked up (never back)
 *   broken       crates broken and barrels blown or lit (back when you rest at a beacon)
 *   drops        scrap lying where crates broke ([x, y, z, scrap])
 *   rules        rules fired
 *   trials       the best time (ticks) by course id, every course run (Nima's and Juniper's)
 *   camps        encounters cleared (their ids: the camps stay down; every other camp is back as
 *                it was, as after a rest); a boss's fight is an encounter too (bosses.ts): a fallen
 *                boss stays down, its arena open, and its flags ("dockwarden-defeated",
 *                "title-unplugged") are in `flags`; a fight under way isn't kept (it starts over)
 *   playSeconds  time played (the restored state's tick is playSeconds at the chapter's rate)
 *   story        the story: each quest begun (by id: active at a stage, by its id, with its
 *                objectives done, their progress and a talk's baseline; or complete), the tracked
 *                quest, the dialogue lines seen, each talk point met or talked to (by id: its
 *                conversations), the workbench's levels (by upgrade id) and unlocks, the staff
 *                skins owned and the one equipped. A conversation under way isn't kept (it starts
 *                over); the talk points stand where their quests put them.
 *   side         the catch log (fish caught by species id) and the lore entries unlocked; a line
 *                out isn't kept
 *
 * Older saves are read too: version 2 (no story) with a new game's story, whose stages catch up on
 * the first tick as far as the flags, items and cleared camps go.
 *
 * Everything is by content id, so a save survives content being added. restore() never throws:
 * a corrupt or unknown save (or one for another chapter) gives a fresh state; unknown ids are
 * left out; numbers are clamped to what the state allows.
 */
import { FLAG, blocked } from "../open-world/colliders";
import { inside } from "../open-world/field";
import { FOOTING, footingFor } from "../open-world/footing";
import { rimDistance, vehicleShape } from "../open-world/vehicles";
import { FNV_SEED, fnvInts, hex8 } from "./imath";
import { COUNT_ITEMS, type Inventory, setFlag } from "./interactables";
import { freshNpcs, talkFocus } from "./npcs";
import { OBJECT_RULES_V1, doorOpen, objectFocus, settleObjects } from "./objects";
import { QUEST_STATUSES, type QuestStatus } from "./quests";
import { sideUntouched, trialBest } from "./side";
import { CAMPAIGN_VEHICLE_RULES, type CampaignWorldState, createWorldState, objectsCtxOf, respawnSpot, restoreCleared, spawnVehicles, storyCtxOf, syncWorld } from "./sim";
import type { UpgradeId } from "./upgrades";
import type { ChapterWorld } from "./world";

export const CAMPAIGN_SAVE_VERSION = 3;

/** Progress across chapters. */
export interface CampaignProgress {
  unlocked: number;
  selected: number;
  cleared: number[];
  checkpoints: number[];
}

/**
 * The fields every save since v2 has. `version` is 2 in a v2 save; a v3 save (CampaignSaveV3, what
 * snapshot writes and readSave gives) has these and its story, so it can be read as one.
 */
export interface CampaignSaveV2 {
  version: 2 | 3;
  unlocked: number;
  selected: number;
  cleared: number[];
  checkpoints: number[];
  chapter: string;
  respawn: string | null;
  pos: { x: number; y: number; z: number; yaw: number } | null;
  hp: number;
  flags: string[];
  inventory: Inventory;
  toggled: string[];
  beacons: string[];
  collected: string[];
  broken: string[];
  drops: [number, number, number, number][];
  rules: string[];
  trials: Record<string, number>;
  camps: string[];
  playSeconds: number;
}

/** A quest begun, in a v3 save: active at a stage (its id) with its objectives (by id), or complete (stage null). */
export interface QuestSave {
  status: Exclude<QuestStatus, "inactive">;
  stage: string | null;
  /** The current stage's objectives done, and the progress and baselines that aren't 0. */
  done: string[];
  progress: Record<string, number>;
  base: Record<string, number>;
}

/** The story, in a v3 save (everything by id). */
export interface StorySave {
  quests: Record<string, QuestSave>;
  tracked: string | null;
  seen: string[];
  /** Talk points met or talked to: their conversations started, and met. */
  npcs: Record<string, { talks: number; met: boolean }>;
  upgrades: Partial<Record<UpgradeId, number>>;
  unlocked: string[];
  cosmetics: { owned: string[]; equipped: string | null };
}

/** The side activities, in a v3 save (by id). */
export interface SideSave {
  /** Fish caught, by species id (those caught only). */
  catches: Record<string, number>;
  /** Lore entries unlocked. */
  lore: string[];
}

export interface CampaignSaveV3 extends CampaignSaveV2 {
  version: 3;
  story: StorySave;
  /** The side activities (absent in a save from before them: none). */
  side?: SideSave;
}

export function emptySideSave(): SideSave {
  return { catches: {}, lore: [] };
}

/** A story with nothing in it: a new game's (restore keeps the chapter's own new-game story). */
export function emptyStorySave(): StorySave {
  return { quests: {}, tracked: null, seen: [], npcs: {}, upgrades: {}, unlocked: [], cosmetics: { owned: [], equipped: null } };
}

const NO_PROGRESS: CampaignProgress = { unlocked: 0, selected: 0, cleared: [], checkpoints: [] };

/** A save with nothing in it (a new game of `chapter`). */
export function freshSave(chapter = "ch1", progress: CampaignProgress = NO_PROGRESS): CampaignSaveV3 {
  return {
    version: 3,
    unlocked: progress.unlocked,
    selected: progress.selected,
    cleared: [...progress.cleared],
    checkpoints: [...progress.checkpoints],
    chapter,
    respawn: null,
    pos: null,
    hp: OBJECT_RULES_V1.playerMaxHp,
    flags: [],
    inventory: { scrap: 0, flasks: OBJECT_RULES_V1.startFlasks, maxFlasks: OBJECT_RULES_V1.startFlasks, fragments: 0, caches: 0, logs: [], keys: [] },
    toggled: [],
    beacons: [],
    collected: [],
    broken: [],
    drops: [],
    rules: [],
    trials: {},
    camps: [],
    playSeconds: 0,
    story: emptyStorySave(),
    side: emptySideSave(),
  };
}

/* ------------------------------------------------------------------ snapshot */

/** Whether the player stands where a save may put it back: on its feet on the ground, not in a trial, clear of every vehicle's spot. */
export function savableSpot(chapter: ChapterWorld, state: CampaignWorldState): boolean {
  const p = state.player;
  const b = p.body;
  if (p.mode !== "ground" || (b.mode !== "land" && b.mode !== "wade") || state.trial.active) return false;
  const clear = chapter.world.rules.bodyRadiusMilli + 300;
  return spawnVehicles(chapter).every((v) => rimDistance(vehicleShape(CAMPAIGN_VEHICLE_RULES, v), b.x, b.z) > clear);
}

/** A chapter's persistent state as a v3 save (with the progress across chapters, when given). */
export function snapshot(chapter: ChapterWorld, state: CampaignWorldState, progress: CampaignProgress = NO_PROGRESS): CampaignSaveV3 {
  const o = chapter.objects;
  const pr = state.props;
  const save = freshSave(chapter.id, progress);
  const b = state.player.body;
  save.respawn = o.beacons[state.respawn]?.id ?? null;
  save.pos = savableSpot(chapter, state) ? { x: b.x, y: b.y, z: b.z, yaw: b.yaw } : null;
  save.hp = state.player.hp;
  save.flags = [...state.flags];
  save.inventory = { ...state.inventory, logs: [...state.inventory.logs], keys: [...state.inventory.keys] };
  o.interactables.forEach((it, i) => {
    if (pr.used[i] !== 1) return;
    if (it.kind === "beacon") save.beacons.push(it.id);
    else if (it.kind === "cache" || it.kind === "log") save.collected.push(it.id);
    else save.toggled.push(it.id);
  });
  o.fragments.forEach((f, k) => {
    if (pr.fragments[k] === 1) save.collected.push(f.id);
  });
  o.crates.forEach((c, k) => {
    if (pr.crates[k] !== 0) save.broken.push(c.id);
  });
  o.barrels.forEach((c, k) => {
    if (pr.barrels[k] !== 0) save.broken.push(c.id);
  });
  save.drops = pr.drops.map((d) => [d.x, d.y, d.z, d.scrap]);
  o.objectRules.forEach((r, k) => {
    if (pr.rules[k] === 1) save.rules.push(r.id);
  });
  chapter.trials.forEach((c, k) => {
    const best = trialBest(state, k);
    if (best >= 0) save.trials[c.id] = best;
  });
  save.camps = [...state.cleared];
  save.playSeconds = Math.floor(state.tick / chapter.world.rules.tickHz);
  save.story = storySnapshot(chapter, state);
  save.side = sideSnapshot(chapter, state);
  return save;
}

/** The side activities' part of a save. */
function sideSnapshot(chapter: ChapterWorld, state: CampaignWorldState): SideSave {
  const out = emptySideSave();
  const side = state.side;
  if (!side) return out;
  chapter.fishing?.species.forEach((sp, k) => {
    const n = side.catches[k] ?? 0;
    if (n > 0) out.catches[sp.id] = n;
  });
  out.lore = [...side.lore];
  return out;
}

/** The story's part of a save. */
function storySnapshot(chapter: ChapterWorld, state: CampaignWorldState): StorySave {
  const out = emptyStorySave();
  const story = chapter.story;
  const st = state.story;
  if (!story || !st) return out;
  story.quests.forEach((d, i) => {
    const q = st.quests[i];
    if (!q || q.status === "inactive") return;
    const stage = q.status === "active" ? d.stages[q.stage] : undefined;
    const qs: QuestSave = { status: q.status, stage: stage?.id ?? null, done: [], progress: {}, base: {} };
    stage?.objectives.forEach((o, k) => {
      if (q.done[k] === 1) qs.done.push(o.id);
      if ((q.progress[k] ?? 0) !== 0) qs.progress[o.id] = q.progress[k]!;
      if ((q.base[k] ?? 0) !== 0) qs.base[o.id] = q.base[k]!;
    });
    out.quests[d.id] = qs;
  });
  out.tracked = st.tracked >= 0 ? (story.quests[st.tracked]?.id ?? null) : null;
  out.seen = [...st.seen];
  story.npcs.forEach((n, i) => {
    const ns = st.npcs[i];
    if (ns && (ns.talks > 0 || ns.met)) out.npcs[n.id] = { talks: ns.talks, met: ns.met };
  });
  story.upgrades.forEach((u, k) => {
    const level = st.upgrades.levels[k] ?? 0;
    if (level > 0) out.upgrades[u.id] = level;
  });
  out.unlocked = [...st.upgrades.unlocked];
  out.cosmetics = { owned: [...st.cosmetics.owned], equipped: st.cosmetics.equipped };
  return out;
}

/* ------------------------------------------------------------------ reading a save */

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const int = (x: unknown, lo: number, hi: number, fallback: number): number => (typeof x === "number" && Number.isInteger(x) ? Math.max(lo, Math.min(hi, x)) : fallback);
const ints = (x: unknown): number[] => (Array.isArray(x) ? x.filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0) : []);
const strings = (x: unknown): string[] => (Array.isArray(x) ? [...new Set(x.filter((s): s is string => typeof s === "string" && s.length > 0 && s.length <= 200))] : []);
const MAX_INT = 2_000_000_000;

function readProgress(x: Record<string, unknown>): CampaignProgress {
  return { unlocked: int(x.unlocked, 0, 1000, 0), selected: int(x.selected, 0, 1000, 0), cleared: ints(x.cleared), checkpoints: ints(x.checkpoints) };
}

function readInventory(x: unknown): Inventory {
  const inv = freshSave().inventory;
  if (!isObj(x)) return inv;
  for (const k of COUNT_ITEMS) inv[k] = int(x[k], 0, MAX_INT, inv[k]);
  inv.maxFlasks = Math.max(0, Math.min(inv.maxFlasks, 99));
  inv.flasks = Math.min(inv.flasks, inv.maxFlasks);
  inv.logs = strings(x.logs);
  inv.keys = strings(x.keys);
  return inv;
}

const sortedStrings = (x: unknown): string[] => strings(x).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

function readCounts(x: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (isObj(x)) for (const [k, v] of Object.entries(x)) if (k.length <= 200 && typeof v === "number" && Number.isInteger(v) && v >= 0 && v < MAX_INT) out[k] = v;
  return out;
}

/** A save's story, read field by field (a bad field is an empty one's). */
function readStory(x: unknown): StorySave {
  const s = emptyStorySave();
  if (!isObj(x)) return s;
  if (isObj(x.quests)) {
    for (const [id, q] of Object.entries(x.quests)) {
      if (!isObj(q) || id.length > 200 || (q.status !== "active" && q.status !== "complete")) continue;
      s.quests[id] = {
        status: q.status,
        stage: q.status === "active" && typeof q.stage === "string" ? q.stage : null,
        done: strings(q.done),
        progress: readCounts(q.progress),
        base: readCounts(q.base),
      };
    }
  }
  s.tracked = typeof x.tracked === "string" ? x.tracked : null;
  s.seen = sortedStrings(x.seen).slice(0, 5000);
  if (isObj(x.npcs)) {
    for (const [id, n] of Object.entries(x.npcs)) {
      if (!isObj(n) || id.length > 200) continue;
      s.npcs[id] = { talks: int(n.talks, 0, MAX_INT, 0), met: n.met === true };
    }
  }
  if (isObj(x.upgrades)) for (const [id, v] of Object.entries(x.upgrades)) if (typeof v === "number" && Number.isInteger(v) && v > 0 && v < 100) s.upgrades[id as UpgradeId] = v;
  s.unlocked = sortedStrings(x.unlocked);
  if (isObj(x.cosmetics)) s.cosmetics = { owned: strings(x.cosmetics.owned), equipped: typeof x.cosmetics.equipped === "string" ? x.cosmetics.equipped : null };
  return s;
}

/**
 * Any input as a v3 save, never throwing: a JSON string or an object; v3 and v2 read field by
 * field (a bad field is a fresh save's; a v2 save's story a new game's); anything else a fresh
 * save.
 */
export function readSave(input: unknown): CampaignSaveV3 {
  let x: unknown = input;
  if (typeof x === "string") {
    try {
      x = JSON.parse(x);
    } catch {
      return freshSave();
    }
  }
  if (!isObj(x)) return freshSave();
  if (x.version !== 2 && x.version !== 3) return freshSave();
  const s = freshSave(typeof x.chapter === "string" && x.chapter.length > 0 ? x.chapter : "ch1", readProgress(x));
  s.respawn = typeof x.respawn === "string" ? x.respawn : null;
  const pos = x.pos;
  if (isObj(pos) && [pos.x, pos.y, pos.z, pos.yaw].every((n) => typeof n === "number" && Number.isInteger(n) && Math.abs(n) < MAX_INT)) {
    s.pos = { x: pos.x as number, y: pos.y as number, z: pos.z as number, yaw: ((pos.yaw as number) % 256 + 256) % 256 };
  }
  s.hp = int(x.hp, 0, OBJECT_RULES_V1.playerMaxHp, s.hp);
  s.flags = strings(x.flags).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  s.inventory = readInventory(x.inventory);
  s.toggled = strings(x.toggled);
  s.beacons = strings(x.beacons);
  s.collected = strings(x.collected);
  s.broken = strings(x.broken);
  s.rules = strings(x.rules);
  s.drops = Array.isArray(x.drops)
    ? x.drops.filter((d): d is [number, number, number, number] => Array.isArray(d) && d.length === 4 && d.every((n) => typeof n === "number" && Number.isInteger(n) && Math.abs(n) < MAX_INT) && d[3] > 0).slice(0, 500)
    : [];
  if (isObj(x.trials)) for (const [k, v] of Object.entries(x.trials)) if (typeof v === "number" && Number.isInteger(v) && v >= 0) s.trials[k] = v;
  s.camps = strings(x.camps).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  s.playSeconds = int(x.playSeconds, 0, MAX_INT, 0);
  if (x.version === 3) {
    s.story = readStory(x.story);
    s.side = readSide(x.side);
  }
  return s;
}

/** A save's side activities, field by field (a bad field is an empty one's). */
function readSide(x: unknown): SideSave {
  const s = emptySideSave();
  if (!isObj(x)) return s;
  s.catches = readCounts(x.catches);
  for (const k of Object.keys(s.catches)) if (s.catches[k] === 0) delete s.catches[k];
  s.lore = sortedStrings(x.lore).slice(0, 500);
  return s;
}

/* ------------------------------------------------------------------ restore */

/**
 * A state from a save (any input: readSave): a new game's at the saved spot (or the respawn
 * beacon's, or the start), the vehicles and lifts at their spots, then everything the save keeps.
 * Never throws; a save for another chapter gives a fresh state.
 */
export function restore(chapter: ChapterWorld, input: unknown): CampaignWorldState {
  const s = readSave(input);
  if (s.chapter !== chapter.id) return createWorldState(chapter);
  const o = chapter.objects;
  const respawn = o.beacons.findIndex((b) => b.id === s.respawn);
  const w = chapter.world;
  // A saved spot off the field or in a solid (a corrupt save) is the respawn point instead.
  const pos = s.pos && inside(w.field, s.pos.x, s.pos.z) && !blocked(w.colliders, s.pos.x, s.pos.z, w.rules.bodyRadiusMilli - 1, s.pos.y, s.pos.y + w.rules.bodyHeightMilli, FLAG.move) ? s.pos : null;
  const at = pos ?? respawnSpot(chapter, { respawn });
  const state = createWorldState(chapter, { x: at.x, z: at.z, yaw: pos ? pos.yaw : at.yaw });
  const pr = state.props;
  state.respawn = respawn;
  // A save never brings back a dead player (hp 0 is a full one, as at a respawn).
  state.player.hp = s.hp > 0 ? s.hp : OBJECT_RULES_V1.playerMaxHp;
  for (const f of s.flags) setFlag(state.flags, f);
  state.inventory = s.inventory;
  const byId = new Map<string, number>();
  o.interactables.forEach((it, i) => byId.set(it.id, i));
  for (const id of [...s.toggled, ...s.beacons, ...s.collected]) {
    const i = byId.get(id);
    if (i !== undefined) pr.used[i] = 1;
  }
  o.fragments.forEach((f, k) => {
    if (s.collected.includes(f.id)) pr.fragments[k] = 1;
  });
  const broken = new Set(s.broken);
  o.crates.forEach((c, k) => {
    if (broken.has(c.id)) pr.crates[k] = 1;
  });
  o.barrels.forEach((c, k) => {
    if (broken.has(c.id)) pr.barrels[k] = -1;
  });
  pr.drops = s.drops.map(([x, y, z, scrap]) => ({ x, y, z, scrap }));
  o.objectRules.forEach((r, k) => {
    if (s.rules.includes(r.id)) pr.rules[k] = 1;
  });
  const course = chapter.trials.findIndex((t) => s.trials[t.id] !== undefined);
  if (course >= 0) state.trial = { id: course, active: false, next: 0, startTick: 0, bestTicks: s.trials[chapter.trials[course]!.id]!, lastTicks: -1 };
  restoreSide(chapter, state, s);
  state.tick = s.playSeconds * chapter.world.rules.tickHz;
  restoreCleared(chapter, state, s.camps);
  // Standing where it was saved: its feet back on the floor it stood on (a deck, a roof), if that's still there.
  if (pos) {
    const probe = { y: 0 };
    syncWorld(chapter, state);
    const f = footingFor(w, pos.x, pos.z, pos.y, probe);
    if (f !== FOOTING.none && f !== FOOTING.swim && probe.y === pos.y) {
      state.player.body.y = pos.y;
      state.player.body.mode = f === FOOTING.wade ? "wade" : "land";
      state.player.body.vy = 0;
      state.player.mode = "ground";
    }
  }
  restoreStory(chapter, state, s.story);
  const ctx = objectsCtxOf(chapter);
  syncWorld(chapter, state);
  if (ctx) {
    settleObjects(ctx, state);
    state.events = [];
    state.focus = objectFocus(ctx, state);
  }
  if (chapter.story && state.story) state.story.talk = talkFocus(chapter.story.npcs, state);
  return state;
}

/** Puts a save's side activities on a new game's state: every course's best, the catch log, the lore (unknown ids left out). */
function restoreSide(chapter: ChapterWorld, state: CampaignWorldState, s: CampaignSaveV3): void {
  const side = state.side;
  if (!side) return;
  chapter.trials.forEach((c, k) => {
    const best = s.trials[c.id];
    if (best !== undefined && k < side.bests.length) side.bests[k] = best;
  });
  const save = s.side ?? emptySideSave();
  chapter.fishing?.species.forEach((sp, k) => {
    const n = save.catches[sp.id];
    if (n !== undefined && k < side.catches.length) side.catches[k] = n;
  });
  const known = new Set((chapter.story?.lore ?? []).map((l) => l.id));
  side.lore = save.lore.filter((id) => known.has(id));
}

/** Puts a save's story on a new game's state: the quests begun (unknown ids and stages left out; a quest the save doesn't name keeps the new game's), the lines seen, the talk points, upgrades and skins; the talk points then stand where their quests put them. */
function restoreStory(chapter: ChapterWorld, state: CampaignWorldState, save: StorySave): void {
  const story = chapter.story;
  const st = state.story;
  if (!story || !st || !storyCtxOf(chapter)) return;
  story.quests.forEach((d, i) => {
    const qs = save.quests[d.id];
    const q = st.quests[i]!;
    if (!qs) return;
    if (qs.status === "complete") {
      Object.assign(q, { status: "complete" as QuestStatus, stage: d.stages.length, done: [], progress: [], base: [] });
      return;
    }
    const k = d.stages.findIndex((x) => x.id === qs.stage);
    if (k < 0) return;
    const objs = d.stages[k]!.objectives;
    Object.assign(q, {
      status: "active" as QuestStatus,
      stage: k,
      done: objs.map((o) => (qs.done.includes(o.id) ? 1 : 0)),
      progress: objs.map((o) => qs.progress[o.id] ?? 0),
      base: objs.map((o) => qs.base[o.id] ?? 0),
    });
  });
  const tracked = save.tracked === null ? -1 : story.quests.findIndex((d) => d.id === save.tracked);
  if (tracked >= 0 && st.quests[tracked]!.status === "active") st.tracked = tracked;
  else if (st.tracked >= 0 && st.quests[st.tracked]!.status !== "active") st.tracked = -1;
  const lines = story.dialogue.lineIndex;
  st.seen = save.seen.filter((id) => lines[id] !== undefined);
  st.npcs = freshNpcs(story.npcs, state);
  story.npcs.forEach((n, i) => {
    const ns = save.npcs[n.id];
    if (ns) Object.assign(st.npcs[i]!, { talks: ns.talks, met: ns.met });
  });
  story.upgrades.forEach((u, k) => {
    st.upgrades.levels[k] = Math.max(0, Math.min(u.tiers.length, save.upgrades[u.id] ?? 0));
  });
  st.upgrades.unlocked = [...save.unlocked];
  const known = new Set(story.cosmetics.map((c) => c.id));
  const owned = save.cosmetics.owned.filter((c) => known.has(c));
  if (owned.length > 0) {
    st.cosmetics.owned = owned.includes(story.defaultCosmetic) ? owned : [story.defaultCosmetic, ...owned];
    st.cosmetics.equipped = save.cosmetics.equipped !== null && owned.includes(save.cosmetics.equipped) ? save.cosmetics.equipped : story.defaultCosmetic;
  }
}

/* ------------------------------------------------------------------ what a save keeps, hashed */

/**
 * FNV-1a of everything a save keeps of a state (not where the player stands): hp, respawn,
 * inventory, flags, every interactable's bit, crates and barrels standing or not, fragments,
 * rules, scrap lying about, the trial's best (the first course with one), whole seconds played,
 * and every course's best, the catch log and the lore once there are any. A state and its
 * restored snapshot hash the same.
 */
export function persistentHash(chapter: ChapterWorld, state: CampaignWorldState): string {
  const pr = state.props;
  const inv = state.inventory;
  const out: number[] = [state.player.hp, state.respawn, inv.scrap, inv.flasks, inv.maxFlasks, inv.fragments, inv.caches];
  const str = (s: string): void => {
    out.push(s.length);
    for (let i = 0; i < s.length; i += 1) out.push(s.charCodeAt(i));
  };
  for (const list of [inv.logs, inv.keys, state.flags]) {
    out.push(list.length);
    list.forEach(str);
  }
  out.push(...pr.used, ...pr.crates.map((v) => (v !== 0 ? 1 : 0)), ...pr.barrels.map((v) => (v !== 0 ? 1 : 0)), ...pr.fragments, ...pr.rules);
  for (const d of chapter.objects.doors) out.push(doorOpen(d, state) ? 1 : 0);
  out.push(pr.drops.length);
  for (const d of pr.drops) out.push(d.x, d.y, d.z, d.scrap);
  // The first course (in the chapter's order) with a best: what a save restores as the trial.
  const first = chapter.trials.findIndex((_, k) => trialBest(state, k) >= 0);
  out.push(first >= 0 ? trialBest(state, first) : -1);
  out.push(Math.floor(state.tick / chapter.world.rules.tickHz));
  // Cleared camps, once there are any.
  if (state.cleared && state.cleared.length > 0) {
    out.push(state.cleared.length);
    state.cleared.forEach(str);
  }
  // The story (save v3): what a save keeps of it (not a conversation under way, nor where the talk points stand).
  const st = state.story;
  if (st && st.quests.length > 0) {
    out.push(3, st.quests.length);
    for (const q of st.quests) out.push(QUEST_STATUSES.indexOf(q.status), q.stage, q.done.length, ...q.done, ...q.progress, ...q.base);
    out.push(st.tracked, st.seen.length);
    st.seen.forEach(str);
    for (const n of st.npcs) out.push(n.talks, n.met ? 1 : 0);
    out.push(st.upgrades.levels.length, ...st.upgrades.levels, st.upgrades.unlocked.length);
    st.upgrades.unlocked.forEach(str);
    out.push(st.cosmetics.owned.length);
    st.cosmetics.owned.forEach(str);
    str(st.cosmetics.equipped);
  }
  // The side activities (not a line out), once there are any.
  const side = state.side;
  const bests = chapter.trials.map((_, k) => trialBest(state, k));
  if (side && (bests.some((t) => t >= 0) || !sideUntouched({ ...side, bests: [], fishing: null }))) {
    out.push(4, bests.length, ...bests, side.catches.length, ...side.catches, side.lore.length);
    side.lore.forEach(str);
  }
  return hex8(fnvInts(FNV_SEED, out));
}
