/**
 * Campaign: elites and bosses, built on the foes' framework (combat.ts's FoeState and its modes,
 * foes.ts's walking, encounters.ts's phases and hooks). Integer mm, 60 Hz, deterministic. Each
 * elite or boss foe has a record in state.bosses (BossState: its phase, the move under way, a
 * charge's lane, the circles it marked, the containers it dropped, a broken guard, armour); its
 * hp, mode (idle, alert, chase, tell, active, recover, transition, return, dead) and timer are
 * its foe's. bossView gives the HUD {id, kind, name, hp, maxHp, phase, mode, move, timer, arena};
 * foeVolume (combat.ts) gives its telegraph: an arc, a lane or circles.
 *
 *   Bulwark      an armoured sentry (it walks, notices and chases as one). Its FRONT GUARD (±60°
 *                of its facing, while it isn't charging, recovering or reeling) blocks a light
 *                strike ("block": nothing lands, 8 stamina off the player) until a heavy strike
 *                breaks it (the heavy lands; "guard-break": down for 6 s). Its fuel pack: a hit
 *                from behind (±60° of its back) deals x1.5 ("weak-spot"), a barrel's blast within
 *                reach staggers it for 1.5 s and breaks its guard. Its SHOULDER CHARGE: within
 *                3.6 m it tells 0.9 s (its lane locked: 3 m straight ahead), charges 3 m in 0.25 s
 *                (30 to the player its body meets; a dodge's window lets it through, and it goes
 *                on past), then recovers 1.5 s facing the way it went (your back-hit opening).
 *   Frosttusk     a 6 m straddle carrier (600 hp) in the Container Yard, kept inside its arena (a
 *                soft leash: the encounter's own, 40 m for 4 s). Every 0.7 s or so it starts an
 *                attack, in turn: CONTAINERS (marks 3 circles round you, the nearest free drop
 *                sites, 4 m apart; 1.4 s later they land: 40 inside one; each container is a
 *                solid on its site's dynamic slot for 8 s, bodies under it pushed out) and a LANE
 *                charge (1.2 s tell down a straight lane, 14 m/s for up to 18 m, stopping at a
 *                solid or a container, 35 to the player it meets). After every 3rd attack it
 *                OVERHEATS: 4 s exposed (recover, move "overheat"), hits on it x2.
 *   Frostwarden   chapter 1's guardian in the sunken Rocket Dock (1200 hp). Entering the dock's
 *                floor wakes it and closes the SEAL (solids across both ramps, on their dynamic
 *                slots, and the dock's jump pad dead) until it falls or you die (respawnAtBeacon
 *                puts it back at full health and opens the seal). Its moves, in turn: an ARM SWEEP
 *                (1.15 s tell, a 7 m arc ±112° of its aim), a straight CHARGE (1.3 s tell down a
 *                lane, 21 m/s for 0.8 s, stopping at a solid or the dock's edge) and GROUND VENTS
 *                (1.45 s tell: its layout's circles and one where you stood erupt), each live for
 *                0.25 s (the charge 0.8 s), 23 damage, then a 1.65 s recovery (your opening). At
 *                50% hp it vents for 2 s (TRANSITION: invulnerable, nothing it does hurts) into
 *                phase 2: 29 damage, 1.25 s recoveries, a follow-up sweep after its own new tell
 *                (0.7 s, re-aimed), vents in a new layout. Its FEEDS (soft gating): while the
 *                relay feed is live (no "relay-cut" flag) it has 3 pips of armour (damage x0.75;
 *                a heavy strike chips a pip; one comes back every 8 s); while the pipeline is live
 *                (no "pipeline-vented" flag) phase 2's vents are 40% wider. Victory sets its
 *                flag ("dockwarden-defeated": the gantry's lift has power) and, won with both
 *                feeds live, "title-unplugged"; "boss-defeated" says so. The cleared encounter and
 *                the flags are what a save keeps.
 */
import { AIM_VECTORS } from "../input";
import { type Area, FLAG, FLAG_ALL, GROUND_ANCHOR_MILLI, type SolidDef, blocked, boxArea, rectArea, setSlot } from "../open-world/colliders";
import { inside } from "../open-world/field";
import { FOOTING, groundFooting, standY } from "../open-world/footing";
import { aimToward, floorDiv, lengthMilli, roundDiv } from "../open-world/imath";
import type { OpenWorld } from "../open-world/world";
import { type CombatCtx, type FoeKind, type FoeMode, type FoeState, type FoeVolume, damagePlayer, emitCombat, foeCentre, foeLive, isBossKind, ticksCeil } from "./combat";
import type { ArenaRect, ChapterEncounters, EncountersCtx } from "./encounters";
import { type FoesCtx, face, playerTargetable, stepWalker, toChase } from "./foes";
import { aimGap, hasFlag, setFlag } from "./interactables";
import type { ObjectsCtx } from "./objects";
import type { CampaignWorldState } from "./sim";

/* ------------------------------------------------------------------ rules */

export interface BossRules {
  /* The Bulwark. Cones are aim steps (256 a turn) either side. */
  guardCone: number;
  backCone: number;
  backPermille: number;
  guardBrokenMillis: number;
  /** Stamina (thousandths) a blocked strike costs the player. */
  blockStamina: number;
  /** A charge meets the player within the two bodies' radii plus this. */
  crusherContactMilli: number;
  blastStaggerMillis: number;
  /* The Frosttusk. */
  dropTellMillis: number;
  dropActiveMillis: number;
  dropRadiusMilli: number;
  dropDamage: number;
  dropCount: number;
  /** The circles of one drop stand at least this far apart. */
  dropSpreadMilli: number;
  containerMillis: number;
  laneTellMillis: number;
  laneSpeedMilliPerSecond: number;
  laneMaxMilli: number;
  laneDamage: number;
  laneContactMilli: number;
  heatAttacks: number;
  overheatMillis: number;
  exposedPermille: number;
  haulRecoverMillis: number;
  haulCooldownMillis: number;
  /** It attacks within this; it walks toward you while you're further than haulHoldMilli. */
  haulRangeMilli: number;
  haulHoldMilli: number;
  /* The Frostwarden. */
  phase2Permille: number;
  transitionMillis: number;
  sweepTellMillis: number;
  followTellMillis: number;
  sweepActiveMillis: number;
  sweepReachMilli: number;
  sweepCone: number;
  /** A sweep starts within this; it closes in for up to approachMillis, then goes on to its next move. */
  sweepEngageMilli: number;
  approachMillis: number;
  chargeTellMillis: number;
  chargeActiveMillis: number;
  chargeSpeedMilliPerSecond: number;
  dwContactMilli: number;
  ventTellMillis: number;
  ventActiveMillis: number;
  ventRadiusMilli: number;
  /** Phase 2's vents with the pipeline live (permille of ventRadiusMilli). */
  ventFeedPermille: number;
  recover1Millis: number;
  recover2Millis: number;
  damage1: number;
  damage2: number;
  /** Between moves; it walks toward you while you're further than holdMilli. */
  cooldownMillis: number;
  holdMilli: number;
  armourPips: number;
  armourPermille: number;
  armourRegenMillis: number;
  /** A boss walking home that isn't there after this long is put there. */
  returnMillis: number;
}

