/**
 * Chapter 1, "The Silent Beacon": the open world built from its control data
 * (src/campaign). The world is pinned by its hash; the build is timed; and the layout is
 * checked: the start and the beacons stand on land, the district pads are flat, the roads keep
 * their grades and their corridors clear, no two solids overlap, every structure stands on the
 * island over the water, the rocket tops the map and the coast stays inside ±480 m.
 */
import { describe, expect, it } from "vitest";
import { campaign as C, openWorld as OW } from "../src";

const M = 1000;
const W = C.buildChapter1();
const world = W.world;
const field = world.field;

/** Whether two colliders' areas share any point (touching counts). */
function areasOverlap(a: OW.Solid, b: OW.Solid): boolean {
  const asArea = (s: OW.Solid): OW.Area => (s.round === 1 ? OW.circleArea(s.x, s.z, s.radius) : OW.rectArea(s.minX, s.maxX, s.minZ, s.maxZ));
  return C.areasMeet(asArea(a), asArea(b), 0);
}

/** What a solid is: its structure, or the object (door, crate, barrel) it belongs to. */
function solidName(i: number): string {
  const tag = world.colliders.solids[i]!.tag;
  if (tag >= C.OBJECT_TAG) {
    const o = W.objects.owners[tag - C.OBJECT_TAG]!;
    return (o.kind === "door" ? W.objects.doors : o.kind === "crate" ? W.objects.crates : W.objects.barrels)[o.index]!.id;
  }
  return W.structures[tag]!.id;
}

describe("chapter 1 world: build", () => {
  it("is memoized, and rebuilds to the same world", () => {
    expect(C.buildChapter1()).toBe(W);
    const again = C.buildChapter1World();
    expect(again.hash).toBe(W.hash);
    expect(again.structures.length).toBe(W.structures.length);
  });

  it("pins the world hash (heights, ground and colliders; change it only on purpose, with CH1_WORLD_VERSION)", () => {
    expect(W.version).toBe("campaign-ch1-world-v5");
    expect(C.openWorldHash(world)).toBe(W.hash);
    expect(W.hash).toBe("019b306a");
  });

  it("is a 1024 m field of 2 m cells round the origin at 60 Hz", () => {
    expect(field.cellMilli).toBe(2 * M);
    expect(field.cellsX).toBe(512);
    expect(field.cellsZ).toBe(512);
    expect(field.originXMilli).toBe(-512 * M);
    expect(field.originZMilli).toBe(-512 * M);
    expect(world.waterMilli).toBe(0);
    expect(world.rules.tickHz).toBe(60);
  });

  it("places every structure the chapter authors, 150 to 300 of them", () => {
    expect(W.skipped.map((s) => `${s.def.block ?? s.def.kind} (${s.def.x}, ${s.def.z}): ${s.reason}`)).toEqual([]);
    expect(W.structures.length).toBe(C.ch1StructureDefs().length);
    expect(W.structures.length).toBeGreaterThanOrEqual(150);
    expect(W.structures.length).toBeLessThanOrEqual(300);
    for (const d of W.districts) expect(W.structures.filter((s) => s.district === d.id).length, d.id).toBeGreaterThanOrEqual(7);
  });
});

