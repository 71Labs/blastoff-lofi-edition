/**
 * Campaign: encounters, the foes' camps and road patrols (a chapter authors them:
 * chapters/ch1/encounters.ts; foes.ts moves and fights them; the sim runs this each tick).
 *
 * An encounter is a region (a centre and a radius), the radius it wakes in (activateRadius), its
 * leash, its spawns (a kind, a post, a patrol route), a scrap reward and an optional condition
 * (`requires`: until it holds, the camp isn't there). Its phase:
 *
 *   dormant   its foes stand their posts or walk their patrols; it isn't ticked at all while the
 *             player is more than tickRadiusMilli (160 m) from it. It turns ALERT when the player
 *             (on foot, alive) comes within activateRadius, a foe sees the player, or a strike
 *             lands on one; but no more than maxEngaged (3) encounters are alert or engaged at
 *             once (a strike always wakes its camp).
 *   alert     its foes turn to the player for alertMillis, then it is ENGAGED: they chase and fight.
 *             At most maxActive (5) foes across every fight hold a TOKEN and press the attack (the
 *             nearest; a foe mid-attack keeps its own); the rest hold back and circle.
 *   engaged   the LEASH: a foe that strays past leashRadius from the centre, or the player more
 *             than awayMilli (40 m) from every live foe for awayMillis (4 s), RESETS it.
 *   reset     its live foes walk home at full health (the fallen stay down); home, it is dormant.
 *             A strike on one wakes it again; the player more than 160 m off puts them home at once.
 *   cleared   every foe fell: its reward is given (scrap) and its id kept (state.cleared, saved).
 *
 * Resting at a beacon resets every encounter not cleared (the fallen get up again); dying resets
 * the alert, engaged and resetting ones (respawnAtBeacon).
 */
import { standY } from "../open-world/footing";
import { type BodyMode, spawnBody } from "../open-world/move";
import { createNavGrid, type NavGrid } from "../open-world/nav";
import type { OpenWorldRules } from "../open-world/rules";
import type { OpenWorld } from "../open-world/world";
import { type CombatCtx, type FoeKind, type FoeKindRules, type FoeState, emitCombat, foeEngaged, foeInts, foeLive, releaseLock } from "./combat";
import { type FoesCtx, HURT_CAP, droneDown, foeSees, playerTargetable, stepFoe } from "./foes";
import { type Condition, addItem, checkCondition, setFlag } from "./interactables";
import type { CampaignWorldState } from "./sim";

/* ------------------------------------------------------------------ rules */

export interface EncounterRules {
  tickRadiusMilli: number;
  maxEngaged: number;
  maxActive: number;
  awayMilli: number;
  awayMillis: number;
  alertMillis: number;
  /** A foe without a token keeps this far off (mm). */
  holdMinMilli: number;
  holdMaxMilli: number;
  /** A point counts as reached within this (mm). */
  reachMilli: number;
  repathMillis: number;
  /** A clear straight walk shorter than this is taken without a path (mm). */
  directMilli: number;
  maxExpand: number;
  /** Path searches across every foe in one tick. */
  searchesPerTick: number;
  stuckMillis: number;
  /** A foe notices the player no further up or down than this (mm); the player wakes a camp within activateRadius and this. */
  detectRiseMilli: number;
}

export const ENCOUNTER_RULES_V1: Readonly<EncounterRules> = Object.freeze({
  tickRadiusMilli: 160_000,
  maxEngaged: 3,
  maxActive: 5,
  awayMilli: 40_000,
  awayMillis: 4000,
  alertMillis: 500,
  holdMinMilli: 5000,
  holdMaxMilli: 9000,
  reachMilli: 900,
  repathMillis: 500,
  directMilli: 12_000,
  maxExpand: 1500,
  searchesPerTick: 2,
  stuckMillis: 1000,
  detectRiseMilli: 6000,
});

/* ------------------------------------------------------------------ what a chapter authors (mm) */

export interface FoeSpawnDef {
  kind: FoeKind;
  x: number;
  z: number;
  /** Its floor (a deck, a roof): default the ground there. */
  y?: number;
  /** The way it faces at its post (an aim step). */
  yaw?: number;
  /** Default its kind's. */
  hp?: number;
  /** A route it walks while dormant (it starts at its post, then goes round the points in order). */
  patrol?: readonly { x: number; z: number }[];
}

