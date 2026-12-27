/**
 * The open world's map (map-view.ts) on chapter 1: what it marks and when (beacons lit, camps
 * cleared, found caches and fragments, the crew, the parked car, the objective), where a world
 * point falls on the baked picture (the manifest's bounds cover the field), the minimap's turn
 * and its rim, and the full map's zoom and pan kept over the island.
 */
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { campaign } from "@lofi/game-core";
import { CAMPAIGN_MAP } from "./campaign-map-manifest";
import { mapBounds } from "./map-art";
import { MAX_ZOOM, clampView, mapMarks, mapUv, minimapTurn, pointerTurn, rimClamp, turnPoint, windowToWorld, worldToWindow, zoomAbout } from "./map-view";

const ch = campaign.buildChapter1();
const B = CAMPAIGN_MAP.bounds;

describe("the map's marks", () => {
  it("marks every beacon, the trials, the shoals, the camps and bosses and the objective at a new game", () => {
    const s = campaign.createWorldState(ch);
    const marks = mapMarks(ch, s);
    const count = (k: string) => marks.filter((m) => m.kind === k).length;
    expect(count("beacon")).toBe(ch.objects.beacons.length);
    expect(marks.filter((m) => m.kind === "beacon").every((m) => !m.done && m.index >= 0)).toBe(true);
    expect(count("trial")).toBe(ch.trials.length);
    expect(count("shoal")).toBe(ch.fishing!.shoals.length);
    expect(count("camp") + count("boss") + count("outpost")).toBe(ch.encounters.defs.filter((d) => d.kind !== "patrol").length);
    expect(count("outpost")).toBe(campaign.CH1_OUTPOSTS.length);
    expect(marks.filter((m) => m.kind === "outpost").every((m) => m.stage === "held" && !m.done)).toBe(true);
    // The Undercroft isn't on the map until it's found.
    expect(count("secret")).toBe(0);
    expect(count("boss")).toBeGreaterThan(0);
    expect(count("cache") + count("fragment") + count("car")).toBe(0);
    expect(count("objective")).toBe(1);
    // The crew present, not the props.
    expect(marks.filter((m) => m.kind === "crew").every((m) => ch.story!.npcs.some((n) => n.name === m.label && n.kind !== "prop"))).toBe(true);
    // Every mark is on the picture.
    for (const m of marks) {
      const { u, v } = mapUv(B, m.x, m.z);
      expect(u, m.key).toBeGreaterThanOrEqual(0);
      expect(u, m.key).toBeLessThanOrEqual(1);
      expect(v, m.key).toBeGreaterThanOrEqual(0);
      expect(v, m.key).toBeLessThanOrEqual(1);
    }
  });

  it("lights a beacon, greys a cleared camp, adds what you've found and your parked car", () => {
    const s = campaign.createWorldState(ch);
    const b = ch.objects.beacons[1]!;
    s.props.used[b.interactable] = 1;
    const camp = ch.encounters.defs.find((d) => d.kind === "camp")!;
    s.cleared.push(camp.id);
    const cache = ch.objects.interactables.findIndex((it) => it.kind === "cache");
    s.props.used[cache] = 1;
    s.props.fragments[0] = 1;
    const marks = mapMarks(ch, s, 0);
    expect(marks.find((m) => m.key === "beacon:1")!.done).toBe(true);
    expect(marks.find((m) => m.key === `camp:${camp.id}`)!.done).toBe(true);
    expect(marks.filter((m) => m.kind === "cache")).toHaveLength(1);
    expect(marks.filter((m) => m.kind === "fragment")).toHaveLength(1);
    const car = marks.find((m) => m.kind === "car")!;
    expect(car.x).toBeCloseTo(s.vehicles[0]!.x / 1000);
    // Not while you drive it.
    s.player.mode = "drive";
    expect(mapMarks(ch, s, 0).some((m) => m.kind === "car")).toBe(false);
  });
});

