/**
 * The Royale: the bots (docs/ROYALE.md, "Bots"). A bot turns the match state into a
 * RoyaleInput each tick, exactly what a player's client sends, so the sim treats bots and players
 * alike and a bots-only match runs headless.
 *
 * Levels. A real match plays every bot at one level, Medium or Hard, drawn from its seed
 * (royaleLevelForSeed, royaleBotDifficulties), and each bot varies a little around it (its own
 * reactions, aim, judgement and nerve, from the seed and its index). Easy stays for tests. A level
 * is a BotProfile: reaction time, aim error (where it starts on a new rival and how far it settles
 * while tracking one), recoil control, how often it goes for the head, how often it makes the
 * smart call (decisionPermille), aggression, and how keen it is to drive and to ram.
 *
 * What a bot does:
 *   - drops "with the crowd" (match.ts crowdDropPoint: a place weighted by its loot value);
 *   - loots for a loadout: a gun first, then one for range (the rifle, the sniper) beside one for
 *     close up (the shotgun, the SMG), swapping a gun on the floor in for one it carries when that
 *     makes the pair better (the use button); ammo for its guns; shields and fizz when hurt;
 *   - holds the right gun for the range: bursts the rifle at range standing still for the shot,
 *     snipes scoped in and holds the angle, pushes with the shotgun, strafes up close; counters
 *     its gun's recoil (the sideways kick and the climb) and goes for the head now and then;
 *   - reloads between fights or behind cover, never mid-duel unless the gun runs dry, and then
 *     it takes its other loaded gun first;
 *   - picks its fight: whoever is shooting it, a rival it can finish, a rival already busy with
 *     someone else (the third party), else the nearest; heads for gunfire it hears when healthy;
 *     backs off to cover when hurt or outranged and goes for fizz and shields;
 *   - rotates ahead of the storm (Hard well ahead), on A* paths over the nav grid (nav.ts);
 *   - drives (bot-cars.ts): takes a car nearby for a long rotation, out of the storm, or toward a
 *     fight; runs down rivals on foot in the open; gets out to fight when the car is shot up or
 *     stuck, when its rival takes cover, or at the end of the drive;
 *   - steps aside from a car bearing down on it, or Freezes the driver, or Flies over it;
 *   - Freezes a rival in a duel when that turns the fight, Flies on a long rotation or away from
 *     a fight it's losing, Magnets a pile of loot or heals;
 *   - keeps out of deep water (its paths never cross it, and it turns aside at the edge), swims to
 *     the nearest shore when it ends up in it, and doesn't climb.
 *
 * Deterministic: a bot's choices depend only on the state, its brain (BotBrain, plain integers),
 * what the bots heard on the last tick (BotSense, from state.events) and seeded rolls, so the
 * same seed and entrants replay the same match.
 */
import { abilityCode, AIM_STEPS, BUTTON, MOVE_MAX } from "../input";
import { isqrt, lengthMilli } from "./imath";
import {
  aimToward,
  createRoyaleMatch,
  GUN_BUTTON,
  heldWeapon,
  insideStorm,
  nextStormCircle,
  RISE_MAX,
  roundsFor,
  snowFlight,
  royaleRoll,
  SIDEARM_SLOT,
  stepRoyale,
  stickToward,
  vehicleToEnter,
  wantsLoot,
  weaponRules,
  weaponToSwap,
  type RoyaleBody,
  type RoyaleEntrant,
  type RoyaleInput,
  type RoyaleLoot,
  type RoyaleState,
  type RoyaleWeapon,
} from "./match";
import { carLineClear, carNav, driveToward, followRoute, freshDrive, headingDelta, nearestCarCell, findCarPath, unstick, type DriveMemory } from "./bot-cars";
import { ROYALE_USE_BUTTON, headingToward, headingVector, spineDistance2, spineNearest, vehicleShape, vehicleSpec, type VehicleShape } from "./vehicles";
import { FOOTING, findPath, footingAt, footingFor, nearestLanding, nearestNavCell, royaleSpace, sightBlock, standY, swimTowardShore, topAt, walkSegment, type RoyaleSpace, type SurfaceProbe } from "./nav";
import { FACE_DIRS } from "./world";
import { ROYALE_RULES_V1, SNIPER, WEAPON_CLASSES, type RoyaleRules, type WeaponRules } from "./rules";

/* ------------------------------------------------------------------ levels */

export type BotDifficulty = "easy" | "medium" | "hard";
export const BOT_DIFFICULTIES: readonly BotDifficulty[] = ["easy", "medium", "hard"];
/** The levels a real match draws from its seed: every bot plays one of these (a little varied). */
export type RoyaleLevel = Exclude<BotDifficulty, "easy">;
export const ROYALE_LEVELS: readonly RoyaleLevel[] = ["medium", "hard"];

export interface BotProfile {
  /** Ticks from first seeing a rival to the first shot at it. */
  reactionTicks: number;
  /** Ticks between looks around (sight checks and decisions). */
  thinkTicks: number;
  /** Aim error on a new rival, ± sixteenths of an AIM step (16 = 1.4°)... */
  aimErrorStart: number;
  /** ...settling by aimSettle a tick while it tracks the rival, down to aimErrorMin. */
  aimErrorMin: number;
  aimSettle: number;
  /** Ticks its aim lags a rival moving across its view (a strafing rival is harder to hit). */
  trackLagTicks: number;
  /** How much of a rival's walk it leads its snow by, permille. */
  leadPermille: number;
  /** The share of a spray's recoil (the sideways kick and the climb) it counters, permille. */
  recoilPermille: number;
  /** Aims for the head this share of its looks round, permille (else the chest). */
  headPermille: number;
  /** Engages rivals within this share of its guns' reach, permille. */
  engagePermille: number;
  /** How readily it pushes, chases and goes toward gunfire, permille (1000: a Hard bot's). */
  aggressionPermille: number;
  /** Backs off below this much health + shield (unless it can finish its rival). */
  retreatBelow: number;
  /** Goes for loot within this distance, mm. */
  lootRadiusMilli: number;
  /** How often it makes the smart call (cover, bursts, the third party, a timed Freeze), permille. */
  decisionPermille: number;
  /** How readily it takes a car for a long way, permille. */
  drivePermille: number;
  /** How readily it runs a rival down, permille. */
  ramPermille: number;
  /** How often it notices a car bearing down on it in time, permille. */
  dodgePermille: number;
  /** Shots in a rifle burst at range (0: it holds the trigger down). */
  burstShots: number;
  /** Starts a rotation this many ticks earlier than its walk needs. */
  rotateLeadTicks: number;
  /** Ticks with no rival in sight before it reloads (between fights). */
  calmTicks: number;
}

export const BOT_PROFILES: Readonly<Record<BotDifficulty, BotProfile>> = {
  easy: {
    reactionTicks: 18,
    thinkTicks: 8,
    aimErrorStart: 72,
    aimErrorMin: 40,
    aimSettle: 1,
    trackLagTicks: 3,
    leadPermille: 600,
    recoilPermille: 0,
    headPermille: 60,
    engagePermille: 650,
    aggressionPermille: 600,
    retreatBelow: 35,
    lootRadiusMilli: 25_000,
    decisionPermille: 250,
    drivePermille: 250,
    ramPermille: 100,
    dodgePermille: 200,
    burstShots: 0,
    rotateLeadTicks: 0,
    calmTicks: 60,
  },
  medium: {
    reactionTicks: 13,
    thinkTicks: 5,
    aimErrorStart: 66,
    aimErrorMin: 28,
    aimSettle: 2,
    trackLagTicks: 2,
    leadPermille: 800,
    recoilPermille: 300,
    headPermille: 130,
    engagePermille: 800,
    aggressionPermille: 850,
    retreatBelow: 45,
    lootRadiusMilli: 30_000,
    decisionPermille: 450,
    drivePermille: 650,
    ramPermille: 450,
    dodgePermille: 500,
    burstShots: 8,
    rotateLeadTicks: 150,
    calmTicks: 30,
  },
  hard: {
    reactionTicks: 4,
    thinkTicks: 4,
    aimErrorStart: 36,
    aimErrorMin: 12,
    aimSettle: 3,
    trackLagTicks: 1,
    leadPermille: 1000,
    recoilPermille: 850,
    headPermille: 450,
    engagePermille: 1000,
    aggressionPermille: 1000,
    retreatBelow: 55,
    lootRadiusMilli: 35_000,
    decisionPermille: 1000,
    drivePermille: 900,
    ramPermille: 800,
    dodgePermille: 850,
    burstShots: 5,
    rotateLeadTicks: 450,
    calmTicks: 15,
  },
};

const LEVEL_SALT = 0x4c56;

/** The level a match's bots play, from its seed: Medium or Hard, even odds (whoever draws the seed draws the level). */
export function royaleLevelForSeed(seed: number): RoyaleLevel {
  return (royaleRoll(seed >>> 0, LEVEL_SALT) & 1) === 0 ? "medium" : "hard";
}

/** A difficulty per entrant for a real match: the seed's level for every bot, null for the entrants in `players`. */
export function royaleBotDifficulties(seed: number, count: number, players: readonly number[] = []): (BotDifficulty | null)[] {
  const level = royaleLevelForSeed(seed);
  return Array.from({ length: count }, (_, i) => (players.includes(i) ? null : level));
}

/** A bot's own take on its level: a little quicker or slower, steadier or shakier, bolder or warier (seeded by the match and its index). */
function varyProfile(base: BotProfile, seed: number, index: number): BotProfile {
  const roll = (part: number, spread: number): number => (royaleRoll(seed, index, SALT.vary, part) % (2 * spread + 1)) - spread;
  const pct = (value: number, part: number, spread: number): number => value + Math.trunc((value * roll(part, spread)) / 100);
  const permille = (value: number, part: number, spread: number): number => Math.max(0, Math.min(1000, value + roll(part, spread)));
  return {
    ...base,
    reactionTicks: Math.max(2, base.reactionTicks + roll(1, 2)),
    aimErrorStart: Math.max(4, pct(base.aimErrorStart, 2, 12)),
    aimErrorMin: Math.max(2, pct(base.aimErrorMin, 3, 15)),
    headPermille: permille(base.headPermille, 4, 50),
    decisionPermille: permille(base.decisionPermille, 5, 60),
    aggressionPermille: Math.max(300, Math.min(1150, base.aggressionPermille + roll(6, 120))),
    drivePermille: permille(base.drivePermille, 7, 100),
    ramPermille: permille(base.ramPermille, 8, 100),
  };
}

/* ------------------------------------------------------------------ tunables */

/** Re-plan a path this often while following it (unless the goal moves to another cell). */
const REPLAN_TICKS = 20;
/** A waypoint counts as reached this close, mm. */
const WAYPOINT_REACH_MILLI = 1200;
/** An unarmed bot notices threats this close, mm. */
const UNARMED_SIGHT_MILLI = 20_000;
/** Sight checks per look around (best-scored rivals first). */
const SIGHT_CHECKS = 4;
/** Rotate when the storm's shrink starts within this many ticks (more for a long walk: rotateLeadTicks). */
const ROTATE_AHEAD_TICKS = 20 * 30;
/** Fly to rotate when the safe circle's edge is further than this, mm. */
const FLY_ROTATE_MILLI = 35_000;
/** Stuck: barely moving (under this many mm a tick) for this many ticks while trying to. */
const STUCK_MOVE_MILLI = 30;
const STUCK_TICKS = 20;
const UNSTICK_TICKS = 15;
const GIVE_UP_STUCK = 3;
/** In a fight, hold about this share of the engage reach from the rival, permille, give or take the band. */
const FIGHT_HOLD_PERMILLE = 550;
const FIGHT_BAND_MILLI = 3000;
/**
 * Aggression by storm phase (permille of the profile's engage reach): early on bots loot and
 * pick fights only up close; as the circle tightens they take every fight in reach.
 */
const AGGRESSION_PERMILLE = [300, 400, 450, 550, 900, 1000];
/** From this storm phase on, a bot chases a rival that backs out of its reach. */
const CHASE_FROM_PHASE = 5;
/** A rival back in sight within this many ticks is still the one it was on: no new reaction, no fresh aim to settle. */
const REMEMBER_TICKS = 45;
/** Rotating, a bot heads for this share of the coming circle's radius from its centre, permille. */
const ROTATE_DEPTH_PERMILLE = 650;
/** Roaming, a bot wanders within this distance of where it stands (inside the coming circle), mm. */
const ROAM_MILLI = 12_000;
const SALT = {
  aim: 0x50,
  strafe: 0x51,
  roam: 0x52,
  roamZ: 0x53,
  unstick: 0x54,
  hold: 0x55,
  head: 0x56,
  vary: 0x57,
  pick: 0x58,
  cover: 0x59,
  burst: 0x5a,
  steady: 0x5b,
  freeze: 0x5c,
  fly: 0x5d,
  dodge: 0x5e,
  drive: 0x5f,
  ram: 0x60,
  hunt: 0x61,
  swap: 0x62,
  retreat: 0x63,
  cruise: 0x64,
} as const;
/** A bot on its feet looks this far ahead for deep water, and turns aside from it, mm. */
const WATER_LOOK_MILLI = 800;
/** A point a bot heads for that lies this close past where it would touch a car is under the car, mm. */
const CAR_COVER_SLACK_MILLI = 300;
/** Backing off, a bot keeps its rival out to this share of its engage reach (permille), so one at the edge doesn't flicker in and out. */
const KEEP_RIVAL_PERMILLE = 1250;
/**
 * Up to this storm phase a bot making the smart call starts no fight it doesn't need: only with
 * a rival within CAUTION_CLOSE_MILLI, at or under CAUTION_EASY_HP, or without a gun (it still
 * answers whoever shoots it).
 */
