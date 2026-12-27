/**
 * Campaign: open-world combat, the player's kit and the rules every fighter shares. A strike or a
 * swing lands only when the two bodies' centres are within reachRiseMilli (1.5 m) of each other
 * vertically, so nothing hits across a 3 m ledge.
 *
 *   light      the `attack` press (a tap): a 3-hit combo, 2.7 m reach (plus the target's radius)
 *              in a front half-circle, 25 + 7 x its place in the combo; 6 stamina; lands 0.2 s in,
 *              over in 0.5 s; the next light within 1.4 s of the last is the combo's next.
 *   heavy      the `heavy` press, or `attack` held 380 ms (when `attackHeld` is sent): the plasma
 *              strike, 8.5 m reach in a ±57° cone (and a clear line), 65 + 16 per point of
 *              pressure, which it spends when it connects; 28 stamina; lands 0.48 s in, over in 0.92 s.
 *   dodge      the `dodge` press: a 13 m/s roll along the stick (back, without it) for 0.34 s;
 *              22 stamina; invulnerable from 0.055 s to 0.34 s into it. A hit that lands in that
 *              window is a PERFECT DODGE: no damage, +0.5 pressure, 0.25 s of invulnerability.
 *   pressure   0..3 points: +0.35 for each foe a light strike connects with, +0.5 a perfect dodge.
 *   stamina    100; comes back at 23 a second while idle or drinking; an action it can't pay for
 *              doesn't start ("stamina-low").
 *   flask      the `flask` press (hurt, a flask left): drinks for 0.9 s, +42 hp 0.7 s in; a hit
 *              before then interrupts it (the flask is spent).
 *   Rally      the `skill` press: 11 s cooldown; 3.5 s during which damage taken is 30%; a drone's
 *              bolt landing on you while it holds is reflected.
 *   lock-on    the `lock` press toggles: the nearest engaged foe within 20 m in front of you
 *              (state.player.lock); you face it while you stand and fight; it breaks past 25 m,
 *              when it falls, or when you climb, drive or die.
 *   auto-face  not locked, a strike turns you toward the nearest live foe within 6 m as it winds up.
 *
 * One action at a time (no cancels); a press during one waits up to 0.2 s for it to end. While
 * striking, drinking, rallying or reeling the stick does nothing; a dodge moves by itself.
 * Crates and barrels break or light from any strike that would reach them. After a hit the player is invulnerable for 0.65 s.
 *
 * Foes (foes.ts) and their camps (encounters.ts) share these rules; the sim (sim.ts) calls
 * beginActions before the player moves and stepCombat after.
 */
import { AIM_VECTORS } from "../input";
import { aimToward, roundDiv } from "../open-world/imath";
import type { BodyMode } from "../open-world/move";
import { lineOfSight } from "../open-world/sight";
import type { OpenWorld } from "../open-world/world";
import { aimGap } from "./interactables";
import { type ObjectsCtx, freeOnFeet, hurtPlayer, strikeProps } from "./objects";
import type { CampaignWorldState, WorldEvent, WorldEventKind } from "./sim";

/* ------------------------------------------------------------------ rules */

export interface CombatRules {
  /** Stamina in thousandths of a point (100 points). */
  staminaMax: number;
  staminaRegenPerSecond: number;
  lightCost: number;
  heavyCost: number;
  dodgeCost: number;
  /** The light combo. Cones are aim steps (256 a turn) either side of the facing. */
  lightMillis: number;
  lightHitMillis: number;
  lightReachMilli: number;
  lightCone: number;
  lightDamage: number;
  comboStepDamage: number;
  comboLength: number;
  comboWindowMillis: number;
  /** The heavy plasma strike; damage + heavyPressureDamage per point of pressure (floored). */
  heavyMillis: number;
  heavyHitMillis: number;
  heavyReachMilli: number;
  heavyCone: number;
  heavyDamage: number;
  heavyPressureDamage: number;
  heavyHoldMillis: number;
  /** The dodge: moves dodgeSpeed for dodgeMoveMillis; invulnerable from iframeFrom to iframeTo. */
  dodgeMillis: number;
  dodgeMoveMillis: number;
  dodgeSpeedMilliPerSecond: number;
  iframeFromMillis: number;
  iframeToMillis: number;
  /** Pressure in thousandths of a point. */
  pressureMax: number;
  pressurePerHit: number;
  pressurePerfectDodge: number;
  flaskMillis: number;
  flaskHealMillis: number;
  flaskHeal: number;
  rallyMillis: number;
  rallyCooldownMillis: number;
  rallyShieldMillis: number;
  rallyDamagePermille: number;
  /** A bolt reflected by Rally does this to the drone that fired it. */
  rallyReflectDamage: number;
  /** Reeling from a hit that interrupted a flask. */
  hitMillis: number;
  hurtInvulnMillis: number;
  perfectInvulnMillis: number;
  /** Hits land only when the bodies' centres are within this vertically (mm). */
  reachRiseMilli: number;
  lockRangeMilli: number;
  lockBreakMilli: number;
  lockCone: number;
  autoFaceMilli: number;
  /** A press during an action waits this long for it to end. */
  bufferMillis: number;
  /** A body's centre over its feet (mm). */
  centreMilli: number;
}

