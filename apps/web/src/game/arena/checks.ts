/**
 * Self-checks for the arena, pure and headless, run by cues.test.mts. They mirror the
 * layout tests in game-core for the things the web arena adds: kit buffers
 * are sane, railings keep off every path and never fence the deck's fall edge, props
 * sit on a surface and clear of paths, pads, rockets, spawners and each other, walk-through
 * props stay flush, and the draw-call budget holds per tier.
 *
 * checkArena() returns a list of problems (empty = all good).
 */
import {
  ARENA_LAYOUT,
  distanceToNearestPath,
  distanceToSegmentXZ,
  insideRect,
  rampHeightAt,
  type ArenaLayout,
} from "@lofi/game-core";
import type { QualityTier } from "../contracts";
import { nodeToWorld, simMetresToWorld, worldToSimMetres } from "../world/coords";
import { ARENA_ANCHORS } from "./anchors";
import { LOADED_MODELS } from "./config";
import { KIT, KIT_BUCKETS, buildArenaKit, railMargin, worldPaths, type ArenaKit, type RailRun } from "./kit";
import { MODEL_HEIGHT, arenaPlacements, footprintCorners, type PropPlacement } from "./placements";
import { surroundingsDrawCalls } from "./surroundings";

/** Same body-plus-air allowance as game-core's layout tests. */
const AGENT_CLEARANCE = 0.6;
const FLUSH_LIMIT = 0.1;
export const DRAW_CALL_BUDGET = 40;

function segmentDistanceXZ(a: RailRun, x: number, z: number): number {
  return distanceToSegmentXZ({ from: a.from, to: a.to }, x, z);
}

function checkBuffers(kit: ArenaKit, problems: string[]): void {
  for (const bucket of KIT_BUCKETS) {
    const b = kit.buckets[bucket];
    const n = b.positions.length / 3;
    if (b.normals.length !== n * 3 || b.uvs.length !== n * 2 || b.colors.length !== n * 3) problems.push(`${bucket}: attribute lengths differ`);
    if (b.indices.length % 3 !== 0) problems.push(`${bucket}: index count not a multiple of 3`);
    if ([...b.positions, ...b.normals, ...b.uvs, ...b.colors].some((value) => !Number.isFinite(value))) problems.push(`${bucket}: non-finite value`);
    if (b.indices.some((i) => i < 0 || i >= n)) problems.push(`${bucket}: index out of range`);
    for (let i = 0; i < n; i++) {
      const len = Math.hypot(b.normals[i * 3]!, b.normals[i * 3 + 1]!, b.normals[i * 3 + 2]!);
      if (Math.abs(len - 1) > 1e-3) {
        problems.push(`${bucket}: normal ${i} not unit length`);
        break;
      }
    }
    // Triangles must wind with their stored normal (front faces outward).
    for (let t = 0; t < b.indices.length; t += 3) {
      const [i0, i1, i2] = [b.indices[t]!, b.indices[t + 1]!, b.indices[t + 2]!];
      const p = (i: number) => [b.positions[i * 3]!, b.positions[i * 3 + 1]!, b.positions[i * 3 + 2]!] as const;
      const [a, c, d] = [p(i0), p(i1), p(i2)];
      const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      const cross = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
      const area = Math.hypot(cross[0]!, cross[1]!, cross[2]!);
      if (area < 1e-9) continue;
      const dot = cross[0]! * b.normals[i0 * 3]! + cross[1]! * b.normals[i0 * 3 + 1]! + cross[2]! * b.normals[i0 * 3 + 2]!;
      if (dot < 0) {
        problems.push(`${bucket}: triangle ${t / 3} winds against its normal`);
        break;
      }
    }
  }
  // Every walkable top is a floor quad facing up at its slab's height.
  for (const slab of kit.slabs) {
    const b = kit.buckets.floor;
    let found = false;
    for (let i = 0; i < b.positions.length / 3; i++) {
      if (Math.abs(b.positions[i * 3 + 1]! - slab.top) < 1e-6 && b.normals[i * 3 + 1]! > 0.99) found = true;
    }
    if (!found) problems.push(`floor: no upward top at ${slab.id}`);
  }
}