const CAUTION_TO_PHASE = 3;
const CAUTION_CLOSE_MILLI = 6000;
const CAUTION_EASY_HP = 60;
/** A rival that hit it in the last this-many ticks is its rival first, as far as this (if it can see it), mm. */
const ATTACKER_TICKS = 45;
const ATTACKER_SIGHT_MILLI = 90_000;
/** Hurt, a bot backs off only from a rival at least this far off (closer, it fights it out), mm. */
const RETREAT_FROM_MILLI = 12_000;
/** A rival at or under this health + shield is one to finish: it pushes through its own retreat threshold. */
const FINISH_HP = 45;
/** Gunfire within this (the sniper's twice as far) in the last HEAR_TICKS draws a healthy bot, mm. */
const HEAR_MILLI = 55_000;
const HEAR_TICKS = 90;
/** A decision gate ("smart call") holds for this many ticks before it's rolled again. */
const GATE_TICKS = 90;
/** Cover: candidate spots this far out (8 ways each), and how long a found spot holds, ticks. */
const COVER_RINGS_MILLI = [3500, 7000];
const COVER_HOLD_TICKS = 60;
const COVER_SIGHT_CHECKS = 6;
/** Mid-fight, cover is worth running for only from a rival at least this far off (closer, the run costs more than it saves), mm. */
const COVER_FROM_MILLI = 15_000;
/** A rifle bursts (burstShots) at a rival further than this, and a bot stands still to shoot one further than STEADY_FROM_MILLI. */
const BURST_FROM_MILLI = 16_000;
const STEADY_FROM_MILLI = 14_000;
/** The sim's spray resets once the gun has been quiet this many ticks past its fire rate (match.ts SPRAY_RESET_TICKS). */
const SPRAY_RESET_TICKS = 6;

/* ---- cars */
const PLAN = { none: 0, rotate: 1, ram: 2, hunt: 3 } as const;
type CarPlan = (typeof PLAN)[keyof typeof PLAN];
/** A rotation this long (or out of the storm, CAR_STORM_MILLI) is worth a car within CAR_SEEK_MILLI, mm. */
const CAR_ROTATE_MILLI = 45_000;
const CAR_STORM_MILLI = 25_000;
const CAR_SEEK_MILLI = 28_000;
/** With nothing pressing to loot, a bot takes a car this close for a drive of at least CAR_CRUISE_TRIP_MILLI, mm. */
const CAR_CRUISE_MILLI = 25_000;
const CAR_CRUISE_TRIP_MILLI = 30_000;
/** A cruise goes on from goal to goal for up to this many ticks. */
const CRUISE_TICKS = 30 * 30;
/** A car this close lets a bot run down a rival RAM_FROM_MILLI to RAM_TO_MILLI off, mm. */
const CAR_RAM_SEEK_MILLI = 14_000;
const RAM_FROM_MILLI = 16_000;
const RAM_TO_MILLI = 70_000;
/** Driving, it runs down a rival on foot within this, mm, ahead of it (Medium: within RAM_CONE heading steps of its nose). */
const PREY_MILLI = 45_000;
/** A rival this weak (health + shield) is always worth running down for a keen driver (ramPermille 500 or more). */
const RAM_FINISH_HP = 70;
const RAM_CONE = 900;
/** It gives up a ram after this many ticks; out of sight (or of a straight run) for PREY_LOST_TICKS this close, it gets out and fights, mm. */
const RAM_GIVE_UP_TICKS = 8 * 30;
const PREY_LOST_TICKS = 30;
/** Its rival this close and more than RAM_CLOSE_CONE heading steps off its nose, at a crawl: it gets out instead, mm. */
const RAM_CLOSE_MILLI = 9000;
const RAM_CLOSE_CONE = 600;
/** After a ram that hit, it backs straight off for RAM_BACK_TICKS, and doesn't get out for being too close for RAM_AGAIN_TICKS (another run). */
const RAM_BACK_TICKS = 24;
const RAM_AGAIN_TICKS = 45;
const RAM_BAIL_MILLI = 35_000;
/** A drive that hasn't come DRIVE_PROGRESS_MILLI nearer its goal for DRIVE_STALL_TICKS ends; so does a car that hasn't moved DRIVE_WEDGE_MILLI for DRIVE_WEDGE_TICKS, or got stuck DRIVE_FAILS times. */
const DRIVE_PROGRESS_MILLI = 3000;
const DRIVE_STALL_TICKS = 10 * 30;
const DRIVE_WEDGE_MILLI = 5000;
const DRIVE_WEDGE_TICKS = 4 * 30;
const DRIVE_FAILS = 3;
/** It doesn't take a car with less than this share of its kind's health, and gets out under CAR_BAIL_PERMILLE. */
const CAR_HEALTHY_PERMILLE = 400;
const CAR_BAIL_PERMILLE = 300;
/** A drive ends (it gets out) this close to its goal, mm. */
const CAR_ARRIVE_MILLI = 14_000;
/** Getting to a car: given up after this many ticks; a car given up is left alone for CAR_SKIP_TICKS. */
const CAR_WALK_TICKS = 12 * 30;
const CAR_SKIP_TICKS = 20 * 30;
/** A claim on a car (one bot heads for each) lapses after this many ticks. */
const CAR_CLAIM_TICKS = 15 * 30;
/** Getting out: it brakes under this speed first (mm a tick); with no room to get out for BAIL_TICKS, it drives on. */
const BAIL_SPEED = 80;
const BAIL_TICKS = 90;
/** A car closing faster than this (mm a tick), within DODGE_TICKS of reaching it and DODGE_SIDE_MILLI of its line, is one to dodge. */
const DODGE_SPEED = 150;
const DODGE_TICKS = 18;
const DODGE_SIDE_MILLI = 1500;

/** Weapon classes (rules.ts WEAPON_CLASSES order). */
const SMG = 1;
const ASSAULT = 2;
const SHOTGUN = 3;

/* ------------------------------------------------------------------ memory */

export type BotMode = "drop" | "loot" | "rotate" | "fight" | "retreat" | "roam" | "hunt" | "car" | "drive" | "out";

/** A bot's memory between ticks: plain integers, so it replays exactly. */
export interface BotBrain {
  index: number;
  /** The level it plays (null: a custom profile, e.g. a scripted player). */
  difficulty: BotDifficulty | null;
  /** Its own profile: its level's, varied a little (varyProfile). */
  profile: BotProfile;
  mode: BotMode;
  /** The rival it engages (entrant index), -1 for none, and the tick it first saw it. */
  target: number;
  targetSince: number;
  /** Where its aim error falls this look round, -1000..1000 of the error's bound (aimBound). */
  aimRoll: number;
  /** Aiming for the head this look round (else the chest). */
  aimHead: boolean;
  /** The last tick it saw its rival, and where. */
  seenTick: number;
  /** ...and which rival that was (-1: none yet). */
  seenRival: number;
  seenX: number;
  seenZ: number;
  /** Where it is heading (loot, a point in the zone), and the A* path there. */
  goalX: number;
  goalZ: number;
  goalCell: number;
  path: number[];
  pathAt: number;
  plannedTick: number;
  lootId: number;
  /** Loot it gave up on (no path). */
  skipLoot: number[];
  /** A gun on the floor it means to swap in with the use button (its loot id), and the slot it gives up for it. */
  swapLoot: number;
  swapSlot: number;
  /** Wandering: how many wander points it has drawn, and the tick it holds still until. */
  roamSerial: number;
  holdUntil: number;
  lastX: number;
  lastZ: number;
  stillTicks: number;
  /** Times it got stuck heading for the current goal (it gives the goal up at GIVE_UP_STUCK). */
  stuckCount: number;
  unstickTicks: number;
  unstickX: number;
  unstickZ: number;
  /** Its strafe side (±1) and when it next flips. */
  strafe: number;
  strafeUntil: number;
  /** A spot out of its rival's sight (cover; coverFound: there is one), and until when it holds (0: none). */
  coverX: number;
  coverZ: number;
  coverUntil: number;
  coverFound: boolean;
  /** Stepping aside from a car: the stick, until when, and how soon the car arrives (ticks). */
  dodgeX: number;
  dodgeZ: number;
  dodgeUntil: number;
  dodgeIn: number;
  /** The car it heads for or drives (-1: none), why (PLAN), since when, and where the drive goes. */
  car: number;
  carPlan: CarPlan;
  carSince: number;
  carGoalX: number;
  carGoalZ: number;
  /** The rival it means to run down (-1: none). */
  ramTarget: number;
  /** Getting out of the car, since this tick (-1: not). */
  bailSince: number;
  /** Per car: the tick until which it leaves that car alone. */
  carSkipUntil: number[];
  drive: DriveMemory;
  /** Driving: the nearest it has come to where it's going (mm), and when; the last tick it saw the rival it runs down. */
  driveBest: number;
  driveBestTick: number;
  /** Driving: where the car was when it last moved DRIVE_WEDGE_MILLI, and when. */
  driveAnchorX: number;
  driveAnchorZ: number;
  driveAnchorTick: number;
  preySeen: number;
  /** It fired last tick. */
  fired: boolean;
}

/** What every bot knows about everyone (what anyone could see and hear), from the events of each tick. */
export interface BotSense {
  /** The tick whose events it has taken in. */
  tick: number;
  /** Per body: the last tick it fired, and its gun class. */
  shotTick: number[];
  shotGun: number[];
  /** Per body: the last tick it was hurt, and by whom (-1: the storm, its own car). */
  hurtTick: number[];
  hurtBy: number[];
  /** Per body: the last tick it hurt someone, and whom; the last tick its car rammed someone. */
  attackTick: number[];
  attackOn: number[];
  ramTick: number[];
  /** Per body: where it was, and its velocity over the last tick (mm a tick). */
  x: number[];
  z: number[];
  vx: number[];
  vz: number[];
  /** Per car: the bot heading for it (-1: none), until when. */
  claim: number[];
  claimUntil: number[];
}

export interface RoyaleBots {
  /** One brain per entrant, null for entrants a player drives. */
  brains: (BotBrain | null)[];
  sense: BotSense;
}

/**
 * Brains for the entrants marked with a difficulty or a profile (null: a player drives that
 * entrant). Each bot's profile is its level's, varied a little by the match seed and its index.
 * Builds the island's car nav up front (bot-cars.ts), so the first drive doesn't hitch.
 */
export function createRoyaleBots(state: RoyaleState, difficulties: readonly (BotDifficulty | BotProfile | null)[]): RoyaleBots {
  carNav(royaleSpace());
  const count = state.bodies.length;
  const cars = state.vehicles.length;
  return {
    brains: state.bodies.map((b, index): BotBrain | null => {
      const given = difficulties[index] ?? null;
      if (!given) return null;
      const difficulty = typeof given === "string" ? given : null;
      const profile = typeof given === "string" ? varyProfile(BOT_PROFILES[given], state.seed, index) : { ...given };
      return {
        index,
        difficulty,
        profile,
        mode: "drop",
        target: -1,
        targetSince: 0,
        aimRoll: 0,
        aimHead: false,
        seenTick: -1_000_000,
        seenRival: -1,
        seenX: 0,
        seenZ: 0,
        goalX: b.landX,
        goalZ: b.landZ,
        goalCell: -1,
        path: [],
        pathAt: 0,
        plannedTick: -REPLAN_TICKS,
        lootId: -1,
        skipLoot: [],
        swapLoot: -1,
        swapSlot: -1,
        roamSerial: 0,
        holdUntil: 0,
        lastX: b.x,
        lastZ: b.z,
        stillTicks: 0,
        stuckCount: 0,
        unstickTicks: 0,
        unstickX: 0,
        unstickZ: 0,
        strafe: 1,
        strafeUntil: 0,
        coverX: 0,
        coverZ: 0,
        coverUntil: 0,
        coverFound: false,
        dodgeX: 0,
        dodgeZ: 0,
        dodgeUntil: 0,
        dodgeIn: 0,
        car: -1,
        carPlan: PLAN.none,
        carSince: 0,
        carGoalX: 0,
        carGoalZ: 0,
        ramTarget: -1,
        bailSince: -1,
        carSkipUntil: new Array<number>(cars).fill(0),
        drive: freshDrive(),
        driveBest: 0,
        driveBestTick: 0,
        driveAnchorX: 0,
        driveAnchorZ: 0,
        driveAnchorTick: 0,
        preySeen: 0,
        fired: false,
      };
    }),
    sense: {
      tick: -1,
      shotTick: new Array<number>(count).fill(-1_000_000),
      shotGun: new Array<number>(count).fill(0),
      hurtTick: new Array<number>(count).fill(-1_000_000),
      hurtBy: new Array<number>(count).fill(-1),
      attackTick: new Array<number>(count).fill(-1_000_000),
      attackOn: new Array<number>(count).fill(-1),
      ramTick: new Array<number>(count).fill(-1_000_000),
      x: state.bodies.map((b) => b.x),
      z: state.bodies.map((b) => b.z),
      vx: new Array<number>(count).fill(0),
      vz: new Array<number>(count).fill(0),
      claim: new Array<number>(cars).fill(-1),
      claimUntil: new Array<number>(cars).fill(0),
    },
  };
}

