/**
 * The Royale: the match rules (docs/ROYALE.md, "The match"). Every tunable of the
 * royale sim lives here, as integers: millimetres, ticks at 30 Hz, permille, health points and
 * AIM steps (256 a turn; a shot's spread is in sixteenths of a step). match.ts reads only these.
 *
 * Changing a number changes every match's outcome, so a change ships with a new match version
 * (match.ts ROYALE_MATCH_VERSION; the determinism test in test/royale-match.test.ts pins a
 * final-state hash under ROYALE_RULES_V1).
 */
import { AGENT_RADIUS_MILLI } from "./world";

export const ROYALE_SIM_HZ = 30;

/**
 * The weapon classes (match v6, docs/ROYALE.md "Guns"), index = a weapon's `gun`. Everyone
 * lands with a pistol (the sidearm); the rest are floor loot.
 */
export const WEAPON_CLASSES = ["pistol", "smg", "assault", "shotgun", "sniper"] as const;
export type WeaponClass = (typeof WEAPON_CLASSES)[number];
export const PISTOL = 0;
export const SNIPER = 4;

/** A floor weapon's rarity (index = its `tier`): each tier up hits harder and reloads faster. */
export const WEAPON_TIERS = ["common", "rare", "epic", "legendary"] as const;
export type WeaponTier = (typeof WEAPON_TIERS)[number];

/** The kinds of ammunition (index = an ammo pile's `tier`): the pistol and SMG share light rounds. */
export const AMMO_KINDS = ["light", "medium", "shells", "heavy"] as const;
export type AmmoKind = (typeof AMMO_KINDS)[number];

export const ROYALE_ABILITIES = ["fly", "magnet", "freeze"] as const;
export type RoyaleAbility = (typeof ROYALE_ABILITIES)[number];

/** What lies on the floor: a weapon (a class and a rarity), an ammo pile, a shield cell, a fizz can or one ability charge. */
export const LOOT_KINDS = ["weapon", "ammo", "shield", "fizz", "fly", "magnet", "freeze"] as const;
export type LootKind = (typeof LOOT_KINDS)[number];

/**
 * One weapon class (match v6). Spread is in sixteenths of an AIM step (an AIM step is 1.4°): a
 * shot leaves along the aim ± a seeded share of it, plus the recoil pattern's kick.
 */
export interface WeaponRules {
  /** The ammo it loads (index into AMMO_KINDS). */
  ammo: number;
  /** Holding fire keeps firing; otherwise each shot needs a fresh press. */
  automatic: boolean;
  /** Damage per bullet (or pellet) at common rarity, before falloff and the head. */
  damage: number;
  /** Bullets a shot fires (a shotgun's pellets, each aimed and hit on its own). */
  pellets: number;
  /** How fast its snow leaves the barrel, mm a tick (100 mm a tick is 3 m/s). */
  speedMilli: number;
  /** How far its snow flies before it breaks up, mm. */
  rangeMilli: number;
  /** Full damage up to this, then falling evenly to falloffMinPermille at rangeMilli. */
  falloffStartMilli: number;
  falloffMinPermille: number;
  /** A hit on the head deals this much, permille. */
  headPermille: number;
  /** Ticks between shots (a pump, a bolt). */
  fireTicks: number;
  magazine: number;
  /** A full reload, ticks (common rarity). */
  reloadTicks: number;
  /** Ticks to bring it up when switched to. */
  drawTicks: number;
  /** Spread from the hip, and aimed in once settled. */
  spreadHip: number;
  spreadAim: number;
  /** Added on the move and in the air. */
  spreadMove: number;
  spreadAir: number;
  /** Aiming in eases from hip to aimed spread over this many ticks (a scope's sway settling). */
  aimSettleTicks: number;
  /** Each shot of a spray adds this much spread, up to bloomMax; it comes back bloomRecover a tick once you stop. */
  bloomShot: number;
  bloomMax: number;
  bloomRecover: number;
  /** The sideways kick of each shot in a spray (sixteenths of a step; the pattern repeats). */
  recoilYaw: readonly number[];
  /** Each shot of a spray climbs the aim this much (rise permille), up to recoilClimbMax: a head becomes a chest. */
  recoilClimb: number;
  recoilClimbMax: number;
  /** Walking pace while aimed in, permille of a jog (no sprinting aimed in). */
  aimPacePermille: number;
  /** The client's view while aimed in: field of view, permille (the sniper's scope is about 3.6×). */
  zoomPermille: number;
  /** A weapon lying in the world comes with this many rounds over its magazine. */
  spareRounds: number;
}

