/**
 * The Royale island's data (game-core's royale world: heights, ground, paths, buildings, plants) in
 * the shapes the open world's renderer and map painter read. Pure: no React, no three, so the map
 * bake (scripts/map/bake.mjs) uses it too. Only the look is decided here; nothing goes back to the match.
 */
import { royale, type campaign } from "@lofi/game-core";
import type { Plant } from "../../open-world/foliage-scatter";
import { G } from "../../open-world/terrain-surface";

/** What the open world's buildings and greybox draw from. */
export type IslandChapter = Pick<campaign.ChapterWorld, "structures" | "climbs" | "piers" | "traversal">;
export type IslandField = campaign.ChapterWorld["world"]["field"];

/** Royale's ground as the open world's: the paths are drawn by their distance, so under them it's snow. */
const GROUND: Readonly<Record<number, number>> = {
  [royale.GROUND.seabed]: G.seabed,
  [royale.GROUND.sand]: G.sand,
  [royale.GROUND.grass]: G.grass,
  [royale.GROUND.jungle]: G.grass,
  [royale.GROUND.rock]: G.rock,
  [royale.GROUND.path]: G.dirt,
  [royale.GROUND.paving]: G.concrete,
  [royale.GROUND.riverbed]: G.seabed,
};

export function islandField(world: royale.World): IslandField {
  return {
    cellMilli: world.cellMilli,
    cellsX: world.size - 1,
    cellsZ: world.size - 1,
    originXMilli: world.originMilli,
    originZMilli: world.originMilli,
    heights: world.heights,
    ground: Uint8Array.from(world.ground, (code) => GROUND[code] ?? G.grass),
  };
}

/** The paths, as worn tracks through the snow. */
export function islandRoads(world: royale.World): campaign.Road[] {
  return world.paths.map((path) => {
    const n = path.points.length;
    const ss = new Int32Array(n);
    for (let i = 1; i < n; i += 1) ss[i] = ss[i - 1]! + Math.round(Math.hypot(path.points[i]!.x - path.points[i - 1]!.x, path.points[i]!.z - path.points[i - 1]!.z));
    return {
      id: path.id,
      name: path.id,
      surface: "dirt",
      halfWidthMilli: path.halfWidth,
      shoulderMilli: 600,
      maxGradePermille: 0,
      xs: Int32Array.from(path.points, (p) => p.x),
      zs: Int32Array.from(path.points, (p) => p.z),
      ys: Int32Array.from(path.points, (p) => royale.heightAtMilli(p.x, p.z)),
      ss,
      lengthMilli: ss[n - 1]!,
    };
  });
}

export function islandChapter(world: royale.World): IslandChapter {
  return {
    structures: world.structures.map((s) => ({
      ...s,
      // A beach umbrella has no place in the snow: a cairn with its flags stands there.
      kind: s.kind === "umbrella" ? "cairn" : s.kind,
      district: s.place,
    })) as unknown as campaign.ChapterWorld["structures"],
    climbs: world.climbs as campaign.ChapterWorld["climbs"],
    piers: world.decks,
    traversal: { rules: {} as campaign.TraversalRules, ladders: [], ledges: [], ziplines: [], pads: [], lifts: [], decks: [] },
  };
}

/** A stable 0..999 for each plant, for the tiers to thin by. */
function keepRoll(x: number, z: number): number {
  const h = Math.imul(x ^ Math.imul(z, 0x9e3779b1), 0x85ebca6b) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) % 1000;
}

/** The match's plants as winter ones: a trunk you can hide behind is a pine or a fir on every tier. */
export function islandPlants(world: royale.World): Plant[] {
  const plants: Plant[] = [];
  for (const f of world.foliage) {
    const kind = f.kind === "palm" ? "pine" : f.kind === "tree" ? "fir" : f.kind === "bush" ? "bush" : null;
    if (!kind) continue;
    plants.push({
      kind,
      x: f.x / 1000,
      y: f.y / 1000,
      z: f.z / 1000,
      scale: (f.scale / 1000) * (kind === "bush" ? 1.05 : 0.95),
      turn: (f.turn * Math.PI) / 180,
      keep: f.solidRadius > 0 ? 0 : keepRoll(f.x, f.z),
    });
  }
  return plants;
}

/** How far each vertex is from the shore (mm: land positive, sea negative), near enough for the map's foam. */
export function islandCoast(world: royale.World): Int32Array {
  const { size, cellMilli, heights, waterLevelMilli } = world;
  const land = (i: number): boolean => heights[i]! >= waterLevelMilli;
  const out = new Int32Array(size * size);
  const reach = 4;
  for (let z = 0; z < size; z += 1) {
    for (let x = 0; x < size; x += 1) {
      const here = land(z * size + x);
      let best = reach + 1;
      for (let dz = -reach; dz <= reach; dz += 1) {
        for (let dx = -reach; dx <= reach; dx += 1) {
          const nx = x + dx;
          const nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= size || nz >= size || land(nz * size + nx) === here) continue;
          best = Math.min(best, Math.hypot(dx, dz));
        }
      }
      out[z * size + x] = Math.round((here ? 1 : -1) * (best - 0.5) * cellMilli);
    }
  }
  return out;
}
