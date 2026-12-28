/**
 * The Royale: the match (docs/ROYALE.md, "The match"). Solo, last one standing:
 * about 20 entrants drop onto the island, loot guns and ammo, shields, fizz and ability charges,
 * fight, and outrun a storm that closes in phases. Deterministic at 30 Hz, like the 3v3 sim:
 *
 *   createRoyaleMatch(seed, entrants)   the state at tick 0: everyone on the rocket, loot on the
 *                                       floor, the storm's circles drawn from the seed.
 *   stepRoyale(state, inputs)           one tick (mutates and returns the state). inputs[i] is
 *                                       entrant i's RoyaleInput (the manual-control input: a move
 *                                       stick, an aim step, fire / sprint / jump / use and an
 *                                       ability; plus the guns' reload, aim in, a slot to hold and
 *                                       the aim's rise), or null for none. bots.ts produces inputs
 *                                       for bots.
 *
 * Integers only (mm, ticks, health points, AIM steps, heading steps); the only randomness is the
 * seed, hashed with mix32(hashSeed(...)). A tick, in order: timers; getting into and out of cars
 * (the use button); abilities; movement (the glide, walking, jumping, falling, flying, then the
 * cars, ramming and pushing aside whoever is in their way and crashing into each other, then
 * everyone eased apart); Magnet pulls and pickups; the guns (switching, reloading, aiming in);
 * shots (all aimed first, then applied, so a trade on one tick is a trade; a car takes the shots
 * at its driver); the storm; knockouts and placements; the end.
 */
import { abilityOf, AIM_STEPS, AIM_VECTORS, BUTTON, clampInput, MOVE_MAX, type ManualInput } from "../input";
import { hashSeed, mix32 } from "../prng";
import { fnv1aHex, stableStringify } from "../strategy";
import { floorDiv, isqrt, lengthMilli, roundDiv } from "./imath";
import {
  FOOTING,
  footingAt,
  footingFor,
  nearestLanding,
  onMainBody,
  royaleSpace,
  sightBlock,
  snowBlock,
  solidFloorAt,
  standY,
  structureAt,
  topAt,
  trunkAt,
  TRUNK_HEIGHT_MILLI,
  walkSegment,
  type Footing,
  type RoyaleSpace,
  type SurfaceProbe,
} from "./nav";
import {
  AMMO_KINDS,
  LOOT_KINDS,
  PISTOL,
  ROYALE_ABILITIES,
  ROYALE_RULES_V1,
  WEAPON_CLASSES,
  type LootKind,
  type RoyaleAbility,
  type RoyaleRules,
  type StormPhaseRules,
  type VehicleKind,
  type WeaponRules,
} from "./rules";
import {
  ROYALE_USE_BUTTON,
  VEHICLE_DRIVE_OUT_MILLI,
  VEHICLE_HEADING_STEPS,
  headingAimStep,
  headingVector,
  shapeAt,
  shapeReach,
  shapesLevel,
  spineDistance2,
  spineNearest,
  vehicleDiscs,
  vehicleGap,
  vehicleGround,
  vehicleShape,
  vehicleSpec,
  vehicleSpeed,
  vehicleSpotCandidates,
  vehicleSpotFor,
  vehicleTurn,
  type RoyaleVehicle,
  type VehicleShape,
  type VehicleSpot,
} from "./vehicles";
import { FACE_DIRS, HALF_EXTENT_MILLI, ORIGIN_MILLI, PLACE_IDS, WATER_LEVEL_MILLI, insideGrid, world, type PlaceId, type World } from "./world";

/**
 * v2: swimming in deep water, and ladders up to the tops of climbable structures. v3: two
 * decorative plane colliders removed. v4: cars to drive (vehicles.ts), whose health takes the
 * shots at their driver. v5: kinds of car (sports, muscle, SUV, pickup, 6x6 truck), each a
 * capsule its real size; a fleet of 10 with room to drive out; rams that hurt bodies, and crashes.
 * v6: guns. Weapon classes (pistol, SMG, assault rifle, shotgun, sniper) in rarities, with
 * magazines, reloads, reserve ammo (a loot kind), spread, recoil, falloff and headshots; two
 * weapon slots and the pistol; aiming in (a scope). v7: the bots (bots.ts, bot-cars.ts) play
 * at Medium or Hard drawn from the seed, drive and ram, and handle their guns and cover like
 * players; the sim's rules are v6's, but a bots' match plays out differently.
 */
export const ROYALE_MATCH_VERSION = "royale-match-v9";

/** RoyaleInput.gun bits: reload (acts on the press) and aim in (held: aimed down the sights, or the scope). */
export const GUN_BUTTON = { reload: 1, aim: 2 } as const;
/** The most a shot's aim rises or falls: ±3000 mm a metre (72°). */
export const RISE_MAX = 3000;
/** The weapon slots: two primaries, then the sidearm (always the pistol). */
export const WEAPON_SLOTS = 3;
export const SIDEARM_SLOT = 2;

/**
 * One tick of an entrant's input: the manual-control input (input.ts) plus the guns. Dash and
 * orders are ignored; switch is the use button (ROYALE_USE_BUTTON: into a car, or swapping the
 * gun in hand for one on the floor). While driving, moveZ is the throttle (+ forward, − brake
 * then reverse) and moveX the steer (+ right); aim, fire, jump, the guns and abilities do nothing.
 */
export interface RoyaleInput extends ManualInput {
  /** GUN_BUTTON bits: reload, aim in. */
  gun?: number;
  /**
   * The aim's sixteenths of an AIM step past `aim` (0..15): shots leave along aim × 16 + fine
   * (an AIM step is 1.4°, about 2 m at 80 m, wider than a body). Absent: 0.
   */
  fine?: number;
  /** Take a weapon slot in hand: 1 or 2 (the primaries) or 3 (the sidearm); 0 or absent keeps the one held. */
  slot?: number;
  /** The aim's rise, mm a metre along (−RISE_MAX..RISE_MAX): where the snow leaves, up or down. Absent: level. */
  rise?: number;
}

/** A valid RoyaleInput from loose numbers: the manual input clamped (clampInput), then the guns' fields. */
export function clampRoyaleInput(input: RoyaleInput): RoyaleInput {
  const out: RoyaleInput = clampInput(input);
  const whole = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : 0);
  const gun = whole(input.gun) & (GUN_BUTTON.reload | GUN_BUTTON.aim);
  if (gun) out.gun = gun;
  const slot = whole(input.slot);
  if (slot >= 1 && slot <= WEAPON_SLOTS) out.slot = slot;
  const fine = whole(input.fine);
  if (fine >= 1 && fine <= 15) out.fine = fine;
  if (typeof input.rise === "number" && Number.isFinite(input.rise)) out.rise = Math.max(-RISE_MAX, Math.min(RISE_MAX, Math.round(input.rise))) + 0;
  return out;
}

/** A gun a body carries: its class (WEAPON_CLASSES index), rarity (WEAPON_TIERS index) and the rounds in its magazine. */
export interface RoyaleWeapon {
  gun: number;
  tier: number;
  mag: number;
}

export interface RoyaleEntrant {
  /** A stable name (a character or a player). */
  id: string;
  /** Index into world().dropPoints. Omitted: "drop with the crowd" (crowdDropPoint, a seeded pick weighted by loot). */
  drop?: number;
}

/** On the way down from the rocket, on the island (walking, or in the air), or knocked out. */
export type RoyaleStage = "glide" | "ground" | "out";

export interface RoyaleCharges {
  fly: number;
  magnet: number;
  freeze: number;
}

export interface RoyaleBody {
  index: number;
  id: string;
  stage: RoyaleStage;
  x: number;
  y: number;
  z: number;
  /** On the island and off the ground: a jump, a fall, a flight, or a hover over ground it can't stand on. */
  airborne: boolean;
  /** Vertical speed while airborne (not flying) or gliding, mm per tick (negative: down). */
  vy: number;
  /** Airborne over ground it can't stand on: it holds a little over it and drifts to the nearest landing. */
  hovering: boolean;
  wading: boolean;
  /** In water too deep to wade (or a bank too steep to stand on): it swims, slowly, with no shots and no abilities. */
  swimming: boolean;
  /** The climb (index into world().climbs) whose ladder it hangs on, or -1. No shots while climbing. */
  climbing: number;
  /** The drop point it chose (index into world().dropPoints) and where it will land. */
  drop: number;
  landX: number;
  landZ: number;
  /** In the final drop of a glide that flies itself (a player's sprint dive is `steering` with a fast vy). */
  diving: boolean;
  /** Steering the glide with the stick; letting go dives where it is (or at the nearest drop point). */
  steering: boolean;
  health: number;
  shield: number;
  /** Its guns by slot: two primaries and the sidearm (SIDEARM_SLOT, the pistol everyone lands with); null for an empty slot. */
  weapons: (RoyaleWeapon | null)[];
  /** The slot in hand. */
  slot: number;
  /** Rounds in reserve, per ammo kind (AMMO_KINDS order). */
  ammo: number[];
  /** Ticks left in a reload (0: none), and the whole reload's length. */
  reloadTicks: number;
  reloadTotal: number;
  /** Ticks left bringing the gun in hand up after a switch (no shots till then). */
  drawTicks: number;
  /** Ticks aimed in, in a row (0: from the hip). */
  aimTicks: number;
  /** Shots in the spray so far (the recoil pattern's place), its bloom (sixteenths of a step) and ticks since the last shot. */
  spray: number;
  bloom: number;
  sinceShot: number;
  /** The gun buttons it gave last tick (a reload acts on the press). */
  lastGun: number;
  /** Ticks until the gun in hand fires again (a pump, a bolt). */
  fireCooldown: number;
  charges: RoyaleCharges;
  abilityCooldown: number;
  flyTicks: number;
  magnetTicks: number;
  frozenTicks: number;
  /** The last aim step it gave (AIM_VECTORS index), and its sixteenths past it (RoyaleInput.fine). */
  aim: number;
  aimFine: number;
  landedTick: number | null;
  knockouts: number;
  damageDealt: number;
  damageTaken: number;
  shotsFired: number;
  shotsHit: number;
  /** Hits on a head. */
  headshots: number;
  /** Its finishing place (1 = winner), set when it is knocked out (or wins). */
  placement: number | null;
  /** Who knocked it out (an entrant index), null for the storm or while it is still in. */
  knockedOutBy: number | null;
  knockedOutTick: number | null;
  /** The car it drives (index into state.vehicles), or -1. A driver sits at its car's x, y, z. */
  vehicle: number;
  /** The buttons it gave last tick (0 for no input): the use button acts on the tick it's pressed. */
  lastButtons: number;
}

export interface RoyaleLoot {
  id: number;
  kind: LootKind;
  /** A weapon's rarity (WEAPON_TIERS index), an ammo pile's kind (AMMO_KINDS index); -1 for anything else. */
  tier: number;
  /** A weapon's class (WEAPON_CLASSES index), -1 for anything else. */
  gun: number;
  /** Rounds: a weapon's (its magazine, and spare rounds when it lay in the world from the start), an ammo pile's; 0 for anything else. */
  amount: number;
  x: number;
  y: number;
  z: number;
}

export interface StormCircle {
  x: number;
  z: number;
  radius: number;
}

export interface RoyaleStorm {
  /** circles[0] opens the match; circles[k] is the one phase k closes to (the last: the collapse to 0). */
  circles: StormCircle[];
  /** The phase running, 1-based; circles.length once the storm has closed. */
  phase: number;
  stage: "wait" | "shrink" | "closed";
  /** Ticks left in this stage. */
  ticksLeft: number;
  /** The safe circle now. */
  x: number;
  z: number;
  radius: number;
  /** Health lost each storm tick outside the circle. */
  damagePerSecond: number;
}

export interface RoyaleKnockout {
  tick: number;
  victim: number;
  /** The entrant whose shot did it, or null for the storm. */
  by: number | null;
  placement: number;
}

export type RoyaleEvent =
  /**
   * A body touched down at `speed` (mm a tick, downward): off the glide (its landedTick is this
   * tick), or after a fall on the island of hardFallMilli or faster. It does no damage.
   */
  | { kind: "land"; who: number; speed: number }
  /**
   * A round of snow left a gun (one a pellet): `snow` is its id in state.snow until its "splat",
   * (x, y, z) where it left (mm) and (vx, vy, vz) how fast (mm a tick).
   */
  | { kind: "shot"; who: number; weapon: number; pellet: number; snow: number; x: number; y: number; z: number; vx: number; vy: number; vz: number }
  /** A round of snow burst at (x, y, z): on the ground or a wall, in the water, on a body (`target`), on a car (`vehicle`), or, its reach spent, in the air. */
  | { kind: "splat"; snow: number; who: number; weapon: number; x: number; y: number; z: number; on: "ground" | "water" | "body" | "car" | "air"; target?: number; vehicle?: number; head?: true }
  /**
   * A hit on a body: the shield and health it lost. A hit a car absorbed has `vehicle` and
   * `vehicleDamage` (the car's health lost), `target` its driver (-1 for an empty car), and shield
   * and health 0: the driver lost nothing. A ram's hit has `ram`: the car that hit the body (`who`
   * drove it; a "ram" event with the details comes just before it).
   */
  | { kind: "hit"; who: number; target: number; shield: number; health: number; vehicle?: number; vehicleDamage?: number; ram?: number; weapon?: number; head?: true }
  /**
   * A driven car hit a body (`target`): `who` drove car `vehicle`, closing on the body at `speed`
   * (mm a tick). `damage` is what the body lost (shield and health; the "hit" with `ram` that
   * follows splits it), `vehicleDamage` what the car lost, (x, y, z) where they met (mm).
   */
  | { kind: "ram"; who: number; target: number; vehicle: number; damage: number; vehicleDamage: number; speed: number; x: number; y: number; z: number }
  /**
   * Car `vehicle` (driven by `who`) crashed into car `other` at a closing `speed` (mm a tick): the
   * health each lost (`vehicleDamage`, `otherDamage`), and (x, y, z) where they met (mm). A car a
   * crash wrecks has its "vehicle" wreck event after this.
   */
  | { kind: "crash"; who: number; vehicle: number; other: number; vehicleDamage: number; otherDamage: number; speed: number; x: number; y: number; z: number }
  /**
   * A body got into a car or out of it (thrown out of a wreck, or knocked out in it), or a car was
   * wrecked (`who`: the shooter, the driver of the car that crashed into it, or its own driver
   * when its own ram or crash did it).
   */
  | { kind: "vehicle"; who: number; vehicle: number; action: "enter" | "exit" | "wreck" }
  /** Picked up (or swapped for, with the use button): a weapon's `gun` and rounds, or `amount` of an ammo pile. */
  | { kind: "pickup"; who: number; loot: LootKind; tier: number; gun: number; amount: number }
  /** A reload of the gun in hand (class `weapon`) began; it takes `ticks`. */
  | { kind: "reload"; who: number; weapon: number; ticks: number }
  /** A switch to slot `slot` (class `weapon`): it takes `ticks` to bring up. */
  | { kind: "draw"; who: number; slot: number; weapon: number; ticks: number }
  /** A press of fire on an empty gun with no rounds to load. */
  | { kind: "dry"; who: number; weapon: number }
  | { kind: "ability"; who: number; ability: RoyaleAbility; target: number | null }
  | { kind: "storm"; phase: number; stage: RoyaleStorm["stage"] }
  /**
   * A body is out. (px, py, pz) is the push of the blow that did it, for its ragdoll (mm a tick;
   * presentation only): along the snow and harder with its damage, a ram's with the car and a
   * little up, a wreck's out and up; 0, 0, 0 from the storm.
   */
  | { kind: "knockout"; victim: number; by: number | null; placement: number; px: number; py: number; pz: number };

export interface RoyaleResult {
  /** The last one standing (entrant index). */
  winner: number;
  /** Per entrant: its finishing place, 1..entrants. */
  placements: number[];
  /** Per entrant: how many it knocked out. */
  knockouts: number[];
  /** Per entrant: damage its shots and rams dealt (shield and health). */
  damageDealt: number[];
  /** Per entrant: who knocked it out (null: the storm, or the winner). */
  knockedOutBy: (number | null)[];
  lengthTicks: number;
  lengthSeconds: number;
}

/** A round of snow in the air: where it is (mm), how fast it goes (mm a tick) and how far it has flown. */
export interface RoyaleSnow {
  id: number;
  /** The shot it's part of (a shotgun's pellets share one). */
  shot: number;
  who: number;
  gun: number;
  tier: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  flown: number;
}