/** The kinds of car on the island (match v5): a sports car, a muscle car, an SUV, a pickup and a 6x6 cargo truck. */
export const VEHICLE_KIND_NAMES = ["sports", "muscle", "suv", "pickup", "truck"] as const;
export type VehicleKind = (typeof VEHICLE_KIND_NAMES)[number];

/**
 * One kind of car (RoyaleRules.vehicleKinds). Its real size, which is also its collision shape:
 * a capsule along its heading, as wide as the car (radius = width / 2) and as long (its spine runs
 * length / 2 − radius each way from the centre). Integers: mm, mm per tick, heading steps.
 */
export interface VehicleKindRules {
  /** Nose to tail, side to side and ground to roof, mm (the renderer sizes its model from these). */
  lengthMilli: number;
  widthMilli: number;
  heightMilli: number;
  /** Its health: shots at it or its driver, rams and crashes take this down. At 0 it's a wreck. */
  health: number;
  /** Top speed forward (full throttle) and in reverse, mm per tick. */
  topSpeedMilli: number;
  reverseSpeedMilli: number;
  /** Throttle adds this much speed a tick; braking takes this much off (mm per tick per tick). */
  accelMilli: number;
  brakeMilli: number;
  /** Full steer turns it this many heading steps a tick at turnSpeedMilli or faster (slower, proportionally less). */
  turnSteps: number;
  turnSpeedMilli: number;
  /** How hard it hits: a ram's damage and a crash's damage to the other car scale with it. A body counts as vehicleRamBodyMass. */
  ramMass: number;
}

/** One storm phase: the circle holds for `waitTicks`, then closes to `radiusMilli` over `shrinkTicks`. */
export interface StormPhaseRules {
  waitTicks: number;
  shrinkTicks: number;
  /** The circle's radius once this phase's shrink ends, mm. */
  radiusMilli: number;
  /** Health lost each second outside the circle while this phase runs (the shield doesn't stop it). */
  damagePerSecond: number;
}

export interface RoyaleRules {
  version: "royale-v1";
  simHz: number;

  /* ---- health */
  maxHealth: number;
  maxShield: number;
  startShield: number;

  /* ---- bodies and movement (mm, mm per tick) */
  /** A body keeps this far from solid footprints and trunks (the 3v3 agent radius). */
  bodyRadiusMilli: number;
  /** Ground speed at a jog, mm per tick. */
  runMilli: number;
  /** Sprint pace, permille of runMilli (no sprint on a tick you fire). */
  sprintPermille: number;
  /** Pace in shallow water, permille (sprint doesn't help there). */
  wadePermille: number;
  /** Highest rise a walking body takes in one tick (ramps, bank to bridge); higher blocks. */
  stepUpMilli: number;
  /** Deepest drop a walking body follows in one tick; deeper and it falls. */
  stepDownMilli: number;
  jumpVelocityMilli: number;
  gravityMilli: number;
  /** Fastest fall, mm per tick. */
  maxFallMilli: number;
  /** A landing on the island this fast or faster is a "land" event (a jump on the level isn't), mm per tick. */
  hardFallMilli: number;
  /** An airborne body over ground it can't stand on holds this high over the ground or the water and drifts to land. */
  hoverMilli: number;
  /** Pace swimming in deep water, permille of runMilli (no sprint in the water). */
  swimPermille: number;
  /** A swimmer floats with its feet this far under the water surface (head and shoulders out), mm. */
  swimDepthMilli: number;
  /** Climbing a ladder, up or down, mm per tick. */
  climbMilli: number;
  /** A ladder is taken hold of within this of its foot (walking into its face) or of its head on the top (walking out), mm. */
  ladderReachMilli: number;

