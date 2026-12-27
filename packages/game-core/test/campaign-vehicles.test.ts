/**
 * Chapter 1: vehicles (open-world/vehicles.ts, campaign/sim.ts). The chapter's spots
 * are checked against the world; getting in and out follows the island's rules (reach, on your feet,
 * a clear spot to step out to); cars driven by a road-following autopilot through stepWorld at
 * 60 Hz reach their top speed on Launch Avenue, cross from Thaw Cove to Launch Plaza on the
 * Coast Road (the times are printed), climb Signal Hill's switchback, never end a tick inside a
 * solid and stop at a wall at full speed; a flat test world checks turning circles, sliding and
 * the tick rate; boats stay afloat and beach at the shore; a scripted drive replays to a pinned
 * state hash.
 */
import { describe, expect, it } from "vitest";
import { campaign as C, openWorld as OW } from "../src";
import { steerStick } from "./road-route";

const M = 1000;
const W = C.buildChapter1();
const world = W.world;
const cs = world.colliders;
const R = world.rules;
const HZ = R.tickHz;
const VR = C.CAMPAIGN_VEHICLE_RULES;
const STICK = R.stickMax;
const RADIUS = R.bodyRadiusMilli - 1;

const IN: C.WorldInput = { ...C.NO_INPUT };
const input = (o: Partial<C.WorldInput> = {}): C.WorldInput => ({ ...IN, ...o });
const drive = (throttle: number, steer = 0, o: Partial<C.WorldInput> = {}): C.WorldInput => input({ moveZ: throttle, moveX: steer, ...o });

const roadById = (id: string): C.Road => {
  const r = W.roads.find((x) => x.id === id);
  if (!r) throw new Error(`no road ${id}`);
  return r;
};

/** Whether a vehicle's capsule (its discs) is inside a movement solid in its height. */
function inSolid(v: C.VehicleState): boolean {
  const spec = OW.vehicleSpec(VR, v.kind);
  const s = OW.vehicleShape(VR, v);
  const discs = OW.vehicleDiscs(s, spec.radiusMilli);
  for (let k = 0; k < discs.length; k += 2) {
    const lo = spec.medium === "water" ? v.y : Math.min(v.y, OW.heightAt(world.field, discs[k]!, discs[k + 1]!));
    if (OW.blocked(cs, discs[k]!, discs[k + 1]!, spec.radiusMilli - 1, lo, v.y + spec.heightMilli)) return true;
  }
  return false;
}

/** A state with the player in a vehicle of `kind` (the first of that kind, moved to (x, z) facing `heading`). */
function inVehicle(kind: OW.VehicleKind, x: number, z: number, heading: number): { s: C.CampaignWorldState; i: number } {
  const s = C.createWorldState(W);
  const i = s.vehicles.findIndex((v) => v.kind === kind);
  const v = s.vehicles[i]!;
  const spec = OW.vehicleSpec(VR, kind);
  const y = OW.vehicleGround(world, VR, kind, x, z, heading, spec.medium === "water" ? world.waterMilli : OW.heightAt(world.field, x, z), 0);
  if (y === null) throw new Error(`a ${kind} can't be at (${x}, ${z})`);
  Object.assign(v, { x, y, z, heading, speed: 0, steer: 0, driven: true });
  s.player.mode = "drive";
  s.player.modeData = { kind: "drive", vehicle: i };
  Object.assign(s.player.body, { x, y, z, vy: 0, mode: "land" });
  return { s, i };
}

/** The angle (radians, + to the right) from a vehicle's heading to (tx, tz). */
function bearing(v: C.VehicleState, tx: number, tz: number): number {
  const [hx, hz] = OW.headingVector(v.heading);
  const dx = tx - v.x;
  const dz = tz - v.z;
  return Math.atan2(hx * dz - hz * dx, hx * dx + hz * dz);
}

/** Steer toward (tx, tz): full lock at 20 degrees off. */
function steerAt(v: C.VehicleState, tx: number, tz: number): number {
  return Math.max(-STICK, Math.min(STICK, Math.round((bearing(v, tx, tz) / 0.35) * STICK)));
}

interface RoadDrive {
  ticks: number;
  arrived: boolean;
  /** The furthest the vehicle's centre strayed from the road's centreline (mm). */
  offRoad: number;
  inSolid: number;
  topSpeed: number;
  /** Ticks at 95% of the kind's top speed or more. */
  atTop: number;
  s: C.CampaignWorldState;
  i: number;
}

/**
 * Drives a road from its sample `from` to its end with a pure-pursuit autopilot (a point a
 * lookahead along the road), full throttle unless `corners`: then braking for the bends ahead.
 */