function checkRails(kit: ArenaKit, layout: ArenaLayout, problems: string[]): void {
  const paths = worldPaths(layout);
  for (const run of kit.rails) {
    const len = Math.hypot(run.to.x - run.from.x, run.to.z - run.from.z);
    const steps = Math.max(1, Math.ceil(len / 0.1));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = run.from.x + (run.to.x - run.from.x) * t;
      const z = run.from.z + (run.to.z - run.from.z) * t;
      const sim = worldToSimMetres(x, 0, z);
      if (run.kind === "edge") {
        if (railMargin(paths, x, z) < -1e-6) {
          problems.push(`rail at (${x.toFixed(2)}, ${z.toFixed(2)}) intrudes on a path`);
          break;
        }
      } else {
        // Ramp rails run alongside their ramp; they must stay inside its strip edge and over open air.
        const onSlab = layout.slabs.some((s) => insideRect(s, sim.x, sim.z, 0));
        if (onSlab) {
          problems.push(`ramp rail over a slab at (${x.toFixed(2)}, ${z.toFixed(2)})`);
          break;
        }
      }
    }
  }
  // Knocked-down agents slide off the deck's front edge: no railing may cross a fall.
  for (const fall of layout.falls) {
    const start = nodeToWorld(fall.from);
    const edge = simMetresToWorld(fall.edge.x, fall.edge.y, fall.edge.z);
    for (const run of kit.rails) {
      if (Math.abs(run.from.y - edge.y) > 0.6 && Math.abs(run.to.y - edge.y) > 0.6) continue;
      for (let i = 0; i <= 20; i++) {
        const t = i / 20;
        const x = start.x + (edge.x - start.x) * t;
        const z = start.z + (edge.z - start.z) * t;
        if (segmentDistanceXZ(run, x, z) < 0.4) {
          problems.push(`rail blocks the fall from ${fall.from}`);
          break;
        }
      }
    }
  }
}

/** Does the railing (sampled every 5 cm) pass within `pad` metres of the convex box? */
function railHitsBox(rail: RailRun, box: [number, number][], pad: number): boolean {
  const len = Math.hypot(rail.to.x - rail.from.x, rail.to.z - rail.from.z);
  const steps = Math.max(1, Math.ceil(len / 0.05));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = rail.from.x + (rail.to.x - rail.from.x) * t;
    const pz = rail.from.z + (rail.to.z - rail.from.z) * t;
    let inside = true;
    for (let k = 0; k < box.length; k++) {
      const [ax, az] = box[k]!;
      const [bx, bz] = box[(k + 1) % box.length]!;
      const ex = bx - ax;
      const ez = bz - az;
      const el = Math.hypot(ex, ez) || 1;
      // Signed distance outside this edge (box corners are in winding order).
      const outside = ((px - ax) * ez - (pz - az) * ex) / el;
      if (outside > pad) {
        inside = false;
        break;
      }
    }
    if (inside) return true;
  }
  return false;
}

function surfaceAt(kit: ArenaKit, x: number, z: number, nearY: number): number | null {
  let best: number | null = null;
  for (const s of kit.slabs) {
    if (x < s.minX - 1e-6 || x > s.maxX + 1e-6 || z < s.minZ - 1e-6 || z > s.maxZ + 1e-6) continue;
    if (best === null || Math.abs(s.top - nearY) < Math.abs(best - nearY)) best = s.top;
  }
  return best;
}

function checkPlacements(kit: ArenaKit, layout: ArenaLayout, placements: readonly PropPlacement[], problems: string[]): void {
  const walkThrough = new Set<PropPlacement["role"]>(["deposit-pad", "spawner"]);
  const solids = placements.filter((p) => !p.id.endsWith("-stack"));
  for (const p of placements) {
    const { x, y, z } = p.position;
    const sim = worldToSimMetres(x, y, z);
    const top = y + MODEL_HEIGHT[p.model] * p.scale[1];
    // Every corner of the prop's box must be over a slab at its level (no overhang into the void).
    // Rockets stand on their plinth and stacked crates on a crate, so compare against what they rest on.
    const stacked = p.id.endsWith("-stack");
    const restsAt = p.role === "rocket" ? y - MODEL_HEIGHT.pad_deposit : y;
    for (const [cx, cz] of [[x, z] as [number, number], ...footprintCorners(p)]) {
      const h = surfaceAt(kit, cx, cz, restsAt);
      if (h === null || (!stacked && Math.abs(h - restsAt) > 0.2)) {
        problems.push(`${p.id}: footprint leaves the floor at (${cx.toFixed(2)}, ${cz.toFixed(2)})`);
        break;
      }
    }
    if (walkThrough.has(p.role)) {
      const surface = surfaceAt(kit, x, z, y) ?? 0;
      if (top > surface + FLUSH_LIMIT + 1e-6) problems.push(`${p.id}: walk-through prop top ${top.toFixed(3)} is not flush`);
      continue;
    }
    if (p.id.endsWith("-stack")) continue;
    if (distanceToNearestPath(sim.x, sim.z, layout) < p.footprint + AGENT_CLEARANCE) {
      problems.push(`${p.id}: within ${AGENT_CLEARANCE} m of a path (${distanceToNearestPath(sim.x, sim.z, layout).toFixed(2)} m)`);
    }
    for (const ramp of layout.ramps) {
      if (rampHeightAt(ramp, sim.x, sim.z, p.footprint) !== null) problems.push(`${p.id}: on ${ramp.id}`);
    }
    for (const zone of layout.fallZones) {
      if (insideRect(zone, sim.x, sim.z, p.footprint)) problems.push(`${p.id}: overhangs ${zone.id}`);
    }
    const box = footprintCorners(p);
    for (const rail of kit.rails) {
      if (Math.abs(rail.from.y - y) > 1) continue;
      if (railHitsBox(rail, box, KIT.railSize / 2)) {
        problems.push(`${p.id}: overlaps a railing`);
        break;
      }
    }
  }
  // Pairwise: nothing overlaps anything else (a rocket stands on its own plinth).
  for (let i = 0; i < solids.length; i++) {
    for (let j = i + 1; j < solids.length; j++) {
      const a = solids[i]!;
      const b = solids[j]!;
      const pair = new Set([a.role, b.role]);
      if (pair.has("rocket") && pair.has("launch-pad") && a.team === b.team) continue;
      if (Math.abs(a.position.y - b.position.y) > 2) continue;
      const gap = Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z);
      if (gap < a.footprint + b.footprint) problems.push(`${a.id} overlaps ${b.id} (${gap.toFixed(2)} < ${(a.footprint + b.footprint).toFixed(2)})`);
    }
  }
}

