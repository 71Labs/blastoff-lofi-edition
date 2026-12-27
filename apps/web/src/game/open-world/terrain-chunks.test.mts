import { campaign } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import {
  CHUNK_CELLS,
  LOD_COUNT,
  TerrainLods,
  boxDistance,
  buildPatch,
  buildTerrainChunks,
  chunkCounts,
  edgeDeviation,
  lodSide,
  lodTriangleCount,
  lodVertexCount,
  pickLod,
  type FieldGrid,
} from "./terrain-chunks";

/** A small field: 64 x 64 cells of 2 m, a ridge running north-south, the west third under water. */
function testField(): FieldGrid {
  const cellsX = 64;
  const cellsZ = 64;
  const heights = new Int32Array((cellsX + 1) * (cellsZ + 1));
  for (let iz = 0; iz <= cellsZ; iz += 1) {
    for (let ix = 0; ix <= cellsX; ix += 1) {
      heights[iz * (cellsX + 1) + ix] = ix < 20 ? -9000 : Math.round(4000 * Math.sin(ix * 0.7) + 900 * Math.cos(iz * 1.3) + 6000);
    }
  }
  return { cellMilli: 2000, cellsX, cellsZ, originXMilli: -64000, originZMilli: -64000, heights };
}

describe("open world terrain chunks", () => {
  it("cuts chapter 1's field into 64 m chunks and leaves out the ones under the sea", () => {
    const ch = campaign.buildChapter1();
    const field = ch.world.field;
    expect(field.cellMilli * CHUNK_CELLS).toBe(64_000);
    expect(chunkCounts(field)).toEqual({ x: 16, z: 16 });
    const chunks = buildTerrainChunks(field, 0);
    // 256 chunks on the field; the open sea's are dropped.
    expect(chunks.length).toBeGreaterThan(150);
    expect(chunks.length).toBeLessThan(256);
    for (const chunk of chunks) {
      expect(chunk.maxX - chunk.minX).toBe(64);
      expect(chunk.skirts).toHaveLength(LOD_COUNT);
    }
    // The rocket's headland and Thaw Cove are in it.
    const covers = (x: number, z: number) => chunks.some((c) => x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ);
    expect(covers(0, -410)).toBe(true);
    expect(covers(300, 360)).toBe(true);
  });

  it("samples every 2, 4, 8 and 16 m: grid plus skirt vertices and triangles per level", () => {
    expect([0, 1, 2, 3].map(lodSide)).toEqual([33, 17, 9, 5]);
    expect([0, 1, 2, 3].map(lodVertexCount)).toEqual([33 * 33 + 4 * 33, 17 * 17 + 4 * 17, 9 * 9 + 4 * 9, 5 * 5 + 4 * 5]);
    expect([0, 1, 2, 3].map(lodTriangleCount)).toEqual([2 * 32 * 32 + 8 * 32, 2 * 16 * 16 + 8 * 16, 2 * 8 * 8 + 8 * 8, 2 * 4 * 4 + 8 * 4]);
    for (let lod = 0; lod < LOD_COUNT; lod += 1) {
      const patch = buildPatch(lod);
      expect(patch.positions.length / 3).toBe(lodVertexCount(lod));
      expect(patch.indices.length / 3).toBe(lodTriangleCount(lod));
      // Grid spacing (cells), and it spans the chunk.
      expect(patch.positions[3]! - patch.positions[0]!).toBe(1 << lod);
      expect(Math.max(...patch.positions)).toBe(CHUNK_CELLS);
      expect(Math.max(...patch.indices)).toBeLessThan(lodVertexCount(lod));
    }
  });

  it("hangs a skirt from all four edges, facing out, deep enough for any neighbour's level", () => {
    const f = testField();
    const chunks = buildTerrainChunks(f, 0);
    // The west chunks reach the ridge (it starts at column 20), so none is dropped.
    expect(chunks.map((c) => `${c.cx},${c.cz}`).sort()).toEqual(["0,0", "0,1", "1,0", "1,1"]);
    const chunk = chunks.find((c) => c.cx === 1 && c.cz === 1)!;
    const worst = Math.max(...[0, 1, 2, 3].map((lod) => edgeDeviation(f, 1, 1, lod)));
    expect(worst).toBeGreaterThan(0.5);
    for (let lod = 0; lod < LOD_COUNT; lod += 1) {
      const patch = buildPatch(lod);
      const skirt = chunk.skirts[lod]!;
      const side = patch.side;
      const grid = side * side;
      expect(skirt).toBeGreaterThanOrEqual(edgeDeviation(f, 1, 1, lod) + worst);
      // The vertex shader's lift: the field's height at the cell, less the skirt on the hem.
      const p = new Float64Array(patch.positions.length);
      for (let v = 0; v < p.length; v += 3) {
        const ix = chunk.cx * CHUNK_CELLS + patch.positions[v]!;
        const iz = chunk.cz * CHUNK_CELLS + patch.positions[v + 2]!;
        p[v] = f.originXMilli / 1000 + (ix * f.cellMilli) / 1000;
        p[v + 1] = f.heights[iz * (f.cellsX + 1) + ix]! / 1000 - skirt * patch.positions[v + 1]!;
        p[v + 2] = f.originZMilli / 1000 + (iz * f.cellMilli) / 1000;
      }
      // Each skirt vertex sits `skirt` under the edge vertex it hangs from.
      for (let k = 0; k < side; k += 1) {
        expect(p[(grid + k) * 3]).toBe(p[k * 3]);
        expect(p[(grid + k) * 3 + 1]).toBeCloseTo(p[k * 3 + 1]! - skirt, 4);
      }
      // Every triangle faces up (grid) or out (skirt), never in.
      const cxm = (chunk.minX + chunk.maxX) / 2;
      const czm = (chunk.minZ + chunk.maxZ) / 2;
      let skirtFaces = 0;
      for (let t = 0; t < patch.indices.length; t += 3) {
        const [a, b, c] = [patch.indices[t]!, patch.indices[t + 1]!, patch.indices[t + 2]!];
        const ux = p[b * 3]! - p[a * 3]!;
        const uy = p[b * 3 + 1]! - p[a * 3 + 1]!;
        const uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
        const vx = p[c * 3]! - p[a * 3]!;
        const vy = p[c * 3 + 1]! - p[a * 3 + 1]!;
        const vz = p[c * 3 + 2]! - p[a * 3 + 2]!;
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        if (Math.max(a, b, c) < grid) expect(ny).toBeGreaterThan(0);
        else {
          skirtFaces += 1;
          const mx = (p[a * 3]! + p[b * 3]! + p[c * 3]!) / 3 - cxm;
          const mz = (p[a * 3 + 2]! + p[b * 3 + 2]! + p[c * 3 + 2]!) / 3 - czm;
          expect(nx * mx + nz * mz).toBeGreaterThan(0);
        }
      }
      expect(skirtFaces).toBe(8 * (side - 1));
    }
  });

  it("switches levels by distance with hysteresis", () => {
    const thresholds = [100, 200, 400];
    expect([0, 99, 100, 250, 399, 400, 2000].map((d) => pickLod(-1, d, thresholds, 0.1))).toEqual([0, 0, 1, 2, 2, 3, 3]);
    // Not past the threshold by 10%: stays.
    expect(pickLod(0, 105, thresholds, 0.1)).toBe(0);
    expect(pickLod(0, 111, thresholds, 0.1)).toBe(1);
    // Back in only once 10% inside.
    expect(pickLod(1, 95, thresholds, 0.1)).toBe(1);
    expect(pickLod(1, 89, thresholds, 0.1)).toBe(0);
    // A jump across several thresholds lands at once.
    expect(pickLod(0, 900, thresholds, 0.1)).toBe(3);
    expect(pickLod(3, 10, thresholds, 0.1)).toBe(0);

    const box = { minX: 0, maxX: 64, minY: 0, maxY: 10, minZ: 0, maxZ: 64 };
    expect(boxDistance(32, 5, 32, box)).toBe(0);
    expect(boxDistance(32, 5, 164, box)).toBe(100);
    const lods = new TerrainLods([box], thresholds, 0.1);
    const changes: [number, number][] = [];
    const at = (z: number) => lods.update(32, 5, 64 + z, (i, lod) => changes.push([i, lod]));
    at(50);
    at(104);
    at(112);
    at(95);
    at(85);
    expect(changes).toEqual([
      [0, 0],
      [0, 1],
      [0, 0],
    ]);
    expect(lods.levels[0]).toBe(0);
  });
});