export const BOSS_RULES_V1: Readonly<BossRules> = Object.freeze({
  guardCone: 43,
  backCone: 43,
  backPermille: 1500,
  guardBrokenMillis: 6000,
  blockStamina: 8000,
  crusherContactMilli: 250,
  blastStaggerMillis: 1500,
  dropTellMillis: 1400,
  dropActiveMillis: 250,
  dropRadiusMilli: 2200,
  dropDamage: 40,
  dropCount: 3,
  dropSpreadMilli: 4000,
  containerMillis: 8000,
  laneTellMillis: 1200,
  laneSpeedMilliPerSecond: 14_000,
  laneMaxMilli: 18_000,
  laneDamage: 35,
  laneContactMilli: 300,
  heatAttacks: 3,
  overheatMillis: 4000,
  exposedPermille: 2000,
  haulRecoverMillis: 1200,
  haulCooldownMillis: 700,
  haulRangeMilli: 24_000,
  haulHoldMilli: 12_000,
  phase2Permille: 500,
  transitionMillis: 2000,
  sweepTellMillis: 1150,
  followTellMillis: 700,
  sweepActiveMillis: 250,
  sweepReachMilli: 7000,
  // dot >= -0.38: 112° either side.
  sweepCone: 80,
  sweepEngageMilli: 5500,
  approachMillis: 4000,
  chargeTellMillis: 1300,
  chargeActiveMillis: 800,
  chargeSpeedMilliPerSecond: 21_000,
  dwContactMilli: 400,
  ventTellMillis: 1450,
  ventActiveMillis: 250,
  ventRadiusMilli: 2600,
  ventFeedPermille: 1400,
  recover1Millis: 1650,
  recover2Millis: 1250,
  damage1: 23,
  damage2: 29,
  cooldownMillis: 500,
  holdMilli: 4000,
  armourPips: 3,
  armourPermille: 750,
  armourRegenMillis: 8000,
  returnMillis: 30_000,
});

export interface BossTicks {
  guardBroken: number;
  blastStagger: number;
  dropTell: number;
  dropActive: number;
  container: number;
  laneTell: number;
  laneActive: number;
  /** mm a tick. */
  laneStep: number;
  overheat: number;
  haulRecover: number;
  haulCooldown: number;
  transition: number;
  sweepTell: number;
  followTell: number;
  sweepActive: number;
  approach: number;
  chargeTell: number;
  chargeActive: number;
  chargeStep: number;
  ventTell: number;
  ventActive: number;
  recover1: number;
  recover2: number;
  cooldown: number;
  armourRegen: number;
  ret: number;
}

export function bossTicks(r: Readonly<BossRules>, hz: number): BossTicks {
  const t = (ms: number): number => ticksCeil(ms, hz);
  const laneStep = roundDiv(r.laneSpeedMilliPerSecond, hz);
  return {
    guardBroken: t(r.guardBrokenMillis),
    blastStagger: t(r.blastStaggerMillis),
    dropTell: t(r.dropTellMillis),
    dropActive: t(r.dropActiveMillis),
    container: t(r.containerMillis),
    laneTell: t(r.laneTellMillis),
    laneActive: Math.ceil(r.laneMaxMilli / laneStep),
    laneStep,
    overheat: t(r.overheatMillis),
    haulRecover: t(r.haulRecoverMillis),
    haulCooldown: t(r.haulCooldownMillis),
    transition: t(r.transitionMillis),
    sweepTell: t(r.sweepTellMillis),
    followTell: t(r.followTellMillis),
    sweepActive: t(r.sweepActiveMillis),
    approach: t(r.approachMillis),
    chargeTell: t(r.chargeTellMillis),
    chargeActive: t(r.chargeActiveMillis),
    chargeStep: roundDiv(r.chargeSpeedMilliPerSecond, hz),
    ventTell: t(r.ventTellMillis),
    ventActive: t(r.ventActiveMillis),
    recover1: t(r.recover1Millis),
    recover2: t(r.recover2Millis),
    cooldown: t(r.cooldownMillis),
    armourRegen: t(r.armourRegenMillis),
    ret: t(r.returnMillis),
  };
}

/* ------------------------------------------------------------------ what a chapter authors (mm) */

/** A boss's arena furniture (the arena itself is its encounter's ArenaDef). */
export interface BossArenaDef {
  /** The boss's encounter (its id). */
  encounter: string;
  /** Solids across the arena's ways out, on while the fight is on (a sealed arena's). */
  seals: readonly { id: string; area: ArenaRect; yMax: number }[];
  /** Container drop sites (box centres): each a solid on its own dynamic slot; a site that isn't clear (resolveBosses) is left out. */
  sites: readonly { x: number; z: number }[];
  /** The vents' layouts, phase by phase (circles' centres). */
  vents: readonly (readonly { x: number; z: number }[])[];
  /** Set when the boss falls. */
  defeatedFlag: string;
  /** Set too when it falls with every feed live. */
  titleFlag?: string;
  /** Feeds: each is live while its flag is unset. The armour feed gives armour; the vent feed widens phase 2's vents. */
  armourFeed?: string;
  ventFeed?: string;
}

export interface BossDefs {
  arenas: readonly BossArenaDef[];
  /** A dropped container's box (square) and height (mm). */
  siteSizeMilli: number;
  siteHeightMilli: number;
}

/* ------------------------------------------------------------------ resolved */

export interface BossSite {
  x: number;
  y: number;
  z: number;
  area: Area;
  slot: number;
  solid: number;
}

export interface BossSeal {
  id: string;
  area: Area;
  yMax: number;
  slot: number;
  solid: number;
}

export interface BossArena {
  encounter: string;
  seals: BossSeal[];
  sites: BossSite[];
  vents: { x: number; y: number; z: number }[][];
  defeatedFlag: string;
  titleFlag: string | null;
  armourFeed: string | null;
  ventFeed: string | null;
}

export interface ChapterBosses {
  rules: Readonly<BossRules>;
  arenas: BossArena[];
  siteSizeMilli: number;
  siteHeightMilli: number;
  /** The solids the bosses add after the objects' (from solidBase) on their own dynamic slots (from slotBase): the seals, then the sites. */
  solids: SolidDef[];
  solidBase: number;
  slotBase: number;
}

/** The tag the bosses' solids carry: BOSS_TAG + the index of the solid among them. */
export const BOSS_TAG = 3_000_000;

export interface ResolveBossesContext {
  /** The world before the bosses' solids (everything else, the objects' too). */
  world: OpenWorld;
  solidBase: number;
  slotBase: number;
}

/** Whether a drop site's box (grown 0.3 m) stands clear on flat land: no movement solid in its height, its corners within 0.3 m of its centre. */
function siteClear(world: OpenWorld, x: number, z: number, size: number, height: number): boolean {
  if (groundFooting(world, x, z) !== FOOTING.land) return false;
  const y = standY(world, x, z);
  const h = floorDiv(size, 2);
  for (const [dx, dz] of [
    [-h, -h],
    [h, -h],
    [-h, h],
    [h, h],
  ] as const) {
    if (groundFooting(world, x + dx, z + dz) !== FOOTING.land || Math.abs(standY(world, x + dx, z + dz) - y) > 300) return false;
  }
  const grown = h + 300;
  return !blocked(world.colliders, x, z, grown, y - 200, y + height, FLAG.move);
}

/** Resolves the bosses' furniture on the world (before their own solids are added): the seals' solids, the clear drop sites, the vents on the ground. */
export function resolveBosses(defs: BossDefs, ctx: ResolveBossesContext, rules: Readonly<BossRules> = BOSS_RULES_V1): ChapterBosses {
  const world = ctx.world;
  const solids: SolidDef[] = [];
  let slot = ctx.slotBase;
  const add = (def: Omit<SolidDef, "slot" | "tag">): { solid: number; slot: number } => {
    const k = solids.length;
    solids.push({ ...def, slot, tag: BOSS_TAG + k });
    slot += 1;
    return { solid: ctx.solidBase + k, slot: slot - 1 };
  };
  const arenas = defs.arenas.map((a): BossArena => {
    const seals = a.seals.map((s): BossSeal => {
      const area = rectArea(s.area.minX, s.area.maxX, s.area.minZ, s.area.maxZ);
      const { solid, slot: sl } = add({ area, yMin: GROUND_ANCHOR_MILLI, yMax: s.yMax, flags: FLAG_ALL });
      return { id: s.id, area, yMax: s.yMax, slot: sl, solid };
    });
    return {
      encounter: a.encounter,
      seals,
      sites: [],
      vents: a.vents.map((layout) => layout.map((v) => ({ x: v.x, y: standY(world, v.x, v.z), z: v.z }))),
      defeatedFlag: a.defeatedFlag,
      titleFlag: a.titleFlag ?? null,
      armourFeed: a.armourFeed ?? null,
      ventFeed: a.ventFeed ?? null,
    };
  });
  defs.arenas.forEach((a, k) => {
    for (const s of a.sites) {
      if (!siteClear(world, s.x, s.z, defs.siteSizeMilli, defs.siteHeightMilli)) continue;
      const y = standY(world, s.x, s.z);
      const area = boxArea(s.x, s.z, defs.siteSizeMilli, defs.siteSizeMilli);
      const { solid, slot: sl } = add({ area, yMin: y - 300, yMax: y + defs.siteHeightMilli, flags: FLAG_ALL });
      arenas[k]!.sites.push({ x: s.x, y, z: s.z, area, slot: sl, solid });
    }
  });
  return { rules, arenas, siteSizeMilli: defs.siteSizeMilli, siteHeightMilli: defs.siteHeightMilli, solids, solidBase: ctx.solidBase, slotBase: ctx.slotBase };
}

