/**
 * Campaign: fishing (chapter 1: Drift's, chapters/ch1/fishing.ts; the sim, sim.ts, runs it).
 * Integer ticks and permille, deterministic: the same presses on the same ticks catch the same
 * fish.
 *
 *   shoals     places in the water (x, z, a radius): "pier" ones a cast reaches from on foot (a
 *              pier, the shore: the shoal's centre within castReachMilli of the body, in front
 *              of it) as well as from a boat; "boat" ones only from a boat (at the wheel, nearly
 *              stopped, its centre within the shoal's radius). Each has the fish that bite there,
 *              by weight.
 *   cast       Interact (with `requires` holding: chapter 1's rod from Drift) where a cast
 *              reaches a shoal: the line flies out for castTicks, then waits. What bites and when
 *              is fixed by the cast's tick and the shoal (biteFor: a hash of the two): the bite
 *              comes biteMinTicks + (0..biteSpanTicks) after the line lands.
 *   bite       press Interact within hookTicks to hook it (else it's "missed").
 *   reel       the tension starts at tensionStart; holding Interact raises it by `rise` a tick and
 *              reels the fish in by the species' `reel` (progress, of 1000), letting go lowers it
 *              by `fall`. Every `period` ticks after the hook the fish runs for `runTicks`: it
 *              pulls `pull` tension a tick and takes back `take` progress a tick. Over tensionMax
 *              the line snaps ("snap"), under tensionMin the fish slips the hook ("slack"), longer
 *              than reelTicks and it gets away ("away"). Progress at 1000: caught.
 *   ending     a jump, drop or dodge press reels in ("reeled-in"); a hit ("hit") or respawn
 *              ends it. While the line is out the player stands still (a boat drifts to a stop)
 *              and its presses only fish.
 *
 * A catch counts in the catch log (state.side.catches, per species; saved): the first of a
 * species pays its scrap. Events: fish-cast (index: the shoal), fish-land, fish-bite, fish-hook,
 * fish-run (amount: the pull), fish-tension (each reel tick; amount: the tension), fish-catch
 * (index: the species, id: its id, amount: how many now, text "new" for the first), fish-lost
 * (index: the shoal, text: why).
 */
import { heightAt } from "../open-world/field";
import type { OpenWorld } from "../open-world/world";
import { FNV_SEED, fnvInts } from "./imath";
import { type Condition, addItem } from "./interactables";
import type { CampaignWorldState } from "./sim";

/* ------------------------------------------------------------------ rules */

export interface FishingRules {
  /** On foot: the shoal's centre within this of the body (mm, horizontally), in front of it (FACING_CONE). */
  castReachMilli: number;
  /** From a boat: going no faster than this (mm/s, either way). */
  castSpeedMilliPerSecond: number;
  /** The line's flight (ticks), then the wait: biteMinTicks + (0..biteSpanTicks - 1). */
  castTicks: number;
  biteMinTicks: number;
  biteSpanTicks: number;
  /** A press within this many ticks of the bite hooks it. */
  hookTicks: number;
  /** Tension (permille of the line's strength): where the reel starts, the band it must stay in. */
  tensionStart: number;
  tensionMin: number;
  tensionMax: number;
  /** Tension a tick with Interact held, and let go. */
  rise: number;
  fall: number;
  /** The reel's longest (ticks): then the fish gets away. */
  reelTicks: number;
}

export const FISHING_RULES_V1: Readonly<FishingRules> = Object.freeze({
  castReachMilli: 9000,
  castSpeedMilliPerSecond: 1500,
  castTicks: 40,
  biteMinTicks: 90,
  biteSpanTicks: 180,
  hookTicks: 60,
  tensionStart: 450,
  tensionMin: 120,
  tensionMax: 900,
  rise: 14,
  fall: 10,
  reelTicks: 1800,
});

/** A catch's progress to land it. */
export const FISH_PROGRESS = 1000;

/* ------------------------------------------------------------------ what a chapter authors (mm) */

export interface FishSpeciesDef {
  id: string;
  name: string;
  /** What the catch log says about it. */
  blurb: string;
  /** Progress a tick with Interact held and the tension in the band. */
  reel: number;
  /** A run every `period` ticks after the hook, lasting `runTicks` (0: it never runs): `pull` tension a tick, `take` progress back a tick. */
  period: number;
  runTicks: number;
  pull: number;
  take: number;
  /** Scrap the first one caught pays. */
  scrap: number;
}

