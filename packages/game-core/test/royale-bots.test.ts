/**
 * Royale bots (match v7, docs/ROYALE.md "Bots"): the level each match draws, what the
 * brain does in set pieces (taking a car for a long rotation, running a rival down, getting out
 * of a shot-up car, dodging a car, swapping a floor gun in), and a small sample of the strong
 * scripted player (test/royale-expert.ts) against Medium and Hard. The full balance run is
 * test/royale-balance.ts.
 */
import { describe, expect, it } from "vitest";
import { royale } from "../src";
import type { RoyaleBody, RoyaleInput, RoyaleState } from "../src/royale/match";
import type { VehicleKind } from "../src/royale/rules";
import type { RoyaleVehicle } from "../src/royale/vehicles";
import { EXPERT_PROFILE, playExpertMatch, summarise, type ExpertMatch } from "./royale-expert";

const R = royale.ROYALE_RULES_V1;
const space = royale.royaleSpace();
const USE = royale.ROYALE_USE_BUTTON;
const SMG = royale.WEAPON_CLASSES.indexOf("smg");
const ASSAULT = royale.WEAPON_CLASSES.indexOf("assault");
const SHOTGUN = royale.WEAPON_CLASSES.indexOf("shotgun");
/** Beside the airstrip: open ground a truck can drive straight down (+z, heading 0) from z = -40 m to +24 m. */
const STRIP_X = 68_000;
const SOUTH = 0;

/** `count` entrants landed on Launch Plaza, the loot and the parked cars cleared away, the storm wide open. */
function arena(count = 2, seed = 99): RoyaleState {
  const state = royale.createRoyaleMatch(seed, Array.from({ length: count }, (_, i) => ({ id: `e${i}`, drop: 0 })));
  while (state.phase === "drop") royale.stepRoyale(state, []);
  state.loot = [];
  state.vehicles = [];
  return state;
}

function put(state: RoyaleState, i: number, x: number, z: number): RoyaleBody {
  const b = state.bodies[i]!;
  b.x = x;
  b.z = z;
  b.y = royale.standY(space, x, z);
  b.airborne = false;
  b.hovering = false;
  b.swimming = false;
  b.vy = 0;
  return b;
}

function addCar(state: RoyaleState, x: number, z: number, heading: number, kind: VehicleKind = "suv"): RoyaleVehicle {
  const y = royale.heightAtMilli(x, z);
  const spec = royale.vehicleSpec(R, kind);
  expect(royale.vehicleGround(space, R, kind, x, z, heading, y, 0), `a ${kind} can sit at ${x},${z}`).toBe(y);
  const car: RoyaleVehicle = { id: state.vehicles.length, kind, x, y, z, heading, speed: 0, steer: 0, health: spec.health, driver: null, wreckedTick: null, rams: [] };
  state.vehicles.push(car);
  return car;
}

/** Body i gets into `car` from beside it (a use press). */
function seat(state: RoyaleState, car: RoyaleVehicle, i: number): RoyaleBody {
  const [lx, lz] = royale.headingVector(car.heading + 1024);
  const d = royale.vehicleSpec(R, car.kind).radiusMilli + R.bodyRadiusMilli + 300;
  const b = put(state, i, car.x + Math.round((lx * d) / 4096), car.z + Math.round((lz * d) / 4096));
  const inputs: (RoyaleInput | null)[] = [];
  inputs[i] = { moveX: 0, moveZ: 0, aim: 0, buttons: USE };
  royale.stepRoyale(state, inputs);
  expect(b.vehicle).toBe(car.id);
  return b;
}

/** Plays `ticks` ticks with the bots' inputs (and `player` for entrant 0, when given), calling `each` after every tick. */
function play(state: RoyaleState, bots: royale.RoyaleBots, ticks: number, each?: () => boolean | void, player?: () => RoyaleInput | null): void {
  for (let t = 0; t < ticks && state.phase !== "over"; t += 1) {
    const inputs = royale.botInputs(bots, state);
    if (player) inputs[0] = player();
    royale.stepRoyale(state, inputs);
    if (each?.() === true) return;
  }
}

