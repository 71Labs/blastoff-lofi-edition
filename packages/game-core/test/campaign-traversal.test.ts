/**
 * Chapter 1: traversal (src/campaign/traversal.ts, sim.ts). The content is checked
 * against the world (every ladder, ledge, zipline, pad and lift has a floor where it starts and
 * ends, nothing passes through a solid, decks stand clear of solids and over the terrain), each
 * system's behaviour is played through stepWorld at 60 Hz, and a scripted traversal from Signal
 * Hill's lift to a pad's landing is replayed twice to a pinned state hash.
 */
import { describe, expect, it } from "vitest";
import { campaign as C, openWorld as OW } from "../src";

const M = 1000;
const W = C.buildChapter1();
const world = W.world;
const cs = world.colliders;
const T = W.traversal;
const R = world.rules;
const RADIUS = R.bodyRadiusMilli - 1;
const HEIGHT = R.bodyHeightMilli;
const probe = { y: 0 };

/** Whether a body standing with its feet at y over (x, z) would be inside a solid. */
const inSolid = (x: number, z: number, y: number): boolean => OW.blocked(cs, x, z, RADIUS, y, y + HEIGHT);

/** What a body coming down at y over (x, z) stands on: a platform's top, the ground, or a solid's top (perched), mm. */
function surfaceAt(x: number, z: number, y: number): number {
  const p = OW.platformAt(cs, x, z, y, R.topSnapMilli);
  if (p >= 0) return OW.platformTop(cs, p);
  return OW.groundUnder(world, x, z, y + R.stepUpMilli);
}

/** Interior sample points of an area, every `step` mm. */
function samples(area: OW.Area, step = 250): [number, number][] {
  const out: [number, number][] = [];
  if (area.shape === "cylinder") {
    for (let x = area.x - area.radius; x <= area.x + area.radius; x += step) {
      for (let z = area.z - area.radius; z <= area.z + area.radius; z += step) if (Math.hypot(x - area.x, z - area.z) <= area.radius) out.push([x, z]);
    }
    return out;
  }
  for (let x = area.minX; x <= area.maxX; x += step) for (let z = area.minZ; z <= area.maxZ; z += step) out.push([x, z]);
  return out;
}

function overlap(a: OW.Area, b: OW.Area): boolean {
  if (a.shape === "box" && b.shape === "box") return a.minX < b.maxX && b.minX < a.maxX && a.minZ < b.maxZ && b.minZ < a.maxZ;
  return C.areasMeet(a, b, -1);
}

const platformArea = (p: OW.Platform): OW.Area => (p.round === 1 ? OW.circleArea(p.x, p.z, p.radius) : OW.rectArea(p.minX, p.maxX, p.minZ, p.maxZ));