export interface RoyaleState {
  version: typeof ROYALE_MATCH_VERSION;
  rules: RoyaleRules;
  seed: number;
  tick: number;
  /** "drop" while anyone is still gliding, then "play", then "over". */
  phase: "drop" | "play" | "over";
  bodies: RoyaleBody[];
  /** The cars, parked at seeded spots at tick 0 (rules.vehicleCount of them); index = id. */
  vehicles: RoyaleVehicle[];
  loot: RoyaleLoot[];
  nextLootId: number;
  /** Every round of snow in the air, oldest first. */
  snow: RoyaleSnow[];
  nextSnowId: number;
  storm: RoyaleStorm;
  /** Entrants still in. */
  alive: number;
  /** Every knockout so far, in order. */
  knockouts: RoyaleKnockout[];
  /** What happened on the last tick (for the client: tracers, hits, pickups, the feed). */
  events: RoyaleEvent[];
  result: RoyaleResult | null;
}

/* ------------------------------------------------------------------ integers */

export { roundDiv };

function isqrtCeil(n: number): number {
  const root = isqrt(n);
  return root * root === n ? root : root + 1;
}

/** The ground velocity for a stick and a pace: pace × move / 127, a diagonal scaled back to the pace. */
export function stickVelocity(moveX: number, moveZ: number, pace: number): [number, number] {
  const length2 = moveX * moveX + moveZ * moveZ;
  if (length2 === 0 || pace <= 0) return [0, 0];
  const length = Math.max(MOVE_MAX, isqrtCeil(length2));
  return [roundDiv(pace * moveX, length) + 0, roundDiv(pace * moveZ, length) + 0];
}

/** Whether (dx, dz) lies within ±coneSteps AIM steps of `aim` (as manual.ts inAimCone). */
export function inCone(aim: number, coneSteps: number, dx: number, dz: number): boolean {
  if (dx === 0 && dz === 0) return true;
  const cone = Math.max(0, Math.min(coneSteps, AIM_STEPS / 4 - 1));
  const [ax, az] = AIM_VECTORS[aim]!;
  if (ax * dx + az * dz <= 0) return false;
  const [lx, lz] = AIM_VECTORS[(aim - cone + AIM_STEPS) % AIM_STEPS]!;
  const [rx, rz] = AIM_VECTORS[(aim + cone) % AIM_STEPS]!;
  return lx * dz - lz * dx <= 0 && dx * rz - dz * rx <= 0;
}

/** The aim step pointing along (dx, dz): the AIM_VECTORS entry with the largest dot product (lowest on a tie). */
export function aimToward(dx: number, dz: number): number {
  let best = 0;
  let bestDot = Number.NEGATIVE_INFINITY;
  for (let step = 0; step < AIM_STEPS; step += 1) {
    const [ax, az] = AIM_VECTORS[step]!;
    const dot = ax * dx + az * dz;
    if (dot > bestDot) {
      best = step;
      bestDot = dot;
    }
  }
  return best;
}

/** A full stick (|move| ≈ 127) along (dx, dz), centred for (0, 0). */
export function stickToward(dx: number, dz: number): [number, number] {
  const length = isqrtCeil(dx * dx + dz * dz);
  if (length === 0) return [0, 0];
  return [roundDiv(dx * MOVE_MAX, length) + 0, roundDiv(dz * MOVE_MAX, length) + 0];
}

/** Sub-step aim: the direction of `sixteenths` / 16 AIM steps (a car heading), length ≈ 4096, by interpolating the table. */
const aimVector16 = headingVector;

/** A seeded uint32 for (seed, parts...): the sim's only source of chance. */
export function royaleRoll(seed: number, ...parts: number[]): number {
  return mix32(hashSeed([seed, ...parts]));
}

const SALT = { loot: 0x10, tier: 0x11, gun: 0x12, ammo: 0x13, drop: 0x20, dropPick: 0x21, storm: 0x30, stormZ: 0x31, spread: 0x40, lift: 0x41, vehicle: 0x60, vehicleFlip: 0x61 } as const;

/* ------------------------------------------------------------------ setup */

/** Loot value of a drop point outside every place (the wild hills). */
const WILD_LOOT_VALUE = 2;

/**
 * "Drop with the crowd": a seeded drop point for entrant `index`, picking a place weighted by its
 * loot value (Launch Plaza and the Airstrip 5, Momo Market 4, Frozen Falls and Fuel Works 3,
 * Icicle Cove 2, the wild 2), then one of its drop points.
 */
export function crowdDropPoint(seed: number, index: number, w: World = world()): number {
  const groups: { weight: number; points: number[] }[] = [];
  for (const id of [...PLACE_IDS, null] as (PlaceId | null)[]) {
    const points: number[] = [];
    w.dropPoints.forEach((p, i) => {
      if (p.place === id) points.push(i);
    });
    if (points.length === 0) continue;
    const weight = id === null ? WILD_LOOT_VALUE : w.places.find((p) => p.id === id)!.lootValue;
    groups.push({ weight, points });
  }
  const total = groups.reduce((sum, g) => sum + g.weight, 0);
  let roll = royaleRoll(seed, index, SALT.drop) % total;
  for (const g of groups) {
    if (roll < g.weight) return g.points[royaleRoll(seed, index, SALT.dropPick) % g.points.length]!;
    roll -= g.weight;
  }
  return 0;
}

function pickWeighted(weights: readonly number[], roll: number): number {
  let r = roll % weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i += 1) {
    if (r < weights[i]!) return i;
    r -= weights[i]!;
  }
  return weights.length - 1;
}

/**
 * One item rolled on each world loot spawn: its kind, then a weapon's class and rarity (it lies
 * loaded, with spareRounds over its magazine) or an ammo pile's kind (ammoPile rounds).
 */
function spawnLoot(seed: number, rules: RoyaleRules, w: World): RoyaleLoot[] {
  return w.lootSpawns.map((spawn, i): RoyaleLoot => {
    const kind = LOOT_KINDS[pickWeighted(rules.lootKindPermille[spawn.bonus]!, royaleRoll(seed, i, SALT.loot))]!;
    const at = { x: spawn.x, y: spawn.y, z: spawn.z };
    if (kind === "weapon") {
      const gun = pickWeighted(rules.weaponClassPermille[spawn.bonus]!, royaleRoll(seed, i, SALT.gun));
      const tier = pickWeighted(rules.weaponTierPermille[spawn.bonus]!, royaleRoll(seed, i, SALT.tier));
      const spec = weaponRules(rules, gun);
      return { id: i, kind, tier, gun, amount: spec.magazine + spec.spareRounds, ...at };
    }
    if (kind === "ammo") {
      const tier = pickWeighted(rules.ammoKindPermille[spawn.bonus]!, royaleRoll(seed, i, SALT.ammo));
      return { id: i, kind, tier, gun: -1, amount: rules.ammoPile[tier]!, ...at };
    }
    return { id: i, kind, tier: -1, gun: -1, amount: 0, ...at };
  });
}

/** Parked cars keep their centres at least this far apart (then half that, then just their room) when picked, mm. */
const VEHICLE_SPACING_MILLI = 24_000;
/** Parked cars' sides keep at least this far apart, mm. */
const VEHICLE_PARK_GAP_MILLI = 2000;
/** A parked car's drive-out lane (VEHICLE_DRIVE_OUT_MILLI straight ahead) keeps this far clear of every other parked car, mm. */
const VEHICLE_LANE_GAP_MILLI = 300;
/** Places with at least this loot value (the Airstrip and Launch Plaza) rank their spots at half their seeded roll: picked earlier. */
const RICH_PLACE_LOOT_VALUE = 5;

/** A spot picked for a car of the fleet, facing `heading`: its shape there and its drive-out lane. */
interface ParkPick {
  spot: VehicleSpot;
  kind: VehicleKind;
  heading: number;
  shape: VehicleShape;
  lane: VehicleShape;
}

/** Whether a car picked at `c` has room beside every car already picked: their sides VEHICLE_PARK_GAP_MILLI apart, and neither in the other's drive-out lane. */
function parkRoom(c: ParkPick, picked: readonly (ParkPick | null)[]): boolean {
  for (const p of picked) {
    if (!p) continue;
    const sides = c.shape.radius + p.shape.radius;
    const apart = sides + VEHICLE_PARK_GAP_MILLI;
    const clear = sides + VEHICLE_LANE_GAP_MILLI;
    if (vehicleGap(c.shape, p.shape).d2 < apart * apart) return false;
    if (vehicleGap(c.lane, p.shape).d2 < clear * clear || vehicleGap(c.shape, p.lane).d2 < clear * clear) return false;
  }
  return true;
}

/**
 * The cars at tick 0: one per kind in rules.vehicleFleet (rules.vehicleCount of them; car k is the
 * fleet's kind k when all fit), placed in fleet order (the trucks first: they need the most room).
 * The places a car might park (vehicleSpotCandidates) go in one seeded order that favours the
 * richest places; each car takes the first, kept VEHICLE_SPACING_MILLI from the cars already
 * picked (relaxed to half, then to just room, for any still unplaced), where its kind fits
 * (vehicleSpotFor: open, flat, dry ground with room for its capsule, and a way to drive
 * VEHICLE_DRIVE_OUT_MILLI straight out), with room beside the others and its drive-out lane clear
 * of them (parkRoom). A car on a road faces along it, either way (seeded) when both ways have a
 * way out; one in a place faces its rally point, or the nearest turn from it with a way out. A car
 * with no spot left is left out (the match then has fewer). Only the candidates tried are resolved.
 */
export function spawnVehicles(seed: number, rules: RoyaleRules = ROYALE_RULES_V1, space: RoyaleSpace = royaleSpace()): RoyaleVehicle[] {
  const s = seed >>> 0;
  const rich = new Set(space.world.places.filter((p) => p.lootValue >= RICH_PLACE_LOOT_VALUE).map((p) => p.id));
  const half = floorDiv(VEHICLE_DRIVE_OUT_MILLI, 2);
  const order = vehicleSpotCandidates(space)
    .map((c, i) => {
      const roll = royaleRoll(s, c.x, c.z, SALT.vehicle);
      return { c, i, rank: c.place !== null && rich.has(c.place) ? roll >>> 1 : roll };
    })
    .sort((a, b) => a.rank - b.rank || a.i - b.i);
  const pickAt = (kind: VehicleKind, i: number): ParkPick | null => {
    const spot = vehicleSpotFor(kind, i, rules, space);
    if (!spot) return null;
    const flip = spot.reversible && (royaleRoll(s, spot.x, spot.z, SALT.vehicleFlip) & 1) === 1;
    const heading = flip ? (spot.heading + VEHICLE_HEADING_STEPS / 2) % VEHICLE_HEADING_STEPS : spot.heading;
    const shape = shapeAt(vehicleSpec(rules, kind), spot.x, 0, spot.z, heading);
    const lane = { ...shape, x: shape.x + roundDiv(shape.hx * half, 4096), z: shape.z + roundDiv(shape.hz * half, 4096), spine: shape.spine + half };
    return { spot, kind, heading, shape, lane };
  };
  const fleet = Array.from({ length: rules.vehicleCount }, (_, k) => rules.vehicleFleet[k % rules.vehicleFleet.length]!);
  const picked: (ParkPick | null)[] = fleet.map(() => null);
  for (const spacing of [VEHICLE_SPACING_MILLI, VEHICLE_SPACING_MILLI / 2, 0]) {
    fleet.forEach((kind, k) => {
      if (picked[k]) return;
      for (const { c, i } of order) {
        if (picked.some((p) => p !== null && (p.spot.x - c.x) ** 2 + (p.spot.z - c.z) ** 2 < spacing * spacing)) continue;
        const pick = pickAt(kind, i);
        if (!pick || !parkRoom(pick, picked)) continue;
        picked[k] = pick;
        return;
      }
    });
  }
  return picked
    .filter((p): p is ParkPick => p !== null)
    .map(({ spot, kind, heading }, id): RoyaleVehicle => ({
      id,
      kind,
      x: spot.x,
      y: standY(space, spot.x, spot.z),
      z: spot.z,
      heading,
      speed: 0,
      steer: 0,
      health: vehicleSpec(rules, kind).health,
      driver: null,
      wreckedTick: null,
      rams: [],
    }));
}

function phaseRules(rules: RoyaleRules, phase: number): StormPhaseRules {
  const phases = rules.stormPhases;
  return phase <= phases.length ? phases[phase - 1]! : { ...rules.stormCollapse, radiusMilli: 0 };
}

/**
 * The storm's circles from the seed: the opening circle on Launch Plaza, then one per phase.
 * Each centre is drawn inside the previous circle so the new circle fits wholly inside it
 * (|Δcentre| ≤ previous radius − new radius), on the island's walkable main body; after
 * stormCentreTries misses it keeps the previous centre. The collapse closes on the last centre.
 */
export function stormCircles(seed: number, rules: RoyaleRules = ROYALE_RULES_V1, space: RoyaleSpace = royaleSpace()): StormCircle[] {
  const circles: StormCircle[] = [{ x: 0, z: 0, radius: rules.stormStartRadiusMilli }];
  const count = rules.stormPhases.length + 1;
  for (let phase = 1; phase <= count; phase += 1) {
    const prev = circles[phase - 1]!;
    const radius = phaseRules(rules, phase).radiusMilli;
    const slack = Math.max(0, prev.radius - radius);
    let next: StormCircle = { x: prev.x, z: prev.z, radius };
    for (let attempt = 0; attempt < rules.stormCentreTries && slack > 0 && phase < count; attempt += 1) {
      const dx = (royaleRoll(seed, phase, attempt, SALT.storm) % (2 * slack + 1)) - slack;
      const dz = (royaleRoll(seed, phase, attempt, SALT.stormZ) % (2 * slack + 1)) - slack;
      if (dx * dx + dz * dz > slack * slack) continue;
      if (!onMainBody(space, prev.x + dx, prev.z + dz)) continue;
      next = { x: prev.x + dx, z: prev.z + dz, radius };
      break;
    }
    circles.push(next);
  }
  return circles;
}

/**
 * A new match at tick 0: every entrant on the rocket over Launch Plaza, about to glide to its
 * drop point; loot rolled from the seed onto every world loot spawn (rarer on sheltered spots
 * and hilltops); the storm's circles drawn. Needs at least two entrants.
 */
export function createRoyaleMatch(seed: number, entrants: readonly RoyaleEntrant[], rules: RoyaleRules = ROYALE_RULES_V1): RoyaleState {
  if (entrants.length < 2) throw new Error("a royale needs at least two entrants");
  const w = world();
  const space = royaleSpace(w);
  const s = seed >>> 0;
  const bodies = entrants.map((entrant, index): RoyaleBody => {
    const drop = entrant.drop ?? crowdDropPoint(s, index, w);
    const point = w.dropPoints[drop];
    if (!point) throw new Error(`entrant ${entrant.id}: no drop point ${drop}`);
    return {
      index,
      id: entrant.id,
      stage: "glide",
      x: 0,
      y: rules.launchHeightMilli,
      z: 0,
      airborne: false,
      vy: 0,
      hovering: false,
      wading: false,
      swimming: false,
      climbing: -1,
      drop,
      landX: point.x,
      landZ: point.z,
      diving: false,
      steering: false,
      health: rules.maxHealth,
      shield: rules.startShield,
      weapons: startingWeapons(rules),
      slot: SIDEARM_SLOT,
      ammo: AMMO_KINDS.map((_, kind) => (kind === weaponRules(rules, PISTOL).ammo ? rules.startAmmo : 0)),
      reloadTicks: 0,
      reloadTotal: 0,
      drawTicks: 0,
      aimTicks: 0,
      spray: 0,
      bloom: 0,
      sinceShot: SINCE_SHOT_MAX,
      lastGun: 0,
      fireCooldown: 0,
      charges: { fly: 0, magnet: 0, freeze: 0 },
      abilityCooldown: 0,
      flyTicks: 0,
      magnetTicks: 0,
      frozenTicks: 0,
      aim: 0,
      aimFine: 0,
      landedTick: null,
      knockouts: 0,
      damageDealt: 0,
      damageTaken: 0,
      shotsFired: 0,
      shotsHit: 0,
      headshots: 0,
      placement: null,
      knockedOutBy: null,
      knockedOutTick: null,
      vehicle: -1,
      lastButtons: 0,
    };
  });
  const loot = spawnLoot(s, rules, w);
  const vehicles = spawnVehicles(s, rules, space);
  const circles = stormCircles(s, rules, space);
  const first = phaseRules(rules, 1);
  return {
    version: ROYALE_MATCH_VERSION,
    rules,
    seed: s,
    tick: 0,
    phase: "drop",
    bodies,
    vehicles,
    loot,
    nextLootId: loot.length,
    snow: [],
    nextSnowId: 0,
    storm: {
      circles,
      phase: 1,
      stage: "wait",
      ticksLeft: first.waitTicks,
      x: circles[0]!.x,
      z: circles[0]!.z,
      radius: circles[0]!.radius,
      damagePerSecond: first.damagePerSecond,
    },
    alive: bodies.length,
    knockouts: [],
    events: [],
    result: null,
  };
}