/* ------------------------------------------------------------------ state */

export type BossMove = "none" | "charge" | "drop" | "lane" | "overheat" | "sweep" | "vents";
export const BOSS_MOVES: readonly BossMove[] = ["none", "charge", "drop", "lane", "overheat", "sweep", "vents"];

/** An elite's or a boss's record (state.bosses; its foe has its body, hp, mode and timer). */
export interface BossState {
  /** Its foe's id, kind and index in state.foes; its encounter; its arena (chapter.bosses.arenas, -1 none). */
  id: string;
  kind: FoeKind;
  foe: number;
  encounter: number;
  arena: number;
  /** 1, or 2 (the Frostwarden past 50%). */
  phase: number;
  /** The move under way (its tell, its active, its recovery), "overheat" while the Frosttusk is exposed. */
  move: BossMove;
  /** A move's part: 1 the follow-up sweep. */
  step: number;
  /** Moves begun (the turn of the next). */
  moves: number;
  /** Ticks spent closing in for a sweep. */
  wait: number;
  /** The Bulwark: ticks its guard stays broken. */
  guard: number;
  /** The Frosttusk: attacks since it last overheated. */
  heat: number;
  /** The Frostwarden: armour pips, and ticks to the next. */
  armour: number;
  regen: number;
  /** A charge's lane: where it starts and ends (mm), and how far the body has gone along it. */
  ox: number;
  oz: number;
  ex: number;
  ez: number;
  travelled: number;
  /** The circles marked (falling containers, vents) and their radius. */
  circles: { x: number; y: number; z: number }[];
  radius: number;
  /** The Frosttusk: the drop sites marked; the containers standing (their sites, ticks left). */
  sites: number[];
  containers: { site: number; ticks: number }[];
  /** A sealed arena's seal is closed (the fight is on). */
  sealed: boolean;
}

export function freshBossRecord(id: string, kind: FoeKind, foe: number, encounter: number, arena: number): BossState {
  return { id, kind, foe, encounter, arena, phase: 1, move: "none", step: 0, moves: 0, wait: 0, guard: 0, heat: 0, armour: 0, regen: 0, ox: 0, oz: 0, ex: 0, ez: 0, travelled: 0, circles: [], radius: 0, sites: [], containers: [], sealed: false };
}

const encounterIndexCache = new WeakMap<ChapterEncounters, Map<string, number>>();

/** Encounter `id`'s index in ce (-1 none). */
export function encounterIndex(ce: ChapterEncounters | undefined, id: string): number {
  if (!ce) return -1;
  let m = encounterIndexCache.get(ce);
  if (!m) {
    m = new Map(ce.defs.map((d, e) => [d.id, e]));
    encounterIndexCache.set(ce, m);
  }
  return m.get(id) ?? -1;
}

/** A fresh state's records: one per elite or boss spawn, in state.foes order. */
export function freshBosses(ce: ChapterEncounters | undefined, bosses: ChapterBosses | undefined): BossState[] {
  if (!ce) return [];
  const out: BossState[] = [];
  ce.spawns.forEach((s, i) => {
    if (!isBossKind(s.kind)) return;
    const enc = ce.defs[s.encounter]!.id;
    const arena = bosses ? bosses.arenas.findIndex((a) => a.encounter === enc) : -1;
    out.push(freshBossRecord(s.id, s.kind, i, s.encounter, arena));
  });
  return out;
}

function recordFresh(r: BossState): boolean {
  return (
    r.phase === 1 &&
    r.move === "none" &&
    r.step === 0 &&
    r.moves === 0 &&
    r.wait === 0 &&
    r.guard === 0 &&
    r.heat === 0 &&
    r.armour === 0 &&
    r.regen === 0 &&
    r.ox === 0 &&
    r.oz === 0 &&
    r.ex === 0 &&
    r.ez === 0 &&
    r.travelled === 0 &&
    r.circles.length === 0 &&
    r.radius === 0 &&
    r.sites.length === 0 &&
    r.containers.length === 0 &&
    !r.sealed
  );
}

/** Whether every record is a fresh state's (the sim hashes them only once one isn't). */
export function bossesUntouched(state: CampaignWorldState): boolean {
  for (const r of state.bosses) if (!recordFresh(r)) return false;
  return true;
}

/** The ints that pin the records in a state hash. */
export function bossInts(state: CampaignWorldState): number[] {
  const out: number[] = [state.bosses.length];
  for (const r of state.bosses) {
    out.push(r.foe, r.encounter, r.arena, r.phase, BOSS_MOVES.indexOf(r.move), r.step, r.moves, r.wait, r.guard, r.heat, r.armour, r.regen, r.ox, r.oz, r.ex, r.ez, r.travelled, r.radius, r.sealed ? 1 : 0);
    out.push(r.circles.length);
    for (const c of r.circles) out.push(c.x, c.y, c.z);
    out.push(r.sites.length, ...r.sites, r.containers.length);
    for (const c of r.containers) out.push(c.site, c.ticks);
  }
  return out;
}

/** Sets the bosses' dynamic slots from a state (null: a fresh one's, all off): a sealed arena's seals while its fight is on, each standing container's site. */
export function syncBosses(bosses: ChapterBosses | undefined, ce: ChapterEncounters | undefined, world: OpenWorld, state: CampaignWorldState | null): void {
  if (!bosses) return;
  const cs = world.colliders;
  for (const a of bosses.arenas) {
    const e = encounterIndex(ce, a.encounter);
    const ph = state && e >= 0 ? state.encounters[e]?.phase : undefined;
    const sealed = ph === "alert" || ph === "engaged";
    for (const s of a.seals) setSlot(cs, s.slot, sealed);
    for (const s of a.sites) setSlot(cs, s.slot, false);
  }
  if (!state?.bosses) return;
  for (const r of state.bosses) {
    const a = bosses.arenas[r.arena];
    if (a) for (const c of r.containers) setSlot(cs, a.sites[c.site]!.slot, true);
  }
}

/* ------------------------------------------------------------------ the context */

export interface BossesCtx {
  world: OpenWorld;
  cx: CombatCtx;
  ec: EncountersCtx;
  bosses: ChapterBosses | null;
  rules: Readonly<BossRules>;
  t: BossTicks;
  /** Per foe: its record (an index into state.bosses), -1 none. */
  recordOf: Int32Array;
}

/**
 * The bosses' context on a chapter's encounters (and their furniture): hooks the combat's
 * adjustHit and bossVolume, the foes' special tick, the encounters' onReset and onCleared, and
 * the objects' onBlast.
 */