/** Takes in the last tick's events (shots, hits) and everyone's movement, once per tick. */
function senseTick(sense: BotSense, state: RoyaleState): void {
  if (sense.tick === state.tick) return;
  sense.tick = state.tick;
  for (const e of state.events) {
    if (e.kind === "shot") {
      if (e.pellet !== 0) continue;
      sense.shotTick[e.who] = state.tick;
      sense.shotGun[e.who] = e.weapon;
    } else if (e.kind === "ram") {
      sense.ramTick[e.who] = state.tick;
    } else if (e.kind === "hit") {
      if (e.target < 0 || e.target === e.who) continue;
      sense.hurtTick[e.target] = state.tick;
      sense.hurtBy[e.target] = e.who;
      sense.attackTick[e.who] = state.tick;
      sense.attackOn[e.who] = e.target;
    }
  }
  for (const b of state.bodies) {
    sense.vx[b.index] = b.x - sense.x[b.index]!;
    sense.vz[b.index] = b.z - sense.z[b.index]!;
    sense.x[b.index] = b.x;
    sense.z[b.index] = b.z;
  }
}

/** The inputs every bot gives this tick (null for players and for bots that are out or gliding). */
export function botInputs(bots: RoyaleBots, state: RoyaleState): (RoyaleInput | null)[] {
  const space = royaleSpace();
  senseTick(bots.sense, state);
  return bots.brains.map((brain) => (brain ? botInput(bots, brain, state, space) : null));
}

export interface RoyaleBotRun {
  /** Difficulty (or profile) per entrant (default: the seed's level for all, royaleBotDifficulties). */
  difficulties?: readonly (BotDifficulty | BotProfile | null)[];
  rules?: RoyaleRules;
  /** Stop after this many ticks even if nobody has won (default: 15 minutes). */
  maxTicks?: number;
  /** Called after every tick. */
  onTick?: (state: RoyaleState) => void;
}

/** A headless bots-only match: `count` bots dropping with the crowd, played to the end. */
export function runRoyaleBots(seed: number, count = 20, options: RoyaleBotRun = {}): RoyaleState {
  const entrants: RoyaleEntrant[] = Array.from({ length: count }, (_, i) => ({ id: `bot-${i + 1}` }));
  const state = createRoyaleMatch(seed, entrants, options.rules ?? ROYALE_RULES_V1);
  const level = royaleBotDifficulties(state.seed, count);
  const difficulties = Array.from({ length: count }, (_, i) => options.difficulties?.[i] ?? level[i]!);
  const bots = createRoyaleBots(state, difficulties);
  const maxTicks = options.maxTicks ?? 15 * 60 * state.rules.simHz;
  while (state.phase !== "over" && state.tick < maxTicks) {
    stepRoyale(state, botInputs(bots, state));
    options.onTick?.(state);
  }
  return state;
}

/* ------------------------------------------------------------------ helpers */

function dist2(ax: number, az: number, bx: number, bz: number): number {
  return (ax - bx) * (ax - bx) + (az - bz) * (az - bz);
}

/** A smart call: true for `permille` of the rolls, each roll holding GATE_TICKS (so a choice doesn't flicker). */
function gate(brain: BotBrain, state: RoyaleState, salt: number, permille: number): boolean {
  return royaleRoll(state.seed, brain.index, salt, Math.floor(state.tick / GATE_TICKS)) % 1000 < permille;
}

/** Whether any of a body's guns has a round left (in its magazine or the reserve). */
function hasRounds(state: RoyaleState, b: RoyaleBody): boolean {
  return b.weapons.some((w) => w !== null && roundsFor(state, b, w) > 0);
}

/** Whether a body carries a primary gun (not the pistol) with a round left. */
function hasPrimary(state: RoyaleState, b: RoyaleBody): boolean {
  for (let i = 0; i < SIDEARM_SLOT; i += 1) {
    const w = b.weapons[i];
    if (w && roundsFor(state, b, w) > 0) return true;
  }
  return false;
}

/** How far a gun class does its work, mm: past this a bot doesn't bother (and counts itself outranged). */
const EFFECTIVE_MILLI = [30_000, 22_000, 50_000, 12_000, 140_000];

/** The furthest any of a body's loaded guns does its work, mm. */
function effectiveReach(state: RoyaleState, b: RoyaleBody): number {
  let reach = 0;
  for (const w of b.weapons) if (w && roundsFor(state, b, w) > 0) reach = Math.max(reach, EFFECTIVE_MILLI[w.gun]!);
  return reach;
}

/** A spray's place in its recoil pattern on the next shot (0 once the gun has been quiet: the sim resets it). */
function nextSpray(b: RoyaleBody, spec: WeaponRules): number {
  return b.sinceShot + 1 > spec.fireTicks + SPRAY_RESET_TICKS ? 0 : b.spray;
}

/* ------------------------------------------------------------------ one bot, one tick */

function botInput(bots: RoyaleBots, brain: BotBrain, state: RoyaleState, space: RoyaleSpace): RoyaleInput | null {
  const b = state.bodies[brain.index]!;
  if (b.stage === "out") {
    brain.mode = "out";
    releaseCar(bots, brain);
    return null;
  }
  // Gliding: no stick, so the glide flies itself to the drop point chosen at the start.
  if (b.stage === "glide") {
    brain.mode = "drop";
    return null;
  }
  // On a ladder (it never means to be): let go.
  if (b.climbing >= 0) return { moveX: 0, moveZ: 0, aim: b.aim, buttons: BUTTON.jump };
  const p = brain.profile;
  const thinkNow = (state.tick + brain.index) % p.thinkTicks === 0 || brain.mode === "drop";
  if (b.vehicle >= 0) return driverInput(bots, brain, state, space, b, thinkNow);
  if (brain.mode === "drive") {
    // Out of the car (it got out, or a wreck threw it out): on its feet again.
    if (brain.car >= 0) brain.carSkipUntil[brain.car] = state.tick + CAR_SKIP_TICKS;
    releaseCar(bots, brain);
    brain.mode = "roam";
    brain.plannedTick = -REPLAN_TICKS;
  }
  if (thinkNow) think(bots, brain, state, space, b);
  if (state.tick >= brain.strafeUntil) {
    brain.strafe = -brain.strafe;
    brain.strafeUntil = state.tick + 9 + (royaleRoll(state.seed, state.tick, brain.index, SALT.strafe) % 22);
  }

  // The rival and the gun first (where it moves depends on whether it shoots).
  const rival = brain.target >= 0 ? state.bodies[brain.target]! : null;
  const live = rival !== null && rival.stage === "ground" ? rival : null;
  const gun = botGun(brain, state, b, live);
  let aim = b.aim;
  let fine = 0;
  let fire = false;
  let ability: number | undefined;
  let aimed = false;
  if (live) {
    const dx = live.x - b.x;
    const dz = live.z - b.z;
    const d2 = dx * dx + dz * dz;
    const held = heldWeapon(state, b);
    if (held && d2 <= held.rules.rangeMilli * held.rules.rangeMilli) {
      const d = isqrt(d2);
      // Its snow takes a moment to get there: aim where the rival will be.
      const { ticks } = snowFlight(state.rules, held.weapon.gun, d);
      const lead = (v: number): number => Math.trunc((v * Math.min(ticks, LEAD_MAX_TICKS) * p.leadPermille) / 1000);
      const heading = headingToward(dx + lead(bots.sense.vx[live.index]!), dz + lead(bots.sense.vz[live.index]!)) + aimError(bots, brain, state, b, live, d) - recoilKick(b, held.rules, p);
      const sixteenths = ((heading % (AIM_STEPS * 16)) + AIM_STEPS * 16) % (AIM_STEPS * 16);
      aim = sixteenths >> 4;
      fine = sixteenths & 15;
      aimed = true;
      fire = state.tick - brain.targetSince >= p.reactionTicks && b.fireCooldown <= 1 && gun.ready && gun.shoot && d <= EFFECTIVE_MILLI[held.weapon.gun]!;
    }
    ability = freezeCall(brain, state, b, live, d2);
    if (ability !== undefined) {
      aim = aimToward(dx, dz);
      fine = 0;
      aimed = true;
    }
  }
  brain.fired = fire;

  // Where to move: in the water, straight for the nearest shore.
  let [moveX, moveZ] = b.swimming ? swimStick(space, b) : moveFor(bots, brain, state, space, b, fire);
  let jump = false;
  const moved = Math.abs(b.x - brain.lastX) + Math.abs(b.z - brain.lastZ);
  brain.lastX = b.x;
  brain.lastZ = b.z;
  if (b.hovering) {
    // Off its feet over ground it can't stand on: let go, and the sim drifts it to a landing.
    moveX = 0;
    moveZ = 0;
  } else if (brain.unstickTicks > 0) {
    brain.unstickTicks -= 1;
    moveX = brain.unstickX;
    moveZ = brain.unstickZ;
  } else if ((moveX !== 0 || moveZ !== 0) && !b.airborne && b.frozenTicks === 0) {
    brain.stillTicks = moved < STUCK_MOVE_MILLI ? brain.stillTicks + 1 : 0;
    if (brain.stillTicks >= STUCK_TICKS) {
      // Side-step at right angles (a seeded side), hop, and plan afresh.
      brain.stillTicks = 0;
      brain.unstickTicks = UNSTICK_TICKS;
      const side = royaleRoll(state.seed, state.tick, brain.index, SALT.unstick) % 2 === 0 ? 1 : -1;
      brain.unstickX = -moveZ * side;
      brain.unstickZ = moveX * side;
      brain.plannedTick = -REPLAN_TICKS;
      brain.coverUntil = 0;
      jump = true;
      brain.stuckCount += 1;
      if (brain.stuckCount >= GIVE_UP_STUCK) {
        // Give the goal up: skip that loot, or wander somewhere else (rotations keep trying).
        brain.stuckCount = 0;
        if ((brain.mode === "loot" || brain.mode === "retreat") && brain.lootId >= 0) {
          brain.skipLoot.push(brain.lootId);
          brain.lootId = -1;
        } else if (brain.mode === "roam" || brain.mode === "hunt") {
          brain.goalX = b.x;
          brain.goalZ = b.z;
          brain.holdUntil = 0;
        } else if (brain.mode === "car" && brain.car >= 0) {
          brain.carSkipUntil[brain.car] = state.tick + CAR_SKIP_TICKS;
          releaseCar(bots, brain);
          brain.mode = "roam";
        }
      }
    }
  }

  if (!b.swimming && !b.airborne && (moveX !== 0 || moveZ !== 0)) [moveX, moveZ] = keepOutOfWater(space, state, b, moveX, moveZ, brain.strafe);
  // On a top (no ladder needed): head for its goal, out from the middle if it has none, hopping off the edge.
  const top = b.airborne ? -1 : topAt(space, b.x, b.z, b.y);
  if (top >= 0) {
    const area = space.world.climbs[top]!.top;
    if (moveX === 0 && moveZ === 0) [moveX, moveZ] = b.x === area.x && b.z === area.z ? [127, 0] : stickToward(b.x - area.x, b.z - area.z);
    jump = true;
  } else if (!b.airborne && (moveX !== 0 || moveZ !== 0)) [moveX, moveZ] = slideOffLadders(space, state, b, moveX, moveZ, brain.strafe);

  if (!aimed && (moveX !== 0 || moveZ !== 0)) aim = aimToward(moveX, moveZ);
  if (ability === undefined && b.abilityCooldown === 0 && !b.airborne && !b.swimming) ability = utilityAbility(brain, state, b, live);

  // The use button: into the car it walked to, or a gun on the floor swapped in for the one in hand.
  let use = false;
  let slot = gun.slot;
  if ((b.lastButtons & ROYALE_USE_BUTTON) === 0 && !b.airborne && !b.swimming) {
    const enter = vehicleToEnter(state, b);
    if (enter >= 0 && brain.mode === "car" && enter === brain.car) use = true;
    else if (enter < 0 && brain.swapLoot >= 0) {
      const item = weaponToSwap(state, b);
      if (item && item.id === brain.swapLoot) {
        if (b.slot === brain.swapSlot && b.drawTicks === 0 && b.reloadTicks === 0) use = true;
        else slot = brain.swapSlot;
      }
    }
  }

  const sprint =
    !fire &&
    (gun.buttons & GUN_BUTTON.aim) === 0 &&
    (brain.mode === "rotate" ||
      brain.mode === "retreat" ||
      brain.mode === "loot" ||
      brain.mode === "roam" ||
      brain.mode === "hunt" ||
      brain.mode === "car" ||
      state.tick < brain.dodgeUntil ||
      (brain.mode === "fight" && live !== null && lengthMilli(live.x - b.x, live.z - b.z) > STEADY_FROM_MILLI));
  const buttons = (fire ? BUTTON.fire : 0) | (sprint ? BUTTON.sprint : 0) | (jump ? BUTTON.jump : 0) | (use ? ROYALE_USE_BUTTON : 0);
  const input: RoyaleInput = { moveX, moveZ, aim, buttons };
  if (ability !== undefined) input.ability = ability;
  if (gun.buttons) input.gun = gun.buttons;
  if (slot >= 0 && slot !== b.slot) input.slot = slot + 1;
  if (gun.rise !== null) input.rise = gun.rise;
  if (fine) input.fine = fine;
  return input;
}

/* ------------------------------------------------------------------ aim */

/**
 * Its aim error on a rival `d` mm off this tick, sixteenths of an AIM step: the bound starts at
 * aimErrorStart on a new rival and settles by aimSettle a tick down to aimErrorMin, plus the
 * rival's sideways speed times its tracking lag; a third less aimed in; scaled by this look
 * round's roll.
 */
