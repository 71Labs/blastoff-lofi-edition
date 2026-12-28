/** The match's cars wear the open world's models: that only works while both games' cars are the same size. */
import { openWorld, royale } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { CAR_NEAR_DISTANCE, VEHICLE_KINDS, royaleCar, turnRate } from "../scene/royale-cars";
import { VIEW_DISTANCE } from "../scene/entrants-runtime";

const RULES = royale.ROYALE_RULES_V1;

describe("the match's cars", () => {
  it.each([...VEHICLE_KINDS])("a %s is the same size in both games", (kind) => {
    const mine = royale.vehicleSpec(RULES, kind);
    const theirs = openWorld.vehicleSpec(openWorld.OPEN_WORLD_VEHICLE_RULES_V1, kind);
    for (const key of ["lengthMilli", "widthMilli", "heightMilli", "radiusMilli", "spineMilli"] as const) expect(mine[key], key).toBe(theirs[key]);
  });

  it("frames a bigger car from further back, and its sphere holds it", () => {
    expect(royaleCar("truck").chaseArm).toBeGreaterThan(royaleCar("sports").chaseArm);
    for (const kind of VEHICLE_KINDS) expect(royaleCar(kind).radius * 2000).toBeGreaterThan(royale.vehicleSpec(RULES, kind).lengthMilli);
  });

  it("swaps to the far copy inside the view distance", () => {
    for (const tier of ["low", "medium", "high"] as const) expect(CAR_NEAR_DISTANCE[tier]).toBeLessThan(VIEW_DISTANCE[tier]);
  });

  it("turns with the steer, the other way in reverse, and not at a standstill", () => {
    const speed = 300;
    expect(Math.sign(turnRate(RULES, speed, 127, "suv"))).toBe(-Math.sign(turnRate(RULES, speed, -127, "suv")));
    expect(Math.sign(turnRate(RULES, speed, 127, "suv"))).toBe(-Math.sign(turnRate(RULES, -speed, 127, "suv")));
    expect(Math.abs(turnRate(RULES, 0, 127, "suv"))).toBe(0);
  });
});