export function bossesCtx(ec: EncountersCtx, bosses: ChapterBosses | undefined, octx: ObjectsCtx | null): BossesCtx {
  const world = ec.cx.world;
  const rules = bosses?.rules ?? BOSS_RULES_V1;
  const recordOf = new Int32Array(ec.ce.spawns.length).fill(-1);
  let k = 0;
  ec.ce.spawns.forEach((s, i) => {
    if (isBossKind(s.kind)) recordOf[i] = k++;
  });
  const bc: BossesCtx = { world, cx: ec.cx, ec, bosses: bosses ?? null, rules, t: bossTicks(rules, world.rules.tickHz), recordOf };
  ec.cx.adjustHit = (state, i, damage, heavy) => adjustHit(bc, state, i, damage, heavy);
  ec.cx.bossVolume = (state, i) => bossVolume(bc, state, i);
  ec.fc.special = (fc, state, i) => stepSpecial(bc, fc, state, i);
  ec.onReset = (state, e) => resetBosses(bc, state, e);
  ec.onCleared = (state, e) => bossDefeated(bc, state, e);
  if (octx) octx.onBlast = (state, x, y, z, radius) => blastNear(bc, state, x, y, z, radius);
  return bc;
}

/** Foe i's record, or undefined. */
export function recordOf(bc: BossesCtx, state: CampaignWorldState, i: number): BossState | undefined {
  const k = bc.recordOf[i] ?? -1;
  return k >= 0 ? state.bosses[k] : undefined;
}

function arenaRect(bc: BossesCtx, e: number): ArenaRect | null {
  return bc.ec.ce.defs[e]?.arena?.area ?? null;
}

const d2 = (ax: number, az: number, bx: number, bz: number): number => (ax - bx) * (ax - bx) + (az - bz) * (az - bz);

function flagLive(state: CampaignWorldState, flag: string | null): boolean {
  return flag !== null && !hasFlag(state.flags, flag);
}

function raiseFlag(state: CampaignWorldState, flag: string): void {
  if (setFlag(state.flags, flag)) emitCombat(state, "flag", -1, { id: flag, amount: 1 });
}

/* ------------------------------------------------------------------ hits on elites and bosses */

/** The modes a Bulwark's guard is up in. */
const GUARD_UP: ReadonlySet<FoeMode> = new Set<FoeMode>(["idle", "patrol", "alert", "chase", "tell", "return"]);

/** combat.ts's adjustHit for elites and bosses: the guard, the back, exposure, armour, the transition, the phase line. */
function adjustHit(bc: BossesCtx, state: CampaignWorldState, i: number, damage: number, heavy: boolean): number {
  const f = state.foes[i]!;
  const r = recordOf(bc, state, i);
  if (!r) return damage;
  const R = bc.rules;
  switch (f.kind) {
    case "crusher": {
      const b = state.player.body;
      const gap = b.x === f.x && b.z === f.z ? 0 : aimGap(aimToward(b.x - f.x, b.z - f.z), f.yaw);
      if (gap <= R.guardCone && r.guard === 0 && GUARD_UP.has(f.mode)) {
        if (!heavy) {
          const c = state.player.combat;
          c.stamina = Math.max(0, c.stamina - R.blockStamina);
          emitCombat(state, "block", i, { id: f.id, amount: R.blockStamina });
          return -1;
        }
        r.guard = bc.t.guardBroken;
        emitCombat(state, "guard-break", i, { id: f.id });
        return damage;
      }
      if (gap >= 128 - R.backCone) {
        const dealt = floorDiv(damage * R.backPermille, 1000);
        emitCombat(state, "weak-spot", i, { id: f.id, amount: dealt });
        return dealt;
      }
      return damage;
    }
    case "haulback":
      return f.mode === "recover" && r.move === "overheat" ? floorDiv(damage * R.exposedPermille, 1000) : damage;
    case "dockwarden": {
      if (f.mode === "transition") {
        emitCombat(state, "boss-immune", i, { id: f.id });
        return -1;
      }
      let dealt = damage;
      if (r.armour > 0) {
        dealt = floorDiv(dealt * R.armourPermille, 1000);
        if (heavy) {
          r.armour -= 1;
          r.regen = bc.t.armourRegen;
          emitCombat(state, "armour-chip", i, { id: f.id, amount: r.armour });
        }
      }
      // Phase 1 ends at the phase line: nothing takes it further (the transition comes first).
      if (r.phase === 1) dealt = Math.max(0, Math.min(dealt, f.hp - floorDiv(f.maxHp * R.phase2Permille, 1000)));
      return dealt;
    }
    default:
      return damage;
  }
}

/** A barrel blew at (x, y, z): every Bulwark within its reach (and its own) staggers, its guard broken. */
function blastNear(bc: BossesCtx, state: CampaignWorldState, x: number, y: number, z: number, radius: number): void {
  for (const r of state.bosses) {
    if (r.kind !== "crusher") continue;
    const i = r.foe;
    const f = state.foes[i]!;
    if (!foeLive(f) || !bc.cx.present(state, i)) continue;
    const reach = radius + bc.cx.foeRules.crusher.hitRadiusMilli;
    if (d2(f.x, f.z, x, z) > reach * reach || Math.abs(foeCentre(bc.cx, f) - (y + 500)) > 3000) continue;
    f.mode = "stagger";
    f.timer = bc.t.blastStagger;
    f.swing = 0;
    f.hit = false;
    f.poise = 0;
    r.guard = bc.t.guardBroken;
    r.move = "none";
    emitCombat(state, "foe-stagger", i, { id: f.id, text: "blast" });
    bc.cx.provoke(state, i);
  }
}

/* ------------------------------------------------------------------ telegraphs */

const aimVec = (aim: number): readonly [number, number] => AIM_VECTORS[((aim % 256) + 256) % 256]!;

/** A Bulwark's charge reaches the player within this (centre to centre). */
function crusherContact(bc: BossesCtx): number {
  return bc.cx.foeRules.crusher.radiusMilli + bc.world.rules.bodyRadiusMilli + bc.rules.crusherContactMilli;
}

function bigContact(bc: BossesCtx, kind: FoeKind): number {
  return bc.cx.foeRules[kind].radiusMilli + bc.world.rules.bodyRadiusMilli + (kind === "haulback" ? bc.rules.laneContactMilli : bc.rules.dwContactMilli);
}