function aimError(bots: RoyaleBots, brain: BotBrain, state: RoyaleState, b: RoyaleBody, rival: RoyaleBody, d: number): number {
  const p = brain.profile;
  const tracked = state.tick - brain.targetSince;
  let bound = Math.max(p.aimErrorMin, p.aimErrorStart - tracked * p.aimSettle);
  if (d > 0) {
    // The rival's speed across the line of sight, as sixteenths a tick (4096 a turn: about 652 / d a mm).
    const vx = bots.sense.vx[rival.index]!;
    const vz = bots.sense.vz[rival.index]!;
    const across = Math.abs(Math.trunc(((rival.x - b.x) * vz - (rival.z - b.z) * vx) / d));
    bound += Math.trunc((across * 652 * p.trackLagTicks) / d);
  }
  if (b.aimTicks > 0) bound = Math.trunc((bound * 2) / 3);
  return Math.trunc((bound * brain.aimRoll) / 1000);
}

/** The share of the next shot's sideways kick it counters (sixteenths to take off its aim). */
function recoilKick(b: RoyaleBody, spec: WeaponRules, p: BotProfile): number {
  if (spec.recoilYaw.length <= 1 || p.recoilPermille === 0) return 0;
  return Math.trunc((spec.recoilYaw[nextSpray(b, spec) % spec.recoilYaw.length]! * p.recoilPermille) / 1000);
}

/* ------------------------------------------------------------------ guns */

/** A bot leads a rival by no more of its walk than this, ticks. */
const LEAD_MAX_TICKS = 24;
/** A bot's engage reach counts a gun's reach up to this (an assault rifle reaches 55 m, a sniper 150 m), mm. */
const ENGAGE_MAX_MILLI = 36_000;
/** ...and a sniper's up to this, mm... */
const SNIPER_ENGAGE_MAX_MILLI = 80_000;
/** ...from this storm phase (earlier, a sniper counts like the rest). */
const SNIPE_FROM_PHASE = 3;
/** In a fight a bot holds no further off than this for the gun in hand (a shotgun closes in), mm (WEAPON_CLASSES order). */
const HOLD_MILLI = [12_000, 7000, 20_000, 3000, 50_000];
/** Bots aim in at a rival further than this (the sniper, always), mm. */
const AIM_IN_MILLI = 12_000;
/** Before this storm phase a bot with only its pistol backs off from fights to loot a gun. */
const PISTOL_FIGHTS_FROM_PHASE = 3;

/** How much a bot likes gun class `gun` for a rival `d` mm off (no rival: Infinity). Higher is better. */
function gunScore(gun: number, d: number): number {
  switch (WEAPON_CLASSES[gun]) {
    case "shotgun":
      return d < 6000 ? 9 : d < 10_000 ? 5 : 0;
    case "smg":
      return d < 12_000 ? 7 : d < 22_000 ? 4 : 1;
    case "assault":
      return d < 5000 ? 5 : d < 45_000 ? 8 : 4;
    case "sniper":
      return d === Number.POSITIVE_INFINITY ? 2 : d > 30_000 ? 9 : d > 15_000 ? 4 : 1;
    default:
      return d < 25_000 ? 3 : 2;
  }
}

/**
 * The gun part of a bot's input: the slot it wants (-1: keep), the gun buttons, the aim's rise,
 * whether the gun in hand is ready to fire, and whether it means to (a rifle bursts at range).
 * In a fight it holds the gun it likes best for the range (gunScore), a loaded one before one it
 * would have to reload (switching beats reloading mid-duel); with no rival in sight it reloads
 * once things are calm (calmTicks), each primary in turn. It aims in at range (the sniper
 * always), reloads behind cover, and aims for the head or the chest; on the head it takes the
 * spray's climb off the rise as far as it controls recoil (on the chest the climb only helps).
 */
function botGun(brain: BotBrain, state: RoyaleState, b: RoyaleBody, rival: RoyaleBody | null): { slot: number; buttons: number; rise: number | null; ready: boolean; shoot: boolean } {
  const r = state.rules;
  const p = brain.profile;
  const d = rival ? lengthMilli(rival.x - b.x, rival.z - b.z) : Number.POSITIVE_INFINITY;
  const calm = !rival && state.tick - brain.seenTick >= p.calmTicks;
  let slot = b.slot;
  if (b.reloadTicks === 0 || rival) {
    let best = -1;
    b.weapons.forEach((w, i) => {
      if (!w || roundsFor(state, b, w) <= 0) return;
      let score = gunScore(w.gun, d) * 4 + (i === b.slot ? 2 : 0);
      if (rival) score += w.mag > 0 ? 6 : 0;
      // Calm: top up a primary that's short (then the reload below runs).
      else if (calm && i < SIDEARM_SLOT && w.mag < weaponRules(r, w.gun).magazine && b.ammo[weaponRules(r, w.gun).ammo]! > 0) score += 40;
      if (score > best) {
        best = score;
        slot = i;
      }
    });
  }
  const held = heldWeapon(state, b);
  let buttons = 0;
  let rise: number | null = null;
  let ready = false;
  let shoot = true;
  if (held && slot === b.slot) {
    const spec = held.rules;
    const sniper = held.weapon.gun === SNIPER;
    const short = held.weapon.mag < spec.magazine && b.ammo[spec.ammo]! > 0;
    if (rival && (sniper || (d > AIM_IN_MILLI && spec.pellets === 1 && b.slot !== SIDEARM_SLOT))) buttons |= GUN_BUTTON.aim;
    // Reload: between fights, or in cover with the magazine under half.
    const inCover = brain.coverUntil > state.tick && brain.coverFound && dist2(b.x, b.z, brain.coverX, brain.coverZ) < 1500 * 1500;
    if (short && b.reloadTicks === 0 && (b.lastGun & GUN_BUTTON.reload) === 0 && (calm || (inCover && held.weapon.mag * 2 < spec.magazine))) buttons |= GUN_BUTTON.reload;
    // A semi-automatic gun needs a fresh press; aimed in, it waits for the aim to settle.
    const fresh = spec.automatic || (b.lastButtons & BUTTON.fire) === 0;
    const settled = (buttons & GUN_BUTTON.aim) === 0 || b.aimTicks >= spec.aimSettleTicks;
    ready = held.weapon.mag > 0 && b.reloadTicks === 0 && b.drawTicks === 0 && fresh && settled;
    const spray = nextSpray(b, spec);
    // A rifle (an SMG past its close range too) at range: a burst, then a beat for the bloom and the climb to settle.
    if (spec.automatic && p.burstShots > 0 && d > (held.weapon.gun === SMG ? 10_000 : BURST_FROM_MILLI) && gate(brain, state, SALT.burst, p.decisionPermille)) shoot = spray < p.burstShots;
    if (rival && d > 0) {
      const over = (brain.aimHead ? (r.headLowMilli + r.headTopMilli) >> 1 : r.chestHeightMilli) + rival.y - b.y - r.eyeHeightMilli;
      // Holding the head, it pulls the spray's climb back down; on the chest it lets it climb (into the head).
      const climb = brain.aimHead ? Math.trunc((Math.min(spec.recoilClimbMax, spray * spec.recoilClimb) * p.recoilPermille) / 1000) : 0;
      rise = Math.max(-RISE_MAX, Math.min(RISE_MAX, Math.trunc((over * 1000) / d) + snowFlight(r, held.weapon.gun, d).rise - climb));
    }
  }
  return { slot: slot === b.slot ? -1 : slot, buttons, rise, ready, shoot };
}

/** Freeze on a rival in reach: Hard when it turns the duel (it's losing, reloading, closing with a shotgun, or the rival drives at it); Medium on a whim. */
function freezeCall(brain: BotBrain, state: RoyaleState, b: RoyaleBody, rival: RoyaleBody, d2: number): number | undefined {
  const r = state.rules;
  if (b.abilityCooldown !== 0 || b.charges.freeze <= 0 || rival.frozenTicks > 0 || b.airborne || b.swimming) return undefined;
  if (d2 * 100 > r.freezeRangeMilli * r.freezeRangeMilli * 81) return undefined;
  const p = brain.profile;
  if (!gate(brain, state, SALT.freeze, p.decisionPermille)) {
    // No plan: a quick Freeze now and then.
    return royaleRoll(state.seed, state.tick, brain.index, SALT.freeze) % 1000 < 25 ? abilityCode("freeze") : undefined;
  }
  const held = heldWeapon(state, b);
  const mine = b.health + b.shield;
  const theirs = rival.health + rival.shield;
  const empty = !held || held.weapon.mag === 0 || b.reloadTicks > 0;
  const closing = held?.weapon.gun === SHOTGUN && d2 > 4500 * 4500;
  const driving = rival.vehicle >= 0 && state.vehicles[rival.vehicle]!.speed !== 0;
  return mine < theirs + 20 || empty || closing || driving ? abilityCode("freeze") : undefined;
}

/** Fly for a long rotation or away from a fight it's losing, or over a car about to hit it; Magnet on a pile of loot or heals. */
function utilityAbility(brain: BotBrain, state: RoyaleState, b: RoyaleBody, rival: RoyaleBody | null): number | undefined {
  const r = state.rules;
  const p = brain.profile;
  if (b.charges.fly > 0 && b.flyTicks === 0) {
    if (brain.mode === "rotate") {
      const next = nextStormCircle(state.storm);
      const edge = lengthMilli(b.x - next.x, b.z - next.z) - next.radius;
      if (edge > FLY_ROTATE_MILLI) return abilityCode("fly");
    }
    if (state.tick < brain.dodgeUntil && brain.dodgeIn <= 12 && gate(brain, state, SALT.fly, p.decisionPermille)) return abilityCode("fly");
    if (brain.mode === "retreat" && rival && b.health + b.shield < 50 && dist2(rival.x, rival.z, b.x, b.z) < 20_000 * 20_000 && gate(brain, state, SALT.fly, p.decisionPermille)) {
      return abilityCode("fly");
    }
  }
  if ((brain.mode === "loot" || brain.mode === "retreat") && b.charges.magnet > 0 && b.magnetTicks === 0) {
    const reach2 = r.magnetRadiusMilli * r.magnetRadiusMilli;
    let near = 0;
    let heals = 0;
    for (const item of state.loot) {
      if (dist2(item.x, item.z, b.x, b.z) > reach2 || !wantsLoot(state, b, item)) continue;
      near += 1;
      if (item.kind === "fizz" || item.kind === "shield") heals += 1;
    }
    if (near >= 2 || (brain.mode === "retreat" && heals >= 1)) return abilityCode("magnet");
  }
  return undefined;
}

/* ------------------------------------------------------------------ water and ladders */

/** Scratch for footingFor. */
const probe: SurfaceProbe = { y: 0 };

/** A swimming bot's stick: along the swim field to the nearest shore it can climb out on (else at the nearest landing). */
function swimStick(space: RoyaleSpace, b: RoyaleBody): [number, number] {
  const to = swimTowardShore(space, b.x, b.z) ?? nearestLanding(space, b.x, b.z);
  return stickToward(to.x - b.x, to.z - b.z);
}

/** The stick turned 45° (eighths = 1) or 90° (eighths = 2) either way (integer: a diagonal is scaled by 707/1000). */
function turnStick(x: number, z: number, eighths: number): [number, number] {
  if (eighths === 2) return [-z, x];
  if (eighths === -2) return [z, -x];
  if (eighths === 1) return [Math.trunc(((x - z) * 707) / 1000), Math.trunc(((x + z) * 707) / 1000)];
  return [Math.trunc(((x + z) * 707) / 1000), Math.trunc(((z - x) * 707) / 1000)];
}

/**
 * Keeps a bot on its feet out of deep water: when the stick would take it into water it would
 * swim in within WATER_LOOK_MILLI, the stick turns 45° then 90° (its strafe side first) to the
 * first way that stays dry, or lets go.
 */
function keepOutOfWater(space: RoyaleSpace, state: RoyaleState, b: RoyaleBody, moveX: number, moveZ: number, side: number): [number, number] {
  const depth = state.rules.swimDepthMilli;
  const wet = (x: number, z: number): boolean => {
    const length = Math.max(1, lengthMilli(x, z));
    const ax = b.x + Math.trunc((x * WATER_LOOK_MILLI) / length);
    const az = b.z + Math.trunc((z * WATER_LOOK_MILLI) / length);
    return footingFor(space, ax, az, b.y, depth, probe) === FOOTING.swim;
  };
  if (!wet(moveX, moveZ)) return [moveX, moveZ];
  for (const eighths of [side, -side, 2 * side, -2 * side]) {
    const [x, z] = turnStick(moveX, moveZ, eighths);
    if ((x !== 0 || z !== 0) && !wet(x, z)) return [x, z];
  }
  return [0, 0];
}

/**
 * Keeps a bot on its feet from taking hold of a ladder: near a ladder's foot, a stick into its
 * face loses the part that pushes in (it slides along the face), or turns along it when it
 * pushes straight in.
 */
function slideOffLadders(space: RoyaleSpace, state: RoyaleState, b: RoyaleBody, moveX: number, moveZ: number, side: number): [number, number] {
  const r = state.rules;
  const near = r.ladderReachMilli + 400;
  for (const climb of space.world.climbs) {
    const ladder = climb.ladder;
    const dx = b.x - ladder.x;
    const dz = b.z - ladder.z;
    if (dx * dx + dz * dz > near * near || Math.abs(b.y - ladder.bottom) > r.stepUpMilli * 2) continue;
    const [nx, nz] = FACE_DIRS[ladder.facing]!;
    const into = -(moveX * nx + moveZ * nz);
    if (into <= 0) continue;
    // Drop the push into the face; what's left runs along it.
    const sx = moveX + into * nx;
    const sz = moveZ + into * nz;
    if (Math.abs(sx) + Math.abs(sz) >= 32) return [sx, sz];
    return [-nz * side * 127, nx * side * 127];
  }
  return [moveX, moveZ];
}

