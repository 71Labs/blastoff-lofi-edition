import { campaign, openWorld } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { dressChapter } from "./dressing";
import { PROP_KINDS, buildProp, propRange } from "./open-props";
import { buildSurface } from "./terrain-surface";

const ch = campaign.buildChapter1();
const surface = buildSurface(ch.world.field, ch.roads);
const started = performance.now();
const dressing = dressChapter(ch, surface);
const buildMs = performance.now() - started;

const count = (pred: (p: (typeof dressing.props)[number]) => boolean) => dressing.props.filter(pred).length;
const within = (x: number, z: number, r: number) => (p: { x: number; z: number }) => Math.hypot(p.x - x, p.z - z) < r;

describe("open world dressing", () => {
  it("is the same every build, and quick", () => {
    const again = dressChapter(ch, surface);
    expect(again.props.length).toBe(dressing.props.length);
    expect(again.props.map((p) => `${p.kind}@${p.x.toFixed(2)},${p.z.toFixed(2)}`)).toEqual(dressing.props.map((p) => `${p.kind}@${p.x.toFixed(2)},${p.z.toFixed(2)}`));
    expect(again.pieces.map((p) => p.id)).toEqual(dressing.pieces.map((p) => p.id));
    if (process.env.OW_DRESSING_REPORT) {
      const kinds = new Map<string, number>();
      for (const p of dressing.props) kinds.set(p.kind, (kinds.get(p.kind) ?? 0) + 1);
      console.log(`dressing: ${dressing.props.length} props, ${dressing.pieces.length} pieces, ${dressing.mist.length} mist, ${buildMs.toFixed(0)} ms`, Object.fromEntries(kinds));
    }
    expect(buildMs).toBeLessThan(1500);
  });

  it("dresses every district", () => {
    expect(count(within(320, 385, 110))).toBeGreaterThan(40); // Thaw Cove and Meltwater Cove
    expect(count(within(320, 40, 70))).toBeGreaterThan(20); // the Motor Pool
    expect(count(within(-240, -20, 40))).toBeGreaterThan(10); // Signal Hill
    expect(count(within(-150, -200, 50))).toBeGreaterThan(10); // the Pump Station
    expect(count(within(40, -20, 65))).toBeGreaterThan(25); // Crew Quarters
    expect(count(within(0, -338, 110))).toBeGreaterThan(15); // the Launch Plaza
    expect(count((p) => p.kind === "beacon-kit")).toBe(ch.spawns.beacons.length);
    expect(count((p) => p.kind === "street-lamp")).toBeGreaterThan(10);
    expect(count((p) => p.kind.startsWith("basalt"))).toBeGreaterThan(10);
    expect(dressing.pieces.some((p) => p.id.startsWith("rail-"))).toBe(true);
    expect(dressing.mist.length).toBeGreaterThan(10);
    expect(dressing.plumes.length).toBeGreaterThan(1);
  });

  it("keeps off the roads and the sim's solids, and out of the Rocket Dock", () => {
    const vertex = (x: number, z: number) => {
      const f = ch.world.field;
      return Math.round((z - f.originZMilli / 1000) / 2) * (f.cellsX + 1) + Math.round((x - f.originXMilli / 1000) / 2);
    };
    for (const p of dressing.props) {
      if (p.kind === "beacon-kit" || p.kind === "work-lamp" || p.kind === "aviation-light" || p.kind === "oil-stain" || p.kind === "puddle") continue;
      expect(surface.roads.edge[vertex(p.x, p.z)]!, `${p.kind} at ${p.x.toFixed(1)},${p.z.toFixed(1)} on a road`).toBeGreaterThan(-0.01);
      if (p.kind.startsWith("basalt") || p.kind === "kelp") continue;
      expect(openWorld.groundFooting(ch.world, Math.round(p.x * 1000), Math.round(p.z * 1000)), `${p.kind} at ${p.x.toFixed(1)},${p.z.toFixed(1)}`).toBe(openWorld.FOOTING.land);
      expect(Math.abs(p.x) < 20 && p.z > -352 && p.z < -308, `${p.kind} in the dock`).toBe(false);
    }
  });

  it("builds every kind small", () => {
    for (const kind of PROP_KINDS) {
      const { solid, glow } = buildProp(kind);
      expect(solid, kind).not.toBeNull();
      const tris = ((solid?.getIndex()?.count ?? 0) + (glow?.getIndex()?.count ?? 0)) / 3;
      // Small things stay small; towers and the bar may spend more.
      expect(tris, kind).toBeLessThan(propRange(kind) === "small" ? 1400 : 3200);
      solid?.dispose();
      glow?.dispose();
    }
  });
});
