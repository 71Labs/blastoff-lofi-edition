/**
 * Plants for the open world, scattered deterministically over chapter 1's ground (no React, no
 * three): pines along the shore and the coast's snowfields, taller firs in clumps inland,
 * bushes between. None on the roads (or within a few metres of their edge),
 * on concrete or asphalt, on rock or slopes too steep to stand on, in or at the water, under a
 * structure, a pier or a reserved point (the start, beacons, vehicle spots).
 *
 * Render only for now: the sim doesn't collide with them yet (open-world colliders come from
 * the chapter's structures).
 *
 * Pines also line the roads where they run by the beaches (both sides, about every 17 m).
 *
 * Each plant carries a `keep` roll (0..999) the tiers thin by.
 */
import type { campaign } from "@lofi/game-core";
import { G, hash2, valueNoise, type Surface } from "./terrain-surface";

export type PlantKind = "pine" | "fir" | "bush";

export interface Plant {
  kind: PlantKind;
  /** World metres; y is the ground under it. */
  x: number;
  y: number;
  z: number;
  scale: number;
  /** Turn about +y (radians). */
  turn: number;
  /** 0..999: a tier keeps the plants whose roll is under its share. */
  keep: number;
}

type Chapter = Pick<campaign.ChapterWorld, "world" | "coast" | "structures" | "piers" | "spawns"> & Partial<Pick<campaign.ChapterWorld, "roads">>;

interface KindRule {
  /** Candidate spacing (m) and the share of candidates that grow (from the clump noise). */
  step: number;
  salt: number;
  grounds: readonly number[];
  /** Distance inland from the coast (m). */
  coast: readonly [number, number];
  /** Lowest ground over the water (m), steepest slope (rise per run), clearance from a road's edge (m). */
  dry: number;
  slope: number;
  road: number;
  /** Chance a candidate grows, given the clump noise 0..1. */
  chance: (clump: number) => number;
  scale: readonly [number, number];
}

const RULES: Record<PlantKind, KindRule> = {
  pine: {
    step: 8,
    salt: 101,
    grounds: [G.sand, G.grass, G.dirt],
    coast: [5, 60],
    dry: 0.8,
    slope: 0.5,
    road: 2.5,
    chance: (c) => 0.15 + 0.45 * c,
    scale: [0.85, 1.25],
  },
  fir: {
    step: 9,
    salt: 202,
    grounds: [G.grass, G.dirt],
    coast: [35, 9999],
    dry: 2,
    slope: 0.42,
    road: 3,
    chance: (c) => (c > 0.55 ? 0.75 : c > 0.4 ? 0.3 : 0.05),
    scale: [0.85, 1.3],
  },
  bush: {
    step: 6,
    salt: 303,
    grounds: [G.grass, G.dirt, G.sand],
    coast: [3, 9999],
    dry: 0.6,
    slope: 0.6,
    road: 1.5,
    chance: (c) => 0.08 + 0.3 * c,
    scale: [0.7, 1.25],
  },
};

/** Cells of the field marked where nothing may grow: structures (with a margin), piers, reserved points. */
export function blockedCells(ch: Chapter, margin = 2.5): Uint8Array {
  const f = ch.world.field;
  const cell = f.cellMilli / 1000;
  const ox = f.originXMilli / 1000;
  const oz = f.originZMilli / 1000;
  const blocked = new Uint8Array(f.cellsX * f.cellsZ);
  const mark = (minX: number, maxX: number, minZ: number, maxZ: number): void => {
    const ix0 = Math.max(0, Math.floor((minX - ox) / cell));
    const ix1 = Math.min(f.cellsX - 1, Math.floor((maxX - ox) / cell));
    const iz0 = Math.max(0, Math.floor((minZ - oz) / cell));
    const iz1 = Math.min(f.cellsZ - 1, Math.floor((maxZ - oz) / cell));
    for (let iz = iz0; iz <= iz1; iz += 1) for (let ix = ix0; ix <= ix1; ix += 1) blocked[iz * f.cellsX + ix] = 1;
  };
  for (const s of ch.structures) {
    const odd = s.facing % 2 === 1;
    const hw = ((odd ? s.d : s.w) / 2000) + margin;
    const hd = ((odd ? s.w : s.d) / 2000) + margin;
    mark(s.x / 1000 - hw, s.x / 1000 + hw, s.z / 1000 - hd, s.z / 1000 + hd);
  }
  for (const p of ch.piers) {
    const r = p.halfWidth / 1000 + margin;
    mark(Math.min(p.a.x, p.b.x) / 1000 - r, Math.max(p.a.x, p.b.x) / 1000 + r, Math.min(p.a.z, p.b.z) / 1000 - r, Math.max(p.a.z, p.b.z) / 1000 + r);
  }
  const reserved = [ch.spawns.start, ...ch.spawns.beacons, ...ch.spawns.vehicles];
  for (const p of reserved) mark(p.x / 1000 - 6, p.x / 1000 + 6, p.z / 1000 - 6, p.z / 1000 + 6);
  return blocked;
}

