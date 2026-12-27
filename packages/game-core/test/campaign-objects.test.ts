/**
 * Chapter 1: world objects, loot and saves (src/campaign/interactables.ts, objects.ts,
 * save.ts; the content in chapters/ch1/interactables.ts). The content is checked against the world
 * (doors span their openings; props stand clear of solids, roads, the traversal, vehicle spots and
 * trial markers; everything stands on footing a body reaches by walking, swimming or the
 * traversal; interactables never share reach with a ladder, line, lift, vehicle or trial marker),
 * then each system is played through stepWorld at 60 Hz: the focus, doors, levers and links,
 * valves, crates, barrels and their chain, rams, caches, fragments, beacons and fast travel, lift
 * power, saves (round trip, corrupt input).
 */
import { describe, expect, it } from "vitest";
import { campaign as C, openWorld as OW } from "../src";

const M = 1000;
const W = C.buildChapter1();
const O = W.objects;
const world = W.world;
const cs = world.colliders;
const T = W.traversal;
const R = world.rules;
const HZ = R.tickHz;
const OR = O.rules;
const VR = C.CAMPAIGN_VEHICLE_RULES;
const RADIUS = R.bodyRadiusMilli;
const HEIGHT = R.bodyHeightMilli;
const BASE = O.solidBase;

type Input = Partial<C.WorldInput>;
const input = (i: Input = {}): C.WorldInput => ({ ...C.NO_INPUT, ...i });

/** Steps n ticks, collecting every event as "kind:index" (and its id). */
function step(s: C.CampaignWorldState, i: Input | ((s: C.CampaignWorldState) => Input) = {}, n = 1, log?: string[]): void {
  for (let k = 0; k < n; k += 1) {
    C.stepWorld(W, s, input(typeof i === "function" ? i(s) : i));
    if (log) for (const e of s.events) log.push(`${s.tick}:${e.kind}:${e.index}${e.id ? `:${e.id}` : ""}`);
  }
}
const kinds = (s: C.CampaignWorldState): string[] => s.events.map((e) => e.kind);
const toward = (s: C.CampaignWorldState, x: number, z: number, sprint = false): Input => {
  const [moveX, moveZ] = OW.stickVelocity(x - s.player.body.x, z - s.player.body.z, 1000, 1000);
  return { moveX, moveZ, sprint };
};
function until(s: C.CampaignWorldState, i: Input | ((s: C.CampaignWorldState) => Input), done: (s: C.CampaignWorldState) => boolean, limit: number): number {
  for (let t = 1; t <= limit; t += 1) {
    step(s, i);
    if (done(s)) return t;
  }
  return -1;
}
const itIndex = (id: string): number => {
  const i = O.interactables.findIndex((x) => x.id === id);
  if (i < 0) throw new Error(`no interactable ${id}`);
  return i;
};
const byId = <X extends { id: string }>(list: readonly X[], id: string): [X, number] => {
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) throw new Error(`no ${id}`);
  return [list[i]!, i];
};

/** A state with the player standing at (x, z) (on y when given: a deck, a roof), facing (fx, fz). */
function standAt(x: number, z: number, y?: number, face?: { x: number; z: number }): C.CampaignWorldState {
  const yaw = face ? OW.aimToward(face.x - x, face.z - z) : 0;
  const s = C.createWorldState(W, { x, z, yaw });
  if (y !== undefined && s.player.body.y !== y) {
    Object.assign(s.player.body, { y, vy: 0, mode: "land" });
    s.player.mode = "ground";
    s.player.modeData = { kind: "none" };
  }
  return s;
}

/** A body standing in front of interactable i (`back` mm from it, on its side away from `from`), facing it. */
function atInteractable(id: string): C.CampaignWorldState {
  const it = O.interactables[itIndex(id)]!;
  return standAt(it.pos.x, it.pos.z, it.pos.y, { x: it.pos.x, z: it.pos.z - 1 });
}

/** Holds Interact on the focus until the hold completes (a press for a plain one). */
function use(s: C.CampaignWorldState, log?: string[]): void {
  step(s, { interact: true, interactHeld: true }, 1, log);
  for (let t = 0; t < 5 * HZ && s.hold.target >= 0; t += 1) step(s, { interactHeld: true }, 1, log);
  expect(s.hold.target).toBe(-1);
}

/** A state with the player at the wheel of the first vehicle of `kind`, moved to (x, z) facing `heading`. */
function inVehicle(kind: OW.VehicleKind, x: number, z: number, heading: number): { s: C.CampaignWorldState; i: number } {
  const s = C.createWorldState(W);
  const i = s.vehicles.findIndex((v) => v.kind === kind);
  const v = s.vehicles[i]!;
  const y = OW.vehicleGround(world, VR, kind, x, z, heading, OW.heightAt(world.field, x, z), 0);
  if (y === null) throw new Error(`a ${kind} can't be at (${x}, ${z})`);
  Object.assign(v, { x, y, z, heading, speed: 0, steer: 0, driven: true });
  s.player.mode = "drive";
  s.player.modeData = { kind: "drive", vehicle: i };
  Object.assign(s.player.body, { x, y, z, vy: 0, mode: "land" });
  return { s, i };
}

/* ------------------------------------------------------------------ content */

/** Switches every object's solid off (doors open, props gone) for the reachability checks, and back. */
function withObjectsOff<X>(f: () => X): X {
  for (let k = 0; k < O.solids.length; k += 1) OW.setSlot(cs, O.slotBase + k, false);
  try {
    return f();
  } finally {
    C.syncWorld(W, C.createWorldState(W));
  }
}

/** Whether a static solid (the world's own, not an object's) stops a body standing at (x, y, z). */
const staticBlocked = (x: number, z: number, y: number, r = RADIUS - 1): boolean => {
  const i = OW.blockerAt(cs, x, z, r, y, y + HEIGHT);
  return i >= 0 && i < BASE;
};

const roadDistance = (area: OW.Area): { id: string; d: number } => {
  let best = { id: "", d: Number.POSITIVE_INFINITY };
  for (const r of W.roads) {
    for (let i = 0; i < r.xs.length; i += 1) {
      const d = C.distanceToArea(area, r.xs[i]!, r.zs[i]!) - r.halfWidthMilli;
      if (d < best.d) best = { id: r.id, d };
    }
  }
  return best;
};

/**
 * The places a body must be able to use (ladder feet and tops, line starts and ends, pads and their
 * landings, lift cars, trial markers), with a reach; `interact`: an Interact press means something there.
 */
function traversalPoints(): { id: string; x: number; y: number; z: number; r: number; interact: boolean }[] {
  const out: { id: string; x: number; y: number; z: number; r: number; interact: boolean }[] = [];
  const at = (id: string, x: number, y: number, z: number, r: number, interact: boolean): void => {
    out.push({ id, x, y, z, r, interact });
  };
  for (const l of T.ladders) {
    at(`${l.id} foot`, l.x, l.bottom, l.z, T.rules.ladderReachMilli, true);
    at(`${l.id} top`, l.topX, l.top, l.topZ, T.rules.ladderReachMilli, true);
  }
  for (const z of T.ziplines) {
    at(`${z.id} start`, z.a.x, z.a.y, z.a.z, T.rules.zipAttachMilli, true);
    at(`${z.id} end`, z.b.x, z.b.y, z.b.z, 1000, false);
  }
  for (const p of T.pads) {
    at(p.id, p.x, p.y, p.z, p.radius + 500, false);
    at(`${p.id} landing`, p.to.x, p.to.y, p.to.z, 1500, false);
  }
  for (const l of T.lifts) {
    const c = C.areaCentre(l.area);
    at(`${l.id} bottom`, c.x, l.bottom, c.z, T.rules.liftCallMilli, true);
    at(`${l.id} top`, c.x, l.top, c.z, T.rules.liftCallMilli, true);
  }
  for (const t of W.trials) at(`${t.id} start`, t.start.x, t.start.y, t.start.z, C.TRIAL_RULES.startReachMilli, true);
  return out;
}

