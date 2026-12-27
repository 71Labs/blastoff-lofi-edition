/**
 * Chapter 1 on foot: a body walks the island at the campaign's 60 Hz by scripted
 * input, following the roads (road-route.ts: the road graph, a route, the stick toward the
 * next point), from the start on Thaw Cove to every district. Each walk must arrive within its
 * time budget without getting stuck, and the body must never end a tick inside a solid. The
 * crossing times, walking and sprinting, are printed (beach to Launch Plaza is the long one).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { campaign as C, openWorld as OW } from "../src";
import { type RoadGraph, buildRoadGraph, roadRoute, steerStick } from "./road-route";

const M = 1000;
const W = C.buildChapter1();
const world = W.world;
const rules = world.rules;
const HZ = rules.tickHz;
/** A waypoint counts as reached this near (mm); the walk's end this near. */
const WAYPOINT_MILLI = 2500;
const ARRIVE_MILLI = 1500;
/** Stuck: the distance left along the route hasn't shrunk by STUCK_MILLI over STUCK_SECONDS. */
const STUCK_MILLI = 1000;
const STUCK_SECONDS = 4;

const runSpeed = rules.runMilliPerSecond;
const sprintSpeed = (rules.runMilliPerSecond * rules.sprintPermille) / 1000;

let graph: RoadGraph;

/** Where a walk to a district ends: its beacon, else the road point nearest its centre (in the district), else the clear spot nearest its centre. */
function arrival(d: C.District): C.Point {
  const beacon = W.spawns.beacons.find((b) => b.district === d.id);
  if (beacon) return { x: beacon.x, z: beacon.z };
  let best: C.Point | null = null;
  let bestD = d.radius;
  for (let i = 0; i < graph.xs.length; i += 1) {
    const dist = Math.hypot(graph.xs[i]! - d.centre.x, graph.zs[i]! - d.centre.z);
    if (dist < bestD) {
      bestD = dist;
      best = { x: graph.xs[i]!, z: graph.zs[i]! };
    }
  }
  if (best) return best;
  const spot = C.clearSpot(world, d.centre.x, d.centre.z);
  if (!spot) throw new Error(`no clear spot near ${d.id}`);
  return spot;
}

function pathLength(route: readonly C.Point[]): number {
  let total = 0;
  for (let i = 1; i < route.length; i += 1) total += Math.hypot(route[i]!.x - route[i - 1]!.x, route[i]!.z - route[i - 1]!.z);
  return total;
}

interface Walk {
  route: C.Point[];
  length: number;
  ticks: number;
  arrived: boolean;
  stuck: { x: number; z: number; tick: number } | null;
  inSolid: number;
  body: OW.Body;
}

/** A walk's time budget: the route at 70% of the pace, plus 10 s (corners, slopes, wading). */
function budgetFor(length: number, speed: number): number {
  return length / speed / 0.7 + 10;
}

/** Walks the route from `from` to `to` (sprinting, and jumping every `jumpEvery` ticks when given). */
function walk(from: C.Point, to: C.Point, sprint: boolean, jumpEvery = 0, body: OW.Body = OW.spawnBody(world, from.x, from.z)): Walk {
  const route = roadRoute(world, graph, from, to);
  if (!route) throw new Error(`no route from (${from.x}, ${from.z}) to (${to.x}, ${to.z})`);
  const budgetSeconds = budgetFor(pathLength(route), sprint ? sprintSpeed : runSpeed) + 5;
  // What's left of the route after waypoint i: from i to the end.
  const tail = new Float64Array(route.length);
  for (let i = route.length - 2; i >= 0; i -= 1) tail[i] = tail[i + 1]! + Math.hypot(route[i + 1]!.x - route[i]!.x, route[i + 1]!.z - route[i]!.z);
  let next = 1;
  let best = Number.POSITIVE_INFINITY;
  let bestTick = 0;
  let inSolid = 0;
  const budget = Math.ceil(budgetSeconds * HZ);
  for (let tick = 0; tick < budget; tick += 1) {
    while (next < route.length - 1 && Math.hypot(route[next]!.x - body.x, route[next]!.z - body.z) < WAYPOINT_MILLI) next += 1;
    const target = route[next]!;
    const left = Math.hypot(target.x - body.x, target.z - body.z) + tail[next]!;
    if (next === route.length - 1 && Math.hypot(target.x - body.x, target.z - body.z) < ARRIVE_MILLI) {
      return { route, length: pathLength(route), ticks: tick, arrived: true, stuck: null, inSolid, body };
    }
    if (left < best - STUCK_MILLI) {
      best = left;
      bestTick = tick;
    } else if (tick - bestTick > STUCK_SECONDS * HZ) {
      return { route, length: pathLength(route), ticks: tick, arrived: false, stuck: { x: body.x, z: body.z, tick }, inSolid, body };
    }
    const jump = jumpEvery > 0 && tick % jumpEvery === jumpEvery - 1;
    OW.moveBody(world, body, { ...steerStick(body.x, body.z, target, rules.stickMax), sprint, jump }, rules);
    if (OW.blocked(world.colliders, body.x, body.z, rules.bodyRadiusMilli - 1, body.y, body.y + rules.bodyHeightMilli)) inSolid += 1;
  }
  return { route, length: pathLength(route), ticks: budget, arrived: false, stuck: null, inSolid, body };
}