  /* ---- the drop */
  /** Everyone leaves the rocket over Launch Plaza at this height, mm. */
  launchHeightMilli: number;
  /** Horizontal glide speed, mm per tick. */
  glideMilli: number;
  /** Sink while gliding, mm per tick... */
  glideSinkMilli: number;
  /** ...never lower than this over the ground until over the landing spot. */
  glideClearanceMilli: number;
  /** The final drop onto the spot, at most, mm per tick. */
  diveMilli: number;
  /** While you steer (any direction), you come down this fast, mm per tick, and touch down where you are. */
  glideSteerSinkMilli: number;
  /** Holding sprint dives: this fast down, mm per tick, at glideDivePermille of the glide's speed over the ground. */
  glideDiveSinkMilli: number;
  glideDivePermille: number;
  /** How fast a glide's sink grows, and how fast it brakes, mm per tick every tick. */
  glideEaseMilli: number;
  glideBrakeMilli: number;
  /** From this high over the ground a glide flares, whatever its sink, down to glideTouchMilli a tick at the ground. */
  glideFlareMilli: number;
  glideTouchMilli: number;
  /** Over somewhere you can't stand (a roof, a cliff face), a steering glider skims this high, mm. */
  glideSkimMilli: number;
  /** ...rising back to it this fast, mm per tick. */
  glideSkimRiseMilli: number;
  /** The stick steers a glide until this tick; after it, everyone still up glides to a landing. */
  glideMaxTicks: number;

  /* ---- guns (match v6) */
  weapons: Readonly<Record<WeaponClass, WeaponRules>>;
  /** Damage by rarity, permille (WEAPON_TIERS order). */
  tierDamagePermille: readonly number[];
  /** Reload time by rarity, permille. */
  tierReloadPermille: readonly number[];
  /** The most rounds of each ammo kind a body carries (AMMO_KINDS order), and a floor pile's size. */
  ammoCap: readonly number[];
  ammoPile: readonly number[];
  /** Everyone lands with a common pistol, loaded, and this many light rounds spare. */
  startAmmo: number;
  /** A shot whose line passes this high over the target's feet (mm) hits its head. */
  headLowMilli: number;
  headTopMilli: number;
  /** A shot hits a body whose centre passes within this of the shot's line, mm. */
  hitRadiusMilli: number;
  /** Shots and sight leave from this high over the feet, and aim this high over the target's. */
  eyeHeightMilli: number;
  chestHeightMilli: number;
  /** Snow in flight falls this much faster every tick, mm a tick (9.8 m/s²). */
  snowGravityMilli: number;

  /* ---- loot */
  pickupRadiusMilli: number;
  /** A pickup also needs the item within this height of the feet, mm. */
  pickupRiseMilli: number;
  shieldCellPoints: number;
  fizzCanPoints: number;
  /** Most charges of each ability a body carries. */
  abilityCap: number;
  /**
   * Per world loot spawn bonus (0 open ground, 1 sheltered, 2 hilltop): the kind's weights,
   * permille in LOOT_KINDS order; a weapon's class (WEAPON_CLASSES order: no pistols on the
   * floor) and rarity (WEAPON_TIERS order); an ammo pile's kind (AMMO_KINDS order).
   */
  lootKindPermille: readonly (readonly number[])[];
  weaponClassPermille: readonly (readonly number[])[];
  weaponTierPermille: readonly (readonly number[])[];
  ammoKindPermille: readonly (readonly number[])[];

  /* ---- abilities (floor loot, never paid) */
  abilityCooldownTicks: number;
  flyTicks: number;
  /** Fly cruises this high over the ground it took off from, mm. */
  flyLiftMilli: number;
  flyClimbMilli: number;
  /** Fly's horizontal pace, permille of runMilli. */
  flyPermille: number;
  magnetTicks: number;
  /** Magnet pulls floor loot within this ground distance toward you, mm... */
  magnetRadiusMilli: number;
  /** ...this far each tick. */
  magnetPullMilli: number;
  freezeTicks: number;
  freezeRangeMilli: number;
  /** Freeze's cone half-angle, AIM steps. */
  freezeConeSteps: number;

  /* ---- the storm */
  /** The first circle: centred on Launch Plaza, the whole island inside. */
  stormStartRadiusMilli: number;
  /** Storm damage lands once every this many ticks (a second). */
  stormEveryTicks: number;
  /** The phases in order; the last one's circle is small. */
  stormPhases: readonly StormPhaseRules[];
  /** After the last phase, the circle collapses to nothing (so a match always ends). */
  stormCollapse: Omit<StormPhaseRules, "radiusMilli">;
  /** Tries to draw a phase's centre on walkable land before keeping the previous centre. */
  stormCentreTries: number;