/* ------------------------------------------------------------------ deciding */

/**
 * How far a bot engages: its profile's share of its longest loaded gun's reach (at most
 * ENGAGE_MAX_MILLI; a sniper's SNIPER_ENGAGE_MAX_MILLI from SNIPE_FROM_PHASE), scaled by the
 * phase's aggression.
 */
export function engageReach(state: RoyaleState, b: RoyaleBody, level: BotDifficulty | BotProfile): number {
  const profile = typeof level === "string" ? BOT_PROFILES[level] : level;
  let range = 0;
  for (const w of b.weapons) {
    if (!w || roundsFor(state, b, w) <= 0) continue;
    const snipe = w.gun === SNIPER && state.storm.phase >= SNIPE_FROM_PHASE;
    range = Math.max(range, Math.min(state.rules.weapons[WEAPON_CLASSES[w.gun]!].rangeMilli, snipe ? SNIPER_ENGAGE_MAX_MILLI : ENGAGE_MAX_MILLI));
  }
  if (range === 0) return UNARMED_SIGHT_MILLI;
  const aggression = AGGRESSION_PERMILLE[Math.min(state.storm.phase, AGGRESSION_PERMILLE.length) - 1]!;
  const reach = Math.floor((range * profile.engagePermille) / 1000);
  return Math.floor((reach * aggression) / 1000);
}

/** Looks around (sight checks on the likeliest rivals), watches for cars, and picks a mode and a goal. */
function think(bots: RoyaleBots, brain: BotBrain, state: RoyaleState, space: RoyaleSpace, b: RoyaleBody): void {
  const p = brain.profile;
  const hp = b.health + b.shield;
  const primary = hasPrimary(state, b);
  // With only the pistol, early on, it loots before it fights (it backs off, firing as it goes).
  const armed = hasRounds(state, b) && (primary || state.storm.phase >= PISTOL_FIGHTS_FROM_PHASE);
  const reach = engageReach(state, b, p);

  const rival = chooseRival(bots, brain, state, space, b, reach, armed);
  if (!rival) brain.target = -1;
  else {
    if (rival.index !== brain.target) {
      brain.target = rival.index;
      if (rival.index !== brain.seenRival || state.tick - brain.seenTick > REMEMBER_TICKS) brain.targetSince = state.tick;
    }
    brain.seenRival = rival.index;
    brain.seenTick = state.tick;
    brain.seenX = rival.x;
    brain.seenZ = rival.z;
  }
  brain.aimRoll = (royaleRoll(state.seed, state.tick, brain.index, SALT.aim) % 2001) - 1000;
  brain.aimHead = royaleRoll(state.seed, state.tick, brain.index, SALT.head) % 1000 < p.headPermille;
  watchCars(brain, state, b);

  const storm = state.storm;
  const next = nextStormCircle(storm);
  const margin = Math.min(6000, Math.floor(next.radius / 2));
  const fromNext = lengthMilli(b.x - next.x, b.z - next.z);
  const inNext = fromNext < next.radius - margin;
  const nowMargin = Math.min(4000, Math.floor(storm.radius / 3));
  const inNow = dist2(b.x, b.z, storm.x, storm.z) < (storm.radius - nowMargin) * (storm.radius - nowMargin);
  // A long walk to the next circle starts early (Hard well ahead of the shrink).
  const walk = Math.max(0, fromNext - (next.radius - margin));
  const lead = Math.max(ROTATE_AHEAD_TICKS, Math.floor(walk / 190) + p.rotateLeadTicks);
  const closing = storm.stage !== "wait" || storm.ticksLeft < lead;
  // Once rotating, it keeps on till it's inside the coming circle (a lead that grows as it walks off doesn't flip it back and forth).
  const rotate = !inNow || (!inNext && (closing || brain.mode === "rotate"));
  // Out of the zone with the shrink on, the storm beats a fight that isn't right there.
  const urgent = !inNow && (storm.stage !== "wait" || storm.damagePerSecond >= 4);

  // Walking to a car: keep at it while the car is still there for it (a fight close by comes first, unless it means to ram).
  if (brain.mode === "car" && !carStillThere(bots, brain, state)) {
    if (brain.car >= 0) brain.carSkipUntil[brain.car] = state.tick + CAR_SKIP_TICKS;
    releaseCar(bots, brain);
    brain.mode = "roam";
  }
  if (brain.mode === "car" && (brain.carPlan === PLAN.ram || !rival || lengthMilli(rival.x - b.x, rival.z - b.z) > 20_000)) {
    if (brain.carPlan === PLAN.ram && (!rival || rival.index !== brain.ramTarget) && brain.ramTarget >= 0 && state.bodies[brain.ramTarget]!.stage === "out") {
      releaseCar(bots, brain);
      brain.mode = "roam";
    } else {
      brain.coverUntil = 0;
      return;
    }
  }
  if (brain.mode === "car") releaseCar(bots, brain);

  brain.swapLoot = -1;
  if (rival && !(urgent && lengthMilli(rival.x - b.x, rival.z - b.z) > 15_000)) {
    const d = lengthMilli(rival.x - b.x, rival.z - b.z);
    const theirs = rival.health + rival.shield;
    const finishing = theirs <= FINISH_HP && hp >= 25;
    const outranged = sawAttack(bots, b, rival, state) && d > effectiveReach(state, b) && gate(brain, state, SALT.retreat, p.decisionPermille);
    // Hurt, it backs off from a rival it can get away from; close up, turning its back only
    // costs it the fight.
    const hurt = hp < p.retreatBelow && !finishing && d >= RETREAT_FROM_MILLI && (theirs > hp || gate(brain, state, SALT.retreat, p.decisionPermille));
    if (!armed || outranged || hurt) {
      brain.mode = "retreat";
      // A gun (unarmed) or heals (hurt) away from the rival first, else cover, else away.
      const heal = hurt || !armed ? pickLoot(brain, state, b, p, null, rival) : null;
      brain.swapLoot = -1;
      if (heal && (armed ? heal.kind === "fizz" || heal.kind === "shield" : heal.kind === "weapon")) {
        if (brain.lootId !== heal.id) brain.plannedTick = -REPLAN_TICKS;
        brain.lootId = heal.id;
        setGoal(brain, heal.x, heal.z, space, true);
        brain.coverUntil = 0;
      } else {
        brain.lootId = -1;
        if (state.tick >= brain.coverUntil) findCover(brain, state, space, b, rival);
      }
    } else if (rival.vehicle < 0 && d >= RAM_FROM_MILLI && d <= RAM_TO_MILLI && hp >= 40 && armed && rivalInOpen(space, state, rival) && gate(brain, state, SALT.ram, p.ramPermille)) {
      const car = pickCar(bots, brain, state, b, null, CAR_RAM_SEEK_MILLI);
      if (car >= 0) startCar(bots, brain, state, space, b, car, PLAN.ram, rival.x, rival.z, rival.index);
      else fightMode(brain, state, space, b, rival, d);
    } else fightMode(brain, state, space, b, rival, d);
  } else if (rotate) {
    brain.mode = "rotate";
    brain.coverUntil = 0;
    const goal = rotateGoal(b, next);
    setGoal(brain, goal.x, goal.z, space);
    const far = lengthMilli(goal.x - b.x, goal.z - b.z);
    if ((far > CAR_ROTATE_MILLI || (!inNow && far > CAR_STORM_MILLI)) && gate(brain, state, SALT.drive, p.drivePermille)) {
      const car = pickCar(bots, brain, state, b, goal, CAR_SEEK_MILLI);
      if (car >= 0) startCar(bots, brain, state, space, b, car, PLAN.rotate, goal.x, goal.z, -1);
    }
  } else {
    brain.coverUntil = 0;
    const item = pickLoot(brain, state, b, p, closing ? next : null, null);
    const noise = primary && hp >= 90 ? hearFight(bots, brain, state, b) : null;
    const huntKeen = noise !== null && gate(brain, state, SALT.hunt, Math.floor((p.aggressionPermille * huntPermille(state)) / 1000));
    const needs = item !== null && (item.kind === "weapon" || item.kind === "ammo" || ((item.kind === "fizz" || item.kind === "shield") && hp < 150));
    if (noise && huntKeen && !needs) {
      brain.mode = "hunt";
      setGoal(brain, noise.x, noise.z, space);
      const far = lengthMilli(noise.x - b.x, noise.z - b.z);
      if (far > CAR_ROTATE_MILLI && gate(brain, state, SALT.drive, p.drivePermille)) {
        const car = pickCar(bots, brain, state, b, noise, CAR_SEEK_MILLI / 2);
        if (car >= 0) startCar(bots, brain, state, space, b, car, PLAN.hunt, noise.x, noise.z, -1);
      }
    } else if (!needs && primary && hp >= 80 && gate(brain, state, SALT.cruise, Math.floor((p.drivePermille * p.aggressionPermille) / 1500)) && cruise(bots, brain, state, space, b, noise, next)) {
      // A car close by: off to the fight it hears, or the coming circle, running down whoever it meets.
    } else if (item) {
      brain.mode = "loot";
      if (brain.lootId !== item.id) brain.plannedTick = -REPLAN_TICKS;
      brain.lootId = item.id;
      setGoal(brain, item.x, item.z, space, true);
    } else {
      // Nothing to do: hold a while, then wander a little (staying in the coming circle).
      if (brain.mode !== "roam") brain.holdUntil = state.tick + holdTicks(brain, state);
      brain.mode = "roam";
      const reached = dist2(b.x, b.z, brain.goalX, brain.goalZ) < 2000 * 2000;
      if (state.tick >= brain.holdUntil && reached) {
        brain.roamSerial += 1;
        const goal = roamGoal(brain, state, b, next);
        setGoal(brain, goal.x, goal.z, space);
        brain.holdUntil = state.tick + holdTicks(brain, state);
      }
    }
  }
}

/** Fight `rival`: to cover while it reloads, or hurt with its shield gone, at range (COVER_FROM_MILLI; the smart call); else stand and trade from where it is. */
function fightMode(brain: BotBrain, state: RoyaleState, space: RoyaleSpace, b: RoyaleBody, rival: RoyaleBody, d: number): void {
  brain.mode = "fight";
  const held = heldWeapon(state, b);
  const reloading = b.reloadTicks > 0 || (held !== null && held.weapon.mag === 0);
  const exposed = b.shield === 0 && b.health < 60;
  if ((reloading || exposed) && d > COVER_FROM_MILLI) {
    if (state.tick >= brain.coverUntil && gate(brain, state, SALT.cover, brain.profile.decisionPermille)) findCover(brain, state, space, b, rival);
  } else brain.coverUntil = 0;
}

/** How keen bots are to go toward gunfire in this storm phase, permille (they third-party more as the circle closes). */
function huntPermille(state: RoyaleState): number {
  return [0, 150, 250, 500, 900, 1000][Math.min(state.storm.phase, 6) - 1]!;
}

/** Whether `rival` has hit b lately (it's the one shooting). */
function sawAttack(bots: RoyaleBots, b: RoyaleBody, rival: RoyaleBody, state: RoyaleState): boolean {
  return bots.sense.hurtBy[b.index] === rival.index && bots.sense.hurtTick[b.index]! >= state.tick - ATTACKER_TICKS;
}

/**
 * The rival to engage: within its engage reach (one backing it off a little past: KEEP_RIVAL;
 * whoever is shooting it, up to ATTACKER_SIGHT), the best scored first: nearest, whoever is
 * shooting it most of all, the rival it already has, and, as the smart call, a weak one (to
 * finish) and one busy with someone else (the third party); a driver last (its car takes the
 * shots). The smart call in the first circles also skips fights it doesn't need (CAUTION_*).
 * Up to SIGHT_CHECKS sight checks, best first.
 */
function chooseRival(bots: RoyaleBots, brain: BotBrain, state: RoyaleState, space: RoyaleSpace, b: RoyaleBody, reach: number, armed: boolean): RoyaleBody | null {
  const r = state.rules;
  const sense = bots.sense;
  const smart = gate(brain, state, SALT.pick, brain.profile.decisionPermille);
  const cautious = smart && state.storm.phase <= CAUTION_TO_PHASE;
  const attacker = sense.hurtTick[b.index]! >= state.tick - ATTACKER_TICKS ? sense.hurtBy[b.index]! : -1;
  const keep = brain.mode === "retreat" ? Math.floor((reach * KEEP_RIVAL_PERMILLE) / 1000) : reach;
  const picks: RoyaleBody[] = [];
  const scores: number[] = [];
  for (const o of state.bodies) {
    if (o === b || o.stage !== "ground") continue;
    // Unarmed (only the pistol, early on), it minds its own business unless shot at.
    if (!armed && o.index !== attacker) continue;
    const dx = o.x - b.x;
    const dz = o.z - b.z;
    const d2 = dx * dx + dz * dz;
    const limit = o.index === attacker ? Math.max(keep, ATTACKER_SIGHT_MILLI) : o.index === brain.target ? keep : reach;
    if (d2 > limit * limit) continue;
    // Early on, the smart call is to pick no fight it doesn't need: only whoever shoots it, a
    // rival close enough to have to deal with, or an easy one (weak, or without a gun).
    if (cautious && o.index !== attacker && o.index !== brain.target && d2 > CAUTION_CLOSE_MILLI * CAUTION_CLOSE_MILLI) {
      if (o.health + o.shield > CAUTION_EASY_HP && hasPrimary(state, o)) continue;
    }
    let score = isqrt(d2);
    if (o.index === attacker) score -= 12_000;
    if (o.index === brain.target) score -= 5000;
    if (smart) {
      score -= (200 - Math.min(200, o.health + o.shield)) * 50;
      if (sense.attackTick[o.index]! >= state.tick - 60 && sense.attackOn[o.index] !== b.index) score -= 8000;
    }
    if (o.vehicle >= 0) score += 8000;
    // Keep the SIGHT_CHECKS best, in order.
    let at = picks.length;
    while (at > 0 && scores[at - 1]! > score) at -= 1;
    if (at >= SIGHT_CHECKS) continue;
    picks.splice(at, 0, o);
    scores.splice(at, 0, score);
    if (picks.length > SIGHT_CHECKS) {
      picks.pop();
      scores.pop();
    }
  }
  for (const o of picks) {
    if (!sightBlock(space, b.x, b.y + r.eyeHeightMilli, b.z, o.x, o.y + r.chestHeightMilli, o.z)) return o;
  }
  return null;
}