/**
 * A boss's fight is an encounter too (bosses.ts): its arena wakes it, a sealed one has no leash.
 * An outpost is a camp whose clearing lets you raise the crew's flag there (objects.ts specials).
 */
export type EncounterKind = "camp" | "patrol" | "boss" | "outpost";

/** A rectangle on the ground (mm). */
export interface ArenaRect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * A boss's arena: the rectangle its boss keeps inside (`area`); the fight wakes when the player
 * (on foot, alive) stands inside `wake` with its feet no higher than wakeMaxY (the Rocket Dock's
 * floor, not the plaza round it), whatever else is going on. A `sealed` arena closes its seals
 * while the fight is on (alert or engaged: bosses.ts) and has no leash: it ends in victory or a
 * death (respawnAtBeacon puts it back).
 */
export interface ArenaDef {
  area: ArenaRect;
  wake: ArenaRect;
  wakeMaxY: number;
  sealed: boolean;
}

export const inRect = (r: ArenaRect, x: number, z: number): boolean => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ;

export interface EncounterDef {
  id: string;
  name: string;
  kind: EncounterKind;
  district: string | null;
  x: number;
  z: number;
  radius: number;
  activateRadius: number;
  leashRadius: number;
  spawns: readonly FoeSpawnDef[];
  /** Scrap for clearing it. */
  reward: number;
  requires?: Condition;
  /** A boss's arena (kind "boss"): it wakes the fight instead of sight and the activate radius. */
  arena?: ArenaDef;
}

/* ------------------------------------------------------------------ resolved */

export interface FoeSpawn {
  id: string;
  kind: FoeKind;
  encounter: number;
  x: number;
  y: number;
  z: number;
  ground: BodyMode;
  yaw: number;
  hp: number;
  patrol: { x: number; y: number; z: number }[];
}

export interface ChapterEncounters {
  rules: Readonly<EncounterRules>;
  defs: EncounterDef[];
  /** Every foe, encounter by encounter (state.foes in the same order). */
  spawns: FoeSpawn[];
  /** Per encounter: its first foe and how many. */
  first: number[];
  count: number[];
}

/** Resolves a chapter's encounters on its world: each spawn's floor and footing, its patrol's points. */
export function resolveEncounters(defs: readonly EncounterDef[], world: OpenWorld, foeRules: Readonly<Record<FoeKind, Readonly<FoeKindRules>>>, rules: Readonly<EncounterRules> = ENCOUNTER_RULES_V1): ChapterEncounters {
  const spawns: FoeSpawn[] = [];
  const first: number[] = [];
  const count: number[] = [];
  const ids = new Set<string>();
  defs.forEach((d, e) => {
    if (ids.has(d.id)) throw new Error(`campaign encounters: ${d.id} twice`);
    ids.add(d.id);
    first.push(spawns.length);
    count.push(d.spawns.length);
    d.spawns.forEach((s, k) => {
      const k1 = foeRules[s.kind];
      const body = spawnBody(world, s.x, s.z, s.yaw ?? 0);
      const floor = s.y ?? body.y;
      const drone = s.kind === "drone";
      spawns.push({
        id: `${d.id}/${k}`,
        kind: s.kind,
        encounter: e,
        x: s.x,
        y: drone ? Math.max(floor, world.waterMilli) + k1.hoverMilli : floor,
        z: s.z,
        ground: drone ? "air" : s.y !== undefined ? "land" : body.mode,
        yaw: s.yaw ?? 0,
        hp: s.hp ?? k1.hp,
        patrol: (s.patrol ?? []).map((p) => ({ x: p.x, y: standY(world, p.x, p.z), z: p.z })),
      });
    });
  });
  return { rules, defs: defs.map((d) => ({ ...d })), spawns, first, count };
}

/* ------------------------------------------------------------------ state */

export type EncounterPhase = "dormant" | "alert" | "engaged" | "cleared" | "reset";
export const ENCOUNTER_PHASES: readonly EncounterPhase[] = ["dormant", "alert", "engaged", "cleared", "reset"];

export interface EncounterState {
  phase: EncounterPhase;
  /** Ticks left alert. */
  timer: number;
  /** Ticks the player has been away (engaged). */
  away: number;
}