  /* ---- cars (vehicles.ts; match-v4, kinds and rams match-v5) */
  /** Cars parked on the island at the start (seeded spots on open, flat, dry ground by the paths and places). */
  vehicleCount: number;
  /** Each kind's size, speeds, turning, health and ram mass (VEHICLE_KINDS). */
  vehicleKinds: Readonly<Record<VehicleKind, VehicleKindRules>>;
  /** The fleet: the kind of car 0, 1, 2... (vehicleCount of them; placed in this order, the hardest to fit first). */
  vehicleFleet: readonly VehicleKind[];
  /*
   * The base car: match v4's one kind (a 1.3 m disc), and the SUV's figures. vehicleSpeed and
   * vehicleTurn use these when given no kind; every car in a match has a kind (vehicleKinds).
   */
  /** The base car's collision disc, mm. */
  vehicleRadiusMilli: number;
  /** The base car's height: a body (or a body's feet) within a car's height is in its way; anything higher passes over, mm. */
  vehicleHeightMilli: number;
  /** The base car's health (the SUV's). Shots at a car, or at its driver, take its health down instead of the driver's shield and health. At 0 it's a wreck. */
  vehicleHealth: number;
  /** A wreck throws its driver out with this much damage (shield first), credited to the shooter who wrecked it. */
  vehicleWreckDamage: number;
  /** A use press gets into a free car whose side (its capsule's rim) is within this of the body's centre, mm. */
  vehicleEnterReachMilli: number;
  /** ...and within this height of it, mm. */
  vehicleEnterRiseMilli: number;
  /** Top speed forward (full throttle), mm per tick. */
  vehicleTopSpeedMilli: number;
  /** Top speed in reverse, mm per tick. */
  vehicleReverseSpeedMilli: number;
  /** Throttle (forward or reverse) adds this much speed a tick, mm per tick per tick. */
  vehicleAccelMilli: number;
  /** Braking (throttle against the motion, or a car with nobody in it) takes this much off a tick. */
  vehicleBrakeMilli: number;
  /** Rolling drag with no throttle takes this much off a tick. */
  vehicleDragMilli: number;
  /** Full steer turns the car this many heading steps a tick (VEHICLE_HEADING_STEPS a turn)... */
  vehicleTurnSteps: number;
  /** ...at this speed or more; slower, the turn rate scales down with speed (none at a standstill), mm per tick. */
  vehicleTurnSpeedMilli: number;
  /** The most the ground under a car may rise or fall in one tick; more is a wall, mm. */
  vehicleStepMilli: number;

  /* ---- rams and crashes (match-v5) */
  /** A driven car hits a body (or another car) it closes on faster than this; slower, it only shoves, mm per tick. */
  vehicleRamMinSpeedMilli: number;
  /** A ram's damage: (closing speed − vehicleRamMinSpeedMilli) × the car's ramMass / this (shield first, like a shot). */
  vehicleRamScale: number;
  /** A body's mass against a car's ramMass: a ram takes closing speed × this / (ramMass + this) off the car's speed. */
  vehicleRamBodyMass: number;
  /** The car takes this share of a ram's damage itself, permille. */
  vehicleRamSelfPermille: number;
  /** A rammed body is thrown this far past the car's side, out of its path, mm. */
  vehicleRamKnockMilli: number;
  /** A car hits the same body at most once in this many ticks. */
  vehicleRamCooldownTicks: number;
  /** A crash: each car takes (closing speed − vehicleRamMinSpeedMilli) × the other car's ramMass / this. */
  vehicleCrashScale: number;
}

/**
 * The kinds of car (match v5), real-world sizes. The SUV is the base car's figures (the rules'
 * vehicle* fields) at an SUV's size. Turning circle radius = turnSpeedMilli / (turnSteps × 2π /
 * 4096) mm up to turnSpeedMilli, wider as it goes faster (topSpeedMilli / the same at top speed).
 *
 * |        | size (m)        | top (m/s) | reverse | 0 to top | brakes | turning radius | health | ram mass |
 * | sports | 4.5 × 2.0 × 1.2 | 19.2      | 6.6     | 1.2 s    | 0.5 s  | 2.3 to 8.7 m   | 180    | 10       |
 * | muscle | 4.8 × 2.0 × 1.4 | 18.0      | 6.3     | 1.3 s    | 0.6 s  | 3.1 to 9.8 m   | 240    | 13       |
 * | suv    | 4.8 × 2.0 × 1.9 | 15.3      | 6.0     | 1.4 s    | 0.6 s  | 2.8 to 8.3 m   | 300    | 16       |
 * | pickup | 5.4 × 2.1 × 1.9 | 14.4      | 5.7     | 1.5 s    | 0.5 s  | 3.3 to 8.7 m   | 320    | 17       |
 * | truck  | 8.5 × 2.6 × 3.4 | 12.0      | 4.5     | 2.7 s    | 0.8 s  | 7.1 to 10.9 m  | 900    | 32       |
 */
