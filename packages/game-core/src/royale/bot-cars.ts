/**
 * The Royale: how the bots drive (docs/ROYALE.md, "Bots"). bots.ts decides when a bot
 * takes a car, where it drives and whom it runs down; this module knows where a car can go and
 * turns a route into throttle and steer, through the same RoyaleInput a player's car gets.
 *
 *   carNav(space)     where a car fits on the island: the nav grid's 4 m cells, each with a point
 *                     a 2 m disc (the widest car's half width, and a margin) sits on clear of
 *                     solids, trunks and decks, on ground no steeper than the slope limit and out
 *                     of the water; 8-way links where the straight drive between two cells' points
 *                     is clear all the way for the longest car (the truck: its nose and tail too).
 *                     Built once per world (about 0.1 s, quicker than the nav graph).
 *   findCarPath       A* over it (integer costs, ties on the cell index: deterministic).
 *   followRoute       a route to a goal, re-planned now and then, and the throttle and steer that
 *                     follow it (driveToward): full throttle pointing the right way, slower into a
 *                     turn, easing in to stop at the goal, and braking and turning aside when the
 *                     ground ahead (a wall, a trunk, the water, another car) would stop the car.
 *   unstick           a car that throttles and doesn't move backs up turning the other way, then
 *                     tries again (a three-point turn); bots.ts bails out after a few.
 *   carLineClear      whether a straight run (a ram) is all car ground.
 *
 * Integers only (mm, mm a tick, heading steps), no randomness: a bot drives the same way every
 * replay.
 */
import { MOVE_MAX } from "../input";
import { floorDiv, isqrt, lengthMilli } from "./imath";
import { deckNear, navStep, solidNear, type RoyaleSpace } from "./nav";
import type { RoyaleRules } from "./rules";
import {
  VEHICLE_HEADING_STEPS,
  headingToward,
  headingVector,
  shapeAt,
  vehicleGap,
  vehicleGround,
  vehicleShape,
  vehicleSpec,
  type RoyaleVehicle,
} from "./vehicles";
import {
  HALF_EXTENT_MILLI,
  heightAtMilli,
  insideGrid,
  MAX_SLOPE_PERMILLE,
  NAV_SIZE,
  navCellCentre,
  navIndexAt,
  ORIGIN_MILLI,
  slopePermilleAt,
  WATER_LEVEL_MILLI,
  type World,
} from "./world";

/**
 * A car's point keeps this far from solids, trunks and decks: the widest car's half width (the
 * truck's 1.3 m) and a margin for its turns (a car drives arcs, not the route's straight lines), mm.
 */
export const CAR_CLEAR_MILLI = 2000;
/** The longest car's nose and tail discs sit this far ahead and behind its centre (the truck's spine), and keep this clear, mm. */
const CAR_NOSE_MILLI = 1700;
const CAR_NOSE_CLEAR_MILLI = 1300;
/** Car ground is no lower than this under the water's surface (the shallows' edge, not the wading limit), mm. */
const CAR_WATER_MILLI = 300;
/** A link's straight drive is sampled this often, mm. */
const CAR_SAMPLE_MILLI = 1000;
/** Where a cell's car point may sit when its centre has no room, nearest first. */
const CAR_POINT_OFFSETS: readonly (readonly [number, number])[] = [
  [0, 0],
  [1200, 0],
  [-1200, 0],
  [0, 1200],
  [0, -1200],
  [1200, 1200],
  [-1200, 1200],
  [1200, -1200],
  [-1200, -1200],
];
const CAR_DIR_COST = [10, 10, 10, 10, 14, 14, 14, 14];
const CAR_DIR_BACK = [1, 0, 3, 2, 7, 6, 5, 4];

/** The island as cars see it (per nav cell). */
export interface CarNav {
  /** 1 where a car fits at the cell's point. */
  ok: Uint8Array;
  x: Int32Array;
  z: Int32Array;
  /** Bit d set when the straight drive to the NAV_DIRS[d] neighbour's point is clear. */
  links: Uint8Array;
}

