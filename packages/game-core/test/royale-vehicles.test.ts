import { describe, expect, it } from "vitest";
import { AIM_VECTORS, BUTTON, royale } from "../src";
import type { RoyaleBody, RoyaleEvent, RoyaleInput, RoyaleState } from "../src/royale/match";
import type { VehicleKind } from "../src/royale/rules";
import type { RoyaleVehicle, VehicleShape } from "../src/royale/vehicles";

const R = royale.ROYALE_RULES_V1;
const ASSAULT = royale.WEAPON_CLASSES.indexOf("assault");

/** A full-damage shot of the gun `shooter` holds (inside its falloff, not the head). */
function legendaryShot(shooter: RoyaleBody): number {
  return royale.shotDamage(R, shooter.weapons[shooter.slot]!, 0, false);
}
const space = royale.royaleSpace();
const w = royale.world();
const USE = royale.ROYALE_USE_BUTTON;
const KINDS = royale.VEHICLE_KIND_NAMES;
const NORTH = 2048;
const EAST = 1024;
const WEST = 3072;

const spec = (kind: VehicleKind) => royale.vehicleSpec(R, kind);
const shape = (car: RoyaleVehicle): VehicleShape => royale.vehicleShape(R, car);
/** A body and a car of `kind` touch at this distance from the car's spine. */
const contact = (kind: VehicleKind) => spec(kind).radiusMilli + R.bodyRadiusMilli;
/** How far (x, z) lies from a car's spine. */
const fromSpine = (car: RoyaleVehicle, x: number, z: number) => Math.sqrt(royale.spineDistance2(shape(car), x, z));

/** Every number anywhere in `value` is an integer (the sim keeps no floats). */
function allIntegers(value: unknown, path = "state"): string | null {
  if (typeof value === "number") return Number.isInteger(value) ? null : path;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const bad = allIntegers(value[i], `${path}[${i}]`);
      if (bad) return bad;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      const bad = allIntegers(item, `${path}.${key}`);
      if (bad) return bad;
    }
  }
  return null;
}

/** Two (or more) entrants landed on Launch Plaza, the loot and the parked cars cleared away. */
function arena(count = 2, seed = 99): RoyaleState {
  const state = royale.createRoyaleMatch(seed, Array.from({ length: count }, (_, i) => ({ id: `e${i}`, drop: 0 })));
  while (state.phase === "drop") royale.stepRoyale(state, []);
  state.loot = [];
  state.vehicles = [];
  return state;
}

/** Parks a car of `kind` (the SUV: the base car's figures) at (x, z) facing `heading`. */
function addCar(state: RoyaleState, x: number, z: number, heading: number, kind: VehicleKind = "suv"): RoyaleVehicle {
  const y = royale.heightAtMilli(x, z);
  const car: RoyaleVehicle = { id: state.vehicles.length, kind, x, y, z, heading, speed: 0, steer: 0, health: spec(kind).health, driver: null, wreckedTick: null, rams: [] };
  expect(royale.vehicleGround(space, R, kind, x, z, heading, y, 0), `a ${kind} can sit at ${x},${z}`).toBe(y);
  state.vehicles.push(car);
  return car;
}

/** Puts body i on its feet at (x, z). */
function put(state: RoyaleState, i: number, x: number, z: number): RoyaleBody {
  const b = state.bodies[i]!;
  expect(royale.footingAt(space, x, z), `footing at ${x},${z}`).not.toBe(royale.FOOTING.none);
  b.x = x;
  b.z = z;
  b.y = royale.standY(space, x, z);
  b.airborne = false;
  b.hovering = false;
  b.swimming = false;
  b.vy = 0;
  return b;
}

/** (x, z) beside a car's middle: off its left side (+1) or its right (−1), `beyond` past its rim. */
function beside(car: RoyaleVehicle, side: 1 | -1, beyond: number): [number, number] {
  const [lx, lz] = royale.headingVector(car.heading + 1024);
  const d = side * (spec(car.kind).radiusMilli + beyond);
  return [car.x + Math.round((lx * d) / 4096), car.z + Math.round((lz * d) / 4096)];
}

/** (x, z) `ahead` mm in front of a car's nose (negative: behind its tail). */
function aheadOf(car: RoyaleVehicle, ahead: number): [number, number] {
  const [hx, hz] = royale.headingVector(car.heading);
  const s = spec(car.kind);
  const d = ahead >= 0 ? s.spineMilli + s.radiusMilli + ahead : -(s.spineMilli + s.radiusMilli) + ahead;
  return [car.x + Math.round((hx * d) / 4096), car.z + Math.round((hz * d) / 4096)];
}

const idle = (buttons = 0): RoyaleInput => ({ moveX: 0, moveZ: 0, aim: 0, buttons });
const drive = (throttle: number, steer = 0, buttons = 0): RoyaleInput => ({ moveX: steer, moveZ: throttle, aim: 0, buttons });

/** Steps with `input` for body 0 (null for the rest), `ticks` times or until `until`; returns the ticks played. */
function run(state: RoyaleState, input: RoyaleInput | null, ticks: number, until?: () => boolean): number {
  for (let t = 0; t < ticks; t += 1) {
    royale.stepRoyale(state, [input]);
    expect(problem(state), `tick ${state.tick}`).toBeNull();
    if (until?.()) return t + 1;
  }
  return ticks;
}

/** Body i gets into the car it stands beside (a use press, then a release). */
function getIn(state: RoyaleState, car: RoyaleVehicle, i = 0): RoyaleBody {
  const b = put(state, i, ...beside(car, -1, R.bodyRadiusMilli + 300));
  const inputs: (RoyaleInput | null)[] = [];
  inputs[i] = idle(USE);
  royale.stepRoyale(state, inputs);
  expect(b.vehicle).toBe(car.id);
  inputs[i] = idle();
  royale.stepRoyale(state, inputs);
  return b;
}

/** Seats body i in a car directly (no use press), for setups. */
function seatIn(state: RoyaleState, car: RoyaleVehicle, i: number): RoyaleBody {
  const b = state.bodies[i]!;
  Object.assign(b, { vehicle: car.id, x: car.x, y: car.y, z: car.z, airborne: false, hovering: false, swimming: false, climbing: -1 });
  car.driver = i;
  return b;
}

/** What's wrong with the cars and the bodies around them, or null. */
function problem(state: RoyaleState): string | null {
  for (const car of state.vehicles) {
    const s = spec(car.kind);
    if (car.y !== royale.heightAtMilli(car.x, car.z)) return `car ${car.id} off the ground`;
    if (royale.vehicleGround(space, R, car.kind, car.x, car.z, car.heading, car.y, 0) === null) return `car ${car.id} where a ${car.kind} can't be`;
    if (car.heading < 0 || car.heading >= royale.VEHICLE_HEADING_STEPS) return `car ${car.id} heading ${car.heading}`;
    if (car.health < 0 || car.health > s.health) return `car ${car.id} health ${car.health}`;
    if (car.speed > s.topSpeedMilli || car.speed < -s.reverseSpeedMilli) return `car ${car.id} speed ${car.speed}`;
    if (car.driver !== null) {
      const d = state.bodies[car.driver]!;
      if (d.vehicle !== car.id || d.x !== car.x || d.y !== car.y || d.z !== car.z) return `car ${car.id}'s driver isn't in it`;
    }
    for (const other of state.vehicles) {
      if (other === car) continue;
      const reach = s.radiusMilli + spec(other.kind).radiusMilli - 1;
      if (royale.vehicleGap(shape(car), shape(other)).d2 < reach * reach) return `cars ${car.id} and ${other.id} overlap`;
    }
  }
  for (const b of state.bodies) {
    if (b.vehicle >= 0 && state.vehicles[b.vehicle]!.driver !== b.index) return `body ${b.index} in a car that isn't its own`;
    if (b.stage !== "ground" || b.vehicle >= 0) continue;
    for (const car of state.vehicles) {
      if (Math.abs(b.y - car.y) < spec(car.kind).heightMilli && fromSpine(car, b.x, b.z) < contact(car.kind) - 2) return `body ${b.index} inside car ${car.id}`;
    }
  }
  return null;
}