export const VEHICLE_KINDS: Readonly<Record<VehicleKind, VehicleKindRules>> = {
  sports: {
    lengthMilli: 4500,
    widthMilli: 2000,
    heightMilli: 1200,
    health: 180,
    topSpeedMilli: 640,
    reverseSpeedMilli: 220,
    accelMilli: 18,
    brakeMilli: 40,
    turnSteps: 48,
    turnSpeedMilli: 170,
    ramMass: 10,
  },
  muscle: {
    lengthMilli: 4800,
    widthMilli: 2000,
    heightMilli: 1400,
    health: 240,
    topSpeedMilli: 600,
    reverseSpeedMilli: 210,
    accelMilli: 15,
    brakeMilli: 34,
    turnSteps: 40,
    turnSpeedMilli: 190,
    ramMass: 13,
  },
  suv: {
    lengthMilli: 4800,
    widthMilli: 2000,
    heightMilli: 1900,
    health: 300,
    topSpeedMilli: 510,
    reverseSpeedMilli: 200,
    accelMilli: 12,
    brakeMilli: 30,
    turnSteps: 40,
    turnSpeedMilli: 170,
    ramMass: 16,
  },
  pickup: {
    lengthMilli: 5400,
    widthMilli: 2100,
    heightMilli: 1900,
    health: 320,
    topSpeedMilli: 480,
    reverseSpeedMilli: 190,
    accelMilli: 11,
    brakeMilli: 30,
    turnSteps: 36,
    turnSpeedMilli: 180,
    ramMass: 17,
  },
  truck: {
    lengthMilli: 8500,
    widthMilli: 2600,
    heightMilli: 3400,
    health: 900,
    topSpeedMilli: 400,
    reverseSpeedMilli: 150,
    accelMilli: 5,
    brakeMilli: 16,
    turnSteps: 24,
    turnSpeedMilli: 260,
    ramMass: 32,
  },
};

/** The fleet (match v5): two of each kind, the trucks placed first (they need the most room). */
export const VEHICLE_FLEET: readonly VehicleKind[] = ["truck", "truck", "sports", "sports", "muscle", "muscle", "suv", "suv", "pickup", "pickup"];


/**
 * The guns (match v6), at common rarity (rarer ones hit harder and reload faster:
 * tierDamagePermille, tierReloadPermille). Every gun keeps shooting while you hold fire, and its snow
 * goes where the crosshair is: a spray barely climbs, and the view's kick is only for show. Spread in
 * sixteenths of an AIM step (16 = 1.4°).
 *
 * |         | ammo   | damage  | shots/s | mag | reload | reach | full to | head | hip / aimed spread |
 * | pistol  | light  | 9       | 4.3     | 12  | 1.2 s  | 32 m  | 14 m    | 1.5× | ±10 / ±2           |
 * | smg     | light  | 6       | 10      | 30  | 1.7 s  | 26 m  | 8 m     | 1.4× | ±14 / ±6           |
 * | assault | medium | 8       | 7.5     | 30  | 2.2 s  | 55 m  | 25 m    | 1.6× | ±10 / ±2           |
 * | shotgun | shells | 7 × 8   | 1.1 pump| 6   | 2.4 s  | 18 m  | 4 m     | 1.25×| ±92 / ±68 pellets  |
 * | sniper  | heavy  | 65      | 0.7 bolt| 5   | 2.9 s  | 150 m | 90 m    | 2×   | ±64 / 0 scoped     |
 */