describe("the outposts and the secret", () => {
  it("marks an outpost held, cleared, then taken; the Undercroft's cave only once it's been found", () => {
    const s = campaign.createWorldState(ch);
    const id = campaign.CH1_OUTPOSTS[2]!.id;
    const outpost = () => mapMarks(ch, s).find((m) => m.key === `outpost:${id}`)!;
    expect(outpost().stage).toBe("held");
    s.cleared.push(id);
    expect(outpost().stage).toBe("cleared");
    expect(outpost().done).toBe(false);
    campaign.setFlag(s.flags, campaign.outpostFlag(id));
    expect(outpost().stage).toBe("raised");
    expect(outpost().done).toBe(true);
    // Its cave's flag (the wall blown) isn't enough: standing in the chamber is.
    campaign.setFlag(s.flags, campaign.CH1_UNDERCROFT_FLAGS.wall);
    expect(mapMarks(ch, s).some((m) => m.kind === "secret")).toBe(false);
    campaign.setFlag(s.flags, campaign.CH1_UNDERCROFT_FLAGS.found);
    const secret = mapMarks(ch, s).find((m) => m.kind === "secret")!;
    expect(secret.label).toBe("The Undercroft");
    // At its way in: the sea cave's cracked rock on the heights.
    const door = ch.objects.doors.find((d) => d.id === campaign.CH1_UNDERCROFT_IDS.door)!;
    expect(Math.hypot(secret.x - door.a.x / 1000, secret.z - (door.a.z + door.b.z) / 2000)).toBeLessThan(1);
  });
});

describe("the baked picture", () => {
  it("was baked for this world (re-bake with scripts/map/bake.mjs after a world change)", () => {
    // The manifest's world hash and version are the chapter's own; a changed world fails here until it's re-baked.
    expect(CAMPAIGN_MAP.worldHash).toBe(ch.hash);
    expect(CAMPAIGN_MAP.version).toBe(ch.version);
    expect(CAMPAIGN_MAP.chapter).toBe(ch.id);
    // Every size is there, each named by its own content's hash.
    for (const file of Object.values(CAMPAIGN_MAP.files)) {
      expect(file).toMatch(/^\/maps\/campaign-ch1-(1024|2048|4096)-[0-9a-f]{10}\.webp$/);
      expect(existsSync(new URL(`../../../public${file}`, import.meta.url)), file).toBe(true);
    }
  });
});

describe("the picture and the minimap", () => {
  it("covers the chapter's field, north up", () => {
    expect(B).toEqual(mapBounds(ch));
    expect(mapUv(B, B.minX, B.minZ)).toEqual({ u: 0, v: 0 });
    expect(mapUv(B, B.minX + B.size, B.minZ + B.size / 2)).toEqual({ u: 1, v: 0.5 });
    expect(CAMPAIGN_MAP.files[2048]).toMatch(/^\/maps\/campaign-ch1-2048-[0-9a-f]+\.webp$/);
  });

  it("turns so the way you look is up, and keeps a far mark on the rim", () => {
    // Looking north (-z: yaw pi), a point north of you is straight up.
    const north = turnPoint(0, -10, minimapTurn(Math.PI));
    expect(north.x).toBeCloseTo(0);
    expect(north.y).toBeCloseTo(-10);
    // Looking east (+x: yaw pi/2), a point east of you is up; north is to the left.
    const east = turnPoint(10, 0, minimapTurn(Math.PI / 2));
    expect(east.x).toBeCloseTo(0);
    expect(east.y).toBeCloseTo(-10);
    expect(turnPoint(0, -10, minimapTurn(Math.PI / 2)).x).toBeCloseTo(-10);
    expect(rimClamp(3, 4, 10)).toEqual({ x: 3, y: 4, clamped: false });
    const rim = rimClamp(30, 40, 10);
    expect(rim.clamped).toBe(true);
    expect(Math.hypot(rim.x, rim.y)).toBeCloseTo(10);
    // The full map's pointer: looking east turns it a quarter clockwise.
    expect(pointerTurn(Math.PI / 2)).toBeCloseTo(Math.PI / 2);
    expect(pointerTurn(Math.PI)).toBeCloseTo(0);
  });
});

describe("the full map's view", () => {
  it("zooms about a point, pans, and stays over the island", () => {
    const whole = clampView(B, { zoom: 1, cx: 300, cz: -300 });
    expect(whole).toEqual({ zoom: 1, cx: B.minX + B.size / 2, cz: B.minZ + B.size / 2 });
    // The point under the pointer stays put as it zooms.
    const side = 600;
    const at = windowToWorld(B, whole, side, 450, 150);
    const zoomed = zoomAbout(B, whole, 2, at.x, at.z);
    const back = worldToWindow(B, zoomed, side, at.x, at.z);
    expect(back.x).toBeCloseTo(450);
    expect(back.y).toBeCloseTo(150);
    expect(zoomAbout(B, zoomed, 100, 0, 0).zoom).toBe(MAX_ZOOM);
    // Panned off the edge: held at it.
    const edge = clampView(B, { zoom: 4, cx: -10_000, cz: 0 });
    expect(edge.cx).toBeCloseTo(B.minX + B.size / 8);
  });
});