export type ShoalFrom = "pier" | "boat";

export interface ShoalDef {
  id: string;
  name: string;
  district: string | null;
  x: number;
  z: number;
  /** A boat's centre within this (mm) casts to it. */
  radius: number;
  /** "pier": a cast reaches it from on foot as well as a boat; "boat": only from a boat. */
  from: ShoalFrom;
  /** What bites, by weight (species ids). */
  fish: readonly { species: string; weight: number }[];
}

export interface FishingDefs {
  species: FishSpeciesDef[];
  shoals: ShoalDef[];
  /** Casting needs this (chapter 1: Drift's rod). */
  requires?: Condition;
}

/* ------------------------------------------------------------------ resolved */

export interface Shoal extends Omit<ShoalDef, "fish"> {
  /** The water's surface there (mm) and how deep it is. */
  y: number;
  depth: number;
  /** Species indices and their weights, and the weights' total. */
  fish: { species: number; weight: number }[];
  totalWeight: number;
}

export interface ChapterFishing {
  rules: Readonly<FishingRules>;
  species: FishSpeciesDef[];
  shoals: Shoal[];
  requires?: Condition;
}

/** Resolves a chapter's fishing on its world: ids unique, every shoal in water with fish that resolve, every species in some shoal. Throws on anything that doesn't. */
export function resolveFishing(defs: FishingDefs, world: OpenWorld, rules: Readonly<FishingRules> = FISHING_RULES_V1): ChapterFishing {
  const fail = (why: string): never => {
    throw new Error(`campaign fishing: ${why}`);
  };
  const species = new Map<string, number>();
  defs.species.forEach((s, i) => {
    if (species.has(s.id)) fail(`species ${s.id} twice`);
    if (s.reel <= 0 || s.period <= 0 || s.runTicks < 0 || s.runTicks >= s.period || s.pull < 0 || s.take < 0) fail(`species ${s.id}: bad numbers`);
    species.set(s.id, i);
  });
  const ids = new Set<string>();
  const used = new Set<number>();
  const shoals = defs.shoals.map((d): Shoal => {
    if (ids.has(d.id)) fail(`shoal ${d.id} twice`);
    ids.add(d.id);
    const ground = heightAt(world.field, d.x, d.z);
    if (ground >= world.waterMilli) fail(`shoal ${d.id} isn't in the water`);
    if (d.fish.length === 0) fail(`shoal ${d.id} has no fish`);
    const fish = d.fish.map((f) => {
      const k = species.get(f.species);
      if (k === undefined) fail(`shoal ${d.id}: no species ${f.species}`);
      if (!Number.isInteger(f.weight) || f.weight <= 0) fail(`shoal ${d.id}: ${f.species}'s weight`);
      used.add(k!);
      return { species: k!, weight: f.weight };
    });
    const { fish: _f, ...rest } = d;
    return { ...rest, y: world.waterMilli, depth: world.waterMilli - ground, fish, totalWeight: fish.reduce((n, f) => n + f.weight, 0) };
  });
  defs.species.forEach((s, i) => {
    if (!used.has(i)) fail(`species ${s.id} bites nowhere`);
  });
  const out: ChapterFishing = { rules, species: defs.species.map((s) => ({ ...s })), shoals };
  if (defs.requires) out.requires = defs.requires;
  return out;
}

/* ------------------------------------------------------------------ state */

export type FishingPhase = "cast" | "wait" | "bite" | "reel";
export const FISHING_PHASES: readonly FishingPhase[] = ["cast", "wait", "bite", "reel"];

/** The line out (state.side.fishing). */
export interface FishingState {
  shoal: number;
  /** The boat fished from (an index into state.vehicles), -1 on foot. */
  vehicle: number;
  phase: FishingPhase;
  /** The tick of the cast, the bite's tick (fixed at the cast), the hook's (-1 before). */
  castTick: number;
  biteTick: number;
  hookTick: number;
  /** What bites (an index into species), fixed at the cast. */
  species: number;
  /** Permille. */
  tension: number;
  progress: number;
  /** The player's hp at the cast: any lost ends it. */
  hp: number;
}

