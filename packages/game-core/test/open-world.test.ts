/**
 * The open-world engine on its own: a small made-up world (a wall, a pillar, an overhead
 * girder, a roof with a platform, a dynamic crate, a deck, a pond) and movement invariants on
 * the real island at 30 Hz and 60 Hz.
 */
import { describe, expect, it } from "vitest";
import { campaign, openWorld as OW } from "../src";
import { mulberry32 } from "../src/prng";

const M = 1000;
const CELLS = 50;
const ORIGIN = -50 * M;

/** A 100 m square at 1 m over the water, a pond (3 m deep) in its south-east quarter. */
function testField(): OW.Field {
  const heights = new Int32Array((CELLS + 1) * (CELLS + 1));
  for (let iz = 0; iz <= CELLS; iz += 1) {
    for (let ix = 0; ix <= CELLS; ix += 1) {
      const x = ORIGIN + ix * 2 * M;
      const z = ORIGIN + iz * 2 * M;
      heights[iz * (CELLS + 1) + ix] = x >= 20 * M && x <= 44 * M && z >= 20 * M && z <= 44 * M ? -3 * M : 1 * M;
    }
  }
  return { cellMilli: 2 * M, cellsX: CELLS, cellsZ: CELLS, originXMilli: ORIGIN, originZMilli: ORIGIN, heights, ground: new Uint8Array(heights.length) };
}

function testWorld(rules: Readonly<OW.OpenWorldRules> = OW.OPEN_WORLD_RULES_V1): OW.OpenWorld {
  const field = testField();
  return OW.createOpenWorld({
    field,
    waterMilli: 0,
    rules,
    colliders: {
      slots: 1,
      solids: [
        // 0: a wall, 8 m along x at z = 10 m, 3 m tall.
        { area: OW.boxArea(0, 10 * M, 8 * M, M), yMax: 4 * M, tag: 100 },
        // 1: a pillar.
        { area: OW.circleArea(-10 * M, -10 * M, 500), yMax: 6 * M, tag: 101 },
        // 2: a girder overhead (3 m to 3.5 m over the ground).
        { area: OW.rectArea(-24 * M, -16 * M, -2 * M, 2 * M), yMin: 4 * M, yMax: 4500, tag: 102 },
        // 3: a house with a flat roof at 4 m.
        { area: OW.boxArea(-30 * M, 20 * M, 6 * M, 6 * M), yMax: 5 * M, tag: 103 },
        // 4: a crate in dynamic slot 0.
        { area: OW.boxArea(10 * M, -20 * M, M, M), yMin: M, yMax: 2 * M, slot: 0, tag: 104 },
      ],
      platforms: [
        { area: OW.boxArea(-30 * M, 20 * M, 5 * M, 5 * M), y: 5 * M, tag: 103 },
        { area: OW.boxArea(10 * M, -20 * M, M, M), y: 2 * M, slot: 0, tag: 104 },
      ],
      decks: [{ a: { x: 30 * M, y: 1500, z: -30 * M }, b: { x: 40 * M, y: 1500, z: -30 * M }, halfWidth: M, tag: 200 }],
    },
  });
}

function run(world: OW.OpenWorld, body: OW.Body, input: OW.MoveInput | null, ticks: number, rules?: Readonly<OW.OpenWorldRules>): OW.Body[] {
  const trail: OW.Body[] = [];
  for (let t = 0; t < ticks; t += 1) {
    OW.moveBody(world, body, input, rules);
    trail.push({ ...body });
  }
  return trail;
}

