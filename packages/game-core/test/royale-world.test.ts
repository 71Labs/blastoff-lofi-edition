import { describe, expect, it } from "vitest";
import { royale } from "../src";
import * as W from "../src/royale/world";

const w = W.world();
const M = 1000;

/** Independent 4-neighbour BFS over the nav grid's walkable cells (not the stored component labels). */
function reachableFrom(start: number): Uint8Array {
  const seen = new Uint8Array(w.nav.cells.length);
  const queue = [start];
  seen[start] = 1;
  for (let head = 0; head < queue.length; head += 1) {
    for (const next of W.navNeighbours(queue[head]!)) {
      if (seen[next] || w.nav.cells[next] === W.NAV.blocked) continue;
      seen[next] = 1;
      queue.push(next);
    }
  }
  return seen;
}

describe("royale world: determinism", () => {
  it("keeps the airstrip apron clear of the removed decorative planes", () => {
    expect(w.structures.some(s => s.kind === "plane")).toBe(false);
    expect(w.structures.some(s => s.kind === "hangar")).toBe(true);
    expect(w.structures.some(s => s.kind === "runway")).toBe(true);
  });
  it("builds the same island twice, bit for bit", () => {
    const again = W.buildWorld();
    expect(again.hash).toBe(w.hash);
    expect(Array.from(again.heights)).toEqual(Array.from(w.heights));
    expect(Array.from(again.ground)).toEqual(Array.from(w.ground));
    expect(Array.from(again.nav.cells)).toEqual(Array.from(w.nav.cells));
    expect(again.structures).toEqual(w.structures);
    expect(again.foliage).toEqual(w.foliage);
    expect(again.lootSpawns).toEqual(w.lootSpawns);
    expect(again.dropPoints).toEqual(w.dropPoints);
  });

  it("pins the heightfield hash (change it only on purpose, with WORLD_VERSION)", () => {
    expect(W.WORLD_VERSION).toBe("royale-world-v2");
    expect(W.heightfieldHash(w)).toBe(w.hash);
    expect(w.hash).toBe("d7fe94f7");
  });

  it("is exported from the package as the royale namespace", () => {
    expect(royale.world).toBe(W.world);
    expect(royale.heightAtMilli(0, 9000)).toBe(W.heightAtMilli(0, 9000));
  });

  it("stores only integers", () => {
    for (const s of w.structures) for (const v of [s.x, s.y, s.z, s.w, s.d, s.h]) expect(Number.isInteger(v), s.id).toBe(true);
    for (const f of w.foliage) for (const v of [f.x, f.y, f.z, f.scale, f.turn, f.solidRadius]) expect(Number.isInteger(v)).toBe(true);
    for (const l of w.lootSpawns) for (const v of [l.x, l.y, l.z]) expect(Number.isInteger(v)).toBe(true);
  });
});

describe("royale world: heights and water", () => {
  it("keeps every height in range, with a real mesa and a real sea", () => {
    let min = Infinity;
    let max = -Infinity;
    let land = 0;
    for (const h of w.heights) {
      min = Math.min(min, h);
      max = Math.max(max, h);
      if (h > W.WATER_LEVEL_MILLI) land += 1;
    }
    expect(min).toBeGreaterThanOrEqual(W.SEA_FLOOR_MILLI);
    expect(max).toBeLessThanOrEqual(W.MAX_HEIGHT_MILLI);
    expect(max).toBeGreaterThan(18 * M);
    const share = land / w.heights.length;
    expect(share).toBeGreaterThan(0.35);
    expect(share).toBeLessThan(0.75);
    // The grid's corners are open sea.
    for (const [x, z] of [[W.ORIGIN_MILLI, W.ORIGIN_MILLI], [W.HALF_EXTENT_MILLI, W.HALF_EXTENT_MILLI]] as const) {
      expect(W.heightAtMilli(x, z)).toBeLessThan(-6 * M);
      expect(W.isWaterAt(x, z)).toBe(true);
    }
  });

  it("samples bilinearly, as integers, matching the grid at its vertices", () => {
    for (let i = 0; i < 400; i += 1) {
      const ix = (i * 37) % W.GRID_CELLS;
      const iz = (i * 53) % W.GRID_CELLS;
      const x = W.ORIGIN_MILLI + ix * W.CELL_MILLI;
      const z = W.ORIGIN_MILLI + iz * W.CELL_MILLI;
      const corners = [w.heights[iz * W.GRID_SIZE + ix]!, w.heights[iz * W.GRID_SIZE + ix + 1]!, w.heights[(iz + 1) * W.GRID_SIZE + ix]!, w.heights[(iz + 1) * W.GRID_SIZE + ix + 1]!];
      expect(W.heightAtMilli(x, z)).toBe(corners[0]);
      const inside = W.heightAtMilli(x + 777, z + 1313);
      expect(Number.isInteger(inside)).toBe(true);
      expect(inside).toBeGreaterThanOrEqual(Math.min(...corners));
      expect(inside).toBeLessThanOrEqual(Math.max(...corners));
    }
  });

  it("has one water level shared by the sea, the river and the pool", () => {
    expect(W.waterLevelMilli()).toBe(0);
    expect(w.waterLevelMilli).toBe(0);
    expect(W.isWaterAt(w.falls.pool.x, w.falls.pool.z)).toBe(true);
    const mouth = w.river[2]!;
    expect(W.isWaterAt(mouth.x, mouth.z)).toBe(true);
    expect(W.isWaterAt(0, 9000)).toBe(false);
  });

  it("drops the waterfall from the mesa top into the pool", () => {
    expect(w.falls.top.y).toBeGreaterThan(18 * M);
    expect(w.falls.bottom.y).toBe(W.WATER_LEVEL_MILLI);
    expect(W.isWaterAt(w.falls.bottom.x, w.falls.bottom.z)).toBe(true);
    // The face between them is a cliff: too steep to walk.
    const midX = (w.falls.top.x + w.falls.bottom.x) / 2;
    const midZ = (w.falls.top.z + w.falls.bottom.z) / 2;
    expect(W.surfaceAt(Math.round(midX), Math.round(midZ))).toBe("steep");
  });
});