describe("chapter 1 world: the island", () => {
  it("keeps the coast inside ±480 m", () => {
    const row = field.cellsX + 1;
    let maxAbs = 0;
    for (let iz = 0; iz <= field.cellsZ; iz += 1) {
      for (let ix = 0; ix <= field.cellsX; ix += 1) {
        if (field.heights[iz * row + ix]! <= world.waterMilli) continue;
        const x = field.originXMilli + ix * field.cellMilli;
        const z = field.originZMilli + iz * field.cellMilli;
        maxAbs = Math.max(maxAbs, Math.abs(x), Math.abs(z));
      }
    }
    expect(maxAbs).toBeLessThanOrEqual(480 * M);
    expect(maxAbs).toBeGreaterThanOrEqual(440 * M);
  });

  it("puts the start and every beacon and car spot on land, and the boats afloat", () => {
    const probe = { y: 0 };
    const cars = W.spawns.vehicles.filter((v) => v.kind !== "boat");
    for (const p of [W.spawns.start, ...W.spawns.beacons, ...cars]) {
      const y = OW.standY(world, p.x, p.z);
      expect(OW.footingFor(world, p.x, p.z, y, probe), p.id).toBe(OW.FOOTING.land);
      expect(y, p.id).toBeGreaterThan(world.waterMilli + 500);
    }
    for (const b of W.spawns.vehicles.filter((v) => v.kind === "boat")) {
      expect(world.waterMilli - OW.heightAt(world.field, b.x, b.z), b.id).toBeGreaterThanOrEqual(500);
    }
  });

  it("puts each beacon in its district", () => {
    expect(W.spawns.beacons.map((b) => b.district)).toEqual(["crash-beach", "motor-pool", "signal-hill", "crew-quarters", "pump-station", "launch-plaza"]);
    for (const b of W.spawns.beacons) {
      const d = W.districts.find((x) => x.id === b.district)!;
      expect(Math.hypot(b.x - d.centre.x, b.z - d.centre.z), b.id).toBeLessThanOrEqual(d.radius);
    }
  });

  it("flattens every district pad (slope at most 5%), the Rocket Dock sunk 4 m into the plaza", () => {
    const dock = C.CH1_ROCKET_DOCK;
    const inDock = (x: number, z: number): boolean => {
      const pad = 4 * M;
      if (x >= dock.minX - pad && x <= dock.maxX + pad && z >= dock.minZ - pad && z <= dock.maxZ + pad) return true;
      return dock.ramps.some((r) => Math.abs(x - r.a.x) <= r.halfWidth + pad && z >= Math.min(r.a.z, r.b.z) - pad && z <= Math.max(r.a.z, r.b.z) + pad);
    };
    for (const d of W.districts) {
      const pad = d.pad;
      let samples = 0;
      for (let x = -600 * M; x <= 600 * M; x += 2 * M) {
        for (let z = -600 * M; z <= 600 * M; z += 2 * M) {
          if (C.padWeight(pad, x, z) < 1000) continue;
          // A cell's corners all on the pad: a cell's diagonal in from a circle's rim, a cell in from a rectangle's sides.
          const inner = pad.shape === "circle" ? Math.hypot(x - pad.x, z - pad.z) <= pad.radius - 3 * M : x >= pad.minX + 2 * M && x <= pad.maxX - 2 * M && z >= pad.minZ + 2 * M && z <= pad.maxZ - 2 * M;
          if (!inner || inDock(x, z)) continue;
          samples += 1;
          expect(OW.slopeAt(field, x, z), `${d.id} (${x}, ${z})`).toBeLessThanOrEqual(50);
          expect(OW.heightAt(field, x, z), `${d.id} (${x}, ${z})`).toBe(pad.height);
        }
      }
      expect(samples, d.id).toBeGreaterThan(50);
    }
    // The dock's floor is flat at 21 m, 4 m under the plaza.
    for (let x = dock.minX + 2 * M; x <= dock.maxX - 2 * M; x += 2 * M) {
      for (let z = dock.minZ + 2 * M; z <= dock.maxZ - 2 * M; z += 2 * M) expect(OW.heightAt(field, x, z)).toBe(dock.floor);
    }
    expect(C.ch1District("launch-plaza").pad.height - dock.floor).toBe(4 * M);
  });

  it("walks down the Rocket Dock's ramps (no step on them over the open world's step-up)", () => {
    for (const r of C.CH1_ROCKET_DOCK.ramps) expect(OW.clearWalk(world, r.b.x, r.b.z, r.a.x, r.a.z), `${r.a.z}`).toBe(true);
  });

  it("has Signal Hill at about 60 m and the north cliffs 25-35 m over the sea", () => {
    const hill = C.ch1District("signal-hill");
    expect(OW.heightAt(field, hill.centre.x, hill.centre.z)).toBe(58 * M);
    // Walking north from the plateau to the sea, the ground 15 m back from the water is a cliff top.
    for (const x of [-300, -150, 150, 300]) {
      let shore = 0;
      for (let z = -250 * M; z >= -480 * M; z -= 1 * M) {
        if (OW.heightAt(field, x * M, z) <= world.waterMilli) {
          shore = z;
          break;
        }
      }
      expect(shore, `x ${x}`).toBeLessThan(-300 * M);
      const top = OW.heightAt(field, x * M, shore + 15 * M);
      expect(top, `x ${x}`).toBeGreaterThanOrEqual(20 * M);
      expect(top, `x ${x}`).toBeLessThanOrEqual(40 * M);
    }
  });
});