describe("royale cars: the contract", () => {
  it("exports the use button, the heading steps, the match version (v9: steadier guns, over v8's snow in flight, v7's bots, v6's guns and v5's car kinds) and a fleet of ten", () => {
    expect(royale.ROYALE_USE_BUTTON).toBe(BUTTON.switch);
    expect(royale.VEHICLE_HEADING_STEPS).toBe(4096);
    expect(royale.ROYALE_MATCH_VERSION).toBe("royale-match-v9");
    expect(R.vehicleCount).toBe(10);
    expect(R.vehicleFleet).toHaveLength(R.vehicleCount);
    expect(R.vehicleFleet.filter((k) => k === "sports").length).toBeGreaterThanOrEqual(2);
    expect(R.vehicleFleet.filter((k) => k === "truck").length).toBeGreaterThanOrEqual(2);
    expect(new Set(R.vehicleFleet)).toEqual(new Set(KINDS));
    expect(R.vehicleKinds).toBe(royale.VEHICLE_KINDS);
    // The base car (match v4's) is unchanged: the SUV has its figures.
    expect(R.vehicleHealth).toBe(300);
    expect(R.vehicleHealth).toBeGreaterThan(R.maxHealth + R.maxShield);
    expect(R.vehicleTopSpeedMilli).toBe(3 * R.runMilli);
    expect(R.vehicleReverseSpeedMilli).toBeLessThan(R.vehicleTopSpeedMilli);
    expect(R.vehicleEnterReachMilli).toBe(1300);
    const suv = R.vehicleKinds.suv;
    expect([suv.health, suv.topSpeedMilli, suv.reverseSpeedMilli, suv.accelMilli, suv.brakeMilli, suv.turnSteps, suv.turnSpeedMilli]).toEqual([
      R.vehicleHealth,
      R.vehicleTopSpeedMilli,
      R.vehicleReverseSpeedMilli,
      R.vehicleAccelMilli,
      R.vehicleBrakeMilli,
      R.vehicleTurnSteps,
      R.vehicleTurnSpeedMilli,
    ]);
    expect(allIntegers(R, "rules")).toBeNull();
  });

  it("sizes every kind like the real thing, and makes each feel its own", () => {
    const size = (k: VehicleKind) => [R.vehicleKinds[k].lengthMilli, R.vehicleKinds[k].widthMilli, R.vehicleKinds[k].heightMilli];
    expect(size("sports")).toEqual([4500, 2000, 1200]);
    expect(size("muscle")).toEqual([4800, 2000, 1400]);
    expect(size("suv")).toEqual([4800, 2000, 1900]);
    expect(size("pickup")).toEqual([5400, 2100, 1900]);
    expect(size("truck")).toEqual([8500, 2600, 3400]);
    // Its capsule: as wide and as long as it is.
    for (const k of KINDS) {
      const s = spec(k);
      expect(2 * s.radiusMilli).toBe(s.widthMilli);
      expect(2 * (s.spineMilli + s.radiusMilli)).toBe(s.lengthMilli);
    }
    const by = (field: "topSpeedMilli" | "health" | "ramMass" | "accelMilli") => [...KINDS].sort((a, b) => R.vehicleKinds[b][field] - R.vehicleKinds[a][field]);
    // Sports: the fastest and the most fragile. Muscle: fast and heavier. Truck: the slowest, toughest, heaviest, slowest off the line.
    expect(by("topSpeedMilli")).toEqual(["sports", "muscle", "suv", "pickup", "truck"]);
    expect(by("health")[0]).toBe("truck");
    expect(by("health").at(-1)).toBe("sports");
    expect(by("ramMass")).toEqual(["truck", "pickup", "suv", "muscle", "sports"]);
    expect(by("accelMilli").at(-1)).toBe("truck");
    expect(R.vehicleKinds.truck.health).toBeGreaterThanOrEqual(3 * R.vehicleKinds.suv.health);
    // Pickup: like the SUV, a bit slower. SUV tougher than the sports and muscle cars.
    expect(R.vehicleKinds.pickup.topSpeedMilli).toBeLessThan(R.vehicleKinds.suv.topSpeedMilli);
    expect(R.vehicleKinds.suv.health).toBeGreaterThan(R.vehicleKinds.muscle.health);
    // Turning circle radius (mm) at low speed and at top speed: the truck's are the widest, the sports car's the tightest at low speed.
    const radius = (k: VehicleKind, speed: number) => (Math.max(speed, R.vehicleKinds[k].turnSpeedMilli) * 4096) / (2 * Math.PI * R.vehicleKinds[k].turnSteps);
    for (const k of KINDS) {
      if (k === "truck") continue;
      expect(radius("truck", 0)).toBeGreaterThan(radius(k, 0) * 1.8);
      expect(radius("truck", R.vehicleKinds.truck.topSpeedMilli)).toBeGreaterThan(radius(k, R.vehicleKinds[k].topSpeedMilli));
      expect(radius("sports", 0)).toBeLessThanOrEqual(radius(k, 0));
    }
  });

  it("points headings like AIM_VECTORS at 16 times the resolution (0 +z, 1024 +x)", () => {
    for (let step = 0; step < 256; step += 1) expect(royale.headingVector(step * 16)).toEqual([...AIM_VECTORS[step]!]);
    expect(royale.headingVector(0)).toEqual([0, 4096]);
    expect(royale.headingVector(EAST)).toEqual([4096, 0]);
    expect(royale.headingVector(NORTH)).toEqual([0, -4096]);
    expect(royale.headingVector(-1)).toEqual(royale.headingVector(4095));
    for (const h of [0, 7, 512, 1000, 2047, 3333, 4095]) {
      const [x, z] = royale.headingVector(h);
      expect(royale.headingToward(x * 100, z * 100)).toBe(h);
      expect(Math.abs(Math.hypot(x, z) - 4096)).toBeLessThan(8);
    }
    expect(royale.headingAimStep(4095)).toBe(0);
    expect(royale.headingAimStep(EAST)).toBe(64);
  });

  it("measures capsules: distance to a spine, and the gap between two", () => {
    const truck = royale.shapeAt(spec("truck"), 0, 0, 0, EAST);
    expect([truck.radius, truck.spine]).toEqual([1300, 2950]);
    // Beside its middle, off its nose, and off a corner.
    expect(royale.spineDistance2(truck, 1000, 2000)).toBe(2000 * 2000);
    expect(royale.spineDistance2(truck, 5000, 0)).toBe(2050 * 2050);
    expect(royale.spineDistance2(truck, -5950, 4000)).toBe(3000 * 3000 + 4000 * 4000);
    expect(royale.spineNearest(truck, 100_000, 7)).toEqual([2950, 0]);
    // Two crossing spines: no gap. Parallel ones side by side: their distance apart. End to end: the gap between the ends.
    const across = royale.shapeAt(spec("sports"), 1000, 0, 500, NORTH);
    expect(royale.vehicleGap(truck, across).d2).toBe(0);
    const alongside = royale.shapeAt(spec("sports"), 1000, 0, 2600, EAST);
    expect(royale.vehicleGap(truck, alongside).d2).toBe(2600 * 2600);
    const behind = royale.shapeAt(spec("sports"), -9000, 0, 0, WEST);
    const gap = royale.vehicleGap(truck, behind);
    expect(gap.d2).toBe((9000 - 2950 - 1250) ** 2);
    expect([gap.ax, gap.az, gap.bx, gap.bz]).toEqual([-2950, 0, -9000 + 1250, 0]);
    // A row of discs along the spine, no more than the spacing apart, end to end.
    const discs = royale.vehicleDiscs(truck, 1300);
    expect(discs.length / 2).toBe(Math.ceil(5900 / 1300) + 1);
    expect([discs[0], discs.at(-2)]).toEqual([-2950, 2950]);
  });
});