/** Every plant on the chapter's ground, in a fixed order. */
export function scatterPlants(ch: Chapter, surface: Surface): Plant[] {
  const f = ch.world.field;
  const water = ch.world.waterMilli / 1000;
  const cell = f.cellMilli / 1000;
  const ox = f.originXMilli / 1000;
  const oz = f.originZMilli / 1000;
  const width = f.cellsX + 1;
  const blocked = blockedCells(ch);
  const plants: Plant[] = [];
  const heightAt = (x: number, z: number): number => {
    const fx = Math.min(f.cellsX - 1e-6, Math.max(0, (x - ox) / cell));
    const fz = Math.min(f.cellsZ - 1e-6, Math.max(0, (z - oz) / cell));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const h = f.heights;
    const a = h[iz * width + ix]!;
    const b = h[iz * width + ix + 1]!;
    const c = h[(iz + 1) * width + ix]!;
    const d = h[(iz + 1) * width + ix + 1]!;
    return (a * (1 - tx) * (1 - tz) + b * tx * (1 - tz) + c * (1 - tx) * tz + d * tx * tz) / 1000;
  };
  for (const kind of ["pine", "fir", "bush"] as const) {
    const rule = RULES[kind];
    const nx = Math.floor((f.cellsX * cell) / rule.step);
    const nz = Math.floor((f.cellsZ * cell) / rule.step);
    for (let gz = 0; gz < nz; gz += 1) {
      for (let gx = 0; gx < nx; gx += 1) {
        const r0 = hash2(gx, gz, rule.salt);
        const r1 = hash2(gx, gz, rule.salt + 1);
        const r2 = hash2(gx, gz, rule.salt + 2);
        const x = ox + (gx + 0.15 + 0.7 * r0) * rule.step;
        const z = oz + (gz + 0.15 + 0.7 * r1) * rule.step;
        const clump = valueNoise(x, z, kind === "fir" ? 70 : 45, rule.salt + 7);
        if (r2 >= rule.chance(clump)) continue;
        const ix = Math.round((x - ox) / cell);
        const iz = Math.round((z - oz) / cell);
        const v = iz * width + ix;
        if (!rule.grounds.includes(f.ground[v]!)) continue;
        const coast = ch.coast[v]! / 1000;
        if (coast < rule.coast[0] || coast > rule.coast[1]) continue;
        if (surface.slope[v]! > rule.slope) continue;
        if (surface.roads.edge[v]! < rule.road) continue;
        const cx = Math.min(f.cellsX - 1, Math.floor((x - ox) / cell));
        const cz = Math.min(f.cellsZ - 1, Math.floor((z - oz) / cell));
        if (blocked[cz * f.cellsX + cx]) continue;
        const y = heightAt(x, z);
        if (y < water + rule.dry) continue;
        const r3 = hash2(gx, gz, rule.salt + 3);
        const r4 = hash2(gx, gz, rule.salt + 4);
        plants.push({
          kind,
          x,
          y,
          z,
          scale: rule.scale[0] + (rule.scale[1] - rule.scale[0]) * r3,
          turn: r4 * Math.PI * 2,
          keep: Math.floor(hash2(gx, gz, rule.salt + 5) * 1000),
        });
      }
    }
  }
  // Pines lining the roads where they run by the beaches: both sides, about every 17 m.
  for (const road of ch.roads ?? []) {
    const half = (road.halfWidthMilli + road.shoulderMilli) / 1000 + 3.2;
    let next = 6;
    for (let i = 1; i < road.xs.length; i += 1) {
      const s = road.ss[i]! / 1000;
      if (s < next) continue;
      next = s + 17;
      const x0 = road.xs[i]! / 1000;
      const z0 = road.zs[i]! / 1000;
      const tx = (road.xs[i]! - road.xs[i - 1]!) / 1000;
      const tz = (road.zs[i]! - road.zs[i - 1]!) / 1000;
      const tl = Math.hypot(tx, tz) || 1;
      for (const side of [-1, 1]) {
        const x = x0 + (-tz / tl) * half * side;
        const z = z0 + (tx / tl) * half * side;
        const ix = Math.round((x - ox) / cell);
        const iz = Math.round((z - oz) / cell);
        if (ix < 0 || iz < 0 || ix > f.cellsX || iz > f.cellsZ) continue;
        const v = iz * width + ix;
        const ground = f.ground[v]!;
        const coast = ch.coast[v]! / 1000;
        const beachy = ground === G.sand || ground === G.grass || ground === G.dirt;
        if (!beachy || coast < 4 || coast > 60) continue;
        if (surface.slope[v]! > 0.5 || surface.roads.edge[v]! < 2.4) continue;
        const cx = Math.min(f.cellsX - 1, Math.floor((x - ox) / cell));
        const cz = Math.min(f.cellsZ - 1, Math.floor((z - oz) / cell));
        if (blocked[cz * f.cellsX + cx]) continue;
        const y = heightAt(x, z);
        if (y < water + 0.8) continue;
        const r = hash2(ix, iz, 911);
        plants.push({ kind: "pine", x, y, z, scale: 0.95 + 0.3 * r, turn: r * 40, keep: Math.floor(hash2(ix, iz, 913) * 1000) });
      }
    }
  }
  return plants;
}