/** Whether a rival stands on open ground a car can reach: on its feet, no higher than a step over the ground, not on a deck or a top. */
function rivalInOpen(space: RoyaleSpace, state: RoyaleState, rival: RoyaleBody): boolean {
  if (rival.airborne || rival.swimming || rival.climbing >= 0) return false;
  if (Math.abs(rival.y - standY(space, rival.x, rival.z)) > state.rules.stepUpMilli) return false;
  return footingAt(space, rival.x, rival.z) === FOOTING.land;
}

/**
 * Gunfire it can hear: the nearest body (not itself) that fired in the last HEAR_TICKS within
 * HEAR_MILLI (a sniper twice as far), where it stands now; null for none.
 */
function hearFight(bots: RoyaleBots, brain: BotBrain, state: RoyaleState, b: RoyaleBody): { x: number; z: number } | null {
  const sense = bots.sense;
  let best: RoyaleBody | null = null;
  let bestD = 0;
  for (const o of state.bodies) {
    if (o === b || o.stage !== "ground" || sense.shotTick[o.index]! < state.tick - HEAR_TICKS) continue;
    const hear = sense.shotGun[o.index] === SNIPER ? 2 * HEAR_MILLI : HEAR_MILLI;
    const d2 = dist2(o.x, o.z, b.x, b.z);
    if (d2 > hear * hear || (best && d2 >= bestD)) continue;
    best = o;
    bestD = d2;
  }
  if (!best || !insideStorm(state.storm, best.x, best.z)) return null;
  return { x: best.x, z: best.z };
}

/**
 * A spot out of `threat`'s sight within a short walk: behind a car near it (the car takes the
 * shots), or one of 8 ways at COVER_RINGS (away from the threat first) where the threat's sight
 * to its chest is blocked, with footing and a straight walk there. Up to COVER_SIGHT_CHECKS sight
 * checks; holds COVER_HOLD_TICKS (none found: it doesn't look again till then).
 */
function findCover(brain: BotBrain, state: RoyaleState, space: RoyaleSpace, b: RoyaleBody, threat: RoyaleBody): void {
  const r = state.rules;
  brain.coverUntil = state.tick + COVER_HOLD_TICKS;
  brain.coverFound = false;
  const ax = b.x - threat.x;
  const az = b.z - threat.z;
  const al = Math.max(1, lengthMilli(ax, az));
  // Behind a car (not the threat's), its far side from the threat.
  for (const car of state.vehicles) {
    if (car.driver === threat.index) continue;
    const s = vehicleShape(r, car);
    const cd2 = dist2(s.x, s.z, b.x, b.z);
    if (cd2 > 12_000 * 12_000 || dist2(s.x, s.z, threat.x, threat.z) < 6000 * 6000) continue;
    const ox = s.x - threat.x;
    const oz = s.z - threat.z;
    const ol = Math.max(1, lengthMilli(ox, oz));
    const out = s.radius + r.bodyRadiusMilli + 700;
    const x = s.x + Math.trunc((ox * out) / ol);
    const z = s.z + Math.trunc((oz * out) / ol);
    if (footingAt(space, x, z) === FOOTING.none || !walkSegment(space, b.x, b.z, x, z)) continue;
    brain.coverX = x;
    brain.coverZ = z;
    brain.coverFound = true;
    return;
  }
  // Around it: the 8 ways, ordered away from the threat first, near ring first.
  const ways: number[] = [];
  for (let k = 0; k < 8; k += 1) ways.push(k);
  const dirs = ways.map((k) => headingVector(k * 512));
  ways.sort((p, q) => dirs[q]![0] * ax + dirs[q]![1] * az - (dirs[p]![0] * ax + dirs[p]![1] * az) || p - q);
  let checks = 0;
  for (const ring of COVER_RINGS_MILLI) {
    for (const k of ways) {
      const [hx, hz] = dirs[k]!;
      // Never toward the threat.
      if ((hx * ax + hz * az) / al < -2048) continue;
      const x = b.x + Math.trunc((hx * ring) / 4096);
      const z = b.z + Math.trunc((hz * ring) / 4096);
      if (footingAt(space, x, z) === FOOTING.none) continue;
      if (checks >= COVER_SIGHT_CHECKS) return;
      checks += 1;
      const y = standY(space, x, z);
      if (!sightBlock(space, threat.x, threat.y + r.eyeHeightMilli, threat.z, x, y + r.chestHeightMilli, z)) continue;
      if (!walkSegment(space, b.x, b.z, x, z)) continue;
      brain.coverX = x;
      brain.coverZ = z;
      brain.coverFound = true;
      return;
    }
  }
}

/** Watches the cars: one driven at it fast, about to reach it, and the bot (if it notices: dodgePermille, half that mid-fight with someone else) steps off its line. */
function watchCars(brain: BotBrain, state: RoyaleState, b: RoyaleBody): void {
  if (state.tick < brain.dodgeUntil || b.airborne) return;
  const r = state.rules;
  for (const car of state.vehicles) {
    if (car.driver === null || car.driver === b.index || car.wreckedTick !== null) continue;
    const speed = Math.abs(car.speed);
    if (speed < DODGE_SPEED) continue;
    const rx = b.x - car.x;
    const rz = b.z - car.z;
    if (Math.abs(rx) > 30_000 || Math.abs(rz) > 30_000) continue;
    const [hx, hz] = headingVector(car.heading);
    const dir = car.speed > 0 ? 1 : -1;
    const along = Math.trunc(((rx * hx + rz * hz) * dir) / 4096);
    if (along <= 0) continue;
    const spec = vehicleSpec(r, car.kind);
    const across = Math.trunc((rx * hz - rz * hx) / 4096);
    if (Math.abs(across) > spec.radiusMilli + r.bodyRadiusMilli + DODGE_SIDE_MILLI) continue;
    const ticks = Math.floor(Math.max(0, along - spec.spineMilli - spec.radiusMilli) / speed);
    // Busy in a gunfight with someone else, it's half as likely to see the car coming.
    const busy = brain.mode === "fight" && brain.target >= 0 && brain.target !== car.driver;
    if (ticks > DODGE_TICKS || !gate(brain, state, SALT.dodge + car.id, busy ? brain.profile.dodgePermille >> 1 : brain.profile.dodgePermille)) continue;
    // Off its line, on the side it's already on (a seeded side dead ahead).
    const side = across > 0 ? 1 : across < 0 ? -1 : royaleRoll(state.seed, state.tick, brain.index, SALT.dodge) % 2 === 0 ? 1 : -1;
    [brain.dodgeX, brain.dodgeZ] = stickToward(hz * side, -hx * side);
    brain.dodgeUntil = state.tick + 18;
    brain.dodgeIn = ticks;
    return;
  }
}

/** A seeded 3 to 8 s hold before the next wander. */
function holdTicks(brain: BotBrain, state: RoyaleState): number {
  return 90 + (royaleRoll(state.seed, state.tick, brain.index, SALT.hold) % 150);
}

/** Where a bot outside the coming circle heads: ROTATE_DEPTH_PERMILLE of the radius from the centre, on its own side. */
function rotateGoal(b: { x: number; z: number }, next: { x: number; z: number; radius: number }): { x: number; z: number } {
  const depth = Math.floor((next.radius * ROTATE_DEPTH_PERMILLE) / 1000);
  const dx = b.x - next.x;
  const dz = b.z - next.z;
  const d = lengthMilli(dx, dz);
  if (d <= depth || d === 0) return { x: next.x, z: next.z };
  return { x: next.x + Math.floor((dx * depth) / d), z: next.z + Math.floor((dz * depth) / d) };
}

/** A seeded wander point within ROAM_MILLI of the bot, inside the coming circle (else the rotate goal). */
function roamGoal(brain: BotBrain, state: RoyaleState, b: RoyaleBody, next: { x: number; z: number; radius: number }): { x: number; z: number } {
  const inner = Math.floor((next.radius * 800) / 1000);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const dx = (royaleRoll(state.seed, brain.index, brain.roamSerial, attempt, SALT.roam) % (2 * ROAM_MILLI + 1)) - ROAM_MILLI;
    const dz = (royaleRoll(state.seed, brain.index, brain.roamSerial, attempt, SALT.roamZ) % (2 * ROAM_MILLI + 1)) - ROAM_MILLI;
    if (dx * dx + dz * dz > ROAM_MILLI * ROAM_MILLI) continue;
    if (dist2(b.x + dx, b.z + dz, next.x, next.z) >= inner * inner) continue;
    return { x: b.x + dx, z: b.z + dz };
  }
  return rotateGoal(b, next);
}

/* ------------------------------------------------------------------ loot */

/**
 * What a gun class is worth close up (under 8 m), at mid range (where most fights are) and far
 * off (WEAPON_CLASSES order); a rarity adds a tenth a tier.
 */
const CLOSE_VALUE = [4, 9, 6, 10, 0];
const MID_VALUE = [4, 6, 10, 1, 3];
const LONG_VALUE = [1, 1, 6, 0, 10];

/** A loadout's worth: its best gun close up, twice its best at mid range, and its best far off (one gun can be more than one), by class and rarity; guns with no rounds count for nothing. */
function loadoutValue(guns: readonly (RoyaleWeapon | null)[], rounds: readonly number[]): number {
  let close = 0;
  let mid = 0;
  let long = 0;
  guns.forEach((w, i) => {
    if (!w || rounds[i]! <= 0) return;
    close = Math.max(close, CLOSE_VALUE[w.gun]! * (10 + w.tier));
    mid = Math.max(mid, MID_VALUE[w.gun]! * (10 + w.tier));
    long = Math.max(long, LONG_VALUE[w.gun]! * (10 + w.tier));
  });
  return close + 2 * mid + long;
}

/**
 * What taking floor gun `item` does for a body's loadout: the gain (loadoutValue after less
 * before), the primary slot it goes into, and whether walking over it takes it (wantsLoot: an
 * empty slot, or a rarer one of a class it carries) or it needs the use button (a swap: the bot
 * picks the slot that leaves the best pair).
 */
function weaponGain(state: RoyaleState, b: RoyaleBody, item: RoyaleLoot): { gain: number; slot: number; auto: boolean } {
  const guns = b.weapons.slice();
  const rounds = guns.map((w) => (w ? roundsFor(state, b, w) : 0));
  const before = loadoutValue(guns, rounds);
  const spec = weaponRules(state.rules, item.gun);
  const floor: RoyaleWeapon = { gun: item.gun, tier: item.tier, mag: Math.min(item.amount, spec.magazine) };
  const floorRounds = item.amount + (b.ammo[spec.ammo] ?? 0);
  const valueWith = (slot: number): number => {
    const g = guns.slice();
    const n = rounds.slice();
    g[slot] = floor;
    n[slot] = floorRounds;
    return loadoutValue(g, n);
  };
  if (wantsLoot(state, b, item)) {
    let slot = -1;
    for (let i = 0; i < SIDEARM_SLOT && slot < 0; i += 1) if (b.weapons[i]?.gun === item.gun) slot = i;
    for (let i = 0; i < SIDEARM_SLOT && slot < 0; i += 1) if (!b.weapons[i]) slot = i;
    return { gain: slot < 0 ? 0 : valueWith(slot) - before, slot, auto: true };
  }
  let best = 0;
  let bestSlot = -1;
  for (let i = 0; i < SIDEARM_SLOT; i += 1) {
    const gain = valueWith(i) - before;
    if (gain > best) {
      best = gain;
      bestSlot = i;
    }
  }
  return { gain: best, slot: bestSlot, auto: false };
}

/**
 * The loot worth walking to (`within`: inside the coming circle; `threat`: not past it): the
 * best of distance less what it's worth, its worth by kind: a gun by what it does for the
 * loadout (a lot with no primary at all), ammo for a gun it carries by how short it is, shields
 * and fizz by how much it lacks, an ability charge a little. Ammo for guns it doesn't carry it
 * leaves. A gun it would have to swap in (the use button) is marked in swapLoot / swapSlot.
 */
