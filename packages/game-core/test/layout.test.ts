import { describe, expect, it } from "vitest";
import { EDGES, FALL_LANDING, FUEL_SPAWNS, NODES, type NodeId } from "../src/arena";
import {
  ARENA_LAYOUT,
  ARENA_SURFACES_MILLI,
  blockedAtMilli,
  clampToBoundsMilli,
  distanceToNearestPath,
  distanceToSegmentXZ,
  edgePairs,
  insideRect,
  isVoidMilli,
  rampCoords,
  rampHeightAt,
  supportHeightMilli,
  surfaceHeightsAt,
  surfaceHeightsMilli,
  walkableHeightAt,
  walkableHeightMilli,
  type Vec3,
} from "../src/layout";

const HEIGHT_TOLERANCE = 0.02;
/** A ramp's low end starts at a pocket node, so centre-lane agents brush its first few cm. */
const MAX_STEP = 0.25;
/** Room an agent needs beside a prop (body radius plus a little air). */
const AGENT_CLEARANCE = 0.6;
const SAMPLE_SPACING = 0.1;

function samples(from: Vec3, to: Vec3): Vec3[] {
  const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  const count = Math.max(1, Math.ceil(length / SAMPLE_SPACING));
  const points: Vec3[] = [];
  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    points.push({
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t,
      z: from.z + (to.z - from.z) * t,
    });
  }
  return points;
}

const node = (id: NodeId): Vec3 => ({ x: NODES[id].x, y: NODES[id].y, z: NODES[id].z });