export function fishingInts(f: FishingState | null): number[] {
  if (!f) return [0];
  return [1, f.shoal, f.vehicle, FISHING_PHASES.indexOf(f.phase), f.castTick, f.biteTick, f.hookTick, f.species, f.tension, f.progress, f.hp];
}

/** When the fish bites (ticks after the cast) and which, for a cast at `castTick` to shoal `shoal`: a hash of the two. */
export function biteFor(fishing: ChapterFishing, shoal: number, castTick: number): { ticks: number; species: number } {
  const r = fishing.rules;
  const s = fishing.shoals[shoal]!;
  const h = fnvInts(FNV_SEED, [castTick, shoal, 0x46495348]);
  const g = fnvInts(h, [shoal + 1]);
  let pick = g % s.totalWeight;
  let species = s.fish[0]!.species;
  for (const f of s.fish) {
    if (pick < f.weight) {
      species = f.species;
      break;
    }
    pick -= f.weight;
  }
  return { ticks: r.castTicks + r.biteMinTicks + (h % r.biteSpanTicks), species };
}

/** Whether the species is mid-run `t` ticks after the hook. */
export function fishRunning(sp: FishSpeciesDef, t: number): boolean {
  return sp.runTicks > 0 && t % sp.period >= sp.period - sp.runTicks;
}

/** What the reel reads this tick. */
export interface FishingInput {
  /** Interact pressed this tick. */
  press: boolean;
  /** Interact held. */
  held: boolean;
  /** A jump, drop or dodge press: reel in. */
  cancel: boolean;
}

export type FishLost = "missed" | "slack" | "snap" | "away" | "reeled-in" | "hit" | "respawn";

function emit(state: CampaignWorldState, kind: "fish-cast" | "fish-land" | "fish-bite" | "fish-hook" | "fish-run" | "fish-tension" | "fish-catch" | "fish-lost", index: number, o: { id?: string; amount?: number; text?: string } = {}): void {
  const e: CampaignWorldState["events"][number] = { kind, index };
  if (o.id !== undefined) e.id = o.id;
  if (o.amount !== undefined) e.amount = o.amount;
  if (o.text !== undefined) e.text = o.text;
  state.events.push(e);
}

/** Casts to shoal k (from boat `vehicle`, -1 on foot): the line out, the bite fixed. */
export function startCast(fishing: ChapterFishing, state: CampaignWorldState, k: number, vehicle: number): void {
  const bite = biteFor(fishing, k, state.tick);
  state.side.fishing = {
    shoal: k,
    vehicle,
    phase: "cast",
    castTick: state.tick,
    biteTick: state.tick + bite.ticks,
    hookTick: -1,
    species: bite.species,
    tension: 0,
    progress: 0,
    hp: state.player.hp,
  };
  state.hold = { target: -1, ticks: 0 };
  emit(state, "fish-cast", k, { id: fishing.shoals[k]!.id });
}

/** Ends the line out: a "fish-lost" event with why. */
export function loseFish(fishing: ChapterFishing, state: CampaignWorldState, why: FishLost): void {
  const f = state.side.fishing;
  if (!f) return;
  state.side.fishing = null;
  emit(state, "fish-lost", f.shoal, { id: fishing.shoals[f.shoal]!.id, text: why });
}

/** Lands the fish: the catch log, the first of a species' scrap. */
function landFish(fishing: ChapterFishing, state: CampaignWorldState): void {
  const f = state.side.fishing!;
  const sp = fishing.species[f.species]!;
  state.side.fishing = null;
  const c = state.side.catches;
  while (c.length < fishing.species.length) c.push(0);
  c[f.species] = (c[f.species] ?? 0) + 1;
  const first = c[f.species] === 1;
  emit(state, "fish-catch", f.species, { id: sp.id, amount: c[f.species], ...(first ? { text: "new" } : {}) });
  if (first && sp.scrap > 0) {
    addItem(state.inventory, "scrap", sp.scrap);
    state.events.push({ kind: "item", index: -1, id: "scrap", amount: sp.scrap });
  }
}