function pickLoot(brain: BotBrain, state: RoyaleState, b: RoyaleBody, profile: BotProfile, within: { x: number; z: number; radius: number } | null, threat: RoyaleBody | null): RoyaleLoot | null {
  const r = state.rules;
  const reach2 = profile.lootRadiusMilli * profile.lootRadiusMilli;
  const noPrimary = !b.weapons[0] && !b.weapons[1];
  const threatD2 = threat ? dist2(b.x, b.z, threat.x, threat.z) : 0;
  let best: RoyaleLoot | null = null;
  let bestScore = 0;
  let bestSwap = -1;
  for (const item of state.loot) {
    const d2 = dist2(item.x, item.z, b.x, b.z);
    if (d2 > reach2 || brain.skipLoot.includes(item.id)) continue;
    let bonus = 0;
    let swap = -1;
    switch (item.kind) {
      case "weapon": {
        if (item.gun < 0) continue;
        const g = weaponGain(state, b, item);
        if (g.gain <= 0) continue;
        bonus = noPrimary ? 24_000 : Math.min(16_000, 4000 + g.gain * 200);
        if (!g.auto) swap = g.slot;
        break;
      }
      case "ammo": {
        if (!wantsLoot(state, b, item)) continue;
        let magazine = 0;
        for (const w of b.weapons) {
          if (!w) continue;
          const spec = weaponRules(r, w.gun);
          if (spec.ammo === item.tier) magazine = Math.max(magazine, spec.magazine);
        }
        if (magazine === 0) continue;
        const mags = Math.floor(b.ammo[item.tier]! / magazine);
        bonus = mags < 1 ? 14_000 : mags < 2 ? 8000 : mags < 4 ? 2000 : -6000;
        break;
      }
      case "shield":
        if (!wantsLoot(state, b, item)) continue;
        bonus = 2000 + (r.maxShield - b.shield) * 70;
        break;
      case "fizz":
        if (!wantsLoot(state, b, item)) continue;
        bonus = 2000 + (r.maxHealth - b.health) * 90;
        break;
      default:
        if (!wantsLoot(state, b, item)) continue;
        bonus = b.charges[item.kind] === 0 ? 4000 : 1000;
    }
    if (!insideStorm(state.storm, item.x, item.z) || lootUnderCar(state, item)) continue;
    if (within && dist2(item.x, item.z, within.x, within.z) >= within.radius * within.radius) continue;
    // Backing off: nothing nearer the threat than it is now.
    if (threat && dist2(item.x, item.z, threat.x, threat.z) < threatD2) continue;
    const score = isqrt(d2) - bonus;
    if (!best || score < bestScore) {
      best = item;
      bestScore = score;
      bestSwap = swap;
    }
  }
  if (best && bestSwap >= 0) {
    brain.swapLoot = best.id;
    brain.swapSlot = bestSwap;
  }
  return best;
}

/**
 * Heads for (x, z) through its nav cell. `exact` keeps the point itself as the last step (loot
 * lies where it lies); otherwise the goal snaps to the cell's waypoint, which a body can always
 * stand on (a wander point on a slope's steep side would be unreachable).
 */
function setGoal(brain: BotBrain, x: number, z: number, space: RoyaleSpace, exact = false): void {
  const cell = nearestNavCell(space, x, z);
  if (cell !== brain.goalCell) {
    brain.plannedTick = -REPLAN_TICKS;
    brain.stuckCount = 0;
  }
  brain.goalX = exact ? x : space.wpX[cell]!;
  brain.goalZ = exact ? z : space.wpZ[cell]!;
  brain.goalCell = cell;
}

/* ------------------------------------------------------------------ moving */

/** The stick for this tick: dodge a car, fight (hold a distance, push, strafe, take cover), back off, or follow the path to the goal. */
function moveFor(bots: RoyaleBots, brain: BotBrain, state: RoyaleState, space: RoyaleSpace, b: RoyaleBody, fire: boolean): [number, number] {
  if (state.tick < brain.dodgeUntil) return [brain.dodgeX, brain.dodgeZ];
  const rival = brain.target >= 0 ? state.bodies[brain.target]! : null;
  const live = rival !== null && rival.stage === "ground" ? rival : null;
  if (brain.mode === "fight" && live) return fightMove(bots, brain, state, b, live, fire);
  if (brain.mode === "retreat") {
    if (brain.lootId >= 0) return followPath(brain, state, space, b);
    if (state.tick < brain.coverUntil && brain.coverFound) return toward(b, brain.coverX, brain.coverZ);
    if (live) {
      // Away from the rival, leaning toward the coming circle.
      const next = nextStormCircle(state.storm);
      const ax = b.x - live.x;
      const az = b.z - live.z;
      const al = Math.max(1, lengthMilli(ax, az));
      const zx = next.x - b.x;
      const zz = next.z - b.z;
      const zl = Math.max(1, lengthMilli(zx, zz));
      return stickToward(Math.floor((ax * 1000) / al) + Math.floor((zx * 500) / zl), Math.floor((az * 1000) / al) + Math.floor((zz * 500) / zl));
    }
    return [0, 0];
  }
  if (brain.mode === "fight") return [0, 0];
  if (brain.mode === "roam" && state.tick < brain.holdUntil) return [0, 0];
  return followPath(brain, state, space, b);
}

/** Straight at (x, z), stopping within 600 mm. */
function toward(b: RoyaleBody, x: number, z: number): [number, number] {
  const dx = x - b.x;
  const dz = z - b.z;
  if (dx * dx + dz * dz < 600 * 600) return [0, 0];
  return stickToward(dx, dz);
}

/**
 * In a fight: to cover while it reloads (fightMode); scoped in with the sniper, still; else it
 * holds its gun's distance (HOLD_MILLI, within its engage reach): it pushes in on a rival it can
 * finish, with a shotgun or an SMG on a rival shooting it or from phase 3 (Hard from 2), and from
 * the late circles with anything, weaving as it comes; backs off from one too close; and in the band stands still for a
 * shot at range (the smart call) or strafes.
 */
function fightMove(bots: RoyaleBots, brain: BotBrain, state: RoyaleState, b: RoyaleBody, rival: RoyaleBody, fire: boolean): [number, number] {
  const p = brain.profile;
  const held = heldWeapon(state, b);
  const gun = held?.weapon.gun ?? -1;
  if (b.aimTicks > 0 && gun === SNIPER) return [0, 0];
  if (state.tick < brain.coverUntil && brain.coverFound) return toward(b, brain.coverX, brain.coverZ);
  const hold = Math.min(Math.floor((engageReach(state, b, p) * FIGHT_HOLD_PERMILLE) / 1000), HOLD_MILLI[gun] ?? Number.POSITIVE_INFINITY);
  const dx = rival.x - b.x;
  const dz = rival.z - b.z;
  const d = lengthMilli(dx, dz);
  const finishing = rival.health + rival.shield <= FINISH_HP;
  // Early on it lets a rival go rather than chase it down (the circles bring them back together).
  const phase = state.storm.phase;
  const closeGun = gun === SHOTGUN || gun === SMG;
  const shotAt = bots.sense.hurtBy[b.index] === rival.index && bots.sense.hurtTick[b.index]! >= state.tick - ATTACKER_TICKS;
  const push = finishing || phase >= CHASE_FROM_PHASE || (closeGun && (shotAt || phase >= 3 || (phase >= 2 && p.aggressionPermille >= 1000)));
  if (d > hold + FIGHT_BAND_MILLI && push) return stickToward(dx * 3 - dz * brain.strafe, dz * 3 + dx * brain.strafe);
  if (d < hold - FIGHT_BAND_MILLI && gun !== SHOTGUN) return stickToward(-dx, -dz);
  if (fire && d > STEADY_FROM_MILLI && gate(brain, state, SALT.steady, p.decisionPermille)) return [0, 0];
  return stickToward(-dz * brain.strafe, dx * brain.strafe);
}

/** Steers along the A* path to the goal (re-planned every REPLAN_TICKS), then straight at the goal. */
function followPath(brain: BotBrain, state: RoyaleState, space: RoyaleSpace, b: RoyaleBody): [number, number] {
  if (state.tick - brain.plannedTick >= REPLAN_TICKS) {
    brain.plannedTick = state.tick;
    const from = nearestNavCell(space, b.x, b.z);
    const path = findPath(space, from, brain.goalCell);
    if (path === null) {
      // Out of reach: give up on that loot (it picks another next look); otherwise head straight there.
      if ((brain.mode === "loot" || brain.mode === "retreat") && brain.lootId >= 0) {
        brain.skipLoot.push(brain.lootId);
        brain.lootId = -1;
      }
      brain.path = [];
    } else brain.path = path;
    brain.pathAt = 0;
  }
  while (brain.pathAt < brain.path.length) {
    const cell = brain.path[brain.pathAt]!;
    const wx = space.wpX[cell]!;
    const wz = space.wpZ[cell]!;
    // A waypoint under a car counts as reached from beside the car.
    const under = carOver(state, wx, wz, b.y);
    const reach = WAYPOINT_REACH_MILLI + (under ? carCover(state, under) + under.spine : 0);
    if (dist2(wx, wz, b.x, b.z) > reach * reach) break;
    brain.pathAt += 1;
  }
  let tx = brain.goalX;
  let tz = brain.goalZ;
  if (brain.pathAt < brain.path.length) {
    const cell = brain.path[brain.pathAt]!;
    tx = space.wpX[cell]!;
    tz = space.wpZ[cell]!;
  }
  // Heading for a point under a car: make for the car's rim on this side instead (it walks round it).
  const car = carOver(state, tx, tz, b.y);
  if (car) {
    const cover = carCover(state, car);
    const [sx, sz] = spineNearest(car, b.x, b.z);
    const ox = b.x - sx;
    const oz = b.z - sz;
    const o = Math.max(1, lengthMilli(ox, oz));
    tx = sx + Math.trunc((ox * cover) / o);
    tz = sz + Math.trunc((oz * cover) / o);
  }
  const dx = tx - b.x;
  const dz = tz - b.z;
  if (dx * dx + dz * dz < 250 * 250) return [0, 0];
  return stickToward(dx, dz);
}

/** How far from a car's spine a bot keeps a point it heads for: just past where it touches the car, mm. */
function carCover(state: RoyaleState, car: VehicleShape): number {
  return car.radius + state.rules.bodyRadiusMilli + CAR_COVER_SLACK_MILLI;
}

/** The car (driven, empty or wrecked; its shape) whose cover holds (x, z) for a body at height y, or null. */
function carOver(state: RoyaleState, x: number, z: number, y: number): VehicleShape | null {
  for (const v of state.vehicles) {
    const car = vehicleShape(state.rules, v);
    if (Math.abs(car.y - y) >= car.height) continue;
    const cover = carCover(state, car);
    if (spineDistance2(car, x, z) < cover * cover) return car;
  }
  return null;
}

/** Whether loot lies too far under a car to pick up from beside it. */
function lootUnderCar(state: RoyaleState, item: RoyaleLoot): boolean {
  const r = state.rules;
  return state.vehicles.some((v) => {
    const car = vehicleShape(r, v);
    const reach = car.radius + r.bodyRadiusMilli - r.pickupRadiusMilli + CAR_COVER_SLACK_MILLI;
    return Math.abs(car.y - item.y) < car.height && spineDistance2(car, item.x, item.z) < reach * reach;
  });
}

/* ------------------------------------------------------------------ cars */

/**
 * The car to take: the nearest within `seek` that nobody drives, isn't wrecked or badly hurt
 * (CAR_HEALTHY_PERMILLE), isn't claimed by another bot or given up on, on its level; for a drive
 * to `goal`, not one that lies the wrong way. -1 for none.
 */
function pickCar(bots: RoyaleBots, brain: BotBrain, state: RoyaleState, b: RoyaleBody, goal: { x: number; z: number } | null, seek: number): number {
  const r = state.rules;
  const sense = bots.sense;
  let best = -1;
  let bestD = 0;
  for (const car of state.vehicles) {
    if (car.driver !== null || car.wreckedTick !== null || brain.carSkipUntil[car.id]! > state.tick) continue;
    if (sense.claim[car.id] !== -1 && sense.claim[car.id] !== brain.index && sense.claimUntil[car.id]! > state.tick) continue;
    if (car.health * 1000 < vehicleSpec(r, car.kind).health * CAR_HEALTHY_PERMILLE || Math.abs(car.y - b.y) > 3000) continue;
    const d = lengthMilli(car.x - b.x, car.z - b.z);
    if (d > seek) continue;
    if (goal && lengthMilli(goal.x - car.x, goal.z - car.z) > lengthMilli(goal.x - b.x, goal.z - b.z) + 10_000) continue;
    if (best < 0 || d < bestD) {
      best = car.id;
      bestD = d;
    }
  }
  return best;
}

/** Heads for car `car` (claiming it) to drive to (gx, gz), or to run `ram` down: walks to its rim on this side. A drive with no route there is given up at once. */
function startCar(bots: RoyaleBots, brain: BotBrain, state: RoyaleState, space: RoyaleSpace, b: RoyaleBody, car: number, plan: CarPlan, gx: number, gz: number, ram: number): void {
  const v = state.vehicles[car]!;
  if (plan !== PLAN.ram) {
    const nav = carNav(space);
    if (findCarPath(nav, nearestCarCell(nav, v.x, v.z), nearestCarCell(nav, gx, gz)) === null) {
      brain.carSkipUntil[car] = state.tick + CAR_SKIP_TICKS;
      return;
    }
  }
  releaseCar(bots, brain);
  brain.mode = "car";
  brain.car = car;
  brain.carPlan = plan;
  brain.carSince = state.tick;
  brain.carGoalX = gx;
  brain.carGoalZ = gz;
  brain.ramTarget = ram;
  brain.bailSince = -1;
  brain.drive = freshDrive();
  brain.coverUntil = 0;
  bots.sense.claim[car] = brain.index;
  bots.sense.claimUntil[car] = state.tick + CAR_CLAIM_TICKS;
  const s = vehicleShape(state.rules, v);
  const [sx, sz] = spineNearest(s, b.x, b.z);
  const ox = b.x - sx;
  const oz = b.z - sz;
  const o = Math.max(1, lengthMilli(ox, oz));
  const out = s.radius + 600;
  setGoal(brain, sx + Math.trunc((ox * out) / o), sz + Math.trunc((oz * out) / o), space, true);
}

