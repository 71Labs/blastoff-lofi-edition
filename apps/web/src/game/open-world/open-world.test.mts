import { campaign } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { BenchRecorder, buildFlythrough, groundAt, parseAt, percentile, viewDirection } from "./flight";
import { blockedCells, scatterPlants } from "./foliage-scatter";
import { buildGreybox } from "./greybox";
import { islandStructure } from "./building-order";
import { G, ROAD_STEP, buildSurface } from "./terrain-surface";

const ch = campaign.buildChapter1();
const field = ch.world.field;
const surface = buildSurface(field, ch.roads);
const width = field.cellsX + 1;
const vertexAt = (x: number, z: number) => Math.round((z - field.originZMilli / 1000) / 2) * width + Math.round((x - field.originXMilli / 1000) / 2);

describe("open world ground", () => {
  it("has a texel per field vertex, concrete flagged, normals pointing up", () => {
    expect(surface.width * surface.height).toBe(field.heights.length);
    expect(surface.albedo.length).toBe(field.heights.length * 4);
    for (let v = 0; v < field.ground.length; v += 997) {
      expect(surface.mask[v * 4 + 1]).toBe(field.ground[v] === G.concrete ? 255 : 0);
      const nx = (surface.info[v * 4]! - 127.5) / 127.5;
      const nz = (surface.info[v * 4 + 1]! - 127.5) / 127.5;
      expect(nx * nx + nz * nz).toBeLessThanOrEqual(1.01);
    }
  });

  it("encodes the distance to a paved road's centreline (0 on it, sign flips across it)", () => {
    const road = ch.roads.find((r) => r.surface === "asphalt")!;
    // A quarter of the way along, clear of the junctions.
    const i = Math.floor(road.xs.length / 4);
    const x = road.xs[i]! / 1000;
    const z = road.zs[i]! / 1000;
    const dx = road.xs[i + 1]! - road.xs[i]!;
    const dz = road.zs[i + 1]! - road.zs[i]!;
    const len = Math.hypot(dx, dz);
    const side = (k: number) => surface.roads.paved[vertexAt(x + (-dz / len) * k, z + (dx / len) * k)]!;
    expect(Math.abs(surface.roads.paved[vertexAt(x, z)]!)).toBeLessThan(1.5);
    expect(Math.sign(side(3))).toBe(-Math.sign(side(-3)));
    expect(Math.abs(side(3))).toBeGreaterThan(1.5);
    // Far from any paved road: the channel's far end, and the signed copy on its positive end.
    expect(surface.info[vertexAt(-400, 300) * 4 + 2]).toBe(255);
    expect(surface.mask[vertexAt(-400, 300) * 4 + 2]).toBe(255);
    // Either side of the road the unsigned channel grows the same way (no false zero between).
    const u = (k: number) => surface.info[vertexAt(x + (-dz / len) * k, z + (dx / len) * k) * 4 + 2]!;
    expect(u(8)).toBeGreaterThan(u(4));
    expect(u(-8)).toBeGreaterThan(u(-4));
    expect(127 * ROAD_STEP).toBeCloseTo(6.35);
    // A dirt road's distance is in the mask; the paved channel doesn't see it.
    const track = ch.roads.find((r) => r.surface === "dirt")!;
    const j = Math.floor(track.xs.length / 2);
    const v = vertexAt(track.xs[j]! / 1000, track.zs[j]! / 1000);
    expect(Math.abs(surface.roads.dirt[v]!)).toBeLessThan(1.5);
    expect(surface.mask[v * 4]!).toBeLessThan(30);
    expect(Math.abs(surface.mask[v * 4 + 3]! - 128)).toBeLessThan(30);
  });
});

describe("open world plants", () => {
  const plants = scatterPlants(ch, surface);

  it("grows pines, firs and bushes, the same every time", () => {
    const count = (k: string) => plants.filter((p) => p.kind === k).length;
    expect(count("pine")).toBeGreaterThan(300);
    expect(count("fir")).toBeGreaterThan(300);
    expect(count("bush")).toBeGreaterThan(300);
    expect(plants.length).toBeLessThan(8000);
    expect(scatterPlants(ch, surface)).toEqual(plants);
  });

  it("keeps off the water, the roads, steep rock and every structure", () => {
    const blocked = blockedCells(ch, 0);
    for (const p of plants) {
      expect(p.y).toBeGreaterThan(ch.world.waterMilli / 1000 + 0.5);
      const v = vertexAt(p.x, p.z);
      expect(surface.roads.edge[v]!).toBeGreaterThan(1);
      expect([G.asphalt, G.dirtRoad, G.concrete, G.rock, G.seabed]).not.toContain(field.ground[v]);
      const cx = Math.floor((p.x - field.originXMilli / 1000) / 2);
      const cz = Math.floor((p.z - field.originZMilli / 1000) / 2);
      expect(blocked[cz * field.cellsX + cx]).toBe(0);
    }
    // Pines by the sea, firs inland.
    const coast = (p: { x: number; z: number }) => ch.coast[vertexAt(p.x, p.z)]! / 1000;
    for (const p of plants) if (p.kind === "pine") expect(coast(p)).toBeLessThanOrEqual(61);
    for (const p of plants) if (p.kind === "fir") expect(coast(p)).toBeGreaterThanOrEqual(34);
  });
});