export const WEAPONS: Readonly<Record<WeaponClass, WeaponRules>> = {
  pistol: {
    ammo: 0,
    automatic: true,
    damage: 9,
    pellets: 1,
    speedMilli: 2600,
    rangeMilli: 32_000,
    falloffStartMilli: 14_000,
    falloffMinPermille: 600,
    headPermille: 1500,
    fireTicks: 7,
    magazine: 12,
    reloadTicks: 36,
    drawTicks: 9,
    spreadHip: 10,
    spreadAim: 2,
    spreadMove: 5,
    spreadAir: 24,
    aimSettleTicks: 6,
    bloomShot: 3,
    bloomMax: 9,
    bloomRecover: 2,
    recoilYaw: [0, 1, -1],
    recoilClimb: 4,
    recoilClimbMax: 12,
    aimPacePermille: 800,
    zoomPermille: 850,
    spareRounds: 12,
  },
  smg: {
    ammo: 0,
    automatic: true,
    damage: 6,
    pellets: 1,
    speedMilli: 2800,
    rangeMilli: 26_000,
    falloffStartMilli: 8000,
    falloffMinPermille: 450,
    headPermille: 1400,
    fireTicks: 3,
    magazine: 30,
    reloadTicks: 51,
    drawTicks: 10,
    spreadHip: 14,
    spreadAim: 6,
    spreadMove: 4,
    spreadAir: 20,
    aimSettleTicks: 6,
    bloomShot: 1,
    bloomMax: 8,
    bloomRecover: 2,
    recoilYaw: [0, 1, -1, 1, -2, 1, 0, 2, -1, -1],
    recoilClimb: 2,
    recoilClimbMax: 16,
    aimPacePermille: 800,
    zoomPermille: 800,
    spareRounds: 30,
  },
  assault: {
    ammo: 1,
    automatic: true,
    damage: 8,
    pellets: 1,
    speedMilli: 3800,
    rangeMilli: 55_000,
    falloffStartMilli: 25_000,
    falloffMinPermille: 700,
    headPermille: 1600,
    fireTicks: 4,
    magazine: 30,
    reloadTicks: 66,
    drawTicks: 15,
    spreadHip: 10,
    spreadAim: 2,
    spreadMove: 6,
    spreadAir: 28,
    aimSettleTicks: 8,
    bloomShot: 1,
    bloomMax: 6,
    bloomRecover: 2,
    recoilYaw: [0, 0, 1, 1, 0, -1, -1, -2, -1, 0, 1, 2, 2, 1, 0, -1, -2, -2, -1, 0, 1, 1],
    recoilClimb: 2,
    recoilClimbMax: 16,
    aimPacePermille: 650,
    zoomPermille: 700,
    spareRounds: 30,
  },
  shotgun: {
    ammo: 2,
    automatic: true,
    damage: 7,
    pellets: 8,
    speedMilli: 2300,
    rangeMilli: 18_000,
    falloffStartMilli: 4000,
    falloffMinPermille: 200,
    headPermille: 1250,
    fireTicks: 27,
    magazine: 6,
    reloadTicks: 72,
    drawTicks: 15,
    spreadHip: 92,
    spreadAim: 68,
    spreadMove: 10,
    spreadAir: 20,
    aimSettleTicks: 6,
    bloomShot: 0,
    bloomMax: 0,
    bloomRecover: 0,
    recoilYaw: [0],
    recoilClimb: 0,
    recoilClimbMax: 0,
    aimPacePermille: 750,
    zoomPermille: 900,
    spareRounds: 6,
  },
  sniper: {
    ammo: 3,
    automatic: true,
    damage: 65,
    pellets: 1,
    speedMilli: 7500,
    rangeMilli: 150_000,
    falloffStartMilli: 90_000,
    falloffMinPermille: 850,
    headPermille: 2000,
    fireTicks: 45,
    magazine: 5,
    reloadTicks: 87,
    drawTicks: 21,
    spreadHip: 64,
    spreadAim: 0,
    spreadMove: 10,
    spreadAir: 80,
    aimSettleTicks: 15,
    bloomShot: 0,
    bloomMax: 0,
    bloomRecover: 0,
    recoilYaw: [0],
    recoilClimb: 0,
    recoilClimbMax: 0,
    aimPacePermille: 450,
    zoomPermille: 280,
    spareRounds: 5,
  },
};

const s = (seconds: number): number => seconds * ROYALE_SIM_HZ;
const metres = (value: number): number => value * 1000;