/** combat.ts's foeVolume for elites and bosses: a charge's lane, a sweep's arc, marked circles. */
export function bossVolume(bc: BossesCtx, state: CampaignWorldState, i: number): FoeVolume | null {
  const f = state.foes[i];
  const r = f ? recordOf(bc, state, i) : undefined;
  if (!f || !r || (f.mode !== "tell" && f.mode !== "active")) return null;
  const live = f.mode === "active";
  switch (r.move) {
    case "charge":
    case "lane": {
      if (f.kind === "crusher") {
        const contact = crusherContact(bc);
        const length = bc.cx.foeRules.crusher.reachMilli + contact;
        const [ax, az] = aimVec(f.aim);
        const ox = live ? r.ox : f.x;
        const oz = live ? r.oz : f.z;
        return { shape: "lane", x: ox, y: f.y, z: oz, aim: f.aim, ex: ox + roundDiv(ax * length, 4096), ez: oz + roundDiv(az * length, 4096), length, halfWidth: contact, live };
      }
      const contact = bigContact(bc, f.kind);
      return { shape: "lane", x: r.ox, y: f.y, z: r.oz, aim: f.aim, ex: r.ex, ez: r.ez, length: lengthMilli(r.ex - r.ox, r.ez - r.oz), halfWidth: contact, live };
    }
    case "sweep":
      return { shape: "arc", x: f.x, y: f.y, z: f.z, aim: f.aim, reach: bc.rules.sweepReachMilli, cone: bc.rules.sweepCone, live };
    case "drop":
    case "vents":
      return { shape: "circles", circles: r.circles.map((c) => ({ x: c.x, y: c.y, z: c.z, radius: r.radius })), live };
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ moving big bodies */

/** Where a body of `radius` can stand at (x, z) coming from height y (its floor), or null: on the field, on land, no more than a step up or down, clear of movement solids, inside `rect` shrunk by the radius. */
function bigFloor(bc: BossesCtx, x: number, z: number, y: number, radius: number, rect: ArenaRect | null): number | null {
  const w = bc.world;
  if (!inside(w.field, x, z)) return null;
  if (rect && (x < rect.minX + radius || x > rect.maxX - radius || z < rect.minZ + radius || z > rect.maxZ - radius)) return null;
  if (groundFooting(w, x, z) === FOOTING.none) return null;
  const ny = standY(w, x, z);
  if (Math.abs(ny - y) > w.rules.stepUpMilli) return null;
  if (blocked(w.colliders, x, z, radius, ny + 50, ny + 2000, FLAG.move)) return null;
  return ny;
}

/** Moves foe f by (dx, dz) as a body of `radius` (sliding along an axis when the full step is blocked). True when it made the full step. */
function moveBig(bc: BossesCtx, f: FoeState, dx: number, dz: number, radius: number, rect: ArenaRect | null): boolean {
  if (dx === 0 && dz === 0) return true;
  let y = bigFloor(bc, f.x + dx, f.z + dz, f.y, radius, rect);
  if (y !== null) {
    f.x += dx;
    f.z += dz;
    f.y = y;
    f.vy = 0;
    f.ground = "land";
    return true;
  }
  const xFirst = Math.abs(dx) >= Math.abs(dz);
  for (const axis of xFirst ? [0, 1] : [1, 0]) {
    if (axis === 0 && dx !== 0 && (y = bigFloor(bc, f.x + dx, f.z, f.y, radius, rect)) !== null) {
      f.x += dx;
      f.y = y;
      return false;
    }
    if (axis === 1 && dz !== 0 && (y = bigFloor(bc, f.x, f.z + dz, f.y, radius, rect)) !== null) {
      f.z += dz;
      f.y = y;
      return false;
    }
  }
  return false;
}

/** Headings tried when the straight step is blocked: 30°, 60° and 90° either side (aim steps), the foe's own side first. */
const DETOURS: readonly number[] = [21, 43, 64];

/**
 * Walks boss i toward (tx, tz) at `pace` mm a tick inside its arena, never into the player's
 * room: straight, else (round cover) the first of 30°, 60°, 90° off either side that is clear
 * for its body. True once within 0.9 m.
 */
function walkBig(bc: BossesCtx, state: CampaignWorldState, i: number, tx: number, tz: number, pace: number): boolean {
  const f = state.foes[i]!;
  const dx = tx - f.x;
  const dz = tz - f.z;
  const len = lengthMilli(dx, dz);
  if (len <= 900) return true;
  const step = Math.min(pace, len);
  const k = bc.cx.foeRules[f.kind];
  const rect = arenaRect(bc, f.encounter);
  const bx = f.x;
  const bz = f.z;
  const by = f.y;
  if (!moveBig(bc, f, roundDiv(dx * step, len), roundDiv(dz * step, len), k.bodyMilli, rect)) {
    f.x = bx;
    f.z = bz;
    f.y = by;
    const base = aimToward(dx, dz);
    const side = i % 2 === 0 ? 1 : -1;
    detour: for (const off of DETOURS) {
      for (const sgn of [side, -side]) {
        const [ax, az] = aimVec(base + sgn * off);
        if (moveBig(bc, f, roundDiv(ax * step, 4096), roundDiv(az * step, 4096), k.bodyMilli, rect)) break detour;
        f.x = bx;
        f.z = bz;
        f.y = by;
      }
    }
  }
  f.yaw = aimToward(dx, dz);
  const p = state.player;
  if (!p.dead && p.mode !== "drive") {
    const room = k.radiusMilli + bc.world.rules.bodyRadiusMilli;
    const now = d2(f.x, f.z, p.body.x, p.body.z);
    if (now < room * room && now < d2(bx, bz, p.body.x, p.body.z)) {
      f.x = bx;
      f.z = bz;
      f.y = by;
    }
  }
  return false;
}

/** Where a charge from (x, z) along `aim` ends: `max` mm on, or sooner where its body would leave the arena (static solids it meets stop it on the way). */
function laneEnd(bc: BossesCtx, f: FoeState, max: number): [number, number] {
  const rect = arenaRect(bc, f.encounter);
  const r = bc.cx.foeRules[f.kind].bodyMilli;
  const [ax, az] = aimVec(f.aim);
  let len = 0;
  while (len < max) {
    const next = Math.min(max, len + 500);
    const x = f.x + roundDiv(ax * next, 4096);
    const z = f.z + roundDiv(az * next, 4096);
    if (rect && (x < rect.minX + r || x > rect.maxX - r || z < rect.minZ + r || z > rect.maxZ - r)) break;
    len = next;
  }
  return [f.x + roundDiv(ax * len, 4096), f.z + roundDiv(az * len, 4096)];
}

/** Whether the player is level with foe f (centres within the reach's rise). */
function level(bc: BossesCtx, state: CampaignWorldState, f: FoeState): boolean {
  return Math.abs(foeCentre(bc.cx, f) - (state.player.body.y + bc.cx.rules.centreMilli)) < bc.cx.rules.reachRiseMilli;
}

/** A charging body meets the player (within `contact`, level, once a move): its damage. "hit": it landed. */
function chargeMeets(bc: BossesCtx, state: CampaignWorldState, i: number, contact: number, damage: number): "hit" | "dodged" | "none" | "miss" {
  const f = state.foes[i]!;
  if (f.hit || !playerTargetable(state)) return "miss";
  const b = state.player.body;
  if (d2(f.x, f.z, b.x, b.z) > contact * contact || !level(bc, state, f)) return "miss";
  const res = damagePlayer(bc.cx, state, damage, i);
  if (res !== "none") f.hit = true;
  return res;
}

/** Pushes a body at (x, z) of `radius` out of a box it is in (grown by the radius) to the nearest side, if that spot is clear; the new spot or null. */
function pushOut(bc: BossesCtx, area: Area, x: number, z: number, y: number, radius: number): [number, number] | null {
  if (area.shape !== "box") return null;
  if (x <= area.minX - radius || x >= area.maxX + radius || z <= area.minZ - radius || z >= area.maxZ + radius) return null;
  const west = x - (area.minX - radius - 1);
  const east = area.maxX + radius + 1 - x;
  const north = z - (area.minZ - radius - 1);
  const south = area.maxZ + radius + 1 - z;
  const least = Math.min(west, east, north, south);
  let nx = x;
  let nz = z;
  if (least === west) nx = area.minX - radius - 1;
  else if (least === east) nx = area.maxX + radius + 1;
  else if (least === north) nz = area.minZ - radius - 1;
  else nz = area.maxZ + radius + 1;
  const w = bc.world;
  if (!inside(w.field, nx, nz) || blocked(w.colliders, nx, nz, radius - 1, y, y + w.rules.bodyHeightMilli, FLAG.move)) return null;
  return [nx, nz];
}

/* ------------------------------------------------------------------ the special tick */

/** foes.ts's special tick: the Bulwark's charge (the rest of it walks as a sentry), the bosses' every mode. */
function stepSpecial(bc: BossesCtx, fc: FoesCtx, state: CampaignWorldState, i: number): boolean {
  const f = state.foes[i]!;
  if (!isBossKind(f.kind)) return false;
  const r = recordOf(bc, state, i);
  if (!r) return false;
  if (f.kind === "crusher") return stepBulwark(bc, fc, state, i, r);
  if (f.kind === "dockwarden") stepFrostwarden(bc, state, i, r);
  else stepFrosttusk(bc, state, i, r);
  return true;
}

/* ------------------------------------------------------------------ the Bulwark */

function stepBulwark(bc: BossesCtx, fc: FoesCtx, state: CampaignWorldState, i: number, r: BossState): boolean {
  const f = state.foes[i]!;
  const kt = bc.cx.foeTicks.crusher;
  if (f.mode !== "tell" && f.mode !== "active" && f.mode !== "recover") r.move = "none";
  if (f.mode === "chase") {
    // It chases as a sentry; a tell it starts is the charge's (its lane locked from here).
    stepWalker(fc, state, i);
    // (stepWalker may have moved it on.)
    if ((f.mode as FoeMode) === "tell") {
      r.move = "charge";
      r.ox = f.x;
      r.oz = f.z;
      r.travelled = 0;
    }
    return true;
  }
  if (f.mode === "tell") {
    f.yaw = f.aim;
    f.timer -= 1;
    if (f.timer > 0) return true;
    f.mode = "active";
    f.timer = kt.active;
    f.hit = false;
    r.ox = f.x;
    r.oz = f.z;
    emitCombat(state, "foe-swing", i, { id: f.id, amount: 0 });
    crusherCharge(bc, state, i, r);
    return true;
  }
  if (f.mode === "active") {
    crusherCharge(bc, state, i, r);
    return true;
  }
  return false;
}

/** One tick of a Bulwark's charge: 3 m over its active ticks along its aim, stopping at a solid or at the player it hits (a dodge lets it through). */
function crusherCharge(bc: BossesCtx, state: CampaignWorldState, i: number, r: BossState): void {
  const f = state.foes[i]!;
  const k = bc.cx.foeRules.crusher;
  const kt = bc.cx.foeTicks.crusher;
  const step = roundDiv(k.reachMilli, kt.active);
  const [ax, az] = aimVec(f.aim);
  const full = moveBig(bc, f, roundDiv(ax * step, 4096), roundDiv(az * step, 4096), k.bodyMilli, null);
  r.travelled = lengthMilli(f.x - r.ox, f.z - r.oz);
  const res = chargeMeets(bc, state, i, crusherContact(bc), k.damage);
  f.timer -= 1;
  if (!full || res === "hit") f.timer = 0;
  if (f.timer > 0) return;
  f.mode = "recover";
  f.timer = kt.recover;
  f.swing = 0;
}

/* ------------------------------------------------------------------ the bosses' shared modes */

/** Idle, alert, walking home, the transition and the recovery: true when it handled the tick. */
function stepBigCommon(bc: BossesCtx, state: CampaignWorldState, i: number, r: BossState): boolean {
  const f = state.foes[i]!;
  const k = bc.cx.foeRules[f.kind];
  const hz = bc.world.rules.tickHz;
  const b = state.player.body;
  switch (f.mode) {
    case "idle":
    case "patrol":
      if (f.x !== f.home.x || f.z !== f.home.z) walkBig(bc, state, i, f.home.x, f.home.z, roundDiv(k.walkMilliPerSecond, hz));
      else f.yaw = f.home.yaw;
      return true;
    case "alert":
      face(f, b.x, b.z);
      if (f.timer > 0) f.timer -= 1;
      if (f.timer === 0) {
        toChase(f);
        f.timer = bc.t.cooldown;
        emitCombat(state, "boss-start", i, { id: f.id });
      }
      return true;
    case "return":
      f.timer += 1;
      if (f.timer > bc.t.ret) {
        f.x = f.home.x;
        f.y = f.home.y;
        f.z = f.home.z;
      }
      if (walkBig(bc, state, i, f.home.x, f.home.z, roundDiv(k.runMilliPerSecond, hz)) || (f.x === f.home.x && f.z === f.home.z)) {
        f.x = f.home.x;
        f.y = f.home.y;
        f.z = f.home.z;
        f.timer = 0;
        f.yaw = f.home.yaw;
        f.mode = "idle";
      }
      return true;
    case "transition":
      f.timer -= 1;
      if (f.timer <= 0) {
        toChase(f);
        f.timer = bc.t.cooldown;
      }
      return true;
    case "recover":
      f.timer -= 1;
      if (f.timer <= 0) {
        r.move = "none";
        r.step = 0;
        toChase(f);
        f.timer = f.kind === "haulback" ? bc.t.haulCooldown : bc.t.cooldown;
      }
      return true;
    case "stagger":
      toChase(f);
      return true;
    default:
      return false;
  }
}

/** Starts a move's tell, aimed at the player. */
function beginTell(state: CampaignWorldState, i: number, r: BossState, move: BossMove, ticks: number): void {
  const f = state.foes[i]!;
  const b = state.player.body;
  face(f, b.x, b.z);
  f.aim = f.yaw;
  f.mode = "tell";
  f.timer = ticks;
  f.hit = false;
  r.move = move;
  emitCombat(state, "boss-move", i, { id: f.id, text: move, amount: ticks });
}

/* ------------------------------------------------------------------ the Frosttusk */

/** The drop sites for a drop: the free one nearest the player, then the nearest dropSpread from those taken; none under the Frosttusk. */
function pickSites(bc: BossesCtx, state: CampaignWorldState, f: FoeState, r: BossState): number[] {
  const a = bc.bosses?.arenas[r.arena];
  if (!a || a.sites.length === 0) return [];
  const b = state.player.body;
  const R = bc.rules;
  const clearOfBody = bc.cx.foeRules.haulback.radiusMilli + floorDiv(bc.bosses!.siteSizeMilli * 3, 4) + 1000;
  const taken = new Set(r.containers.map((c) => c.site));
  const order = a.sites
    .map((s, k) => ({ k, d: d2(s.x, s.z, b.x, b.z) }))
    .filter(({ k }) => !taken.has(k) && d2(a.sites[k]!.x, a.sites[k]!.z, f.x, f.z) > clearOfBody * clearOfBody)
    .sort((p, q) => p.d - q.d || p.k - q.k);
  const out: number[] = [];
  for (const { k } of order) {
    if (out.length >= R.dropCount) break;
    const s = a.sites[k]!;
    if (out.every((o) => d2(a.sites[o]!.x, a.sites[o]!.z, s.x, s.z) >= R.dropSpreadMilli * R.dropSpreadMilli)) out.push(k);
  }
  return out;
}

function stepFrosttusk(bc: BossesCtx, state: CampaignWorldState, i: number, r: BossState): void {
  if (stepBigCommon(bc, state, i, r)) return;
  const f = state.foes[i]!;
  const k = bc.cx.foeRules.haulback;
  const R = bc.rules;
  const t = bc.t;
  const hz = bc.world.rules.tickHz;
  const b = state.player.body;
  switch (f.mode) {
    case "chase": {
      if (f.timer > 0) f.timer -= 1;
      if (!playerTargetable(state)) return;
      const d = lengthMilli(b.x - f.x, b.z - f.z);
      if (d > R.haulHoldMilli) walkBig(bc, state, i, b.x, b.z, roundDiv(k.walkMilliPerSecond, hz));
      else face(f, b.x, b.z);
      if (f.timer !== 0 || d > R.haulRangeMilli) return;
      let move: BossMove = r.moves % 2 === 0 ? "drop" : "lane";
      const sites = move === "drop" ? pickSites(bc, state, f, r) : [];
      if (move === "drop" && sites.length === 0) move = "lane";
      r.moves += 1;
      if (move === "drop") {
        const a = bc.bosses!.arenas[r.arena]!;
        r.sites = sites;
        r.circles = sites.map((s) => ({ x: a.sites[s]!.x, y: a.sites[s]!.y, z: a.sites[s]!.z }));
        r.radius = R.dropRadiusMilli;
        beginTell(state, i, r, "drop", t.dropTell);
      } else {
        beginTell(state, i, r, "lane", t.laneTell);
        r.ox = f.x;
        r.oz = f.z;
        r.travelled = 0;
        [r.ex, r.ez] = laneEnd(bc, f, R.laneMaxMilli);
      }
      return;
    }
    case "tell":
      f.yaw = f.aim;
      f.timer -= 1;
      if (f.timer > 0) return;
      f.mode = "active";
      f.hit = false;
      emitCombat(state, "foe-swing", i, { id: f.id, text: r.move });
      if (r.move === "drop") {
        f.timer = t.dropActive - 1;
        dropContainers(bc, state, i, r);
      } else {
        f.timer = t.laneActive;
        laneTick(bc, state, i, r, t.laneStep, R.laneDamage);
      }
      if (f.timer <= 0) endHaulAttack(bc, state, i, r);
      return;
    case "active":
      if (r.move === "drop") f.timer -= 1;
      else laneTick(bc, state, i, r, t.laneStep, R.laneDamage);
      if (f.timer <= 0) endHaulAttack(bc, state, i, r);
      return;
    default:
      return;
  }
}

/** The containers land on their circles: 40 to the player inside one (once), each a solid for 8 s, bodies under one pushed out. */
function dropContainers(bc: BossesCtx, state: CampaignWorldState, i: number, r: BossState): void {
  const f = state.foes[i]!;
  const a = bc.bosses!.arenas[r.arena]!;
  const cs = bc.world.colliders;
  const R = bc.rules;
  const p = state.player;
  const b = p.body;
  for (const k of r.sites) {
    const s = a.sites[k]!;
    if (!f.hit && playerTargetable(state) && d2(s.x, s.z, b.x, b.z) <= R.dropRadiusMilli * R.dropRadiusMilli && Math.abs(b.y - s.y) < 2000) {
      if (damagePlayer(bc.cx, state, R.dropDamage, i) !== "none") f.hit = true;
    }
    // Standing containerMillis from this tick (stepBosses counts it down at the end of each, this one too).
    r.containers.push({ site: k, ticks: bc.t.container + 1 });
    setSlot(cs, s.slot, true);
    emitCombat(state, "container-land", i, { id: f.id, target: k });
    // Nothing stays under it: the player and the foes go to its nearest side.
    if (p.mode !== "drive" && b.y < s.y + bc.bosses!.siteHeightMilli) {
      const out = pushOut(bc, s.area, b.x, b.z, b.y, bc.world.rules.bodyRadiusMilli);
      if (out) [b.x, b.z] = out;
    }
    for (let j = 0; j < state.foes.length; j += 1) {
      const g = state.foes[j]!;
      if (j === i || !foeLive(g) || g.kind === "drone") continue;
      const out = pushOut(bc, s.area, g.x, g.z, g.y, bc.cx.foeRules[g.kind].radiusMilli);
      if (out) [g.x, g.z] = out;
    }
  }
  r.sites = [];
}

/** One tick of a straight charge (the Frosttusk's lane, the Frostwarden's): `step` mm along its aim inside the arena, its body meeting the player once; it stops at a solid or at the player it hits. */
function laneTick(bc: BossesCtx, state: CampaignWorldState, i: number, r: BossState, step: number, damage: number): void {
  const f = state.foes[i]!;
  const k = bc.cx.foeRules[f.kind];
  const [ax, az] = aimVec(f.aim);
  const left = lengthMilli(r.ex - f.x, r.ez - f.z);
  const go = Math.min(step, left);
  const full = go > 0 && moveBig(bc, f, roundDiv(ax * go, 4096), roundDiv(az * go, 4096), k.bodyMilli, arenaRect(bc, f.encounter));
  r.travelled = lengthMilli(f.x - r.ox, f.z - r.oz);
  // It stops at the player it hits (a dodge, or a hit's invulnerability, lets it through).
  const res = chargeMeets(bc, state, i, bigContact(bc, f.kind), damage);
  f.timer -= 1;
  if (!full || go < step || res === "hit") f.timer = 0;
}

/** After an attack: the recovery, or every heatAttacks-th the overheat (exposed). */
function endHaulAttack(bc: BossesCtx, state: CampaignWorldState, i: number, r: BossState): void {
  const f = state.foes[i]!;
  f.mode = "recover";
  r.circles = [];
  r.radius = 0;
  r.heat += 1;
  if (r.heat >= bc.rules.heatAttacks) {
    r.heat = 0;
    r.move = "overheat";
    f.timer = bc.t.overheat;
    emitCombat(state, "overheat", i, { id: f.id, amount: f.timer });
  } else f.timer = bc.t.haulRecover;
}

/* ------------------------------------------------------------------ the Frostwarden */

const DOCKWARDEN_CYCLE: readonly BossMove[] = ["sweep", "charge", "vents"];

function stepFrostwarden(bc: BossesCtx, state: CampaignWorldState, i: number, r: BossState): void {
  const f = state.foes[i]!;
  const R = bc.rules;
  const t = bc.t;
  // At the phase line: the 2 s vent transition (invulnerable; whatever it was doing stops).
  if (r.phase === 1 && foeLive(f) && f.hp * 1000 <= f.maxHp * R.phase2Permille && f.mode !== "transition") {
    r.phase = 2;
    r.move = "none";
    r.step = 0;
    r.circles = [];
    r.radius = 0;
    f.mode = "transition";
    f.timer = t.transition;
    f.hit = true;
    emitCombat(state, "boss-phase", i, { id: f.id, amount: 2 });
    return;
  }
  if (stepBigCommon(bc, state, i, r)) return;
  const k = bc.cx.foeRules.dockwarden;
  const hz = bc.world.rules.tickHz;
  const b = state.player.body;
  const damage = r.phase === 1 ? R.damage1 : R.damage2;
  switch (f.mode) {
    case "chase": {
      if (f.timer > 0) f.timer -= 1;
      if (!playerTargetable(state)) return;
      const d = lengthMilli(b.x - f.x, b.z - f.z);
      if (f.timer === 0) {
        const next = DOCKWARDEN_CYCLE[r.moves % DOCKWARDEN_CYCLE.length]!;
        if (next === "sweep" && d > R.sweepEngageMilli) {
          // Closing in for a sweep; too long, and it goes on to its next move.
          if (r.wait < t.approach) {
            r.wait += 1;
            walkBig(bc, state, i, b.x, b.z, roundDiv(k.runMilliPerSecond, hz));
            return;
          }
          r.wait = 0;
          r.moves += 1;
          return;
        }
        r.wait = 0;
        r.moves += 1;
        r.step = 0;
        if (next === "sweep") beginTell(state, i, r, "sweep", t.sweepTell);
        else if (next === "charge") {
          beginTell(state, i, r, "charge", t.chargeTell);
          r.ox = f.x;
          r.oz = f.z;
          r.travelled = 0;
          [r.ex, r.ez] = laneEnd(bc, f, t.chargeStep * t.chargeActive);
        } else {
          const a = bc.bosses?.arenas[r.arena];
          const layout = a?.vents[Math.min(r.phase, a.vents.length) - 1] ?? [];
          r.circles = [...layout.map((v) => ({ x: v.x, y: v.y, z: v.z })), { x: b.x, y: b.y, z: b.z }];
          const wide = r.phase === 2 && flagLive(state, a?.ventFeed ?? null);
          r.radius = wide ? floorDiv(R.ventRadiusMilli * R.ventFeedPermille, 1000) : R.ventRadiusMilli;
          beginTell(state, i, r, "vents", t.ventTell);
        }
        return;
      }
      if (d > R.holdMilli) walkBig(bc, state, i, b.x, b.z, roundDiv(k.walkMilliPerSecond, hz));
      else face(f, b.x, b.z);
      return;
    }
    case "tell":
      f.yaw = f.aim;
      f.timer -= 1;
      if (f.timer > 0) return;
      f.mode = "active";
      f.hit = false;
      f.timer = r.move === "charge" ? t.chargeActive : r.move === "vents" ? t.ventActive : t.sweepActive;
      emitCombat(state, "foe-swing", i, { id: f.id, text: r.move, amount: r.step });
      dockwardenActive(bc, state, i, r, damage);
      return;
    case "active":
      dockwardenActive(bc, state, i, r, damage);
      return;
    default:
      return;
  }
}

/** One live tick of the Frostwarden's move; at its end the follow-up sweep's tell (phase 2) or the recovery. */
function dockwardenActive(bc: BossesCtx, state: CampaignWorldState, i: number, r: BossState, damage: number): void {
  const f = state.foes[i]!;
  const R = bc.rules;
  const t = bc.t;
  const b = state.player.body;
  if (r.move === "charge") laneTick(bc, state, i, r, t.chargeStep, damage);
  else {
    if (!f.hit && playerTargetable(state)) {
      let inside = false;
      if (r.move === "sweep") {
        const reach = R.sweepReachMilli + bc.world.rules.bodyRadiusMilli;
        inside = d2(f.x, f.z, b.x, b.z) <= reach * reach && level(bc, state, f) && ((b.x === f.x && b.z === f.z) || aimGap(aimToward(b.x - f.x, b.z - f.z), f.aim) <= R.sweepCone);
      } else {
        for (const c of r.circles) if (d2(c.x, c.z, b.x, b.z) <= r.radius * r.radius && Math.abs(b.y - c.y) < bc.cx.rules.reachRiseMilli) inside = true;
      }
      if (inside && damagePlayer(bc.cx, state, damage, i) !== "none") f.hit = true;
    }
    f.timer -= 1;
  }
  if (f.timer > 0) return;
  if (r.move === "sweep" && r.phase === 2 && r.step === 0 && playerTargetable(state)) {
    // Phase 2: a second sweep, after a tell of its own (re-aimed).
    r.step = 1;
    beginTell(state, i, r, "sweep", t.followTell);
    return;
  }
  f.mode = "recover";
  f.timer = r.phase === 1 ? t.recover1 : t.recover2;
  if (r.move === "vents") {
    r.circles = [];
    r.radius = 0;
  }
}

/* ------------------------------------------------------------------ every tick, resets, victory */

/** After the encounters: broken guards mend, containers stand their time, seals close and open, armour comes back. */
export function stepBosses(bc: BossesCtx, state: CampaignWorldState): void {
  const cs = bc.world.colliders;
  for (const r of state.bosses) {
    if (r.guard > 0) r.guard -= 1;
    const a = bc.bosses?.arenas[r.arena];
    if (r.containers.length > 0) {
      for (let k = 0; k < r.containers.length; ) {
        const c = r.containers[k]!;
        c.ticks -= 1;
        if (c.ticks > 0) {
          k += 1;
          continue;
        }
        r.containers.splice(k, 1);
        if (a) setSlot(cs, a.sites[c.site]!.slot, false);
        emitCombat(state, "container-gone", r.foe, { id: r.id, target: c.site });
      }
    }
    if (!a || a.seals.length === 0) continue;
    const ph = state.encounters[r.encounter]?.phase;
    const sealed = ph === "alert" || ph === "engaged";
    if (sealed !== r.sealed) {
      r.sealed = sealed;
      emitCombat(state, sealed ? "seal-close" : "seal-open", r.foe, { id: r.id });
      if (sealed) {
        r.armour = flagLive(state, a.armourFeed) ? bc.rules.armourPips : 0;
        r.regen = r.armour > 0 ? bc.t.armourRegen : 0;
      }
    }
    if (!sealed) continue;
    if (!flagLive(state, a.armourFeed)) {
      r.armour = 0;
      r.regen = 0;
    } else if (r.armour < bc.rules.armourPips) {
      r.regen = r.regen > 0 ? r.regen - 1 : bc.t.armourRegen - 1;
      if (r.regen === 0) {
        r.armour += 1;
        r.regen = r.armour < bc.rules.armourPips ? bc.t.armourRegen : 0;
        emitCombat(state, "armour-regen", r.foe, { id: r.id, amount: r.armour });
      }
    }
  }
}

/** Encounter e was reset, restored or marked cleared: its records as a fresh state's (their containers gone, a seal open). */
function resetBosses(bc: BossesCtx, state: CampaignWorldState, e: number): void {
  if (!state.bosses) return;
  const cs = bc.world.colliders;
  for (let k = 0; k < state.bosses.length; k += 1) {
    const r = state.bosses[k]!;
    if (r.encounter !== e) continue;
    const a = bc.bosses?.arenas[r.arena];
    if (a) for (const c of r.containers) setSlot(cs, a.sites[c.site]!.slot, false);
    if (r.sealed) {
      if (a) for (const s of a.seals) setSlot(cs, s.slot, false);
      emitCombat(state, "seal-open", r.foe, { id: r.id });
    }
    state.bosses[k] = freshBossRecord(r.id, r.kind, r.foe, r.encounter, r.arena);
  }
}

/** Encounter e was cleared in a fight: its bosses' victory (their flags; with every feed live, the title). */
function bossDefeated(bc: BossesCtx, state: CampaignWorldState, e: number): void {
  for (const r of state.bosses) {
    if (r.encounter !== e || r.kind === "crusher") continue;
    const a = bc.bosses?.arenas[r.arena];
    r.move = "none";
    r.step = 0;
    r.circles = [];
    r.radius = 0;
    if (a) {
      const feeds = [a.armourFeed, a.ventFeed].filter((x): x is string => x !== null);
      raiseFlag(state, a.defeatedFlag);
      if (a.titleFlag !== null && feeds.length > 0 && feeds.every((fl) => flagLive(state, fl))) raiseFlag(state, a.titleFlag);
    }
    emitCombat(state, "boss-defeated", r.foe, { id: r.id });
  }
}

/** Whether (x, z) is inside a sealed arena whose seal is closed now (its jump pads are dead). */
export function sealedAt(bc: BossesCtx, state: CampaignWorldState, x: number, z: number): boolean {
  for (const r of state.bosses) {
    if (!r.sealed) continue;
    const rect = arenaRect(bc, r.encounter);
    if (rect && x >= rect.minX && x <= rect.maxX && z >= rect.minZ && z <= rect.maxZ) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ for the HUD */

/** What the HUD's boss bar and the client's rendering need of record k. */
export interface BossView {
  id: string;
  kind: FoeKind;
  /** Its encounter's name ("Frosttusk", "The Frostwarden"). */
  name: string;
  /** Its foe (an index into state.foes). */
  foe: number;
  hp: number;
  maxHp: number;
  phase: number;
  mode: FoeMode;
  move: BossMove;
  /** Ticks left in the mode. */
  timer: number;
  /** Its arena (null: an elite's camp). */
  arena: ArenaRect | null;
  /** The Frostwarden's armour pips; the Frosttusk exposed (hits x2); a Bulwark's guard broken; a sealed arena closed. */
  armour: number;
  exposed: boolean;
  guardBroken: boolean;
  sealed: boolean;
  /** Its encounter is alert or engaged (the bar shows). */
  fighting: boolean;
}

export function bossView(bc: BossesCtx, state: CampaignWorldState, k: number): BossView | null {
  const r = state.bosses[k];
  const f = r ? state.foes[r.foe] : undefined;
  if (!r || !f) return null;
  const ph = state.encounters[r.encounter]?.phase;
  return {
    id: r.id,
    kind: r.kind,
    name: bc.ec.ce.defs[r.encounter]?.name ?? r.id,
    foe: r.foe,
    hp: f.hp,
    maxHp: f.maxHp,
    phase: r.phase,
    mode: f.mode,
    move: r.move,
    timer: f.timer,
    arena: arenaRect(bc, r.encounter),
    armour: r.armour,
    exposed: f.mode === "recover" && r.move === "overheat",
    guardBroken: r.guard > 0,
    sealed: r.sealed,
    fighting: ph === "alert" || ph === "engaged",
  };
}

/** The boss (not an elite) in a fight now, nearest the player: its record's index, -1 none. */
export function activeBoss(bc: BossesCtx, state: CampaignWorldState): number {
  const b = state.player.body;
  let best = -1;
  let bestD = 0;
  state.bosses.forEach((r, k) => {
    if (r.kind === "crusher") return;
    const ph = state.encounters[r.encounter]?.phase;
    const f = state.foes[r.foe]!;
    if ((ph !== "alert" && ph !== "engaged") || !foeLive(f)) return;
    const d = d2(f.x, f.z, b.x, b.z);
    if (best < 0 || d < bestD) {
      best = k;
      bestD = d;
    }
  });
  return best;
}