/** Takes a car within CAR_CRUISE_MILLI for a drive to the gunfire it hears (else the coming circle's middle), if that's a drive worth taking. */
function cruise(bots: RoyaleBots, brain: BotBrain, state: RoyaleState, space: RoyaleSpace, b: RoyaleBody, noise: { x: number; z: number } | null, next: { x: number; z: number; radius: number }): boolean {
  const goal = noise ?? rotateGoal(b, { x: next.x, z: next.z, radius: Math.floor(next.radius / 2) });
  if (lengthMilli(goal.x - b.x, goal.z - b.z) < CAR_CRUISE_TRIP_MILLI) return false;
  const car = pickCar(bots, brain, state, b, null, CAR_CRUISE_MILLI);
  if (car < 0) return false;
  startCar(bots, brain, state, space, b, car, PLAN.hunt, goal.x, goal.z, -1);
  return brain.mode === "car";
}

/** Whether the car it's walking to is still there for it: nobody else in it, not wrecked, not too long a walk. */
function carStillThere(bots: RoyaleBots, brain: BotBrain, state: RoyaleState): boolean {
  const car = brain.car >= 0 ? state.vehicles[brain.car] : undefined;
  if (!car || car.wreckedTick !== null || car.driver !== null || state.tick - brain.carSince > CAR_WALK_TICKS) return false;
  return bots.sense.claim[car.id] === brain.index;
}

/** Drops its claim on a car and its plan. */
function releaseCar(bots: RoyaleBots, brain: BotBrain): void {
  if (brain.car >= 0 && bots.sense.claim[brain.car] === brain.index) bots.sense.claim[brain.car] = -1;
  brain.car = -1;
  brain.carPlan = PLAN.none;
  brain.ramTarget = -1;
  brain.bailSince = -1;
}

/**
 * At the wheel: on its looks round, driveThink (where to, whom to run down, when to get out);
 * every tick the throttle and steer for that (bot-cars.ts), backing up when stuck. Getting out,
 * it brakes first, then presses use.
 */
function driverInput(bots: RoyaleBots, brain: BotBrain, state: RoyaleState, space: RoyaleSpace, b: RoyaleBody, thinkNow: boolean): RoyaleInput {
  const car = state.vehicles[b.vehicle]!;
  if (brain.mode !== "drive" || brain.car !== car.id) {
    if (brain.car !== car.id) {
      releaseCar(bots, brain);
      brain.car = car.id;
      brain.carPlan = PLAN.rotate;
      const goal = rotateGoal(b, nextStormCircle(state.storm));
      brain.carGoalX = goal.x;
      brain.carGoalZ = goal.z;
    }
    brain.mode = "drive";
    brain.drive = freshDrive();
    brain.bailSince = -1;
    brain.carSince = state.tick;
    brain.driveBest = Number.MAX_SAFE_INTEGER;
    brain.driveBestTick = state.tick;
    brain.driveAnchorX = car.x;
    brain.driveAnchorZ = car.z;
    brain.driveAnchorTick = state.tick;
    brain.preySeen = state.tick;
    brain.target = -1;
    brain.coverUntil = 0;
    brain.dodgeUntil = 0;
    bots.sense.claim[car.id] = brain.index;
    bots.sense.claimUntil[car.id] = state.tick + CAR_CLAIM_TICKS;
  }
  if (thinkNow && brain.bailSince < 0) driveThink(bots, brain, state, space, b, car);
  const aim = b.aim;
  if (brain.bailSince >= 0) {
    if (Math.abs(car.speed) > BAIL_SPEED) return { moveX: 0, moveZ: car.speed > 0 ? -MOVE_MAX : MOVE_MAX, aim, buttons: 0 };
    if (state.tick - brain.bailSince > BAIL_TICKS) {
      // No room to get out here: drive on a little and try again.
      brain.bailSince = -1;
      brain.carPlan = PLAN.rotate;
      brain.drive.fails = 0;
    }
    return { moveX: 0, moveZ: 0, aim, buttons: (b.lastButtons & ROYALE_USE_BUTTON) === 0 ? ROYALE_USE_BUTTON : 0 };
  }
  let steer: number;
  let throttle: number;
  const prey = brain.ramTarget >= 0 ? state.bodies[brain.ramTarget]! : null;
  if (brain.carPlan === PLAN.ram && prey && prey.stage === "ground" && state.tick - bots.sense.ramTick[b.index]! < RAM_BACK_TICKS) {
    // Just hit it: back off for another run.
    steer = 0;
    throttle = -MOVE_MAX;
  } else if (brain.carPlan === PLAN.ram && prey && prey.stage === "ground") {
    // Run it down, leading it by where it's going.
    const d = lengthMilli(prey.x - car.x, prey.z - car.z);
    const lead = Math.min(20, Math.floor(d / Math.max(200, Math.abs(car.speed))));
    [steer, throttle] = driveToward(state, space, car, prey.x + bots.sense.vx[prey.index]! * lead, prey.z + bots.sense.vz[prey.index]! * lead, false, true);
  } else {
    [steer, throttle] = followRoute(brain.drive, state, space, carNav(space), car, brain.carGoalX, brain.carGoalZ, true);
  }
  [steer, throttle] = unstick(brain.drive, car, steer, throttle);
  return { moveX: steer, moveZ: throttle, aim, buttons: 0 };
}

/** Starts getting out of the car. */
function bail(brain: BotBrain, state: RoyaleState): void {
  brain.bailSince = state.tick;
}

/**
 * At the wheel, on a look round: gets out when the car is badly hurt (CAR_BAIL_PERMILLE), stuck
 * for good or has no route, or at the end of its drive; runs down a rival on foot in the open
 * ahead of it (PREY_MILLI; Medium only within RAM_CONE of its nose), and gets out to fight one
 * that takes cover close by, or drives on when it's far.
 */
function driveThink(bots: RoyaleBots, brain: BotBrain, state: RoyaleState, space: RoyaleSpace, b: RoyaleBody, car: (typeof state.vehicles)[number]): void {
  const r = state.rules;
  const p = brain.profile;
  const spec = vehicleSpec(r, car.kind);
  if (car.health * 1000 < spec.health * CAR_BAIL_PERMILLE || brain.drive.fails >= DRIVE_FAILS || brain.drive.lost) return bail(brain, state);
  const next = nextStormCircle(state.storm);
  if (brain.carPlan === PLAN.ram) {
    const t = brain.ramTarget >= 0 ? state.bodies[brain.ramTarget]! : null;
    const live = t !== null && t.stage === "ground" && t.vehicle < 0;
    if (!live || state.tick - brain.carSince > RAM_GIVE_UP_TICKS) {
      brain.carPlan = PLAN.rotate;
      brain.ramTarget = -1;
    } else {
      const d = lengthMilli(t.x - car.x, t.z - car.z);
      const rammed = state.tick - bots.sense.ramTick[b.index]! < RAM_AGAIN_TICKS;
      if (rammed) brain.carSince = Math.max(brain.carSince, state.tick - RAM_GIVE_UP_TICKS / 2);
      // Alongside it, too close to turn onto it (and not backing off for another run): out, and fight it on foot.
      if (!rammed && d < RAM_CLOSE_MILLI && Math.abs(car.speed) < 250 && Math.abs(headingDelta(car.heading, headingToward(t.x - car.x, t.z - car.z))) > RAM_CLOSE_CONE) return bail(brain, state);
      const seen = !sightBlock(space, car.x, car.y + r.eyeHeightMilli, car.z, t.x, t.y + r.chestHeightMilli, t.z);
      if (seen && rivalInOpen(space, state, t) && (d <= 6000 || carLineClear(space, car.x, car.z, t.x, t.z))) brain.preySeen = state.tick;
      else if (state.tick - brain.preySeen > PREY_LOST_TICKS) {
        // It took cover (or got where a car can't): out to fight it close by, else drive on.
        if (d < RAM_BAIL_MILLI) return bail(brain, state);
        brain.carPlan = PLAN.rotate;
        brain.ramTarget = -1;
      }
    }
  }
  // Going nowhere: wedged (it hasn't moved DRIVE_WEDGE_MILLI in DRIVE_WEDGE_TICKS), or circling (no
  // nearer its goal in DRIVE_STALL_TICKS: a route round something can lead away for a while).
  if (dist2(car.x, car.z, brain.driveAnchorX, brain.driveAnchorZ) > DRIVE_WEDGE_MILLI * DRIVE_WEDGE_MILLI) {
    brain.driveAnchorX = car.x;
    brain.driveAnchorZ = car.z;
    brain.driveAnchorTick = state.tick;
  } else if (state.tick - brain.driveAnchorTick > DRIVE_WEDGE_TICKS) return bail(brain, state);
  const to = brain.carPlan === PLAN.ram && brain.ramTarget >= 0 ? state.bodies[brain.ramTarget]! : { x: brain.carGoalX, z: brain.carGoalZ };
  const left = lengthMilli(to.x - car.x, to.z - car.z);
  if (left + DRIVE_PROGRESS_MILLI < brain.driveBest) {
    brain.driveBest = left;
    brain.driveBestTick = state.tick;
  } else if (state.tick - brain.driveBestTick > DRIVE_STALL_TICKS && brain.carPlan !== PLAN.ram) return bail(brain, state);
  if (brain.carPlan !== PLAN.ram) {
    const prey = findPrey(bots, brain, state, space, car);
    const weak = prey !== null && prey.health + prey.shield <= RAM_FINISH_HP && p.ramPermille >= 500;
    if (prey && (weak || gate(brain, state, SALT.ram + prey.index, p.ramPermille))) {
      brain.carPlan = PLAN.ram;
      brain.ramTarget = prey.index;
      brain.carSince = state.tick;
      brain.preySeen = state.tick;
      return;
    }
    if (brain.carPlan === PLAN.rotate) {
      const goal = rotateGoal(b, next);
      if (goal.x !== brain.carGoalX || goal.z !== brain.carGoalZ) {
        brain.carGoalX = goal.x;
        brain.carGoalZ = goal.z;
        brain.driveBest = Number.MAX_SAFE_INTEGER;
        brain.driveBestTick = state.tick;
      }
    }
    if (dist2(car.x, car.z, brain.carGoalX, brain.carGoalZ) < CAR_ARRIVE_MILLI * CAR_ARRIVE_MILLI) {
      // Cruising in a sound car: on to the next gunfire, or somewhere else in the coming circle.
      if (brain.carPlan === PLAN.hunt && state.tick - brain.carSince < CRUISE_TICKS && car.health * 2 > spec.health) {
        const goal = hearFight(bots, brain, state, b) ?? patrolPoint(brain, state, car, next);
        if (dist2(goal.x, goal.z, car.x, car.z) > CAR_CRUISE_TRIP_MILLI * CAR_CRUISE_TRIP_MILLI) {
          brain.carGoalX = goal.x;
          brain.carGoalZ = goal.z;
          brain.driveBest = Number.MAX_SAFE_INTEGER;
          brain.driveBestTick = state.tick;
          return;
        }
      }
      return bail(brain, state);
    }
  }
}

/** A seeded point in the coming circle's inner half for a cruise to head for next (a few tries for one at least CAR_CRUISE_TRIP_MILLI off). */
function patrolPoint(brain: BotBrain, state: RoyaleState, car: { x: number; z: number }, next: { x: number; z: number; radius: number }): { x: number; z: number } {
  const half = Math.max(1, Math.floor(next.radius / 2));
  let best = { x: next.x, z: next.z };
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const x = next.x + (royaleRoll(state.seed, state.tick, brain.index, attempt, SALT.cruise) % (2 * half + 1)) - half;
    const z = next.z + (royaleRoll(state.seed, state.tick, brain.index, attempt, SALT.roamZ) % (2 * half + 1)) - half;
    best = { x, z };
    if (dist2(x, z, car.x, car.z) > CAR_CRUISE_TRIP_MILLI * CAR_CRUISE_TRIP_MILLI) break;
  }
  return best;
}

/** A rival on foot in the open within PREY_MILLI, ahead of the car (Hard anywhere it can turn to), in sight, on a straight run of car ground; the weakest, then one busy with someone else, then the nearest. */
function findPrey(bots: RoyaleBots, brain: BotBrain, state: RoyaleState, space: RoyaleSpace, car: (typeof state.vehicles)[number]): RoyaleBody | null {
  const r = state.rules;
  const sense = bots.sense;
  const wide = brain.profile.ramPermille >= 700;
  let best: RoyaleBody | null = null;
  let bestScore = 0;
  for (const o of state.bodies) {
    if (o.index === brain.index || o.stage !== "ground" || o.vehicle >= 0) continue;
    const d2 = dist2(o.x, o.z, car.x, car.z);
    if (d2 > PREY_MILLI * PREY_MILLI) continue;
    // The weak first (a ram can finish them), then one busy shooting someone else, then the near.
    const busy = sense.attackTick[o.index]! >= state.tick - 60 && sense.attackOn[o.index] !== brain.index;
    const score = isqrt(d2) - (200 - Math.min(200, o.health + o.shield)) * 150 - (busy ? 10_000 : 0);
    if (best && score >= bestScore) continue;
    if (!wide && Math.abs(headingDelta(car.heading, headingToward(o.x - car.x, o.z - car.z))) > RAM_CONE) continue;
    best = o;
    bestScore = score;
  }
  if (!best || !rivalInOpen(space, state, best)) return null;
  if (sightBlock(space, car.x, car.y + r.eyeHeightMilli, car.z, best.x, best.y + r.chestHeightMilli, best.z)) return null;
  return carLineClear(space, car.x, car.z, best.x, best.z) ? best : null;
}
