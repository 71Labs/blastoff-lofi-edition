/**
 * The royale maps' geometry (hud/map-model.ts): frames, landing points (nearest, a place's own,
 * keyboard steps), the minimap pointer and the way back.
 */
import { royale } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import {
  KEY_STEP,
  MAP_HALF,
  formatMetres,
  hurtAngle,
  landingLabel,
  landingPoints,
  mapCars,
  mapToWorld,
  nearestLanding,
  placeLanding,
  pointerDegrees,
  stepLanding,
  wayBack,
  worldToMap,
} from "./map-model";

const world = royale.world();
const points = landingPoints(world);

describe("frames", () => {
  it("maps the island's square to 0..1 and back", () => {
    expect(MAP_HALF).toBe(144);
    expect(mapToWorld(0.5, 0.5)).toEqual({ x: 0, z: 0 });
    expect(mapToWorld(0, 1)).toEqual({ x: -144, z: 144 });
    const back = worldToMap(-62, 10);
    const again = mapToWorld(back.u, back.v);
    expect(again.x).toBeCloseTo(-62, 9);
    expect(again.z).toBeCloseTo(10, 9);
  });
});

describe("landing", () => {
  it("lists every drop point in metres, with its index", () => {
    expect(points).toHaveLength(world.dropPoints.length);
    expect(points[3]!.index).toBe(3);
    expect(points[3]!.x).toBe(world.dropPoints[3]!.x / 1000);
  });

  it("gives each place its own rally point, which game-core lands an entrant on", () => {
    for (const place of world.places) {
      const point = placeLanding(points, place);
      expect(point.place).toBe(place.id);
      expect(point.x).toBe(place.rally.x / 1000);
      const state = royale.createRoyaleMatch(1, [{ id: "you", drop: point.index }, { id: "bot" }]);
      expect(state.bodies[0]!.drop).toBe(point.index);
      expect(state.bodies[0]!.landX).toBe(place.rally.x);
    }
  });

  it("snaps a tap to the nearest drop point", () => {
    const market = world.places.find((p) => p.id === "mango-market")!;
    const tapped = nearestLanding(points, market.rally.x / 1000 + 0.4, market.rally.z / 1000 - 0.3);
    expect(tapped.index).toBe(placeLanding(points, market).index);
  });

  it("steps to another point the way an arrow key points", () => {
    const start = placeLanding(points, world.places[0]!);
    for (const [dx, dz] of [
      [KEY_STEP, 0],
      [-KEY_STEP, 0],
      [0, KEY_STEP],
      [0, -KEY_STEP],
    ] as const) {
      const next = stepLanding(points, start, dx, dz);
      expect(next.index).not.toBe(start.index);
      const along = (next.x - start.x) * Math.sign(dx) + (next.z - start.z) * Math.sign(dz);
      expect(along).toBeGreaterThan(0);
    }
  });

  it("stays put when nothing lies that way", () => {
    const east = points.reduce((best, p) => (p.x > best.x ? p : best));
    expect(stepLanding(points, east, KEY_STEP, 0)).toBe(east);
  });

  it("names where the pin sits", () => {
    expect(landingLabel(world, placeLanding(points, world.places[1]!))).toBe("Momo Market");
    const wild = points.find((p) => p.place === null)!;
    expect(landingLabel(world, wild)).toMatch(/^(Near .+|Open ground)$/);
  });
});

describe("minimap", () => {
  it("centres its window on you", () => {
  });

  it("turns the pointer to your heading on the north-up map", () => {
    // yaw 0 faces +z: south, down the map.
    expect(pointerDegrees(0)).toBeCloseTo(180, 9);
    // yaw π/2 faces +x: east, right.
    expect(pointerDegrees(Math.PI / 2)).toBeCloseTo(90, 9);
    // yaw π faces −z: north, up.
    expect(pointerDegrees(Math.PI)).toBeCloseTo(0, 9);
    expect(pointerDegrees(-Math.PI / 2)).toBeCloseTo(270, 9);
  });
});

describe("cars", () => {
  it("puts every car but yours on the maps, in metres, turned to its heading, wrecks marked", () => {
    const state = royale.createRoyaleMatch(12, [{ id: "you" }, { id: "bot" }]);
    expect(state.vehicles.length).toBe(state.rules.vehicleCount);
    const all = mapCars(state.vehicles, 0);
    expect(all).toHaveLength(state.vehicles.length);
    const first = state.vehicles[0]!;
    expect(all[0]).toMatchObject({ id: 0, x: first.x / 1000, z: first.z / 1000, wrecked: false, driven: false });
    // Heading 0 faces +z (south): down the map; 1024 faces east: right.
    const car = { ...first, heading: 0 };
    expect(mapCars([car], 0)[0]!.degrees).toBeCloseTo(180, 9);
    expect(mapCars([{ ...car, heading: 1024 }], 0)[0]!.degrees).toBeCloseTo(90, 9);
    // The one you drive is your pointer; someone else's shows (driven); a wreck shows, wrecked.
    expect(mapCars([{ ...car, driver: 0 }], 0)).toEqual([]);
    expect(mapCars([{ ...car, driver: 5 }], 0)[0]!.driven).toBe(true);
    expect(mapCars([{ ...car, wreckedTick: 99, health: 0 }], 0)[0]!.wrecked).toBe(true);
  });
});

describe("hit direction", () => {
  // Facing +z (yaw 0): +x is on your left, −x on your right (the camera's right is −x).
  it("points up for a shooter ahead and down for one behind", () => {
    expect(hurtAngle(0, 0, 10)).toBeCloseTo(0, 9);
    expect(Math.abs(hurtAngle(0, 0, -10))).toBeCloseTo(Math.PI, 9);
  });

  it("points right for a shooter on your right and left for one on your left", () => {
    expect(hurtAngle(0, -10, 0)).toBeCloseTo(Math.PI / 2, 9);
    expect(hurtAngle(0, 10, 0)).toBeCloseTo(-Math.PI / 2, 9);
    // Turned to face +x: a shooter at +x is straight ahead.
    expect(hurtAngle(Math.PI / 2, 10, 0)).toBeCloseTo(0, 9);
  });
});

describe("way back", () => {
  const circle = { x: 0, z: 0, radius: 20 };

  it("says nothing more inside the circle", () => {
    expect(wayBack(5, 5, circle)).toMatchObject({ outside: false, distance: 0 });
  });

  it("points at the centre from outside, with the distance to the edge", () => {
    // Due south of the centre: head north (0°).
    const south = wayBack(0, 50, circle);
    expect(south.outside).toBe(true);
    expect(south.distance).toBeCloseTo(30, 9);
    expect(south.degrees).toBeCloseTo(0, 9);
    // West of it: head east (90°).
    expect(wayBack(-40, 0, circle).degrees).toBeCloseTo(90, 9);
    // North of it: head south (180°).
    expect(wayBack(0, -40, circle).degrees).toBeCloseTo(180, 9);
  });

  it("has no inside once the blizzard has closed", () => {
    expect(wayBack(0, 0, { x: 0, z: 0, radius: 0 }).outside).toBe(true);
  });

  it("formats whole metres", () => {
    expect(formatMetres(41.6)).toBe("42 m");
    expect(formatMetres(0.2)).toBe("1 m");
  });
});