export const COMBAT_RULES_V1: Readonly<CombatRules> = Object.freeze({
  staminaMax: 100_000,
  staminaRegenPerSecond: 23_000,
  lightCost: 6000,
  heavyCost: 28_000,
  dodgeCost: 22_000,
  lightMillis: 500,
  lightHitMillis: 190,
  lightReachMilli: 2700,
  // dot >= -0.05: 93° either side.
  lightCone: 66,
  lightDamage: 25,
  comboStepDamage: 7,
  comboLength: 3,
  comboWindowMillis: 1400,
  heavyMillis: 920,
  heavyHitMillis: 480,
  heavyReachMilli: 8500,
  // dot >= 0.55: 57° either side.
  heavyCone: 40,
  heavyDamage: 65,
  heavyPressureDamage: 16,
  heavyHoldMillis: 380,
  dodgeMillis: 500,
  dodgeMoveMillis: 340,
  dodgeSpeedMilliPerSecond: 13_000,
  iframeFromMillis: 55,
  iframeToMillis: 340,
  pressureMax: 3000,
  pressurePerHit: 350,
  pressurePerfectDodge: 500,
  flaskMillis: 900,
  flaskHealMillis: 700,
  flaskHeal: 42,
  rallyMillis: 600,
  rallyCooldownMillis: 11_000,
  rallyShieldMillis: 3500,
  rallyDamagePermille: 300,
  rallyReflectDamage: 40,
  hitMillis: 250,
  hurtInvulnMillis: 650,
  perfectInvulnMillis: 250,
  reachRiseMilli: 1500,
  lockRangeMilli: 20_000,
  lockBreakMilli: 25_000,
  lockCone: 64,
  autoFaceMilli: 6000,
  bufferMillis: 200,
  centreMilli: 900,
});

/** Ticks for a duration measured as "at least this long": ceil(ms × hz / 1000). */
export const ticksCeil = (ms: number, hz: number): number => Math.max(1, Math.ceil((ms * hz) / 1000));

export interface CombatTicks {
  light: number;
  lightHit: number;
  heavy: number;
  heavyHit: number;
  heavyHold: number;
  dodge: number;
  dodgeMove: number;
  iframeFrom: number;
  iframeTo: number;
  flask: number;
  flaskHeal: number;
  rally: number;
  rallyCooldown: number;
  rallyShield: number;
  hit: number;
  hurtInvuln: number;
  perfectInvuln: number;
  comboWindow: number;
  buffer: number;
  regen: number;
}

export function combatTicks(r: Readonly<CombatRules>, hz: number): CombatTicks {
  return {
    light: ticksCeil(r.lightMillis, hz),
    lightHit: ticksCeil(r.lightHitMillis, hz),
    heavy: ticksCeil(r.heavyMillis, hz),
    heavyHit: ticksCeil(r.heavyHitMillis, hz),
    heavyHold: ticksCeil(r.heavyHoldMillis, hz),
    dodge: ticksCeil(r.dodgeMillis, hz),
    dodgeMove: ticksCeil(r.dodgeMoveMillis, hz),
    iframeFrom: ticksCeil(r.iframeFromMillis, hz),
    iframeTo: Math.floor((r.iframeToMillis * hz) / 1000),
    flask: ticksCeil(r.flaskMillis, hz),
    flaskHeal: ticksCeil(r.flaskHealMillis, hz),
    rally: ticksCeil(r.rallyMillis, hz),
    rallyCooldown: ticksCeil(r.rallyCooldownMillis, hz),
    rallyShield: ticksCeil(r.rallyShieldMillis, hz),
    hit: ticksCeil(r.hitMillis, hz),
    hurtInvuln: ticksCeil(r.hurtInvulnMillis, hz),
    perfectInvuln: ticksCeil(r.perfectInvulnMillis, hz),
    comboWindow: ticksCeil(r.comboWindowMillis, hz),
    buffer: ticksCeil(r.bufferMillis, hz),
    regen: roundDiv(r.staminaRegenPerSecond, hz),
  };
}

/* ------------------------------------------------------------------ foes' kinds */

/** The kinds: the camps' sentries and drones; the Bulwark elite; the Frosttusk (a mini-boss) and the Frostwarden (chapter 1's guardian): bosses.ts. */
export type FoeKind = "sentry" | "drone" | "crusher" | "haulback" | "dockwarden";
export const FOE_KINDS: readonly FoeKind[] = ["sentry", "drone", "crusher", "haulback", "dockwarden"];
/** The kinds bosses.ts fights (an elite and the bosses): each has a record in state.bosses. */
export const isBossKind = (k: FoeKind): boolean => k === "crusher" || k === "haulback" || k === "dockwarden";

/**
 * A foe kind's numbers (mm, ms, mm/s; cones in aim steps either side). A walker's y is its feet;
 * a drone's y is its centre (it flies hoverMilli over the ground, dips to dipMilli).
 */
export interface FoeKindRules {
  hp: number;
  /** Bodies keep this far apart (and from the player: plus the player's radius). */
  radiusMilli: number;
  /** A strike reaches this much further for it. */
  hitRadiusMilli: number;
  /** Its centre over its y (a walker's feet). */
  centreMilli: number;
  walkMilliPerSecond: number;
  runMilliPerSecond: number;
  /** It notices the player within sightMilli inside its cone (128: all round), with a clear line. */
  sightMilli: number;
  sightCone: number;
  /** A swing: it starts within engageMilli; hits within reachMilli inside `cone` of its locked aim. */
  engageMilli: number;
  reachMilli: number;
  cone: number;
  tellMillis: number;
  activeMillis: number;
  recoverMillis: number;
  /** The second swing of a combo telegraphs this long (every second attack is a combo of 2). */
  comboTellMillis: number;
  damage: number;
  /** Poise: light hits count 1, heavy 3; at `poise` it staggers for staggerMillis, then can't for staggerGuardMillis. 0: never. */
  poise: number;
  staggerMillis: number;
  staggerGuardMillis: number;
  /** Drones: flight heights, the bolt (range, the circle it lands in), the dip, holding off. */
  hoverMilli: number;
  dipMilli: number;
  dipMillis: number;
  climbMilliPerSecond: number;
  boltRangeMilli: number;
  boltRadiusMilli: number;
  standoffMilli: number;
  cooldownMillis: number;
  /** The radius bosses.ts moves it by against the solids (a charge, a boss's walk); 0: moveBody's (the world's body radius). */
  bodyMilli: number;
}