const navCache = new WeakMap<World, CarNav>();

/** Whether a car fits at (x, z): inside the grid, out of the water, no steeper than the slope limit, `r` (CAR_CLEAR_MILLI) from solids, trunks and decks. */
export function carFits(space: RoyaleSpace, x: number, z: number, r = CAR_CLEAR_MILLI): boolean {
  if (!insideGrid(x - r, z - r) || !insideGrid(x + r, z + r)) return false;
  const w = space.world;
  if (heightAtMilli(x, z, w) < WATER_LEVEL_MILLI - CAR_WATER_MILLI) return false;
  if (slopePermilleAt(x, z, w) > MAX_SLOPE_PERMILLE) return false;
  if (deckNear(space, x, z, r)) return false;
  return solidNear(space, x, z, r) === null;
}

/**
 * Whether every CAR_SAMPLE_MILLI of the straight line from a to b is car ground (the ends
 * excluded), for the longest car too (`long`: its nose and tail, CAR_NOSE_MILLI ahead and behind
 * along the line, CAR_NOSE_CLEAR_MILLI clear).
 */
function clearDrive(space: RoyaleSpace, ax: number, az: number, bx: number, bz: number, step = CAR_SAMPLE_MILLI, long = true): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const length = Math.max(1, lengthMilli(dx, dz));
  const nx = floorDiv(dx * CAR_NOSE_MILLI, length);
  const nz = floorDiv(dz * CAR_NOSE_MILLI, length);
  const steps = Math.max(1, floorDiv(length + step - 1, step));
  for (let i = 1; i < steps; i += 1) {
    const x = ax + floorDiv(dx * i, steps);
    const z = az + floorDiv(dz * i, steps);
    if (!carFits(space, x, z)) return false;
    if (long && (!carFits(space, x + nx, z + nz, CAR_NOSE_CLEAR_MILLI) || !carFits(space, x - nx, z - nz, CAR_NOSE_CLEAR_MILLI))) return false;
  }
  return true;
}

/** The car nav of a space's world (built on first use, then cached). */
export function carNav(space: RoyaleSpace): CarNav {
  const cached = navCache.get(space.world);
  if (cached) return cached;
  const count = NAV_SIZE * NAV_SIZE;
  const nav: CarNav = { ok: new Uint8Array(count), x: new Int32Array(count), z: new Int32Array(count), links: new Uint8Array(count) };
  for (let i = 0; i < count; i += 1) {
    // Only where a body could stand too (the island's main body), so a route never leaves it.
    if (!space.wpOk[i]) continue;
    const c = navCellCentre(i);
    for (const [ox, oz] of CAR_POINT_OFFSETS) {
      if (!carFits(space, c.x + ox, c.z + oz)) continue;
      nav.ok[i] = 1;
      nav.x[i] = c.x + ox;
      nav.z[i] = c.z + oz;
      break;
    }
  }
  for (let i = 0; i < count; i += 1) {
    if (!nav.ok[i]) continue;
    for (const d of [0, 2, 4, 5]) {
      const n = navStep(i, d);
      if (n < 0 || !nav.ok[n]) continue;
      if (!clearDrive(space, nav.x[i]!, nav.z[i]!, nav.x[n]!, nav.z[n]!)) continue;
      nav.links[i]! |= 1 << d;
      nav.links[n]! |= 1 << CAR_DIR_BACK[d]!;
    }
  }
  navCache.set(space.world, nav);
  return nav;
}

