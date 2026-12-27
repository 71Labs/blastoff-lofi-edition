/**
 * Unit tests for the deck's readability cues (cues.ts) and how the kit bakes them
 * (kit.ts): team halves, contact shade, the fall lip, lane chevrons and the glow rules
 * for deposit rings and fuel spawners. Run with every web-side test (see
 * session/__tests__/vitest.config.mjs).
 */
import { describe, expect, it } from "vitest";
import { ARENA_LAYOUT } from "@lofi/game-core";
import { nodeToWorld } from "../world/coords";
import { TEAM_COLORS } from "../world/palette";
import { checkArena } from "./checks";
import {
  DEPOSIT_PULSE,
  TEAM_HALF,
  advancePhase,
  carrierProximity,
  depositGlow,
  depositPulseHz,
  nearestCarrierDistance,
  occlusionFalloff,
  pulseWave,
  spawnerGlow,
  teamHalf,
  teamTintFactor,
  type CarrierLike,
} from "./cues";
import { ARENA_ANCHORS } from "./anchors";
import { GLOW_SHAPE, glowBuffers } from "./glow";
import { KIT, KIT_BUCKETS, buildArenaKit, hexToLinear, teamLean, worldSlabs } from "./kit";
import { floorContacts } from "./placements";

describe("team halves", () => {
  it("is neutral on the centre band and full toward each base", () => {
    expect(teamHalf(0).weight).toBe(0);
    expect(teamHalf(TEAM_HALF.neutral).weight).toBe(0);
    expect(teamHalf(16)).toEqual({ team: 0, weight: 1 });
    expect(teamHalf(-16)).toEqual({ team: 1, weight: 1 });
    expect(teamHalf(6).weight).toBeGreaterThan(0);
    expect(teamHalf(6).weight).toBeLessThan(1);
  });

  it("leans each half toward its own team colour without darkening it", () => {
    const home = teamLean(14);
    const away = teamLean(-14);
    // The home half leans to ice blue, the rivals' to coral.
    expect(home[2]).toBeGreaterThan(home[0]);
    expect(away[0]).toBeGreaterThan(away[2]);
    for (const c of [...home, ...away]) {
      expect(c).toBeGreaterThan(1 - TEAM_HALF.strength - 1e-9);
      expect(c).toBeLessThanOrEqual(1 + 2 * TEAM_HALF.strength + 1e-9);
    }
    // Same luminance-weighted brightness as untinted floor (a hue lean, not a shade).
    const lum = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    const team = (t: 0 | 1) => hexToLinear(TEAM_COLORS[t]);
    expect(lum(teamTintFactor(team(0), 1))).toBeCloseTo(1, 1);
    expect(lum(teamTintFactor(team(1), 1))).toBeCloseTo(1, 1);
    expect(teamLean(0)).toEqual([1, 1, 1]);
  });
});

describe("deposit ring pulse", () => {
  it("idles with no carrier or a far one, and speeds up as a carrier comes home", () => {
    expect(depositPulseHz(null)).toBe(DEPOSIT_PULSE.idleHz);
    expect(depositPulseHz(DEPOSIT_PULSE.farMetres + 5)).toBe(DEPOSIT_PULSE.idleHz);
    expect(depositPulseHz(0)).toBe(DEPOSIT_PULSE.nearHz);
    expect(depositPulseHz(DEPOSIT_PULSE.nearMetres)).toBe(DEPOSIT_PULSE.nearHz);
    let last = 0;
    for (let d = DEPOSIT_PULSE.farMetres; d >= 0; d -= 0.5) {
      const hz = depositPulseHz(d);
      expect(hz).toBeGreaterThanOrEqual(last);
      last = hz;
    }
    expect(carrierProximity(8)).toBeGreaterThan(0);
    expect(carrierProximity(8)).toBeLessThan(1);
  });

  it("keeps the wave continuous when the rate changes", () => {
    let phase = 0.9;
    phase = advancePhase(phase, 0.05, 2); // 0.9 + 0.1 wraps to 0
    expect(phase).toBeCloseTo(0, 9);
    expect(advancePhase(0.25, -1, 3)).toBe(0.25);
    expect(advancePhase(0.25, Number.NaN, 3)).toBe(0.25);
    expect(pulseWave(0)).toBeCloseTo(0, 9);
    expect(pulseWave(0.5)).toBeCloseTo(1, 9);
  });

  it("finds the nearest own carrier with fuel, ignoring rivals, empty hands and knocked-down agents", () => {
    const at = (team: 0 | 1, carrying: number, x: number, z: number, knocked = false): CarrierLike => ({ team, carrying, knocked, position: { x, z } });
    const actors = [at(0, 0, 0, 1), at(1, 3, 0, 2), at(0, 2, 0, 9), at(0, 1, 0, 4, true), at(0, 1, 3, 4)];
    expect(nearestCarrierDistance(actors, 0, 0, 0)).toBeCloseTo(5, 9);
    expect(nearestCarrierDistance(actors, 1, 0, 0)).toBeCloseTo(2, 9);
    expect(nearestCarrierDistance(actors.slice(0, 2), 0, 0, 0)).toBeNull();
    expect(nearestCarrierDistance(actors, 0, 0, 0, 3)).toBeCloseTo(9, 9);
  });

  it("glows brighter as a carrier nears; reduced motion and low tier hold a steady glow", () => {
    const far = depositGlow(0, 0.5, true);
    const near = depositGlow(1, 0.5, true);
    expect(near.halo).toBeGreaterThan(far.halo);
    expect(near.column).toBeGreaterThan(far.column);
    // Animated: the wave moves it. Static: it doesn't.
    expect(depositGlow(0.5, 1, true).halo).toBeGreaterThan(depositGlow(0.5, 0, true).halo);
    expect(depositGlow(0.5, 1, false)).toEqual(depositGlow(0.5, 0, false));
    expect(depositGlow(1, 0, false).halo).toBeGreaterThan(depositGlow(0, 0, false).halo);
  });
});