describe("royale cars: spawns", () => {
  it("parks the fleet, one car per kind in it, on open, flat, dry ground with room for its capsule, the same for the same seed", () => {
    for (const seed of [1, 2, 3, 7, 99, 12345]) {
      const state = royale.createRoyaleMatch(seed, [{ id: "a" }, { id: "b" }]);
      const again = royale.createRoyaleMatch(seed, [{ id: "a" }, { id: "b" }, { id: "c" }]);
      expect(state.vehicles.length).toBe(R.vehicleCount);
      expect(again.vehicles).toEqual(state.vehicles);
      expect(state.vehicles.map((c) => c.kind)).toEqual(R.vehicleFleet);
      state.vehicles.forEach((car, i) => {
        const s = spec(car.kind);
        expect(car.id).toBe(i);
        expect([car.speed, car.steer, car.health, car.driver, car.wreckedTick, car.rams]).toEqual([0, 0, s.health, null, null, []]);
        expect(car.y).toBe(royale.heightAtMilli(car.x, car.z));
        expect(car.y).toBeGreaterThan(royale.WATER_LEVEL_MILLI);
        expect(royale.slopePermilleAt(car.x, car.z)).toBeLessThanOrEqual(250);
        expect(royale.vehicleGround(space, R, car.kind, car.x, car.z, car.heading, car.y, 0)).toBe(car.y);
        for (let k = 0, discs = royale.vehicleDiscs(shape(car), s.radiusMilli); k < discs.length; k += 2) {
          expect(royale.solidNear(space, discs[k]!, discs[k + 1]!, s.radiusMilli)).toBeNull();
          expect(royale.onMainBody(space, discs[k]!, discs[k + 1]!)).toBe(true);
        }
        for (const l of w.lootSpawns) expect(fromSpine(car, l.x, l.z)).toBeGreaterThan(s.radiusMilli + R.pickupRadiusMilli);
        for (const p of w.dropPoints) expect(fromSpine(car, p.x, p.z)).toBeGreaterThan(contact(car.kind) + 1000);
        for (const other of state.vehicles) {
          if (other === car) continue;
          expect(Math.sqrt(royale.vehicleGap(shape(car), shape(other)).d2)).toBeGreaterThan(s.radiusMilli + spec(other.kind).radiusMilli + 1000);
        }
        // On a spot of its kind, on a path or in a place.
        const spot = royale.vehicleSpots(car.kind).find((p) => p.x === car.x && p.z === car.z)!;
        expect(spot).toBeDefined();
        expect(spot.place !== null || spot.path !== null).toBe(true);
        expect(spot.reversible ? [spot.heading, (spot.heading + 2048) % 4096] : [spot.heading]).toContain(car.heading);
      });
      expect(allIntegers(state.vehicles, "vehicles")).toBeNull();
    }
    const a = royale.createRoyaleMatch(1, [{ id: "a" }, { id: "b" }]).vehicles;
    const b = royale.createRoyaleMatch(2, [{ id: "a" }, { id: "b" }]).vehicles;
    expect(a).not.toEqual(b);
  });

  it("faces a path's cars along the path", () => {
    for (const kind of KINDS) {
      const spots = royale.vehicleSpots(kind);
      const onPaths = spots.filter((s) => s.path !== null);
      expect(onPaths.length, kind).toBeGreaterThan(kind === "truck" ? 6 : 10);
      for (const s of onPaths) {
        const path = w.paths.find((p) => p.id === s.path)!;
        const [hx, hz] = royale.headingVector(s.heading);
        // Some segment of the path runs within 3° of the heading, one way or the other.
        const along = path.points.slice(1).some((b, i) => {
          const a = path.points[i]!;
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          return Math.abs(hx * dx + hz * dz) / (4096 * Math.hypot(dx, dz)) > Math.cos((3 * Math.PI) / 180);
        });
        expect(along, `${s.path} ${s.x},${s.z}`).toBe(true);
      }
      expect(new Set(spots.filter((s) => s.path === null).map((s) => s.place)).size).toBeGreaterThanOrEqual(kind === "truck" ? 4 : 6);
    }
  });

  it("gives every spot a way out: 30 m straight ahead, including Momo Market's and Launch Plaza's", () => {
    for (const kind of KINDS) {
      const spots = royale.vehicleSpots(kind);
      for (const place of ["mango-market", "launch-plaza"] as const) expect(spots.some((s) => s.place === place && s.path === null), `${kind} in ${place}`).toBe(true);
      for (const s of spots) {
        expect(royale.vehicleDriveOut(space, R, kind, s.x, s.z, s.heading, 30_000), `${kind} at ${s.x},${s.z}`).toBe(30_000);
        if (s.reversible) expect(royale.vehicleDriveOut(space, R, kind, s.x, s.z, s.heading + 2048, 30_000)).toBe(30_000);
      }
    }
    // Facing the rally point isn't always the way out: some spots in a crowded place face elsewhere.
    const market = w.places.find((p) => p.id === "mango-market")!;
    const toward = (s: { x: number; z: number }) => royale.headingToward(market.rally.x - s.x, market.rally.z - s.z);
    const lattice = KINDS.flatMap((k) => royale.vehicleSpots(k).filter((s) => s.place === "mango-market" && s.path === null));
    expect(lattice.some((s) => s.heading !== toward(s))).toBe(true);
  });

  it("lets every parked car drive at least 30 m out of its spot in a real match", () => {
    for (let seed = 1; seed <= 24; seed += 1) {
      const start = royale.createRoyaleMatch(seed, [{ id: "a" }, { id: "b" }]);
      expect(start.vehicles.length).toBe(R.vehicleCount);
      for (const parked of start.vehicles) {
        const state = structuredClone(start);
        state.bodies[0]!.stage = "ground";
        state.bodies[1]!.stage = "out";
        const car = state.vehicles[parked.id]!;
        seatIn(state, car, 0);
        let furthest = 0;
        for (let t = 0; t < 150 && furthest < 30_000; t += 1) {
          royale.stepRoyale(state, [drive(127)]);
          furthest = Math.max(furthest, Math.hypot(car.x - parked.x, car.z - parked.z));
        }
        expect(furthest, `seed ${seed} car ${car.id} (${car.kind}) at ${parked.x},${parked.z} facing ${parked.heading}`).toBeGreaterThanOrEqual(30_000);
      }
    }
  });
});

describe("royale cars: getting in and out", () => {
  it("gets in with the use button within reach of its side, and out to a free spot beside it, once per press", () => {
    const state = arena();
    const car = addCar(state, 70_000, 20_000, NORTH);
    const b = put(state, 0, car.x + spec("suv").radiusMilli + R.vehicleEnterReachMilli - 100, car.z);
    expect(royale.vehicleToEnter(state, b)).toBe(0);
    royale.stepRoyale(state, [idle(USE)]);
    expect(b.vehicle).toBe(0);
    expect(car.driver).toBe(0);
    expect([b.x, b.y, b.z]).toEqual([car.x, car.y, car.z]);
    expect(state.events).toContainEqual({ kind: "vehicle", who: 0, vehicle: 0, action: "enter" });
    // Held: nothing more.
    run(state, idle(USE), 5);
    expect(b.vehicle).toBe(0);
    expect(state.events.some((e) => e.kind === "vehicle")).toBe(false);
    // Let go, press again: out, beside the car (its left side first: facing north, that's west).
    run(state, idle(), 1);
    royale.stepRoyale(state, [idle(USE)]);
    expect(b.vehicle).toBe(-1);
    expect(car.driver).toBeNull();
    expect(state.events).toContainEqual({ kind: "vehicle", who: 0, vehicle: 0, action: "exit" });
    expect(b.x).toBeLessThan(car.x);
    expect(fromSpine(car, b.x, b.z)).toBeGreaterThanOrEqual(contact("suv"));
    expect(fromSpine(car, b.x, b.z)).toBeLessThan(contact("suv") + 400);
    expect(royale.footingAt(space, b.x, b.z)).toBe(royale.FOOTING.land);
    expect(b.y).toBe(royale.standY(space, b.x, b.z));
    // And back in from there.
    run(state, idle(), 1);
    royale.stepRoyale(state, [idle(USE)]);
    expect(b.vehicle).toBe(0);
  });

  it("gets into a truck from beside its cab, well away from its centre, and out off its long side", () => {
    const state = arena();
    const truck = addCar(state, 70_000, 20_000, NORTH, "truck");
    // Level with its nose end, a metre off its side: 3.5 m from its centre.
    const [hx, hz] = royale.headingVector(truck.heading);
    const [sx, sz] = beside(truck, 1, 1000);
    const b = put(state, 0, sx + Math.round((hx * 2900) / 4096), sz + Math.round((hz * 2900) / 4096));
    expect(Math.hypot(b.x - truck.x, b.z - truck.z)).toBeGreaterThan(3000);
    expect(royale.vehicleToEnter(state, b)).toBe(truck.id);
    royale.stepRoyale(state, [idle(USE)]);
    expect(b.vehicle).toBe(truck.id);
    run(state, idle(), 1);
    royale.stepRoyale(state, [idle(USE)]);
    expect(b.vehicle).toBe(-1);
    expect(fromSpine(truck, b.x, b.z)).toBeGreaterThanOrEqual(contact("truck"));
    expect(fromSpine(truck, b.x, b.z)).toBeLessThan(contact("truck") + 400);
  });

  it("doesn't get in out of reach, in the water, in the air, into a wreck or a taken car", () => {
    const state = arena(3);
    const car = addCar(state, 70_000, 20_000, NORTH);
    const b = put(state, 0, ...beside(car, -1, R.vehicleEnterReachMilli + 200));
    royale.stepRoyale(state, [idle(USE)]);
    expect(b.vehicle).toBe(-1);
    // In reach but jumping.
    put(state, 0, ...beside(car, -1, R.bodyRadiusMilli + 200));
    royale.stepRoyale(state, [idle(BUTTON.jump)]);
    expect(b.airborne).toBe(true);
    royale.stepRoyale(state, [idle(USE)]);
    expect(b.vehicle).toBe(-1);
    run(state, null, 30, () => !b.airborne);
    // A wreck.
    car.wreckedTick = state.tick;
    car.health = 0;
    royale.stepRoyale(state, [idle(USE)]);
    expect(b.vehicle).toBe(-1);
    expect(royale.vehicleToEnter(state, b)).toBe(-1);
    // Two pressing for one car on the same tick: the first entrant gets it, the other stays out.
    const free = addCar(state, 70_000, 0, NORTH);
    put(state, 1, ...beside(free, 1, R.bodyRadiusMilli + 200));
    put(state, 2, ...beside(free, -1, R.bodyRadiusMilli + 200));
    royale.stepRoyale(state, [null, idle(USE), idle(USE)]);
    expect(free.driver).toBe(1);
    expect(state.bodies[2]!.vehicle).toBe(-1);
    // Swimming.
    const swimmer = state.bodies[2]!;
    swimmer.x = 0;
    swimmer.z = -112_000;
    swimmer.y = royale.swimY(space, 0, -112_000, R.swimDepthMilli);
    swimmer.swimming = true;
    const sea = addCar(state, 0, -104_000, EAST);
    swimmer.z = sea.z - 1600;
    expect(royale.vehicleToEnter(state, swimmer)).toBe(-1);
  });
});