describe("royale world: places", () => {
  it("has the six places of the design, each with bounds, a pad and a loot tier", () => {
    expect(w.places.map((p) => p.id)).toEqual([...W.PLACE_IDS]);
    expect(w.places.map((p) => p.name)).toEqual(["Launch Plaza", "Momo Market", "Frozen Falls", "Icicle Cove", "Airstrip", "Fuel Works"]);
    expect(W.placeById("launch-plaza").lootTier).toBe("high");
    expect(W.placeById("airstrip").lootTier).toBe("high");
    expect(W.placeById("coconut-cove").lootTier).toBe("low-medium");
    for (const place of w.places) {
      expect(place.bounds.minX).toBeLessThan(place.bounds.maxX);
      expect(W.insideRectMilli(place.bounds, place.centre.x, place.centre.z)).toBe(true);
      expect(W.placeAt(place.rally.x, place.rally.z)?.id).toBe(place.id);
    }
    // Launch Plaza is raised on its pad, round the rocket at the origin.
    expect(W.heightAtMilli(0, 9000)).toBe(7 * M);
    expect(w.structures.find((s) => s.kind === "rocket")).toMatchObject({ x: 0, z: 0, solid: true });
  });

  it("makes every place walkable: a dry rally point and mostly open ground", () => {
    for (const place of w.places) {
      expect(W.surfaceAt(place.rally.x, place.rally.z), place.id).toBe("ground");
      let walkable = 0;
      let total = 0;
      for (let z = place.bounds.minZ; z <= place.bounds.maxZ; z += 2000) {
        for (let x = place.bounds.minX; x <= place.bounds.maxX; x += 2000) {
          total += 1;
          if (W.isWalkableAt(x, z)) walkable += 1;
        }
      }
      expect(walkable / total, place.id).toBeGreaterThan(0.5);
    }
  });

  it("knows what blocks and what carries a body", () => {
    expect(W.isWalkableAt(W.ORIGIN_MILLI + 1000, W.ORIGIN_MILLI + 1000)).toBe(false);
    expect(W.surfaceAt(W.HALF_EXTENT_MILLI + 5000, 0)).toBe("outside");
    const house = w.structures.find((s) => s.kind === "house")!;
    expect(W.surfaceAt(house.x, house.z)).toBe("solid");
    // The pier carries you over the lagoon at its deck height.
    const pier = w.decks.find((d) => d.kind === "pier")!;
    const far = { x: pier.b.x, z: pier.b.z - 1000 };
    expect(W.isWaterAt(far.x, far.z)).toBe(true);
    expect(W.surfaceAt(far.x, far.z)).toBe("deck");
    expect(W.standHeightAtMilli(far.x, far.z)).toBe(pier.b.y);
    // Both rope bridges cross the river.
    for (const bridge of w.decks.filter((d) => d.kind === "bridge")) {
      const mid = { x: (bridge.a.x + bridge.b.x) / 2, z: (bridge.a.z + bridge.b.z) / 2 };
      expect(W.isWaterAt(mid.x, mid.z)).toBe(true);
      expect(W.isWalkableAt(mid.x, mid.z)).toBe(true);
    }
    // Icicle Cove's lagoon is shallow enough to wade.
    expect(W.isWadeAt(pier.a.x - 6000, pier.a.z + 9000)).toBe(true);
  });
});