/**
 * ROYALE_RULES_V1, at 30 Hz:
 * - 100 health, shield up to 100 (you land with none, and a pistol). A jog is 5.1 m/s, a sprint
 *   6.9 m/s (not on a tick you fire), wading 2.8 m/s; steps of 0.45 m up, falls past 0.3 m down.
 * - Deep water: you swim at 2.2 m/s (no sprint), feet 1 m under the surface, with no shots and
 *   no abilities; you climb out onto ground no more than a step over the water.
 * - Ladders: walk into one within 0.6 m of its foot and you climb at 2.5 m/s (no shots), step
 *   onto the top at its head; walk back out over its head to climb down; jump to let go.
 * - The drop: off the rocket at 60 m over Launch Plaza, a 13.5 m/s glide (sinking 1.8 m/s, 12 m
 *   clear of the ground) to the chosen spot, then a drop onto it at up to 18 m/s. Steering (the
 *   stick held any way, forward included) brings you down at 4.5 m/s and lands you where you are,
 *   swimming if that's deep water; sprint held dives at 11 m/s, 9.5 m/s over the ground. Speeds
 *   ease in, and the last 14 m are a flare, down to about 4 m/s at the ground.
 * - Guns (match v6, WEAPONS): a pistol for everyone, then an SMG, an assault rifle, a pump
 *   shotgun and a bolt-action sniper on the floor, each with a magazine, a reload and reserve
 *   ammo of its kind. Rarer guns hit 10% harder a tier and reload 5% faster. A shot is snow
 *   in flight (match v8: 69 to 225 m/s, falling at 9.8 m/s²); it hits a body within 0.5 m of its
 *   path, and one passing 1.75 to 2.4 m over its feet hits the head.
 * - Ammo: light (pistol, SMG) up to 150, medium 150, shells 32, heavy 20; floor piles of 30,
 *   30, 8 and 5. You land with a loaded pistol and 12 light rounds.
 * - Shield cells +25 shield, fizz cans +25 health; up to 2 charges of each ability.
 * - Fly 3 s at 4 m over the ground, Magnet 5 s over 9 m, Freeze 2 s at 14 m (±17°); 1 s apart.
 * - The storm opens at 150 m round Launch Plaza (the whole island). Five phases (wait, shrink)
 *   close it to 92, 58, 34, 16 and 6 m at 1, 2, 4, 7 and 10 health a second: 1:30 + 1:00,
 *   1:10 + 0:50, 1:05 + 0:45, 0:25 + 0:25, 0:15 + 0:20; then the 6 m circle collapses (0:05 +
 *   0:20) at 15 a second. The circles form at 2:30, 4:30, 6:20, 7:10 and 7:45; the storm closes
 *   at 8:10, so no match outlasts about 8:20.
 * - Cars (match-v5): 10 parked by the paths and places, two of each kind (VEHICLE_KINDS: sports,
 *   muscle, SUV, pickup, 6x6 truck), each a capsule its real length and width. The base car (the
 *   SUV's figures): 300 health, top speed 15.3 m/s (3 × a jog), reverse 6 m/s; 0 to top speed in
 *   about 1.4 s; brakes stop it from top speed in about 0.6 s, drag (every kind) in about 2.8 s.
 *   Full steer turns 40 heading steps a tick (105°/s) from 5.1 m/s up (a 2.8 m turning circle
 *   radius at low speed, 8.3 m at top speed). Get in within 1.3 m of its side. A wreck throws its
 *   driver out with 30 damage.
 * - Rams (match-v5): a driven car closing on a body faster than 3.9 m/s hits it for (closing −
 *   130 mm a tick) × ram mass / 96: a truck at full speed 90, a sports car 53, the others about
 *   62. Once per car and body each 0.5 s; the car loses speed (a body is 4 against its ram mass)
 *   and takes a tenth of the damage. A crash: each car takes (closing − 130) × the other's ram mass / 160.
 */