function checkAnchors(layout: ArenaLayout, placements: readonly PropPlacement[], problems: string[]): void {
  for (const team of [0, 1] as const) {
    const pad = ARENA_ANCHORS.pads[team];
    if (pad.topY > layout.groundY + FLUSH_LIMIT + 1e-6) problems.push(`pad ${team} top is not flush`);
  }
  for (const s of ARENA_ANCHORS.spawners) {
    const node = layout.fuelSpawns.find((f) => f.node === s.node);
    if (!node) problems.push(`spawner ${s.node} has no fuel spawn`);
    else if (s.topY > node.position.y + FLUSH_LIMIT + 1e-6) problems.push(`spawner ${s.node} top is not flush`);
  }
  if (placements.filter((p) => p.role === "beacon").length !== layout.falls.length) problems.push("one beacon per fall landing expected");
}

/** Draw calls the arena issues per tier (excluding shadow passes on high). */
export function arenaDrawCalls(tier: QualityTier, placements: readonly PropPlacement[] = arenaPlacements()): number {
  const kit = KIT_BUCKETS.length;
  const sky = 1;
  const surroundings = surroundingsDrawCalls(tier);
  const rockets = placements.filter((p) => p.role === "rocket").length;
  // All the pads together, all the spawners, and one mesh of everything built in code.
  const some = (role: PropPlacement["role"]): number => (placements.some((p) => p.role === role) ? 1 : 0);
  return kit + sky + surroundings + rockets + some("deposit-pad") + some("spawner") + 1;
}

export interface ArenaCheckReport {
  problems: string[];
  drawCalls: Record<QualityTier, number>;
  kitTriangles: number;
  rails: number;
  placements: number;
}

export function checkArena(layout: ArenaLayout = ARENA_LAYOUT): ArenaCheckReport {
  const problems: string[] = [];
  const kit = buildArenaKit(layout);
  const placements = arenaPlacements(layout);
  checkBuffers(kit, problems);
  checkRails(kit, layout, problems);
  checkPlacements(kit, layout, placements, problems);
  checkAnchors(layout, placements, problems);
  const used = new Set(placements.map((p) => p.model));
  for (const model of LOADED_MODELS) if (!used.has(model)) problems.push(`model ${model} is loaded but never placed`);
  const drawCalls = { low: arenaDrawCalls("low", placements), medium: arenaDrawCalls("medium", placements), high: arenaDrawCalls("high", placements) };
  for (const tier of ["low", "medium", "high"] as const) {
    if (drawCalls[tier] > DRAW_CALL_BUDGET) problems.push(`${tier}: ${drawCalls[tier]} draw calls exceeds ${DRAW_CALL_BUDGET}`);
  }
  if (KIT.hullDepth <= 0) problems.push("hull depth must be positive");
  const kitTriangles = KIT_BUCKETS.reduce((sum, bucket) => sum + kit.buckets[bucket].indices.length / 3, 0);
  return { problems, drawCalls, kitTriangles, rails: kit.rails.length, placements: placements.length };
}