const SENTRY: FoeKindRules = {
  hp: 60,
  radiusMilli: 350,
  hitRadiusMilli: 650,
  centreMilli: 900,
  walkMilliPerSecond: 1800,
  runMilliPerSecond: 4200,
  sightMilli: 14_000,
  sightCone: 43,
  engageMilli: 2400,
  reachMilli: 3000,
  cone: 43,
  tellMillis: 800,
  activeMillis: 100,
  recoverMillis: 1200,
  comboTellMillis: 450,
  damage: 14,
  poise: 3,
  staggerMillis: 500,
  staggerGuardMillis: 2000,
  hoverMilli: 0,
  dipMilli: 0,
  dipMillis: 0,
  climbMilliPerSecond: 0,
  boltRangeMilli: 0,
  boltRadiusMilli: 0,
  standoffMilli: 0,
  cooldownMillis: 0,
  bodyMilli: 0,
};

const DRONE: FoeKindRules = {
  hp: 50,
  radiusMilli: 500,
  hitRadiusMilli: 600,
  centreMilli: 0,
  walkMilliPerSecond: 3000,
  runMilliPerSecond: 5000,
  sightMilli: 18_000,
  sightCone: 128,
  engageMilli: 16_000,
  reachMilli: 0,
  cone: 0,
  tellMillis: 1000,
  activeMillis: 50,
  recoverMillis: 0,
  comboTellMillis: 0,
  damage: 18,
  poise: 0,
  staggerMillis: 0,
  staggerGuardMillis: 0,
  hoverMilli: 5000,
  dipMilli: 1500,
  dipMillis: 1500,
  climbMilliPerSecond: 6000,
  boltRangeMilli: 16_000,
  boltRadiusMilli: 1800,
  standoffMilli: 9000,
  cooldownMillis: 800,
  bodyMilli: 0,
};

/**
 * The Bulwark (bosses.ts): an armoured sentry. Its attack is a shoulder charge: within 3.6 m it
 * TELLS for 0.9 s (its lane locked), CHARGES 3 m in 0.25 s (30 to the player its body meets),
 * then RECOVERS 1.5 s facing the way it went. Poise 6 (two heavies); a barrel blast staggers it.
 */
const CRUSHER: FoeKindRules = {
  ...SENTRY,
  hp: 160,
  radiusMilli: 550,
  hitRadiusMilli: 900,
  centreMilli: 1000,
  walkMilliPerSecond: 1500,
  runMilliPerSecond: 3400,
  engageMilli: 3600,
  reachMilli: 3000,
  cone: 0,
  tellMillis: 900,
  activeMillis: 250,
  recoverMillis: 1500,
  comboTellMillis: 0,
  damage: 30,
  poise: 6,
  staggerMillis: 1500,
  staggerGuardMillis: 3000,
  bodyMilli: 550,
};

/** The Frosttusk (bosses.ts): a 6 m straddle carrier; it never sees you (its arena wakes it) and is never staggered. Its moves' numbers are BOSS_RULES_V1's. */
const HAULBACK: FoeKindRules = {
  ...SENTRY,
  hp: 600,
  radiusMilli: 2800,
  hitRadiusMilli: 3200,
  centreMilli: 900,
  walkMilliPerSecond: 1800,
  runMilliPerSecond: 2600,
  sightMilli: 0,
  sightCone: 128,
  engageMilli: 22_000,
  reachMilli: 0,
  cone: 0,
  tellMillis: 1400,
  activeMillis: 250,
  recoverMillis: 1200,
  comboTellMillis: 0,
  damage: 40,
  poise: 0,
  staggerMillis: 0,
  staggerGuardMillis: 0,
  bodyMilli: 2800,
};

/** The Frostwarden (bosses.ts): chapter 1's guardian in the Rocket Dock; woken by its arena, never staggered. Its moves' numbers are BOSS_RULES_V1's. */
const DOCKWARDEN: FoeKindRules = {
  ...SENTRY,
  hp: 1200,
  radiusMilli: 1400,
  hitRadiusMilli: 2400,
  centreMilli: 1200,
  walkMilliPerSecond: 2400,
  runMilliPerSecond: 4500,
  sightMilli: 0,
  sightCone: 128,
  engageMilli: 5000,
  reachMilli: 7000,
  cone: 80,
  tellMillis: 1150,
  activeMillis: 250,
  recoverMillis: 1650,
  comboTellMillis: 700,
  damage: 23,
  poise: 0,
  staggerMillis: 0,
  staggerGuardMillis: 0,
  bodyMilli: 1400,
};

export const FOE_RULES_V1: Readonly<Record<FoeKind, Readonly<FoeKindRules>>> = Object.freeze({
  sentry: Object.freeze(SENTRY),
  drone: Object.freeze(DRONE),
  crusher: Object.freeze(CRUSHER),
  haulback: Object.freeze(HAULBACK),
  dockwarden: Object.freeze(DOCKWARDEN),
});

export interface FoeTicks {
  tell: number;
  active: number;
  recover: number;
  comboTell: number;
  stagger: number;
  staggerGuard: number;
  dip: number;
  cooldown: number;
  /** Per tick (mm). */
  climb: number;
  fly: number;
}