export const ROYALE_RULES_V1: RoyaleRules = {
  version: "royale-v1",
  simHz: ROYALE_SIM_HZ,

  maxHealth: 100,
  maxShield: 100,
  startShield: 0,

  bodyRadiusMilli: AGENT_RADIUS_MILLI,
  runMilli: 170,
  sprintPermille: 1350,
  wadePermille: 550,
  stepUpMilli: 450,
  stepDownMilli: 300,
  jumpVelocityMilli: 210,
  gravityMilli: 28,
  maxFallMilli: 450,
  hardFallMilli: 330,
  hoverMilli: 600,
  swimPermille: 430,
  swimDepthMilli: 1000,
  climbMilli: 83,
  ladderReachMilli: 600,

  launchHeightMilli: metres(60),
  glideMilli: 450,
  glideSinkMilli: 60,
  glideClearanceMilli: metres(12),
  diveMilli: 600,
  glideSteerSinkMilli: 150,
  glideDiveSinkMilli: 367,
  glideDivePermille: 700,
  glideEaseMilli: 14,
  glideBrakeMilli: 24,
  glideFlareMilli: metres(14),
  glideTouchMilli: 130,
  glideSkimMilli: metres(2.5),
  glideSkimRiseMilli: 80,
  glideMaxTicks: s(30),

  weapons: WEAPONS,
  tierDamagePermille: [1000, 1100, 1200, 1300],
  tierReloadPermille: [1000, 950, 900, 850],
  //       light medium shells heavy
  ammoCap: [150, 150, 32, 20],
  ammoPile: [30, 30, 8, 5],
  startAmmo: 12,
  headLowMilli: 1750,
  headTopMilli: 2400,
  hitRadiusMilli: 500,
  eyeHeightMilli: 1200,
  chestHeightMilli: 900,
  snowGravityMilli: 11,

  pickupRadiusMilli: 1000,
  pickupRiseMilli: 1500,
  shieldCellPoints: 25,
  fizzCanPoints: 25,
  abilityCap: 2,
  //                 weapon ammo shield fizz fly magnet freeze
  lootKindPermille: [
    [290, 200, 220, 150, 50, 45, 45],
    [320, 180, 220, 130, 50, 40, 60],
    [370, 150, 240, 80, 50, 35, 75],
  ],
  //                     pistol smg assault shotgun sniper
  weaponClassPermille: [
    [0, 320, 300, 250, 130],
    [0, 300, 300, 250, 150],
    [0, 220, 300, 200, 280],
  ],
  //                    common rare epic legendary
  weaponTierPermille: [
    [600, 300, 90, 10],
    [450, 350, 160, 40],
    [250, 350, 270, 130],
  ],
  //                  light medium shells heavy
  ammoKindPermille: [
    [360, 340, 190, 110],
    [340, 330, 200, 130],
    [300, 320, 180, 200],
  ],

  abilityCooldownTicks: s(1),
  flyTicks: s(3),
  flyLiftMilli: metres(4),
  flyClimbMilli: 240,
  flyPermille: 1350,
  magnetTicks: s(5),
  magnetRadiusMilli: metres(9),
  magnetPullMilli: 300,
  freezeTicks: s(2),
  freezeRangeMilli: metres(14),
  freezeConeSteps: 12,

  stormStartRadiusMilli: metres(150),
  stormEveryTicks: s(1),
  stormPhases: [
    { waitTicks: s(90), shrinkTicks: s(60), radiusMilli: metres(92), damagePerSecond: 1 },
    { waitTicks: s(70), shrinkTicks: s(50), radiusMilli: metres(58), damagePerSecond: 2 },
    { waitTicks: s(65), shrinkTicks: s(45), radiusMilli: metres(34), damagePerSecond: 4 },
    { waitTicks: s(25), shrinkTicks: s(25), radiusMilli: metres(16), damagePerSecond: 7 },
    { waitTicks: s(15), shrinkTicks: s(20), radiusMilli: metres(6), damagePerSecond: 10 },
  ],
  stormCollapse: { waitTicks: s(5), shrinkTicks: s(20), damagePerSecond: 15 },
  stormCentreTries: 32,

  vehicleCount: 10,
  vehicleKinds: VEHICLE_KINDS,
  vehicleFleet: VEHICLE_FLEET,
  vehicleRadiusMilli: 1300,
  vehicleHeightMilli: 1600,
  vehicleHealth: 300,
  vehicleWreckDamage: 30,
  vehicleEnterReachMilli: 1300,
  vehicleEnterRiseMilli: 1000,
  vehicleTopSpeedMilli: 510,
  vehicleReverseSpeedMilli: 200,
  vehicleAccelMilli: 12,
  vehicleBrakeMilli: 30,
  vehicleDragMilli: 6,
  vehicleTurnSteps: 40,
  vehicleTurnSpeedMilli: 170,
  vehicleStepMilli: 450,

  vehicleRamMinSpeedMilli: 130,
  vehicleRamScale: 96,
  vehicleRamBodyMass: 4,
  vehicleRamSelfPermille: 100,
  vehicleRamKnockMilli: 400,
  vehicleRamCooldownTicks: s(0.5),
  vehicleCrashScale: 160,
};