describe("open world: the field and the colliders", () => {
  it("checks a field's sizes", () => {
    const f = testField();
    expect(() => OW.createField({ ...f, heights: new Int32Array(3) })).toThrow(RangeError);
    expect(() => OW.createField({ ...f, cellsX: 0 })).toThrow(RangeError);
    expect(OW.heightAt(f, 0, 0)).toBe(M);
    expect(OW.heightAt(f, 32 * M, 32 * M)).toBe(-3 * M);
    // Half way down the pond's bank, bilinear.
    expect(OW.heightAt(f, 19 * M, 0 + 30 * M)).toBe(-1 * M);
    expect(OW.slopeAt(f, 19 * M, 30 * M)).toBe(2000);
    expect(OW.inside(f, 50 * M, -50 * M)).toBe(true);
    expect(OW.inside(f, 50 * M + 1, 0)).toBe(false);
  });

  it("turns a box a quarter and grows areas by a margin", () => {
    expect(OW.boxArea(0, 0, 4000, 2000, 1)).toEqual({ shape: "box", minX: -1000, maxX: 1000, minZ: -2000, maxZ: 2000 });
    expect(OW.boxArea(0, 0, 4000, 2000, 2)).toEqual({ shape: "box", minX: -2000, maxX: 2000, minZ: -1000, maxZ: 1000 });
    const w = testWorld();
    const cs = w.colliders;
    expect(OW.blocked(cs, 0, 10 * M + 500 + 350, 350)).toBe(true);
    expect(OW.blocked(cs, 0, 10 * M + 500 + 351, 350)).toBe(false);
    expect(OW.blocked(cs, -10 * M + 850, -10 * M, 350)).toBe(true);
    expect(OW.blocked(cs, -10 * M + 851, -10 * M, 350)).toBe(false);
    expect(OW.near(cs, -10 * M, -10 * M, 20 * M).map((i) => cs.solids[i]!.tag)).toEqual([100, 101, 102, 104]);
  });

  it("stops a body only where a solid's span meets it", () => {
    const w = testWorld();
    const cs = w.colliders;
    // Over the wall's top, nothing stops it.
    expect(OW.blocked(cs, 0, 10 * M, 350, 4 * M, 6 * M)).toBe(false);
    expect(OW.blocked(cs, 0, 10 * M, 350, 3999, 6 * M)).toBe(true);
    // Under the girder a body stands and walks; at its height it is stopped.
    expect(OW.blocked(cs, -20 * M, 0, 350, M, M + 1800)).toBe(false);
    expect(OW.groundFooting(w, -20 * M, 0)).toBe(OW.FOOTING.land);
    expect(OW.blocked(cs, -20 * M, 0, 350, 3500, 5300)).toBe(true);
    // Sight passes under the girder and is stopped by it.
    expect(OW.lineOfSight(w, -30 * M, 2 * M, 0, -10 * M, 2 * M, 0)).toBe(true);
    expect(OW.lineOfSight(w, -30 * M, 4200, 0, -10 * M, 4200, 0)).toBe(false);
    expect(OW.topBelow(cs, -30 * M, 20 * M, 9 * M)).toBe(5 * M);
    expect(OW.topBelow(cs, -30 * M, 20 * M, 4 * M)).toBe(null);
  });

  it("switches and lifts the dynamic slots", () => {
    const w = testWorld();
    const cs = w.colliders;
    const probe = { y: 0 };
    expect(OW.blocked(cs, 10 * M, -20 * M, 350, M, M + 1800)).toBe(true);
    expect(OW.footingFor(w, 10 * M, -20 * M, 2 * M, probe)).toBe(OW.FOOTING.top);
    OW.setSlot(cs, 0, false);
    expect(OW.blocked(cs, 10 * M, -20 * M, 350, M, M + 1800)).toBe(false);
    expect(OW.footingFor(w, 10 * M, -20 * M, 2 * M, probe)).toBe(OW.FOOTING.land);
    OW.setSlot(cs, 0, true, 3 * M);
    expect(OW.blocked(cs, 10 * M, -20 * M, 350, M, M + 1800)).toBe(false);
    expect(OW.blocked(cs, 10 * M, -20 * M, 350, 3 * M, 3 * M + 1800)).toBe(true);
    expect(OW.platformTop(cs, 1)).toBe(5 * M);
    expect(() => OW.setSlot(cs, 1, true)).toThrow(RangeError);
    expect(() => OW.buildColliders(testField(), { solids: [{ area: OW.circleArea(0, 0, 1), yMax: 1, slot: 2 }], slots: 1 })).toThrow(RangeError);
  });

  it("carries a body on a deck and lets it swim under nothing", () => {
    const w = testWorld();
    expect(OW.groundFooting(w, 35 * M, -30 * M)).toBe(OW.FOOTING.deck);
    expect(OW.standY(w, 35 * M, -30 * M)).toBe(1500);
    expect(OW.swimAt(w, 32 * M, 32 * M)).toBe(true);
    expect(OW.swimY(w, 32 * M, 32 * M)).toBe(-M);
    expect(OW.spawnBody(w, 32 * M, 32 * M).mode).toBe("swim");
    expect(OW.clearWalk(w, -40 * M, -40 * M, -40 * M, 40 * M)).toBe(true);
    expect(OW.clearWalk(w, 0, 0, 0, 20 * M)).toBe(false);
  });
});