export function foeTicks(k: Readonly<FoeKindRules>, hz: number): FoeTicks {
  const t = (ms: number): number => (ms > 0 ? ticksCeil(ms, hz) : 0);
  return {
    tell: t(k.tellMillis),
    active: t(k.activeMillis),
    recover: t(k.recoverMillis),
    comboTell: t(k.comboTellMillis),
    stagger: t(k.staggerMillis),
    staggerGuard: t(k.staggerGuardMillis),
    dip: t(k.dipMillis),
    cooldown: t(k.cooldownMillis),
    climb: roundDiv(k.climbMilliPerSecond, hz),
    fly: roundDiv(k.runMilliPerSecond, hz),
  };
}

/* ------------------------------------------------------------------ state */

export type PlayerAction = "idle" | "light" | "heavy" | "dodge" | "flask" | "rally" | "hit";
export const PLAYER_ACTIONS: readonly PlayerAction[] = ["idle", "light", "heavy", "dodge", "flask", "rally", "hit"];

/** The player's fighting state (state.player.combat). */
export interface PlayerCombat {
  action: PlayerAction;
  /** Ticks into the action (1 on its first tick). */
  t: number;
  /** The action's strike (or heal) has happened. */
  done: boolean;
  /** Thousandths of a point. */
  stamina: number;
  pressure: number;
  /** The current (or last) light's place in the combo, 0..comboLength-1, and ticks left to follow it up. */
  combo: number;
  comboTicks: number;
  /** Ticks until Rally can be used again, and of its shield left. */
  rallyCd: number;
  shield: number;
  /** Ticks of invulnerability left (after a hit or a perfect dodge). */
  invuln: number;
  /** Ticks `attack` has been held (-1: not charging). */
  charge: number;
  /** An action pressed during another, and ticks it still waits. */
  queued: PlayerAction;
  queuedTicks: number;
  /** A dodge's direction (a stick, -stickMax..stickMax). */
  dodgeX: number;
  dodgeZ: number;
  /** Counts, for the HUD and tests. */
  hits: number;
  perfectDodges: number;
}

export function freshPlayerCombat(r: Readonly<CombatRules> = COMBAT_RULES_V1): PlayerCombat {
  return { action: "idle", t: 0, done: false, stamina: r.staminaMax, pressure: 0, combo: 0, comboTicks: 0, rallyCd: 0, shield: 0, invuln: 0, charge: -1, queued: "idle", queuedTicks: 0, dodgeX: 0, dodgeZ: 0, hits: 0, perfectDodges: 0 };
}

export function playerCombatInts(c: PlayerCombat): number[] {
  return [PLAYER_ACTIONS.indexOf(c.action), c.t, c.done ? 1 : 0, c.stamina, c.pressure, c.combo, c.comboTicks, c.rallyCd, c.shield, c.invuln, c.charge, PLAYER_ACTIONS.indexOf(c.queued), c.queuedTicks, c.dodgeX, c.dodgeZ, c.hits, c.perfectDodges];
}

export function playerCombatFresh(c: PlayerCombat, r: Readonly<CombatRules> = COMBAT_RULES_V1): boolean {
  return (
    c.action === "idle" &&
    c.t === 0 &&
    !c.done &&
    c.stamina === r.staminaMax &&
    c.pressure === 0 &&
    c.combo === 0 &&
    c.comboTicks === 0 &&
    c.rallyCd === 0 &&
    c.shield === 0 &&
    c.invuln === 0 &&
    c.charge === -1 &&
    c.queued === "idle" &&
    c.queuedTicks === 0 &&
    c.dodgeX === 0 &&
    c.dodgeZ === 0 &&
    c.hits === 0 &&
    c.perfectDodges === 0
  );
}

/** `transition`: a boss between its phases (bosses.ts: invulnerable, doing nothing that hurts). */
export type FoeMode = "idle" | "patrol" | "alert" | "chase" | "tell" | "active" | "recover" | "stagger" | "dead" | "return" | "transition";
export const FOE_MODES: readonly FoeMode[] = ["idle", "patrol", "alert", "chase", "tell", "active", "recover", "stagger", "dead", "return", "transition"];

/**
 * A foe (state.foes, every encounter's spawns in order). Telegraph, active and recovery are
 * explicit modes: `tell` (the wind-up the client draws: a sentry's raised clamp with its aim, a
 * drone's target circle at bolt), `active` (the hit volume is live: foeHitVolume), `recover`
 * (a sentry's opening; a drone dipped low, the melee window).
 */
export interface FoeState {
  id: string;
  kind: FoeKind;
  /** Its encounter (an index into chapter.encounters.defs). */
  encounter: number;
  x: number;
  y: number;
  z: number;
  /** A walker's fall speed (mm a tick) and footing, for moveBody. */
  vy: number;
  ground: BodyMode;
  /** The way it faces (an aim step, 256 a turn). */
  yaw: number;
  hp: number;
  maxHp: number;
  mode: FoeMode;
  /** Ticks left in the mode (or until it may act again). */
  timer: number;
  /** Who it fights: 0 the player, -1 nobody. */
  target: number;
  home: { x: number; y: number; z: number; yaw: number };
  /** Its route (nav cells) and how far along it is; the cell it leads to (-1 none); ticks until it may plan again. */
  path: number[];
  pathAt: number;
  goal: number;
  replan: number;
  /** The patrol point it walks to next. */
  patrolAt: number;
  /** A swing's locked aim; which swing of a combo (0, 1); attacks begun; whether this swing has hit. */
  aim: number;
  swing: number;
  attacks: number;
  hit: boolean;
  /** Poise taken, and ticks it can't be staggered. */
  poise: number;
  guard: number;
  /** It may press the attack this tick (at most maxActive foes do). */
  token: boolean;
  /** A drone's bolt: where it lands (the circle's centre on the ground). */
  boltX: number;
  boltY: number;
  boltZ: number;
  /** Ticks since it was last hit (for the client's flash; capped). */
  hurt: number;
  /** Stuck detection: where it was and ticks without getting anywhere. */
  lastX: number;
  lastZ: number;
  stuck: number;
}