function driveRoad(kind: OW.VehicleKind, road: C.Road, opts: { from?: number; corners?: boolean; boost?: boolean; seconds?: number } = {}): RoadDrive {
  const from = opts.from ?? 0;
  const at = Math.min(from + 1, road.xs.length - 1);
  const heading = OW.headingToward(road.xs[at]! - road.xs[from]!, road.zs[at]! - road.zs[from]!);
  const { s, i } = inVehicle(kind, road.xs[from]!, road.zs[from]!, heading);
  const v = s.vehicles[i]!;
  const top = VR.kinds[kind].topMilliPerSecond;
  const last = road.xs.length - 1;
  let near = from;
  let offRoad = 0;
  let solid = 0;
  let topSpeed = 0;
  let atTop = 0;
  const budget = (opts.seconds ?? 300) * HZ;
  for (let t = 0; t < budget; t += 1) {
    // The nearest sample, searching ahead of the last.
    for (let k = near; k <= Math.min(last, near + 6); k += 1) {
      if (Math.hypot(road.xs[k]! - v.x, road.zs[k]! - v.z) < Math.hypot(road.xs[near]! - v.x, road.zs[near]! - v.z)) near = k;
    }
    if (Math.hypot(road.xs[last]! - v.x, road.zs[last]! - v.z) < 6 * M) return { ticks: t, arrived: true, offRoad, inSolid: solid, topSpeed, atTop, s, i };
    const look = Math.max(10 * M, (Math.abs(v.speed) * 6) / 10);
    let k = near;
    let along = 0;
    while (k < last && along < look) {
      along += Math.hypot(road.xs[k + 1]! - road.xs[k]!, road.zs[k + 1]! - road.zs[k]!);
      k += 1;
    }
    let throttle = STICK;
    if (opts.corners) {
      // The bend ahead: the turn between here and 30 m on; slow to a pace that takes it.
      let j = near;
      let ahead = 0;
      while (j < last && ahead < 30 * M) {
        ahead += Math.hypot(road.xs[j + 1]! - road.xs[j]!, road.zs[j + 1]! - road.zs[j]!);
        j += 1;
      }
      const a0 = Math.atan2(road.xs[Math.min(near + 1, last)]! - road.xs[near]!, road.zs[Math.min(near + 1, last)]! - road.zs[near]!);
      const a1 = Math.atan2(road.xs[j]! - road.xs[Math.max(j - 1, 0)]!, road.zs[j]! - road.zs[Math.max(j - 1, 0)]!);
      let turn = Math.abs(a1 - a0);
      if (turn > Math.PI) turn = 2 * Math.PI - turn;
      const pace = Math.max(6 * M, top * (1 - turn / 2));
      if (v.speed > pace) throttle = -STICK;
    }
    C.stepWorld(W, s, drive(throttle, steerAt(v, road.xs[k]!, road.zs[k]!), { sprint: opts.boost === true }));
    offRoad = Math.max(offRoad, C.nearestOnRoad(road, v.x, v.z).distance);
    if (inSolid(v)) solid += 1;
    topSpeed = Math.max(topSpeed, v.speed);
    if (v.speed * 100 >= top * 95) atTop += 1;
  }
  return { ticks: budget, arrived: false, offRoad, inSolid: solid, topSpeed, atTop, s, i };
}

const CARS: OW.VehicleKind[] = ["sports", "muscle", "suv", "pickup", "truck"];
const secs = (ticks: number): number => Math.round((ticks / HZ) * 10) / 10;

/* ------------------------------------------------------------------ the spots */

describe("chapter 1 vehicles: where they wait", () => {
  it("parks 14 cars (2 sports, 3 muscle, 3 SUVs, 4 pickups, 2 trucks) in the Motor Pool (8), Thaw Cove (2), Crew Quarters (2) and Pump Station (2), and 2 boats", () => {
    const spots = W.spawns.vehicles;
    const count = (pred: (v: C.VehicleSpot) => boolean): number => spots.filter(pred).length;
    expect(count((v) => v.kind !== "boat")).toBe(14);
    expect(Object.fromEntries(["sports", "muscle", "suv", "pickup", "truck", "boat"].map((k) => [k, count((v) => v.kind === k)]))).toEqual({ sports: 2, muscle: 3, suv: 3, pickup: 4, truck: 2, boat: 2 });
    const cars = spots.filter((v) => v.kind !== "boat");
    expect(Object.fromEntries(["motor-pool", "crash-beach", "crew-quarters", "pump-station"].map((d) => [d, cars.filter((v) => v.district === d).length]))).toEqual({
      "motor-pool": 8,
      "crash-beach": 2,
      "crew-quarters": 2,
      "pump-station": 2,
    });
    expect(new Set(spots.map((v) => v.id)).size).toBe(spots.length);
    for (const v of cars) {
      const d = W.districts.find((x) => x.id === v.district)!;
      expect(Math.hypot(v.x - d.centre.x, v.z - d.centre.z), v.id).toBeLessThanOrEqual(d.radius);
    }
  });

  it("puts each where its kind can be, 5 m clear of every solid, off the carriageway, apart, with 25 m to drive straight out", () => {
    const s = C.createWorldState(W);
    s.vehicles.forEach((v, i) => {
      const spot = W.spawns.vehicles[i]!;
      const spec = OW.vehicleSpec(VR, v.kind);
      expect(v.id).toBe(spot.id);
      expect(OW.vehicleGround(world, VR, v.kind, v.x, v.z, v.heading, v.y, 0), v.id).toBe(v.y);
      expect(OW.blocked(cs, v.x, v.z, C.RESERVED_CLEAR_MILLI), `${v.id}: a solid within 5 m`).toBe(false);
      if (spec.medium === "land") {
        // Its side clear of every road's carriageway, facing along the nearest road (within 10 degrees).
        let nearest: C.Road | null = null;
        let nd = Number.POSITIVE_INFINITY;
        for (const r of W.roads) {
          const d = C.nearestOnRoad(r, v.x, v.z).distance;
          expect(d - r.halfWidthMilli, `${v.id} on ${r.id}`).toBeGreaterThanOrEqual(spec.radiusMilli);
          if (d < nd) [nearest, nd] = [r, d];
        }
        expect(nd, `${v.id} near a road`).toBeLessThan(9 * M);
        const along = C.nearestOnRoad(nearest!, v.x, v.z).along;
        let k = 0;
        while (k + 1 < nearest!.ss.length - 1 && nearest!.ss[k + 1]! < along) k += 1;
        const roadHeading = OW.headingToward(nearest!.xs[k + 1]! - nearest!.xs[k]!, nearest!.zs[k + 1]! - nearest!.zs[k]!);
        const off = Math.abs(OW.headingDiff(roadHeading, v.heading));
        expect(Math.min(off, 2048 - off), `${v.id} along ${nearest!.id}`).toBeLessThanOrEqual(114);
      }
      // Apart: 1 m between capsules.
      s.vehicles.forEach((o, j) => {
        if (j <= i) return;
        const a = OW.vehicleShape(VR, v);
        const b = OW.vehicleShape(VR, o);
        const gap = Math.sqrt(OW.vehicleGap(a, b).d2) - a.radius - b.radius;
        expect(gap, `${v.id} / ${o.id}`).toBeGreaterThan(1000);
      });
      // Straight out at full throttle, nobody else about.
      const { s: d, i: k2 } = inVehicle(v.kind, v.x, v.z, v.heading);
      d.vehicles.forEach((o, j) => {
        if (j !== k2) o.x += 2000 * M;
      });
      for (let t = 0; t < 20 * HZ && Math.hypot(d.vehicles[k2]!.x - v.x, d.vehicles[k2]!.z - v.z) < 25 * M; t += 1) C.stepWorld(W, d, drive(STICK));
      expect(Math.hypot(d.vehicles[k2]!.x - v.x, d.vehicles[k2]!.z - v.z), `${v.id} drives out`).toBeGreaterThanOrEqual(25 * M);
    });
  });
});