/* ------------------------------------------------------------------ queries */

/** Whether (x, z) is inside the safe circle now (strictly: a closed storm has no inside). */
export function insideStorm(storm: RoyaleStorm, x: number, z: number): boolean {
  const dx = x - storm.x;
  const dz = z - storm.z;
  return dx * dx + dz * dz < storm.radius * storm.radius;
}

/** The circle the storm is closing to (shown on the map during the wait), or the last one once closed. */
export function nextStormCircle(storm: RoyaleStorm): StormCircle {
  return storm.circles[Math.min(storm.phase, storm.circles.length - 1)]!;
}

/** A sinceShot this large means no spray is running (it stops counting here). */
const SINCE_SHOT_MAX = 1000;

/** The rules of gun class `gun` (a WEAPON_CLASSES index). */
export function weaponRules(rules: RoyaleRules, gun: number): WeaponRules {
  return rules.weapons[WEAPON_CLASSES[gun]!];
}

/** What a body lands with: empty primaries and a loaded common pistol. */
function startingWeapons(rules: RoyaleRules): (RoyaleWeapon | null)[] {
  return [null, null, { gun: PISTOL, tier: 0, mag: weaponRules(rules, PISTOL).magazine }];
}

/** The gun in a body's hand (and its rules), or null (an empty slot). */
export function heldWeapon(state: RoyaleState, body: RoyaleBody): { weapon: RoyaleWeapon; rules: WeaponRules } | null {
  const weapon = body.weapons[body.slot];
  return weapon ? { weapon, rules: weaponRules(state.rules, weapon.gun) } : null;
}

/**
 * Dev and tests: puts a loaded gun of class `gun` and rarity `tier` into `slot` (by default where a
 * pickup would put it, else the first primary; the pistol goes to the sidearm) and holds it, ready
 * to fire, with a full reserve of its ammo.
 */
export function giveWeapon(state: RoyaleState, b: RoyaleBody, gun: number, tier = 0, slot = -1): RoyaleWeapon {
  const spec = weaponRules(state.rules, gun);
  const at = slot >= 0 ? slot : gun === PISTOL ? SIDEARM_SLOT : Math.max(0, slotFor(b, gun));
  const weapon = { gun, tier, mag: spec.magazine };
  b.weapons[at] = weapon;
  b.slot = at;
  b.drawTicks = 0;
  b.reloadTicks = 0;
  b.reloadTotal = 0;
  b.ammo[spec.ammo] = state.rules.ammoCap[spec.ammo]!;
  return weapon;
}

/** Rounds left for a gun: its magazine and the reserve of its ammo. */
export function roundsFor(state: RoyaleState, body: RoyaleBody, weapon: RoyaleWeapon): number {
  return weapon.mag + (body.ammo[weaponRules(state.rules, weapon.gun).ammo] ?? 0);
}

/** A gun's damage a bullet (or pellet) at `distance` mm: its rarity's share, the falloff past falloffStartMilli, and the head's. At least 1. */
export function shotDamage(rules: RoyaleRules, weapon: Pick<RoyaleWeapon, "gun" | "tier">, distance: number, head: boolean): number {
  const spec = weaponRules(rules, weapon.gun);
  const tier = rules.tierDamagePermille[weapon.tier] ?? 1000;
  const span = spec.rangeMilli - spec.falloffStartMilli;
  const past = Math.max(0, Math.min(span, distance - spec.falloffStartMilli));
  const falloff = span > 0 ? 1000 - floorDiv((1000 - spec.falloffMinPermille) * past, span) : 1000;
  return Math.max(1, floorDiv(spec.damage * tier * falloff * (head ? spec.headPermille : 1000), 1_000_000_000));
}

/**
 * A shot's spread, sixteenths of an AIM step: from the hip, or aimed in (easing from the hip's to
 * the aimed spread over aimSettleTicks), plus moving, in the air, and the spray's bloom.
 */
export function gunSpread(spec: WeaponRules, aimTicks: number, bloom: number, moving: boolean, airborne: boolean): number {
  let base = spec.spreadHip;
  if (aimTicks > 0) {
    const settled = Math.min(1000, floorDiv(aimTicks * 1000, Math.max(1, spec.aimSettleTicks)));
    base = spec.spreadHip + floorDiv((spec.spreadAim - spec.spreadHip) * settled, 1000);
  }
  return base + (moving ? spec.spreadMove : 0) + (airborne ? spec.spreadAir : 0) + bloom;
}

/** Whether a body can hold a gun up (aim in, shoot): on its feet on the island, not driving, swimming or climbing. */
function armed(b: RoyaleBody): boolean {
  return b.stage === "ground" && b.vehicle < 0 && !b.swimming && b.climbing < 0;
}

/** Whether a body is aimed in this tick: holding aim with a gun up. */
function aimingIn(b: RoyaleBody, input: RoyaleInput | null): boolean {
  return input !== null && ((input.gun ?? 0) & GUN_BUTTON.aim) !== 0 && armed(b) && b.weapons[b.slot] !== null;
}

/** The primary slot a weapon of class `gun` would go into: one holding that class, else the first empty one, else -1. */
function slotFor(body: RoyaleBody, gun: number): number {
  for (let i = 0; i < SIDEARM_SLOT; i += 1) if (body.weapons[i]?.gun === gun) return i;
  for (let i = 0; i < SIDEARM_SLOT; i += 1) if (!body.weapons[i]) return i;
  return -1;
}

/**
 * Whether a body would pick `item` up by walking over it: a weapon for an empty primary slot (of
 * a class it doesn't carry) or a rarer one of a class it carries (it swaps); ammo under its cap;
 * shield or health it lacks; an ability under the cap. Pistols never lie on the floor.
 */
export function wantsLoot(state: RoyaleState, body: RoyaleBody, item: RoyaleLoot): boolean {
  const r = state.rules;
  switch (item.kind) {
    case "weapon": {
      if (item.gun < 0 || item.gun === PISTOL) return false;
      const slot = slotFor(body, item.gun);
      if (slot < 0) return false;
      const carried = body.weapons[slot];
      return carried ? item.tier > carried.tier : true;
    }
    case "ammo":
      return item.tier >= 0 && (body.ammo[item.tier] ?? 0) < (r.ammoCap[item.tier] ?? 0);
    case "shield":
      return body.shield < r.maxShield;
    case "fizz":
      return body.health < r.maxHealth;
    default:
      return body.charges[item.kind] < r.abilityCap;
  }
}

/** FNV-1a (8 hex digits) of the whole state's canonical JSON: the replay check's fingerprint. */
export function royaleStateHash(state: RoyaleState): string {
  return fnv1aHex(stableStringify(state));
}

/* ------------------------------------------------------------------ the step */

/**
 * One tick at 30 Hz: mutates `state` and returns it. `inputs[i]` drives entrant i (null or
 * missing: no input). A finished match is returned unchanged.
 */
export function stepRoyale(state: RoyaleState, inputs: readonly (RoyaleInput | null | undefined)[]): RoyaleState {
  if (state.phase === "over") return state;
  const space = royaleSpace();
  state.tick += 1;
  state.events = [];
  const bodies = state.bodies;
  const frame = bodies.map((b) => {
    const raw = inputs[b.index];
    return raw ? clampRoyaleInput(raw) : null;
  });
  /** The buttons each body gave last tick (a semi-automatic gun fires on a fresh press). */
  const before = bodies.map((b) => b.lastButtons);
  const startHp = bodies.map((b) => b.health + b.shield);
  /** Who (and what) brought each body's health to 0 this tick. */
  const blow: Blows = { by: new Array(bodies.length).fill(undefined), push: [] };

  // Timers, and the aim each entrant gives (a frozen one can't turn; a driver looks along its car).
  for (const b of bodies) {
    if (b.stage === "out") continue;
    if (b.fireCooldown > 0) b.fireCooldown -= 1;
    if (b.drawTicks > 0) b.drawTicks -= 1;
    if (b.abilityCooldown > 0) b.abilityCooldown -= 1;
    if (b.frozenTicks > 0) b.frozenTicks -= 1;
    const input = frame[b.index];
    if (input && b.frozenTicks === 0 && b.vehicle < 0) {
      b.aim = input.aim;
      b.aimFine = input.fine ?? 0;
    }
  }

  // Getting into and out of cars.
  useVehicles(state, space, frame);

  // Abilities.
  for (const b of bodies) {
    const input = frame[b.index];
    const ability = input ? abilityOf(input) : null;
    if (ability) useAbility(state, space, b, ability);
  }

  // Movement: on foot (and in the air), then the cars with their drivers, then everyone eased apart.
  for (const b of bodies) {
    if (b.stage === "glide") glide(state, space, b, frame[b.index] ?? null);
    else if (b.stage === "ground" && b.vehicle < 0) moveBody(state, space, b, b.frozenTicks > 0 ? null : (frame[b.index] ?? null));
  }
  driveVehicles(state, space, frame, blow);
  separate(state, space);

  pullAndPickUp(state, space);
  handleGuns(state, frame);
  shoot(state, frame, before);
  flySnow(state, space, blow);
  stepStorm(state, blow);
  knockOut(state, space, startHp, blow);

  if (state.phase === "drop" && !bodies.some((b) => b.stage === "glide")) state.phase = "play";
  if (state.alive <= 1) finish(state);
  return state;
}

/* ------------------------------------------------------------------ the drop */

/** Whether a glider letting go of the stick over (x, z) can dive straight down there. */
function canDiveAt(space: RoyaleSpace, x: number, z: number): boolean {
  return footingAt(space, x, z) !== FOOTING.none && onMainBody(space, x, z) && structureAt(space, x, z, 3000) === null;
}