export function foeInts(f: FoeState): number[] {
  const out = [
    FOE_KINDS.indexOf(f.kind),
    f.encounter,
    f.x,
    f.y,
    f.z,
    f.vy,
    ["land", "wade", "swim", "air"].indexOf(f.ground),
    f.yaw,
    f.hp,
    f.maxHp,
    FOE_MODES.indexOf(f.mode),
    f.timer,
    f.target,
    f.pathAt,
    f.goal,
    f.replan,
    f.patrolAt,
    f.aim,
    f.swing,
    f.attacks,
    f.hit ? 1 : 0,
    f.poise,
    f.guard,
    f.token ? 1 : 0,
    f.boltX,
    f.boltY,
    f.boltZ,
    f.hurt,
    f.lastX,
    f.lastZ,
    f.stuck,
    f.path.length,
  ];
  for (const c of f.path) out.push(c);
  return out;
}

/* ------------------------------------------------------------------ the context */

/** What combat needs from the sim (sim.ts builds it once per chapter). */
export interface CombatCtx {
  world: OpenWorld;
  rules: Readonly<CombatRules>;
  ticks: CombatTicks;
  foeRules: Readonly<Record<FoeKind, Readonly<FoeKindRules>>>;
  foeTicks: Record<FoeKind, FoeTicks>;
  /** The world objects (strikes break crates and light barrels); null for a chapter without. */
  objects: ObjectsCtx | null;
  /** Called when a strike lands on foe i (its encounter wakes); set by encounters.ts's context. */
  provoke: (state: CampaignWorldState, foe: number) => void;
  /** Called when foe i falls (its encounter may be cleared). */
  felled: (state: CampaignWorldState, foe: number) => void;
  /** Whether foe i's camp is there at all (its condition holds): an absent camp's foes are neither struck, locked on to nor in anyone's way. */
  present: (state: CampaignWorldState, foe: number) => boolean;
  /**
   * What a hit of `damage` on foe i deals (bosses.ts: a Bulwark's guard and its back, a boss's
   * armour, exposure or invulnerability); -1: nothing lands (blocked, immune). Identity for the
   * camps' sentries and drones.
   */
  adjustHit: (state: CampaignWorldState, foe: number, damage: number, heavy: boolean) => number;
  /** An elite's or a boss's telegraph or live volume (bosses.ts), for foeVolume. */
  bossVolume: (state: CampaignWorldState, foe: number) => FoeVolume | null;
}

/* ------------------------------------------------------------------ events */

export function emitCombat(state: CampaignWorldState, kind: WorldEventKind, index = -1, extra: Partial<Omit<WorldEvent, "kind" | "index">> = {}): void {
  const e: WorldEvent = { kind, index };
  if (extra.id !== undefined) e.id = extra.id;
  if (extra.amount !== undefined) e.amount = extra.amount;
  if (extra.target !== undefined) e.target = extra.target;
  if (extra.text !== undefined) e.text = extra.text;
  state.events.push(e);
}

/* ------------------------------------------------------------------ geometry */

/** A foe's centre height. */
export function foeCentre(cx: CombatCtx, f: FoeState): number {
  return f.y + cx.foeRules[f.kind].centreMilli;
}

/** Whether a foe can be struck or locked on to: alive and its camp present (not waiting on its condition). */
export function foeLive(f: FoeState): boolean {
  return f.mode !== "dead" && f.hp > 0;
}

/** Whether a foe is in a fight (its encounter alert or engaged; it isn't idling, patrolling or walking home). */
export function foeEngaged(f: FoeState): boolean {
  return foeLive(f) && f.mode !== "idle" && f.mode !== "patrol" && f.mode !== "return";
}

const dist2 = (ax: number, az: number, bx: number, bz: number): number => (ax - bx) * (ax - bx) + (az - bz) * (az - bz);

/** The live foe nearest the player within `range` (horizontally; centres within `rise` vertically) passing `ok`, the lowest index on a tie, or -1. */
function nearestFoe(cx: CombatCtx, state: CampaignWorldState, range: number, rise: number, ok: (f: FoeState, i: number) => boolean): number {
  const b = state.player.body;
  const pc = b.y + cx.rules.centreMilli;
  let best = -1;
  let bestD = 0;
  for (let i = 0; i < state.foes.length; i += 1) {
    const f = state.foes[i]!;
    if (!foeLive(f) || !ok(f, i) || !cx.present(state, i)) continue;
    const d = dist2(f.x, f.z, b.x, b.z);
    if (d > range * range) continue;
    if (Math.abs(foeCentre(cx, f) - pc) >= rise) continue;
    if (best < 0 || d < bestD) {
      best = i;
      bestD = d;
    }
  }
  return best;
}

/* ------------------------------------------------------------------ starting actions */

/** What the player's body does this tick: walks as the stick says, stands (an action), or dodges. */
export type CombatMove = "free" | "still" | "dodge";

export interface CombatInput {
  moveX: number;
  moveZ: number;
  attack: boolean;
  /** undefined: not sent (a press is a light at once). */
  attackHeld?: boolean;
  heavy: boolean;
  dodge: boolean;
  flask: boolean;
  skill: boolean;
  lock: boolean;
}

function cost(cx: CombatCtx, a: PlayerAction): number {
  const r = cx.rules;
  return a === "dodge" ? r.dodgeCost : a === "heavy" ? r.heavyCost : a === "light" ? r.lightCost : 0;
}