/* ------------------------------------------------------------------ getting in and out */

/** A state with the player on foot at (x, z) and nothing else changed. */
const onFootAt = (x: number, z: number): C.CampaignWorldState => C.createWorldState(W, { x, z });

describe("chapter 1 vehicles: getting in and out", () => {
  const spot = W.spawns.vehicles.find((v) => v.id === "car-crash-beach-1")!;
  const shape = (s: C.CampaignWorldState, i: number) => OW.vehicleShape(VR, s.vehicles[i]!);
  /** A point `d` mm off the car's left side, level with its middle. */
  const beside = (d: number): { x: number; z: number } => {
    const s = C.createWorldState(W);
    const v = s.vehicles.find((x) => x.id === spot.id)!;
    const [lx, lz] = OW.headingVector(v.heading + 1024);
    const r = OW.vehicleSpec(VR, v.kind).radiusMilli + d;
    return { x: v.x + Math.round((lx * r) / 4096), z: v.z + Math.round((lz * r) / 4096) };
  };
  const index = C.createWorldState(W).vehicles.findIndex((v) => v.id === spot.id);

  it("offers the car within 1.5 m of its side, not beyond", () => {
    const near = beside(1400);
    const far = beside(1700);
    expect(C.vehicleInReach(W, onFootAt(near.x, near.z))).toBe(index);
    expect(C.vehicleInReach(W, onFootAt(far.x, far.z))).toBe(-1);
  });

  it("gets in with Interact on your feet, sits at the car's centre, and Interact gets you out to clear ground beside it", () => {
    const at = beside(1000);
    const s = onFootAt(at.x, at.z);
    C.stepWorld(W, s, input({ interact: true }));
    expect(s.player.mode).toBe("drive");
    expect(s.player.modeData).toEqual({ kind: "drive", vehicle: index });
    expect(s.events.map((e) => e.kind)).toContain("vehicle-enter");
    const v = s.vehicles[index]!;
    expect(v.driven).toBe(true);
    expect([s.player.body.x, s.player.body.z]).toEqual([v.x, v.z]);
    expect(C.vehicleInReach(W, s)).toBe(-1);
    // Drive a little, then out.
    for (let t = 0; t < 2 * HZ; t += 1) C.stepWorld(W, s, drive(STICK));
    for (let t = 0; t < 3 * HZ && v.speed !== 0; t += 1) C.stepWorld(W, s, drive(-STICK));
    C.stepWorld(W, s, input({ interact: true }));
    expect(s.player.mode).toBe("ground");
    expect(v.driven).toBe(false);
    expect(s.events.map((e) => e.kind)).toContain("vehicle-exit");
    const b = s.player.body;
    expect(OW.groundFooting(world, b.x, b.z)).not.toBe(OW.FOOTING.none);
    expect(b.y).toBe(OW.standY(world, b.x, b.z));
    expect(OW.blocked(cs, b.x, b.z, RADIUS, b.y, b.y + R.bodyHeightMilli)).toBe(false);
    const rim = OW.rimDistance(shape(s, index), b.x, b.z);
    expect(rim).toBeGreaterThanOrEqual(R.bodyRadiusMilli);
    expect(rim).toBeLessThan(R.bodyRadiusMilli + 400);
    // ...on the driver's side (its left).
    expect(bearing(v, b.x, b.z)).toBeLessThan(0);
    // It walks away.
    for (let t = 0; t < HZ; t += 1) C.stepWorld(W, s, input({ moveX: b.x - v.x, moveZ: b.z - v.z }));
    expect(OW.rimDistance(shape(s, index), b.x, b.z)).toBeGreaterThan(2000);
  });

  it("can't get in from the air or a ladder", () => {
    const at = beside(1000);
    const s = onFootAt(at.x, at.z);
    C.stepWorld(W, s, input({ jump: true }));
    for (let t = 0; t < 5; t += 1) C.stepWorld(W, s, null);
    expect(s.player.mode).toBe("air");
    expect(C.vehicleInReach(W, s)).toBe(-1);
    C.stepWorld(W, s, input({ interact: true }));
    expect(s.player.mode).not.toBe("drive");
    // A car parked by a ladder's foot: on the ladder, Interact doesn't get in.
    const l = W.traversal.ladders.find((x) => x.id === "climb-motor-pool:tower-1")!;
    expect(l).toBeTruthy();
    const t = C.createWorldState(W, { x: l.x, z: l.z });
    const v = t.vehicles[0]!;
    // Find a spot within reach of the foot where the car fits (side-on or end-on to it).
    let placed = false;
    for (let a = 0; a < 4096 && !placed; a += 128) {
      const [dx, dz] = OW.headingVector(a);
      for (let r = 1500; r <= 4500 && !placed; r += 250) {
        for (const turn of [1024, 0]) {
          const x = l.x + Math.round((dx * r) / 4096);
          const z = l.z + Math.round((dz * r) / 4096);
          const heading = (a + turn) % 4096;
          const y = OW.vehicleGround(world, VR, v.kind, x, z, heading, OW.heightAt(world.field, x, z), 0);
          if (y === null) continue;
          Object.assign(v, { x, y, z, heading });
          const rim = OW.rimDistance(OW.vehicleShape(VR, v), l.x, l.z);
          if (rim >= R.bodyRadiusMilli && rim <= 1200) {
            placed = true;
            break;
          }
        }
      }
    }
    expect(placed).toBe(true);
    expect(C.vehicleInReach(W, t)).toBe(0);
    C.stepWorld(W, t, input({ interact: true }));
    // The car wins the press on the ground (the prompt shows it)...
    expect(t.player.mode).toBe("drive");
    // ...but from the ladder it doesn't.
    const u = C.createWorldState(W, { x: l.x, z: l.z });
    Object.assign(u.vehicles[0]!, { x: v.x, y: v.y, z: v.z, heading: v.heading });
    u.player.mode = "ladder";
    u.player.modeData = { kind: "ladder", ladder: W.traversal.ladders.indexOf(l) };
    u.player.body.mode = "air";
    u.player.body.y = l.bottom + 1000;
    expect(C.vehicleInReach(W, u)).toBe(-1);
    C.stepWorld(W, u, input({ interact: true }));
    expect(u.player.mode).toBe("ladder");
  });

  it("can't walk into a parked car: it slides along its side", () => {
    const s = C.createWorldState(W);
    const v = s.vehicles[index]!;
    const sh = OW.vehicleShape(VR, v);
    const at = beside(3000);
    const t = onFootAt(at.x, at.z);
    const [lx, lz] = OW.headingVector(v.heading + 1024);
    const [hx, hz] = OW.headingVector(v.heading);
    // Straight at its side, then at it slantwise (toward its front).
    for (let k = 0; k < 2 * HZ; k += 1) {
      C.stepWorld(W, t, input({ moveX: -lx, moveZ: -lz }));
      expect(OW.rimDistance(sh, t.player.body.x, t.player.body.z)).toBeGreaterThanOrEqual(R.bodyRadiusMilli - 1);
    }
    const z0 = t.player.body;
    const start = { x: z0.x, z: z0.z };
    for (let k = 0; k < HZ; k += 1) {
      C.stepWorld(W, t, input({ moveX: -lx + hx, moveZ: -lz + hz }));
      expect(OW.rimDistance(sh, t.player.body.x, t.player.body.z)).toBeGreaterThanOrEqual(R.bodyRadiusMilli - 1);
    }
    expect(Math.hypot(t.player.body.x - start.x, t.player.body.z - start.z)).toBeGreaterThan(1500);
  });
});