describe("arena layout", () => {
  it("lists every graph edge exactly once as a path", () => {
    const expected = new Set<string>();
    for (const a of Object.keys(EDGES) as NodeId[]) for (const b of EDGES[a]) expected.add([a, b].sort().join("|"));
    const actual = ARENA_LAYOUT.paths.map((path) => [path.a, path.b].sort().join("|"));
    expect(new Set(actual).size).toBe(actual.length);
    expect(new Set(actual)).toEqual(expected);
    expect(edgePairs()).toHaveLength(expected.size);
  });

  it("puts every point of every edge on a walkable surface at the right height", () => {
    for (const path of ARENA_LAYOUT.paths) {
      for (const p of samples(path.from, path.to)) {
        const heights = surfaceHeightsAt(p.x, p.z);
        const supported = heights.some((h) => Math.abs(h - p.y) <= HEIGHT_TOLERANCE);
        expect(supported, `${path.id} at (${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)}) heights ${heights.join(",")}`).toBe(true);
      }
    }
  });

  it("never runs an edge through solid geometry", () => {
    for (const path of ARENA_LAYOUT.paths) {
      for (const p of samples(path.from, path.to)) {
        for (const slab of ARENA_LAYOUT.slabs) {
          // Strict interior only: agents may walk along a slab's boundary.
          if (!insideRect(slab, p.x, p.z, -0.01)) continue;
          const clear = p.y >= slab.top - HEIGHT_TOLERANCE || p.y <= slab.bottom;
          expect(clear, `${path.id} passes through ${slab.id} at (${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)})`).toBe(true);
        }
        for (const ramp of ARENA_LAYOUT.ramps) {
          if (path.kind === "ramp" && (path.a === ramp.low || path.b === ramp.low) && (path.a === ramp.high || path.b === ramp.high)) continue;
          const h = rampHeightAt(ramp, p.x, p.z, -0.01);
          if (h === null) continue;
          const clear = p.y >= h - MAX_STEP || p.y <= h - ramp.thickness;
          expect(clear, `${path.id} passes through ${ramp.id} at (${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)}), ramp ${h.toFixed(2)}`).toBe(true);
        }
      }
    }
  });

  it("builds one ramp per height change, from the ground node up to the upper node", () => {
    const changes = ARENA_LAYOUT.paths.filter((path) => path.from.y !== path.to.y);
    expect(ARENA_LAYOUT.ramps).toHaveLength(changes.length);
    expect(changes.every((path) => path.kind === "ramp")).toBe(true);
    for (const ramp of ARENA_LAYOUT.ramps) {
      expect(NODES[ramp.low].upper).toBe(false);
      expect(NODES[ramp.high].upper).toBe(true);
      expect(rampHeightAt(ramp, ramp.from.x, ramp.from.z)).toBeCloseTo(ARENA_LAYOUT.groundY);
      expect(rampHeightAt(ramp, ramp.to.x, ramp.to.z)).toBeCloseTo(ARENA_LAYOUT.upperY);
      expect(rampCoords(ramp, ramp.to.x, ramp.to.z).t).toBeCloseTo(1);
    }
    expect(ARENA_LAYOUT.ramps.map((ramp) => [ramp.low, ramp.high])).toEqual(
      expect.arrayContaining([
        ["aPocket", "aUpper"],
        ["bPocket", "bUpper"],
      ]),
    );
  });

  it("keeps rockets, pads and spawns where the sim expects them", () => {
    const [a, b] = ARENA_LAYOUT.bases;
    expect(a.pad).toMatchObject(node("aBase"));
    expect(b.pad).toMatchObject(node("bBase"));
    for (const base of ARENA_LAYOUT.bases) {
      const { rocket } = base;
      expect(distanceToNearestPath(rocket.x, rocket.z)).toBeGreaterThanOrEqual(rocket.radius + AGENT_CLEARANCE);
      const wing = ARENA_LAYOUT.slabs.find((slab) => slab.id === base.wingId);
      expect(wing).toBeDefined();
      expect(insideRect(wing!, rocket.x, rocket.z, -rocket.radius)).toBe(true);
      // Rocket and pad don't overlap.
      expect(Math.hypot(rocket.x - base.pad.x, rocket.z - base.pad.z)).toBeGreaterThan(rocket.radius + base.pad.radius);
    }
    expect(ARENA_LAYOUT.fuelSpawns.map((spawn) => spawn.node)).toEqual(FUEL_SPAWNS);
    for (const spawn of ARENA_LAYOUT.fuelSpawns) expect(spawn.position).toEqual(node(spawn.node));
  });

  it("describes a fall for every fall landing, through the gap", () => {
    expect(ARENA_LAYOUT.falls.map((fall) => [fall.from, fall.to])).toEqual(
      (Object.keys(FALL_LANDING) as NodeId[]).map((from) => [from, FALL_LANDING[from]]),
    );
    const gap = ARENA_LAYOUT.fallZones[0]!;
    for (const fall of ARENA_LAYOUT.falls) {
      expect(insideRect(gap, fall.pit.x, fall.pit.z)).toBe(true);
      // Walk to the edge across the upper surface...
      for (const p of samples(node(fall.from), fall.edge)) {
        expect(surfaceHeightsAt(p.x, p.z).some((h) => Math.abs(h - p.y) <= HEIGHT_TOLERANCE), `${fall.from} to edge`).toBe(true);
      }
      // ...then drop through open air: nothing walkable anywhere under the drop line.
      for (const p of samples(fall.edge, fall.pit).slice(1)) {
        expect(surfaceHeightsAt(p.x, p.z), `${fall.from} drop at (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`).toEqual([]);
      }
    }
  });

  it("keeps the fall zones free of floor except where a ramp bridges them", () => {
    for (const zone of ARENA_LAYOUT.fallZones) {
      for (const slab of ARENA_LAYOUT.slabs) {
        const overlapX = Math.min(zone.maxX, slab.maxX) - Math.max(zone.minX, slab.minX);
        const overlapZ = Math.min(zone.maxZ, slab.maxZ) - Math.max(zone.minZ, slab.minZ);
        expect(overlapX > 0.001 && overlapZ > 0.001, `${slab.id} overlaps ${zone.id}`).toBe(false);
      }
    }
  });

  it("places decor on a surface and clear of every path, ramp and rocket", () => {
    expect(ARENA_LAYOUT.decor.length).toBeGreaterThanOrEqual(8);
    const ids = new Set<string>();
    for (const anchor of ARENA_LAYOUT.decor) {
      expect(ids.has(anchor.id)).toBe(false);
      ids.add(anchor.id);
      const { x, y, z } = anchor.position;
      expect(walkableHeightAt(x, z, y), anchor.id).toBeCloseTo(y);
      expect(distanceToNearestPath(x, z), anchor.id).toBeGreaterThanOrEqual(anchor.radius + AGENT_CLEARANCE);
      for (const ramp of ARENA_LAYOUT.ramps) {
        expect(rampHeightAt(ramp, x, z, anchor.radius), `${anchor.id} on ${ramp.id}`).toBeNull();
      }
      for (const base of ARENA_LAYOUT.bases) {
        const gap = Math.hypot(x - base.rocket.x, z - base.rocket.z);
        expect(gap, `${anchor.id} vs rocket ${base.team}`).toBeGreaterThan(anchor.radius + base.rocket.radius);
        const padGap = Math.hypot(x - base.pad.x, z - base.pad.z);
        expect(padGap, `${anchor.id} vs pad ${base.team}`).toBeGreaterThan(anchor.radius + base.pad.radius);
      }
      for (const zone of ARENA_LAYOUT.fallZones) expect(insideRect(zone, x, z, anchor.radius)).toBe(false);
    }
    // Anchors don't overlap each other.
    const list = ARENA_LAYOUT.decor;
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = list[i]!;
        const b = list[j]!;
        const gap = Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z);
        expect(gap, `${a.id} vs ${b.id}`).toBeGreaterThan(a.radius + b.radius);
      }
    }
  });

  it("is mirror-symmetric about the centre, like the node graph", () => {
    const cx = ARENA_LAYOUT.center.x;
    for (const slab of ARENA_LAYOUT.slabs) {
      const mirrored = ARENA_LAYOUT.slabs.find(
        (other) =>
          Math.abs(other.minX - (2 * cx - slab.maxX)) < 1e-6 &&
          Math.abs(other.maxX - (2 * cx - slab.minX)) < 1e-6 &&
          other.minZ === slab.minZ &&
          other.maxZ === slab.maxZ &&
          other.top === slab.top,
      );
      expect(mirrored, slab.id).toBeDefined();
    }
  });

  it("bounds contain every slab, rocket and path", () => {
    const { min, max } = ARENA_LAYOUT.bounds;
    for (const slab of ARENA_LAYOUT.slabs) {
      expect(slab.minX).toBeGreaterThanOrEqual(min.x);
      expect(slab.maxX).toBeLessThanOrEqual(max.x);
      expect(slab.minZ).toBeGreaterThanOrEqual(min.z);
      expect(slab.maxZ).toBeLessThanOrEqual(max.z);
    }
    for (const base of ARENA_LAYOUT.bases) expect(base.rocket.y + base.rocket.height).toBeLessThanOrEqual(max.y);
  });

  it("measures distance to a segment", () => {
    const segment = { from: { x: 0, y: 0, z: 0 }, to: { x: 10, y: 0, z: 0 } };
    expect(distanceToSegmentXZ(segment, 5, 3)).toBeCloseTo(3);
    expect(distanceToSegmentXZ(segment, -4, 3)).toBeCloseTo(5);
    expect(walkableHeightAt(NODES.midHigh.x, NODES.midHigh.z, 3)).toBeCloseTo(NODES.midHigh.y);
    expect(walkableHeightAt(-50, -50)).toBeNull();
  });
});

