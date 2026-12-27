/**
 * How long the island takes to build, search and fight on, in yardsticks (yardstick.ts). These run by
 * themselves once every other test is done (vitest.config.ts), so nothing here competes with them.
 * Each limit is about twice what the work costs: a change that doubles it fails.
 */
import { describe, expect, it } from "vitest";
import { AIM_VECTORS, campaign as C, openWorld as OW } from "../src";
import { cost } from "./yardstick";

const M = 1000;
const W = C.buildChapter1();
const world = W.world;
const HZ = world.rules.tickHz;
const MAX_HP = W.objects.rules.playerMaxHp;
const input = (i: Partial<C.WorldInput> = {}): C.WorldInput => ({ ...C.NO_INPUT, ...i });

describe("speed", () => {
  it("builds the island", () => {
    expect(cost(() => C.buildChapter1World(), 28)).toBeLessThan(28);
  });

  it("finds the ways from the start to every district, from nothing and once built", () => {
    const search = (nav: OW.NavGrid): void => {
      const start = OW.nearestNavCell(nav, W.spawns.start.x, W.spawns.start.z);
      for (const d of W.districts) OW.findPath(nav, start, OW.nearestNavCell(nav, d.centre.x, d.centre.z, 6), { maxExpand: 12_000 });
    };
    expect(cost(() => search(OW.createNavGrid(world)), 30)).toBeLessThan(30);
    const built = OW.createNavGrid(world);
    search(built);
    expect(cost(() => search(built), 0.5)).toBeLessThan(0.5);
  });

  it("fights three camps at once", () => {
    // An open stretch of Launch Avenue: concrete, flat, nothing standing.
    const at = { x: 4 * M, z: -205 * M };
    const camp = (id: string, dx: number, dz: number, foes: readonly [kind: "sentry" | "drone", dx: number, dz: number][]): C.EncounterDef => ({
      id,
      name: id,
      kind: "camp",
      district: null,
      x: at.x + dx,
      z: at.z + dz,
      radius: 15 * M,
      activateRadius: 30 * M,
      leashRadius: 60 * M,
      spawns: foes.map(([kind, fx, fz]) => ({ kind, x: at.x + fx, z: at.z + fz, yaw: kind === "drone" ? 0 : OW.aimToward(-fx, -fz) })),
      reward: 5,
    });
    const camps = [
      camp("east", 11_000, 0, [["sentry", 9000, -3000], ["sentry", 10_000, 2000], ["sentry", 12_000, 0], ["drone", 11_000, -1000], ["sentry", 13_000, 3000]]),
      camp("west", -11_000, 0, [["sentry", -9000, -3000], ["sentry", -10_000, 2000], ["sentry", -12_000, 0], ["drone", -11_000, 1000]]),
      camp("north", 0, -11_000, [["sentry", 0, -10_000], ["sentry", 3000, -12_000], ["drone", -2000, -11_000]]),
    ];
    const chapter = { ...W, encounters: C.resolveEncounters(camps, world, C.FOE_RULES_V1) };
    let engaged = 0;
    const spent = cost(() => {
      const s = C.createWorldState(chapter, { ...at, yaw: OW.aimToward(0, -1) });
      engaged = 0;
      for (let t = 0; t < 20 * HZ; t += 1) {
        s.player.hp = MAX_HP;
        C.stepWorld(chapter, s, input(t % 3 === 0 ? { attack: true } : t % 97 === 0 ? { dodge: true, moveX: 1000 } : {}));
        if (s.encounters.every((x) => x.phase === "engaged")) engaged += 1;
      }
    }, 16);
    expect(engaged).toBeGreaterThan(10 * HZ);
    expect(spent).toBeLessThan(16);
  });

  it("fights Frosttusk and its two yard hands", () => {
    const camps = W.encounters;
    const yard = camps.defs.findIndex((d) => d.id === "container-yard-haulback");
    const crew = Array.from({ length: camps.count[yard]! }, (_, k) => camps.first[yard]! + k);
    let fighting = 0;
    let attacks = 0;
    const spent = cost(() => {
      const s = C.createWorldState(W, { x: 60 * M, z: 238 * M, yaw: OW.aimToward(0, 1) });
      fighting = 0;
      for (let t = 0; t < 25 * HZ; t += 1) {
        // Unhurt, circling it 9 m out on the apron, with a dodge now and then: all three keep at it.
        s.player.hp = MAX_HP;
        const [ax, az] = AIM_VECTORS[Math.floor((t * 256) / (8 * HZ)) % 256]!;
        const goal = t < 2 * HZ ? { x: 60 * M, z: 245 * M } : { x: 59 * M + Math.round((ax * 9000) / 4096), z: 252 * M + Math.round((az * 7000) / 4096) };
        const [moveX, moveZ] = OW.stickVelocity(goal.x - s.player.body.x, goal.z - s.player.body.z, 1000, 1000);
        C.stepWorld(W, s, input(t % 97 === 0 ? { dodge: true, moveX: 1000 } : { moveX, moveZ }));
        const modes = crew.map((i) => s.foes[i]!.mode);
        if (s.encounters[yard]!.phase === "engaged" && modes[0] !== "return" && modes.every((m) => m !== "idle" && m !== "dead")) fighting += 1;
      }
      attacks = s.bosses.find((r) => r.foe === crew[0])!.moves;
    }, 26);
    expect(fighting).toBeGreaterThan(15 * HZ);
    expect(attacks).toBeGreaterThanOrEqual(4);
    expect(spent).toBeLessThan(26);
  });
});