/* ------------------------------------------------------------------ on the roads */

describe("chapter 1 vehicles: on the roads", () => {
  it("drives Launch Avenue at full throttle to its kind's top speed, on the road surface, never inside a solid", () => {
    const road = roadById("launch-avenue");
    const out: Record<string, { s: number; top: number; atTop: number }> = {};
    for (const kind of CARS) {
      const d = driveRoad(kind, road);
      expect(d.arrived, kind).toBe(true);
      expect(d.inSolid, kind).toBe(0);
      expect(d.offRoad, kind).toBeLessThan(road.halfWidthMilli - 1000);
      const top = VR.kinds[kind].topMilliPerSecond;
      expect(d.topSpeed, kind).toBeGreaterThanOrEqual((top * 95) / 100);
      expect(d.topSpeed, kind).toBeLessThanOrEqual(top);
      out[kind] = { s: secs(d.ticks), top: Math.round(d.topSpeed / 100) / 10, atTop: secs(d.atTop) };
    }
    console.info("Launch Avenue at full throttle (s, top m/s, s at 95% of top):", out);
  });

  it("crosses from Thaw Cove to Launch Plaza on the Coast Road at full throttle", () => {
    const road = roadById("coast-road");
    const out: Record<string, number> = {};
    for (const kind of CARS) {
      const d = driveRoad(kind, road);
      expect(d.arrived, kind).toBe(true);
      expect(d.inSolid, kind).toBe(0);
      expect(d.offRoad, kind).toBeLessThan(road.halfWidthMilli);
      // In Launch Plaza.
      const v = d.s.vehicles[d.i]!;
      expect(Math.abs(v.x) <= 60 * M && v.z <= -238 * M && v.z >= -438 * M, kind).toBe(true);
      out[kind] = secs(d.ticks);
    }
    console.info(`Thaw Cove to Launch Plaza on the Coast Road (${Math.round(roadById("coast-road").lengthMilli / M)} m), full throttle (s):`, out);
    expect(out.sports).toBeLessThan(out.truck!);
    expect(out.sports).toBeLessThan(45);
    expect(out.truck).toBeLessThan(70);
  });

  it("climbs Signal Hill's switchback in a pickup or an SUV; a sports car is slower on the dirt", () => {
    const road = roadById("signal-hill-road");
    const out: Record<string, { s: number; top: number }> = {};
    for (const kind of CARS) {
      const d = driveRoad(kind, road, { corners: true, seconds: 90 });
      expect(d.arrived, kind).toBe(true);
      expect(d.inSolid, kind).toBe(0);
      expect(d.offRoad, kind).toBeLessThan(road.halfWidthMilli + 1500);
      out[kind] = { s: secs(d.ticks), top: Math.round(d.topSpeed / 100) / 10 };
    }
    console.info(`Signal Hill's switchback (${Math.round(road.lengthMilli / M)} m, 18%, dirt), braking for the hairpins (s, top m/s):`, out);
    expect(out.sports!.s).toBeGreaterThan(out.pickup!.s);
    expect(out.sports!.s).toBeGreaterThan(out.suv!.s);
    expect(out.sports!.top).toBeLessThan(out.suv!.top);
  });

  it("stops at a hangar wall at full speed without passing into it, takes the crash and reports the ram", () => {
    // East from the fuel pumps across the Coast Road into the first hangar's west wall.
    const { s, i } = inVehicle("sports", 308 * M, 14 * M, 1024);
    const v = s.vehicles[i]!;
    const hangar = W.structures.findIndex((st) => st.kind === "hangar" && st.district === "motor-pool");
    let impact = 0;
    let ram: C.WorldEvent | null = null;
    for (let t = 0; t < 6 * HZ; t += 1) {
      const before = v.speed;
      C.stepWorld(W, s, drive(STICK, 0, { sprint: true }));
      expect(inSolid(v), `tick ${t}`).toBe(false);
      if (v.speed === 0 && before > 0) impact = before;
      ram ??= s.events.find((e) => e.kind === "ram") ?? null;
      if (impact) break;
    }
    expect(impact).toBeGreaterThan(25 * M);
    const spec = OW.vehicleSpec(VR, "sports");
    // Flush: its nose within 10 cm of the wall (339 m).
    const nose = v.x + spec.spineMilli + spec.radiusMilli;
    expect(nose).toBeLessThanOrEqual(339 * M);
    expect(nose).toBeGreaterThan(339 * M - 600);
    expect(ram).not.toBeNull();
    expect(ram!.target).toBe(hangar);
    expect(ram!.speed).toBeGreaterThanOrEqual(impact);
    expect(ram!.speed).toBeLessThan(impact + 500);
    expect(v.health).toBe(OW.vehicleSpec(VR, "sports").health - ram!.damage!);
    expect(ram!.damage).toBeGreaterThan(0);
  });
});