export function freshFoe(s: FoeSpawn): FoeState {
  return {
    id: s.id,
    kind: s.kind,
    encounter: s.encounter,
    x: s.x,
    y: s.y,
    z: s.z,
    vy: 0,
    ground: s.ground,
    yaw: s.yaw,
    hp: s.hp,
    maxHp: s.hp,
    mode: s.patrol.length > 0 ? "patrol" : "idle",
    timer: 0,
    target: -1,
    home: { x: s.x, y: s.y, z: s.z, yaw: s.yaw },
    path: [],
    pathAt: 0,
    goal: -1,
    replan: 0,
    patrolAt: 0,
    aim: s.yaw,
    swing: 0,
    attacks: 0,
    hit: false,
    poise: 0,
    guard: 0,
    token: false,
    boltX: 0,
    boltY: 0,
    boltZ: 0,
    hurt: HURT_CAP,
    lastX: s.x,
    lastZ: s.z,
    stuck: 0,
  };
}

export function freshFoes(ce: ChapterEncounters | undefined): FoeState[] {
  return ce ? ce.spawns.map(freshFoe) : [];
}

export function freshEncounters(ce: ChapterEncounters | undefined): EncounterState[] {
  return ce ? ce.defs.map(() => ({ phase: "dormant" as const, timer: 0, away: 0 })) : [];
}

/** Whether the encounters' state is still a fresh one's: every encounter dormant, none cleared, every foe at its post as spawned (foeAtPost). */
export function encountersUntouched(state: CampaignWorldState): boolean {
  if (state.cleared.length > 0) return false;
  for (const e of state.encounters) if (e.phase !== "dormant" || e.timer !== 0 || e.away !== 0) return false;
  for (const f of state.foes) if (!foeAtPost(f)) return false;
  return true;
}

/** Whether a foe is as it was spawned: at its post, facing its way, full health, idle or about to patrol, nothing under way. */
export function foeAtPost(f: FoeState): boolean {
  const h = f.home;
  return (
    f.x === h.x &&
    f.y === h.y &&
    f.z === h.z &&
    f.vy === 0 &&
    f.yaw === h.yaw &&
    f.hp === f.maxHp &&
    (f.mode === "idle" || f.mode === "patrol") &&
    f.timer === 0 &&
    f.target === -1 &&
    f.path.length === 0 &&
    f.pathAt === 0 &&
    f.goal === -1 &&
    f.replan === 0 &&
    f.patrolAt === 0 &&
    f.aim === h.yaw &&
    f.swing === 0 &&
    f.attacks === 0 &&
    !f.hit &&
    f.poise === 0 &&
    f.guard === 0 &&
    !f.token &&
    f.boltX === 0 &&
    f.boltY === 0 &&
    f.boltZ === 0 &&
    f.hurt === HURT_CAP &&
    f.lastX === h.x &&
    f.lastZ === h.z &&
    f.stuck === 0
  );
}

/** The ints that pin the encounters' state in a state hash. */
export function encounterInts(state: CampaignWorldState): number[] {
  const out: number[] = [state.encounters.length];
  for (const e of state.encounters) out.push(ENCOUNTER_PHASES.indexOf(e.phase), e.timer, e.away);
  out.push(state.cleared.length);
  for (const id of state.cleared) {
    out.push(id.length);
    for (let i = 0; i < id.length; i += 1) out.push(id.charCodeAt(i));
  }
  out.push(state.foes.length);
  for (const f of state.foes) out.push(...foeInts(f));
  return out;
}

/* ------------------------------------------------------------------ the context */

export interface EncountersCtx {
  ce: ChapterEncounters;
  cx: CombatCtx;
  fc: FoesCtx;
  ticks: { alert: number; away: number };
  /** Scratch: per encounter, whether it is ticked this tick (rewritten every tick). */
  ticked: Uint8Array;
  /** Called when encounter e is reset, restored or marked cleared (bosses.ts puts its bosses' records back); set by the sim. */
  onReset: ((state: CampaignWorldState, e: number) => void) | null;
  /** Called when encounter e is cleared in a fight (bosses.ts: a boss's victory). */
  onCleared: ((state: CampaignWorldState, e: number) => void) | null;
}

const ticksOf = (ms: number, hz: number): number => Math.max(1, Math.round((ms * hz) / 1000));

