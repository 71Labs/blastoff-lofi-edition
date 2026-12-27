/**
 * The deck dressing never sits on or intrudes into walkable space: over every slab and
 * ramp in ARENA_LAYOUT, the 2.3 m of head room above the surface stays clear. Builds the
 * real merged meshes (headless) and checks every triangle, widened by how far the shaders
 * can move it, plus the seagulls' orbits and every steam puff over its life. Also pins the
 * per-tier draw calls and the particle budget.
 */
import { ARENA_LAYOUT, surfaceHeightsAt } from "@lofi/game-core";
import type { BufferGeometry } from "three";
import { describe, expect, it } from "vitest";
import { QUALITY_PRESETS } from "../session/quality";
import { worldToSimMetres } from "../world/coords";
import {
  ARENA_DRESSING,
  GULL,
  HEADROOM,
  MOTION,
  buildDressing,
  dressingDrawCalls,
  dressingSolids,
  dressingTier,
  gullPosition,
  puffAt,
  steamPuffs,
} from "./dressing";
import {
  HALO_SCALE,
  buildFoliageGeometryMerged,
  buildGullsGeometry,
  buildHaloGeometry,
  buildLightsGeometry,
  buildTimberGeometry,
  buildSteamGeometry,
  bulbSpots,
} from "./dressing-meshes";

/** Points this far below a walking surface are inside or under its slab, never in the way. */
const UNDER = 0.02;
/** Sample spacing along triangle edges, metres. */
const STEP = 0.1;

/** Walkable surface heights over or under world (x, z): slabs and ramps, from game-core. */
function surfacesAt(x: number, z: number): number[] {
  const sim = worldToSimMetres(x, 0, z);
  return surfaceHeightsAt(sim.x, sim.z, ARENA_LAYOUT);
}

/** Where a point (grown by `margin` in every direction) breaks into walkable head room, or null. */
function intrusion(x: number, y: number, z: number, margin: number): string | null {
  const offsets: [number, number][] = margin > 0 ? [[0, 0], [margin, 0], [-margin, 0], [0, margin], [0, -margin], [margin, margin], [-margin, -margin], [margin, -margin], [-margin, margin]] : [[0, 0]];
  for (const [dx, dz] of offsets) {
    for (const h of surfacesAt(x + dx, z + dz)) {
      if (y + margin > h - UNDER && y - margin < h + HEADROOM) return `(${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}) +/-${margin.toFixed(2)} over a surface at ${h.toFixed(2)}`;
    }
  }
  return null;
}

/** Every triangle of a merged geometry, sampled along its edges and at its centroid. */
function geometryIntrusions(geometry: BufferGeometry, label: string, limit = 5): string[] {
  const pos = geometry.getAttribute("position");
  const anim = geometry.getAttribute("aAnim");
  const index = geometry.getIndex()!;
  const reach = (i: number): number => (anim ? Math.abs(anim.getX(i)) + Math.abs(anim.getY(i)) + Math.abs(anim.getZ(i)) * MOTION.swayReach : 0);
  const problems: string[] = [];
  const seen = new Set<string>();
  for (let t = 0; t < index.count && problems.length < limit; t += 3) {
    const ids = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    const margin = Math.max(...ids.map(reach));
    const p = ids.map((i) => [pos.getX(i), pos.getY(i), pos.getZ(i)] as const);
    const samples: (readonly [number, number, number])[] = [[(p[0]![0] + p[1]![0] + p[2]![0]) / 3, (p[0]![1] + p[1]![1] + p[2]![1]) / 3, (p[0]![2] + p[1]![2] + p[2]![2]) / 3]];
    for (let e = 0; e < 3; e++) {
      const a = p[e]!;
      const b = p[(e + 1) % 3]!;
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / STEP));
      for (let k = 0; k < n; k++) samples.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, a[2] + ((b[2] - a[2]) * k) / n]);
    }
    for (const [x, y, z] of samples) {
      const hit = intrusion(x, y, z, margin);
      if (hit && !seen.has(hit)) {
        seen.add(hit);
        problems.push(`${label}: ${hit}`);
        break;
      }
    }
  }
  return problems;
}

const triangles = (g: BufferGeometry): number => g.getIndex()!.count / 3;