describe("chapter 1 world: roads", () => {
  it("lays the seven roads", () => {
    expect(W.roads.map((r) => r.id)).toEqual(["launch-avenue", "coast-road", "pipeline-road", "lighthouse-spur", "signal-hill-road", "pipeline-track", "beach-track"]);
    for (const r of W.roads) expect(r.lengthMilli, r.id).toBeGreaterThan(100 * M);
  });

  it("keeps each road's profile within its grade and over the water", () => {
    for (const r of W.roads) {
      for (let i = 1; i < r.ys.length; i += 1) {
        const run = r.ss[i]! - r.ss[i - 1]!;
        expect(Math.abs(r.ys[i]! - r.ys[i - 1]!), `${r.id} #${i}`).toBeLessThanOrEqual(Math.floor((run * r.maxGradePermille) / 1000));
        expect(r.ys[i]!, `${r.id} #${i}`).toBeGreaterThan(world.waterMilli + 500);
      }
    }
  });

  /** Per road, whether each sample is where another road meets or crosses it (within its corridor and 8 m). */
  const junction = new Map<string, boolean[]>(
    W.roads.map((r) => [
      r.id,
      Array.from(r.xs, (x, i) => {
        const z = r.zs[i]!;
        return W.roads.some((o) => o !== r && Array.from(o.xs).some((ox, j) => Math.hypot(ox - x, o.zs[j]! - z) <= o.halfWidthMilli + 8 * M));
      }),
    ]),
  );

  it("leaves the terrain along each road within its grade (over 8 m along it) and level across it, away from junctions", () => {
    let checked = 0;
    for (const r of W.roads) {
      const near = junction.get(r.id)!;
      for (let i = 1; i + 2 < r.xs.length; i += 1) {
        if (near[i] || near[i + 2]) continue;
        checked += 1;
        const run = r.ss[i + 2]! - r.ss[i]!;
        const rise = Math.abs(OW.heightAt(field, r.xs[i + 2]!, r.zs[i + 2]!) - OW.heightAt(field, r.xs[i]!, r.zs[i]!));
        // Bilinear over 2 m cells reads a few permille off the profile.
        expect((rise * 1000) / run, `${r.id} #${i}`).toBeLessThanOrEqual(r.maxGradePermille + 10);
        // Across (normal to the road at the sample): the corridor is flat 2.5 m either side.
        const tx = r.xs[i + 1]! - r.xs[i - 1]!;
        const tz = r.zs[i + 1]! - r.zs[i - 1]!;
        const len = Math.hypot(tx, tz);
        const nx = -tz / len;
        const nz = tx / len;
        const x = r.xs[i]!;
        const z = r.zs[i]!;
        const left = OW.heightAt(field, Math.round(x + nx * 2500), Math.round(z + nz * 2500));
        const right = OW.heightAt(field, Math.round(x - nx * 2500), Math.round(z - nz * 2500));
        expect(Math.abs(left - right), `${r.id} #${i} across`).toBeLessThanOrEqual(150);
      }
    }
    expect(checked).toBeGreaterThan(700);
  });

  it("meets roads at their surface: a junction's step is small", () => {
    for (const r of W.roads) {
      const near = junction.get(r.id)!;
      for (let i = 0; i + 1 < r.xs.length; i += 1) {
        if (!near[i] && !near[i + 1]) continue;
        const rise = Math.abs(OW.heightAt(field, r.xs[i + 1]!, r.zs[i + 1]!) - OW.heightAt(field, r.xs[i]!, r.zs[i]!));
        expect(rise, `${r.id} #${i}`).toBeLessThanOrEqual(1000);
      }
    }
  });

  it("keeps solids off every road's corridor", () => {
    for (const r of W.roads) {
      for (let i = 0; i < r.xs.length; i += 1) {
        const x = r.xs[i]!;
        const z = r.zs[i]!;
        const y = OW.heightAt(field, x, z);
        // The world as a fresh state has it (the objects' solids too: an open door's is off).
        const hit = OW.blockerAt(world.colliders, x, z, r.halfWidthMilli, y, y + world.rules.bodyHeightMilli);
        expect(hit, `${r.id} #${i} hits ${hit >= 0 ? solidName(hit) : ""}`).toBe(-1);
      }
    }
  });
});