describe("royale cars: driving", () => {
  it("accelerates to its top speed, brakes, rolls to a stop and reverses slower (the SUV: the base car)", () => {
    const state = arena();
    const car = addCar(state, 70_000, 38_000, NORTH);
    getIn(state, car);
    royale.stepRoyale(state, [drive(127)]);
    expect(car.speed).toBe(R.vehicleAccelMilli);
    const ticks = run(state, drive(127), 200, () => car.speed === R.vehicleTopSpeedMilli);
    expect(ticks).toBe(Math.ceil(R.vehicleTopSpeedMilli / R.vehicleAccelMilli) - 1);
    // Top speed: 15.3 m/s, straight north along the runway.
    const z = car.z;
    run(state, drive(127), 10);
    expect(car.speed).toBe(R.vehicleTopSpeedMilli);
    expect(z - car.z).toBe(10 * R.vehicleTopSpeedMilli);
    expect(car.x).toBe(70_000);
    expect((R.vehicleTopSpeedMilli * R.simHz) / 1000).toBeCloseTo(15.3, 5);
    // Half throttle eases down to half the top speed.
    run(state, drive(64), 120);
    expect(car.speed).toBe(Math.round((R.vehicleTopSpeedMilli * 64) / 127));
    // No throttle: rolling drag.
    const rolling = car.speed;
    royale.stepRoyale(state, [drive(0)]);
    expect(car.speed).toBe(rolling - R.vehicleDragMilli);
    // Brake: to a standstill, then reverse, up to the reverse top speed.
    royale.stepRoyale(state, [drive(-127)]);
    expect(car.speed).toBe(rolling - R.vehicleDragMilli - R.vehicleBrakeMilli);
    run(state, drive(-127), 60, () => car.speed === 0);
    expect(car.speed).toBe(0);
    royale.stepRoyale(state, [drive(-127)]);
    expect(car.speed).toBe(-R.vehicleAccelMilli);
    const zBack = car.z;
    run(state, drive(-127), 60);
    expect(car.speed).toBe(-R.vehicleReverseSpeedMilli);
    expect(car.z).toBeGreaterThan(zBack);
    // Forward throttle while reversing brakes first.
    royale.stepRoyale(state, [drive(127)]);
    expect(car.speed).toBe(-R.vehicleReverseSpeedMilli + R.vehicleBrakeMilli);
    // Nobody in it: it brakes to a stop by itself.
    run(state, drive(127), 80);
    royale.stepRoyale(state, [idle(USE)]);
    expect(car.driver).toBeNull();
    const before = car.speed;
    royale.stepRoyale(state, [null]);
    expect(car.speed).toBe(before - R.vehicleBrakeMilli);
    run(state, null, 30);
    expect(car.speed).toBe(0);
    expect(allIntegers(state)).toBeNull();
  });

  it("drives each kind by its own figures: top speed, acceleration, turning", () => {
    for (const kind of KINDS) {
      const k = R.vehicleKinds[kind];
      const state = arena();
      const car = addCar(state, 70_000, 38_000, NORTH, kind);
      seatIn(state, car, 0);
      royale.stepRoyale(state, [drive(127)]);
      expect(car.speed, kind).toBe(k.accelMilli);
      const ticks = run(state, drive(127), 300, () => car.speed === k.topSpeedMilli);
      expect(ticks, kind).toBe(Math.ceil(k.topSpeedMilli / k.accelMilli) - 1);
      // Full right at speed: its own turn rate.
      const h = car.heading;
      royale.stepRoyale(state, [drive(127, 127)]);
      expect(car.heading, kind).toBe(h - k.turnSteps);
      expect(royale.vehicleTurn(R, 100, 127, kind), kind).toBe(-Math.round((k.turnSteps * 100) / k.turnSpeedMilli));
    }
    // Without a kind, the base car (match v4's figures, the client's fallback).
    expect(royale.vehicleSpeed(R, 0, 127, true)).toBe(R.vehicleAccelMilli);
    expect(royale.vehicleTurn(R, 1000, 127)).toBe(-R.vehicleTurnSteps);
  });

  it("steers right from the driver's seat, faster with speed, never at a standstill, flipped in reverse", () => {
    const state = arena();
    const car = addCar(state, 70_000, 38_000, NORTH);
    getIn(state, car);
    // Standing still, the wheel turns but the car doesn't.
    run(state, drive(0, 127), 10);
    expect(car.heading).toBe(NORTH);
    expect(car.steer).toBe(127);
    // Slow: a gentle turn; facing north, a right turn heads east (the heading falls).
    royale.stepRoyale(state, [drive(127, 127)]);
    expect(car.speed).toBe(R.vehicleAccelMilli);
    expect(car.heading).toBe(NORTH - Math.round((R.vehicleTurnSteps * R.vehicleAccelMilli) / R.vehicleTurnSpeedMilli));
    run(state, drive(127), 20);
    const fast = car.heading;
    royale.stepRoyale(state, [drive(127, 127)]);
    expect(car.speed).toBeGreaterThanOrEqual(R.vehicleTurnSpeedMilli);
    expect(car.heading).toBe(fast - R.vehicleTurnSteps);
    const x = car.x;
    run(state, drive(127, 127), 8);
    expect(car.x).toBeGreaterThan(x);
    // Left raises the heading.
    const h = car.heading;
    royale.stepRoyale(state, [drive(127, -127)]);
    expect(car.heading).toBe(h + R.vehicleTurnSteps);
    // Reverse with the wheel right: the heading rises (the nose swings left).
    run(state, drive(-127), 90, () => car.speed <= -R.vehicleTurnSpeedMilli);
    const back = car.heading;
    royale.stepRoyale(state, [drive(-127, 127)]);
    expect(car.heading).toBe((back + R.vehicleTurnSteps) % 4096);
    // The driver looks along the car.
    expect(state.bodies[0]!.aim).toBe(royale.headingAimStep(car.heading));
  });

  it("follows the ground, up and down", () => {
    const state = arena();
    // Off the airstrip's pad (3.6 m) and down its margin to the west, toward the plaza path.
    const car = addCar(state, 60_000, -6_000, WEST);
    getIn(state, car);
    const heights = new Set<number>();
    run(state, drive(127), 90, () => {
      heights.add(car.y);
      return false;
    });
    expect(heights.size).toBeGreaterThan(5);
  });

  it("stops its nose at a wall, a cliff and deep water, and at another car", () => {
    for (const kind of ["suv", "truck"] as const) {
      const s = spec(kind);
      const nose = s.spineMilli + s.radiusMilli;
      // The hangar's east wall (x = 59 m).
      let state = arena();
      const hangar = w.structures.find((x) => x.kind === "hangar")!;
      const wall = hangar.x + hangar.w / 2;
      let car = addCar(state, 74_000, hangar.z, WEST, kind);
      getIn(state, car);
      run(state, drive(127), 150);
      expect(car.speed).toBe(0);
      expect(car.x - nose - wall, kind).toBeGreaterThanOrEqual(0);
      expect(car.x - nose - wall, kind).toBeLessThan(200);
      // The mesa's west cliff (steeper than MAX_SLOPE).
      state = arena();
      car = addCar(state, -86_000, -58_000, EAST, kind);
      getIn(state, car);
      run(state, drive(127), 150);
      expect(car.speed).toBe(0);
      expect(car.x).toBeGreaterThan(-86_000 + 2000);
      expect(royale.slopePermilleAt(car.x + nose + 300, car.z)).toBeGreaterThan(royale.MAX_SLOPE_PERMILLE);
      // The north beach: it drives into the shallows and stops before the deep water.
      state = arena();
      car = addCar(state, -4000, -87_000, NORTH, kind);
      getIn(state, car);
      run(state, drive(127), 250);
      expect(car.speed).toBe(0);
      expect(royale.waterDepthAtMilli(car.x, car.z - nose)).toBeGreaterThan(0);
      expect(royale.waterDepthAtMilli(car.x, car.z - nose)).toBeLessThanOrEqual(royale.WADE_DEPTH_MILLI);
      expect(royale.waterDepthAtMilli(car.x, car.z - nose - 200)).toBeGreaterThan(royale.WADE_DEPTH_MILLI - 60);
    }
    // Another car, side on: both stop, touching, not overlapping; the parked one doesn't move.
    const state = arena();
    const car = addCar(state, 70_000, 34_000, NORTH, "truck");
    const parked = addCar(state, 70_000, 10_000, EAST, "sports");
    getIn(state, car);
    run(state, drive(127), 150);
    expect(car.speed).toBe(0);
    expect(parked.speed).toBe(0);
    const gap = Math.sqrt(royale.vehicleGap(shape(car), shape(parked)).d2);
    expect(gap).toBeGreaterThanOrEqual(spec("truck").radiusMilli + spec("sports").radiusMilli);
    expect(gap).toBeLessThan(spec("truck").radiusMilli + spec("sports").radiusMilli + 200);
    expect([parked.x, parked.z]).toEqual([70_000, 10_000]);
    // It can back away again.
    const stopped = car.z;
    run(state, drive(-127), 40);
    expect(car.z).toBeGreaterThan(stopped + 2000);
  });

  it("swings a long car's tail, not through walls: a truck can't turn into a wall it runs along", () => {
    const state = arena();
    const hangar = w.structures.find((x) => x.kind === "hangar")!;
    const wall = hangar.x + hangar.w / 2;
    const s = spec("truck");
    // Parallel to the hangar's east wall, heading north, its side 0.3 m off it.
    const truck = addCar(state, wall + s.radiusMilli + 300, hangar.z + 6000, NORTH, "truck");
    getIn(state, truck);
    // Steering left, into the wall, the whole way: it runs on along the wall, heading north, its capsule never in it.
    run(state, drive(127, -127), 60);
    expect(royale.solidNear(space, truck.x, truck.z, s.radiusMilli, truck.y)).toBeNull();
    for (let k = 0, discs = royale.vehicleDiscs(shape(truck), s.radiusMilli); k < discs.length; k += 2) {
      expect(royale.solidNear(space, discs[k]!, discs[k + 1]!, s.radiusMilli, truck.y)).toBeNull();
    }
    expect(truck.z).toBeLessThan(hangar.z + 6000);
  });

  it("is as long as it looks: bodies can't walk into a truck's tail, though it's 4 m from its centre", () => {
    const state = arena();
    const truck = addCar(state, 70_000, 20_000, NORTH, "truck");
    // Behind the truck's tail (south of it), walking north into it.
    const [tx, tz] = aheadOf(truck, -(R.bodyRadiusMilli + 600));
    const b = put(state, 1, tx, tz);
    for (let t = 0; t < 40; t += 1) royale.stepRoyale(state, [null, { moveX: 0, moveZ: -127, aim: 0, buttons: 0 }]);
    expect(fromSpine(truck, b.x, b.z)).toBeGreaterThanOrEqual(contact("truck") - 2);
    expect(Math.hypot(b.x - truck.x, b.z - truck.z)).toBeGreaterThan(4000);
    expect(problem(state)).toBeNull();
  });

  it("shoves a body in its way aside at a crawl (no damage), and stops for one it can't shove", () => {
    const state = arena();
    const car = addCar(state, 70_000, 30_000, NORTH);
    getIn(state, car);
    const walker = put(state, 1, 70_000, 16_000);
    // A crawl: a quarter throttle stays under the ram speed.
    expect(Math.round((R.vehicleTopSpeedMilli * 30) / 127)).toBeLessThan(R.vehicleRamMinSpeedMilli);
    run(state, drive(30), 240);
    expect(car.z).toBeLessThan(walker.z - contact("suv"));
    expect(Math.abs(walker.x - 70_000)).toBeGreaterThan(contact("suv") - 100);
    expect(Math.abs(walker.z - 16_000)).toBeLessThan(8_000);
    expect(walker.health).toBe(100);
    // Pinned against the hangar's wall, boxed in by two wrecks along it: the car stops short of the body.
    const s2 = arena();
    const hangar = w.structures.find((s) => s.kind === "hangar")!;
    const wall = hangar.x + hangar.w / 2;
    const c2 = addCar(s2, wall + 14_000, hangar.z, WEST);
    for (const side of [-1, 1]) addCar(s2, wall + 1100, hangar.z + side * 3200, NORTH).wreckedTick = 0;
    getIn(s2, c2);
    const pinned = put(s2, 1, wall + R.bodyRadiusMilli + 20, hangar.z);
    run(s2, drive(30), 300);
    expect(c2.speed).toBe(0);
    expect(c2.x - spec("suv").spineMilli - wall).toBeGreaterThan(spec("suv").radiusMilli + 400);
    expect(fromSpine(c2, pinned.x, pinned.z)).toBeGreaterThanOrEqual(contact("suv") - 2);
    expect(pinned.stage).toBe("ground");
  });

  it("no shots, jumps or abilities while driving", () => {
    const state = arena();
    const car = addCar(state, 70_000, 20_000, NORTH);
    const target = put(state, 1, 70_000, 8_000);
    const a = getIn(state, car);
    royale.giveWeapon(state, a, ASSAULT, 3);
    a.charges = { fly: 1, magnet: 1, freeze: 1 };
    const aim = royale.aimToward(target.x - a.x, target.z - a.z);
    for (let t = 0; t < 30; t += 1) royale.stepRoyale(state, [{ moveX: 0, moveZ: 0, aim, buttons: BUTTON.fire | BUTTON.jump, ability: 1 + (t % 3) }]);
    expect(a.shotsFired).toBe(0);
    expect(target.health).toBe(100);
    expect(a.charges).toEqual({ fly: 1, magnet: 1, freeze: 1 });
    expect([a.flyTicks, a.magnetTicks, a.airborne]).toEqual([0, 0, false]);
    expect(a.vehicle).toBe(0);
  });

  it("replays a drive, with rams and a crash, to the same state", () => {
    const play = () => {
      const state = arena(3);
      const car = addCar(state, 70_000, 34_000, NORTH, "muscle");
      addCar(state, 64_000, 0, EAST, "truck");
      put(state, 1, 71_000, 14_000);
      put(state, 2, 69_000, 4_000);
      getIn(state, car);
      for (let t = 0; t < 240; t += 1) royale.stepRoyale(state, [drive(t < 150 ? 127 : -90, ((t * 37) % 255) - 127)]);
      return state;
    };
    const a = play();
    expect(royale.royaleStateHash(a)).toBe(royale.royaleStateHash(play()));
    expect(allIntegers(a)).toBeNull();
    expect(problem(a)).toBeNull();
  });
});