/** The encounters' context on a chapter's world (with the combat context it fights by); hooks the combat's provoke and felled. */
export function encountersCtx(ce: ChapterEncounters, cx: CombatCtx, world: OpenWorld, nav: NavGrid = createNavGrid(world)): EncountersCtx {
  const r = ce.rules;
  const hz = world.rules.tickHz;
  const walkRules: Record<string, Readonly<OpenWorldRules>> = {};
  const runRules: Record<string, Readonly<OpenWorldRules>> = {};
  for (const kind of Object.keys(cx.foeRules) as FoeKind[]) {
    walkRules[kind] = Object.freeze({ ...world.rules, runMilliPerSecond: cx.foeRules[kind].walkMilliPerSecond });
    runRules[kind] = Object.freeze({ ...world.rules, runMilliPerSecond: cx.foeRules[kind].runMilliPerSecond });
  }
  const fc: FoesCtx = {
    cx,
    nav,
    walkRules,
    runRules,
    leash: ce.defs.map((d) => ({ x: d.x, z: d.z, r: d.leashRadius })),
    patrols: ce.spawns.map((s) => s.patrol),
    t: {
      holdMin: r.holdMinMilli,
      holdMax: r.holdMaxMilli,
      reach: r.reachMilli,
      repath: ticksOf(r.repathMillis, hz),
      direct: r.directMilli,
      maxExpand: r.maxExpand,
      stuck: ticksOf(r.stuckMillis, hz),
      detectRise: r.detectRiseMilli,
    },
    searches: 0,
    special: null,
  };
  const ec: EncountersCtx = { ce, cx, fc, ticks: { alert: ticksOf(r.alertMillis, hz), away: ticksOf(r.awayMillis, hz) }, ticked: new Uint8Array(ce.defs.length), onReset: null, onCleared: null };
  cx.provoke = (state, i) => provoke(ec, state, i);
  cx.felled = (state, i) => felled(ec, state, i);
  cx.present = (state, i) => {
    const f = state.foes[i];
    return f !== undefined && present(ec, state, f.encounter);
  };
  return ec;
}

/* ------------------------------------------------------------------ phases */

const d2 = (ax: number, az: number, bx: number, bz: number): number => (ax - bx) * (ax - bx) + (az - bz) * (az - bz);

function present(ec: EncountersCtx, state: CampaignWorldState, e: number): boolean {
  const r = ec.ce.defs[e]!.requires;
  return r === undefined || checkCondition(r, state);
}

/** Whether foe i is there to draw and fight (alive, its camp present). */
export function foePresent(ec: EncountersCtx, state: CampaignWorldState, i: number): boolean {
  const f = state.foes[i];
  return f !== undefined && foeLive(f) && present(ec, state, f.encounter) && state.encounters[f.encounter]?.phase !== "cleared";
}

function busy(state: CampaignWorldState): number {
  let n = 0;
  for (const e of state.encounters) if (e.phase === "alert" || e.phase === "engaged") n += 1;
  return n;
}

function foesOf(ec: EncountersCtx, e: number): [number, number] {
  return [ec.ce.first[e]!, ec.ce.first[e]! + ec.ce.count[e]!];
}

/** Encounter e wakes: its live foes turn to the player. */
export function alertEncounter(ec: EncountersCtx, state: CampaignWorldState, e: number): void {
  const es = state.encounters[e]!;
  es.phase = "alert";
  es.timer = ec.ticks.alert;
  es.away = 0;
  const [a, b] = foesOf(ec, e);
  for (let i = a; i < b; i += 1) {
    const f = state.foes[i]!;
    if (!foeLive(f)) continue;
    if (f.mode === "idle" || f.mode === "patrol" || f.mode === "return") {
      f.mode = "alert";
      f.timer = ec.ticks.alert;
      f.goal = -1;
      f.path = [];
      f.pathAt = 0;
    }
    f.target = 0;
  }
  emitCombat(state, "encounter-alert", e, { id: ec.ce.defs[e]!.id });
}

function provoke(ec: EncountersCtx, state: CampaignWorldState, i: number): void {
  const e = state.foes[i]!.encounter;
  const ph = state.encounters[e]!.phase;
  if (ph === "dormant" || ph === "reset") alertEncounter(ec, state, e);
}

function felled(ec: EncountersCtx, state: CampaignWorldState, i: number): void {
  const f = state.foes[i]!;
  droneDown(ec.fc, f);
  const e = f.encounter;
  const [a, b] = foesOf(ec, e);
  for (let j = a; j < b; j += 1) if (foeLive(state.foes[j]!)) {
    provoke(ec, state, i);
    return;
  }
  clearEncounter(ec, state, e);
}