const start = { x: W.spawns.start.x, z: W.spawns.start.z };

describe("chapter 1 on foot", () => {
  beforeAll(() => {
    graph = buildRoadGraph(world, W.roads);
  });

  it("links every road into one network", () => {
    const seen = new Uint8Array(graph.xs.length);
    const stack = [0];
    seen[0] = 1;
    while (stack.length) {
      const u = stack.pop()!;
      const l = graph.links[u]!;
      for (let k = 0; k < l.length; k += 2) {
        const v = l[k]!;
        if (!seen[v]) {
          seen[v] = 1;
          stack.push(v);
        }
      }
    }
    const roads = new Set<number>();
    for (let i = 0; i < seen.length; i += 1) if (!seen[i]) roads.add(graph.road[i]!);
    expect([...roads].map((r) => W.roads[r]!.id)).toEqual([]);
  });

  it("finds a clear spot to arrive at in every district", () => {
    for (const d of W.districts) {
      const p = arrival(d);
      expect(C.standable(world, p.x, p.z), d.id).toBe(true);
      expect(Math.hypot(p.x - d.centre.x, p.z - d.centre.z), d.id).toBeLessThan(d.radius);
    }
  });

  const times: Record<string, { walk: number; sprint: number; metres: number }> = {};

  it("walks and sprints from the start to every district by the roads, never stuck, never inside a solid", () => {
    for (const d of W.districts) {
      const to = arrival(d);
      for (const sprint of [false, true]) {
        const speed = sprint ? sprintSpeed : runSpeed;
        const w = walk(start, to, sprint);
        const where = `${d.id} ${sprint ? "sprint" : "walk"} (${Math.round(w.length / M)} m)`;
        expect(w.stuck, `${where}: stuck`).toBeNull();
        expect(w.arrived, `${where}: arrived (${w.ticks} ticks, at ${w.body.x}, ${w.body.z})`).toBe(true);
        expect(w.inSolid, `${where}: ticks inside a solid`).toBe(0);
        expect(w.ticks / HZ, `${where}: within the route's pace`).toBeLessThan(budgetFor(w.length, speed));
        times[d.id] ??= { walk: 0, sprint: 0, metres: Math.round(w.length / M) };
        times[d.id]![sprint ? "sprint" : "walk"] = Math.round((w.ticks / HZ) * 10) / 10;
      }
    }
    console.info("chapter 1 on foot from the start (s, m):", times);
  });

  it("tours the districts in turn (walking; then sprinting with a jump every 1.5 s), the same way every time", () => {
    const order: C.Ch1DistrictId[] = ["motor-pool", "lighthouse", "launch-plaza", "pump-station", "signal-hill", "crew-quarters", "container-yard", "crash-beach"];
    let h = 0x811c9dc5;
    const mix = (v: number): void => {
      h = Math.imul(h ^ (v | 0), 0x01000193) >>> 0;
    };
    for (const [sprint, jumpEvery] of [
      [false, 0],
      [true, 90],
    ] as const) {
      const body = OW.spawnBody(world, start.x, start.z);
      let total = 0;
      for (const id of order) {
        const to = arrival(C.ch1District(id));
        const w = walk({ x: body.x, z: body.z }, to, sprint, jumpEvery, body);
        const where = `tour to ${id} ${sprint ? "sprinting, jumping" : "walking"} (${Math.round(w.length / M)} m)`;
        expect(w.stuck, `${where}: stuck`).toBeNull();
        expect(w.arrived, `${where}: arrived (at ${body.x}, ${body.z})`).toBe(true);
        expect(w.inSolid, `${where}: ticks inside a solid`).toBe(0);
        total += w.ticks;
        mix(w.ticks);
        mix(body.x);
        mix(body.y);
        mix(body.z);
      }
      console.info(`chapter 1 tour of the districts ${sprint ? "sprinting" : "walking"}: ${Math.round(total / HZ)} s`);
    }
    // A short regression pin of both tours (each leg's ticks and where it ended). Re-pin it when
    // the world, the rules or the route helper change on purpose.
    expect(h.toString(16).padStart(8, "0")).toBe("e25cfd68");
  });

  it("crosses from Thaw Cove to Launch Plaza by road (about 840 m) in under 4 minutes walking, faster sprinting", () => {
    const t = times["launch-plaza"]!;
    expect(t.walk).toBeGreaterThan(90);
    expect(t.walk).toBeLessThan(240);
    expect(t.sprint).toBeLessThan(t.walk);
  });
});