describe("royale cars: rams", () => {
  /** A driven car of `kind` heading north up the runway, body 1 standing in its path with `shield` and `health`. */
  function rammer(kind: VehicleKind, shield = 0, health = 100, offset = 0): { state: RoyaleState; car: RoyaleVehicle; driver: RoyaleBody; victim: RoyaleBody } {
    const state = arena();
    const car = addCar(state, 70_000, 44_000, NORTH, kind);
    const driver = getIn(state, car, 0);
    const victim = put(state, 1, 70_000 + offset, 14_000);
    victim.shield = shield;
    victim.health = health;
    return { state, car, driver, victim };
  }

  /** Steps at full throttle until a ram event (or `ticks`); returns this tick's events. */
  function untilRam(state: RoyaleState, ticks = 200, input = drive(127)): RoyaleEvent[] {
    for (let t = 0; t < ticks; t += 1) {
      royale.stepRoyale(state, [input]);
      expect(problem(state), `tick ${state.tick}`).toBeNull();
      if (state.events.some((e) => e.kind === "ram")) return state.events;
    }
    return [];
  }

  it("hits a body it closes on fast: damage by closing speed × ram mass, a truck at full speed nearly downing them", () => {
    for (const kind of KINDS) {
      const k = R.vehicleKinds[kind];
      const { state, car, driver, victim } = rammer(kind);
      const events = untilRam(state);
      const ram = events.find((e) => e.kind === "ram")!;
      expect(ram, kind).toBeDefined();
      // Head on at its top speed: the closing speed is its speed.
      const damage = Math.floor(((k.topSpeedMilli - R.vehicleRamMinSpeedMilli) * k.ramMass) / R.vehicleRamScale);
      expect(ram, kind).toMatchObject({ kind: "ram", who: 0, target: 1, vehicle: car.id, damage, speed: k.topSpeedMilli });
      expect(victim.health, kind).toBe(100 - damage);
      expect(driver.damageDealt, kind).toBe(damage);
      expect(victim.damageTaken, kind).toBe(damage);
      // The same damage path as a shot: a "hit" after it, from the driver, marked as the car's.
      expect(events.indexOf(ram) + 1).toBe(events.findIndex((e) => e.kind === "hit"));
      expect(events).toContainEqual({ kind: "hit", who: 0, target: 1, shield: 0, health: damage, ram: car.id });
      // Where they met: at the car's nose, chest high.
      expect(Math.abs(ram.kind === "ram" ? ram.z - (car.z - spec(kind).spineMilli - spec(kind).radiusMilli) : 0)).toBeLessThan(k.topSpeedMilli + 50);
      expect(ram.kind === "ram" && ram.y).toBe(victim.y + R.chestHeightMilli);
      // Thrown out of the path, past the car's side.
      expect(Math.abs(victim.x - car.x)).toBeGreaterThanOrEqual(spec(kind).radiusMilli + R.bodyRadiusMilli + R.vehicleRamKnockMilli - 2);
      expect(fromSpine(car, victim.x, victim.z)).toBeGreaterThanOrEqual(contact(kind));
      // The car slowed by the body's share of the mass, and took a tenth of the damage.
      const slow = Math.round((k.topSpeedMilli * R.vehicleRamBodyMass) / (k.ramMass + R.vehicleRamBodyMass));
      expect(car.speed, kind).toBe(k.topSpeedMilli - slow);
      expect(ram.kind === "ram" && ram.vehicleDamage).toBe(Math.round(damage / 10));
      expect(car.health, kind).toBe(k.health - Math.round(damage / 10));
    }
    // The numbers: a truck 90 (of 100), a sports car 53, the rest about 62.
    const top = (kind: VehicleKind) => Math.floor(((R.vehicleKinds[kind].topSpeedMilli - R.vehicleRamMinSpeedMilli) * R.vehicleKinds[kind].ramMass) / R.vehicleRamScale);
    expect(KINDS.map(top)).toEqual([53, 63, 63, 61, 90]);
  });

  it("does nothing to a body in a slow bump: it's only shoved", () => {
    const { state, victim } = rammer("truck");
    run(state, drive(30), 400, () => victim.x !== 70_000);
    run(state, drive(30), 30);
    expect(state.events.some((e) => e.kind === "ram")).toBe(false);
    expect([victim.health, victim.damageTaken]).toEqual([100, 0]);
    expect(Math.abs(victim.x - 70_000)).toBeGreaterThan(contact("truck") - 100);
  });

  it("hits harder head on than a glancing blow, and only a little backing up", () => {
    const head = rammer("suv");
    untilRam(head.state);
    const glance = rammer("suv", 0, 100, contact("suv") - 150);
    const events = untilRam(glance.state);
    expect(events.some((e) => e.kind === "ram")).toBe(true);
    expect(glance.victim.health).toBeGreaterThan(head.victim.health);
    // Reversing into a body at the reverse top speed (still facing north, from the north of it).
    const { state, car, victim } = rammer("suv");
    car.z = victim.z - 30_000;
    car.y = royale.heightAtMilli(car.x, car.z);
    seatIn(state, car, 0);
    expect(problem(state)).toBeNull();
    untilRam(state, 300, drive(-127));
    const damage = Math.floor(((R.vehicleReverseSpeedMilli - R.vehicleRamMinSpeedMilli) * R.vehicleKinds.suv.ramMass) / R.vehicleRamScale);
    expect(victim.health).toBe(100 - damage);
  });

  it("takes the shield first, and knocks out a body it takes to 0, credited to the driver (the kill feed's knockout)", () => {
    const shielded = rammer("truck", 50, 100);
    untilRam(shielded.state);
    expect([shielded.victim.shield, shielded.victim.health]).toEqual([0, 60]);
    expect(shielded.state.events).toContainEqual({ kind: "hit", who: 0, target: 1, shield: 50, health: 40, ram: 0 });
    const { state, driver, victim } = rammer("truck", 10, 30);
    const events = untilRam(state);
    expect(victim.stage).toBe("out");
    expect(victim.knockedOutBy).toBe(0);
    expect(driver.knockouts).toBe(1);
    const out = events.find((e) => e.kind === "knockout");
    expect(out).toMatchObject({ victim: 1, by: 0, placement: 2 });
    // Its push: with the car, a quarter of that up.
    const push = out?.kind === "knockout" ? [out.px, out.py, out.pz] : [];
    expect(Math.hypot(push[0]!, push[2]!)).toBeGreaterThan(130);
    expect(Math.hypot(push[0]!, push[2]!)).toBeLessThanOrEqual(501);
    expect(Math.abs(push[1]! - Math.hypot(push[0]!, push[2]!) / 4)).toBeLessThan(3);
    expect(state.result!.winner).toBe(0);
    expect(state.result!.knockedOutBy).toEqual([null, 0]);
    expect(state.result!.damageDealt[0]).toBe(40);
  });

  it("hits the same body once per car each half second", () => {
    const { state, car, victim } = rammer("sports", 100, 100);
    untilRam(state);
    const hitAt = state.tick;
    expect(car.rams).toEqual([{ body: 1, tick: hitAt }]);
    const after = victim.health + victim.shield;
    // Straight back in front of it, again and again: shoved, not hit.
    for (let t = 1; t < R.vehicleRamCooldownTicks; t += 1) {
      put(state, 1, ...aheadOf(car, 100));
      royale.stepRoyale(state, [drive(127)]);
      expect(state.events.some((e) => e.kind === "ram"), `tick ${state.tick}`).toBe(false);
    }
    expect(victim.health + victim.shield).toBe(after);
    // Half a second on, it's forgotten: the next contact hits.
    expect(state.tick - hitAt).toBe(R.vehicleRamCooldownTicks - 1);
    put(state, 1, ...aheadOf(car, 100));
    royale.stepRoyale(state, [drive(127)]);
    expect(state.events.some((e) => e.kind === "ram")).toBe(true);
    expect(victim.health + victim.shield).toBeLessThan(after);
    expect(car.rams).toEqual([{ body: 1, tick: state.tick }]);
  });

  it("never hits anyone from an empty car, nor anyone in a car (a crash instead)", () => {
    // An empty car rolling at speed: it only shoves.
    const empty = rammer("truck");
    run(empty.state, drive(127), 60);
    royale.stepRoyale(empty.state, [idle(USE)]);
    expect(empty.car.driver).toBeNull();
    empty.car.speed = R.vehicleKinds.truck.topSpeedMilli;
    put(empty.state, 1, ...aheadOf(empty.car, 100));
    for (let t = 0; t < 20; t += 1) royale.stepRoyale(empty.state, []);
    expect(empty.state.events.some((e) => e.kind === "ram")).toBe(false);
    expect(empty.victim.health).toBe(100);
    // A body driving a car in the way: the cars crash, the body isn't rammed.
    const state = arena(2);
    const truck = addCar(state, 70_000, 44_000, NORTH, "truck");
    const parked = addCar(state, 70_000, 14_000, EAST, "sports");
    getIn(state, truck, 0);
    const other = seatIn(state, parked, 1);
    let crash: RoyaleEvent | undefined;
    for (let t = 0; t < 200 && !crash; t += 1) {
      royale.stepRoyale(state, [drive(127)]);
      crash = state.events.find((e) => e.kind === "crash");
    }
    expect(crash).toBeDefined();
    expect([other.health, other.shield, other.damageTaken]).toEqual([100, 0, 0]);
    expect(parked.health).toBeLessThan(R.vehicleKinds.sports.health);
  });

  it("wrecks itself if its own ram takes its last health, throwing its driver out (no one's knockout)", () => {
    const { state, car, driver } = rammer("suv");
    car.health = 2;
    driver.health = 20;
    driver.shield = 0;
    state.bodies[1]!.health = 100;
    const events = untilRam(state);
    expect(car.wreckedTick).toBe(state.tick);
    expect(driver.vehicle).toBe(-1);
    expect(events.map((e) => e.kind)).toEqual(expect.arrayContaining(["ram", "hit", "vehicle"]));
    const kinds = events.filter((e) => e.kind === "vehicle").map((e) => (e.kind === "vehicle" ? e.action : ""));
    expect(kinds).toEqual(["wreck", "exit"]);
    expect(driver.health).toBe(20 - R.vehicleWreckDamage < 0 ? 0 : 20 - R.vehicleWreckDamage);
    expect(driver.stage).toBe("out");
    expect(driver.knockedOutBy).toBeNull();
  });
});