/** Whether action `a` can start now (stamina, flasks, the cooldown); emits why not. */
function canBegin(cx: CombatCtx, state: CampaignWorldState, a: PlayerAction): boolean {
  const c = state.player.combat;
  const p = state.player;
  if (a === "flask") return state.inventory.flasks > 0 && p.hp > 0 && p.hp < (cx.objects?.objects.rules.playerMaxHp ?? 100);
  if (a === "rally") return c.rallyCd === 0;
  if (c.stamina < cost(cx, a)) {
    emitCombat(state, "stamina-low", -1, { id: a });
    return false;
  }
  return true;
}

function begin(cx: CombatCtx, state: CampaignWorldState, a: PlayerAction, inp: CombatInput): void {
  const p = state.player;
  const c = p.combat;
  const t = cx.ticks;
  c.stamina -= cost(cx, a);
  c.action = a;
  c.t = 0;
  c.done = false;
  c.queued = "idle";
  c.queuedTicks = 0;
  if (a === "flask") {
    state.inventory.flasks -= 1;
    emitCombat(state, "flask-start", -1, { amount: state.inventory.flasks });
  } else if (a === "rally") {
    c.rallyCd = t.rallyCooldown;
    c.shield = t.rallyShield;
    emitCombat(state, "rally");
  } else if (a === "dodge") {
    if (inp.moveX !== 0 || inp.moveZ !== 0) {
      c.dodgeX = inp.moveX;
      c.dodgeZ = inp.moveZ;
    } else {
      // Back from the way it faces.
      const [ax, az] = AIM_VECTORS[(p.body.yaw + 128) % 256]!;
      c.dodgeX = roundDiv(ax * 1000, 4096);
      c.dodgeZ = roundDiv(az * 1000, 4096);
    }
    emitCombat(state, "dodge");
  } else if (a === "light" || a === "heavy") {
    if (a === "light") {
      c.combo = c.comboTicks > 0 ? (c.combo + 1) % cx.rules.comboLength : 0;
      c.comboTicks = t.comboWindow;
    }
    faceForStrike(cx, state);
    emitCombat(state, "attack", -1, { id: a, amount: a === "light" ? c.combo : c.pressure });
  }
}

/** Not locked: a strike turns toward the nearest live foe within autoFaceMilli (any way round). */
function faceForStrike(cx: CombatCtx, state: CampaignWorldState): void {
  const p = state.player;
  if (p.lock >= 0) return;
  const i = nearestFoe(cx, state, cx.rules.autoFaceMilli, cx.rules.reachRiseMilli, () => true);
  if (i < 0) return;
  const f = state.foes[i]!;
  if (f.x !== p.body.x || f.z !== p.body.z) p.body.yaw = aimToward(f.x - p.body.x, f.z - p.body.z);
}

/** A lock reaches foes this far above or below (a drone overhead, a sentry on a ledge). */
const LOCK_RISE_MILLI = 6000;

/** The lock press: off when on; else the nearest engaged foe within lockRange in front. */
function toggleLock(cx: CombatCtx, state: CampaignWorldState): void {
  const p = state.player;
  if (p.lock >= 0) {
    releaseLock(state);
    return;
  }
  const b = p.body;
  const i = nearestFoe(cx, state, cx.rules.lockRangeMilli, LOCK_RISE_MILLI, (f) => {
    if (!foeEngaged(f)) return false;
    return (f.x === b.x && f.z === b.z) || aimGap(aimToward(f.x - b.x, f.z - b.z), b.yaw) <= cx.rules.lockCone;
  });
  if (i < 0) {
    emitCombat(state, "lock-none");
    return;
  }
  p.lock = i;
  emitCombat(state, "lock", i, { id: state.foes[i]!.id });
}

export function releaseLock(state: CampaignWorldState): void {
  const p = state.player;
  if (p.lock < 0) return;
  const i = p.lock;
  p.lock = -1;
  emitCombat(state, "unlock", i);
}

/**
 * Before the player moves: the lock press, then a new action from this tick's presses (dodge,
 * flask, Rally, heavy, light, in that order), or a press queued while busy.
 * Returns how the body moves this tick.
 */
export function beginActions(cx: CombatCtx, state: CampaignWorldState, inp: CombatInput): CombatMove {
  const p = state.player;
  const c = p.combat;
  if (p.dead) return "still";
  if (inp.lock && (p.mode === "ground" || p.mode === "lift" || p.mode === "air" || p.mode === "swim")) toggleLock(cx, state);
  const ready = freeOnFeet(state);
  // The press this tick, if any (a held attack charges toward a heavy instead of striking at once).
  let press: PlayerAction = "idle";
  if (inp.dodge) press = "dodge";
  else if (inp.flask) press = "flask";
  else if (inp.skill) press = "rally";
  else if (inp.heavy) press = "heavy";
  else if (inp.attack) {
    if (inp.attackHeld === undefined) press = "light";
    else c.charge = 0;
  }
  if (c.charge >= 0 && press === "idle") {
    if (inp.attackHeld === true && !inp.attack) c.charge += 1;
    // Let go (or no held state sent any more): a light.
    if (inp.attackHeld !== true) {
      press = "light";
      c.charge = -1;
    } else if (c.charge >= cx.ticks.heavyHold) {
      press = "heavy";
      c.charge = -1;
    }
  }
  if (press !== "idle" && (c.action !== "idle" || !ready)) {
    if (c.action !== "idle") {
      c.queued = press;
      c.queuedTicks = cx.ticks.buffer;
    }
    press = "idle";
  }
  if (press === "idle" && c.action === "idle" && c.queued !== "idle" && c.queuedTicks > 0 && ready) {
    press = c.queued;
    c.queued = "idle";
    c.queuedTicks = 0;
  }
  if (press !== "idle" && c.action === "idle" && ready && canBegin(cx, state, press)) begin(cx, state, press, inp);
  if (c.action === "idle") return "free";
  if (c.action === "dodge") return c.t < cx.ticks.dodgeMove ? "dodge" : "still";
  return "still";
}