describe("arena dressing", () => {
  it("is pure and deterministic", () => {
    expect(JSON.stringify(buildDressing())).toBe(JSON.stringify(ARENA_DRESSING));
  });

  it("detects intrusions (the check itself): yard, deck, ramp, and clear spots", () => {
    // On the yard at chest height, on the deck at head height, on a ramp's middle.
    expect(intrusion(0, 1, 0, 0)).not.toBeNull();
    expect(intrusion(8, 3.2 + 2.2, 0, 0)).not.toBeNull();
    expect(intrusion(4, 1.6 + 1, 8, 0)).not.toBeNull();
    // A margin reaches in from just outside the yard's lower-lane edge (x = -10.5).
    expect(intrusion(-10.6, 0.5, 0, 0)).toBeNull();
    expect(intrusion(-10.6, 0.5, 0, 0.2)).not.toBeNull();
    // Clear: above head room on the yard, under the deck, out over the void.
    expect(intrusion(0, 2.4, 0, 0)).toBeNull();
    expect(intrusion(8, 2.2, 0, 0)).toBeNull();
    expect(intrusion(12, 1, 0, 0)).toBeNull();
  });

  it("keeps the static dressing out of walkable head room (every triangle, with its motion)", () => {
    const timber = buildTimberGeometry(ARENA_DRESSING);
    const foliage = buildFoliageGeometryMerged(ARENA_DRESSING);
    expect(geometryIntrusions(timber, "timber")).toEqual([]);
    expect(geometryIntrusions(foliage, "foliage")).toEqual([]);
    timber.dispose();
    foliage.dispose();
  });

  it("keeps the string lights and their glow out of walkable head room", () => {
    const lights = buildLightsGeometry(ARENA_DRESSING);
    expect(geometryIntrusions(lights, "lights")).toEqual([]);
    lights.dispose();
    // A halo is a camera-facing quad of HALO_SCALE x the bulb's radius, pulled half that toward the camera.
    for (const b of bulbSpots(ARENA_DRESSING)) {
      expect(intrusion(b.x, b.y, b.z, b.radius * HALO_SCALE * 1.5), `halo at ${b.x.toFixed(2)}, ${b.y.toFixed(2)}, ${b.z.toFixed(2)}`).toBeNull();
    }
  });

  it("flies every seagull clear of head room for a whole orbit", () => {
    for (const g of ARENA_DRESSING.gulls) {
      const period = (Math.PI * 2) / Math.abs(g.speed);
      for (let k = 0; k <= 240; k++) {
        const p = gullPosition(g, (period * k) / 240);
        expect(intrusion(p.x, p.y, p.z, GULL.span / 2), g.id).toBeNull();
      }
    }
  });

  it("vents steam only off the deck, inside a rocket's solid footprint, or above head room", () => {
    const puffs = steamPuffs(ARENA_DRESSING.steam, 24);
    expect(puffs.length).toBe(24);
    for (const p of puffs) {
      const source = ARENA_DRESSING.steam.find((s) => s.team === p.team)!;
      for (let k = 0; k <= 100; k++) {
        const s = puffAt(p, k / 100);
        if (s.alpha < 0.01) continue;
        const fromAxis = Math.hypot(s.x - source.base.x, s.z - source.base.z) + s.size;
        const insideRocket = fromAxis <= source.solidRadius + 1e-9 && s.y - s.size >= source.base.y - 0.05;
        if (!insideRocket) expect(intrusion(s.x, s.y, s.z, s.size), `${p.kind} puff of team ${p.team} at u=${k / 100}`).toBeNull();
      }
    }
  });

  it("gives the chase camera a solid for every tall piece, all off the walkable floor", () => {
    const solids = dressingSolids();
    expect(solids.length).toBe(ARENA_DRESSING.gantries.length + ARENA_DRESSING.masts.length + ARENA_DRESSING.flags.length + ARENA_DRESSING.plants.filter((p) => p.kind === "pine").length);
    for (const s of solids) {
      expect(s.height).toBeGreaterThanOrEqual(1.5);
      // The column's axis stands off every walkable surface (its radius may overhang the edge).
      expect(surfacesAt(s.x, s.z), `solid at ${s.x.toFixed(2)}, ${s.z.toFixed(2)}`).toEqual([]);
    }
  });

  it("stays within the draw-call and particle budgets on every tier", () => {
    const low = dressingTier("low", QUALITY_PRESETS.low.maxParticles);
    const medium = dressingTier("medium", QUALITY_PRESETS.medium.maxParticles);
    const high = dressingTier("high", QUALITY_PRESETS.high.maxParticles);
    // Low: only the static dressing (no birds, snow, steam or lights, nothing animated).
    expect(low).toMatchObject({ lights: false, gulls: 0, snow: 0, steam: 0, animate: false });
    expect(dressingDrawCalls(low)).toBeLessThanOrEqual(4);
    expect(dressingDrawCalls(medium)).toBeLessThanOrEqual(8);
    expect(dressingDrawCalls(high)).toBeLessThanOrEqual(8);
    for (const [tier, t] of [["medium", medium], ["high", high]] as const) {
      expect(t.lights).toBe(true);
      expect(t.gulls).toBeGreaterThanOrEqual(3);
      expect(t.gulls).toBeLessThanOrEqual(ARENA_DRESSING.gulls.length);
      expect(t.steam).toBeGreaterThan(0);
      expect(t.steam).toBeLessThanOrEqual(QUALITY_PRESETS[tier].maxParticles / 4);
    }
  });

  it("builds every mesh with finite data and modest triangle counts", () => {
    const tier = dressingTier("high", QUALITY_PRESETS.high.maxParticles);
    const meshes: [string, BufferGeometry, number][] = [
      ["timber", buildTimberGeometry(ARENA_DRESSING), 60_000],
      ["foliage", buildFoliageGeometryMerged(ARENA_DRESSING), 30_000],
      ["lights", buildLightsGeometry(ARENA_DRESSING), 15_000],
      ["halos", buildHaloGeometry(ARENA_DRESSING), 1_000],
      ["gulls", buildGullsGeometry(ARENA_DRESSING.gulls.slice(0, tier.gulls)), 2_000],
      ["steam", buildSteamGeometry(steamPuffs(ARENA_DRESSING.steam, tier.steam)), 100],
    ];
    for (const [name, geometry, budget] of meshes) {
      expect(triangles(geometry), name).toBeGreaterThan(0);
      expect(triangles(geometry), name).toBeLessThanOrEqual(budget);
      for (const attribute of Object.values(geometry.attributes)) {
        expect(Array.from(attribute.array as Float32Array).every(Number.isFinite), name).toBe(true);
      }
      geometry.dispose();
    }
  });
});