describe("royale cars: crashes", () => {
  function crashInto(kind: VehicleKind, parkedKind: VehicleKind, throttle = 127): { state: RoyaleState; car: RoyaleVehicle; parked: RoyaleVehicle; events: RoyaleEvent[] } {
    const state = arena(2);
    const car = addCar(state, 70_000, 44_000, NORTH, kind);
    const parked = addCar(state, 70_000, 14_000, EAST, parkedKind);
    getIn(state, car, 0);
    for (let t = 0; t < 400; t += 1) {
      royale.stepRoyale(state, [drive(throttle)]);
      expect(problem(state), `tick ${state.tick}`).toBeNull();
      if (car.speed === 0 && t > 5) break;
    }
    return { state, car, parked, events: state.events };
  }

  it("damages both cars by the closing speed and the other's ram mass, and stops both", () => {
    for (const [kind, parkedKind] of [
      ["suv", "sports"],
      ["truck", "sports"],
      ["sports", "truck"],
    ] as const) {
      const { car, parked, events } = crashInto(kind, parkedKind);
      const crash = events.find((e) => e.kind === "crash")!;
      expect(crash, `${kind} into ${parkedKind}`).toBeDefined();
      const excess = R.vehicleKinds[kind].topSpeedMilli - R.vehicleRamMinSpeedMilli;
      const toCar = Math.floor((excess * R.vehicleKinds[parkedKind].ramMass) / R.vehicleCrashScale);
      const toParked = Math.floor((excess * R.vehicleKinds[kind].ramMass) / R.vehicleCrashScale);
      expect(crash).toMatchObject({ kind: "crash", who: 0, vehicle: car.id, other: parked.id, vehicleDamage: toCar, otherDamage: toParked, speed: R.vehicleKinds[kind].topSpeedMilli });
      expect(car.health).toBe(R.vehicleKinds[kind].health - toCar);
      expect(parked.health).toBe(R.vehicleKinds[parkedKind].health - toParked);
      expect([car.speed, parked.speed]).toEqual([0, 0]);
    }
    // The truck hits a sports car harder than a sports car hits the truck, though it's slower; the sports car comes off worse.
    const truckHits = R.vehicleKinds.sports.health - crashInto("truck", "sports").parked.health;
    const sportsHits = crashInto("sports", "truck");
    expect(truckHits).toBeGreaterThan(R.vehicleKinds.truck.health - sportsHits.parked.health);
    expect(R.vehicleKinds.sports.health - sportsHits.car.health).toBeGreaterThan(R.vehicleKinds.truck.health - sportsHits.parked.health);
  });

  it("does nothing in a slow bump", () => {
    const { car, parked, state } = crashInto("truck", "sports", 30);
    expect(car.speed).toBe(0);
    expect(car.health).toBe(R.vehicleKinds.truck.health);
    expect(parked.health).toBe(R.vehicleKinds.sports.health);
    expect(state.knockouts).toEqual([]);
  });

  it("wrecks a car it takes to 0, throwing its driver out, credited to the driver who crashed into it", () => {
    const state = arena(2);
    const truck = addCar(state, 70_000, 44_000, NORTH, "truck");
    const parked = addCar(state, 70_000, 14_000, EAST, "sports");
    getIn(state, truck, 0);
    const victim = seatIn(state, parked, 1);
    parked.health = 5;
    victim.shield = 0;
    victim.health = 100;
    let events: RoyaleEvent[] = [];
    for (let t = 0; t < 200 && parked.wreckedTick === null; t += 1) {
      royale.stepRoyale(state, [drive(127)]);
      events = state.events;
    }
    expect(parked.wreckedTick).toBe(state.tick);
    expect(events.filter((e) => e.kind === "vehicle")).toEqual([
      { kind: "vehicle", who: 0, vehicle: parked.id, action: "wreck" },
      { kind: "vehicle", who: 1, vehicle: parked.id, action: "exit" },
    ]);
    expect(events.findIndex((e) => e.kind === "crash")).toBeLessThan(events.findIndex((e) => e.kind === "vehicle"));
    expect(victim.vehicle).toBe(-1);
    expect(victim.health).toBe(100 - R.vehicleWreckDamage);
    expect(state.bodies[0]!.damageDealt).toBe(R.vehicleWreckDamage);
  });
});