/* ------------------------------------------------------------------ hurting the player */

/** Whether the player is in a dodge's invulnerable window now. */
export function dodging(cx: CombatCtx, state: CampaignWorldState): boolean {
  const c = state.player.combat;
  return c.action === "dodge" && c.t >= cx.ticks.iframeFrom && c.t <= cx.ticks.iframeTo;
}

/**
 * A foe's hit on the player: nothing while invulnerable or dead; a perfect dodge in the dodge's
 * window; otherwise the damage (30% under Rally's shield, rounded), invulnerability, a flask
 * interrupted. Returns what happened.
 */
export function damagePlayer(cx: CombatCtx, state: CampaignWorldState, damage: number, from: number): "hit" | "dodged" | "none" {
  const p = state.player;
  const c = p.combat;
  if (p.dead || p.hp <= 0 || c.invuln > 0 || damage <= 0) return "none";
  if (dodging(cx, state)) {
    c.pressure = Math.min(cx.rules.pressureMax, c.pressure + cx.rules.pressurePerfectDodge);
    c.perfectDodges += 1;
    c.invuln = cx.ticks.perfectInvuln;
    emitCombat(state, "perfect-dodge", from, { amount: c.pressure });
    return "dodged";
  }
  const dealt = c.shield > 0 ? roundDiv(damage * cx.rules.rallyDamagePermille, 1000) : damage;
  c.invuln = cx.ticks.hurtInvuln;
  hurtPlayer(state, dealt);
  if (c.action === "flask") {
    c.action = "hit";
    c.t = 0;
    c.done = false;
    emitCombat(state, "flask-interrupt");
  }
  return "hit";
}

/* ------------------------------------------------------------------ striking */

/** Strike damage now for the action under way. */
export function strikeDamage(cx: CombatCtx, c: PlayerCombat, heavy: boolean): number {
  const r = cx.rules;
  return heavy ? r.heavyDamage + Math.floor((c.pressure * r.heavyPressureDamage) / 1000) : r.lightDamage + c.combo * r.comboStepDamage;
}

/** Whether a strike from the player (its reach, cone) would land on foe i. */
export function strikeReaches(cx: CombatCtx, state: CampaignWorldState, i: number, heavy: boolean): boolean {
  const f = state.foes[i]!;
  if (!foeLive(f) || !cx.present(state, i)) return false;
  const r = cx.rules;
  const b = state.player.body;
  const pc = b.y + r.centreMilli;
  const fc = foeCentre(cx, f);
  if (Math.abs(fc - pc) >= r.reachRiseMilli) return false;
  const reach = (heavy ? r.heavyReachMilli : r.lightReachMilli) + cx.foeRules[f.kind].hitRadiusMilli;
  const d2 = dist2(f.x, f.z, b.x, b.z);
  if (d2 > reach * reach) return false;
  if (d2 > 0 && aimGap(aimToward(f.x - b.x, f.z - b.z), b.yaw) > (heavy ? r.heavyCone : r.lightCone)) return false;
  // A long reach needs a clear line (the plasma doesn't go through walls).
  if (d2 > 3000 * 3000 && !lineOfSight(cx.world, b.x, pc, b.z, f.x, fc, f.z)) return false;
  return true;
}

/** The action's strike lands: every foe in reach takes it; crates and barrels in reach break or light. */
function strike(cx: CombatCtx, state: CampaignWorldState, heavy: boolean): void {
  const c = state.player.combat;
  const r = cx.rules;
  const damage = strikeDamage(cx, c, heavy);
  emitCombat(state, "strike", -1, { id: heavy ? "heavy" : "light", amount: damage });
  let connected = 0;
  for (let i = 0; i < state.foes.length; i += 1) {
    if (!strikeReaches(cx, state, i, heavy)) continue;
    if (hitFoe(cx, state, i, damage, heavy)) connected += 1;
  }
  if (connected > 0) {
    c.hits += connected;
    c.pressure = heavy ? 0 : Math.min(r.pressureMax, c.pressure + r.pressurePerHit * connected);
  }
  if (cx.objects) strikeProps(cx.objects, state, heavy ? r.heavyReachMilli : r.lightReachMilli, heavy ? r.heavyCone : r.lightCone);
}

/**
 * Foe i takes `damage` (a strike, or a reflected bolt): it may fall, or stagger (poise, with a
 * guard after so it can't be stun-locked; never mid-swing). Its encounter wakes. An elite or a
 * boss may turn it (cx.adjustHit: blocked or immune, nothing lands). True when it landed.
 */
export function hitFoe(cx: CombatCtx, state: CampaignWorldState, i: number, damage: number, heavy: boolean): boolean {
  const f = state.foes[i]!;
  const k = cx.foeRules[f.kind];
  const kt = cx.foeTicks[f.kind];
  const dealt = cx.adjustHit(state, i, damage, heavy);
  if (dealt < 0) {
    cx.provoke(state, i);
    return false;
  }
  damage = dealt;
  f.hp = Math.max(0, f.hp - damage);
  f.hurt = 0;
  emitCombat(state, "foe-hit", i, { id: f.id, amount: damage });
  if (f.hp === 0) {
    f.mode = "dead";
    f.timer = 0;
    f.token = false;
    f.path = [];
    f.pathAt = 0;
    f.goal = -1;
    emitCombat(state, "foe-down", i, { id: f.id });
    if (state.player.lock === i) releaseLock(state);
    cx.felled(state, i);
    return true;
  }
  cx.provoke(state, i);
  if (k.poise <= 0) return true;
  f.poise += heavy ? 3 : 1;
  if (f.poise >= k.poise && f.guard === 0 && f.mode !== "active") {
    f.mode = "stagger";
    f.timer = kt.stagger;
    f.poise = 0;
    f.guard = kt.stagger + kt.staggerGuard;
    f.swing = 0;
    f.hit = false;
    emitCombat(state, "foe-stagger", i, { id: f.id });
  }
  return true;
}