/** The car cell nearest (x, z) with at least one link, within `rings` cells (its own first), or -1. */
export function nearestCarCell(nav: CarNav, x: number, z: number, rings = 6): number {
  const home = navIndexAt(Math.max(ORIGIN_MILLI, Math.min(HALF_EXTENT_MILLI, x)), Math.max(ORIGIN_MILLI, Math.min(HALF_EXTENT_MILLI, z)));
  if (nav.ok[home] && nav.links[home]) return home;
  const hx = home % NAV_SIZE;
  const hz = floorDiv(home, NAV_SIZE);
  for (let ring = 1; ring <= rings; ring += 1) {
    let best = -1;
    let bestD = 0;
    for (let iz = hz - ring; iz <= hz + ring; iz += 1) {
      for (let ix = hx - ring; ix <= hx + ring; ix += 1) {
        if (ix < 0 || iz < 0 || ix >= NAV_SIZE || iz >= NAV_SIZE) continue;
        if (Math.max(Math.abs(ix - hx), Math.abs(iz - hz)) !== ring) continue;
        const i = iz * NAV_SIZE + ix;
        if (!nav.ok[i] || !nav.links[i]) continue;
        const dx = nav.x[i]! - x;
        const dz = nav.z[i]! - z;
        const d = dx * dx + dz * dz;
        if (best < 0 || d < bestD) {
          best = i;
          bestD = d;
        }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

/* ------------------------------------------------------------------ A* */

const N = NAV_SIZE * NAV_SIZE;
const gScore = new Int32Array(N);
const parent = new Int32Array(N);
const stamp = new Int32Array(N);
const closed = new Int32Array(N);
let generation = 0;
const heapKey: number[] = [];
const heapCell: number[] = [];

function heapPush(key: number, cell: number): void {
  let i = heapKey.length;
  heapKey.push(key);
  heapCell.push(cell);
  while (i > 0) {
    const up = (i - 1) >> 1;
    if (heapKey[up]! <= key) break;
    heapKey[i] = heapKey[up]!;
    heapCell[i] = heapCell[up]!;
    i = up;
  }
  heapKey[i] = key;
  heapCell[i] = cell;
}

function heapPop(): number {
  const top = heapCell[0]!;
  const lastKey = heapKey.pop()!;
  const lastCell = heapCell.pop()!;
  const size = heapKey.length;
  if (size > 0) {
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= size) break;
      const r = l + 1;
      const c = r < size && heapKey[r]! < heapKey[l]! ? r : l;
      if (heapKey[c]! >= lastKey) break;
      heapKey[i] = heapKey[c]!;
      heapCell[i] = heapCell[c]!;
      i = c;
    }
    heapKey[i] = lastKey;
    heapCell[i] = lastCell;
  }
  return top;
}

function octile(a: number, b: number): number {
  const dx = Math.abs((a % NAV_SIZE) - (b % NAV_SIZE));
  const dz = Math.abs(floorDiv(a, NAV_SIZE) - floorDiv(b, NAV_SIZE));
  return dx > dz ? 10 * dx + 4 * dz : 10 * dz + 4 * dx;
}

/**
 * A* over the car nav from cell `from` to cell `to`: the cells to drive through (`from`
 * excluded, `to` included; [] when they're the same), or null when `to` can't be reached within
 * `maxExpand` expansions.
 */
export function findCarPath(nav: CarNav, from: number, to: number, maxExpand = 2500): number[] | null {
  if (from < 0 || to < 0 || !nav.ok[from] || !nav.ok[to]) return null;
  if (from === to) return [];
  generation += 1;
  if (generation > 0x3fffffff) {
    generation = 1;
    stamp.fill(0);
    closed.fill(0);
  }
  heapKey.length = 0;
  heapCell.length = 0;
  stamp[from] = generation;
  gScore[from] = 0;
  parent[from] = -1;
  heapPush(octile(from, to) * 8192 + from, from);
  let expanded = 0;
  while (heapKey.length > 0) {
    const at = heapPop();
    if (closed[at] === generation) continue;
    closed[at] = generation;
    if (at === to) break;
    expanded += 1;
    if (expanded > maxExpand) return null;
    const links = nav.links[at]!;
    for (let d = 0; d < 8; d += 1) {
      if ((links & (1 << d)) === 0) continue;
      const n = navStep(at, d);
      if (closed[n] === generation) continue;
      const g = gScore[at]! + CAR_DIR_COST[d]!;
      if (stamp[n] === generation && gScore[n]! <= g) continue;
      stamp[n] = generation;
      gScore[n] = g;
      parent[n] = at;
      heapPush((g + octile(n, to)) * 8192 + n, n);
    }
  }
  if (closed[to] !== generation) return null;
  const path: number[] = [];
  for (let at = to; at !== from; at = parent[at]!) path.push(at);
  path.reverse();
  return path;
}

/** Whether a straight run from a to b is car ground every 2 m (a ram's line). */
export function carLineClear(space: RoyaleSpace, ax: number, az: number, bx: number, bz: number): boolean {
  return clearDrive(space, ax, az, bx, bz, 2000, false);
}

/* ------------------------------------------------------------------ driving */

/** A driving bot's memory (plain integers): its route and how it's getting on. */
export interface DriveMemory {
  /** The car cells to drive through, the next one, the goal cell and when it was planned. */
  route: number[];
  at: number;
  goalCell: number;
  planned: number;
  /** No route to the goal from where the car is (bots.ts gets out). */
  lost: boolean;
  /** The route point it heads for (the furthest with a clear straight run), and when it looked. */
  aim: number;
  aimed: number;
  /** Ticks in a row it throttled without moving; ticks left backing up, and the steer it backs up with. */
  stuck: number;
  reverse: number;
  reverseSteer: number;
  /** Times it got stuck (bots.ts gets out after a few). */
  fails: number;
}

export function freshDrive(): DriveMemory {
  return { route: [], at: 0, goalCell: -1, planned: -1_000_000, lost: false, aim: 0, aimed: -1_000_000, stuck: 0, reverse: 0, reverseSteer: 0, fails: 0 };
}

/** Re-plan a route this often while following it, ticks. */
const REPLAN_TICKS = 90;
/** It looks this many route points ahead for a straight run, every AIM_TICKS. */
const PULL_POINTS = 5;
const AIM_TICKS = 6;
/** A route point counts as passed this close, mm (plus a little per mm a tick of speed). */
const ROUTE_REACH_MILLI = 4500;
/** Throttle with the car not moving for this many ticks: stuck. */
const STUCK_TICKS = 14;
/** Back up for this many ticks to get unstuck. */
const REVERSE_TICKS = 24;
/** Under this speed (mm a tick) a throttling car isn't moving. */
const STUCK_SPEED = 25;

/** Driving anywhere but at a rival, a bot keeps under this (12.6 m/s), so it turns and stops in time, mm a tick. */
const CRUISE_SPEED = 420;
/** It looks this far past its nose and its stopping distance for what would stop it, mm. */
const LOOK_MARGIN_MILLI = 2000;
/** A car pointing more than this (heading steps, about 115°) away from where it wants to go backs round... */
const THREE_POINT_FROM = 1300;
/** ...until it points within this of it (about 60°). */
const THREE_POINT_DONE = 700;

/** The heading change from `from` to `to`, -2048..2047 (+: counter-clockwise, a left turn going forward). */
export function headingDelta(from: number, to: number): number {
  return ((((to - from) % VEHICLE_HEADING_STEPS) + VEHICLE_HEADING_STEPS + VEHICLE_HEADING_STEPS / 2) % VEHICLE_HEADING_STEPS) - VEHICLE_HEADING_STEPS / 2;
}

/** Whether a car of its kind would sit clear `distance` mm along `heading` from where it is: car ground there, and no other car in the way. */
function clearAhead(state: { rules: RoyaleRules; vehicles: readonly RoyaleVehicle[] }, space: RoyaleSpace, car: RoyaleVehicle, heading: number, distance: number): boolean {
  const r = state.rules;
  const [hx, hz] = headingVector(heading);
  const x = car.x + floorDiv(hx * distance, 4096);
  const z = car.z + floorDiv(hz * distance, 4096);
  if (!insideGrid(x, z)) return false;
  const ground = heightAtMilli(x, z, space.world);
  if (ground < WATER_LEVEL_MILLI - CAR_WATER_MILLI) return false;
  const y = vehicleGround(space, r, car.kind, x, z, heading, ground, distance >= 0 ? 1 : -1);
  if (y === null) return false;
  const next = shapeAt(vehicleSpec(r, car.kind), x, y, z, heading);
  for (const other of state.vehicles) {
    if (other.id === car.id) continue;
    const s = vehicleShape(r, other);
    const reach = next.radius + s.radius + 400;
    const bound = next.spine + s.spine + reach;
    if (Math.abs(s.x - next.x) >= bound || Math.abs(s.z - next.z) >= bound) continue;
    if (vehicleGap(next, s).d2 < reach * reach) return false;
  }
  return true;
}

/**
 * The steer and throttle (RoyaleInput moveX, moveZ) that take `car` toward (tx, tz): full steer
 * past about 18° off, full throttle up to a speed for how far it has to turn (its kind's turn
 * speed for a sharp one; CRUISE_SPEED at most but for a ram), easing in to stop there (`stop`),
 * and, when the ground past its stopping distance along its nose or the way it steers would stop
 * it, slowing and turning to the side that's clear. A ram (`ram`) keeps its speed all the way in.
 * With the point behind it, it backs round (a three-point turn).
 */
export function driveToward(
  state: { rules: RoyaleRules; vehicles: readonly RoyaleVehicle[]; tick: number },
  space: RoyaleSpace,
  car: RoyaleVehicle,
  tx: number,
  tz: number,
  stop: boolean,
  ram: boolean,
): [number, number] {
  const spec = vehicleSpec(state.rules, car.kind);
  const dx = tx - car.x;
  const dz = tz - car.z;
  const dist = lengthMilli(dx, dz);
  const want = dist === 0 ? car.heading : headingToward(dx, dz);
  const delta = headingDelta(car.heading, want);
  let steer = Math.max(-MOVE_MAX, Math.min(MOVE_MAX, floorDiv(-delta * MOVE_MAX, 200)));
  const turn = Math.abs(delta);
  const top = ram ? spec.topSpeedMilli : Math.min(spec.topSpeedMilli, CRUISE_SPEED);
  let target = turn > 900 ? spec.turnSpeedMilli : turn > 450 ? floorDiv(top + spec.turnSpeedMilli, 2) : top;
  if (stop) target = Math.min(target, isqrt(2 * spec.brakeMilli * Math.max(0, dist - 2500)));
  // What's ahead, out past its stopping distance at this speed, both along its nose and the way
  // it's steering: slow down and turn to the side that's clear.
  const speed = Math.abs(car.speed);
  const look = spec.spineMilli + spec.radiusMilli + LOOK_MARGIN_MILLI + floorDiv(speed * speed, 2 * spec.brakeMilli);
  const steering = car.heading + Math.max(-384, Math.min(384, delta));
  if (speed > 40 && (!clearAhead(state, space, car, car.heading, look) || (steering !== car.heading && !clearAhead(state, space, car, steering, look)))) {
    const left = clearAhead(state, space, car, car.heading + 384, look);
    const right = clearAhead(state, space, car, car.heading - 384, look);
    target = Math.min(target, ram ? spec.turnSpeedMilli : 120);
    if (left && (!right || delta >= 0)) steer = -MOVE_MAX;
    else if (right) steer = MOVE_MAX;
  }
  if (ram) target = Math.max(target, turn > 900 ? spec.turnSpeedMilli : spec.topSpeedMilli);
  // The way it wants to go is behind it: back round (a three-point turn) while there's room behind,
  // and keep backing until it points within THREE_POINT_DONE of it.
  const backing = car.speed < 0 ? turn > THREE_POINT_DONE : turn > THREE_POINT_FROM && car.speed < 150;
  if (backing && !(stop && dist < 4000) && clearAhead(state, space, car, car.heading, -(spec.spineMilli + spec.radiusMilli + 1500))) {
    return [delta > 0 ? MOVE_MAX : -MOVE_MAX, -MOVE_MAX];
  }
  const throttle = car.speed < target - 8 ? MOVE_MAX : car.speed > target + 40 ? -MOVE_MAX : 0;
  return [steer, throttle];
}

/**
 * Drives `car` along a route to (gx, gz) (re-planned every REPLAN_TICKS or when the goal moves to
 * another cell): toward the furthest of its next PULL_POINTS points it has a clear straight run to
 * (points within ROUTE_REACH_MILLI count as passed), then the goal itself, stopping there when
 * `stop`. Sets `mem.lost` when there's no route.
 */
export function followRoute(
  mem: DriveMemory,
  state: { rules: RoyaleRules; vehicles: readonly RoyaleVehicle[]; tick: number },
  space: RoyaleSpace,
  nav: CarNav,
  car: RoyaleVehicle,
  gx: number,
  gz: number,
  stop: boolean,
): [number, number] {
  const goalCell = nearestCarCell(nav, gx, gz);
  if (goalCell !== mem.goalCell || state.tick - mem.planned >= REPLAN_TICKS) {
    const from = nearestCarCell(nav, car.x, car.z);
    const path = findCarPath(nav, from, goalCell);
    mem.lost = path === null;
    mem.route = path ?? [];
    mem.at = 0;
    mem.aim = 0;
    mem.aimed = -1_000_000;
    mem.goalCell = goalCell;
    mem.planned = state.tick;
  }
  const reach = ROUTE_REACH_MILLI + Math.abs(car.speed) * 4;
  while (mem.at < mem.route.length) {
    const cell = mem.route[mem.at]!;
    const dx = nav.x[cell]! - car.x;
    const dz = nav.z[cell]! - car.z;
    if (dx * dx + dz * dz > reach * reach) break;
    mem.at += 1;
  }
  // Pull the string: head for the furthest of the next few route points with a clear straight
  // run (looked at every few ticks), not the zigzag through every cell.
  if (mem.aim < mem.at || state.tick - mem.aimed >= AIM_TICKS) {
    mem.aimed = state.tick;
    mem.aim = mem.at;
    for (let k = Math.min(mem.route.length - 1, mem.at + PULL_POINTS); k > mem.at; k -= 1) {
      const cell = mem.route[k]!;
      if (clearDrive(space, car.x, car.z, nav.x[cell]!, nav.z[cell]!, CAR_SAMPLE_MILLI, false)) {
        mem.aim = k;
        break;
      }
    }
  }
  let tx = gx;
  let tz = gz;
  let last = true;
  if (mem.at < mem.route.length) {
    const cell = mem.route[Math.min(mem.route.length - 1, Math.max(mem.at, mem.aim))]!;
    tx = nav.x[cell]!;
    tz = nav.z[cell]!;
    last = false;
  }
  return driveToward(state, space, car, tx, tz, stop && last, false);
}

/**
 * Unsticks a car: throttling forward without moving for STUCK_TICKS, it backs up for
 * REVERSE_TICKS steering the other way (which swings its nose the way it wanted to turn), then
 * drives on. Returns the (steer, throttle) to give.
 */
export function unstick(mem: DriveMemory, car: RoyaleVehicle, steer: number, throttle: number): [number, number] {
  if (mem.reverse > 0) {
    mem.reverse -= 1;
    return [mem.reverseSteer, -MOVE_MAX];
  }
  if (throttle > 0 && Math.abs(car.speed) < STUCK_SPEED) mem.stuck += 1;
  else mem.stuck = 0;
  if (mem.stuck >= STUCK_TICKS) {
    mem.stuck = 0;
    mem.reverse = REVERSE_TICKS;
    mem.reverseSteer = steer > 0 ? -MOVE_MAX : MOVE_MAX;
    mem.fails += 1;
    return [mem.reverseSteer, -MOVE_MAX];
  }
  return [steer, throttle];
}