/** One tick of these inputs, then nobody does anything until the snow in the air has burst (or it's over): every event on the way. */
function shootOnce(state: RoyaleState, inputs: (RoyaleInput | null)[]): RoyaleEvent[] {
  royale.stepRoyale(state, inputs);
  const events = [...state.events];
  while (state.snow.length > 0 && state.phase !== "over") {
    royale.stepRoyale(state, []);
    events.push(...state.events);
  }
  return events;
}

describe("royale cars: health as a shield", () => {
  function shootout(kind: VehicleKind = "suv"): { state: RoyaleState; car: RoyaleVehicle; driver: RoyaleBody; shooter: RoyaleBody; fire: RoyaleInput[] } {
    const state = arena(2);
    const car = addCar(state, 70_000, 10_000, EAST, kind);
    const driver = getIn(state, car, 1);
    driver.shield = 40;
    const shooter = put(state, 0, 70_000, 22_000);
    royale.giveWeapon(state, shooter, ASSAULT, royale.WEAPON_TIERS.indexOf("legendary"));
    const aim = royale.aimToward(car.x - shooter.x, car.z - shooter.z);
    return { state, car, driver, shooter, fire: [{ moveX: 0, moveZ: 0, aim, buttons: BUTTON.fire }] };
  }

  it("takes the shots at a driver on the car's health, not the driver's shield or health", () => {
    const { state, car, driver, shooter, fire } = shootout();
    const events = shootOnce(state, fire);
    const damage = legendaryShot(shooter);
    expect(car.health).toBe(R.vehicleHealth - damage);
    expect([driver.shield, driver.health]).toEqual([40, 100]);
    expect(events).toContainEqual({ kind: "hit", who: 0, target: 1, shield: 0, health: 0, vehicle: 0, vehicleDamage: damage, weapon: ASSAULT });
    const splat = events.find((e) => e.kind === "splat")!;
    expect(splat).toMatchObject({ who: 0, on: "car", vehicle: 0 });
    expect(splat).not.toHaveProperty("target");
    // Tapped, so the recoil doesn't climb over the car.
    for (let n = 0; n < 6; n += 1) {
      run(state, null, 10);
      shootOnce(state, fire);
    }
    expect(car.health).toBeLessThan(R.vehicleHealth - 5 * damage);
    expect([driver.shield, driver.health, driver.damageTaken]).toEqual([40, 100, 0]);
    expect(shooter.damageDealt).toBe(0);
    expect(shooter.shotsHit).toBe(shooter.shotsFired);
  });

  it("is a bigger target than a body, its whole length, and hides whoever stands behind it", () => {
    const state = arena(3);
    const car = addCar(state, 70_000, 10_000, EAST, "truck");
    const shooter = put(state, 0, 70_000, 22_000);
    royale.giveWeapon(state, shooter, ASSAULT, 3);
    // A body 0.9 m off the line would be missed; a truck whose tail end is 0.9 m off it is hit.
    const aim = royale.aimToward(0, -1);
    car.x = 70_000 + spec("truck").spineMilli + 900;
    const behind = put(state, 2, 70_000, 4_000);
    const events = shootOnce(state, [{ moveX: 0, moveZ: 0, aim, buttons: BUTTON.fire }]);
    const hit = events.find((e) => e.kind === "hit");
    expect(hit).toMatchObject({ who: 0, target: -1, vehicle: 0 });
    expect(behind.health).toBe(100);
    expect(car.health).toBe(R.vehicleKinds.truck.health - legendaryShot(shooter));
    // The snow bursts on its near side, about as high as it left the gun.
    const splat = events.find((e) => e.kind === "splat")!;
    expect(splat).toMatchObject({ on: "car", vehicle: 0 });
    expect(splat.kind === "splat" && Math.abs(splat.y - (shooter.y + R.eyeHeightMilli))).toBeLessThan(200);
    const rim = Math.sqrt(spec("truck").radiusMilli ** 2 - 900 ** 2);
    expect(splat.kind === "splat" && Math.abs(splat.z - (car.z + rim))).toBeLessThan(250);
  });

  it("wrecks at 0: the driver is thrown out beside it and takes the wreck damage, a knockout for the shooter", () => {
    const { state, car, driver, shooter, fire } = shootout();
    car.health = legendaryShot(shooter) * 2;
    driver.shield = 10;
    driver.health = 15;
    shootOnce(state, fire);
    expect(car.wreckedTick).toBeNull();
    run(state, null, 10);
    // Up to the tick it lands: it's over then.
    const events = shootOnce(state, fire);
    expect(car.health).toBe(0);
    expect(car.wreckedTick).toBe(state.tick);
    expect(car.driver).toBeNull();
    expect(events.filter((e) => e.kind === "vehicle")).toEqual([
      { kind: "vehicle", who: 0, vehicle: 0, action: "wreck" },
      { kind: "vehicle", who: 1, vehicle: 0, action: "exit" },
    ]);
    // 30 damage: the shield's 10, then 15 of health and it's out.
    expect(events).toContainEqual({ kind: "hit", who: 0, target: 1, shield: 10, health: 15 });
    expect(driver.stage).toBe("out");
    expect(driver.knockedOutBy).toBe(0);
    expect(shooter.knockouts).toBe(1);
    expect(shooter.damageDealt).toBe(25);
    expect(state.phase).toBe("over");
    expect(state.result!.winner).toBe(0);
    expect(fromSpine(car, driver.x, driver.z)).toBeGreaterThanOrEqual(contact("suv"));
  });

  it("leaves a wreck as an obstacle that stops shots and can't be driven", () => {
    const { state, car, driver, shooter, fire } = shootout();
    driver.health = 100;
    car.health = legendaryShot(shooter);
    shootOnce(state, fire);
    expect(car.wreckedTick).not.toBeNull();
    expect(driver.vehicle).toBe(-1);
    expect(driver.health + driver.shield).toBe(140 - R.vehicleWreckDamage);
    expect(problem(state)).toBeNull();
    run(state, null, 10);
    const events = shootOnce(state, fire);
    expect(events.find((e) => e.kind === "splat")).toMatchObject({ on: "car", vehicle: 0 });
    expect(events.some((e) => e.kind === "hit")).toBe(false);
    expect(car.health).toBe(0);
    expect(royale.vehicleToEnter(state, driver)).toBe(-1);
    // Walking into it is blocked; it doesn't move.
    const x = car.x;
    put(state, 1, car.x, car.z - contact("suv") - 400);
    for (let t = 0; t < 30; t += 1) royale.stepRoyale(state, [null, { moveX: 0, moveZ: 127, aim: 0, buttons: 0 }]);
    expect(fromSpine(car, driver.x, driver.z)).toBeGreaterThanOrEqual(contact("suv") - 2);
    expect(car.x).toBe(x);
  });

  it("shoots an empty car too", () => {
    const state = arena(2);
    const car = addCar(state, 70_000, 10_000, EAST);
    const shooter = put(state, 0, 70_000, 22_000);
    // The pistol everyone lands with.
    expect(shooter.slot).toBe(royale.SIDEARM_SLOT);
    const events = shootOnce(state, [{ moveX: 0, moveZ: 0, aim: royale.aimToward(0, -1), buttons: BUTTON.fire }]);
    const damage = royale.shotDamage(R, shooter.weapons[royale.SIDEARM_SLOT]!, 0, false);
    expect(car.health).toBe(R.vehicleHealth - damage);
    expect(events).toContainEqual({ kind: "hit", who: 0, target: -1, shield: 0, health: 0, vehicle: 0, vehicleDamage: damage, weapon: royale.PISTOL });
  });
});

