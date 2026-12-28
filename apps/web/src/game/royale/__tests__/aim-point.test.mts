import { royale } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { takeAim, type AimQuestion, type Rival } from "../session/aim-point";

/** Your snow goes where the crosshair is (session/aim-point.ts), checked by flying it as the match does. */

const rules = royale.ROYALE_RULES_V1;
const ASSAULT = royale.WEAPON_CLASSES.indexOf("assault");
const eye = { x: 0, y: 1.2, z: 0 };
/** The view from over your right shoulder, looking at (x, y, z). */
const look = (x: number, y: number, z: number) => {
  const o = { ox: -1.2, oy: 2.2, oz: -4.5 };
  const d = Math.hypot(x - o.ox, y - o.oy, z - o.oz);
  return { ...o, dx: (x - o.ox) / d, dy: (y - o.oy) / d, dz: (z - o.oz) / d };
};
const still = (x: number, z: number): Rival => ({ x, y: 0, z, vx: 0, vz: 0 });
const ask = (more: Partial<AimQuestion>): AimQuestion => ({ ray: look(0, 1.2, 30), eye, rivals: [], cars: [], range: 90, gun: ASSAULT, rules, help: "off", thumbs: false, aimedIn: true, block: () => null, ...more });

/** Where the round is as it comes level with `distance` (m), flown tick by tick as the match does, and the ticks it took. */
function fly(yaw: number, rise: number, distance: number) {
  const speed = rules.weapons.assault.speedMilli * 0.001;
  const g = rules.snowGravityMilli * 0.001;
  const long = Math.hypot(1000, rise);
  let vy = (speed * rise) / long;
  const flat = (speed * 1000) / long;
  let y = eye.y;
  let gone = 0;
  let ticks = 0;
  while (gone + flat < distance) {
    gone += flat;
    y += vy;
    vy -= g;
    ticks += 1;
  }
  const share = (distance - gone) / flat;
  return { x: Math.sin(yaw) * distance, y: y + vy * share, z: Math.cos(yaw) * distance, ticks: ticks + share };
}

describe("aim", () => {
  it("lands snow on what's under the crosshair, near or far, up or down", () => {
    for (const [x, y, z] of [
      [0, 1.2, 12],
      [6, 0.4, 30],
      [-20, 9, 55],
      [3, 1, 80],
    ] as const) {
      const aim = takeAim(ask({ ray: look(x, y, z), block: () => ({ x, y, z }) }));
      const end = fly(aim.yaw, aim.rise, Math.hypot(x, z));
      expect(Math.hypot(end.x - x, end.y - y, end.z - z), `${x},${y},${z}`).toBeLessThan(0.15);
    }
  });

  it("takes the first thing in the way: a rival before the wall behind them, a car before the rival", () => {
    const rivals = [still(0, 30)];
    const wall = () => ({ x: 0, y: 1.2, z: 60 });
    const at = takeAim(ask({ rivals, block: wall }));
    expect(at.rival).toBe(0);
    expect(at.distance).toBeCloseTo(30, 0);
    expect(takeAim(ask({ rivals, cars: [{ x: 0, y: 0, z: 15, radius: 1.5, height: 2 }], block: wall })).rival).toBe(-1);
    expect(takeAim(ask({ rivals, block: () => ({ x: 0, y: 1.2, z: 10 }) })).rival).toBe(-1);
  });

  it("goes over a head it's aimed over", () => {
    expect(takeAim(ask({ ray: look(0, 3.2, 30), rivals: [still(0, 30)] })).rival).toBe(-1);
    expect(takeAim(ask({ ray: look(0, 2.1, 30), rivals: [still(0, 30)] })).rival).toBe(0);
  });

  it("helps only as much as you asked, and never through a wall or behind you", () => {
    const near = { ray: look(1.4, 1.2, 30), rivals: [still(0, 30)] };
    expect(takeAim(ask(near)).rival).toBe(-1);
    expect(takeAim(ask({ ...near, help: "light", thumbs: true, aimedIn: false })).rival).toBe(0);
    expect(takeAim(ask({ ...near, help: "strong" })).rival).toBe(0);
    expect(takeAim(ask({ ...near, help: "strong", block: () => ({ x: 0, y: 1.2, z: 8 }) })).rival).toBe(-1);
    expect(takeAim(ask({ help: "strong", rivals: [still(0, -10)] })).rival).toBe(-1);
    expect(takeAim(ask({ ...near, help: "strong", range: 20 })).rival).toBe(-1);
  });

  it("goes for the head of a rival whose chest is behind cover you see over", () => {
    // A low wall between: what's under 1.6 m at 15 m is stopped, from your eye but not from the view.
    const block: AimQuestion["block"] = (ax, ay, az, bx, by, bz) => (az === eye.z && ay + ((by - ay) * 15) / bz < 1.5 ? { x: 0, y: 1, z: 15 } : null);
    const ask1 = { ray: look(0, 1, 30), rivals: [still(0, 30)], block };
    expect(takeAim(ask({ ...ask1, help: "light" })).pitch).toBeGreaterThan(0.02);
    expect(takeAim(ask(ask1)).pitch).toBeLessThan(0);
  });

  it("leads a runner, so the snow and the rival meet", () => {
    const run = 0.2;
    const aim = takeAim(ask({ ray: look(0, 1.2, 40), help: "strong", rivals: [{ ...still(0, 40), vx: run }] }));
    const end = fly(aim.yaw, aim.rise, aim.distance);
    expect(Math.abs(end.x - run * end.ticks)).toBeLessThan(0.15);
    expect(takeAim(ask({ ray: look(0, 1.2, 40), rivals: [{ ...still(0, 40), vx: run }] })).yaw).toBeCloseTo(0, 1);
  });
});