describe("open world: moving", () => {
  it("slides along a wall and glides round a pillar", () => {
    const w = testWorld();
    // Walking north-east into the wall's south face: it slides east along it.
    const b = OW.spawnBody(w, -2 * M, 8 * M);
    const trail = run(w, b, { dx: 700, dz: 700 }, 30);
    expect(b.z).toBeLessThanOrEqual(10 * M - 500 - 351 + 1);
    expect(b.x).toBeGreaterThan(-2 * M + 2500);
    expect(trail.every((s) => s.mode === "land")).toBe(true);
    // Walking straight at the pillar from the west: it ends up past it.
    const p = OW.spawnBody(w, -14 * M, -10 * M + 100);
    run(w, p, { dx: 1000, dz: 0 }, 60);
    expect(p.x).toBeGreaterThan(-8 * M);
  });

  it("lands on a roof's platform, keeps to its rim walking, and jumps off", () => {
    const w = testWorld();
    const b: OW.Body = { x: -30 * M, y: 8 * M, z: 20 * M, vy: 0, yaw: 0, mode: "air" };
    run(w, b, null, 40);
    expect([b.y, b.mode]).toEqual([5 * M, "land"]);
    // A platform's rim is its edge (the island's tops): walking, it stops there.
    run(w, b, { dx: 1000, dz: 0 }, 30);
    expect(b.y).toBe(5 * M);
    expect(b.x).toBeLessThanOrEqual(-27_500);
    expect(b.x).toBeGreaterThan(-27_500 - 170);
    // Jumping, it clears the rim, perches on the roof's edge, hops off and falls to the ground.
    run(w, b, { dx: 1000, dz: 0, jump: true }, 40);
    run(w, b, null, 40);
    expect([b.y, b.mode]).toEqual([M, "land"]);
    expect(b.x).toBeGreaterThan(-27 * M);
  });

  it("perches on a pillar it falls onto and steps off it", () => {
    const w = testWorld();
    const b: OW.Body = { x: -10 * M, y: 9 * M, z: -10 * M, vy: 0, yaw: 0, mode: "air" };
    run(w, b, null, 40);
    expect([b.y, b.mode]).toEqual([6 * M, "land"]);
    // It stays put (no hover, no drift) until it moves...
    run(w, b, null, 10);
    expect([b.x, b.y, b.z]).toEqual([-10 * M, 6 * M, -10 * M]);
    // ...and walks off the top and falls to the ground.
    run(w, b, { dx: 0, dz: 1000 }, 60);
    expect([b.y, b.mode]).toEqual([M, "land"]);
  });

  it("never steps up more than 0.45 m: the house's wall stops a walker", () => {
    const w = testWorld();
    const b = OW.spawnBody(w, -30 * M, 12 * M);
    run(w, b, { dx: 0, dz: 1000 }, 60);
    expect(b.y).toBe(M);
    expect(b.z).toBeLessThan(20 * M - 3 * M);
  });

  for (const hz of [30, 60]) {
    it(`at ${hz} Hz: a second's run, a jump's apex and a swim's pace`, () => {
      const rules = OW.withTickHz(OW.OPEN_WORLD_RULES_V1, hz);
      const w = testWorld(rules);
      const walker = OW.spawnBody(w, -40 * M, -40 * M);
      run(w, walker, { dx: 1000, dz: 0 }, 2 * hz);
      expect(walker.x - -40 * M).toBe(2 * 5100);
      const sprinter = OW.spawnBody(w, -40 * M, -36 * M);
      run(w, sprinter, { dx: 1000, dz: 0, sprint: true }, 2 * hz);
      expect(sprinter.x - -40 * M).toBe(2 * 6900);

      const jumper = OW.spawnBody(w, -40 * M, 40 * M);
      const trail = run(w, jumper, { dx: 0, dz: 0, jump: true }, 1);
      for (const s of run(w, jumper, null, hz)) trail.push(s);
      const apex = Math.max(...trail.map((s) => s.y)) - M;
      expect(apex).toBeGreaterThan(850);
      expect(apex).toBeLessThan(950);
      expect([jumper.y, jumper.mode]).toEqual([M, "land"]);

      const swimmer = OW.spawnBody(w, 24 * M, 32 * M);
      expect(swimmer.mode).toBe("swim");
      run(w, swimmer, { dx: 1000, dz: 0 }, hz);
      expect(swimmer.mode).toBe("swim");
      expect(swimmer.x - 24 * M).toBeGreaterThanOrEqual(2150);
      expect(swimmer.x - 24 * M).toBeLessThanOrEqual(2250);
    });
  }
});