describe("integer surfaces (manual movement)", () => {
  const S = ARENA_SURFACES_MILLI;
  /** Every 37 mm-ish grid point over the bounds and a margin, at odd offsets so few land on an edge. */
  function* grid(step: number): Generator<[number, number]> {
    for (let x = S.bounds.minX - 1013; x <= S.bounds.maxX + 1013; x += step) {
      for (let z = S.bounds.minZ - 1013; z <= S.bounds.maxZ + 1013; z += step) yield [x, z];
    }
  }

  it("keeps the layout's slabs, ramps and bounds in whole millimetres", () => {
    expect(S.bounds).toEqual({ minX: 500, maxX: 39500, minZ: 3500, maxZ: 23500 });
    expect([S.groundY, S.upperY]).toEqual([0, 3200]);
    expect(S.slabs.map((slab) => slab.id)).toEqual(ARENA_LAYOUT.slabs.map((slab) => slab.id));
    for (const [i, slab] of S.slabs.entries()) {
      const float = ARENA_LAYOUT.slabs[i]!;
      expect([slab.minX, slab.maxX, slab.minZ, slab.maxZ, slab.top, slab.bottom]).toEqual(
        [float.minX, float.maxX, float.minZ, float.maxZ, float.top, float.bottom].map((v) => Math.round(v * 1000)),
      );
    }
    for (const ramp of S.ramps) {
      expect(ramp.exact).toBe(true);
      for (const v of [ramp.fromX, ramp.fromY, ramp.fromZ, ramp.toX, ramp.toY, ramp.toZ, ramp.span, ramp.lateral2]) expect(Number.isInteger(v)).toBe(true);
    }
    for (const value of Object.values(S.bounds)) expect(Number.isInteger(value)).toBe(true);
  });

  it("agrees with the float helpers on a grid of sample points (within 1 mm)", () => {
    let checked = 0;
    let surfaces = 0;
    for (const [x, z] of grid(97)) {
      const floats = surfaceHeightsAt(x / 1000, z / 1000).map((h) => h * 1000);
      const ints = surfaceHeightsMilli(x, z);
      expect(ints.length, `heights at (${x}, ${z})`).toBe(floats.length);
      for (const [i, h] of ints.entries()) expect(Math.abs(h - floats[i]!), `(${x}, ${z})`).toBeLessThanOrEqual(1);
      expect(isVoidMilli(x, z)).toBe(floats.length === 0);
      for (const nearY of [0, 1600, 3200]) {
        const float = walkableHeightAt(x / 1000, z / 1000, nearY / 1000);
        const int = walkableHeightMilli(x, z, nearY);
        if (float === null) expect(int).toBeNull();
        else expect(Math.abs(int! - float * 1000)).toBeLessThanOrEqual(1);
      }
      for (const h of ints) expect(Number.isInteger(h)).toBe(true);
      checked += 1;
      if (ints.length > 0) surfaces += 1;
    }
    expect(checked).toBeGreaterThan(50_000);
    expect(surfaces).toBeGreaterThan(checked / 3);
  });

  it("finds the yard, the deck, the ramps and the void where the layout puts them", () => {
    expect(walkableHeightMilli(4000, 14000, 0)).toBe(0); // aBase
    expect(walkableHeightMilli(20000, 22000, 3200)).toBe(3200); // midHigh on the deck
    expect(walkableHeightMilli(12000, 18000, 1600)).toBe(1600); // halfway up team 0's ramp
    expect(isVoidMilli(20000, 18500)).toBe(true); // the gap
    expect(isVoidMilli(20000, 20499)).toBe(true); // just off the deck's front edge
    expect(isVoidMilli(20000, 20500)).toBe(false); // on it
    expect(isVoidMilli(4000, 22000)).toBe(true); // behind team 0's wing
    expect(isVoidMilli(4000, 20000)).toBe(false); // on the wing
    // Support: what the feet stand on, never a surface out of reach above them.
    expect(supportHeightMilli(20000, 22000, 3400)).toBe(3200);
    expect(supportHeightMilli(20000, 22000, 3000)).toBeNull();
    expect(supportHeightMilli(10200, 14300, 200)).toBeGreaterThan(0); // the ramp's foot over the yard
    // The ramp's side blocks a yard walker, its low foot doesn't; the deck blocks a body in the gap below it.
    expect(blockedAtMilli(11000, 16000, 0, 200, 1600)).toBe(true);
    expect(blockedAtMilli(10100, 14100, 0, 200, 1600)).toBe(false);
    expect(blockedAtMilli(20000, 21000, 2000, 200, 1600)).toBe(true);
    expect(blockedAtMilli(20000, 21000, 3100, 200, 1600)).toBe(false);
    expect(blockedAtMilli(4000, 14000, 0, 200, 1600)).toBe(false);
    expect(clampToBoundsMilli(-5000, 99999)).toEqual({ x: 500, z: 23500 });
    expect(clampToBoundsMilli(20000, 14000)).toEqual({ x: 20000, z: 14000 });
  });

  it("never uses float trig", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("../src/layout.ts", import.meta.url), "utf8");
    const integer = source.slice(source.indexOf("integer surfaces (for the sim)"));
    expect(integer.length).toBeGreaterThan(1000);
    expect(integer).not.toMatch(/Math\.(sin|cos|tan|atan2?|hypot|pow|exp|log|sqrt)\b/);
  });
});