describe("chapter 1 vehicles: wrecks", () => {
  it("wrecks a car rammed into the hangar again and again: the driver is thrown out onto clear ground, and nobody can get back in", () => {
    const { s, i } = inVehicle("sports", 308 * M, 14 * M, 1024);
    const v = s.vehicles[i]!;
    const kinds: string[] = [];
    for (let run = 0; run < 6 && !v.wrecked; run += 1) {
      for (let t = 0; t < 2 * HZ && v.x > 309 * M - 25 * M; t += 1) C.stepWorld(W, s, drive(-STICK));
      for (let t = 0; t < 2 * HZ && v.speed < 0; t += 1) C.stepWorld(W, s, drive(STICK));
      for (let t = 0; t < 6 * HZ && !v.wrecked; t += 1) {
        C.stepWorld(W, s, drive(STICK, 0, { sprint: true }));
        for (const e of s.events) kinds.push(e.kind);
        expect(inSolid(v)).toBe(false);
        if (v.speed === 0 && kinds.at(-1) === "ram") break;
      }
    }
    expect(v.wrecked).toBe(true);
    expect(v.health).toBe(0);
    expect(kinds).toContain("wreck");
    expect(kinds.filter((k) => k === "ram").length).toBeGreaterThanOrEqual(2);
    expect(s.player.mode).toBe("ground");
    expect(v.driven).toBe(false);
    const b = s.player.body;
    expect(OW.blocked(cs, b.x, b.z, RADIUS, b.y, b.y + R.bodyHeightMilli)).toBe(false);
    expect(OW.rimDistance(OW.vehicleShape(VR, v), b.x, b.z)).toBeGreaterThanOrEqual(R.bodyRadiusMilli);
    expect(C.vehicleInReach(W, s)).not.toBe(i);
    C.stepWorld(W, s, input({ interact: true }));
    expect(s.player.mode).not.toBe("drive");
    // A wreck stays put.
    const at = [v.x, v.z];
    for (let t = 0; t < HZ; t += 1) C.stepWorld(W, s, null);
    expect([v.x, v.z]).toEqual(at);
  });
});