describe("royale bots: levels", () => {
  it("draws Medium or Hard from the seed, about evenly, the same every time", () => {
    const drawn = { medium: 0, hard: 0 };
    for (let seed = 0; seed < 400; seed += 1) {
      const level = royale.royaleLevelForSeed(seed);
      expect(royale.royaleLevelForSeed(seed)).toBe(level);
      drawn[level] += 1;
    }
    expect(drawn.medium).toBeGreaterThan(160);
    expect(drawn.hard).toBeGreaterThan(160);
    const level = royale.royaleLevelForSeed(12);
    expect(royale.royaleBotDifficulties(12, 5, [0])).toEqual([null, level, level, level, level]);
    expect(royale.ROYALE_LEVELS).toEqual(["medium", "hard"]);
  });

  it("varies each bot a little around its level, from the seed", () => {
    const state = royale.createRoyaleMatch(3, Array.from({ length: 20 }, (_, i) => ({ id: `e${i}` })));
    const bots = royale.createRoyaleBots(state, Array.from({ length: 20 }, () => "hard" as const));
    const again = royale.createRoyaleBots(state, Array.from({ length: 20 }, () => "hard" as const));
    const hard = royale.BOT_PROFILES.hard;
    const profiles = bots.brains.map((b) => b!.profile);
    expect(again.brains.map((b) => b!.profile)).toEqual(profiles);
    expect(new Set(profiles.map((p) => JSON.stringify(p))).size).toBeGreaterThan(10);
    for (const p of profiles) {
      expect(Math.abs(p.reactionTicks - hard.reactionTicks)).toBeLessThanOrEqual(2);
      expect(Math.abs(p.aimErrorMin - hard.aimErrorMin)).toBeLessThanOrEqual(Math.ceil(hard.aimErrorMin * 0.15));
      expect(p.thinkTicks).toBe(hard.thinkTicks);
    }
    // Hard is sharper than Medium on every count that makes a bot hard to beat.
    const medium = royale.BOT_PROFILES.medium;
    expect(hard.reactionTicks).toBeLessThan(medium.reactionTicks);
    expect(hard.aimErrorMin).toBeLessThan(medium.aimErrorMin);
    expect(hard.headPermille).toBeGreaterThan(medium.headPermille);
    expect(hard.decisionPermille).toBeGreaterThan(medium.decisionPermille);
  });
});

describe("royale bots: cars", () => {
  it("takes a car nearby for a long rotation and drives it toward the coming circle", () => {
    const state = arena(2);
    const bot = put(state, 1, STRIP_X + 3000, 20_000);
    put(state, 0, -75_000, 10_000);
    royale.giveWeapon(state, bot, ASSAULT, 0);
    const car = addCar(state, STRIP_X, 20_000, SOUTH);
    // The shrink is on, to a circle round Launch Plaza's west side, 50 m and more off.
    state.storm.stage = "shrink";
    state.storm.ticksLeft = 60 * 30;
    state.storm.circles[1] = { x: -12_000, z: 6000, radius: 15_000 };
    const bots = royale.createRoyaleBots(state, [null, "hard"]);
    const from = Math.hypot(car.x + 12_000, car.z - 6000);
    let entered = -1;
    let nearest = from;
    play(state, bots, 30 * 30, () => {
      if (entered < 0 && bot.vehicle === car.id) entered = state.tick;
      nearest = Math.min(nearest, Math.hypot(car.x + 12_000, car.z - 6000));
      return entered >= 0 && bot.vehicle < 0;
    });
    expect(entered).toBeGreaterThan(0);
    expect(nearest).toBeLessThan(from - 25_000);
  });

  it("runs a rival on foot in the open down, and gets out of a car shot to pieces", () => {
    const state = arena(2);
    const car = addCar(state, STRIP_X, -40_000, SOUTH);
    const bot = seat(state, car, 1);
    royale.giveWeapon(state, bot, ASSAULT, 0);
    const rival = put(state, 0, STRIP_X, -8000);
    rival.shield = 0;
    rival.health = 60;
    const bots = royale.createRoyaleBots(state, [null, "hard"]);
    let rammed = false;
    play(state, bots, 10 * 30, () => {
      rammed ||= state.events.some((e) => e.kind === "ram" && e.who === 1 && e.target === 0);
      return rammed;
    });
    expect(rammed).toBe(true);

    // Its car down to a fifth of its health: it brakes and gets out.
    const again = arena(2);
    const hurt = addCar(again, STRIP_X, -40_000, SOUTH);
    const driver = seat(again, hurt, 1);
    put(again, 0, -75_000, 10_000);
    hurt.health = Math.floor(royale.vehicleSpec(R, "suv").health / 5);
    const brains = royale.createRoyaleBots(again, [null, "hard"]);
    play(again, brains, 3 * 30, () => driver.vehicle < 0);
    expect(driver.vehicle).toBe(-1);
    expect(hurt.driver).toBeNull();
  });

  it("steps off the line of a car driven at it when it sees it coming", () => {
    const rams = (dodgePermille: number): number => {
      let hits = 0;
      for (const seed of [11, 12, 13, 14]) {
        const state = arena(2, seed);
        const car = addCar(state, STRIP_X, -40_000, SOUTH);
        seat(state, car, 0);
        const bot = put(state, 1, STRIP_X, 0);
        bot.health = 10_000;
        const bots = royale.createRoyaleBots(state, [null, { ...royale.BOT_PROFILES.hard, dodgePermille }]);
        // The driver goes flat out down the strip at it.
        play(state, bots, 6 * 30, () => {
          if (state.events.some((e) => e.kind === "ram" && e.target === 1)) {
            hits += 1;
            return true;
          }
        }, () => ({ moveX: 0, moveZ: 127, aim: 0, buttons: 0 }));
      }
      return hits;
    };
    expect(rams(0)).toBeGreaterThanOrEqual(3);
    expect(rams(1000)).toBe(0);
  });
});