describe("chapter 1 world: structures", () => {
  it("never overlaps two solids (the structures'; the objects' are checked in campaign-objects.test.ts)", () => {
    const solids = world.colliders.solids.slice(0, W.objects.solidBase);
    const clashes: string[] = [];
    for (let i = 0; i < solids.length; i += 1) {
      for (let j = i + 1; j < solids.length; j += 1) {
        const a = solids[i]!;
        const b = solids[j]!;
        if (a.tag === b.tag) continue;
        if (a.yMax <= b.yMin || b.yMax <= a.yMin) continue;
        if (areasOverlap(a, b)) clashes.push(`${W.structures[a.tag]!.id} / ${W.structures[b.tag]!.id}`);
      }
    }
    expect(clashes).toEqual([]);
  });

  it("stands every structure on the island, over the water (boats afloat on it, natural rock on the sea floor or a slope)", () => {
    for (const s of W.structures) {
      expect(Math.abs(s.x), s.id).toBeLessThanOrEqual(480 * M);
      expect(Math.abs(s.z), s.id).toBeLessThanOrEqual(480 * M);
      const ground = OW.heightAt(field, s.x, s.z);
      if (s.block === "rock") {
        // On the lowest ground under it, its top over the water.
        expect(s.y, s.id).toBeLessThanOrEqual(ground);
        expect(s.y + s.h, s.id).toBeGreaterThan(world.waterMilli);
      } else if (s.kind === "boat") {
        expect(s.y, s.id).toBe(world.waterMilli);
        expect(ground, s.id).toBeLessThan(world.waterMilli);
      } else {
        expect(ground, s.id).toBeGreaterThan(world.waterMilli);
        expect(s.y, s.id).toBeGreaterThan(world.waterMilli);
        expect(s.y - s.lift, s.id).toBeLessThanOrEqual(ground);
      }
    }
  });

  it("makes the rocket's top the highest point of the map", () => {
    const rocket = W.structures.find((s) => s.kind === "rocket")!;
    const top = rocket.y + rocket.h;
    expect(rocket.h).toBe(75 * M);
    let terrain = Number.NEGATIVE_INFINITY;
    for (const h of field.heights) terrain = Math.max(terrain, h);
    expect(top).toBeGreaterThan(terrain);
    for (const s of W.structures) if (s !== rocket) expect(s.y + s.h, s.id).toBeLessThan(top);
  });

  it("gives the landmarks their heights: relay mast ~35 m, crane ~40 m, lighthouse ~25 m", () => {
    const of = (block: string) => W.structures.find((s) => s.block === block)!;
    expect(of("relay-mast").h).toBe(35 * M);
    expect(of("crane").h).toBe(40 * M);
    expect(of("lighthouse").h).toBe(25 * M);
    expect(of("relay-mast").district).toBe("signal-hill");
  });

  it("gives every climbable a ladder and a platform on its top", () => {
    expect(W.climbs.length).toBeGreaterThan(10);
    for (const c of W.climbs) {
      const s = W.structures[c.structureIndex]!;
      expect(c.structure).toBe(s.id);
      expect(world.colliders.platforms.some((p) => p.tag === c.structureIndex && p.y === c.top.y), s.id).toBe(true);
      // The ladder's foot is clear ground.
      expect(OW.groundFooting(world, c.ladder.x, c.ladder.z), `${s.id} ladder`).not.toBe(OW.FOOTING.none);
    }
  });

  it("lets a body walk from the start (60 Hz) without entering a solid", () => {
    const body = OW.spawnBody(world, W.spawns.start.x, W.spawns.start.z);
    expect(body.mode).toBe("land");
    for (let t = 0; t < 240; t += 1) {
      OW.moveBody(world, body, { dx: 0, dz: -1000, sprint: t % 2 === 0, jump: false });
      expect(OW.blocked(world.colliders, body.x, body.z, world.rules.bodyRadiusMilli - 1, body.y, body.y + world.rules.bodyHeightMilli)).toBe(false);
    }
    expect(W.spawns.start.z - body.z).toBeGreaterThan(10 * M);
  });
});