/* ------------------------------------------------------------------ the player's tick */

/**
 * After the player has moved: the action's clock (its strike at its hit frame, the flask's heal),
 * timers, stamina, the lock (kept, faced or broken), auto-facing while a strike winds up. Foes
 * act after this (encounters.ts), so a dodge's invulnerable window is counted first.
 */
export function stepPlayerCombat(cx: CombatCtx, state: CampaignWorldState): void {
  const p = state.player;
  const c = p.combat;
  const t = cx.ticks;
  const r = cx.rules;
  if (c.rallyCd > 0) c.rallyCd -= 1;
  if (c.shield > 0) c.shield -= 1;
  if (c.invuln > 0) c.invuln -= 1;
  if (c.comboTicks > 0) c.comboTicks -= 1;
  if (c.queuedTicks > 0) c.queuedTicks -= 1;
  if (c.queuedTicks === 0) c.queued = "idle";
  if (p.dead) {
    c.action = "idle";
    c.t = 0;
    c.charge = -1;
    releaseLock(state);
    return;
  }
  // The lock: broken by distance, a fall, or leaving your feet for a climb, a line or a wheel.
  if (p.lock >= 0) {
    const f = state.foes[p.lock];
    const b = p.body;
    const away = f ? dist2(f.x, f.z, b.x, b.z) > r.lockBreakMilli * r.lockBreakMilli : true;
    if (!f || !foeLive(f) || away || p.mode === "drive" || p.mode === "ladder" || p.mode === "ledge" || p.mode === "zipline" || p.mode === "mantle") releaseLock(state);
  }
  if (c.action !== "idle") {
    c.t += 1;
    if (c.action === "dodge" && p.body.mode === "air" && c.t < t.dodgeMove) c.t = t.dodgeMove;
    if ((c.action === "light" || c.action === "heavy") && !c.done) {
      const heavy = c.action === "heavy";
      if (c.t < (heavy ? t.heavyHit : t.lightHit)) faceForStrike(cx, state);
      if (c.t >= (heavy ? t.heavyHit : t.lightHit)) {
        c.done = true;
        strike(cx, state, heavy);
      }
    }
    if (c.action === "flask" && !c.done && c.t >= t.flaskHeal) {
      c.done = true;
      const max = cx.objects?.objects.rules.playerMaxHp ?? 100;
      const before = p.hp;
      p.hp = Math.min(max, p.hp + r.flaskHeal);
      emitCombat(state, "flask", -1, { amount: state.inventory.flasks, text: String(p.hp - before) });
    }
    const length = actionTicks(cx, c.action);
    if (c.t >= length) {
      c.action = "idle";
      c.t = 0;
      c.done = false;
    }
  }
  if (c.action === "idle" || c.action === "flask") c.stamina = Math.min(r.staminaMax, c.stamina + t.regen);
  // Locked on, standing and fighting: face the foe (a dodge keeps its own way).
  if (p.lock >= 0 && c.action !== "dodge" && freeOnFeet(state)) {
    const f = state.foes[p.lock]!;
    if (f.x !== p.body.x || f.z !== p.body.z) p.body.yaw = aimToward(f.x - p.body.x, f.z - p.body.z);
  }
  p.attackTicks = c.action === "light" || c.action === "heavy" ? actionTicks(cx, c.action) - c.t : 0;
}

/** How long an action lasts (ticks). */
export function actionTicks(cx: CombatCtx, a: PlayerAction): number {
  const t = cx.ticks;
  switch (a) {
    case "light":
      return t.light;
    case "heavy":
      return t.heavy;
    case "dodge":
      return t.dodge;
    case "flask":
      return t.flask;
    case "rally":
      return t.rally;
    case "hit":
      return t.hit;
    default:
      return 0;
  }
}

/* ------------------------------------------------------------------ for the client */

/**
 * A foe's live hit volume (to draw a telegraph, or check one): a sentry's swing arc, a drone's
 * bolt circle; an elite's or a boss's (bosses.ts) arc (a sweep), lane (a charge: from (x, z)
 * along `aim` to (ex, ez), halfWidth either side) or circles (falling containers, vents); null
 * when it has none. `live`: active now (it hits), else the telegraph.
 */
export type FoeVolume =
  | { shape: "arc"; x: number; y: number; z: number; aim: number; reach: number; cone: number; live: boolean }
  | { shape: "circle"; x: number; y: number; z: number; radius: number; live: boolean }
  | { shape: "lane"; x: number; y: number; z: number; aim: number; ex: number; ez: number; length: number; halfWidth: number; live: boolean }
  | { shape: "circles"; circles: { x: number; y: number; z: number; radius: number }[]; live: boolean };

/** Foe i's telegraph (while it tells) or live hit volume (while active), or null. */
export function foeVolume(cx: CombatCtx, state: CampaignWorldState, i: number): FoeVolume | null {
  const f = state.foes[i];
  if (f && isBossKind(f.kind)) return cx.bossVolume(state, i);
  if (!f || (f.mode !== "tell" && f.mode !== "active")) return null;
  const k = cx.foeRules[f.kind];
  const live = f.mode === "active";
  if (f.kind === "drone") return { shape: "circle", x: f.boltX, y: f.boltY, z: f.boltZ, radius: k.boltRadiusMilli, live };
  return { shape: "arc", x: f.x, y: f.y, z: f.z, aim: f.aim, reach: k.reachMilli, cone: k.cone, live };
}