describe("open world: movement invariants on the real island", () => {
  const ow = campaign.buildChapter1().world;
  const cs = ow.colliders;
  for (const hz of [30, 60]) {
    it(`at ${hz} Hz: never inside a solid, never more than a step up on its feet`, () => {
      const rules = OW.withTickHz(OW.OPEN_WORLD_RULES_V1, hz);
      const rand = mulberry32(0x0be7_0300 + hz);
      const roll = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
      let ticks = 0;
      let air = 0;
      for (let r = 0; r < 24; r += 1) {
        let body: OW.Body | null = null;
        while (!body) {
          const x = roll(-450 * M, 450 * M);
          const z = roll(-450 * M, 450 * M);
          if (OW.groundFooting(ow, x, z) !== OW.FOOTING.none) body = OW.spawnBody(ow, x, z);
        }
        let input: OW.MoveInput = { dx: 0, dz: 0 };
        for (let t = 0; t < 10 * hz; t += 1) {
          if (t % roll(4, 40) === 0) input = { dx: roll(-1000, 1000), dz: roll(-1000, 1000), sprint: roll(0, 1) === 1 };
          const before = { ...body };
          OW.moveBody(ow, body, { ...input, jump: roll(0, 20) === 0 }, rules);
          ticks += 1;
          if (body.mode === "air") air += 1;
          expect(Number.isInteger(body.x) && Number.isInteger(body.y) && Number.isInteger(body.z)).toBe(true);
          const flag = body.mode === "swim" ? OW.FLAG.swim : OW.FLAG.move;
          expect(OW.blocked(cs, body.x, body.z, 0, body.y, body.y + 1, flag)).toBe(false);
          const onFeet = (m: OW.BodyMode) => m === "land" || m === "wade";
          if (onFeet(before.mode) && onFeet(body.mode)) expect(body.y - before.y).toBeLessThanOrEqual(rules.stepUpMilli);
        }
      }
      expect(ticks).toBe(24 * 10 * hz);
      expect(air).toBeGreaterThan(100);
    });
  }
});