const spawned = C.createWorldState(W).vehicles;

describe("chapter 1 objects: content", () => {
  it("has 13 doors, 12 levers and valves, 50 crates, 32 barrels, 8 caches, 24 fragments, 11 audio logs, the 6 beacons, 5 crew flags, 2 hatches and a tin", () => {
    const count = (k: string): number => O.interactables.filter((x) => x.kind === k).length;
    expect(O.doors.length).toBe(13);
    expect(count("door")).toBe(13);
    expect(count("lever") + count("valve")).toBe(12);
    expect(count("valve")).toBe(4);
    expect(O.crates.length).toBe(50);
    expect(O.barrels.length).toBe(32);
    expect(count("cache")).toBe(8);
    expect(O.fragments.length).toBe(24);
    expect(count("log")).toBe(11);
    expect(count("beacon")).toBe(6);
    expect(count("crew-flag")).toBe(5);
    expect(count("hatch")).toBe(2);
    expect(count("tin")).toBe(1);
    // The Undercroft's and the outposts' come last of each kind (the specials after the beacons).
    expect([O.doors.at(-1)!.id, O.barrels.at(-1)!.id]).toEqual([C.CH1_UNDERCROFT_IDS.door, "barrel-undercroft-2"]);
    expect(O.interactables.slice(-8).map((x) => x.kind)).toEqual(["tin", "hatch", "hatch", "crew-flag", "crew-flag", "crew-flag", "crew-flag", "crew-flag"]);
    expect(O.beacons.map((b) => b.id)).toEqual(W.spawns.beacons.map((b) => b.id));
    const ids = [...O.interactables, ...O.crates, ...O.barrels, ...O.fragments].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Each solid on its own slot, after the lifts'.
    expect(O.slotBase).toBe(T.lifts.length);
    // Then the bosses' (bosses.ts: seals, drop sites).
    expect(W.bosses.slotBase).toBe(T.lifts.length + O.solids.length);
    expect(cs.slotEnabled.length).toBe(T.lifts.length + O.solids.length + W.bosses.solids.length);
    const per: Record<string, Record<string, number>> = {};
    const add = (d: string | null, k: string): void => {
      const key = d ?? "wild";
      per[key] ??= {};
      per[key]![k] = (per[key]![k] ?? 0) + 1;
    };
    for (const it of O.interactables) add(it.district, it.kind);
    for (const c of O.crates) add(c.district, "crate");
    for (const c of O.barrels) add(c.district, "barrel");
    for (const f of O.fragments) add(f.district, "fragment");
    console.log(`objects by district: ${JSON.stringify(per)}`);
  });

  it("spans each door across its opening: its ends against the solids either side, nothing static in it, a body's room to pass", () => {
    const bad: string[] = [];
    for (const d of O.doors) {
      const a = d.area as Extract<OW.Area, { shape: "box" }>;
      const alongX = d.a.z === d.b.z;
      const mid = d.y + Math.min(1500, Math.floor(d.h / 2));
      const span = alongX ? a.maxX - a.minX : a.maxZ - a.minZ;
      if (span < 2 * RADIUS + 600) bad.push(`${d.id} only ${span} mm wide`);
      // Nothing static inside it (shrunk a millimetre).
      const inner = OW.rectArea(a.minX + 1, a.maxX - 1, a.minZ + 1, a.maxZ - 1);
      for (let i = 0; i < BASE; i += 1) {
        const s = cs.solids[i]!;
        if (s.yMax <= d.y || s.yMin >= d.y + d.h || (s.flags & OW.FLAG.move) === 0) continue;
        const sa = s.round === 1 ? OW.circleArea(s.x, s.z, s.radius) : OW.rectArea(s.minX, s.maxX, s.minZ, s.maxZ);
        if (C.areasMeet(inner, sa, -1)) bad.push(`${d.id} overlaps solid ${i}`);
      }
      // Each end 150 mm past it is inside a static solid at mid-height.
      const cx = Math.floor((a.minX + a.maxX) / 2);
      const cz = Math.floor((a.minZ + a.maxZ) / 2);
      const ends = alongX
        ? [
            [a.minX - 150, cz],
            [a.maxX + 150, cz],
          ]
        : [
            [cx, a.minZ - 150],
            [cx, a.maxZ + 150],
          ];
      for (const [x, z] of ends) {
        const i = OW.blockerAt(cs, x!, z!, 0, mid, mid + 1);
        if (i < 0 || i >= BASE) bad.push(`${d.id} end (${x}, ${z}) not against a solid`);
      }
      // A body can stand either side of it.
      for (const side of [-1, 1]) {
        const x = alongX ? cx : cx + side * 1200;
        const z = alongX ? cz + side * 1200 : cz;
        if (OW.groundFooting(world, x, z) === OW.FOOTING.none) bad.push(`${d.id} no footing on side ${side}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("stands every crate and barrel on its floor, clear of solids, roads, each other, the traversal, vehicle spots, beacons and the start", () => {
    const props = [...O.crates, ...O.barrels];
    const points = traversalPoints();
    const bad: string[] = [];
    const reserved = [{ id: "start", x: W.spawns.start.x, z: W.spawns.start.z }, ...O.beacons.map((b) => ({ id: b.id, x: b.at.x, z: b.at.z })), ...O.beacons.map((b) => ({ id: `${b.id} spot`, x: b.spot.x, z: b.spot.z }))];
    for (const p of props) {
      const grown = p.area.shape === "cylinder" ? OW.circleArea(p.x, p.z, p.area.radius + 100) : OW.rectArea(p.area.minX - 100, p.area.maxX + 100, p.area.minZ - 100, p.area.maxZ + 100);
      for (const i of OW.near(cs, p.x, p.z, 3000)) {
        if (i >= BASE) continue;
        const s = cs.solids[i]!;
        if (s.yMax <= p.y || s.yMin >= p.y + p.h) continue;
        const sa = s.round === 1 ? OW.circleArea(s.x, s.z, s.radius) : OW.rectArea(s.minX, s.maxX, s.minZ, s.maxZ);
        if (C.areasMeet(grown, sa, 0)) bad.push(`${p.id} against solid ${i}`);
      }
      for (const st of W.structures) {
        if (st.solid || C.unchecked(st)) continue;
        if (C.areasMeet(p.area, C.footprintOf(st), 200) && st.y < p.y + p.h && st.y + st.h > p.y) bad.push(`${p.id} in ${st.id}`);
      }
      // On its floor: no corner more than 0.4 m over its base.
      const corners = p.area.shape === "cylinder" ? [[p.x, p.z]] : [[p.area.minX, p.area.minZ], [p.area.maxX, p.area.minZ], [p.area.minX, p.area.maxZ], [p.area.maxX, p.area.maxZ]];
      for (const [x, z] of corners) if (OW.standY(world, x!, z!) - p.y > 400 || p.y - OW.standY(world, x!, z!) > 600) bad.push(`${p.id} not on its floor at (${x}, ${z})`);
      if (p.y <= world.waterMilli) bad.push(`${p.id} in the water`);
      const road = roadDistance(p.area);
      if (road.d < 1000) bad.push(`${p.id} ${road.d} mm off ${road.id}`);
      for (const r of reserved) if (C.distanceToArea(p.area, r.x, r.z) < 3000) bad.push(`${p.id} by ${r.id}`);
      for (const v of spawned) if (OW.rimDistance(OW.vehicleShape(VR, v), p.x, p.z) < 2500) bad.push(`${p.id} by ${v.id}`);
      for (const t of points) if (Math.abs(t.y - p.y) < 3000 && C.distanceToArea(p.area, t.x, t.z) < t.r + 1000) bad.push(`${p.id} at ${t.id}`);
      for (const t of W.trials) for (const c of t.checkpoints) if (Math.abs(c.y - p.y) < 3000 && C.distanceToArea(p.area, c.x, c.z) < c.radius + 1000) bad.push(`${p.id} at ${t.id} ${c.id}`);
      for (const d of O.doors) if (C.areasMeet(p.area, d.area, 1500)) bad.push(`${p.id} at ${d.id}`);
    }
    for (let i = 0; i < props.length; i += 1) for (let j = i + 1; j < props.length; j += 1) if (C.areasMeet(props[i]!.area, props[j]!.area, 100) && Math.abs(props[i]!.y - props[j]!.y) < 1000) bad.push(`${props[i]!.id} / ${props[j]!.id}`);
    expect(bad).toEqual([]);
  });

  it("keeps every interactable's reach apart from the ladders, lines, pads, lifts, vehicles and trial markers (one press, one meaning)", () => {
    const points = traversalPoints().filter((t) => t.interact);
    const bad: string[] = [];
    for (const it of O.interactables) {
      for (const t of points) if (Math.abs(t.y - it.pos.y) < 1500 && Math.hypot(t.x - it.pos.x, t.z - it.pos.z) < t.r + it.radius + RADIUS) bad.push(`${it.id} / ${t.id}`);
      for (const v of spawned) if (Math.abs(v.y - it.pos.y) < 1500 && OW.rimDistance(OW.vehicleShape(VR, v), it.pos.x, it.pos.z) < VR.enterReachMilli + it.radius + RADIUS) bad.push(`${it.id} / ${v.id}`);
      for (const o of O.interactables) if (o !== it && Math.abs(o.pos.y - it.pos.y) < 1500 && Math.hypot(o.pos.x - it.pos.x, o.pos.z - it.pos.z) < Math.max(o.radius, it.radius)) bad.push(`${it.id} / ${o.id}`);
    }
    expect(bad).toEqual([]);
  });

  it("stands every interactable, fragment and drop point where a body stands: on ground, a deck or a top, not in a solid", () => {
    const bad: string[] = [];
    const spots = [...O.interactables.map((it) => ({ id: it.id, ...it.pos, swim: false })), ...O.fragments.map((f) => ({ ...f, swim: f.y < world.waterMilli }))];
    withObjectsOff(() => {
      for (const p of spots) {
        if (p.swim) {
          if (!OW.swimAt(world, p.x, p.z) || OW.swimY(world, p.x, p.z) !== p.y) bad.push(`${p.id} not a swim at ${p.y}`);
          continue;
        }
        if (staticBlocked(p.x, p.z, p.y)) bad.push(`${p.id} in a solid`);
        if (surfaceOf(p.x, p.z, p.y) === null) bad.push(`${p.id} on nothing at ${p.y}`);
      }
    });
    // Nor in a crate or barrel (standing).
    for (const p of spots) for (const c of [...O.crates, ...O.barrels]) if (Math.abs(c.y - p.y) < HEIGHT && C.distanceToArea(c.area, p.x, p.z) < RADIUS + 200) bad.push(`${p.id} in ${c.id}`);
    expect(bad).toEqual([]);
  });

  it("puts everything within reach: ground spots by walking or swimming from the start (doors open), tops and decks from where the traversal arrives", () => {
    const bad: string[] = [];
    const spots = [
      ...O.interactables.map((it) => ({ id: it.id, ...it.pos })),
      ...O.fragments.map((f) => ({ id: f.id, x: f.x, y: f.y, z: f.z })),
      ...[...O.crates, ...O.barrels].map((p) => ({ id: p.id, x: p.x, y: p.y, z: p.z })),
    ];
    withObjectsOff(() => {
      const reach = groundReach();
      const arrivals = new Set(arrivalPoints().map((a) => surfaceOf(a.x, a.z, a.y)).filter((s): s is string => s !== null && s !== "ground"));
      for (const p of spots) {
        const surface = surfaceOf(p.x, p.z, p.y);
        if (p.y < world.waterMilli || surface === "ground" || surface === null) {
          if (!reach(p.x, p.z, p.y)) bad.push(`${p.id} not reached from the start`);
        } else if (!arrivals.has(surface) && !groundSurfaces.has(surface)) bad.push(`${p.id} on ${surface}: nothing arrives there`);
      }
    });
    expect(bad).toEqual([]);
  });

  it("names a key the mechanic's log gives, and rules and lights the client can draw", () => {
    const mech = O.interactables[itIndex("log-mechanic")]!;
    expect(mech.effects).toContainEqual({ kind: "give", item: `key:${C.CH1_MOTOR_POOL_KEY}`, n: 1 });
    expect(O.objectRules.map((r) => r.id)).toEqual(["pipeline-vented", "momo-flask"]);
    expect(O.liftPower).toEqual(T.lifts.map((l) => (l.id === "lift-crane" ? C.CH1_FLAGS.cranePower : l.id === "lift-gantry" ? C.CH1_FLAGS.dockwarden : l.id === "lift-undercroft" ? C.CH1_UNDERCROFT_FLAGS.valve : null)));
    expect(O.lights.length).toBeGreaterThanOrEqual(4);
  });
});

/* ------------------------------------------------------------------ reachability helpers */

/** Platforms (not lift cars) grouped into walkable tops: touching and level within a step. */
const platformComponent: number[] = (() => {
  const ps = cs.platforms;
  const parent = ps.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const areaOf = (p: OW.Platform): OW.Area => (p.round === 1 ? OW.circleArea(p.x, p.z, p.radius) : OW.rectArea(p.minX, p.maxX, p.minZ, p.maxZ));
  for (let i = 0; i < ps.length; i += 1) {
    for (let j = i + 1; j < ps.length; j += 1) {
      if (ps[i]!.slot >= 0 || ps[j]!.slot >= 0 || Math.abs(ps[i]!.y - ps[j]!.y) > R.stepUpMilli) continue;
      if (C.areasMeet(areaOf(ps[i]!), areaOf(ps[j]!), 50)) parent[root(i)] = root(j);
    }
  }
  return ps.map((_, i) => root(i));
})();

/** What a body standing at (x, y, z) stands on: "p<component>" a platform, "s<i>" a static solid's top, "ground" the ground or a deck, or null. */
function surfaceOf(x: number, z: number, y: number): string | null {
  const p = OW.platformAt(cs, x, z, y, 0);
  if (p >= 0 && cs.platforms[p]!.slot < 0 && OW.platformTop(cs, p) === y) return `p${platformComponent[p]}`;
  for (const i of OW.near(cs, x, z, 0)) if (i < BASE && (cs.solids[i]!.flags & OW.FLAG.move) !== 0 && OW.solidTop(cs, i) === y) return `s${i}`;
  if (OW.standY(world, x, z) === y && OW.groundFooting(world, x, z) !== OW.FOOTING.none) return "ground";
  return null;
}

/** Platform tops you can walk onto from the ground (the cliff shelves). */
const groundSurfaces: Set<string> = (() => {
  const out = new Set<string>();
  cs.platforms.forEach((p, i) => {
    if (p.slot >= 0) return;
    const pts: [number, number][] = p.round === 1 ? [] : [
      [p.minX - 400, Math.floor((p.minZ + p.maxZ) / 2)],
      [p.maxX + 400, Math.floor((p.minZ + p.maxZ) / 2)],
      [Math.floor((p.minX + p.maxX) / 2), p.minZ - 400],
      [Math.floor((p.minX + p.maxX) / 2), p.maxZ + 400],
    ];
    for (const [x, z] of pts) if (OW.groundFooting(world, x, z) !== OW.FOOTING.none && Math.abs(OW.standY(world, x, z) - p.y) <= R.stepUpMilli) out.add(`p${platformComponent[i]}`);
  });
  return out;
})();

/** Where the traversal puts a body: ladder tops, line ends, pad landings, ledge tops, beside a lift car at its top. */
function arrivalPoints(): { x: number; y: number; z: number }[] {
  const out: { x: number; y: number; z: number }[] = [];
  for (const l of T.ladders) out.push({ x: l.topX, y: l.top, z: l.topZ });
  for (const z of T.ziplines) out.push(z.b);
  for (const p of T.pads) out.push(p.to);
  for (const l of T.ledges) {
    const top = C.ledgePoint(l, Math.floor(l.length / 2), -T.rules.mantleInMilli);
    out.push({ x: top.x, y: l.y, z: top.z });
  }
  for (const l of T.lifts) {
    const a = l.area as Extract<OW.Area, { shape: "box" }>;
    const cx = Math.floor((a.minX + a.maxX) / 2);
    const cz = Math.floor((a.minZ + a.maxZ) / 2);
    for (const [x, z] of [
      [a.minX - 500, cz],
      [a.maxX + 500, cz],
      [cx, a.minZ - 500],
      [cx, a.maxZ + 500],
    ]) out.push({ x: x!, y: l.top, z: z! });
  }
  return out;
}

/**
 * The ground a body reaches from the start (every object's solid off): a flood over a 2.5 m grid
 * of ground footing and water, stepping up no more than a step between cells (dropping any
 * height), a cell's line to the next clear at its quarter points. Returns a test for a spot: a
 * reached cell within 4 m with a clear walk (or swim) to it.
 */
function groundReach(): (x: number, z: number, y: number) => boolean {
  const G = 2500;
  const f = world.field;
  const x0 = f.originXMilli;
  const z0 = f.originZMilli;
  const nx = Math.floor(OW.fieldWidthMilli(f) / G);
  const nz = Math.floor(OW.fieldDepthMilli(f) / G);
  const kind = new Int8Array(nx * nz); // 0 nothing, 1 land, 2 swim
  const ys = new Int32Array(nx * nz);
  for (let j = 0; j < nz; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const x = x0 + i * G;
      const z = z0 + j * G;
      const k = j * nx + i;
      if (OW.groundFooting(world, x, z) !== OW.FOOTING.none) {
        kind[k] = 1;
        ys[k] = OW.standY(world, x, z);
      } else if (OW.swimAt(world, x, z)) {
        kind[k] = 2;
        ys[k] = world.waterMilli;
      }
    }
  }
  const seen = new Uint8Array(nx * nz);
  const sx = Math.round((W.spawns.start.x - x0) / G);
  const sz = Math.round((W.spawns.start.z - z0) / G);
  const queue = [sz * nx + sx];
  seen[queue[0]!] = 1;
  const clear = (ax: number, az: number, bx: number, bz: number): boolean => {
    for (const q of [1, 2, 3]) {
      const x = ax + Math.floor(((bx - ax) * q) / 4);
      const z = az + Math.floor(((bz - az) * q) / 4);
      if (OW.groundFooting(world, x, z) === OW.FOOTING.none && !OW.swimAt(world, x, z)) return false;
    }
    return true;
  };
  while (queue.length > 0) {
    const k = queue.pop()!;
    const i = k % nx;
    const j = Math.floor(k / nx);
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const ni = i + di;
      const nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue;
      const n = nj * nx + ni;
      if (seen[n] || kind[n] === 0) continue;
      if (ys[n]! - ys[k]! > R.stepUpMilli) continue;
      if (!clear(x0 + i * G, z0 + j * G, x0 + ni * G, z0 + nj * G)) continue;
      seen[n] = 1;
      queue.push(n);
    }
  }
  const reachedAt = (x: number, z: number, y: number): boolean => {
    const ci = Math.round((x - x0) / G);
    const cj = Math.round((z - z0) / G);
    for (let dj = -2; dj <= 2; dj += 1) {
      for (let di = -2; di <= 2; di += 1) {
        const i = ci + di;
        const j = cj + dj;
        if (i < 0 || j < 0 || i >= nx || j >= nz || !seen[j * nx + i]) continue;
        const cx = x0 + i * G;
        const cz = z0 + j * G;
        if (Math.hypot(cx - x, cz - z) > 4000 || y - ys[j * nx + i]! > R.stepUpMilli) continue;
        if (clear(cx, cz, x, z)) return true;
      }
    }
    return false;
  };
  // A deck (the pier) is walked from either end: everything on it is reached when an end is.
  const decks = cs.decks.map((d) => reachedAt(d.ax, d.az, d.ay) || reachedAt(d.bx, d.bz, d.by));
  return (x, z, y) => {
    const d = OW.deckIndexAt(cs, x, z);
    if (d >= 0 && decks[d] && OW.deckTopAt(cs, x, z) === y) return true;
    return reachedAt(x, z, y);
  };
}

/* ------------------------------------------------------------------ the focus */

describe("chapter 1 objects: the focus", () => {
  it("ranks by priority, then distance, then index, and needs the body to face a coned one", () => {
    const at = { x: 0, y: 0, z: 0 };
    const mk = (id: string, x: number, z: number, priority: number, cone?: number): C.Interactable => ({ id, kind: "lever", district: null, pos: { ...at, x, z }, radius: 2000, rise: 1500, prompt: id, priority, effects: [], ...(cone === undefined ? {} : { cone }) });
    const list = [mk("far-high", 1500, 0, 50), mk("near-low", 500, 0, 10), mk("mid-high", 1000, 0, 50), mk("behind", -800, 0, 90, 64)];
    const index = C.buildPointIndex(world.field, list.map((x) => x.pos));
    const east = OW.aimToward(1, 0);
    const west = OW.aimToward(-1, 0);
    // Facing east: "behind" (west of you, coned) is out; of the two priority-50 ones the nearer.
    expect(C.bestInReach(list, index, 2000, { ...at, yaw: east }, () => true)).toBe(2);
    // Facing west: "behind" is faced and outranks them.
    expect(C.bestInReach(list, index, 2000, { ...at, yaw: west }, () => true)).toBe(3);
    // Out of its rise, or not eligible.
    expect(C.bestInReach(list, index, 2000, { ...at, y: 2000, yaw: east }, () => true)).toBe(-1);
    expect(C.bestInReach(list, index, 2000, { ...at, yaw: east }, (i) => i !== 2)).toBe(0);
    // On a tie of priority and distance, the lower index.
    const tie = [mk("a", 1000, 0, 5), mk("b", 0, 1000, 5)];
    expect(C.bestInReach(tie, C.buildPointIndex(world.field, tie.map((x) => x.pos)), 2000, { ...at, yaw: 0 }, () => true)).toBe(0);
  });

  it("answers the same from the 16 m buckets as from a scan of everything", () => {
    for (let k = 0; k < 400; k += 1) {
      const x = ((k * 7919) % 900_000) - 450_000;
      const z = ((k * 104_729) % 900_000) - 450_000;
      const got = C.pointsNear(O.interactableIndex, x, z, 20_000);
      const want = O.interactables.map((it, i) => ({ it, i })).filter(({ it }) => Math.abs(it.pos.x - x) <= 20_000 && Math.abs(it.pos.z - z) <= 20_000).map(({ i }) => i);
      for (const i of want) expect(got).toContain(i);
      expect([...got].sort((a, b) => a - b)).toEqual(got);
    }
  });

  it("puts a lever in focus when you face it, and not with your back to it; the HUD's focusFor says so", () => {
    const i = itIndex("lever-crane-power");
    const it = O.interactables[i]!;
    const s = standAt(it.pos.x + 800, it.pos.z, undefined, { x: it.pos.x, z: it.pos.z });
    step(s);
    expect(s.focus).toBe(i);
    expect(C.focusFor(W, s)).toMatchObject({ kind: "object", index: i, id: "lever-crane-power", prompt: "Pull lever", locked: false });
    const away = standAt(it.pos.x + 800, it.pos.z, undefined, { x: it.pos.x + 5000, z: it.pos.z });
    step(away);
    expect(away.focus).toBe(-1);
    expect(C.focusFor(W, away)).toBeNull();
  });

  it("gives a vehicle and a trial's marker the press first (focusFor in the sim's order)", () => {
    const car = spawned.find((v) => v.id === "car-crash-beach-1")!;
    const s = standAt(car.x + 2200, car.z);
    expect(C.focusFor(W, s)?.kind).toBe("vehicle");
    const course = W.trials[0]!;
    const t = standAt(course.start.x, course.start.z);
    expect(C.focusFor(W, t)).toMatchObject({ kind: "trial", prompt: "Start course" });
  });
});

/* ------------------------------------------------------------------ doors, levers, valves */

describe("chapter 1 objects: doors and levers", () => {
  it("a shut door stops a body; Interact opens it and the body walks through; it won't shut on you", () => {
    const [d] = byId(O.doors, "door-yard-gate-1");
    const a = d.area as Extract<OW.Area, { shape: "box" }>;
    const cx = Math.floor((a.minX + a.maxX) / 2);
    const s = standAt(cx, a.maxZ + 2500, undefined, { x: cx, z: a.minZ });
    step(s, { moveZ: -1000 }, 2 * HZ);
    expect(s.player.body.z).toBeGreaterThan(a.maxZ + RADIUS - 10);
    expect(C.focusFor(W, s)).toMatchObject({ kind: "object", id: d.id, prompt: "Open gate" });
    step(s, { interact: true });
    expect(kinds(s)).toContain("door-open");
    expect(cs.slotEnabled[d.slot]).toBe(0);
    expect(until(s, { moveZ: -1000 }, (x) => x.player.body.z < a.minZ - 1500, 3 * HZ)).toBeGreaterThan(0);
    // Back into the doorway: Interact won't shut it on you.
    expect(until(s, { moveZ: 1000 }, (x) => x.player.body.z > a.minZ - 100, 2 * HZ)).toBeGreaterThan(0);
    step(s, { interact: true });
    expect(kinds(s)).toContain("door-blocked");
    expect(C.focusFor(W, s)).toMatchObject({ prompt: "Close gate" });
  });

  it("a shut door stops a car (a ram on the door's solid); open, the car drives through", () => {
    const [d] = byId(O.doors, "door-yard-gate-1");
    const a = d.area as Extract<OW.Area, { shape: "box" }>;
    const cx = Math.floor((a.minX + a.maxX) / 2);
    const run = (open: boolean): { s: C.CampaignWorldState; v: C.VehicleState; rams: C.WorldEvent[] } => {
      const { s, i } = inVehicle("sports", cx, a.maxZ + 6500, 2048);
      if (open) s.props.used[d.interactable] = 1;
      const v = s.vehicles[i]!;
      const rams: C.WorldEvent[] = [];
      for (let t = 0; t < 3 * HZ; t += 1) {
        C.stepWorld(W, s, input({ moveZ: 400 }));
        rams.push(...s.events.filter((e) => e.kind === "ram"));
        if (v.z < a.minZ - 6000) break;
      }
      return { s, v, rams };
    };
    const shut = run(false);
    expect(shut.v.z).toBeGreaterThan(a.maxZ);
    expect(shut.rams.some((e) => e.target === cs.solids[d.solid]!.tag)).toBe(true);
    const open = run(true);
    expect(open.v.z).toBeLessThan(a.minZ - 3000);
  });

  it("a lever works the door linked to it (the Motor Pool alley), and the locked gate needs the mechanic's key", () => {
    const [east] = byId(O.doors, "door-motor-alley-e");
    const [west] = byId(O.doors, "door-motor-alley-w");
    const s = atInteractable("lever-motor-alley");
    step(s);
    expect(C.focusFor(W, s)).toMatchObject({ id: "lever-motor-alley", prompt: "Pull lever" });
    const log: string[] = [];
    use(s, log);
    expect(C.hasFlag(s.flags, C.CH1_FLAGS.motorAlley)).toBe(true);
    expect(log.some((e) => e.endsWith(`door-open:${O.doors.indexOf(east)}:${east.id}`))).toBe(true);
    expect(cs.slotEnabled[east.slot]).toBe(0);
    use(s, log);
    expect(C.hasFlag(s.flags, C.CH1_FLAGS.motorAlley)).toBe(false);
    expect(cs.slotEnabled[east.slot]).toBe(1);
    // The linked gate itself only says where it's worked from.
    const g = standAt(east.a.x - 1200, (east.a.z + east.b.z) / 2, undefined, { x: east.a.x, z: (east.a.z + east.b.z) / 2 });
    step(g);
    expect(C.focusFor(W, g)).toMatchObject({ id: east.id, locked: true, prompt: "Opened from inside" });
    // The west gate: locked without the key, open with it.
    const w = standAt(west.a.x - 1200, (west.a.z + west.b.z) / 2, undefined, { x: west.a.x, z: (west.a.z + west.b.z) / 2 });
    step(w);
    expect(C.focusFor(W, w)).toMatchObject({ id: west.id, locked: true });
    step(w, { interact: true });
    expect(kinds(w)).toContain("locked");
    expect(C.doorOpen(west, w)).toBe(false);
    C.addItem(w.inventory, `key:${C.CH1_MOTOR_POOL_KEY}`, 1);
    step(w, { interact: true });
    expect(kinds(w)).toContain("door-open");
    expect(C.doorOpen(west, w)).toBe(true);
  });

  it("the three valves (held) vent the pipeline: the pump yard's gates unlock and the Blast Gate's lever shuts and opens the gate", () => {
    const s = atInteractable("valve-pump-1");
    const log: string[] = [];
    // A hold let go early does nothing.
    step(s, { interact: true, interactHeld: true }, 1, log);
    expect(s.hold.target).toBe(itIndex("valve-pump-1"));
    step(s, { interactHeld: true }, 20, log);
    step(s, { interactHeld: false }, 1, log);
    expect(log.some((e) => e.includes("hold-cancel"))).toBe(true);
    expect(C.hasFlag(s.flags, C.CH1_FLAGS.valve1)).toBe(false);
    // Held to the end, each valve; the third fires the rule.
    for (const id of ["valve-pump-1", "valve-pump-2", "valve-pump-3"]) {
      const it = O.interactables[itIndex(id)]!;
      C.placePlayer(world, s, it.pos.x, it.pos.z, 0);
      s.player.body.yaw = OW.aimToward(it.pos.x - s.player.body.x, it.pos.z - s.player.body.z - 1);
      step(s);
      expect(C.focusFor(W, s)).toMatchObject({ id, prompt: "Turn valve", holdTicks: 60 });
      use(s, log);
      expect(s.props.used[itIndex(id)]).toBe(1);
      expect(C.focusFor(W, s)).toBeNull();
    }
    expect(C.hasFlag(s.flags, C.CH1_FLAGS.vented)).toBe(true);
    expect(log.filter((e) => e.includes(":rule:")).map((e) => e.split(":").at(-1))).toEqual(["pipeline-vented"]);
    // The pump yard's gate opens now.
    const [yard] = byId(O.doors, "door-pump-yard-e");
    C.placePlayer(world, s, yard.a.x + 1200, Math.floor((yard.a.z + yard.b.z) / 2), OW.aimToward(-1, 0));
    step(s);
    expect(C.focusFor(W, s)).toMatchObject({ id: yard.id, locked: false, prompt: "Open gate" });
    step(s, { interact: true });
    expect(C.doorOpen(yard, s)).toBe(true);
    // The Blast Gate: open as the chapter starts; the west lookout's lever shuts it, and opens it again.
    const [gate] = byId(O.doors, "door-blast-gate");
    expect(C.doorOpen(gate, s)).toBe(true);
    const lever = O.interactables[itIndex("lever-blast-gate")]!;
    const fresh = standAt(lever.pos.x, lever.pos.z, lever.pos.y, { x: lever.pos.x, z: lever.pos.z - 1 });
    step(fresh);
    expect(C.focusFor(W, fresh)).toMatchObject({ id: "lever-blast-gate", locked: true });
    step(fresh, { interact: true });
    expect(kinds(fresh)).toContain("locked");
    Object.assign(s.player.body, { x: lever.pos.x, y: lever.pos.y, z: lever.pos.z, vy: 0, mode: "land" });
    s.player.mode = "ground";
    use(s, log);
    expect(C.doorOpen(gate, s)).toBe(false);
    expect(cs.slotEnabled[gate.slot]).toBe(1);
    use(s, log);
    expect(C.doorOpen(gate, s)).toBe(true);
  });

  it("the crane's lift has no power until its lever is on", () => {
    const [lift, li] = byId(T.lifts, "lift-crane");
    const c = C.areaCentre(lift.area);
    const s = standAt(c.x, c.z);
    step(s, {}, 5);
    expect(s.player.mode).toBe("lift");
    step(s, { interact: true });
    expect(kinds(s)).toContain("lift-no-power");
    step(s, {}, HZ);
    expect(s.lifts[li]!.pos).toBe(0);
    C.setFlag(s.flags, C.CH1_FLAGS.cranePower);
    step(s, { interact: true });
    expect(kinds(s)).toContain("lift-depart");
    step(s, {}, HZ);
    expect(s.lifts[li]!.pos).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------------ crates and barrels */

describe("chapter 1 objects: crates and barrels", () => {
  it("a strike breaks the crate in front of you; its scrap lies there until you walk over it", () => {
    const [c, k] = byId(O.crates, "crate-motor-pool-9");
    const s = standAt(c.x - 1200, c.z, undefined, { x: c.x, z: c.z });
    step(s);
    // The attack press starts a light strike (combat.ts); it lands at its hit frame.
    const hitFrame = C.combatCtxOf(W).ticks.lightHit;
    // Facing away, nothing.
    const away = standAt(c.x - 1200, c.z, undefined, { x: c.x - 5000, z: c.z });
    step(away, { attack: true });
    expect(kinds(away)).toContain("attack");
    step(away, {}, hitFrame - 1);
    expect(kinds(away)).toContain("strike");
    expect(away.props.crates[k]).toBe(0);
    step(s, { attack: true });
    expect(s.props.crates[k]).toBe(0);
    step(s, {}, hitFrame - 1);
    expect(kinds(s)).toEqual(expect.arrayContaining(["strike", "crate-break"]));
    expect(s.props.crates[k]).toBe(1);
    expect(cs.slotEnabled[c.slot]).toBe(0);
    expect(s.props.drops).toEqual([{ x: c.x, y: c.y, z: c.z, scrap: c.scrap }]);
    // The strike is still under way (its recovery) after it lands.
    expect(s.player.attackTicks).toBeGreaterThan(0);
    expect(until(s, toward(s, c.x, c.z), (x) => kinds(x).includes("pickup"), 2 * HZ)).toBeGreaterThan(0);
    expect(s.inventory.scrap).toBe(c.scrap);
    expect(s.props.drops).toEqual([]);
  });

  it("a blast hurts the player less the further away (60 at the barrel, 0 at 4 m), clamped at 0 with a 'player-down'", () => {
    const [b, k] = byId(O.barrels, "barrel-signal-hill-1");
    for (const [d, want] of [
      [1000, 45],
      [2000, 30],
      [3000, 15],
      [4500, 0],
    ] as const) {
      const s = standAt(b.x + d, b.z);
      expect(s.player.body.y).toBe(b.y);
      s.props.barrels[k] = 1;
      step(s);
      expect(kinds(s)).toContain("explode");
      expect(OR.playerMaxHp - s.player.hp, `at ${d} mm`).toBe(want);
    }
    const s = standAt(b.x + 1000, b.z);
    s.player.hp = 20;
    s.props.barrels[k] = 1;
    step(s);
    expect(s.player.hp).toBe(0);
    expect(kinds(s)).toEqual(expect.arrayContaining(["player-hurt", "player-down"]));
  });

  it("chains: one barrel struck at the Motor Pool's fuel pumps sets off the rest in turn, the same way every time (pinned)", () => {
    const hitFrame = C.combatCtxOf(W).ticks.lightHit;
    const run = (): { s: C.CampaignWorldState; log: string[] } => {
      const [b] = byId(O.barrels, "barrel-motor-pool-1");
      // Without encounters (the Motor Pool's fuel yard camp is right there): this pins the barrels alone.
      const s = C.createWorldState(W, { x: b.x - 1300, z: b.z, yaw: OW.aimToward(1300, 0) }, { encounters: false });
      const log: string[] = [];
      // The press, and the light strike lands at its hit frame (combat.ts).
      step(s, { attack: true }, 1, log);
      step(s, {}, hitFrame - 1, log);
      // Run west, away from the pumps.
      step(s, (x) => toward(x, b.x - 30_000, b.z, true), 3 * HZ, log);
      return { s, log };
    };
    const one = run();
    const two = run();
    expect(two.log).toEqual(one.log);
    expect(C.stateHash(two.s)).toBe(C.stateHash(one.s));
    const blown = one.log.filter((e) => e.includes(":explode:")).map((e) => e.split(":").at(-1));
    console.log(`chain: ${one.log.filter((e) => /explode|ignite|hurt|crate-break/.test(e)).join(" ")}, hp ${one.s.player.hp}, hash ${C.stateHash(one.s)}`);
    expect(blown).toEqual(expect.arrayContaining(["barrel-motor-pool-1", "barrel-motor-pool-2", "barrel-motor-pool-3", "barrel-motor-pool-4", "barrel-motor-pool-5"]));
    // The first blows 1.2 s after the strike lands; the rest follow on 0.2 s fuses.
    const first = Number(one.log.find((e) => e.includes(":explode:"))!.split(":")[0]);
    expect(first).toBe(hitFrame + Math.round(1.2 * HZ));
    // Change only on purpose (the objects' rules, the barrels' places, the sim).
    expect(C.stateHash(one.s)).toBe("e498e282");
  });

  it("a car rams through a crate (it breaks, the car keeps going, undamaged)", () => {
    const [c, k] = byId(O.crates, "crate-motor-pool-9");
    const { s, i } = inVehicle("sports", c.x - 18_000, c.z, 1024);
    const v = s.vehicles[i]!;
    const health = v.health;
    let ram: C.WorldEvent | undefined;
    for (let t = 0; t < 4 * HZ && v.x < c.x + 3000; t += 1) {
      C.stepWorld(W, s, input({ moveZ: 1000 }));
      ram ??= s.events.find((e) => e.kind === "ram");
    }
    expect(ram).toMatchObject({ target: cs.solids[c.solid]!.tag, damage: 0 });
    expect(s.props.crates[k]).toBe(1);
    expect(v.x).toBeGreaterThan(c.x + 3000);
    expect(v.health).toBe(health);
  });

  it("a car rams a barrel over and lights it; it blows a moment later and the blast hurts the car", () => {
    const [b, k] = byId(O.barrels, "barrel-crash-beach-2");
    const { s, i } = inVehicle("pickup", b.x, b.z + 20_000, 2048);
    const v = s.vehicles[i]!;
    const health = v.health;
    const log: string[] = [];
    for (let t = 0; t < 3 * HZ && s.props.barrels[k] === 0; t += 1) step(s, { moveZ: 600 }, 1, log);
    expect(log.some((e) => e.includes(`barrel-ignite:${k}`))).toBe(true);
    expect(cs.slotEnabled[b.slot]).toBe(0);
    // Brake beside it and wait for the blast.
    step(s, { moveZ: -1000 }, 2 * HZ, log);
    expect(log.some((e) => e.includes(`explode:${k}`))).toBe(true);
    expect(v.health).toBeLessThan(health);
  });
});

/* ------------------------------------------------------------------ caches, fragments, logs */

describe("chapter 1 objects: loot", () => {
  it("each Momo cache gives scrap once; the 8th a flask slot (and a flask)", () => {
    const caches = O.interactables.map((it, i) => ({ it, i })).filter(({ it }) => it.kind === "cache");
    const ctx = C.objectsCtxOf(W)!;
    const s = C.createWorldState(W);
    // Seven straight through the objects' API...
    for (const { i } of caches.slice(1)) C.useObject(ctx, s, i);
    expect(s.inventory.caches).toBe(7);
    expect(s.inventory.maxFlasks).toBe(OR.startFlasks);
    // ...and the last by hand, behind the Motor Pool's alley gates.
    const first = caches[0]!;
    expect(first.it.id).toBe("cache-motor-alley");
    const t = standAt(first.it.pos.x, first.it.pos.z + 900, undefined, first.it.pos);
    Object.assign(t.props, { used: [...s.props.used] });
    t.inventory = { ...s.inventory };
    step(t);
    expect(C.focusFor(W, t)).toMatchObject({ id: first.it.id, prompt: "Search cache" });
    const log: string[] = [];
    use(t, log);
    expect(t.inventory.caches).toBe(8);
    expect(t.inventory.maxFlasks).toBe(OR.startFlasks + 1);
    expect(t.inventory.flasks).toBe(OR.startFlasks + 1);
    expect(log.some((e) => e.endsWith(":momo-flask"))).toBe(true);
    const scrap = caches.reduce((n, { it }) => n + ((it.effects[0] as { n: number }).n ?? 0), 0);
    expect(t.inventory.scrap).toBe(scrap);
    // Spent: out of focus, and pressing again does nothing.
    expect(C.focusFor(W, t)).toBeNull();
  });

  it("a fragment is picked up by walking through it, once", () => {
    const [f, k] = byId(O.fragments, "frag-zip-crew");
    const s = standAt(f.x + 3000, f.z);
    expect(until(s, (x) => toward(x, f.x, f.z), (x) => kinds(x).includes("fragment"), 3 * HZ)).toBeGreaterThan(0);
    expect(s.props.fragments[k]).toBe(1);
    expect(s.inventory.fragments).toBe(1);
    step(s, (x) => toward(x, f.x - 3000, f.z), HZ);
    step(s, (x) => toward(x, f.x, f.z), HZ);
    expect(s.inventory.fragments).toBe(1);
  });

  it("an audio log plays once (an event with its id); the mechanic's gives the alley key", () => {
    const s = atInteractable("log-mechanic");
    step(s);
    expect(C.focusFor(W, s)).toMatchObject({ id: "log-mechanic", prompt: "Play audio log" });
    step(s, { interact: true });
    expect(s.events.find((e) => e.kind === "audio-log")).toMatchObject({ id: "log-mechanic" });
    expect(s.inventory.logs).toEqual(["log-mechanic"]);
    expect(s.inventory.keys).toEqual([C.CH1_MOTOR_POOL_KEY]);
    step(s, { interact: true });
    expect(kinds(s)).not.toContain("audio-log");
  });

  it("drinks a flask: hp back up to the cap 0.7 s in, a flask fewer; none when full", () => {
    const s = C.createWorldState(W);
    step(s, { flask: true });
    expect(s.inventory.flasks).toBe(OR.startFlasks);
    s.player.hp = 70;
    step(s, { flask: true });
    expect(s.inventory.flasks).toBe(OR.startFlasks - 1);
    expect(s.player.hp).toBe(70);
    step(s, {}, Math.round(0.7 * HZ));
    expect(s.player.hp).toBe(OR.playerMaxHp);
  });
});

/* ------------------------------------------------------------------ beacons */

describe("chapter 1 objects: beacons", () => {
  it("lights a beacon and rests there: hp and flasks back, the respawn set, broken crates and blown barrels back, loot not", () => {
    const [b, k] = byId(O.beacons, "beacon-motor-pool");
    const s = standAt(b.spot.x, b.spot.z, undefined, b.at);
    s.player.hp = 30;
    s.inventory.flasks = 0;
    s.props.crates[0] = 1;
    s.props.barrels[0] = -1;
    s.props.fragments[0] = 1;
    s.props.used[itIndex("cache-gantry-top")] = 1;
    step(s);
    expect(C.focusFor(W, s)).toMatchObject({ id: b.id, prompt: "Light beacon" });
    step(s, { interact: true });
    expect(kinds(s)).toEqual(expect.arrayContaining(["beacon-lit", "rest"]));
    expect(s.respawn).toBe(k);
    expect(s.player.hp).toBe(OR.playerMaxHp);
    expect(s.inventory.flasks).toBe(s.inventory.maxFlasks);
    expect(s.props.crates[0]).toBe(0);
    expect(s.props.barrels[0]).toBe(0);
    expect(s.props.fragments[0]).toBe(1);
    expect(s.props.used[itIndex("cache-gantry-top")]).toBe(1);
    expect(C.focusFor(W, s)).toMatchObject({ prompt: "Rest at beacon" });
    expect(C.respawnSpot(W, s)).toMatchObject({ x: b.spot.x, z: b.spot.z });
  });

  it("fast travels to a lit beacon, not to a dark one, not at the wheel or in a trial", () => {
    const s = C.createWorldState(W);
    expect(C.fastTravel(W, s, "beacon-signal-hill")).toBe(false);
    s.props.used[O.beacons.find((b) => b.id === "beacon-signal-hill")!.interactable] = 1;
    expect(C.beaconLit(W, s, "beacon-signal-hill")).toBe(true);
    expect(C.fastTravel(W, s, "beacon-signal-hill")).toBe(true);
    const b = O.beacons.find((x) => x.id === "beacon-signal-hill")!;
    expect(s.player.body).toMatchObject({ x: b.spot.x, z: b.spot.z, y: b.spot.y });
    expect(s.player.mode).toBe("ground");
    expect(kinds(s)).toContain("fast-travel");
    step(s, {}, 10);
    expect(s.player.mode).toBe("ground");
    const car = inVehicle("sports", 320 * M, 60 * M, 2144);
    car.s.props.used[b.interactable] = 1;
    expect(C.fastTravel(W, car.s, b.id)).toBe(false);
    const trial = C.createWorldState(W);
    trial.props.used[b.interactable] = 1;
    trial.trial = { ...trial.trial, id: 0, active: true };
    expect(C.fastTravel(W, trial, b.id)).toBe(false);
  });
});

/* ------------------------------------------------------------------ saves */

/** A state that has done a bit of everything. */
function playedState(): C.CampaignWorldState {
  const ctx = C.objectsCtxOf(W)!;
  const s = C.createWorldState(W);
  C.useObject(ctx, s, itIndex("valve-pump-1"));
  C.useObject(ctx, s, itIndex("lever-crane-power"));
  C.useObject(ctx, s, itIndex("log-mechanic"));
  C.useObject(ctx, s, itIndex("door-motor-alley-w"));
  C.useObject(ctx, s, itIndex("cache-keeper-roof"));
  C.useObject(ctx, s, itIndex("beacon-crew-quarters"));
  C.breakCrate(ctx, s, 3);
  C.igniteBarrel(ctx, s, 4, 30);
  s.props.barrels[7] = -1;
  s.props.fragments[5] = 1;
  s.inventory.fragments = 1;
  s.player.hp = 64;
  s.trial = { id: 0, active: false, next: 0, startTick: 0, bestTicks: 3885, lastTicks: 3885 };
  step(s, {}, 2 * HZ + 17);
  // Walk somewhere clear to save.
  const b = O.beacons.find((x) => x.id === "beacon-crew-quarters")!;
  C.placePlayer(world, s, b.spot.x + 3000, b.spot.z + 1000, 40);
  step(s);
  return s;
}

describe("chapter 1 objects: saves", () => {
  it("round-trips: snapshot, JSON, restore gives the same persistent hash, the same snapshot, the player where it stood", () => {
    const s = playedState();
    const save = C.snapshot(W, s, { unlocked: 1, selected: 0, cleared: [0], checkpoints: [3] });
    const json = JSON.stringify(save);
    expect(json.length).toBeLessThan(3000);
    const back = C.restore(W, JSON.parse(json));
    expect(C.persistentHash(W, back)).toBe(C.persistentHash(W, s));
    expect(C.snapshot(W, back, { unlocked: 1, selected: 0, cleared: [0], checkpoints: [3] })).toEqual(save);
    expect(save.pos).not.toBeNull();
    expect(back.player.body).toMatchObject({ x: s.player.body.x, y: s.player.body.y, z: s.player.body.z, yaw: s.player.body.yaw });
    expect(back.respawn).toBe(s.respawn);
    // Save v3 (the story added to v2's fields).
    expect(save).toMatchObject({ version: 3, chapter: "ch1", unlocked: 1, cleared: [0], checkpoints: [3], respawn: "beacon-crew-quarters" });
    // A string works too, and it plays on from there.
    const again = C.restore(W, json);
    expect(C.persistentHash(W, again)).toBe(C.persistentHash(W, s));
    step(again, { moveX: 1000 }, 30);
    expect(again.player.mode).toBe("ground");
  });

  it("keeps no spot when you save at the wheel: you come back at the respawn beacon, the car at its spot", () => {
    const { s } = inVehicle("sports", 320 * M, 60 * M, 2144);
    s.respawn = O.beacons.findIndex((b) => b.id === "beacon-motor-pool");
    const save = C.snapshot(W, s);
    expect(save.pos).toBeNull();
    const back = C.restore(W, save);
    const b = O.beacons[s.respawn]!;
    expect(back.player.body).toMatchObject({ x: b.spot.x, z: b.spot.z });
    expect(back.player.mode).toBe("ground");
    expect(back.vehicles.every((v) => !v.driven)).toBe(true);
  });

  it("restores a fresh state from a corrupt or unknown save, never throwing", () => {
    const fresh = C.stateHash(C.createWorldState(W));
    for (const bad of [null, undefined, 42, "not json", "{", [], {}, { version: 1 }, { version: 7 }, { version: 2, chapter: "ch9" }, { version: "2" }]) {
      expect(() => C.restore(W, bad)).not.toThrow();
      expect(C.stateHash(C.restore(W, bad)), JSON.stringify(bad)).toBe(fresh);
    }
    // Bad fields are a fresh save's, good ones kept; unknown ids left out; a spot in a wall is the respawn.
    const s = C.restore(W, {
      version: 2,
      chapter: "ch1",
      flags: [5, "pipeline-vented", null],
      inventory: { scrap: -5, flasks: 99, maxFlasks: "x", logs: "no", keys: [1, "motor-pool"] },
      hp: 1e9,
      toggled: ["no-such-door", "lever-crane-power"],
      broken: ["crate-motor-pool-1", 7],
      pos: { x: W.structures[0]!.x, y: W.structures[0]!.y, z: W.structures[0]!.z, yaw: 3 },
      drops: [[1, 2], "x", [0, 0, 0, 0]],
      trials: { "nine-lives": -4 },
      playSeconds: "a while",
    });
    expect(s.flags).toEqual(["pipeline-vented"]);
    expect(s.inventory).toMatchObject({ scrap: 0, flasks: OR.startFlasks, maxFlasks: OR.startFlasks, logs: [], keys: ["motor-pool"] });
    expect(s.player.hp).toBe(OR.playerMaxHp);
    expect(s.props.used[itIndex("lever-crane-power")]).toBe(1);
    expect(s.props.crates[O.crates.findIndex((c) => c.id === "crate-motor-pool-1")]).toBe(1);
    expect(s.props.drops).toEqual([]);
    expect(s.player.body).toMatchObject({ x: W.spawns.start.x, z: W.spawns.start.z });
    expect(s.tick).toBe(0);
  });
});