/* ------------------------------------------------------------------ a flat test world */

describe("open-world vehicles: on flat ground", () => {
  const CELL = 2000;
  const N = 500;
  const flat = (wall?: { x: number; thick: number }) => {
    const heights = new Int32Array((N + 1) * (N + 1)).fill(1000);
    const ground = new Uint8Array((N + 1) * (N + 1)).fill(C.GROUND.asphalt);
    const solids = wall ? [{ area: OW.rectArea(wall.x, wall.x + wall.thick, -400 * M, 400 * M), yMax: 4000 }] : [];
    return OW.createOpenWorld({ field: { cellMilli: CELL, cellsX: N, cellsZ: N, originXMilli: -(N * CELL) / 2, originZMilli: -(N * CELL) / 2, heights, ground }, colliders: { solids }, rules: C.CAMPAIGN_RULES });
  };
  const body = (kind: OW.VehicleKind, heading = 0): OW.VehicleBody => ({ kind, x: 0, y: 1000, z: -300 * M, heading, speed: 0, steer: 0 });
  const go = (w: OW.OpenWorld, v: OW.VehicleBody, c: Partial<OW.VehicleControls>, rules = VR): OW.VehicleHit =>
    OW.stepVehicle(w, rules, v, { throttle: 0, steer: 0, boost: false, handbrake: false, ...c }, { shapes: [], self: -1 });

  it("turns in circles of the radius its rules give, slow and at top speed; the handbrake turns tighter", () => {
    const w = flat();
    const out: Record<string, string> = {};
    for (const kind of CARS) {
      const spec = OW.vehicleSpec(VR, kind);
      const radiusAt = (throttle: number): number => {
        const v = body(kind);
        for (let t = 0; t < 8 * HZ; t += 1) go(w, v, { throttle });
        const xs: number[] = [];
        const zs: number[] = [];
        for (let t = 0; t < 12 * HZ; t += 1) {
          go(w, v, { throttle, steer: STICK });
          xs.push(v.x);
          zs.push(v.z);
        }
        // The circle's diameter: the widest spread of the path (after a full turn).
        return (Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / 2) | 0;
      };
      const omega = (spec.turnStepsPerSecond * 2 * Math.PI) / 4096;
      const slowPace = spec.turnSpeedMilliPerSecond;
      const slow = radiusAt(Math.round((slowPace * STICK) / spec.topMilliPerSecond));
      const fast = radiusAt(STICK);
      // Within the rounding of a whole heading step a tick (a truck at top speed turns 6.6 steps a tick, rounded to 7).
      expect(Math.abs(slow / (slowPace / omega) - 1), `${kind} slow`).toBeLessThan(0.08);
      expect(Math.abs(fast / (spec.topMilliPerSecond / (omega * (VR.topTurnPermille / 1000))) - 1), `${kind} top`).toBeLessThan(0.08);
      expect(fast, kind).toBeGreaterThan(15 * M);
      expect(fast, kind).toBeLessThan(35 * M);
      out[kind] = `${(slow / M).toFixed(1)} m at ${(slowPace / M).toFixed(1)} m/s, ${(fast / M).toFixed(1)} m at ${(spec.topMilliPerSecond / M).toFixed(0)} m/s`;
    }
    console.info("turning radius at full lock:", out);
    // The handbrake: at 15 m/s a sports car turns tighter with it.
    const turnAt = (handbrake: boolean): number => {
      const spec = OW.vehicleSpec(VR, "sports");
      return Math.abs(OW.vehicleTurnStep(VR, spec, 15 * M, STICK, handbrake, HZ, STICK));
    };
    expect(turnAt(true)).toBeGreaterThan(turnAt(false) * 1.5);
  });

  it("covers the same ground a second at 30 Hz as at 60 Hz", () => {
    for (const kind of CARS) {
      const dist = (hz: number): number => {
        const w = OW.createOpenWorld({ ...flat(), rules: OW.withTickHz(C.CAMPAIGN_RULES, hz) });
        const v = body(kind);
        for (let t = 0; t < 10 * hz; t += 1) go(w, v, { throttle: STICK });
        return v.z;
      };
      expect(Math.abs(dist(30) - dist(60)), kind).toBeLessThan(1500);
    }
  });

  it("never passes through a 30 cm wall at full boost (30 and 60 Hz), stopping flush head-on and sliding along it at a slant", () => {
    for (const hz of [30, 60]) {
      for (const kind of CARS) {
        const w = OW.createOpenWorld({ ...flat({ x: 60 * M, thick: 300 }), rules: OW.withTickHz(C.CAMPAIGN_RULES, hz) });
        const spec = OW.vehicleSpec(VR, kind);
        const v = { ...body(kind, 1024), x: -60 * M };
        let hit: OW.VehicleHit | null = null;
        for (let t = 0; t < 20 * hz && !hit; t += 1) {
          const h = go(w, v, { throttle: STICK, boost: true });
          expect(v.x + spec.spineMilli + spec.radiusMilli, `${kind} ${hz} Hz`).toBeLessThanOrEqual(60 * M);
          if (h.impact > 0) hit = h;
        }
        expect(hit!.solid, `${kind} ${hz} Hz`).toBe(0);
        expect(hit!.impact, `${kind} ${hz} Hz`).toBeGreaterThan(VR.kinds[kind].topMilliPerSecond);
        expect(v.speed).toBe(0);
        expect(v.x + spec.spineMilli + spec.radiusMilli, `${kind} ${hz} Hz flush`).toBeGreaterThan(60 * M - 600);
        // At 30 degrees to the wall it slides on along it, turning to it, and keeps most of its speed.
        const u = { ...body(kind, 1024 - 341), x: 40 * M };
        let slid = false;
        for (let t = 0; t < 6 * hz; t += 1) {
          const h = go(w, u, { throttle: STICK });
          expect(u.x + spec.radiusMilli).toBeLessThanOrEqual(60 * M);
          if (h.slid) slid = true;
        }
        expect(slid, `${kind} ${hz} Hz slides`).toBe(true);
        expect(u.speed, `${kind} ${hz} Hz keeps going`).toBeGreaterThan(VR.kinds[kind].topMilliPerSecond / 2);
        expect(Math.abs(OW.headingDiff(u.heading, 0)), `${kind} ${hz} Hz turned along the wall`).toBeLessThan(64);
      }
    }
  });

  it("slows on rough ground and up a grade, by kind", () => {
    const spec = (k: OW.VehicleKind) => OW.vehicleSpec(VR, k);
    const w = flat();
    w.field.ground.fill(C.GROUND.dirt);
    expect(OW.vehicleTopPermille(w, VR, spec("sports"), 0, 0, 0, 1)).toBe(450);
    expect(OW.vehicleTopPermille(w, VR, spec("pickup"), 0, 0, 0, 1)).toBe(950);
  });
});