describe("chapter 1 traversal: content", () => {
  it("has ~30 ladders (the 24 climbs and 9 more), 17 ledge runs, 9 ziplines, 10 pads and 5 lifts (the Undercroft's last of each)", () => {
    expect(T.ladders.filter((l) => l.climb !== null).length).toBe(W.climbs.length);
    expect(T.ladders.length).toBe(W.climbs.length + 9);
    expect(T.ledges.length).toBe(17);
    expect(T.ziplines.length).toBe(9);
    expect(T.pads.length).toBe(10);
    expect(T.lifts.length).toBe(5);
    expect([T.ladders.at(-2)!.id, T.ladders.at(-1)!.id, T.ledges.at(-1)!.id, T.ziplines.at(-1)!.id, T.lifts.at(-1)!.id]).toEqual([
      "ladder-undercroft-landing",
      "ladder-undercroft-hatch",
      "ledge-undercroft-step",
      "zip-undercroft",
      "lift-undercroft",
    ]);
    const ids = [...T.ladders, ...T.ledges, ...T.ziplines, ...T.pads, ...T.lifts, ...T.decks].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("orders the platforms so a higher one over a lower one answers first, and keeps lift shafts clear of every other platform", () => {
    const ps = cs.platforms;
    const bad: string[] = [];
    for (let i = 0; i < ps.length; i += 1) {
      for (let j = i + 1; j < ps.length; j += 1) {
        const a = ps[i]!;
        const b = ps[j]!;
        if (!overlap(platformArea(a), platformArea(b))) continue;
        if (a.slot >= 0 || b.slot >= 0) bad.push(`lift shaft ${i} / ${j}`);
        else if (b.y > a.y) bad.push(`${i} (${a.y}) under ${j} (${b.y})`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("stands every deck clear of solids (a body anywhere on it) and over the terrain", () => {
    const bad: string[] = [];
    for (const d of T.decks) {
      for (const [x, z] of samples(d.area)) {
        if (inSolid(x, z, d.y)) bad.push(`${d.id} solid at (${x}, ${z})`);
        if (OW.heightAt(world.field, x, z) > d.y + 150) bad.push(`${d.id} buried at (${x}, ${z})`);
        if (OW.platformAt(cs, x, z, d.y, 0) !== d.platform && OW.platformTop(cs, OW.platformAt(cs, x, z, d.y, 0)) !== d.y) bad.push(`${d.id} answered by another platform at (${x}, ${z})`);
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });

  it("gives every ladder a floor at its foot, a clear climb and a platform where it steps off at the top", () => {
    const bad: string[] = [];
    for (const l of T.ladders) {
      const f = OW.footingFor(world, l.x, l.z, l.bottom, probe);
      if (f === OW.FOOTING.none || Math.abs(probe.y - l.bottom) > R.stepUpMilli) bad.push(`${l.id} foot (${f}, ${probe.y} vs ${l.bottom})`);
      for (let y = l.bottom; y <= l.top - HEIGHT; y += 250) if (inSolid(l.x, l.z, y)) bad.push(`${l.id} climb blocked at ${y}`);
      const p = OW.platformAt(cs, l.topX, l.topZ, l.top, 0);
      if (p < 0 || OW.platformTop(cs, p) !== l.top) bad.push(`${l.id} top: no platform at ${l.top}`);
      if (inSolid(l.topX, l.topZ, l.top)) bad.push(`${l.id} top in a solid`);
    }
    expect(bad).toEqual([]);
  });

  it("gives every ledge a clear hang along its whole run and a standable top to climb onto", () => {
    const r = T.rules;
    const bad: string[] = [];
    for (const l of T.ledges) {
      for (let t = r.ledgeEndMilli; t <= l.length - r.ledgeEndMilli; t += 250) {
        const h = C.ledgePoint(l, t, r.hangOutMilli);
        const feet = l.y - r.hangDropMilli;
        if (inSolid(h.x, h.z, feet)) bad.push(`${l.id} hang in a solid at t ${t}`);
        if (OW.standY(world, h.x, h.z) > feet) bad.push(`${l.id} hang in the ground at t ${t}`);
        const under = OW.platformAt(cs, h.x, h.z, l.y, R.stepUpMilli);
        if (under >= 0 && OW.platformTop(cs, under) > feet) bad.push(`${l.id} not an edge at t ${t}`);
        const top = C.ledgePoint(l, t, -r.mantleInMilli);
        const y = surfaceAt(top.x, top.z, l.y);
        if (Math.abs(y - l.y) > R.stepUpMilli) bad.push(`${l.id} top at ${y}, not ${l.y}, t ${t}`);
        if (inSolid(top.x, top.z, y)) bad.push(`${l.id} top in a solid at t ${t}`);
      }
    }
    expect(bad.slice(0, 12)).toEqual([]);
  });

  it("starts and ends every zipline on a floor, and never passes it through a solid or the ground", () => {
    const r = T.rules;
    const bad: string[] = [];
    for (const z of T.ziplines) {
      for (const [end, p] of [
        ["start", z.a],
        ["end", z.b],
      ] as const) {
        const y = surfaceAt(p.x, p.z, p.y);
        if (y !== p.y) bad.push(`${z.id} ${end} floor ${y}, not ${p.y}`);
        if (inSolid(p.x, p.z, p.y)) bad.push(`${z.id} ${end} in a solid`);
      }
      for (let s = 0; s <= z.length; s += 250) {
        const at = C.zipPoint(z, s);
        const feet = C.zipFeetY(z, s, r.zipLiftMilli);
        if (inSolid(at.x, at.z, feet)) bad.push(`${z.id} through a solid at ${s} (${at.x}, ${feet}, ${at.z})`);
        const under = Math.max(OW.standY(world, at.x, at.z), world.waterMilli);
        // Never under the ground; half a metre over it away from the ends (6 m or a tenth of the line).
        const ends = Math.max(6 * M, Math.floor(z.length / 10));
        const clear = s < ends || s > z.length - ends ? 0 : 500;
        if (feet < under + clear) bad.push(`${z.id} ${feet - under} mm over the ground at ${s}`);
      }
    }
    expect(bad.slice(0, 12)).toEqual([]);
  });

  it("stands every pad on open ground and every lift car clear, resting on the ground and meeting a deck at the top", () => {
    const bad: string[] = [];
    for (const p of T.pads) {
      if (OW.groundFooting(world, p.x, p.z) === OW.FOOTING.none) bad.push(`${p.id} not on the ground`);
      if (inSolid(p.x, p.z, p.y)) bad.push(`${p.id} in a solid`);
    }
    for (const l of T.lifts) {
      for (const y of [l.bottom, l.bottom + (l.travel >> 1), l.top]) for (const [x, z] of samples(l.area)) if (inSolid(x, z, y)) bad.push(`${l.id} car in a solid at ${y} (${x}, ${z})`);
      for (const [x, z] of samples(l.area, 500)) if (OW.heightAt(world.field, x, z) > l.bottom) bad.push(`${l.id} car under the ground at (${x}, ${z})`);
      // The edge it meets a deck at the top: some point just outside the car with a platform at its top height.
      const a = l.area as Extract<OW.Area, { shape: "box" }>;
      const outside: [number, number][] = [];
      for (let x = a.minX; x <= a.maxX; x += 250) outside.push([x, a.minZ - 200], [x, a.maxZ + 200]);
      for (let z = a.minZ; z <= a.maxZ; z += 250) outside.push([a.minX - 200, z], [a.maxX + 200, z]);
      if (!outside.some(([x, z]) => OW.platformAt(cs, x, z, l.top, 0) >= 0 && OW.platformTop(cs, OW.platformAt(cs, x, z, l.top, 0)) === l.top)) bad.push(`${l.id} meets no deck at the top`);
      // At the bottom: the ground, or a deck level with its floor (the Undercroft's shelf).
      const deckAt = (x: number, z: number, y: number): boolean => OW.platformAt(cs, x, z, y, 0) >= 0 && OW.platformTop(cs, OW.platformAt(cs, x, z, y, 0)) === y;
      if (!outside.some(([x, z]) => (OW.groundFooting(world, x, z) !== OW.FOOTING.none && Math.abs(OW.standY(world, x, z) - l.bottom) <= R.stepUpMilli) || deckAt(x, z, l.bottom))) bad.push(`${l.id} meets no ground at the bottom`);
    }
    expect(bad.slice(0, 12)).toEqual([]);
  });
});

/* ------------------------------------------------------------------ behaviour */

type Input = Partial<C.WorldInput>;
const HZ = R.tickHz;

const input = (i: Input = {}): C.WorldInput => ({ moveX: 0, moveZ: 0, sprint: false, jump: false, interact: false, drop: false, ...i });
const stateAt = (x: number, z: number): C.CampaignWorldState => C.createWorldState(W, { x, z });
const step = (s: C.CampaignWorldState, i: Input = {}, n = 1): void => {
  for (let k = 0; k < n; k += 1) {
    C.stepWorld(W, s, input(i));
    const b = s.player.body;
    if (s.player.mode !== "ladder" && s.player.mode !== "mantle" && s.player.mode !== "ledge" && s.player.mode !== "zipline") expect(inSolid(b.x, b.z, b.y), `in a solid at tick ${s.tick} (${b.x}, ${b.y}, ${b.z})`).toBe(false);
  }
};
/** Steps until `done` (or `limit` ticks), returning the ticks it took (-1 if it never was). */
function until(s: C.CampaignWorldState, i: Input | ((s: C.CampaignWorldState) => Input), done: (s: C.CampaignWorldState) => boolean, limit: number): number {
  for (let k = 1; k <= limit; k += 1) {
    step(s, typeof i === "function" ? i(s) : i);
    if (done(s)) return k;
  }
  return -1;
}
/** The stick toward (x, z) (integer, full tilt over a metre away, part-way nearer). */
const toward = (s: C.CampaignWorldState, x: number, z: number): Input => {
  const [moveX, moveZ] = OW.stickVelocity(x - s.player.body.x, z - s.player.body.z, 1000, 1000);
  return { moveX, moveZ };
};
const near = (s: C.CampaignWorldState, x: number, z: number, d = 300): boolean => Math.hypot(s.player.body.x - x, s.player.body.z - z) <= d;
const byId = <X extends { id: string }>(list: readonly X[], id: string): [X, number] => {
  const i = list.findIndex((x) => x.id === id);
  expect(i, id).toBeGreaterThanOrEqual(0);
  return [list[i]!, i];
};
const kinds = (s: C.CampaignWorldState): string[] => s.events.map((e) => e.kind);

describe("chapter 1 traversal: ladders", () => {
  it("takes hold walking into a ladder's face, climbs, steps onto the top, climbs back down and lets go with jump", () => {
    const [l, li] = byId(T.ladders, "ladder-crane");
    const [nx, nz] = [0, 1];
    const s = stateAt(l.x + nx * 1500, l.z + nz * 1500);
    expect(until(s, { moveX: -nx * 1000, moveZ: -nz * 1000 }, (x) => x.player.mode === "ladder", 60)).toBeGreaterThan(0);
    expect(s.player.modeData).toEqual({ kind: "ladder", ladder: li });
    expect([s.player.body.x, s.player.body.z]).toEqual([l.x, l.z]);
    const climbTicks = until(s, { moveZ: -1000 }, (x) => x.player.mode !== "ladder", 2000);
    // 40 m at 2.5 m/s is 16 s.
    expect(climbTicks / HZ).toBeGreaterThan(15);
    expect(climbTicks / HZ).toBeLessThan(17);
    expect(s.player.mode).toBe("ground");
    expect([s.player.body.x, s.player.body.y, s.player.body.z]).toEqual([l.topX, l.top, l.topZ]);
    // Back out over its head: hold on and climb down to the foot.
    expect(until(s, { moveZ: 1000 }, (x) => x.player.mode === "ladder", 30)).toBeGreaterThan(0);
    const down = until(s, { moveZ: 1000, sprint: true }, (x) => x.player.mode !== "ladder", 2000);
    expect(down / HZ).toBeLessThan(climbTicks / HZ);
    expect(s.player.mode).toBe("ground");
    expect(s.player.body.y).toBe(l.bottom);
    // Up a little and let go: it falls back to the foot.
    expect(until(s, { moveZ: -1000 }, (x) => x.player.mode === "ladder", 30)).toBeGreaterThan(0);
    step(s, { moveZ: -1000 }, 120);
    expect(s.player.body.y).toBeGreaterThan(l.bottom + 4 * M);
    step(s, { jump: true });
    expect(kinds(s)).toContain("ladder-let-go");
    expect(s.player.mode).toBe("air");
    expect(until(s, {}, (x) => x.player.mode === "ground", 200)).toBeGreaterThan(0);
    expect(s.player.body.y).toBeLessThan(l.bottom + R.stepUpMilli);
  });

  it("takes hold with Interact standing at the foot", () => {
    const [l] = byId(T.ladders, "ladder-lighthouse");
    const s = stateAt(l.x, l.z + 300);
    step(s, { interact: true });
    expect(s.player.mode).toBe("ladder");
  });
});

describe("chapter 1 traversal: ledges", () => {
  it("hangs from a low container's edge walked into, shimmies along it, climbs onto it, lowers back to hang and drops", () => {
    const [l, li] = byId(T.ledges, "ledge-containers-1");
    const mid = l.length >> 1;
    const front = C.ledgePoint(l, mid, 2000);
    const s = stateAt(front.x, front.z);
    expect(until(s, { moveX: -l.nx * 1000, moveZ: -l.nz * 1000 }, (x) => x.player.mode === "ledge", 60)).toBeGreaterThan(0);
    expect(s.player.modeData).toMatchObject({ kind: "ledge", ledge: li });
    expect(s.player.body.y).toBe(l.y - T.rules.hangDropMilli);
    // Shimmy along (the stick along the ledge) for a second.
    step(s, {}, 15);
    const t0 = (s.player.modeData as { t: number }).t;
    step(s, { moveX: l.tx * 1000, moveZ: l.tz * 1000 }, HZ);
    const t1 = (s.player.modeData as { t: number }).t;
    expect(t1 - t0).toBeGreaterThan(1400);
    expect(t1 - t0).toBeLessThan(1600);
    // Climb up (forward).
    step(s, { moveX: -l.nx * 1000, moveZ: -l.nz * 1000 });
    expect(s.player.mode).toBe("mantle");
    expect(until(s, {}, (x) => x.player.mode !== "mantle", 60)).toBeGreaterThan(0);
    expect(s.player.mode).toBe("ground");
    expect(s.player.body.y).toBe(l.y);
    step(s, {}, 5);
    expect(s.player.body.y).toBe(l.y);
    // Drop lowers you to hang again; drop again lets go and you land below.
    step(s, { drop: true });
    expect(s.player.mode).toBe("ledge");
    step(s, {}, 15);
    step(s, { drop: true });
    expect(kinds(s)).toContain("ledge-drop");
    expect(until(s, {}, (x) => x.player.mode === "ground", 120)).toBeGreaterThan(0);
    expect(s.player.body.y).toBeLessThan(l.y - 2 * M);
  });

  it("grabs a ledge jumping at it, and from a mast ring drops to hang, shimmies and climbs back up", () => {
    const [c] = byId(T.ledges, "ledge-containers-3");
    const front = C.ledgePoint(c, c.length >> 1, 600);
    const a = stateAt(front.x, front.z);
    step(a, { jump: true });
    expect(until(a, {}, (x) => x.player.mode === "ledge", 30)).toBeGreaterThan(0);

    const [l] = byId(T.ledges, "ledge-mast-ring-1-w");
    const onTop = C.ledgePoint(l, 3000, -500);
    const s = stateAt(onTop.x, onTop.z);
    // Standing on the ring: spawnBody puts you on the ground under it, so start there by teleporting up.
    s.player.body.y = l.y;
    step(s, {}, 2);
    expect(s.player.body.y).toBe(l.y);
    step(s, { drop: true });
    expect(s.player.mode).toBe("ledge");
    step(s, {}, 15);
    step(s, { moveX: l.tx * 1000, moveZ: l.tz * 1000 }, 30);
    step(s, { jump: true });
    expect(until(s, {}, (x) => x.player.mode === "ground", 60)).toBeGreaterThan(0);
    expect(s.player.body.y).toBe(l.y);
  });
});

describe("chapter 1 traversal: ziplines", () => {
  it("attaches with Interact at the start, rides at up to 12 m/s and puts you down at the end", () => {
    const [z, zi] = byId(T.ziplines, "zip-signal-pump");
    const s = stateAt(z.a.x, z.a.z);
    s.player.body.y = z.a.y;
    step(s, {}, 2);
    step(s, { interact: true });
    expect(s.player.mode).toBe("zipline");
    let top = 0;
    let last = 0;
    const ticks = until(
      s,
      {},
      (x) => {
        if (x.player.modeData.kind === "zipline") {
          top = Math.max(top, x.player.modeData.speed);
          last = x.player.modeData.speed;
        }
        return x.player.mode !== "zipline";
      },
      60 * HZ,
    );
    expect(ticks).toBeGreaterThan(0);
    expect(kinds(s)).toContain("zip-end");
    expect(top).toBe(T.rules.zipMaxMilliPerSecond);
    expect(last).toBeLessThanOrEqual(T.rules.zipEndMilliPerSecond + 300);
    // 179 m at about 12 m/s.
    expect(ticks / HZ).toBeGreaterThan(z.length / 12_000);
    expect(ticks / HZ).toBeLessThan(z.length / 12_000 + 3);
    expect([s.player.body.x, s.player.body.y, s.player.body.z]).toEqual([z.b.x, z.b.y, z.b.z]);
    expect(s.player.mode).toBe("ground");
    step(s, {}, 10);
    expect(s.player.body.y).toBe(z.b.y);
    expect(zi).toBeGreaterThanOrEqual(0);
  });

  it("attaches jumping into the start, and lets go with jump to fall on with its momentum", () => {
    const [z] = byId(T.ziplines, "zip-crane-beach");
    const s = stateAt(z.a.x, z.a.z);
    s.player.body.y = z.a.y;
    step(s, {}, 2);
    step(s, { jump: true });
    expect(s.player.mode).toBe("zipline");
    step(s, {}, 3 * HZ);
    const at = { x: s.player.body.x, z: s.player.body.z };
    step(s, { jump: true });
    expect(kinds(s)).toContain("zip-let-go");
    expect(s.player.mode).toBe("air");
    expect(Math.hypot(s.player.vx, s.player.vz) * HZ).toBeGreaterThan(10_000);
    expect(until(s, {}, (x) => x.player.mode !== "air", 10 * HZ)).toBeGreaterThan(0);
    // It flew on along the line, well past where it let go.
    const along = ((s.player.body.x - at.x) * (z.b.x - z.a.x) + (s.player.body.z - at.z) * (z.b.z - z.a.z)) / z.length;
    expect(along).toBeGreaterThan(5 * M);
    expect(s.player.mode).toBe("ground");
  });
});

describe("chapter 1 traversal: jump pads", () => {
  it("throws you 8-12 m to land on your feet where the pad aims (not in the water)", () => {
    for (const p of T.pads) {
      const s = stateAt(p.x, p.z);
      step(s);
      expect(kinds(s), p.id).toContain("pad-launch");
      const ticks = until(s, {}, (x) => x.player.mode !== "air", 10 * HZ);
      expect(ticks, p.id).toBeGreaterThan(0);
      const b = s.player.body;
      const d = Math.hypot(b.x - p.x, b.z - p.z);
      expect(d, p.id).toBeGreaterThanOrEqual(8 * M);
      expect(d, p.id).toBeLessThanOrEqual(12 * M);
      expect(Math.hypot(b.x - p.to.x, b.z - p.to.z), p.id).toBeLessThan(300);
      expect(b.y, p.id).toBe(p.to.y);
      expect(s.player.mode, p.id).toBe("ground");
      step(s, {}, 30);
      expect(s.player.body.y, `${p.id} settles`).toBe(p.to.y);
    }
  });
});

describe("chapter 1 traversal: lifts", () => {
  it("rides a lift up with Interact (carrying you), steps off at the top, and rides it back down", () => {
    const [l, li] = byId(T.lifts, "lift-relay-mast");
    const c = C.areaCentre(l.area);
    const s = stateAt(c.x, c.z + 2500);
    expect(until(s, toward(s, c.x, c.z), (x) => near(x, c.x, c.z, 200), 200)).toBeGreaterThan(0);
    step(s, {}, 2);
    expect(s.player.mode).toBe("lift");
    expect(s.player.body.y).toBe(l.bottom);
    step(s, { interact: true });
    const up = until(s, {}, (x) => x.lifts[li]!.pos === l.travel, 20 * HZ);
    // 11.85 m at 4 m/s.
    expect(up / HZ).toBeGreaterThan(2.5);
    expect(up / HZ).toBeLessThan(3.5);
    expect(s.player.body.y).toBe(l.top);
    expect(s.player.mode).toBe("lift");
    // Off onto the ring, and back on, and down.
    expect(until(s, { moveZ: -1000 }, (x) => x.player.mode === "ground", 120)).toBeGreaterThan(0);
    expect(s.player.body.y).toBe(l.top);
    step(s, { moveZ: -1000 }, 20);
    expect(until(s, (x) => toward(x, c.x, c.z), (x) => near(x, c.x, c.z, 200), 200)).toBeGreaterThan(0);
    step(s, { interact: true });
    expect(until(s, {}, (x) => x.lifts[li]!.pos === 0, 20 * HZ)).toBeGreaterThan(0);
    expect(s.player.body.y).toBe(l.bottom);
  });

  it("goes by itself a moment after you step on an automatic lift (the gantry: 62 m up, once the Frostwarden is down)", () => {
    const [l, li] = byId(T.lifts, "lift-gantry");
    const c = C.areaCentre(l.area);
    // Without power (the gantry route opens with the Frostwarden defeated) it stays put.
    const dark = stateAt(c.x, c.z);
    step(dark, {}, 5 * HZ);
    expect(dark.lifts[li]!.pos).toBe(0);
    const s = stateAt(c.x, c.z);
    C.setFlag(s.flags, C.CH1_FLAGS.dockwarden);
    step(s, {}, 20);
    expect(s.lifts[li]!.pos).toBe(0);
    const up = until(s, {}, (x) => x.lifts[li]!.pos === l.travel, 30 * HZ);
    expect(up).toBeGreaterThan(0);
    expect(s.player.body.y).toBe(l.top);
    expect(l.top - l.bottom).toBeGreaterThan(62 * M);
    // It stays up while you stand on it; walk off onto the gantry.
    step(s, {}, 2 * HZ);
    expect(s.lifts[li]!.pos).toBe(l.travel);
    const a = l.area as Extract<OW.Area, { shape: "box" }>;
    expect(until(s, { moveZ: -1000 }, (x) => x.player.body.z < a.minZ - 1500, 120)).toBeGreaterThan(0);
    expect(s.player.mode).toBe("ground");
    expect(s.player.body.y).toBe(l.top);
    expect(OW.platformAt(cs, s.player.body.x, s.player.body.z, l.top, 0)).toBeGreaterThanOrEqual(0);
  });

  it("stops rather than come down on someone under it, and goes on once they move", () => {
    const [l, li] = byId(T.lifts, "lift-relay-mast");
    const c = C.areaCentre(l.area);
    const s = stateAt(c.x, c.z);
    s.lifts[li]!.pos = l.travel;
    s.lifts[li]!.goal = l.travel;
    step(s, {}, 2);
    expect(s.player.mode).toBe("ground");
    step(s, { interact: true });
    expect(kinds(s)).toContain("lift-call");
    expect(until(s, {}, (x) => x.lifts[li]!.blocked, 10 * HZ)).toBeGreaterThan(0);
    const held = s.lifts[li]!.pos;
    step(s, {}, HZ);
    expect(s.lifts[li]!.pos).toBe(held);
    expect(l.bottom + held - T.rules.liftCarDepthMilli).toBeGreaterThanOrEqual(s.player.body.y + HEIGHT);
    // Walk out from under it.
    step(s, { moveZ: 1000 }, HZ);
    expect(until(s, {}, (x) => x.lifts[li]!.pos === 0, 10 * HZ)).toBeGreaterThan(0);
  });
});

describe("chapter 1 traversal: mantling a low wall", () => {
  it("climbs onto a 1.2 m barrier sprint-jumping into it, and not walking into it", () => {
    const barrier = W.structures.find((x) => x.block === "barrier")!;
    const s = stateAt(barrier.x, barrier.z + 2400);
    step(s, { moveZ: -1000 }, 40);
    expect(s.player.mode).toBe("ground");
    expect(s.player.body.y).toBe(barrier.y - barrier.lift);
    step(s, { moveZ: -1000, sprint: true, jump: true });
    expect(until(s, { moveZ: -1000, sprint: true }, (x) => x.player.mode === "mantle", 30)).toBeGreaterThan(0);
    expect(until(s, {}, (x) => x.player.mode !== "mantle", 60)).toBeGreaterThan(0);
    expect(s.player.body.y).toBe(barrier.y + barrier.h);
  });
});

/* ------------------------------------------------------------------ a scripted traversal, replayed */

/**
 * From Signal Hill's beacon: walk onto the relay mast's lift and ride it to the first ring, walk
 * round to the north face and climb to the second ring, zipline down to the Pump Station, walk to
 * its pad and land on the catwalk. Returns the final state and the ticks each leg took. A state
 * without encounters (the Signal Hill nest and the Pump Station camp would wake and move): this
 * pins the traversal alone.
 */
function replay(): { state: C.CampaignWorldState; legs: Record<string, number> } {
  const beacon = W.spawns.beacons.find((b) => b.district === "signal-hill")!;
  const s = C.createWorldState(W, { x: beacon.x, z: beacon.z }, { encounters: false });
  const legs: Record<string, number> = {};
  const leg = (name: string, i: Input | ((s: C.CampaignWorldState) => Input), done: (s: C.CampaignWorldState) => boolean, limit: number): void => {
    legs[name] = until(s, i, done, limit);
    expect(legs[name], name).toBeGreaterThan(0);
  };
  const [lift, li] = byId(T.lifts, "lift-relay-mast");
  const [ladder, ladderIndex] = byId(T.ladders, "ladder-mast-ring-2");
  const [line] = byId(T.ziplines, "zip-signal-pump");
  const [pad] = byId(T.pads, "pad-pump-catwalk");
  const car = C.areaCentre(lift.area);
  const walk = (x: number, z: number, d = 300) => (name: string, limit = 20 * HZ) => leg(name, (st) => toward(st, x, z), (st) => near(st, x, z, d), limit);

  walk(car.x, car.z, 200)("to the lift");
  leg("onto the car", {}, (st) => st.player.mode === "lift", 10);
  step(s, { interact: true });
  leg("up the lift", {}, (st) => st.lifts[li]!.pos === lift.travel, 10 * HZ);
  walk(car.x, ladder.z + 5000)("off the car");
  walk(ladder.x + 3700, ladder.z + 5000)("east on the ring");
  walk(ladder.x + 3700, ladder.z - 1200)("round to the north");
  walk(ladder.x, ladder.z - 900)("to the ladder");
  leg("onto the ladder", { moveZ: 1000 }, (st) => st.player.mode === "ladder" && st.player.modeData.kind === "ladder" && st.player.modeData.ladder === ladderIndex, 60);
  leg("up the ladder", { moveZ: 1000 }, (st) => st.player.mode !== "ladder", 10 * HZ);
  walk(line.a.x, line.a.z, 400)("to the zipline");
  step(s, { interact: true });
  expect(s.player.mode).toBe("zipline");
  leg("down the zipline", {}, (st) => st.player.mode !== "zipline", 40 * HZ);
  leg("onto the pad", (st) => toward(st, pad.x, pad.z), (st) => kinds(st).includes("pad-launch"), 20 * HZ);
  leg("the pad's flight", {}, (st) => st.player.mode === "ground", 5 * HZ);
  step(s, {}, 30);
  return { state: s, legs };
}

describe("chapter 1 traversal: a scripted replay", () => {
  it("goes from Signal Hill's lift up the mast, down a zipline and off a pad onto the Pump Station's catwalk, to a pinned state hash, twice", () => {
    const one = replay();
    const two = replay();
    const s = one.state;
    const [pad] = byId(T.pads, "pad-pump-catwalk");
    expect(Math.hypot(s.player.body.x - pad.to.x, s.player.body.z - pad.to.z)).toBeLessThan(1000);
    expect(s.player.body.y).toBe(pad.to.y);
    expect(s.player.mode).toBe("ground");
    expect(C.stateHash(two.state)).toBe(C.stateHash(s));
    expect(two.legs).toEqual(one.legs);
    console.log(`replay: ${s.tick} ticks (${(s.tick / HZ).toFixed(1)} s), legs ${JSON.stringify(one.legs)}, hash ${C.stateHash(s)}`);
    // Change only on purpose (the sim's rules, the chapter's traversal or its world changed).
    expect([C.stateHash({ ...s, vehicles: [] }), C.stateHash(s)]).toEqual(["9587619b", "4cd6d926"]);
  });
});