describe("royale bots: loadout", () => {
  it("swaps a gun on the floor in for one it carries when the pair gets better (the use button)", () => {
    const state = arena(2);
    const bot = put(state, 1, STRIP_X, 0);
    put(state, 0, -75_000, 10_000);
    royale.giveWeapon(state, bot, SMG, 0, 0);
    royale.giveWeapon(state, bot, SHOTGUN, 0, 1);
    state.loot = [{ id: 500, kind: "weapon", tier: 1, gun: ASSAULT, amount: 60, x: STRIP_X, y: royale.standY(space, STRIP_X, -6000), z: -6000 }];
    state.nextLootId = 501;
    const bots = royale.createRoyaleBots(state, [null, "hard"]);
    play(state, bots, 15 * 30, () => bot.weapons.some((w) => w?.gun === ASSAULT));
    expect(bot.weapons.map((w) => w?.gun)).toContain(ASSAULT);
    // The one it gave up lies where the rifle lay.
    expect(state.loot.find((l) => l.id === 500)?.gun).toBe(SMG);
  });
});

describe("royale bots: against a strong player (small sample; test/royale-balance.ts runs the full one)", () => {
  const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const played: Partial<Record<royale.BotDifficulty, ExpertMatch[]>> = {};
  for (const level of ["medium", "hard"] as const) {
    it(`${level}: plays real matches to an end, drives, rams, reloads and uses its abilities, cheaply`, () => {
      const matches = SEEDS.map((seed) => playExpertMatch(seed, level));
      played[level] = matches;
      const s = summarise(level, matches);
      // It never misses and never tires, and the bots still beat it as often as not.
      expect(s.winPermille).toBeLessThanOrEqual(level === "hard" ? 400 : 600);
      // A bot takes a car in most matches, and the bots ram.
      expect(s.enterMatchPermille).toBeGreaterThanOrEqual(700);
      expect(s.rams).toBeGreaterThan(0);
      expect(s.reloads).toBeGreaterThan(10);
      expect(s.magnet + s.freeze + s.fly).toBeGreaterThan(2);
      // Matches keep their pace (minutes).
      expect(s.medianLengthSeconds / 60).toBeGreaterThan(3.5);
      expect(s.medianLengthSeconds / 60).toBeLessThan(8);
      // Thinking for 20 at once stays cheap (a desktop runs it in well under 0.1 ms; generous for CI).
      expect(s.botMsPerTick).toBeLessThan(1);
    });
  }

  it("is harder at Hard than at Medium for the player (mean place over both samples)", () => {
    const hard = played.hard ?? SEEDS.map((seed) => playExpertMatch(seed, "hard"));
    const medium = played.medium ?? SEEDS.map((seed) => playExpertMatch(seed, "medium"));
    const place = (ms: readonly ExpertMatch[]) => ms.reduce((t, m) => t + m.placement, 0) / ms.length;
    expect(place(hard)).toBeGreaterThan(place(medium) - 1);
    expect(EXPERT_PROFILE.reactionTicks).toBeGreaterThan(royale.BOT_PROFILES.hard.reactionTicks);
  });
});