function nearestDropPoint(w: World, x: number, z: number): { x: number; z: number } {
  let best = w.dropPoints[0]!;
  let bestD = -1;
  for (const p of w.dropPoints) {
    const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
    if (bestD < 0 || d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

function clampGrid(v: number): number {
  return v < ORIGIN_MILLI ? ORIGIN_MILLI : v > HALF_EXTENT_MILLI ? HALF_EXTENT_MILLI : v;
}

/** A steering glider stays this far inside the safe circle: it can't glide out to sea. */
const GLIDE_STORM_MARGIN_MILLI = 8000;

/** How far from the island's centre a glider may steer: just past the furthest drop point, over the beach. */
const GLIDE_ISLAND_SLACK_MILLI = 6000;
let islandReach = -1;

function glideReach(w: World): number {
  if (islandReach < 0) islandReach = Math.max(...w.dropPoints.map((p) => lengthMilli(p.x, p.z))) + GLIDE_ISLAND_SLACK_MILLI;
  return islandReach;
}

/** Pulls (x, z) back inside a circle (cx, cz, limit) when it has strayed out. */
function clampToCircle(b: RoyaleBody, cx: number, cz: number, limit: number): void {
  const dx = b.x - cx;
  const dz = b.z - cz;
  const d = lengthMilli(dx, dz);
  if (d <= limit || d === 0) return;
  b.x = cx + roundDiv(dx * limit, d);
  b.z = cz + roundDiv(dz * limit, d);
}

/** A steering glider stays over the island and inside the safe circle (shrunk by `margin`). */
function keepInsideStorm(state: RoyaleState, b: RoyaleBody, margin: number): void {
  const st = state.storm;
  clampToCircle(b, st.x, st.z, Math.max(0, st.radius - margin));
  clampToCircle(b, 0, 0, glideReach(royaleSpace().world));
}

/** Eases a glider's vertical speed toward `want` (negative: down), by glideEaseMilli a tick, or glideBrakeMilli to slow a fall. */
function easeSink(r: RoyaleRules, b: RoyaleBody, want: number): void {
  b.vy = want < b.vy ? Math.max(want, b.vy - r.glideEaseMilli) : Math.min(want, b.vy + r.glideBrakeMilli);
}

/** The sink a glider heading for `sink` allows itself `height` over the ground: from glideFlareMilli down it flares, to glideTouchMilli at the ground. */
function flaredSink(r: RoyaleRules, sink: number, height: number): number {
  if (height >= r.glideFlareMilli || sink <= r.glideTouchMilli) return sink;
  return r.glideTouchMilli + floorDiv((sink - r.glideTouchMilli) * Math.max(0, height), r.glideFlareMilli);
}

/** A glider is down: on its feet (or swimming) at y. */
function touchDown(state: RoyaleState, b: RoyaleBody, y: number, footing: Footing): void {
  const speed = Math.max(0, -b.vy);
  b.y = y;
  b.vy = 0;
  b.stage = "ground";
  b.airborne = false;
  b.steering = false;
  b.landedTick = state.tick;
  b.wading = footing === FOOTING.wade;
  b.swimming = footing === FOOTING.swim;
  state.events.push({ kind: "land", who: b.index, speed });
}

/**
 * The glide: toward the landing spot at glideMilli, sinking glideSinkMilli a tick but staying
 * glideClearanceMilli over the ground; over the spot, a drop onto it at up to diveMilli. The stick
 * steers instead (until glideMaxTicks), coming down at glideSteerSinkMilli; with sprint held (the
 * stick or not) it's a dive: down at glideDiveSinkMilli, slower over the ground
 * (glideDivePermille at full dive), still steering. Letting go drops where it is when it can land
 * there, else at the nearest drop point. The vertical speed (b.vy, negative down) eases between
 * these, and the last glideFlareMilli are a flare, whatever the speed.
 */
function glide(state: RoyaleState, space: RoyaleSpace, b: RoyaleBody, input: RoyaleInput | null): void {
  const r = state.rules;
  const dive = input !== null && (input.buttons & BUTTON.sprint) !== 0;
  const steer = input !== null && (dive || input.moveX !== 0 || input.moveZ !== 0) && state.tick <= r.glideMaxTicks;
  if (steer) {
    // The faster it falls past a plain steer, the less it covers.
    const fall = Math.max(0, Math.min(r.glideDiveSinkMilli, -b.vy) - r.glideSteerSinkMilli);
    const pace = 1000 - floorDiv((1000 - r.glideDivePermille) * fall, r.glideDiveSinkMilli - r.glideSteerSinkMilli);
    const [vx, vz] = stickVelocity(input.moveX, input.moveZ, roundDiv(r.glideMilli * pace, 1000));
    b.x = clampGrid(b.x + vx);
    b.z = clampGrid(b.z + vz);
    keepInsideStorm(state, b, GLIDE_STORM_MARGIN_MILLI);
    b.steering = true;
    b.diving = false;
    // Steering always comes down, and touches down where you are; over a roof or a cliff face it
    // skims until there's footing.
    const below = standY(space, b.x, b.z);
    const floor = Math.max(below, WATER_LEVEL_MILLI);
    const probe = { y: 0 };
    let footing: Footing = FOOTING.none;
    if (b.y - floor <= r.glideSkimMilli) {
      footing = footingFor(space, b.x, b.z, below, r.swimDepthMilli, probe);
      const clear = structureAt(space, b.x, b.z, 1500) === null && carAt(carContext(state), b.x, b.z, probe.y, r.bodyRadiusMilli) < 0;
      if (footing === FOOTING.none || footing === FOOTING.top || !clear) {
        easeSink(r, b, r.glideSkimRiseMilli);
        b.y = Math.max(b.y + b.vy, floor);
        return;
      }
    }
    easeSink(r, b, -flaredSink(r, dive ? r.glideDiveSinkMilli : r.glideSteerSinkMilli, b.y - floor));
    b.y += b.vy;
    if (b.y > floor) return;
    if (footing === FOOTING.none) {
      // Down through the whole skim height in one tick: it lands (or skims) on the next.
      b.y = floor;
      return;
    }
    b.landX = b.x;
    b.landZ = b.z;
    touchDown(state, b, probe.y, footing);
    return;
  }
  if (b.steering) {
    b.steering = false;
    const spot = canDiveAt(space, b.x, b.z) ? { x: b.x, z: b.z } : nearestDropPoint(space.world, b.x, b.z);
    b.landX = spot.x;
    b.landZ = spot.z;
  }
  if (!b.diving) {
    const dx = b.landX - b.x;
    const dz = b.landZ - b.z;
    const distance = lengthMilli(dx, dz);
    if (distance <= r.glideMilli) {
      b.x = b.landX;
      b.z = b.landZ;
      b.diving = true;
    } else {
      b.x += roundDiv(dx * r.glideMilli, distance);
      b.z += roundDiv(dz * r.glideMilli, distance);
    }
  }
  const ground = standY(space, b.x, b.z);
  if (b.diving) {
    easeSink(r, b, -flaredSink(r, r.diveMilli, b.y - ground));
    b.y += b.vy;
    if (b.y <= ground) touchDown(state, b, ground, footingAt(space, b.x, b.z) === FOOTING.wade ? FOOTING.wade : FOOTING.land);
    return;
  }
  easeSink(r, b, -r.glideSinkMilli);
  const lowest = Math.max(ground, WATER_LEVEL_MILLI) + r.glideClearanceMilli;
  b.y += b.vy;
  if (b.y < lowest) {
    b.y = lowest;
    b.vy = 0;
  }
}

/* ------------------------------------------------------------------ movement */

/**
 * The round thing (a trunk, a rock, a cylinder footprint, or a car within `cars`: the nearest
 * point of its spine) blocking (x, z) for a body of `radius` at height y (or `bodyY` for the
 * cars), if any. A body glides round it.
 */
function roundBlocker(
  space: RoyaleSpace,
  x: number,
  z: number,
  y: number | null,
  radius: number,
  cars: CarContext | null,
  bodyY: number,
): { x: number; z: number } | null {
  const trunk = trunkAt(space, x, z, radius, y);
  if (trunk) return trunk;
  const s = structureAt(space, x, z, radius, y);
  if (s && s.shape === "cylinder") return s;
  if (!cars) return null;
  const c = cars.shapes[carAt(cars, x, z, bodyY, radius)];
  if (!c) return null;
  const [px, pz] = spineNearest(c, x, z);
  return { x: px, z: pz };
}

/** The cars a moving body steers round (their shapes where they are, by index), and the one (an index, or -1) it ignores. */
interface CarContext {
  shapes: readonly VehicleShape[];
  ignore: number;
}

function carContext(state: RoyaleState, ignore = -1): CarContext {
  return { shapes: state.vehicles.map((car) => vehicleShape(state.rules, car)), ignore };
}

/** No cars to steer round. */
const NO_CARS: CarContext = { shapes: [], ignore: -1 };

/** Whether something standing at height y is level with a car (shape s): either's base within the car's height of the other's. */
function sameLevel(y: number, s: VehicleShape): boolean {
  return y < s.y + s.height && y + s.height > s.y;
}

/** Whether (x, z) is too far from a car's centre to be within `reach` of its spine (a quick bounding test). */
function outOfReach(s: VehicleShape, x: number, z: number, reach: number): boolean {
  const bound = s.spine + reach;
  return Math.abs(x - s.x) >= bound || Math.abs(z - s.z) >= bound;
}

/** The car (an index) whose capsule, grown by `radius`, holds (x, z) for something at height y, or -1. */
function carAt(cars: CarContext, x: number, z: number, y: number, radius: number): number {
  for (let i = 0; i < cars.shapes.length; i += 1) {
    if (i === cars.ignore) continue;
    const c = cars.shapes[i]!;
    const reach = c.radius + radius;
    if (outOfReach(c, x, z, reach) || !sameLevel(y, c)) continue;
    if (spineDistance2(c, x, z) < reach * reach) return i;
  }
  return -1;
}

/**
 * Whether a car blocks a body of `radius` at height y stepping from (fromX, fromZ) to (x, z): a
 * step into a car's capsule (grown by the radius) is blocked unless it leads out of it (no nearer
 * its spine), so nobody walks into a car and nobody caught inside one is ever stuck.
 */
function carBlocks(cars: CarContext, fromX: number, fromZ: number, x: number, z: number, y: number, radius: number): boolean {
  for (let i = 0; i < cars.shapes.length; i += 1) {
    if (i === cars.ignore) continue;
    const c = cars.shapes[i]!;
    const reach = c.radius + radius;
    if (outOfReach(c, x, z, reach) || !sameLevel(y, c)) continue;
    const d2 = spineDistance2(c, x, z);
    if (d2 >= reach * reach) continue;
    if (d2 < spineDistance2(c, fromX, fromZ)) return true;
  }
  return false;
}

/**
 * Moves b by (vx, vz) where `free` allows: the whole step; else along the round thing in the
 * way (a body glides round a trunk, a tank or a car); else one axis at a time, the larger first
 * (it slides along a wall).
 */
function tryMove(
  space: RoyaleSpace,
  b: RoyaleBody,
  vx: number,
  vz: number,
  radius: number,
  airY: number | null,
  free: (x: number, z: number) => boolean,
  cars: CarContext | null = null,
): void {
  if (vx === 0 && vz === 0) return;
  const tx = b.x + vx;
  const tz = b.z + vz;
  if (free(tx, tz)) {
    b.x = tx;
    b.z = tz;
    return;
  }
  const round = roundBlocker(space, tx, tz, airY, radius, cars, b.y);
  if (round) {
    const nx = b.x - round.x;
    const nz = b.z - round.z;
    const n2 = nx * nx + nz * nz;
    const into = vx * nx + vz * nz;
    if (n2 > 0 && into < 0) {
      const sx = vx - roundDiv(into * nx, n2);
      const sz = vz - roundDiv(into * nz, n2);
      if ((sx !== 0 || sz !== 0) && free(b.x + sx, b.z + sz)) {
        b.x += sx;
        b.z += sz;
        return;
      }
    }
  }
  const xFirst = Math.abs(vx) >= Math.abs(vz);
  for (const axis of xFirst ? [0, 1] : [1, 0]) {
    if (axis === 0 && vx !== 0 && free(b.x + vx, b.z)) {
      b.x += vx;
      return;
    }
    if (axis === 1 && vz !== 0 && free(b.x, b.z + vz)) {
      b.z += vz;
      return;
    }
  }
}

/** The most a crowded body is eased aside in a tick (mm): 1.8 m/s, a shuffle, not a shove. */
const SEPARATION_STEP_MILLI = 60;

/**
 * Bodies on their feet don't stand inside each other: a pair closer than two body radii eases
 * apart, each half the overlap (at most SEPARATION_STEP_MILLI a tick), through the same
 * walkability checks as walking, so nobody is pushed into a wall, off a ledge or into deep water.
 * A pair on exactly the same spot parts along a direction fixed by their indexes. In index
 * order, integer maths: deterministic.
 */
function separate(state: RoyaleState, space: RoyaleSpace): void {
  const rules = state.rules;
  const radius = rules.bodyRadiusMilli;
  const reach = radius * 2;
  const bodies = state.bodies;
  const cars = carContext(state);
  for (let i = 0; i < bodies.length; i += 1) {
    const a = bodies[i]!;
    if (a.stage !== "ground" || a.airborne || a.climbing >= 0 || a.vehicle >= 0) continue;
    for (let j = i + 1; j < bodies.length; j += 1) {
      const c = bodies[j]!;
      if (c.stage !== "ground" || c.airborne || c.climbing >= 0 || c.vehicle >= 0 || Math.abs(a.y - c.y) > rules.stepUpMilli * 3) continue;
      let dx = c.x - a.x;
      let dz = c.z - a.z;
      if (Math.abs(dx) >= reach || Math.abs(dz) >= reach) continue;
      let d = isqrt(dx * dx + dz * dz);
      if (d >= reach) continue;
      const overlap = reach - d;
      if (d === 0) {
        [dx, dz] = aimVector16((i * 37 + j * 11) % (AIM_STEPS * 16));
        d = Math.max(1, isqrt(dx * dx + dz * dz));
      }
      const push = Math.min(SEPARATION_STEP_MILLI, Math.ceil(overlap / 2));
      const px = roundDiv(dx * push, d);
      const pz = roundDiv(dz * push, d);
      nudge(space, rules, a, -px, -pz, cars);
      nudge(space, rules, c, px, pz, cars);
    }
  }
  separateCars(state, space);
  clearCars(state, space);
}

/** The most a body caught inside a car's capsule (a landing on it) is eased out in a tick (mm). */
const CAR_CLEAR_STEP_MILLI = 250;
/** The most two overlapping cars are eased apart in a tick (mm). */
const CAR_SEPARATION_STEP_MILLI = 100;

/**
 * Cars don't stand inside each other: a pair whose capsules overlap (on the same level) eases
 * apart along the line between the nearest points of their spines, each half the overlap (at most
 * CAR_SEPARATION_STEP_MILLI a tick, a wreck not at all), onto ground a car can sit on. A car on
 * the move never drives into another (moveVehicle), so this only settles what nothing else
 * prevents. In index order: deterministic.
 */
function separateCars(state: RoyaleState, space: RoyaleSpace): void {
  const r = state.rules;
  const cars = state.vehicles;
  for (let i = 0; i < cars.length; i += 1) {
    const a = cars[i]!;
    for (let j = i + 1; j < cars.length; j += 1) {
      const c = cars[j]!;
      const sa = vehicleShape(r, a);
      const sc = vehicleShape(r, c);
      const reach = sa.radius + sc.radius;
      const bound = shapeReach(sa) + shapeReach(sc);
      if (Math.abs(sc.x - sa.x) >= bound || Math.abs(sc.z - sa.z) >= bound || !shapesLevel(sa, sc)) continue;
      const gap = vehicleGap(sa, sc);
      if (gap.d2 >= reach * reach) continue;
      let dx = gap.bx - gap.ax;
      let dz = gap.bz - gap.az;
      const overlap = reach - isqrt(gap.d2);
      if (dx === 0 && dz === 0) [dx, dz] = [c.x - a.x, c.z - a.z];
      if (dx === 0 && dz === 0) [dx, dz] = aimVector16((i * 37 + j * 11) % (AIM_STEPS * 16));
      const d = Math.max(1, isqrt(dx * dx + dz * dz));
      const push = Math.min(CAR_SEPARATION_STEP_MILLI, Math.ceil(overlap / 2));
      const px = roundDiv(dx * push, d);
      const pz = roundDiv(dz * push, d);
      shiftCar(state, space, a, -px, -pz);
      shiftCar(state, space, c, px, pz);
    }
  }
}

/** Shifts a car (not a wreck) by (vx, vz) where it can sit, its driver with it. */
function shiftCar(state: RoyaleState, space: RoyaleSpace, car: RoyaleVehicle, vx: number, vz: number): void {
  if (car.wreckedTick !== null || (vx === 0 && vz === 0)) return;
  const y = vehicleGround(space, state.rules, car.kind, car.x + vx, car.z + vz, car.heading, car.y, 0);
  if (y === null) return;
  car.x += vx;
  car.z += vz;
  car.y = y;
  if (car.driver !== null) seat(state.bodies[car.driver]!, car);
}

/**
 * Nobody on their feet stays inside a car's capsule (a body lands on one, or a car eases or turns
 * into one): each is eased out from the nearest point of the car's spine (off its side, by index,
 * from right on it) by up to CAR_CLEAR_STEP_MILLI a tick, through the same checks as walking. A
 * step out of a car is never blocked (carBlocks), so it can walk out too.
 */
function clearCars(state: RoyaleState, space: RoyaleSpace): void {
  const r = state.rules;
  const cars = carContext(state);
  for (const b of state.bodies) {
    if (b.stage !== "ground" || b.vehicle >= 0 || b.airborne || b.climbing >= 0) continue;
    for (let i = 0; i < cars.shapes.length; i += 1) {
      const c = cars.shapes[i]!;
      const reach = c.radius + r.bodyRadiusMilli;
      if (outOfReach(c, b.x, b.z, reach) || !sameLevel(b.y, c)) continue;
      const d2 = spineDistance2(c, b.x, b.z);
      if (d2 >= reach * reach) continue;
      const overlap = reach - isqrt(d2);
      const [px, pz] = spineNearest(c, b.x, b.z);
      let dx = b.x - px;
      let dz = b.z - pz;
      if (dx === 0 && dz === 0) [dx, dz] = (b.index + i) % 2 === 0 ? [c.hz, -c.hx] : [-c.hz, c.hx];
      const d = Math.max(1, isqrt(dx * dx + dz * dz));
      const push = Math.min(CAR_CLEAR_STEP_MILLI, overlap);
      nudge(space, r, b, roundDiv(dx * push, d), roundDiv(dz * push, d), cars);
    }
  }
}

/** Scratch for footingFor's surface height (one query at a time, no allocation). */
const probe: SurfaceProbe = { y: 0 };

/** What a body at height y is on over (x, z) (FOOTING), with the height its feet go to in `probe.y`. */
function footingHere(space: RoyaleSpace, rules: RoyaleRules, x: number, z: number, y: number): Footing {
  return footingFor(space, x, z, y, rules.swimDepthMilli, probe);
}

/**
 * Eases a body on its feet (or a swimmer) aside onto the same kind of footing (a walker never
 * into deep water, a swimmer never out of it) within a step up or down, and onto its surface;
 * never into a car (`cars`).
 */
function nudge(space: RoyaleSpace, rules: RoyaleRules, b: RoyaleBody, vx: number, vz: number, cars: CarContext): void {
  const level = (x: number, z: number) => {
    const footing = footingHere(space, rules, x, z, b.y);
    if (footing === FOOTING.none || (footing === FOOTING.swim) !== b.swimming) return false;
    const rise = probe.y - b.y;
    return rise <= rules.stepUpMilli && rise >= -rules.stepDownMilli && !carBlocks(cars, b.x, b.z, x, z, b.y, rules.bodyRadiusMilli);
  };
  const x = b.x;
  const z = b.z;
  tryMove(space, b, vx, vz, rules.bodyRadiusMilli, null, level, cars);
  if (b.x === x && b.z === z) return;
  const footing = footingHere(space, rules, b.x, b.z, b.y);
  b.y = probe.y;
  b.wading = footing === FOOTING.wade;
}

/** Walking: onto anything it can stand or swim on, no more than a step up (any way down: deeper, it falls), never into a car. */
function groundFree(space: RoyaleSpace, rules: RoyaleRules, b: RoyaleBody, cars: CarContext): (x: number, z: number) => boolean {
  return (x, z) =>
    footingHere(space, rules, x, z, b.y) !== FOOTING.none && probe.y - b.y <= rules.stepUpMilli && !carBlocks(cars, b.x, b.z, x, z, b.y, rules.bodyRadiusMilli);
}

/** Swimming: on through the water, or out onto ground no more than a step over the water's surface (never into a car). */
function swimFree(space: RoyaleSpace, rules: RoyaleRules, b: RoyaleBody, cars: CarContext): (x: number, z: number) => boolean {
  return (x, z) => {
    if (carBlocks(cars, b.x, b.z, x, z, b.y, rules.bodyRadiusMilli)) return false;
    const footing = footingHere(space, rules, x, z, b.y);
    if (footing === FOOTING.swim) return true;
    return footing !== FOOTING.none && probe.y <= WATER_LEVEL_MILLI + rules.stepUpMilli;
  };
}

/** The highest thing under a body at height y over (x, z): the ground, the water, or a solid's top (a roof, a climbable's top). */
function groundUnder(space: RoyaleSpace, x: number, z: number, y: number): number {
  const solid = solidFloorAt(space, x, z, y);
  const ground = Math.max(standY(space, x, z), WATER_LEVEL_MILLI);
  return solid !== null && solid > ground ? solid : ground;
}

function airFree(space: RoyaleSpace, rules: RoyaleRules, b: RoyaleBody, cars: CarContext): (x: number, z: number) => boolean {
  const radius = rules.bodyRadiusMilli;
  return (x, z) =>
    insideGrid(x, z) &&
    standY(space, x, z) <= b.y + rules.stepUpMilli &&
    structureAt(space, x, z, radius, b.y) === null &&
    trunkAt(space, x, z, radius, b.y) === null &&
    !carBlocks(cars, b.x, b.z, x, z, b.y, radius);
}

/**
 * One tick on the island. Walking: stick × pace (jog, sprint unless firing, or wade), into
 * places it can stand on and no more than stepUpMilli higher; it follows the ground down a
 * stepDownMilli step and falls off anything deeper. Into deep water it swims (swim): slower,
 * feet swimDepthMilli under the surface, until it reaches ground it can climb out on. Jump:
 * jumpVelocityMilli up, gravityMilli down a tick (not while swimming). Flying (Fly): toward
 * flyLiftMilli over the ground below and ahead. In the air it may cross anything it clears, and
 * lands where it can stand or swim: elsewhere it holds hoverMilli over the ground (or the water)
 * and drifts to the nearest landing unless steered.
 */
function moveBody(state: RoyaleState, space: RoyaleSpace, b: RoyaleBody, input: RoyaleInput | null): void {
  const r = state.rules;
  const radius = r.bodyRadiusMilli;
  const stick = input !== null && (input.moveX !== 0 || input.moveZ !== 0);
  const cars = carContext(state);

  if (b.flyTicks > 0) {
    b.flyTicks -= 1;
    b.airborne = true;
    b.hovering = false;
    b.swimming = false;
    b.vy = 0;
    let ahead = groundUnder(space, b.x, b.z, b.y);
    let vx = 0;
    let vz = 0;
    if (stick) {
      [vx, vz] = stickVelocity(input.moveX, input.moveZ, roundDiv(r.runMilli * r.flyPermille, 1000));
      const [ux, uz] = stickVelocity(input.moveX, input.moveZ, 2000);
      ahead = Math.max(ahead, groundUnder(space, b.x + ux, b.z + uz, b.y));
    }
    const cruise = ahead + r.flyLiftMilli;
    b.y += Math.max(-r.flyClimbMilli, Math.min(r.flyClimbMilli, cruise - b.y));
    tryMove(space, b, vx, vz, radius, b.y, airFree(space, r, b, cars), cars);
    b.wading = false;
    return;
  }

  if (b.climbing >= 0) {
    climbLadder(state, space, b, input);
    return;
  }

  if (b.swimming) {
    if (stick) {
      const [vx, vz] = stickVelocity(input.moveX, input.moveZ, roundDiv(r.runMilli * r.swimPermille, 1000));
      tryMove(space, b, vx, vz, radius, null, swimFree(space, r, b, cars), cars);
    }
    const footing = footingHere(space, r, b.x, b.z, b.y);
    if (footing !== FOOTING.none) {
      // Still in the water, or climbed out onto the shore (it walks from the next tick).
      b.y = probe.y;
      b.swimming = footing === FOOTING.swim;
      b.wading = footing === FOOTING.wade;
    }
    return;
  }

  // Walking into a ladder's face at its foot, or back over its head from the top, takes hold of it.
  if (stick && !b.airborne) {
    const climb = ladderToGrab(state, space, b, input.moveX, input.moveZ);
    if (climb >= 0) {
      const ladder = space.world.climbs[climb]!.ladder;
      b.climbing = climb;
      b.x = ladder.x;
      b.z = ladder.z;
      b.wading = false;
      return;
    }
  }

  if (stick || (b.airborne && b.hovering)) {
    let vx: number;
    let vz: number;
    if (stick) {
      // No sprint on a tick you fire, or aimed in (which walks at the gun's aimPacePermille).
      const aimed = aimingIn(b, input);
      const sprint = (input.buttons & BUTTON.sprint) !== 0 && (input.buttons & BUTTON.fire) === 0 && !aimed;
      let permille = b.wading && !b.airborne ? r.wadePermille : sprint ? r.sprintPermille : 1000;
      if (aimed) permille = Math.min(permille, weaponRules(r, b.weapons[b.slot]!.gun).aimPacePermille);
      [vx, vz] = stickVelocity(input.moveX, input.moveZ, roundDiv(r.runMilli * permille, 1000));
    } else {
      // Hovering with no stick: drift to the nearest landing (no further than it, so it settles there).
      const spot = nearestLanding(space, b.x, b.z);
      const [mx, mz] = stickToward(spot.x - b.x, spot.z - b.z);
      [vx, vz] = stickVelocity(mx, mz, Math.min(r.runMilli, lengthMilli(spot.x - b.x, spot.z - b.z)));
    }
    if (b.airborne && b.hovering && footingHere(space, r, b.x, b.z, b.y) === FOOTING.none) {
      // Over ground it can't stand on, a hover climbs (at Fly's rate) to stay hoverMilli over the
      // ground of its next step, so it never sticks under a ledge on the way to a landing.
      const want = groundUnder(space, b.x + vx, b.z + vz, b.y) + r.hoverMilli;
      if (want > b.y) {
        b.y = Math.min(want, b.y + r.flyClimbMilli);
        b.vy = 0;
      }
    }
    // A hover drifting to its landing ignores the cars (it lands, then is eased out of one it lands on).
    const near = stick ? cars : NO_CARS;
    if (b.airborne) tryMove(space, b, vx, vz, radius, b.y, airFree(space, r, b, near), near);
    else tryMove(space, b, vx, vz, radius, null, groundFree(space, r, b, cars), cars);
  }

  if (!b.airborne) {
    const footing = footingHere(space, r, b.x, b.z, b.y);
    const ground = footing === FOOTING.none ? standY(space, b.x, b.z) : probe.y;
    if (b.y - ground > r.stepDownMilli) {
      b.airborne = true;
      b.vy = 0;
    } else {
      b.y = ground;
      b.swimming = footing === FOOTING.swim;
      if (!b.swimming && input && (input.buttons & BUTTON.jump) !== 0) {
        b.airborne = true;
        b.vy = r.jumpVelocityMilli;
      }
    }
  }
  if (b.airborne) {
    const footing = footingHere(space, r, b.x, b.z, b.y);
    let floor = footing !== FOOTING.none ? probe.y : groundUnder(space, b.x, b.z, b.y) + r.hoverMilli;
    // Falling onto a trunk or a rock (its centre over one, from above its top): it holds over the
    // top, like over ground it can't stand on, and drifts to a landing instead of falling into it.
    const trunk = trunkAt(space, b.x, b.z, 0, null);
    const overTrunk = trunk !== null && b.y >= trunk.y + TRUNK_HEIGHT_MILLI && trunk.y + TRUNK_HEIGHT_MILLI + r.hoverMilli > floor;
    if (overTrunk) floor = trunk.y + TRUNK_HEIGHT_MILLI + r.hoverMilli;
    const next = b.y + b.vy;
    const speed = -b.vy;
    b.vy = Math.max(b.vy - r.gravityMilli, -r.maxFallMilli);
    if (next <= floor) {
      b.y = floor;
      b.vy = 0;
      b.airborne = overTrunk || footing === FOOTING.none;
      b.hovering = overTrunk || footing === FOOTING.none;
      b.swimming = !overTrunk && footing === FOOTING.swim;
      if (!b.airborne && speed >= r.hardFallMilli) state.events.push({ kind: "land", who: b.index, speed });
    } else {
      b.y = next;
    }
  }
  b.wading = !b.airborne && !b.swimming && footingAt(space, b.x, b.z) === FOOTING.wade;
}

/* ------------------------------------------------------------------ ladders */

/** Whether a stick (mx, mz) points along (nx, nz) within 45° (cos 45° ≈ 707/1000). */
function stickAlong(mx: number, mz: number, nx: number, nz: number): boolean {
  const dot = mx * nx + mz * nz;
  return dot > 0 && dot * dot * 1_000_000 >= (mx * mx + mz * mz) * 500_000;
}

/**
 * The ladder (a climb index) a body on its feet takes hold of with this stick, or -1: walking
 * into a ladder's face within ladderReachMilli of its foot (and level with it), or, on a top,
 * walking back out over the ladder's head within ladderReachMilli of where it steps on.
 */
function ladderToGrab(state: RoyaleState, space: RoyaleSpace, b: RoyaleBody, mx: number, mz: number): number {
  const r = state.rules;
  const reach2 = r.ladderReachMilli * r.ladderReachMilli;
  const climbs = space.world.climbs;
  for (let i = 0; i < climbs.length; i += 1) {
    const ladder = climbs[i]!.ladder;
    const [nx, nz] = FACE_DIRS[ladder.facing]!;
    // At the foot, pushing into the face.
    const fx = b.x - ladder.x;
    const fz = b.z - ladder.z;
    if (fx * fx + fz * fz <= reach2 && Math.abs(b.y - ladder.bottom) <= r.stepUpMilli && stickAlong(mx, mz, -nx, -nz)) return i;
    // On the top by its head, pushing out over the edge.
    const tx = b.x - ladder.topX;
    const tz = b.z - ladder.topZ;
    if (tx * tx + tz * tz <= reach2 && b.y === ladder.top && stickAlong(mx, mz, nx, nz) && topAt(space, b.x, b.z, b.y) === i) return i;
  }
  return -1;
}

/**
 * One tick on a ladder: the stick toward the face climbs climbMilli up, away from it climbs
 * down (sideways does nothing). Past the top it steps onto the top; at the foot it stands on
 * the ground. Jump lets go: it falls from where it hangs.
 */
function climbLadder(state: RoyaleState, space: RoyaleSpace, b: RoyaleBody, input: RoyaleInput | null): void {
  const r = state.rules;
  const climb = space.world.climbs[b.climbing]!;
  const ladder = climb.ladder;
  b.airborne = false;
  b.hovering = false;
  b.swimming = false;
  b.wading = false;
  b.vy = 0;
  if (!input) return;
  const [nx, nz] = FACE_DIRS[ladder.facing]!;
  if ((input.buttons & BUTTON.jump) !== 0) {
    b.climbing = -1;
    b.airborne = true;
    // Clear the rails when letting go; falling against the face looked like a stuck climb.
    const push = r.bodyRadiusMilli + 80;
    b.x += nx * push;
    b.z += nz * push;
    return;
  }
  if (stickAlong(input.moveX, input.moveZ, -nx, -nz)) b.y += r.climbMilli;
  else if (stickAlong(input.moveX, input.moveZ, nx, nz)) b.y -= r.climbMilli;
  else return;
  if (b.y >= ladder.top) {
    b.climbing = -1;
    b.x = ladder.topX;
    b.z = ladder.topZ;
    b.y = climb.top.y;
  } else if (b.y <= ladder.bottom) {
    b.climbing = -1;
    const footing = footingHere(space, r, b.x, b.z, ladder.bottom);
    b.y = footing === FOOTING.none ? ladder.bottom : probe.y;
    b.wading = footing === FOOTING.wade;
  }
}

/* ------------------------------------------------------------------ cars */

/**
 * The car (index into state.vehicles) a use press would get b into, or -1: b on its feet on the
 * island (not in the air, swimming, climbing, frozen or driving already), and the nearest car
 * nobody drives and nobody has wrecked whose side (its capsule's rim) is within
 * vehicleEnterReachMilli of b's centre and within vehicleEnterRiseMilli in height (the lowest index
 * on a tie). The client's "get in" prompt can show from this.
 */
export function vehicleToEnter(state: RoyaleState, b: RoyaleBody): number {
  if (b.stage !== "ground" || b.vehicle >= 0 || b.airborne || b.swimming || b.climbing >= 0 || b.flyTicks > 0 || b.frozenTicks > 0) return -1;
  const r = state.rules;
  let best = -1;
  let bestD = 0;
  state.vehicles.forEach((car, i) => {
    if (car.driver !== null || car.wreckedTick !== null || Math.abs(car.y - b.y) > r.vehicleEnterRiseMilli) return;
    const s = vehicleShape(r, car);
    if (outOfReach(s, b.x, b.z, s.radius + r.vehicleEnterReachMilli)) return;
    const d = isqrt(spineDistance2(s, b.x, b.z)) - s.radius;
    if (d > r.vehicleEnterReachMilli || (best >= 0 && d >= bestD)) return;
    best = i;
    bestD = d;
  });
  return best;
}

/**
 * The use button, on the tick it's pressed (not held from the tick before): on foot, it gets into
 * vehicleToEnter's car; driving, it gets out to a free spot beside the car (exitSpot), or stays
 * in when there's none. A frozen body can't do either. In entrant order, so of two pressing for
 * one car, the first gets it.
 */
function useVehicles(state: RoyaleState, space: RoyaleSpace, frame: readonly (RoyaleInput | null)[]): void {
  for (const b of state.bodies) {
    const buttons = frame[b.index]?.buttons ?? 0;
    const pressed = (buttons & ROYALE_USE_BUTTON) !== 0 && (b.lastButtons & ROYALE_USE_BUTTON) === 0;
    b.lastButtons = buttons;
    if (!pressed || b.stage !== "ground" || b.frozenTicks > 0) continue;
    if (b.vehicle >= 0) {
      leaveVehicle(state, space, b, false);
      continue;
    }
    const car = vehicleToEnter(state, b);
    if (car < 0) {
      // No car to get into: swap the gun in hand for the one on the floor.
      const item = weaponToSwap(state, b);
      if (item) swapWeapon(state, b, item);
      continue;
    }
    state.vehicles[car]!.driver = b.index;
    b.vehicle = car;
    seat(b, state.vehicles[car]!);
    state.events.push({ kind: "vehicle", who: b.index, vehicle: car, action: "enter" });
  }
}

/** A driver sits at its car's centre, on its feet (not wading, swimming, climbing or in the air), looking along it. */
function seat(b: RoyaleBody, car: RoyaleVehicle): void {
  b.x = car.x;
  b.y = car.y;
  b.z = car.z;
  b.aim = headingAimStep(car.heading);
  b.aimFine = 0;
  b.airborne = false;
  b.hovering = false;
  b.vy = 0;
  b.wading = false;
  b.swimming = false;
  b.climbing = -1;
}

/**
 * The ways out of a car to try, in order, in its own frame: [along its spine (−1 its back end, 0
 * its middle, +1 its front end), across (+1 its left, −1 its right, 0 none), straight off the end
 * (+1, 0) or at 45° (+1, +1)]: its left, its right, behind, ahead, then the diagonals.
 */
const EXIT_WAYS: readonly (readonly [number, number])[] = [
  [0, 1],
  [0, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [-1, -1],
  [1, 1],
  [1, -1],
];

/**
 * Where a driver gets out of `car`: the first of EXIT_WAYS, a body's room off the car's rim (off
 * its side, off an end, or off an end's corner), with footing (land, shallows or a deck) within
 * vehicleEnterRiseMilli of the car's height, outside every other car, and a straight walk from
 * the car's centre. Thrown out of a wreck (or knocked out in it), it also tries two and three
 * times as far, and in the end the nearest landing; getting out, there may be none (null).
 */
function exitSpot(state: RoyaleState, space: RoyaleSpace, car: RoyaleVehicle, thrown: boolean): { x: number; y: number; z: number } | null {
  const r = state.rules;
  const s = vehicleShape(r, car);
  const [lx, lz] = headingVector(car.heading + VEHICLE_HEADING_STEPS / 4);
  const near = s.radius + r.bodyRadiusMilli + 150;
  const others = carContext(state, car.id);
  for (const distance of thrown ? [near, 2 * near, 3 * near] : [near]) {
    const diagonal = roundDiv(distance * 2896, 4096);
    for (const [end, side] of EXIT_WAYS) {
      const off = end !== 0 && side !== 0 ? diagonal : distance;
      const along = end * (s.spine + (side === 0 ? distance : diagonal));
      const across = side * off;
      const x = car.x + roundDiv(s.hx * along + lx * across, 4096);
      const z = car.z + roundDiv(s.hz * along + lz * across, 4096);
      if (!insideGrid(x, z) || footingAt(space, x, z) === FOOTING.none) continue;
      const y = standY(space, x, z);
      if (Math.abs(y - car.y) > r.vehicleEnterRiseMilli || carAt(others, x, z, y, r.bodyRadiusMilli) >= 0) continue;
      if (!walkSegment(space, car.x, car.z, x, z)) continue;
      return { x, y, z };
    }
  }
  if (!thrown) return null;
  const spot = nearestLanding(space, car.x, car.z);
  return { x: spot.x, y: standY(space, spot.x, spot.z), z: spot.z };
}

/** Takes b out of its car to exitSpot (thrown: always somewhere). False when there's no room to get out. */
function leaveVehicle(state: RoyaleState, space: RoyaleSpace, b: RoyaleBody, thrown: boolean): boolean {
  const car = state.vehicles[b.vehicle]!;
  const spot = exitSpot(state, space, car, thrown);
  if (!spot) return false;
  car.driver = null;
  car.steer = 0;
  b.vehicle = -1;
  b.x = spot.x;
  b.y = spot.y;
  b.z = spot.z;
  b.airborne = false;
  b.hovering = false;
  b.vy = 0;
  b.swimming = false;
  b.wading = footingAt(space, b.x, b.z) === FOOTING.wade;
  state.events.push({ kind: "vehicle", who: b.index, vehicle: car.id, action: "exit" });
  return true;
}

/** Damage a car takes once it has finished moving this tick (from its own rams, or a crash): `who` gets the wreck event, `by` the credit (null: nobody). */
interface CarDamage {
  car: number;
  loss: number;
  who: number;
  by: number | null;
}

/**
 * Every car, in index order: a wreck stays put. Otherwise its driver's input (none while frozen,
 * or with nobody in it) sets the throttle (moveZ) and the steer (moveX); vehicleSpeed and
 * vehicleTurn give its speed and the heading it turns to (its kind's), moveVehicle moves it
 * (ramming bodies, crashing into cars), and its driver goes with it. Then the damage its rams
 * and crashes did to cars lands (which may wreck one). A car's memory of the bodies it rammed
 * (`rams`) forgets them after vehicleRamCooldownTicks.
 */
function driveVehicles(state: RoyaleState, space: RoyaleSpace, frame: readonly (RoyaleInput | null)[], blow: Blows): void {
  const r = state.rules;
  state.vehicles.forEach((car, i) => {
    while (car.rams.length > 0 && state.tick - car.rams[0]!.tick >= r.vehicleRamCooldownTicks) car.rams.shift();
    if (car.wreckedTick !== null) {
      car.speed = 0;
      car.steer = 0;
      return;
    }
    const driver = car.driver === null ? null : state.bodies[car.driver]!;
    const input = driver && driver.frozenTicks === 0 ? (frame[driver.index] ?? null) : null;
    car.steer = input ? input.moveX : 0;
    car.speed = vehicleSpeed(r, car.speed, input ? input.moveZ : 0, driver !== null, car.kind);
    const heading = (car.heading + vehicleTurn(r, car.speed, car.steer, car.kind) + VEHICLE_HEADING_STEPS) % VEHICLE_HEADING_STEPS;
    const damage: CarDamage[] = [];
    if (car.speed !== 0) moveVehicle(state, space, i, heading, blow, damage);
    if (driver) seat(driver, car);
    for (const d of damage) damageVehicle(state, space, state.vehicles[d.car]!, d.loss, d.who, d.by, blow);
  });
}

/** The parts of a blocked move a car tries next (a half, a quarter, an eighth), so it stops flush against what it hit. */
const MOVE_PARTS = [1, 2, 4, 8];

/**
 * Moves car i one tick at its speed, turning to `heading`: its capsule there on ground it can sit
 * on (vehicleGround, its leading end the way it moves), into no other car (carInWay), ramming and
 * shoving aside the bodies in the way (shoveBodies). If that's blocked it tries the move without
 * the turn (it runs on along a wall it steers into), then a half, a quarter and an eighth of the
 * move (each with the turn, then without), and stops (speed 0) after any part or none. A car it
 * ran into stops too, and if it closed on it fast enough, both take crash damage (crash).
 */
function moveVehicle(state: RoyaleState, space: RoyaleSpace, i: number, heading: number, blow: Blows, damage: CarDamage[]): void {
  const r = state.rules;
  const car = state.vehicles[i]!;
  const spec = vehicleSpec(r, car.kind);
  const prev = shapeAt(spec, car.x, car.y, car.z, car.heading);
  const lead = car.speed > 0 ? 1 : -1;
  const headings = heading === car.heading ? [heading] : [heading, car.heading];
  let hit = -1;
  let hitFrom: VehicleShape | null = null;
  for (const part of MOVE_PARTS) {
    for (const h of headings) {
      const [hx, hz] = headingVector(h);
      const mx = roundDiv(roundDiv(hx * car.speed, 4096), part) + 0;
      const mz = roundDiv(roundDiv(hz * car.speed, 4096), part) + 0;
      if (mx === 0 && mz === 0 && h === car.heading) continue;
      const x = car.x + mx;
      const z = car.z + mz;
      const y = vehicleGround(space, r, car.kind, x, z, h, car.y, lead);
      if (y === null) continue;
      const next = shapeAt(spec, x, y, z, h);
      const other = carInWay(state, i, next, prev);
      if (other >= 0) {
        if (hit < 0) {
          hit = other;
          hitFrom = next;
        }
        continue;
      }
      if (!shoveBodies(state, space, i, next, prev, lead * hx, lead * hz, blow, damage)) continue;
      car.x = x;
      car.z = z;
      car.y = y;
      car.heading = h;
      if (part > 1) {
        if (hit >= 0) crash(state, i, hit, hitFrom!, damage);
        car.speed = 0;
      }
      return;
    }
  }
  if (hit >= 0) crash(state, i, hit, hitFrom!, damage);
  car.speed = 0;
}

/** The car (not i) that car i moving from shape `prev` to shape `next` would drive into, or -1: their capsules overlapping (on the same level) and nearer than they were. */
function carInWay(state: RoyaleState, i: number, next: VehicleShape, prev: VehicleShape): number {
  const r = state.rules;
  for (let j = 0; j < state.vehicles.length; j += 1) {
    if (j === i) continue;
    const c = vehicleShape(r, state.vehicles[j]!);
    if (!shapesLevel(next, c)) continue;
    const bound = shapeReach(next) + shapeReach(c);
    if (Math.abs(next.x - c.x) >= bound || Math.abs(next.z - c.z) >= bound) continue;
    const reach = next.radius + c.radius;
    const d2 = vehicleGap(next, c).d2;
    if (d2 < reach * reach && d2 < vehicleGap(prev, c).d2) return j;
  }
  return -1;
}

/**
 * Car i (driven) ran into car j, from shape `from` (where it tried to go): if it closed on it
 * faster than vehicleRamMinSpeedMilli (both cars' speeds along the line between their nearest
 * points), each takes (closing − vehicleRamMinSpeedMilli) × the other's ramMass /
 * vehicleCrashScale, after the move (a wreck takes none, but the car that hits it does). Both
 * stop. A "crash" event; the damage to j is credited to i's driver, to i to j's (if any).
 */
function crash(state: RoyaleState, i: number, j: number, from: VehicleShape, damage: CarDamage[]): void {
  const r = state.rules;
  const a = state.vehicles[i]!;
  const b = state.vehicles[j]!;
  const closingOn = (): number => {
    const sb = vehicleShape(r, b);
    const gap = vehicleGap(from, sb);
    let nx = gap.bx - gap.ax;
    let nz = gap.bz - gap.az;
    if (nx === 0 && nz === 0) [nx, nz] = [b.x - a.x, b.z - a.z];
    if (nx === 0 && nz === 0) [nx, nz] = [from.hx, from.hz];
    const n = Math.max(1, isqrt(nx * nx + nz * nz));
    return roundDiv((from.hx * nx + from.hz * nz) * a.speed - (sb.hx * nx + sb.hz * nz) * b.speed, 4096 * n);
  };
  const closing = a.driver === null ? 0 : closingOn();
  b.speed = 0;
  if (closing < r.vehicleRamMinSpeedMilli) return;
  const excess = closing - r.vehicleRamMinSpeedMilli;
  const toA = Math.min(a.health, floorDiv(excess * vehicleSpec(r, b.kind).ramMass, r.vehicleCrashScale));
  const toB = b.wreckedTick !== null ? 0 : Math.min(b.health, floorDiv(excess * vehicleSpec(r, a.kind).ramMass, r.vehicleCrashScale));
  const sb = vehicleShape(r, b);
  const gap = vehicleGap(from, sb);
  const driver = a.driver!;
  state.events.push({
    kind: "crash",
    who: driver,
    vehicle: i,
    other: j,
    vehicleDamage: toA,
    otherDamage: toB,
    speed: closing,
    x: floorDiv(gap.ax + gap.bx, 2),
    y: Math.max(a.y, b.y) + floorDiv(Math.min(from.height, sb.height), 2),
    z: floorDiv(gap.az + gap.bz, 2),
  });
  if (toB > 0) damage.push({ car: j, loss: toB, who: driver, by: driver });
  if (toA > 0) damage.push({ car: i, loss: toA, who: b.driver ?? driver, by: b.driver });
}

/** A rammed body is thrown aside in steps no longer than this (each through the walking checks), mm. */
const RAM_KNOCK_STEP_MILLI = 250;

/** The push of a car of shape `s` at `speed` (backwards when negative). */
function ramPush(s: VehicleShape, speed: number): Push {
  const v = Math.max(-RAM_PUSH_MAX_MILLI, Math.min(RAM_PUSH_MAX_MILLI, speed));
  return [roundDiv(s.hx * v, 4096), floorDiv(Math.abs(v), 4), roundDiv(s.hz * v, 4096)];
}

/**
 * Car i (driven, at shape `next`, moving along (ux, uz)) reaches body b: if it closes on b faster
 * than vehicleRamMinSpeedMilli (its velocity along the line from the nearest point of its spine to
 * b) and hasn't hit b in the last vehicleRamCooldownTicks, it rams b: (closing −
 * vehicleRamMinSpeedMilli) × ramMass / vehicleRamScale damage, dealt like a shot's (shield first,
 * then health; credited to the driver, who gets the knockout); b is thrown out of the car's path,
 * vehicleRamKnockMilli past its side (the side b is on); the car loses closing × vehicleRamBodyMass
 * / (ramMass + vehicleRamBodyMass) of its speed and takes vehicleRamSelfPermille of the damage
 * itself (after the move). A "ram" event, then a "hit" with `ram`.
 */
function ram(state: RoyaleState, space: RoyaleSpace, i: number, next: VehicleShape, b: RoyaleBody, ux: number, uz: number, blow: Blows, damage: CarDamage[]): void {
  const r = state.rules;
  const car = state.vehicles[i]!;
  const driver = car.driver;
  if (driver === null || b.health <= 0 || car.rams.some((m) => m.body === b.index)) return;
  const [px, pz] = spineNearest(next, b.x, b.z);
  let nx = b.x - px;
  let nz = b.z - pz;
  if (nx === 0 && nz === 0) [nx, nz] = [ux, uz];
  const n = Math.max(1, isqrt(nx * nx + nz * nz));
  const closing = roundDiv((next.hx * nx + next.hz * nz) * car.speed, 4096 * n);
  if (closing < r.vehicleRamMinSpeedMilli) return;
  const spec = vehicleSpec(r, car.kind);
  const amount = floorDiv((closing - r.vehicleRamMinSpeedMilli) * spec.ramMass, r.vehicleRamScale);
  if (amount <= 0) return;
  car.rams.push({ body: b.index, tick: state.tick });
  const [shield, health] = damageBody(state, b, driver, amount, blow, ramPush(next, car.speed));
  const self = Math.min(car.health, roundDiv((shield + health) * r.vehicleRamSelfPermille, 1000));
  const slow = roundDiv(closing * r.vehicleRamBodyMass, spec.ramMass + r.vehicleRamBodyMass);
  car.speed = (car.speed > 0 ? Math.max(0, car.speed - slow) : Math.min(0, car.speed + slow)) + 0;
  state.events.push({
    kind: "ram",
    who: driver,
    target: b.index,
    vehicle: i,
    damage: shield + health,
    vehicleDamage: self,
    speed: closing,
    x: px + roundDiv(nx * next.radius, n),
    y: b.y + r.chestHeightMilli,
    z: pz + roundDiv(nz * next.radius, n),
  });
  state.events.push({ kind: "hit", who: driver, target: b.index, shield, health, ram: i });
  if (self > 0) damage.push({ car: i, loss: self, who: driver, by: null });
  // Thrown out of the path: across it (along (uz, −ux) or its opposite, b's side) to past the car's side.
  const side = roundDiv((b.x - next.x) * uz - (b.z - next.z) * ux, 4096);
  const sign = side > 0 ? 1 : side < 0 ? -1 : (b.index + i) % 2 === 0 ? 1 : -1;
  let left = sign * (next.radius + r.bodyRadiusMilli + r.vehicleRamKnockMilli) - side;
  const others = carContext(state, i);
  while (left !== 0) {
    const step = Math.max(-RAM_KNOCK_STEP_MILLI, Math.min(RAM_KNOCK_STEP_MILLI, left));
    const x = b.x;
    const z = b.z;
    nudge(space, r, b, roundDiv(uz * step, 4096), roundDiv(-ux * step, 4096), others);
    if (b.x === x && b.z === z) break;
    left -= step;
  }
}

/**
 * Before car i moves from shape `prev` to shape `next` (moving along (ux, uz), length about 4096):
 * every body on its feet that the car's new capsule would reach (and that it comes nearer) is
 * rammed if the car is driven and fast enough (ram), then, if still in the way, shoved out to the
 * capsule's rim, swept toward the side of the car it's on, through the same checks as a nudge (it
 * never goes into a wall, off a ledge, into deep water or into another car). Nobody in a car is
 * hit. False (the car is blocked) when one can't be shoved clear, or is in the air or on a ladder
 * there.
 */
function shoveBodies(
  state: RoyaleState,
  space: RoyaleSpace,
  i: number,
  next: VehicleShape,
  prev: VehicleShape,
  ux: number,
  uz: number,
  blow: Blows,
  damage: CarDamage[],
): boolean {
  const r = state.rules;
  const reach = next.radius + r.bodyRadiusMilli;
  const others = carContext(state, i);
  for (const b of state.bodies) {
    if (b.stage !== "ground" || b.vehicle >= 0 || !sameLevel(b.y, next) || outOfReach(next, b.x, b.z, reach)) continue;
    const d2 = spineDistance2(next, b.x, b.z);
    if (d2 >= reach * reach || d2 >= spineDistance2(prev, b.x, b.z)) continue;
    ram(state, space, i, next, b, ux, uz, blow, damage);
    if (spineDistance2(next, b.x, b.z) >= reach * reach) continue;
    if (b.airborne || b.climbing >= 0) return false;
    // Out to the rim, leaning a quarter of the reach toward the car's side it's on (ties: by index).
    const [sx, sz] = spineNearest(next, b.x, b.z);
    const dx = b.x - sx;
    const dz = b.z - sz;
    const side = (b.x - next.x) * uz - (b.z - next.z) * ux;
    const sign = side > 0 ? 1 : side < 0 ? -1 : (b.index + i) % 2 === 0 ? 1 : -1;
    const tx = dx + roundDiv(uz * sign * reach, 4 * 4096);
    const tz = dz + roundDiv(-ux * sign * reach, 4 * 4096);
    const t = Math.max(1, isqrt(tx * tx + tz * tz));
    const px = sx + roundDiv(tx * (reach + 2), t) - b.x;
    const pz = sz + roundDiv(tz * (reach + 2), t) - b.z;
    nudge(space, r, b, px, pz, others);
    if (spineDistance2(next, b.x, b.z) < (reach - 2) * (reach - 2)) return false;
  }
  return true;
}

/* ------------------------------------------------------------------ abilities */

/** The rival a Freeze along `aim` lands on: the nearest on the island within reach and the cone, in sight. */
function freezeTarget(state: RoyaleState, space: RoyaleSpace, b: RoyaleBody): RoyaleBody | null {
  const r = state.rules;
  const range2 = r.freezeRangeMilli * r.freezeRangeMilli;
  let best: RoyaleBody | null = null;
  let bestD = 0;
  for (const o of state.bodies) {
    if (o === b || o.stage !== "ground") continue;
    const dx = o.x - b.x;
    const dz = o.z - b.z;
    const d = dx * dx + dz * dz;
    if (d > range2 || !inCone(b.aim, r.freezeConeSteps, dx, dz)) continue;
    if (best && d >= bestD) continue;
    if (sightBlock(space, b.x, b.y + r.eyeHeightMilli, b.z, o.x, o.y + r.chestHeightMilli, o.z)) continue;
    best = o;
    bestD = d;
  }
  return best;
}

/**
 * Uses one charge of an ability, if the body is on the island, not driving, swimming or frozen,
 * off cooldown and holds a charge (and isn't already flying or pulling). Fly lifts it for flyTicks; Magnet pulls
 * loot for magnetTicks; Freeze stops the rival it aims at for freezeTicks (a charge is spent even
 * when it misses).
 */
function useAbility(state: RoyaleState, space: RoyaleSpace, b: RoyaleBody, kind: RoyaleAbility): void {
  const r = state.rules;
  if (b.stage !== "ground" || b.vehicle >= 0 || b.swimming || b.frozenTicks > 0 || b.abilityCooldown > 0 || b.charges[kind] <= 0) return;
  if (kind === "fly" && b.flyTicks > 0) return;
  if (kind === "magnet" && b.magnetTicks > 0) return;
  b.charges[kind] -= 1;
  b.abilityCooldown = r.abilityCooldownTicks;
  let target: number | null = null;
  if (kind === "fly") {
    b.flyTicks = r.flyTicks;
    b.airborne = true;
    b.climbing = -1;
    b.vy = 0;
  } else if (kind === "magnet") {
    b.magnetTicks = r.magnetTicks;
  } else {
    const victim = freezeTarget(state, space, b);
    if (victim) {
      victim.frozenTicks = Math.max(victim.frozenTicks, r.freezeTicks);
      victim.flyTicks = 0;
      target = victim.index;
    }
  }
  state.events.push({ kind: "ability", who: b.index, ability: kind, target });
}

/* ------------------------------------------------------------------ loot */

function pullAndPickUp(state: RoyaleState, space: RoyaleSpace): void {
  const r = state.rules;
  // Magnet: loot within reach slides toward the puller, over ground it can rest on.
  for (const b of state.bodies) {
    if (b.magnetTicks <= 0) continue;
    b.magnetTicks -= 1;
    if (b.stage !== "ground") continue;
    for (const item of state.loot) {
      const dx = b.x - item.x;
      const dz = b.z - item.z;
      const d = lengthMilli(dx, dz);
      if (d === 0 || d > r.magnetRadiusMilli) continue;
      const step = Math.min(r.magnetPullMilli, d);
      const nx = item.x + roundDiv(dx * step, d);
      const nz = item.z + roundDiv(dz * step, d);
      if (footingAt(space, nx, nz) === FOOTING.none) continue;
      item.x = nx;
      item.z = nz;
      item.y = standY(space, nx, nz);
    }
  }
  // Pickups: everything a body wants within reach, in entrant then loot order.
  const radius2 = r.pickupRadiusMilli * r.pickupRadiusMilli;
  const taken = new Set<number>();
  for (const b of state.bodies) {
    if (b.stage !== "ground") continue;
    for (const item of state.loot) {
      if (taken.has(item.id)) continue;
      const dx = item.x - b.x;
      const dz = item.z - b.z;
      if (dx * dx + dz * dz > radius2 || Math.abs(item.y - b.y) > r.pickupRiseMilli) continue;
      if (!wantsLoot(state, b, item)) continue;
      switch (item.kind) {
        case "weapon": {
          state.events.push({ kind: "pickup", who: b.index, loot: item.kind, tier: item.tier, gun: item.gun, amount: item.amount });
          // Into its slot: an empty one (taken; from the pistol you switch to it), or swapping a
          // rarer one for the same class (the old one stays on the floor where the new one lay).
          if (!takeWeapon(state, b, item, slotFor(b, item.gun))) taken.add(item.id);
          break;
        }
        case "ammo": {
          const take = Math.min(item.amount, r.ammoCap[item.tier]! - b.ammo[item.tier]!);
          b.ammo[item.tier]! += take;
          item.amount -= take;
          state.events.push({ kind: "pickup", who: b.index, loot: item.kind, tier: item.tier, gun: -1, amount: take });
          if (item.amount <= 0) taken.add(item.id);
          break;
        }
        case "shield":
          state.events.push({ kind: "pickup", who: b.index, loot: item.kind, tier: -1, gun: -1, amount: 0 });
          b.shield = Math.min(r.maxShield, b.shield + r.shieldCellPoints);
          taken.add(item.id);
          break;
        case "fizz":
          state.events.push({ kind: "pickup", who: b.index, loot: item.kind, tier: -1, gun: -1, amount: 0 });
          b.health = Math.min(r.maxHealth, b.health + r.fizzCanPoints);
          taken.add(item.id);
          break;
        default:
          state.events.push({ kind: "pickup", who: b.index, loot: item.kind, tier: -1, gun: -1, amount: 0 });
          b.charges[item.kind] += 1;
          taken.add(item.id);
      }
    }
  }
  if (taken.size > 0) state.loot = state.loot.filter((item) => !taken.has(item.id));
}

/**
 * Puts floor weapon `item` into slot `slot`: loaded from its rounds (the rest to the reserve of
 * its ammo, up to the cap). Returns whether something was left on the floor: the slot's old gun,
 * which becomes `item` (its rounds just its magazine). Taking a gun into the slot in hand brings
 * it up (a draw); taking one while holding the pistol switches to it.
 */
function takeWeapon(state: RoyaleState, b: RoyaleBody, item: RoyaleLoot, slot: number): boolean {
  const r = state.rules;
  const spec = weaponRules(r, item.gun);
  const mag = Math.min(item.amount, spec.magazine);
  b.ammo[spec.ammo] = Math.min(r.ammoCap[spec.ammo]!, b.ammo[spec.ammo]! + item.amount - mag);
  const old = b.weapons[slot];
  b.weapons[slot] = { gun: item.gun, tier: item.tier, mag };
  if (b.slot === slot || b.slot === SIDEARM_SLOT) switchTo(state, b, slot);
  if (!old) return false;
  item.gun = old.gun;
  item.tier = old.tier;
  item.amount = old.mag;
  return true;
}

/**
 * The floor weapon a use press would take (when no car is in reach), or null: b on its feet with a
 * gun up (armed), the nearest weapon within pickup reach (any class but the pistol, any rarity),
 * the lowest id on a tie. The client's "Swap" prompt shows from this.
 */
export function weaponToSwap(state: RoyaleState, b: RoyaleBody): RoyaleLoot | null {
  if (!armed(b) || b.airborne || b.frozenTicks > 0) return null;
  const r = state.rules;
  const reach2 = r.pickupRadiusMilli * r.pickupRadiusMilli;
  let best: RoyaleLoot | null = null;
  let bestD = 0;
  for (const item of state.loot) {
    if (item.kind !== "weapon" || item.gun === PISTOL || item.gun < 0) continue;
    const dx = item.x - b.x;
    const dz = item.z - b.z;
    const d = dx * dx + dz * dz;
    if (d > reach2 || Math.abs(item.y - b.y) > r.pickupRiseMilli || (best && d >= bestD)) continue;
    best = item;
    bestD = d;
  }
  return best;
}

/** The use button's swap: `item` into an empty primary slot, else in place of the primary in hand (the first, holding the pistol). */
function swapWeapon(state: RoyaleState, b: RoyaleBody, item: RoyaleLoot): void {
  let slot = -1;
  for (let i = 0; i < SIDEARM_SLOT && slot < 0; i += 1) if (!b.weapons[i]) slot = i;
  if (slot < 0) slot = b.slot === SIDEARM_SLOT ? 0 : b.slot;
  state.events.push({ kind: "pickup", who: b.index, loot: "weapon", tier: item.tier, gun: item.gun, amount: item.amount });
  if (!takeWeapon(state, b, item, slot)) state.loot = state.loot.filter((l) => l.id !== item.id);
}

/* ------------------------------------------------------------------ guns */

/** Brings slot `slot` up: a draw of its gun's drawTicks, cancelling a reload and the spray, aimed out. */
function switchTo(state: RoyaleState, b: RoyaleBody, slot: number): void {
  const weapon = b.weapons[slot];
  if (!weapon) return;
  const spec = weaponRules(state.rules, weapon.gun);
  b.slot = slot;
  b.drawTicks = spec.drawTicks;
  b.reloadTicks = 0;
  b.reloadTotal = 0;
  b.aimTicks = 0;
  b.spray = 0;
  b.bloom = 0;
  state.events.push({ kind: "draw", who: b.index, slot, weapon: weapon.gun, ticks: spec.drawTicks });
}

/** Starts reloading the gun in hand: its reloadTicks at its rarity's tierReloadPermille. */
function startReload(state: RoyaleState, b: RoyaleBody, weapon: RoyaleWeapon): void {
  const r = state.rules;
  const ticks = Math.max(1, floorDiv(weaponRules(r, weapon.gun).reloadTicks * (r.tierReloadPermille[weapon.tier] ?? 1000), 1000));
  b.reloadTicks = ticks;
  b.reloadTotal = ticks;
  state.events.push({ kind: "reload", who: b.index, weapon: weapon.gun, ticks });
}

/**
 * The guns, every body on the island, before the shots: a slot pressed (one that holds a gun, not
 * while driving or frozen) is switched to; a reload runs down and, done, fills the magazine from
 * the reserve; a reload starts on a press of reload (the magazine short, rounds in reserve, the
 * gun up, not driving) or by itself when the magazine runs dry; aimed in counts up (aimTicks);
 * the spray's bloom and its place in the recoil pattern come back once the gun has been quiet.
 */
function handleGuns(state: RoyaleState, frame: readonly (RoyaleInput | null)[]): void {
  const r = state.rules;
  for (const b of state.bodies) {
    if (b.stage !== "ground") continue;
    const input = frame[b.index] ?? null;
    const gun = input?.gun ?? 0;
    const pressed = gun & ~b.lastGun;
    b.lastGun = gun;
    const want = (input?.slot ?? 0) - 1;
    if (want >= 0 && want !== b.slot && b.weapons[want] && b.vehicle < 0 && b.frozenTicks === 0) switchTo(state, b, want);
    const weapon = b.weapons[b.slot];
    if (!weapon) {
      b.aimTicks = 0;
      continue;
    }
    const spec = weaponRules(r, weapon.gun);
    if (b.reloadTicks > 0) {
      b.reloadTicks -= 1;
      if (b.reloadTicks === 0) {
        const take = Math.min(b.ammo[spec.ammo]!, spec.magazine - weapon.mag);
        weapon.mag += take;
        b.ammo[spec.ammo]! -= take;
        b.reloadTotal = 0;
      }
    } else if (b.drawTicks === 0 && b.vehicle < 0 && weapon.mag < spec.magazine && b.ammo[spec.ammo]! > 0 && ((pressed & GUN_BUTTON.reload) !== 0 || weapon.mag === 0)) {
      startReload(state, b, weapon);
    }
    b.aimTicks = aimingIn(b, input) ? Math.min(b.aimTicks + 1, SINCE_SHOT_MAX) : 0;
    b.sinceShot = Math.min(b.sinceShot + 1, SINCE_SHOT_MAX);
    if (b.sinceShot > spec.fireTicks) b.bloom = Math.max(0, b.bloom - spec.bloomRecover);
    if (b.sinceShot > spec.fireTicks + SPRAY_RESET_TICKS) b.spray = 0;
  }
}

/** A spray's place in the recoil pattern resets this many ticks after the gun could fire again. */
const SPRAY_RESET_TICKS = 6;

/**
 * Drops what a knocked-out body carried (its primary guns as they're loaded, its ammo as a pile of
 * each kind, its ability charges) where it stood (on a top too), or, from the water, a ladder or
 * the air over nothing, at the nearest landing. The pistol goes with it.
 */
function dropCarried(state: RoyaleState, space: RoyaleSpace, b: RoyaleBody): void {
  const footing = footingHere(space, state.rules, b.x, b.z, b.airborne ? standY(space, b.x, b.z) : b.y);
  const here = footing !== FOOTING.none && footing !== FOOTING.swim;
  const spot = here ? { x: b.x, z: b.z } : nearestLanding(space, b.x, b.z);
  const y = here ? probe.y : standY(space, spot.x, spot.z);
  const add = (kind: LootKind, tier: number, gun = -1, amount = 0) => {
    state.loot.push({ id: state.nextLootId, kind, tier, gun, amount, x: spot.x, y, z: spot.z });
    state.nextLootId += 1;
  };
  for (let i = 0; i < SIDEARM_SLOT; i += 1) {
    const weapon = b.weapons[i];
    if (weapon) add("weapon", weapon.tier, weapon.gun, weapon.mag);
    b.weapons[i] = null;
  }
  b.ammo.forEach((rounds, kind) => {
    if (rounds > 0) add("ammo", kind, -1, rounds);
    b.ammo[kind] = 0;
  });
  for (const kind of ROYALE_ABILITIES) for (let i = 0; i < b.charges[kind]; i += 1) add(kind, -1);
  b.charges = { fly: 0, magnet: 0, freeze: 0 };
}

/* ------------------------------------------------------------------ combat */

/** A shot's damage to one target: a body, or a car (its pellets there added up). */
interface Shot {
  /** RoyaleSnow.shot: its pellets share it. */
  shot: number;
  who: number;
  target: number | null;
  /** The car it hit (a driver's, an empty one or a wreck), or -1. */
  vehicle: number;
  damage: number;
  /** A pellet hit the head. */
  head: boolean;
  /** The gun class that fired it. */
  weapon: number;
  /** How its snow was flying (the last pellet's), mm a tick. */
  vx: number;
  vy: number;
  vz: number;
}

/** A velocity for a knocked-out body's ragdoll, mm a tick (presentation only). */
type Push = readonly [number, number, number];
const NO_PUSH: Push = [0, 0, 0];

/** The blows that took bodies to 0 health this tick, by victim. */
interface Blows {
  /** Who dealt it: an entrant, -1 the storm (or nobody), undefined: still in. */
  by: (number | undefined)[];
  push: (Push | undefined)[];
}

/** A shot's push: along its snow, this many mm a tick for each point of damage, up to PUSH_MAX_MILLI (9 m/s). */
const PUSH_PER_DAMAGE_MILLI = 6;
const PUSH_MAX_MILLI = 300;
/** A ram throws with the car's own speed, up to this, and a quarter of it up (15 m/s). */
const RAM_PUSH_MAX_MILLI = 500;
/** A wreck throws its driver out at this, away from it and as fast up (4.5 m/s). */
const WRECK_PUSH_MILLI = 150;

/** The velocity (vx, vy, vz) at `speed` instead. */
function pushAlong(vx: number, vy: number, vz: number, speed: number): Push {
  const length = isqrt(vx * vx + vy * vy + vz * vz);
  if (length === 0) return NO_PUSH;
  return [roundDiv(vx * speed, length), roundDiv(vy * speed, length), roundDiv(vz * speed, length)];
}

/**
 * Damage to a body, the way a shot deals it: shield first, then health (a body already at 0 this
 * tick takes no more). `by`, the entrant who dealt it (null: nobody, or the body itself), has it
 * added to its damageDealt and, if it takes the body to 0, gets the knockout (blow; nobody's: -1,
 * like the storm's) with `push` for its ragdoll. Returns the shield and the health it lost.
 */
function damageBody(state: RoyaleState, victim: RoyaleBody, by: number | null, amount: number, blow: Blows, push: Push): [number, number] {
  if (victim.health <= 0 || amount <= 0) return [0, 0];
  const credit = by === null || by === victim.index ? null : by;
  const toShield = Math.min(victim.shield, amount);
  const toHealth = Math.min(victim.health, amount - toShield);
  victim.shield -= toShield;
  victim.health -= toHealth;
  victim.damageTaken += toShield + toHealth;
  if (credit !== null) state.bodies[credit]!.damageDealt += toShield + toHealth;
  if (victim.health <= 0 && blow.by[victim.index] === undefined) {
    blow.by[victim.index] = credit ?? -1;
    blow.push[victim.index] = push;
  }
  return [toShield, toHealth];
}

/** A car's shape for shots: a row of discs of its radius along its spine, at most half its radius apart. */
const SHOT_DISC_PERMILLE = 500;
const shotDiscs: number[] = [];

/**
 * Every body on the island with a gun up (armed: not driving, swimming or climbing; not frozen)
 * holding fire shoots, if its gun is ready: drawn, not reloading, off its fireTicks, a round in the
 * magazine (and, for a gun that isn't automatic, a fresh press). A press on
 * an empty gun with nothing to load clicks dry ("dry"). A shot spends a round and sends its
 * pellets (one, or a shotgun's eight) off as snow from the eye along the aim and its rise, kicked
 * by the recoil pattern at the spray's place and nudged by its own seeded share of the spread
 * (gunSpread: hip or aimed in, moving, in the air, the spray's bloom). flySnow does the rest.
 */
function shoot(state: RoyaleState, frame: readonly (RoyaleInput | null)[], before: readonly number[]): void {
  const r = state.rules;
  for (const b of state.bodies) {
    const input = frame[b.index];
    if (!armed(b) || b.frozenTicks > 0 || !input || (input.buttons & BUTTON.fire) === 0) continue;
    const held = heldWeapon(state, b);
    if (!held) continue;
    const { weapon, rules: spec } = held;
    const fresh = (before[b.index]! & BUTTON.fire) === 0;
    if ((!spec.automatic && !fresh) || b.fireCooldown > 0 || b.drawTicks > 0 || b.reloadTicks > 0) continue;
    if (weapon.mag <= 0) {
      if (fresh) state.events.push({ kind: "dry", who: b.index, weapon: weapon.gun });
      continue;
    }
    weapon.mag -= 1;
    b.fireCooldown = spec.fireTicks;
    b.shotsFired += 1;
    const moving = !b.airborne && (input.moveX !== 0 || input.moveZ !== 0);
    const spread = gunSpread(spec, b.aimTicks, b.bloom, moving, b.airborne);
    const kick = spec.recoilYaw[b.spray % spec.recoilYaw.length]!;
    const climb = Math.min(spec.recoilClimbMax, b.spray * spec.recoilClimb);
    b.spray += 1;
    b.bloom = Math.min(spec.bloomMax, b.bloom + spec.bloomShot);
    b.sinceShot = 0;
    const shot = state.nextSnowId;
    // The spread's share up and down: a sixteenth of an AIM step is about 1.5 mm a metre.
    const lift = floorDiv(spread * 3, 2);
    for (let pellet = 0; pellet < spec.pellets; pellet += 1) {
      const roll = spread > 0 ? (royaleRoll(state.seed, state.tick, b.index, pellet, SALT.spread) % (2 * spread + 1)) - spread : 0;
      const up = lift > 0 ? (royaleRoll(state.seed, state.tick, b.index, pellet, SALT.lift) % (2 * lift + 1)) - lift : 0;
      const [dx, dz] = aimVector16(b.aim * 16 + b.aimFine + kick + roll);
      const rise = Math.max(-RISE_MAX, Math.min(RISE_MAX, (input.rise ?? 0) + climb + up));
      const length = isqrt(1_000_000 + rise * rise);
      const level = roundDiv(spec.speedMilli * 1000, length);
      const snow: RoyaleSnow = {
        id: state.nextSnowId,
        shot,
        who: b.index,
        gun: weapon.gun,
        tier: weapon.tier,
        x: b.x,
        y: b.y + r.eyeHeightMilli,
        z: b.z,
        vx: roundDiv(dx * level, 4096),
        vy: roundDiv(spec.speedMilli * rise, length),
        vz: roundDiv(dz * level, 4096),
        flown: 0,
      };
      state.nextSnowId += 1;
      state.snow.push(snow);
      const { id, x, y, z, vx, vy, vz } = snow;
      state.events.push({ kind: "shot", who: b.index, weapon: weapon.gun, pellet, snow: id, x, y, z, vx, vy, vz });
    }
  }
}

/** How many ticks a gun's snow takes to fly `distance` mm, and the extra rise (mm a metre) that makes up for its fall over them. */
export function snowFlight(rules: RoyaleRules, gun: number, distance: number): { ticks: number; rise: number } {
  const d = Math.max(1, Math.round(distance));
  const ticks = d / weaponRules(rules, gun).speedMilli;
  // Each tick moves, then falls faster: n ticks fall g·n(n − 1)/2.
  const drop = (rules.snowGravityMilli * ticks * Math.max(0, ticks - 1)) / 2;
  return { ticks, rise: Math.round((drop * 1000) / d) };
}

/** Feet this far under a round of snow, or a head this far over it, still catch it, mm. */
const SNOW_SLACK_MILLI = 120;

/**
 * How far along this tick's flight (permille, 0 when it's in already) snow going `level` mm a tick
 * over the ground enters an upright cylinder of `radius` whose axis is (rx, rz) from it, between
 * heights y0 and y1; -1 when it doesn't this tick.
 */
function meets(p: RoyaleSnow, level: number, rx: number, rz: number, radius: number, y0: number, y1: number): number {
  let from = 0;
  let to = 1000;
  if (level === 0) {
    if (rx * rx + rz * rz > radius * radius) return -1;
  } else {
    const along = roundDiv(rx * p.vx + rz * p.vz, level);
    const off = roundDiv(rx * p.vz - rz * p.vx, level);
    if (Math.abs(off) > radius) return -1;
    const half = isqrt(radius * radius - off * off);
    from = Math.max(from, floorDiv((along - half) * 1000, level));
    to = Math.min(to, floorDiv((along + half) * 1000, level));
  }
  if (p.vy === 0) {
    if (p.y < y0 || p.y > y1) return -1;
  } else {
    const a = floorDiv((y0 - p.y) * 1000, p.vy);
    const b = floorDiv((y1 - p.y) * 1000, p.vy);
    from = Math.max(from, Math.min(a, b));
    to = Math.min(to, Math.max(a, b));
  }
  return from <= to ? from : -1;
}

/**
 * Moves every round of snow one tick, then lets it fall faster. It bursts on the first thing in its
 * way: a body (not its shooter, nor a driver, who is hit through the car) it passes within
 * hitRadiusMilli of between its feet and the top of its head; a car's capsule (driven, empty or
 * wrecked); the ground, a wall, a trunk, a deck or the water; or, its gun's reach flown, in the air. On a
 * body, passing its middle from headLowMilli up is the head. Damage falls off with how far it flew (shotDamage), and a
 * shot's pellets on one target in one tick add up to one hit. All of it flies against the same
 * positions, then the hits land in the order they were fired: on a body, shield first, then health
 * (damageBody: a body already at 0 this tick takes no more); on a car, its health (hitVehicle).
 */
function flySnow(state: RoyaleState, space: RoyaleSpace, blow: Blows): void {
  if (state.snow.length === 0) return;
  const r = state.rules;
  const shapes = state.vehicles.map((c) => vehicleShape(r, c));
  const shots: Shot[] = [];
  const flying: RoyaleSnow[] = [];
  for (const p of state.snow) {
    const spec = weaponRules(r, p.gun);
    const level = isqrt(p.vx * p.vx + p.vz * p.vz);
    const step = Math.max(1, isqrt(level * level + p.vy * p.vy));
    // How far along this tick's flight it meets something, permille; past 1000, nothing yet.
    let at = Math.min(1001, floorDiv((spec.rangeMilli - p.flown) * 1000, step) + 1);
    let on: "air" | "body" | "car" | "ground" | "water" = "air";
    let target: number | null = null;
    let vehicle = -1;
    const yAt = (t: number): number => p.y + roundDiv(p.vy * t, 1000);
    let head = false;
    for (const o of state.bodies) {
      if (o.index === p.who || o.stage !== "ground" || o.vehicle >= 0) continue;
      const rx = o.x - p.x;
      const rz = o.z - p.z;
      const reach = level + r.hitRadiusMilli;
      if (Math.abs(rx) > reach || Math.abs(rz) > reach) continue;
      // Just fired, it can't hit someone standing at its shooter's back.
      if (p.flown === 0 && rx * p.vx + rz * p.vz < 0) continue;
      const t = meets(p, level, rx, rz, r.hitRadiusMilli, o.y - SNOW_SLACK_MILLI, o.y + r.headTopMilli + SNOW_SLACK_MILLI);
      if (t < 0 || t >= at) continue;
      at = t;
      on = "body";
      target = o.index;
      // The head by where its line passes the body's middle (what the sights are on), if that's on the body at all.
      const middle = yAt(floorDiv((rx * p.vx + rz * p.vz) * 1000, Math.max(1, level * level)));
      const over = (middle <= o.y + r.headTopMilli + SNOW_SLACK_MILLI && middle >= o.y - SNOW_SLACK_MILLI ? middle : yAt(t)) - o.y;
      head = over >= r.headLowMilli;
    }
    for (let ci = 0; ci < state.vehicles.length; ci += 1) {
      const c = state.vehicles[ci]!;
      const shape = shapes[ci]!;
      const reach = level + shape.radius + shape.spine;
      if (Math.abs(c.x - p.x) > reach || Math.abs(c.z - p.z) > reach) continue;
      vehicleDiscs(shape, floorDiv(shape.radius * SHOT_DISC_PERMILLE, 1000), shotDiscs);
      for (let k = 0; k < shotDiscs.length; k += 2) {
        const t = meets(p, level, shotDiscs[k]! - p.x, shotDiscs[k + 1]! - p.z, shape.radius, c.y - SNOW_SLACK_MILLI, c.y + shape.height + SNOW_SLACK_MILLI);
        if (t < 0 || t >= at) continue;
        at = t;
        on = "car";
        target = null;
        vehicle = c.id;
      }
    }
    // Into the water before any of that (whoever stands in it is covered below its surface).
    if (yAt(Math.min(1000, at)) <= WATER_LEVEL_MILLI) {
      at = p.vy < 0 ? Math.max(0, Math.min(1000, floorDiv((WATER_LEVEL_MILLI - p.y) * 1000, p.vy))) : 0;
      on = "water";
    }
    const share = Math.min(1000, at);
    let x = p.x + roundDiv(p.vx * share, 1000);
    let y = yAt(share);
    let z = p.z + roundDiv(p.vz * share, 1000);
    const block = snowBlock(space, p.x, p.y, p.z, x, y, z);
    if (block) {
      ({ x, y, z } = block);
      on = "ground";
    } else if (on === "water") {
      y = WATER_LEVEL_MILLI;
    } else if (at > 1000) {
      p.x = x;
      p.y = y;
      p.z = z;
      p.vy -= r.snowGravityMilli;
      p.flown += step;
      flying.push(p);
      continue;
    }
    const splat: Extract<RoyaleEvent, { kind: "splat" }> = { kind: "splat", snow: p.id, who: p.who, weapon: p.gun, x, y, z, on };
    state.events.push(splat);
    if (on !== "body" && on !== "car") continue;
    const body = target === null ? null : state.bodies[target]!;
    if (body) splat.target = body.index;
    else {
      splat.vehicle = vehicle;
      head = false;
    }
    if (head) splat.head = true;
    const damage = shotDamage(r, p, p.flown + roundDiv(step * share, 1000), head);
    const same = shots.find((s) => s.shot === p.shot && s.target === target && s.vehicle === vehicle);
    if (same) {
      same.damage += damage;
      same.head ||= head;
      same.vx = p.vx;
      same.vy = p.vy;
      same.vz = p.vz;
    } else shots.push({ shot: p.shot, who: p.who, target, vehicle, damage, head, weapon: p.gun, vx: p.vx, vy: p.vy, vz: p.vz });
  }
  state.snow = flying;
  for (const shot of shots) {
    if (shot.vehicle >= 0) {
      hitVehicle(state, space, shot, blow);
      continue;
    }
    if (shot.target === null) continue;
    const victim = state.bodies[shot.target]!;
    if (victim.health <= 0) continue;
    const [shield, health] = damageBody(state, victim, shot.who, shot.damage, blow, pushAlong(shot.vx, shot.vy, shot.vz, Math.min(PUSH_MAX_MILLI, shot.damage * PUSH_PER_DAMAGE_MILLI)));
    const shooter = state.bodies[shot.who]!;
    shooter.shotsHit += 1;
    const hit: Extract<RoyaleEvent, { kind: "hit" }> = { kind: "hit", who: shot.who, target: shot.target, shield, health, weapon: shot.weapon };
    if (shot.head) {
      hit.head = true;
      shooter.headshots += 1;
    }
    state.events.push(hit);
  }
}

/**
 * A shot on a car: a wreck just stops it; otherwise the car loses the damage from its health (its
 * driver loses nothing; damageVehicle). Damage to a car doesn't count in damageDealt (that's
 * damage to bodies); the hit counts in shotsHit.
 */
function hitVehicle(state: RoyaleState, space: RoyaleSpace, shot: Shot, blow: Blows): void {
  const car = state.vehicles[shot.vehicle]!;
  if (car.wreckedTick !== null) return;
  const loss = Math.min(car.health, shot.damage);
  state.bodies[shot.who]!.shotsHit += 1;
  state.events.push({ kind: "hit", who: shot.who, target: car.driver ?? -1, shield: 0, health: 0, vehicle: car.id, vehicleDamage: loss, weapon: shot.weapon });
  damageVehicle(state, space, car, loss, shot.who, shot.who, blow);
}

/**
 * A car (not a wreck) loses `loss` health; at 0 it's wrecked: it stops for good (a "vehicle"
 * wreck event for `who`), its driver is thrown out beside it (exitSpot) and takes
 * vehicleWreckDamage, shield first (damageBody), credited to `by` (null: nobody).
 */
function damageVehicle(state: RoyaleState, space: RoyaleSpace, car: RoyaleVehicle, loss: number, who: number, by: number | null, blow: Blows): void {
  if (car.wreckedTick !== null || loss <= 0) return;
  car.health -= Math.min(car.health, loss);
  if (car.health > 0) return;
  car.wreckedTick = state.tick;
  car.speed = 0;
  car.steer = 0;
  state.events.push({ kind: "vehicle", who, vehicle: car.id, action: "wreck" });
  if (car.driver === null) return;
  const driver = state.bodies[car.driver]!;
  leaveVehicle(state, space, driver, true);
  const [ox, , oz] = pushAlong(driver.x - car.x, 0, driver.z - car.z, WRECK_PUSH_MILLI);
  const [shield, health] = damageBody(state, driver, by, state.rules.vehicleWreckDamage, blow, [ox, WRECK_PUSH_MILLI, oz]);
  state.events.push({ kind: "hit", who, target: driver.index, shield, health });
}

/* ------------------------------------------------------------------ the storm */

/**
 * Advances the storm: each phase waits, then shrinks its circle linearly (centre and radius) to
 * the phase's circle, then the next phase starts; after the last, the collapse closes it to 0.
 * Once a second, everyone outside loses the running phase's damagePerSecond from health (the
 * shield doesn't stop the storm).
 */
function stepStorm(state: RoyaleState, blow: Blows): void {
  const r = state.rules;
  const st = state.storm;
  if (st.stage !== "closed") {
    st.ticksLeft -= 1;
    const rules = phaseRules(r, st.phase);
    if (st.stage === "shrink") {
      const from = st.circles[st.phase - 1]!;
      const to = st.circles[st.phase]!;
      const elapsed = rules.shrinkTicks - st.ticksLeft;
      st.x = from.x + floorDiv((to.x - from.x) * elapsed, rules.shrinkTicks);
      st.z = from.z + floorDiv((to.z - from.z) * elapsed, rules.shrinkTicks);
      st.radius = from.radius + floorDiv((to.radius - from.radius) * elapsed, rules.shrinkTicks);
    }
    if (st.ticksLeft <= 0) {
      if (st.stage === "wait") {
        st.stage = "shrink";
        st.ticksLeft = rules.shrinkTicks;
      } else {
        st.phase += 1;
        if (st.phase >= st.circles.length) {
          st.stage = "closed";
          st.ticksLeft = 0;
        } else {
          const next = phaseRules(r, st.phase);
          st.stage = "wait";
          st.ticksLeft = next.waitTicks;
          st.damagePerSecond = next.damagePerSecond;
        }
      }
      state.events.push({ kind: "storm", phase: st.phase, stage: st.stage });
    }
  }
  if (state.tick % r.stormEveryTicks !== 0) return;
  for (const b of state.bodies) {
    if (b.stage === "out" || b.health <= 0 || insideStorm(st, b.x, b.z)) continue;
    const loss = Math.min(b.health, st.damagePerSecond);
    b.health -= loss;
    b.damageTaken += loss;
    if (b.health <= 0 && blow.by[b.index] === undefined) blow.by[b.index] = -1;
  }
}

/* ------------------------------------------------------------------ knockouts and the end */

/**
 * Everyone at 0 health is out: placed (#N of M) from the bottom up. Several on one tick place
 * by the health and shield they started the tick with (more places higher), then entrant order.
 * If that would leave nobody, the best of them stays in with 1 health: there is always a winner.
 * The shooter whose hit did it gets the knockout; what the body carried drops where it fell.
 */
function knockOut(state: RoyaleState, space: RoyaleSpace, startHp: readonly number[], blow: Blows): void {
  const down = state.bodies.filter((b) => b.stage !== "out" && b.health <= 0);
  if (down.length === 0) return;
  down.sort((a, b) => startHp[b.index]! - startHp[a.index]! || a.index - b.index);
  if (down.length >= state.alive) {
    const survivor = down.shift()!;
    survivor.health = 1;
  }
  const first = state.alive - down.length + 1;
  down.forEach((b, i) => {
    const by = blow.by[b.index];
    const killer = by === undefined || by < 0 ? null : by;
    // Knocked out at the wheel (the storm): the car is left empty, and the body falls beside it.
    if (b.vehicle >= 0) leaveVehicle(state, space, b, true);
    b.stage = "out";
    b.airborne = false;
    b.climbing = -1;
    b.flyTicks = 0;
    b.magnetTicks = 0;
    b.frozenTicks = 0;
    b.reloadTicks = 0;
    b.reloadTotal = 0;
    b.drawTicks = 0;
    b.aimTicks = 0;
    b.placement = first + i;
    b.knockedOutBy = killer;
    b.knockedOutTick = state.tick;
    if (killer !== null) state.bodies[killer]!.knockouts += 1;
    dropCarried(state, space, b);
    state.knockouts.push({ tick: state.tick, victim: b.index, by: killer, placement: b.placement });
    const [px, py, pz] = blow.push[b.index] ?? NO_PUSH;
    state.events.push({ kind: "knockout", victim: b.index, by: killer, placement: b.placement, px: px + 0, py: py + 0, pz: pz + 0 });
  });
  state.alive -= down.length;
}

function finish(state: RoyaleState): void {
  const winner = state.bodies.find((b) => b.stage !== "out")!;
  winner.placement = 1;
  state.phase = "over";
  state.result = {
    winner: winner.index,
    placements: state.bodies.map((b) => b.placement!),
    knockouts: state.bodies.map((b) => b.knockouts),
    damageDealt: state.bodies.map((b) => b.damageDealt),
    knockedOutBy: state.bodies.map((b) => b.knockedOutBy),
    lengthTicks: state.tick,
    lengthSeconds: floorDiv(state.tick, state.rules.simHz),
  };
}