describe("open world structures", () => {
  it("draws every island-kind structure through the island's models or the greybox, and every block as greybox", () => {
    const blocks = ch.structures.filter((s) => s.kind === "block");
    expect(blocks.length).toBeGreaterThan(40);
    for (const s of ch.structures) {
      const r = islandStructure(s);
      if (s.kind === "block") expect(r).toBeNull();
      else expect(r).toMatchObject({ kind: s.kind, x: s.x, y: s.y, facing: s.facing });
    }
    const g = buildGreybox(ch);
    const tris = (x: { index: { count: number } | null }) => x.index!.count / 3;
    expect(tris(g.matte)).toBeGreaterThan(2000);
    expect(tris(g.metal)).toBeGreaterThan(2000);
    expect(tris(g.glow)).toBeGreaterThan(10);
    // A few draw calls' worth, not a forest of meshes: and light enough for every tier.
    expect(tris(g.matte) + tris(g.metal) + tris(g.glow)).toBeLessThan(60_000);
    for (const geometry of [g.matte, g.metal, g.glow]) {
      expect((geometry.getAttribute("position").array as Float32Array).every(Number.isFinite)).toBe(true);
    }
    // The rocket stands about 100 m tall on the headland.
    const rocket = ch.structures.find((s) => s.kind === "rocket")!;
    expect((rocket.y + rocket.h) / 1000).toBeGreaterThan(95);
  });
});

describe("open world camera and bench", () => {
  it("reads ?at= and points yaw 0 north, 90 east", () => {
    expect(parseAt("10,20,-30,90")).toEqual({ x: 10, y: 20, z: -30, yaw: 90, pitch: -12 });
    expect(parseAt("1,2,3,4,5")?.pitch).toBe(5);
    expect(parseAt("1,2,3")).toBeNull();
    expect(parseAt("a,2,3,4")).toBeNull();
    const north = viewDirection(0, 0);
    expect(north[2]).toBeCloseTo(-1);
    expect(viewDirection(90, 0)[0]).toBeCloseTo(1);
  });

  it("flies through all eight districts in about a minute, never into the ground", () => {
    const flight = buildFlythrough(ch);
    expect(flight.duration).toBeGreaterThan(50);
    expect(flight.duration).toBeLessThan(80);
    expect(new Set(flight.districts)).toEqual(new Set(ch.districts.map((d) => d.id)));
    const nearest = new Map<string, number>();
    for (let t = 0; t <= flight.duration; t += 0.1) {
      const p = flight.sample(t);
      expect(p.y - groundAt(field, p.x, p.z)).toBeGreaterThan(9);
      for (const d of ch.districts) {
        const dist = Math.hypot(p.x - d.centre.x / 1000, p.z - d.centre.z / 1000);
        nearest.set(d.id, Math.min(nearest.get(d.id) ?? Infinity, dist));
      }
    }
    for (const [id, dist] of nearest) expect(dist, id).toBeLessThan(25);
    // It opens high over the island.
    expect(flight.sample(0).y).toBeGreaterThan(250);
  });

  it("summarises frames: percentiles and worst cases", () => {
    expect(percentile([5, 1, 4, 2, 3], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 100], 95)).toBe(100);
    const r = new BenchRecorder();
    r.frame(16, 10, 1000, [0, 0, 0]);
    r.frame(20, 30, 5000, [1, 2, 3]);
    r.frame(17, 20, 2000, [0, 0, 0]);
    const out = r.result("medium", 1, { count: 2, ms: 120 });
    expect(out).toMatchObject({ frames: 3, p50: 17, maxCalls: 30, maxTris: 5000, maxTrisAt: [1, 2, 3], longTasks: 2, longTaskMs: 120 });
  });
});