/* ------------------------------------------------------------------ boats */

describe("chapter 1 vehicles: boats", () => {
  const boatIndex = (id: string): number => C.createWorldState(W).vehicles.findIndex((v) => v.id === id);

  it("boards from Meltwater Cove's pier and gets back out onto it", () => {
    const i = boatIndex("boat-coconut-cove");
    const s0 = C.createWorldState(W);
    const v = s0.vehicles[i]!;
    // The pier's edge nearest the boat.
    const pier = W.piers[0]!;
    const p = OW.spineNearest(OW.vehicleShape(VR, v), (pier.a.x + pier.b.x) / 2, (pier.a.z + pier.b.z) / 2);
    let best: { x: number; z: number } | null = null;
    for (let t = 0; t <= 100; t += 1) {
      const x = Math.round(pier.a.x + ((pier.b.x - pier.a.x) * t) / 100);
      const z = Math.round(pier.a.z + ((pier.b.z - pier.a.z) * t) / 100);
      for (let d = -1200; d <= 1200; d += 100) {
        const len = Math.hypot(pier.b.x - pier.a.x, pier.b.z - pier.a.z);
        const qx = Math.round(x + (-(pier.b.z - pier.a.z) / len) * d);
        const qz = Math.round(z + ((pier.b.x - pier.a.x) / len) * d);
        if (OW.deckTopAt(cs, qx, qz) === null) continue;
        if (!best || Math.hypot(qx - p[0], qz - p[1]) < Math.hypot(best.x - p[0], best.z - p[1])) best = { x: qx, z: qz };
      }
    }
    const s = C.createWorldState(W, best!);
    expect(s.player.body.y).toBe(OW.standY(world, best!.x, best!.z));
    expect(C.vehicleInReach(W, s)).toBe(i);
    C.stepWorld(W, s, input({ interact: true }));
    expect(s.player.mode).toBe("drive");
    C.stepWorld(W, s, input({ interact: true }));
    expect(s.player.mode).toBe("ground");
    expect(OW.deckTopAt(cs, s.player.body.x, s.player.body.z)).toBe(s.player.body.y);
  });

  it("stays on the water and can't drive onto land: driven at the beach it stops in the shallows (beaches), and you step out", () => {
    const i = boatIndex("boat-coconut-cove");
    const s = C.createWorldState(W);
    const v = s.vehicles[i]!;
    Object.assign(v, { driven: true });
    s.player.mode = "drive";
    s.player.modeData = { kind: "drive", vehicle: i };
    const spec = OW.vehicleSpec(VR, "boat");
    // Toward the beach to the west, at full throttle.
    let beached = false;
    let travelled = 0;
    for (let t = 0; t < 30 * HZ; t += 1) {
      const x0 = v.x;
      const z0 = v.z;
      C.stepWorld(W, s, drive(STICK, steerAt(v, 300 * M, 380 * M)));
      travelled += Math.hypot(v.x - x0, v.z - z0);
      expect(v.y).toBe(world.waterMilli);
      const discs = OW.vehicleDiscs(OW.vehicleShape(VR, v), spec.radiusMilli);
      for (let k = 0; k < discs.length; k += 2) expect(world.waterMilli - OW.heightAt(world.field, discs[k]!, discs[k + 1]!)).toBeGreaterThanOrEqual(VR.boatDepthMilli);
      if (s.events.some((e) => e.kind === "beach")) beached = true;
    }
    expect(travelled).toBeGreaterThan(10 * M);
    expect(beached).toBe(true);
    C.stepWorld(W, s, input({ interact: true }));
    expect(s.player.mode).toBe("ground");
    expect(["land", "wade"]).toContain(s.player.body.mode);
  });

  it("puts out to sea from the sea caves, and lets you over the side into the water", () => {
    const i = boatIndex("boat-sea-caves");
    const s = C.createWorldState(W);
    const v = s.vehicles[i]!;
    // Swim up to it and climb in.
    const [hx, hz] = OW.headingVector(v.heading + 1024);
    const r = OW.vehicleSpec(VR, "boat").radiusMilli + 1000;
    const t = C.createWorldState(W, { x: v.x + Math.round((hx * r) / 4096), z: v.z + Math.round((hz * r) / 4096) });
    expect(t.player.mode).toBe("swim");
    expect(C.vehicleInReach(W, t)).toBe(i);
    C.stepWorld(W, t, input({ interact: true }));
    expect(t.player.mode).toBe("drive");
    const tv = t.vehicles[i]!;
    for (let k = 0; k < 7 * HZ; k += 1) C.stepWorld(W, t, drive(STICK));
    expect(Math.hypot(tv.x - v.x, tv.z - v.z)).toBeGreaterThan(70 * M);
    expect(tv.y).toBe(world.waterMilli);
    expect(tv.speed).toBe(VR.kinds.boat.topMilliPerSecond);
    for (let k = 0; k < 6 * HZ; k += 1) C.stepWorld(W, t, drive(-STICK));
    C.stepWorld(W, t, input({ interact: true }));
    expect(t.player.mode).toBe("swim");
  });
});