/** One tick of the line out (state.tick already this tick's). */
export function stepFishing(fishing: ChapterFishing, state: CampaignWorldState, inp: FishingInput): void {
  const f = state.side.fishing;
  if (!f) return;
  const r = fishing.rules;
  if (state.player.dead || state.player.hp < f.hp) return loseFish(fishing, state, "hit");
  if (inp.cancel) return loseFish(fishing, state, "reeled-in");
  const tick = state.tick;
  if (f.phase === "cast" && tick >= f.castTick + r.castTicks) {
    f.phase = "wait";
    emit(state, "fish-land", f.shoal);
  }
  if (f.phase === "wait") {
    if (tick < f.biteTick) return;
    f.phase = "bite";
    emit(state, "fish-bite", f.shoal);
    return;
  }
  if (f.phase === "bite") {
    if (inp.press) {
      f.phase = "reel";
      f.hookTick = tick;
      f.tension = r.tensionStart;
      f.progress = 0;
      emit(state, "fish-hook", f.shoal);
      emit(state, "fish-tension", f.shoal, { amount: f.tension });
      return;
    }
    if (tick >= f.biteTick + r.hookTicks) loseFish(fishing, state, "missed");
    return;
  }
  if (f.phase !== "reel") return;
  const sp = fishing.species[f.species]!;
  const t = tick - f.hookTick;
  if (t > r.reelTicks) return loseFish(fishing, state, "away");
  const running = fishRunning(sp, t);
  if (running && !fishRunning(sp, t - 1)) emit(state, "fish-run", f.shoal, { amount: sp.pull });
  const held = inp.held || inp.press;
  f.tension += (held ? r.rise : -r.fall) + (running ? sp.pull : 0);
  if (f.tension > r.tensionMax) return loseFish(fishing, state, "snap");
  if (f.tension < r.tensionMin) return loseFish(fishing, state, "slack");
  if (held) f.progress += sp.reel;
  if (running) f.progress = Math.max(0, f.progress - sp.take);
  if (f.progress >= FISH_PROGRESS) return landFish(fishing, state);
  emit(state, "fish-tension", f.shoal, { amount: f.tension });
}

/* ------------------------------------------------------------------ for the client */

export interface FishingView {
  shoal: string;
  name: string;
  phase: FishingPhase;
  /** From a boat. */
  boat: boolean;
  /** Permille; the band; whether the fish is running now. */
  tension: number;
  tensionMin: number;
  tensionMax: number;
  progress: number;
  running: boolean;
  /** Ticks the line has been out, and till a bite's hook window closes (bite only, else -1). */
  ticks: number;
  hookLeft: number;
}

/** The line out as the HUD shows it (the species stays a secret until it's landed), or null. */
export function fishingView(fishing: ChapterFishing, state: CampaignWorldState): FishingView | null {
  const f = state.side?.fishing;
  if (!f) return null;
  const s = fishing.shoals[f.shoal]!;
  const sp = fishing.species[f.species]!;
  return {
    shoal: s.id,
    name: s.name,
    phase: f.phase,
    boat: f.vehicle >= 0,
    tension: f.tension,
    tensionMin: fishing.rules.tensionMin,
    tensionMax: fishing.rules.tensionMax,
    progress: f.progress,
    running: f.phase === "reel" && fishRunning(sp, state.tick - f.hookTick),
    ticks: state.tick - f.castTick,
    hookLeft: f.phase === "bite" ? Math.max(0, f.biteTick + fishing.rules.hookTicks - state.tick) : -1,
  };
}

export interface CatchLogEntry {
  id: string;
  /** Null until one is caught (the log shows "???"). */
  name: string | null;
  blurb: string | null;
  caught: number;
  /** Where it bites (shoal names). */
  shoals: string[];
}

/** The catch log: every species, in order, with how many caught. */
export function catchLog(fishing: ChapterFishing, state: CampaignWorldState): CatchLogEntry[] {
  return fishing.species.map((sp, i) => {
    const n = state.side?.catches[i] ?? 0;
    return { id: sp.id, name: n > 0 ? sp.name : null, blurb: n > 0 ? sp.blurb : null, caught: n, shoals: fishing.shoals.filter((s) => s.fish.some((f) => f.species === i)).map((s) => s.name) };
  });
}