describe("royale world: loot and drops", () => {
  it("puts every loot spawn on walkable land (or a deck) inside its place", () => {
    const ids = new Set<string>();
    for (const spawn of w.lootSpawns) {
      expect(ids.has(spawn.id)).toBe(false);
      ids.add(spawn.id);
      expect(W.isWalkableAt(spawn.x, spawn.z), spawn.id).toBe(true);
      expect(!W.isWaterAt(spawn.x, spawn.z) || W.deckAt(spawn.x, spawn.z) !== null, spawn.id).toBe(true);
      expect(W.solidAt(spawn.x, spawn.z, 1000)).toBeNull();
      expect(spawn.y).toBe(W.standHeightAtMilli(spawn.x, spawn.z));
      if (spawn.place) expect(W.insideRectMilli(W.placeById(spawn.place).bounds, spawn.x, spawn.z)).toBe(true);
    }
  });

  it("gives richer places more loot, sheltered spots and hilltops a bonus", () => {
    const count = (id: W.PlaceId) => w.lootSpawns.filter((s) => s.place === id).length;
    expect(count("launch-plaza")).toBeGreaterThan(count("mist-falls"));
    expect(count("airstrip")).toBeGreaterThan(count("coconut-cove"));
    for (const id of W.PLACE_IDS) expect(count(id), id).toBeGreaterThanOrEqual(8);
    expect(w.lootSpawns.some((s) => s.bonus === 1)).toBe(true);
    // The mesa top is reachable and holds hilltop loot.
    expect(w.lootSpawns.some((s) => s.bonus === 2 && s.y > 18 * M)).toBe(true);
  });

  it("offers drop points that are flat, dry and clear", () => {
    expect(w.dropPoints.length).toBeGreaterThan(40);
    for (const p of w.dropPoints) {
      expect(W.surfaceAt(p.x, p.z)).toBe("ground");
      expect(W.isWaterAt(p.x, p.z)).toBe(false);
      expect(W.solidAt(p.x, p.z, 3000)).toBeNull();
    }
    for (const id of W.PLACE_IDS) expect(w.dropPoints.some((p) => p.place === id), id).toBe(true);
  });
});

describe("royale world: nav grid", () => {
  const plaza = W.navIndexAt(w.places[0]!.rally.x, w.places[0]!.rally.z);
  const seen = reachableFrom(plaza);

  it("connects every place to every other (BFS from Launch Plaza)", () => {
    for (const place of w.places) {
      const cell = W.navIndexAt(place.rally.x, place.rally.z);
      expect(seen[cell], place.id).toBe(1);
      expect(W.navConnected(w.places[0]!.rally.x, w.places[0]!.rally.z, place.rally.x, place.rally.z)).toBe(true);
    }
  });

  it("reaches every loot spawn and drop point", () => {
    for (const spawn of w.lootSpawns) expect(seen[W.navIndexAt(spawn.x, spawn.z)], spawn.id).toBe(1);
    for (const p of w.dropPoints) expect(seen[W.navIndexAt(p.x, p.z)]).toBe(1);
  });

  it("labels components consistently with the BFS", () => {
    for (let i = 0; i < w.nav.cells.length; i += 1) {
      if (w.nav.cells[i] === W.NAV.blocked) expect(w.nav.component[i]).toBe(-1);
      else expect(w.nav.component[i] === w.nav.mainComponent).toBe(seen[i] === 1);
    }
    expect(w.nav.size).toBe(72);
    const walkable = w.nav.cells.filter((c) => c !== W.NAV.blocked).length;
    expect(walkable).toBeGreaterThan(1500);
    // Both rope bridges are on the nav grid.
    expect(w.nav.cells.filter((c) => c === W.NAV.deck).length).toBeGreaterThan(10);
  });
});

describe("royale world: foliage", () => {
  it("scatters every kind, with solid trunks and rocks clear of buildings and paths", () => {
    for (const kind of W.FOLIAGE_KINDS) expect(w.foliage.filter((f) => f.kind === kind).length, kind).toBeGreaterThan(50);
    for (const f of w.foliage) {
      if (f.kind === "palm" || f.kind === "tree") {
        expect(f.solidRadius).toBeGreaterThan(0);
        expect(W.isWaterAt(f.x, f.z)).toBe(false);
      }
      if (f.solidRadius > 0) expect(W.solidAt(f.x, f.z, 1500)).toBeNull();
      expect(f.turn).toBeGreaterThanOrEqual(0);
      expect(f.turn).toBeLessThan(360);
    }
  });
});