describe("royale cars: the storm and knockouts", () => {
  it("still hurts a driver, and a driver knocked out at the wheel leaves the car empty", () => {
    const state = arena(2);
    const car = addCar(state, 70_000, 10_000, EAST);
    const driver = getIn(state, car, 0);
    driver.shield = 50;
    state.storm.x = 200_000;
    state.storm.radius = 1000;
    while (state.tick % R.stormEveryTicks !== R.stormEveryTicks - 1) royale.stepRoyale(state, [drive(0)]);
    royale.stepRoyale(state, [drive(0)]);
    expect([driver.health, driver.shield]).toEqual([100 - state.storm.damagePerSecond, 50]);
    expect(car.health).toBe(R.vehicleHealth);
    // The other entrant stays healthier, so the driver falls first.
    state.bodies[1]!.health = 100;
    driver.health = 1;
    run(state, drive(127), R.stormEveryTicks, () => driver.stage === "out");
    expect(driver.stage).toBe("out");
    expect(driver.vehicle).toBe(-1);
    expect(car.driver).toBeNull();
    expect(fromSpine(car, driver.x, driver.z)).toBeGreaterThanOrEqual(contact("suv"));
    expect(state.events.map((e) => e.kind)).toEqual(expect.arrayContaining(["vehicle", "knockout"]));
    expect(state.result!.placements).toEqual([2, 1]);
    expect(state.result!.knockedOutBy).toEqual([null, null]);
    // What it carried (its light rounds) drops beside the car, not under it.
    expect(state.loot.map((l) => [l.kind, l.amount])).toEqual([["ammo", R.startAmmo]]);
    expect(fromSpine(car, state.loot[0]!.x, state.loot[0]!.z)).toBeGreaterThanOrEqual(contact("suv"));
  });
});

describe("royale cars: bots", () => {
  it("shoot at a driver (the car takes it) and pick the driver as a target", () => {
    const state = arena(2);
    const car = addCar(state, 70_000, 10_000, EAST);
    const driver = getIn(state, car, 0);
    const bot = put(state, 1, 70_000, 20_000);
    royale.giveWeapon(state, bot, ASSAULT, 3);
    // Late in the match: every fight in reach is taken.
    state.storm.phase = 5;
    const bots = royale.createRoyaleBots(state, [null, "hard"]);
    let targeted = false;
    for (let t = 0; t < 120; t += 1) {
      royale.stepRoyale(state, royale.botInputs(bots, state));
      targeted ||= bots.brains[1]!.target === 0;
      expect(problem(state)).toBeNull();
    }
    expect(targeted).toBe(true);
    expect(car.health).toBeLessThan(R.vehicleHealth);
    expect(driver.health + driver.shield).toBe(100);
    expect(royale.engageReach(state, bot, "hard")).toBeGreaterThan(Math.hypot(driver.x - bot.x, driver.z - bot.z));
  });

  for (const kind of ["suv", "truck"] as const) {
    it(`walk round a ${kind} parked on their path to loot, and leave loot under it alone`, () => {
      const state = arena(2);
      // A car right on a nav waypoint (x = 70 m, z = 18 m) between the bot and a shield cell.
      const car = addCar(state, 70_000, 18_000, EAST, kind);
      const cell = royale.navIndexAt(70_000, 18_000);
      expect([space.wpX[cell], space.wpZ[cell]]).toEqual([70_000, 18_000]);
      const bot = put(state, 1, 70_000, 30_000);
      put(state, 0, -75_000, 10_000);
      const y = royale.heightAtMilli(70_000, 6_000);
      state.loot = [
        { id: 900, kind: "shield", tier: -1, x: car.x + 300, y: car.y, z: car.z },
        { id: 901, kind: "shield", tier: -1, x: 70_000, y, z: 6_000 },
      ];
      state.nextLootId = 902;
      const bots = royale.createRoyaleBots(state, [null, "medium"]);
      let ticks = 0;
      while (bot.shield === 0 && ticks < 20 * 30) {
        royale.stepRoyale(state, royale.botInputs(bots, state));
        expect(problem(state), `tick ${state.tick}`).toBeNull();
        ticks += 1;
      }
      expect(bot.shield).toBe(R.shieldCellPoints);
      expect(state.loot.map((l) => l.id)).toEqual([900]);
      expect(ticks).toBeLessThan(10 * 30);
    });
  }

  /** Plays a bots-only match (at the seed's level), checking no body on foot is ever stuck in or against a car. */
  function botMatch(seed: number, crowd: boolean): RoyaleState {
    const count = 20;
    const state = royale.createRoyaleMatch(seed, Array.from({ length: count }, (_, i) => ({ id: `bot-${i}` })));
    if (crowd) {
      // Cars of every kind across the bots' ways: beside every place's rally point and along the paths.
      state.vehicles = [];
      const spots: [number, number][] = [];
      for (const p of w.places) spots.push([p.rally.x + 3000, p.rally.z + 3000], [p.rally.x - 3500, p.rally.z]);
      for (const path of w.paths) {
        const mid = path.points[Math.floor(path.points.length / 2)]!;
        spots.push([mid.x, mid.z]);
      }
      spots.forEach(([x, z], n) => {
        const kind = KINDS[n % KINDS.length]!;
        const heading = (n * 640) % 4096;
        const y = royale.heightAtMilli(x, z);
        if (royale.vehicleGround(space, R, kind, x, z, heading, y, 0) === null) return;
        const s = royale.shapeAt(spec(kind), x, y, z, heading);
        if (state.vehicles.some((c) => Math.sqrt(royale.vehicleGap(shape(c), s).d2) < spec(c.kind).radiusMilli + s.radius + 500)) return;
        state.vehicles.push({ id: state.vehicles.length, kind, x, y, z, heading, speed: 0, steer: 0, health: spec(kind).health, driver: null, wreckedTick: null, rams: [] });
      });
      expect(state.vehicles.length).toBeGreaterThan(10);
      expect(state.vehicles.some((c) => c.kind === "truck")).toBe(true);
    }
    const bots = royale.createRoyaleBots(state, royale.royaleBotDifficulties(seed, count));
    const inside = new Array<number>(count).fill(0);
    const against = new Array<number>(count).fill(0);
    const problems: string[] = [];
    while (state.phase !== "over" && state.tick < 15 * 60 * 30) {
      const inputs = royale.botInputs(bots, state);
      royale.stepRoyale(state, inputs);
      for (const b of state.bodies) {
        // A driver sits at its car's centre: it's the car that mustn't be stuck (the bot gets out).
        if (b.stage !== "ground" || b.vehicle >= 0) continue;
        const input = inputs[b.index];
        const pushing = input !== null && input !== undefined && (input.moveX !== 0 || input.moveZ !== 0);
        let near = Infinity;
        for (const c of state.vehicles) if (Math.abs(c.y - b.y) < spec(c.kind).heightMilli) near = Math.min(near, fromSpine(c, b.x, b.z) - contact(c.kind));
        inside[b.index] = near < -50 ? inside[b.index]! + 1 : 0;
        against[b.index] = pushing && near < 600 ? against[b.index]! + 1 : 0;
        if (inside[b.index]! > 15 && problems.length < 5) problems.push(`tick ${state.tick} body ${b.index} inside a car`);
        if (against[b.index]! > 10 * 30 && problems.length < 5) problems.push(`tick ${state.tick} body ${b.index} stuck against a car`);
      }
    }
    expect(problems).toEqual([]);
    expect(state.phase).toBe("over");
    expect(state.bodies.filter((b) => b.stage !== "out").map((b) => b.index)).toEqual([state.result!.winner]);
    expect(state.result!.placements.slice().sort((a, b) => a - b)).toEqual(Array.from({ length: count }, (_, i) => i + 1));
    return state;
  }

  for (const seed of [3, 11]) {
    it(`seed ${seed}: 20 bots with the parked cars play to a winner, never stuck in or on a car`, () => {
      botMatch(seed, false);
    });
    it(`seed ${seed}: and with cars of every kind crowding the rally points and paths`, () => {
      botMatch(seed, true);
    });
  }
});