/** Every foe of e fell: its reward, its id kept. */
function clearEncounter(ec: EncountersCtx, state: CampaignWorldState, e: number): void {
  const es = state.encounters[e]!;
  if (es.phase === "cleared") return;
  const d = ec.ce.defs[e]!;
  es.phase = "cleared";
  es.timer = 0;
  es.away = 0;
  setFlag(state.cleared, d.id);
  if (d.reward > 0) {
    addItem(state.inventory, "scrap", d.reward);
    emitCombat(state, "item", -1, { id: "scrap", amount: d.reward });
  }
  emitCombat(state, "encounter-cleared", e, { id: d.id, amount: d.reward });
  ec.onCleared?.(state, e);
}

/** The leash broke: live foes walk home at full health. */
function resetEncounter(ec: EncountersCtx, state: CampaignWorldState, e: number): void {
  const es = state.encounters[e]!;
  es.phase = "reset";
  es.timer = 0;
  es.away = 0;
  const [a, b] = foesOf(ec, e);
  for (let i = a; i < b; i += 1) {
    const f = state.foes[i]!;
    if (!foeLive(f)) continue;
    f.mode = "return";
    f.hp = f.maxHp;
    f.timer = 0;
    f.target = -1;
    f.token = false;
    f.swing = 0;
    f.hit = false;
    f.poise = 0;
    f.guard = 0;
    f.goal = -1;
    f.path = [];
    f.pathAt = 0;
    if (state.player.lock === i) releaseLock(state);
  }
  emitCombat(state, "encounter-reset", e, { id: ec.ce.defs[e]!.id });
  ec.onReset?.(state, e);
}

/** Encounter e as a fresh state has it (`revive`: the fallen too), dormant. */
export function restoreEncounter(ec: EncountersCtx, state: CampaignWorldState, e: number, revive: boolean): void {
  const es = state.encounters[e]!;
  es.phase = "dormant";
  es.timer = 0;
  es.away = 0;
  const [a, b] = foesOf(ec, e);
  for (let i = a; i < b; i += 1) {
    const f = state.foes[i]!;
    if (!revive && !foeLive(f)) continue;
    state.foes[i] = freshFoe(ec.ce.spawns[i]!);
    if (state.player.lock === i) releaseLock(state);
  }
  ec.onReset?.(state, e);
}

/** A beacon rest: every encounter not cleared comes back as it was (the fallen get up). */
export function restEncounters(ec: EncountersCtx, state: CampaignWorldState): void {
  for (let e = 0; e < state.encounters.length; e += 1) if (state.encounters[e]!.phase !== "cleared") restoreEncounter(ec, state, e, true);
}

/** A death: the encounters in a fight (alert, engaged, walking home) come back as they were. */
export function resetFights(ec: EncountersCtx, state: CampaignWorldState): void {
  for (let e = 0; e < state.encounters.length; e += 1) {
    const ph = state.encounters[e]!.phase;
    if (ph === "alert" || ph === "engaged" || ph === "reset") restoreEncounter(ec, state, e, true);
  }
}

/** Marks encounter e cleared without its reward (a save restored): its foes down. */
export function markCleared(ec: EncountersCtx, state: CampaignWorldState, e: number): void {
  const es = state.encounters[e]!;
  es.phase = "cleared";
  es.timer = 0;
  es.away = 0;
  const [a, b] = foesOf(ec, e);
  for (let i = a; i < b; i += 1) {
    const f = state.foes[i]!;
    f.hp = 0;
    f.mode = "dead";
    droneDown(ec.fc, f);
  }
  setFlag(state.cleared, ec.ce.defs[e]!.id);
  ec.onReset?.(state, e);
}

/* ------------------------------------------------------------------ the tick */

/** Who may press the attack: those mid-attack keep it; then the nearest engaged foes, up to maxActive. */
function assignTokens(ec: EncountersCtx, state: CampaignWorldState): void {
  const b = state.player.body;
  let held = 0;
  const want: number[] = [];
  for (let i = 0; i < state.foes.length; i += 1) {
    const f = state.foes[i]!;
    const ph = state.encounters[f.encounter]!.phase;
    // A boss (bosses.ts) fights without a token and doesn't count toward maxActive.
    const fighting = foeEngaged(f) && (ph === "engaged" || ph === "alert") && f.kind !== "haulback" && f.kind !== "dockwarden";
    if (!fighting) {
      f.token = false;
      continue;
    }
    if (f.token && (f.mode === "tell" || f.mode === "active" || f.mode === "recover")) held += 1;
    else want.push(i);
  }
  want.sort((i, j) => {
    const fi = state.foes[i]!;
    const fj = state.foes[j]!;
    const di = d2(fi.x, fi.z, b.x, b.z);
    const dj = d2(fj.x, fj.z, b.x, b.z);
    return di !== dj ? di - dj : i - j;
  });
  let left = ec.ce.rules.maxActive - held;
  for (const i of want) {
    state.foes[i]!.token = left > 0;
    if (left > 0) left -= 1;
  }
}