/* ------------------------------------------------------------------ a scripted drive */

/** From the start: walk to the Thaw Cove sports car, get in, drive up the Coast Road with a boost, a handbrake turn, reverse, a crash into a parked car, then out. */
function scriptedDrive(): { s: C.CampaignWorldState; events: string[] } {
  const events: string[] = [];
  // Without encounters (Thaw Cove's camp and the roadblock would move): this pins the vehicles alone.
  const s = C.createWorldState(W, undefined, { encounters: false });
  const i = s.vehicles.findIndex((v) => v.id === "car-crash-beach-1");
  const v = s.vehicles[i]!;
  const b = s.player.body;
  // Walk to the car's left side.
  const [lx, lz] = OW.headingVector(v.heading + 1024);
  const tx = v.x + Math.round((lx * 2200) / 4096);
  const tz = v.z + Math.round((lz * 2200) / 4096);
  for (let t = 0; t < 10 * HZ && Math.hypot(tx - b.x, tz - b.z) > 300; t += 1) {
    const st = steerStick(b.x, b.z, { x: tx, z: tz }, STICK);
    C.stepWorld(W, s, input({ moveX: st.dx, moveZ: st.dz }));
  }
  C.stepWorld(W, s, input({ moveX: 0, moveZ: 0, interact: true }));
  for (const e of s.events) events.push(`${s.tick}:${e.kind}:${e.index}`);
  const road = roadById("coast-road");
  const script = (t: number): C.WorldInput => {
    if (t < 4 * HZ) return drive(STICK, steerAt(v, road.xs[12]!, road.zs[12]!), { sprint: t > 2 * HZ });
    if (t < 5 * HZ) return drive(STICK, -STICK, { handbrake: true });
    if (t < 7 * HZ) return drive(-STICK, (t % 37) * 50 - 900);
    if (t < 9 * HZ) return drive(-STICK / 2, 0);
    // Turn toward the other Thaw Cove car and hit it.
    const o = s.vehicles.find((x) => x.id === "car-crash-beach-2")!;
    return drive(STICK, steerAt(v, o.x, o.z));
  };
  for (let t = 0; t < 14 * HZ; t += 1) {
    C.stepWorld(W, s, script(t));
    for (const e of s.events) events.push(`${s.tick}:${e.kind}:${e.index}:${e.target ?? ""}`);
  }
  C.stepWorld(W, s, input({ interact: true }));
  for (const e of s.events) events.push(`${s.tick}:${e.kind}:${e.index}`);
  for (let t = 0; t < HZ; t += 1) C.stepWorld(W, s, input({ moveX: STICK }));
  return { s, events };
}

describe("chapter 1 vehicles: a scripted drive", () => {
  it("replays to the same state hash every time (pinned)", () => {
    const { s: one, events } = scriptedDrive();
    const { s: two, events: events2 } = scriptedDrive();
    expect(C.stateHash(two)).toBe(C.stateHash(one));
    expect(events2).toEqual(events);
    console.info(`scripted drive events: ${events.join(" ")}`);
    const i = one.vehicles.findIndex((v) => v.id === "car-crash-beach-1");
    console.info(`scripted drive: ${one.tick} ticks, car at (${one.vehicles[i]!.x}, ${one.vehicles[i]!.z}) health ${one.vehicles[i]!.health}, player ${one.player.mode}, hash ${C.stateHash(one)}`);
    expect(one.player.mode).toBe("ground");
    expect(one.vehicles[i]!.driven).toBe(false);
    const other = one.vehicles.findIndex((v) => v.id === "car-crash-beach-2");
    expect(events.filter((e) => /:(vehicle-enter|crash|vehicle-exit):/.test(e)).map((e) => e.split(":").slice(1).join(":"))).toEqual([
      `vehicle-enter:${i}`,
      `crash:${i}:${other}`,
      `vehicle-exit:${i}`,
    ]);
    expect(one.vehicles[i]!.health).toBeLessThan(OW.vehicleSpec(VR, "sports").health);
    expect(one.vehicles[other]!.health).toBeLessThan(OW.vehicleSpec(VR, "pickup").health);
    // Change only on purpose (the sim's or the vehicles' rules, the chapter's world or its spots changed).
    expect(C.stateHash(one)).toBe("7bf2a627");
  });
});