describe("fuel spawner glow", () => {
  it("shows a beam while a cell waits and only a dim halo while it respawns", () => {
    const ready = spawnerGlow(true, 0.5, 0, true);
    const waiting = spawnerGlow(false, 0.5, 0, true);
    expect(ready.column).toBeGreaterThan(0.75);
    expect(waiting.column).toBe(0);
    expect(waiting.halo).toBeLessThan(ready.halo / 2);
    // A new cell flares it; reduced motion holds still.
    expect(spawnerGlow(true, 0.5, 1, true).halo).toBeGreaterThan(ready.halo);
    expect(spawnerGlow(true, 0, 0, false)).toEqual(spawnerGlow(true, 1, 0, false));
  });
});

describe("glow mesh", () => {
  it("gives each deposit ring and spawner its own slots and keeps every halo on its floor", () => {
    const glow = glowBuffers();
    expect(glow.slotCount).toBe(4 + ARENA_ANCHORS.spawners.length * 2);
    expect(new Set(glow.slots).size).toBe(glow.slotCount);
    const slabs = worldSlabs();
    let flat = 0;
    for (let i = 0; i < glow.slots.length; i++) {
      if (glow.uprights[i] !== 0) continue;
      flat++;
      const [x, y, z] = [glow.positions[i * 3]!, glow.positions[i * 3 + 1]! - GLOW_SHAPE.lift, glow.positions[i * 3 + 2]!];
      const onFloor = slabs.some((s) => Math.abs(s.top - y) < 1e-6 && x >= s.minX - 1e-6 && x <= s.maxX + 1e-6 && z >= s.minZ - 1e-6 && z <= s.maxZ + 1e-6);
      expect(onFloor, `halo vertex over the air at (${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)})`).toBe(true);
    }
    expect(flat).toBeGreaterThan(0);
  });
});

describe("contact shade", () => {
  it("is full at contact and gone at its reach", () => {
    expect(occlusionFalloff(0, 1)).toBe(1);
    expect(occlusionFalloff(-1, 1)).toBe(1);
    expect(occlusionFalloff(1, 1)).toBe(0);
    expect(occlusionFalloff(0.5, 1)).toBeCloseTo(0.5, 9);
    expect(occlusionFalloff(0.5, 0)).toBe(0);
  });
});

describe("baked floor cues", () => {
  const kit = buildArenaKit(ARENA_LAYOUT, { contacts: floorContacts("full") });
  const floor = kit.buckets.floor;
  const colourAt = (x: number, z: number, y = 0): number[] => {
    for (let i = 0; i < floor.positions.length / 3; i++) {
      if (Math.abs(floor.positions[i * 3]! - x) < 1e-6 && Math.abs(floor.positions[i * 3 + 1]! - y) < 1e-6 && Math.abs(floor.positions[i * 3 + 2]! - z) < 1e-6) {
        return [floor.colors[i * 3]!, floor.colors[i * 3 + 1]!, floor.colors[i * 3 + 2]!];
      }
    }
    throw new Error(`no floor vertex at ${x}, ${z}`);
  };

  it("passes the arena self-checks", () => {
    expect(checkArena().problems).toEqual([]);
  });

  it("tints the halves toward their team colours", () => {
    const home = colourAt(-5, 13);
    const away = colourAt(-5, -13);
    expect(away[0]! / away[2]!).toBeGreaterThan(home[0]! / home[2]!);
  });

  it("shades the floor under a railing more than open floor", () => {
    // The yard's outer edge (world x = -10.5) is railed; x = -6 is open floor.
    const open = colourAt(-6, 5);
    const railed = colourAt(-10.5, 5);
    const sum = (c: number[]) => c[0]! + c[1]! + c[2]!;
    expect(sum(railed)).toBeLessThan(sum(open) * 0.85);
  });

  it("puts a glowing lip only on the edge an agent can fall from", () => {
    expect(kit.lips.length).toBeGreaterThan(0);
    const deckY = ARENA_LAYOUT.upperY;
    for (const lip of kit.lips) for (const c of lip.corners) expect(c.y).toBeCloseTo(deckY + KIT.decalLift, 6);
    // Its paint goes past white (the glow patch reads that as emission); railings don't.
    const paint = kit.buckets.paint.colors;
    expect(Math.max(...paint)).toBeGreaterThan(1.2);
  });

  it("points every lane chevron toward its own team's base", () => {
    expect(kit.chevrons.length).toBeGreaterThan(10);
    for (const team of [0, 1] as const) {
      const base = nodeToWorld(ARENA_LAYOUT.bases[team].node);
      const own = kit.chevrons.filter((c) => c.team === team);
      expect(own.length).toBeGreaterThan(5);
      for (const c of own) {
        // On its own half, heading home (toward the base's side of the arena).
        expect(Math.sign(c.centre.z)).toBe(Math.sign(base.z));
        expect(Math.sign(c.dir.z) === Math.sign(base.z) || Math.abs(c.dir.z) < 1e-6).toBe(true);
        expect(Math.hypot(c.centre.x - base.x, c.centre.z - base.z)).toBeGreaterThan(ARENA_LAYOUT.bases[team].pad.radius);
      }
    }
  });

  it("adds one draw call for the decals (the kit stays one mesh per material)", () => {
    expect(KIT_BUCKETS).toHaveLength(7);
    expect(kit.buckets.decal.indices.length).toBeGreaterThan(0);
  });
});