/** Foes "active" in the fight (holding a token): never more than maxActive. */
export function activeFoes(state: CampaignWorldState): number {
  let n = 0;
  for (const f of state.foes) if (f.token) n += 1;
  return n;
}

/** The encounters' tick, after the player's: phases (waking, the leash, going home), tokens, then each ticked foe. */
export function stepEncounters(ec: EncountersCtx, state: CampaignWorldState): void {
  const r = ec.ce.rules;
  const p = state.player;
  const b = p.body;
  const targetable = playerTargetable(state);
  ec.fc.searches = r.searchesPerTick;
  const far2 = r.tickRadiusMilli * r.tickRadiusMilli;
  const n = Math.min(state.encounters.length, ec.ticked.length);
  const ticked = ec.ticked;
  for (let e = 0; e < n; e += 1) {
    ticked[e] = 0;
    const es = state.encounters[e]!;
    if (es.phase === "cleared") continue;
    const d = ec.ce.defs[e]!;
    if (!present(ec, state, e)) {
      if (es.phase !== "dormant") restoreEncounter(ec, state, e, false);
      continue;
    }
    const far = d2(d.x, d.z, b.x, b.z) > far2;
    const [a, z] = foesOf(ec, e);
    switch (es.phase) {
      case "dormant": {
        if (far) continue;
        if (d.arena) {
          // A boss's arena: the fight wakes when the player stands in it (whatever else is on).
          if (targetable && inRect(d.arena.wake, b.x, b.z) && b.y <= d.arena.wakeMaxY) alertEncounter(ec, state, e);
          break;
        }
        if (targetable && busy(state) < r.maxEngaged) {
          const near = d2(d.x, d.z, b.x, b.z) <= d.activateRadius * d.activateRadius && Math.abs(b.y - standY(ec.cx.world, d.x, d.z)) <= r.detectRiseMilli;
          let seen = near;
          for (let i = a; i < z && !seen; i += 1) if (foeLive(state.foes[i]!) && foeSees(ec.fc, state, i)) seen = true;
          if (seen) alertEncounter(ec, state, e);
        }
        break;
      }
      case "alert":
        es.timer -= 1;
        if (es.timer <= 0) {
          es.phase = "engaged";
          es.timer = 0;
          emitCombat(state, "encounter-engaged", e, { id: d.id });
        }
        break;
      case "engaged": {
        // A sealed arena has no leash: the fight ends in victory or a death.
        if (p.dead || d.arena?.sealed) break;
        let strayed = false;
        let nearest = -1;
        for (let i = a; i < z; i += 1) {
          const f = state.foes[i]!;
          if (!foeLive(f)) continue;
          if (d2(f.x, f.z, d.x, d.z) > d.leashRadius * d.leashRadius) strayed = true;
          const fd = d2(f.x, f.z, b.x, b.z);
          if (nearest < 0 || fd < nearest) nearest = fd;
        }
        const gone = !targetable || nearest < 0 || nearest > r.awayMilli * r.awayMilli;
        es.away = gone ? es.away + 1 : 0;
        if (strayed || es.away >= ec.ticks.away) resetEncounter(ec, state, e);
        break;
      }
      case "reset": {
        if (far) {
          restoreEncounter(ec, state, e, false);
          continue;
        }
        let home = true;
        for (let i = a; i < z; i += 1) if (state.foes[i]!.mode === "return") home = false;
        if (home) {
          es.phase = "dormant";
          es.away = 0;
        }
        break;
      }
    }
    ticked[e] = 1;
  }
  assignTokens(ec, state);
  for (let i = 0; i < state.foes.length; i += 1) {
    const f = state.foes[i]!;
    if (ticked[f.encounter] === 1) stepFoe(ec.fc, state, i);
  }
}
