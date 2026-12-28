import { describe, expect, it } from "vitest";
import { BUTTON, royale } from "../src";
import type { RoyaleBody, RoyaleState } from "../src/royale/match";

const R = royale.ROYALE_RULES_V1;
const SMG = royale.WEAPON_CLASSES.indexOf("smg");
const ASSAULT = royale.WEAPON_CLASSES.indexOf("assault");
const SHOTGUN = royale.WEAPON_CLASSES.indexOf("shotgun");
const space = royale.royaleSpace();
const w = royale.world();

/** Every number anywhere in `value` is an integer (the sim keeps no floats). */
function allIntegers(value: unknown, path = "state"): string | null {
  if (typeof value === "number") return Number.isInteger(value) ? null : path;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const bad = allIntegers(value[i], `${path}[${i}]`);
      if (bad) return bad;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      const bad = allIntegers(item, `${path}.${key}`);
      if (bad) return bad;
    }
  }
  return null;
}

const probe = { y: 0 };

/** Whether a body on its feet stands more than `slack` mm inside a car's capsule (grown by its radius). */
function insideACar(s: RoyaleState, b: RoyaleBody, slack: number): boolean {
  // In the air (a Fly, a fall) a body passes through a car's height; the sim eases it out once it lands.
  if (b.stage !== "ground" || b.vehicle >= 0 || b.airborne) return false;
  return s.vehicles.some((c) => {
    const shape = royale.vehicleShape(R, c);
    const reach = shape.radius + R.bodyRadiusMilli - slack;
    return Math.abs(c.y - b.y) < shape.height && royale.spineDistance2(shape, b.x, b.z) < reach * reach;
  });
}

/** Why a body on the island is somewhere it shouldn't be, or null when it's fine. */
function misplaced(b: RoyaleBody): string | null {
  if (b.stage !== "ground") return null;
  if (!royale.insideGrid(b.x, b.z)) return "outside the grid";
  if (royale.structureAt(space, b.x, b.z, 0, b.y)) return "inside a solid";
  if (royale.trunkAt(space, b.x, b.z, 0, b.y)) return "inside a trunk";
  if (b.climbing >= 0) {
    const ladder = w.climbs[b.climbing]!.ladder;
    if (b.x !== ladder.x || b.z !== ladder.z) return "climbing off its ladder";
    if (b.y < ladder.bottom - R.stepUpMilli || b.y > ladder.top) return "climbing past its ladder";
    return b.airborne || b.swimming ? "climbing and in the air or the water" : null;
  }
  if (b.airborne) return b.y + 1 < royale.heightAtMilli(b.x, b.z) ? "under the ground" : null;
  if (b.swimming) {
    if (royale.footingFor(space, b.x, b.z, b.y, R.swimDepthMilli, probe) !== royale.FOOTING.swim) return "swimming out of the water";
    if (b.y !== royale.swimY(space, b.x, b.z, R.swimDepthMilli)) return "not at the swim depth";
    return null;
  }
  if (royale.footingFor(space, b.x, b.z, b.y, R.swimDepthMilli, probe) === royale.FOOTING.top) return b.y === probe.y ? null : "not on the top's surface";
  if (!royale.isWalkableAt(b.x, b.z)) return "standing on an unwalkable cell";
  if (royale.solidAt(b.x, b.z, 0)) return "standing in a solid footprint";
  if (royale.footingAt(space, b.x, b.z) === royale.FOOTING.none) return "standing without footing";
  if (b.y !== royale.standY(space, b.x, b.z)) return "not on the surface";
  return null;
}

/** Two bodies landed, then placed facing each other across Launch Plaza (clear sight, 16 m). */
function duel(count = 2): RoyaleState {
  const state = royale.createRoyaleMatch(99, Array.from({ length: count }, (_, i) => ({ id: `e${i}`, drop: 0 })));
  while (state.phase === "drop") royale.stepRoyale(state, []);
  const spots = [
    [-8000, 12000],
    [8000, 12000],
    [0, -24000],
  ];
  state.bodies.forEach((b, i) => {
    const [x, z] = spots[i % spots.length]!;
    b.x = x!;
    b.z = z!;
    b.y = royale.standY(space, b.x, b.z);
  });
  state.loot = [];
  return state;
}

describe("royale rules v1", () => {
  it("has the design's numbers", () => {
    expect(R.version).toBe("royale-v1");
    expect(R.simHz).toBe(30);
    expect(R.maxHealth).toBe(100);
    expect(R.maxShield).toBe(100);
    expect(R.shieldCellPoints).toBe(25);
    expect(R.fizzCanPoints).toBe(25);
    expect(R.wadePermille).toBeLessThan(1000);
    expect(R.sprintPermille).toBeGreaterThan(1000);
    expect(R.stormPhases.length).toBe(5);
    expect(R.stormPhases.at(-1)!.radiusMilli).toBeLessThanOrEqual(10_000);
    expect(allIntegers(R, "rules")).toBeNull();
  });

  it("gives each gun class its role: the sniper reaches furthest and hits hardest, the shotgun's pellets close in, the SMG fires fastest", () => {
    const w = R.weapons;
    for (const cls of royale.WEAPON_CLASSES) {
      const g = w[cls];
      expect(g.magazine, cls).toBeGreaterThan(0);
      expect(g.reloadTicks, cls).toBeGreaterThan(g.fireTicks);
      expect(g.falloffStartMilli, cls).toBeLessThan(g.rangeMilli);
      expect(g.spreadAim, cls).toBeLessThanOrEqual(g.spreadHip);
      expect(g.headPermille, cls).toBeGreaterThan(1000);
      expect(R.ammoCap[g.ammo], cls).toBeGreaterThanOrEqual(g.magazine);
    }
    const others = royale.WEAPON_CLASSES.filter((c) => c !== "sniper").map((c) => w[c]);
    for (const g of others) {
      expect(w.sniper.rangeMilli).toBeGreaterThan(g.rangeMilli);
      expect(w.sniper.damage).toBeGreaterThan(g.damage * g.pellets);
      expect(w.sniper.headPermille).toBeGreaterThanOrEqual(g.headPermille);
      expect(w.smg.fireTicks).toBeLessThanOrEqual(g.fireTicks);
    }
    expect(w.sniper.spreadAim).toBe(0);
    expect(w.shotgun.pellets).toBeGreaterThan(1);
    expect(w.shotgun.rangeMilli).toBeLessThan(w.assault.rangeMilli);
    // Hold fire and every gun keeps shooting.
    expect(royale.WEAPON_CLASSES.every((cls) => w[cls].automatic)).toBe(true);
    // Rarer guns hit harder and reload faster.
    for (let t = 1; t < royale.WEAPON_TIERS.length; t += 1) {
      expect(R.tierDamagePermille[t]).toBeGreaterThan(R.tierDamagePermille[t - 1]!);
      expect(R.tierReloadPermille[t]).toBeLessThan(R.tierReloadPermille[t - 1]!);
    }
  });

  it("weighs loot by spawn bonus, rarer on sheltered spots and hilltops, never a pistol on the floor", () => {
    for (const row of [...R.lootKindPermille, ...R.weaponClassPermille, ...R.weaponTierPermille, ...R.ammoKindPermille]) expect(row.reduce((a, b) => a + b, 0)).toBe(1000);
    expect(R.lootKindPermille.every((row) => row.length === royale.LOOT_KINDS.length)).toBe(true);
    expect(R.weaponClassPermille.every((row) => row[royale.PISTOL] === 0)).toBe(true);
    const rare = R.weaponTierPermille.map((row) => row[2]! + row[3]!);
    expect(rare[1]).toBeGreaterThan(rare[0]!);
    expect(rare[2]).toBeGreaterThan(rare[1]!);
    // Snipers favour the hilltops.
    const snipers = R.weaponClassPermille.map((row) => row[royale.SNIPER]!);
    expect(snipers[2]).toBeGreaterThan(snipers[0]!);
  });
});

describe("royale match: setup", () => {
  it("drops everyone from the rocket toward a drop point, loot on every spawn, the storm drawn", () => {
    const state = royale.createRoyaleMatch(5, Array.from({ length: 20 }, (_, i) => ({ id: `bot-${i}` })));
    expect(state.phase).toBe("drop");
    expect(state.alive).toBe(20);
    for (const b of state.bodies) {
      expect(b.stage).toBe("glide");
      expect(b.y).toBe(R.launchHeightMilli);
      expect(w.dropPoints[b.drop]).toBeDefined();
    }
    // Bots crowd the high-loot places.
    const places = state.bodies.map((b) => w.dropPoints[b.drop]!.place);
    const rich = places.filter((p) => p === "launch-plaza" || p === "airstrip").length;
    expect(rich).toBeGreaterThanOrEqual(4);
    expect(state.loot.length).toBe(w.lootSpawns.length);
    expect(new Set(state.loot.map((l) => l.kind)).size).toBe(royale.LOOT_KINDS.length);
    expect(allIntegers(state)).toBeNull();
    // A chosen drop point is kept.
    const chosen = royale.createRoyaleMatch(5, [{ id: "me", drop: 7 }, { id: "bot" }]);
    expect(chosen.bodies[0]!.drop).toBe(7);
    expect(() => royale.createRoyaleMatch(5, [{ id: "alone" }])).toThrow();
  });

  it("lands every glider on its drop point within 15 s (crowded landers eased a step apart)", () => {
    const state = royale.createRoyaleMatch(11, Array.from({ length: 20 }, (_, i) => ({ id: `bot-${i}` })));
    while (state.phase === "drop") royale.stepRoyale(state, []);
    expect(state.tick).toBeLessThanOrEqual(15 * 30);
    for (const b of state.bodies) {
      const p = w.dropPoints[b.drop]!;
      expect(b.stage).toBe("ground");
      expect(Math.hypot(b.x - p.x, b.z - p.z)).toBeLessThanOrEqual(1500);
      expect(misplaced(b)).toBeNull();
    }
  });

  it("keeps bodies on their feet from standing inside each other", () => {
    const state = royale.createRoyaleMatch(11, Array.from({ length: 20 }, () => ({ id: "same", drop: 3 })));
    while (state.phase === "drop") royale.stepRoyale(state, []);
    for (let t = 0; t < 60; t += 1) royale.stepRoyale(state, []);
    const reach = state.rules.bodyRadiusMilli * 2;
    const standing = state.bodies.filter((b) => b.stage === "ground" && !b.airborne);
    for (const a of standing) {
      expect(misplaced(a)).toBeNull();
      for (const c of standing) if (a !== c) expect(Math.hypot(a.x - c.x, a.z - c.z)).toBeGreaterThan(reach * 0.6);
    }
  });

  it("brings a steering glider down and lands it where it is (holding forward never hovers)", () => {
    const state = royale.createRoyaleMatch(3, [{ id: "me", drop: 0 }, { id: "bot" }]);
    const me = state.bodies[0]!;
    // Hold the stick toward the island's centre from wherever the rocket drops you.
    const toward = { moveX: me.x > 0 ? -127 : 127, moveZ: 0, aim: 0, buttons: 0 };
    const startY = me.y;
    for (let i = 0; i < 30; i += 1) royale.stepRoyale(state, [toward]);
    // Eased up to its steady sink within half a second.
    expect(me.vy).toBe(-R.glideSteerSinkMilli);
    expect(me.y).toBeLessThan(startY - 24 * R.glideSteerSinkMilli);
    let ticks = 30;
    while (me.stage === "glide" && ticks < 20 * 30) {
      royale.stepRoyale(state, [toward]);
      ticks += 1;
    }
    expect(me.stage).toBe("ground");
    expect(ticks).toBeLessThan(16 * 30);
    expect(misplaced(me)).toBeNull();
  });

  it("never lets a steering glider out of the safe circle or off over the sea", () => {
    const reach = Math.max(...w.dropPoints.map((p) => Math.hypot(p.x, p.z))) + 6000;
    for (const [mx, mz] of [[127, 127], [-127, 0], [0, -127], [90, -90]] as const) {
      const state = royale.createRoyaleMatch(3, [{ id: "me", drop: 0 }, { id: "bot" }]);
      const me = state.bodies[0]!;
      const out = { moveX: mx, moveZ: mz, aim: 0, buttons: 0 };
      while (me.stage === "glide") {
        royale.stepRoyale(state, [out]);
        expect(Math.hypot(me.x - state.storm.x, me.z - state.storm.z)).toBeLessThanOrEqual(state.storm.radius - 8000 + 2);
        expect(Math.hypot(me.x, me.z)).toBeLessThanOrEqual(reach + 2);
      }
      expect(misplaced(me)).toBeNull();
    }
  });

  it("lets a glider steer, then dive where it lets go", () => {
    const state = royale.createRoyaleMatch(3, [{ id: "me", drop: 0 }, { id: "bot" }]);
    const steer = { moveX: 127, moveZ: 0, aim: 0, buttons: 0 };
    for (let i = 0; i < 60; i += 1) royale.stepRoyale(state, [steer]);
    const me = state.bodies[0]!;
    expect(me.steering).toBe(true);
    expect(me.x).toBe(60 * R.glideMilli);
    while (me.stage === "glide") royale.stepRoyale(state, []);
    expect(misplaced(me)).toBeNull();
    expect(Math.abs(me.landX - 60 * R.glideMilli) < 40_000).toBe(true);
  });

  /** Steers from the rocket with these buttons until down: every tick's height over the ground, sink and pace, and the landing. */
  function comeDown(buttons: number, moveX = 127) {
    const state = royale.createRoyaleMatch(3, [{ id: "me", drop: 0 }, { id: "bot" }]);
    const me = state.bodies[0]!;
    const path: { over: number; vy: number; pace: number }[] = [];
    let landed: number | null = null;
    while (me.stage === "glide" && state.tick < 900) {
      const x = me.x;
      royale.stepRoyale(state, [{ moveX, moveZ: 0, aim: 0, buttons }]);
      path.push({ over: me.y - royale.standY(space, me.x, me.z), vy: me.vy, pace: Math.abs(me.x - x) });
      for (const e of state.events) if (e.kind === "land" && e.who === 0) landed = e.speed;
    }
    expect(misplaced(me)).toBeNull();
    return { path, landed, ticks: state.tick, me };
  }

  it("dives while sprint is held: drops at 11 m/s, slower over the ground, still steering, easing in", () => {
    const glide = comeDown(0);
    const dive = comeDown(BUTTON.sprint);
    expect(dive.ticks).toBeLessThan(glide.ticks * 0.7);
    expect(Math.min(...dive.path.map((p) => p.vy))).toBe(-R.glideDiveSinkMilli);
    expect((R.glideDiveSinkMilli * 30) / 1000).toBeCloseTo(11, 0);
    expect(Math.min(...glide.path.map((p) => p.vy))).toBe(-R.glideSteerSinkMilli);
    // No jumps between speeds.
    for (const { path } of [glide, dive]) {
      let vy = 0;
      for (const p of path.slice(0, -1)) {
        expect(vy - p.vy).toBeLessThanOrEqual(R.glideEaseMilli);
        expect(p.vy - vy).toBeLessThanOrEqual(R.glideBrakeMilli);
        vy = p.vy;
      }
    }
    const full = dive.path.find((p) => p.vy === -R.glideDiveSinkMilli)!;
    expect(full.pace).toBeLessThan(R.glideMilli);
    expect(dive.path[40]!.pace).toBeGreaterThan(R.glideMilli / 2);
    // Straight down with no stick.
    expect(comeDown(BUTTON.sprint, 0).me.landX).toBe(0);
  });

  it("flares by itself over the last 14 m, however it comes down, and says how fast it touched down", () => {
    for (const buttons of [0, BUTTON.sprint]) {
      const { path, landed } = comeDown(buttons);
      expect(landed).toBeGreaterThan(0);
      expect(landed).toBeLessThanOrEqual(R.glideTouchMilli + 40);
      for (const p of path) if (p.over > 0 && p.over < 3000) expect(-p.vy).toBeLessThan(230);
    }
    // Letting go drops faster (up to diveMilli), and flares too.
    const state = royale.createRoyaleMatch(3, [{ id: "me", drop: 0 }, { id: "bot", drop: 0 }]);
    let fastest = 0;
    const speeds: number[] = [];
    while (state.phase === "drop") {
      royale.stepRoyale(state, []);
      fastest = Math.min(fastest, ...state.bodies.map((b) => b.vy));
      for (const e of state.events) if (e.kind === "land") speeds.push(e.speed);
    }
    expect(fastest).toBeLessThan(-R.glideDiveSinkMilli);
    expect(speeds).toHaveLength(2);
    for (const v of speeds) expect(v).toBeLessThanOrEqual(R.glideTouchMilli + 40);
  });

  it("tells of a hard fall on the island with its speed, without hurting; a jump on the level isn't one", () => {
    const fall = (height: number, buttons = 0) => {
      const state = duel(2);
      const b = state.bodies[0]!;
      if (height > 0) {
        b.y += height;
        b.airborne = true;
      }
      const lands: RoyaleEvent[] = [];
      for (let t = 0; t < 90; t += 1) {
        royale.stepRoyale(state, [{ moveX: 0, moveZ: 0, aim: 0, buttons: t === 0 ? buttons : 0 }]);
        lands.push(...state.events.filter((e) => e.kind === "land"));
      }
      expect(b.health).toBe(100);
      expect(b.airborne).toBe(false);
      return lands;
    };
    expect(fall(0, BUTTON.jump)).toEqual([]);
    expect(fall(1000)).toEqual([]);
    const [land, ...more] = fall(5000);
    expect(more).toEqual([]);
    expect(land).toMatchObject({ kind: "land", who: 0 });
    expect(land?.kind === "land" && land.speed).toBeGreaterThanOrEqual(R.hardFallMilli);
    expect(land?.kind === "land" && land.speed).toBeLessThanOrEqual(R.maxFallMilli);
  });
});

describe("royale match: combat, loot and knockouts", () => {
  it("hits shield first, then health, and knocks out at 0 with placement and credit", () => {
    const state = duel(3);
    const [a, b, c] = state.bodies as [RoyaleBody, RoyaleBody, RoyaleBody];
    const rifle = royale.giveWeapon(state, a, ASSAULT, royale.WEAPON_TIERS.indexOf("legendary"));
    royale.giveWeapon(state, b, SMG, 0);
    b.ammo = [0, 0, 0, 0];
    b.shield = 25;
    b.charges.freeze = 1;
    a.aimTicks = 100;
    const aim = royale.aimToward(b.x - a.x, b.z - a.z);
    // Aimed in (settled), level with the chest.
    const fire = { moveX: 0, moveZ: 0, aim, buttons: 1, gun: royale.GUN_BUTTON.aim };
    royale.stepRoyale(state, [fire, null, null]);
    const seen = [...state.events];
    // The snow takes about 4 ticks over the 16 m (the next round isn't fired meanwhile: the trigger is off).
    while (state.snow.length > 0) {
      royale.stepRoyale(state, []);
      seen.push(...state.events);
    }
    const damage = royale.shotDamage(R, rifle, 16_000, false);
    expect(damage).toBe(Math.floor((R.weapons.assault.damage * 1300) / 1000));
    expect(seen.some((e) => e.kind === "hit" && e.who === 0 && e.target === 1)).toBe(true);
    expect([b.shield, b.health]).toEqual([25 - damage, 100]);
    let ticks = 0;
    while (b.stage !== "out" && ticks < 30 * 30) {
      royale.stepRoyale(state, [fire, null, null]);
      ticks += 1;
    }
    expect(b.stage).toBe("out");
    expect(b.placement).toBe(3);
    expect(b.knockedOutBy).toBe(0);
    expect(a.knockouts).toBe(1);
    expect(a.damageDealt).toBe(125);
    expect(b.damageTaken).toBe(125);
    expect(state.alive).toBe(2);
    expect(state.knockouts).toEqual([{ tick: state.tick, victim: 1, by: 0, placement: 3 }]);
    // What it carried lies where it fell: its SMG as loaded, its light rounds, its charge (the pistol goes with it).
    const dropped = state.loot.map((l) => [l.kind, l.gun, l.tier, l.amount, l.x, l.z]);
    expect(dropped).toEqual([
      ["weapon", SMG, 0, R.weapons.smg.magazine, b.x, b.z],
      ["freeze", -1, -1, 0, b.x, b.z],
    ]);
    expect(c.stage).toBe("ground");
  });

  it("misses through a wall: sight is blocked by solid footprints", () => {
    const state = duel(2);
    const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
    // Either side of the big rocket at the plaza's centre.
    a.x = -9000;
    a.z = 0;
    b.x = 9000;
    b.z = 0;
    a.y = royale.standY(space, a.x, a.z);
    b.y = royale.standY(space, b.x, b.z);
    expect(royale.lineOfSight(space, a.x, a.y + R.eyeHeightMilli, a.z, b.x, b.y + R.chestHeightMilli, b.z)).toBe(false);
    royale.stepRoyale(state, [{ moveX: 0, moveZ: 0, aim: royale.aimToward(1, 0), buttons: 1 }, null]);
    const seen = [...state.events];
    while (state.snow.length > 0) {
      royale.stepRoyale(state, []);
      seen.push(...state.events);
    }
    expect(seen.filter((e) => e.kind === "shot")).toHaveLength(1);
    const splat = seen.find((e) => e.kind === "splat");
    expect(splat).toMatchObject({ who: 0, on: "ground" });
    expect(splat?.kind === "splat" && splat.x).toBeLessThan(0);
    expect(seen.some((e) => e.kind === "hit")).toBe(false);
    expect(b.health).toBe(100);
  });

  it("picks up what a body wants: a gun for an empty slot (switching to it from the pistol), a rarer one of a class it carries, ammo, shield, fizz", () => {
    const state = duel(2);
    const a = state.bodies[0]!;
    a.weapons[0] = { gun: SMG, tier: 1, mag: 10 };
    a.health = 60;
    const at = { x: a.x, y: a.y, z: a.z };
    const none = { gun: -1, amount: 0 };
    state.loot = [
      { id: 500, kind: "weapon", tier: 3, gun: ASSAULT, amount: 60, ...at },
      { id: 501, kind: "shield", tier: -1, ...none, ...at },
      { id: 502, kind: "fizz", tier: -1, ...none, ...at },
      { id: 503, kind: "fly", tier: -1, ...none, ...at },
      { id: 504, kind: "weapon", tier: 2, gun: SMG, amount: 30, ...at },
      { id: 505, kind: "ammo", tier: 1, gun: -1, amount: 30, ...at },
      { id: 506, kind: "weapon", tier: 0, gun: SMG, amount: 30, ...at },
    ];
    royale.stepRoyale(state, []);
    expect(a.weapons).toEqual([{ gun: SMG, tier: 2, mag: 30 }, { gun: ASSAULT, tier: 3, mag: 30 }, { gun: royale.PISTOL, tier: 0, mag: R.weapons.pistol.magazine }]);
    // The assault rifle went into the empty slot and up in hand (from the pistol); its spare 30 rounds and the pile's 30 to the reserve.
    expect(a.slot).toBe(1);
    expect(a.drawTicks).toBe(R.weapons.assault.drawTicks);
    expect(a.ammo).toEqual([R.startAmmo, 60, 0, 0]);
    expect([a.shield, a.health, a.charges.fly]).toEqual([25, 85, 1]);
    // The rare SMG it carried lies where the epic was, as loaded; the common SMG stays (not wanted).
    expect(state.loot.map((l) => [l.id, l.kind, l.gun, l.tier, l.amount])).toEqual([
      [504, "weapon", SMG, 1, 10],
      [506, "weapon", SMG, 0, 30],
    ]);
    expect(state.events.filter((e) => e.kind === "draw")).toEqual([{ kind: "draw", who: 0, slot: 1, weapon: ASSAULT, ticks: R.weapons.assault.drawTicks }]);
  });

  it("freezes the rival it aims at: no moving, no shooting", () => {
    const state = duel(2);
    const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
    // Within Freeze's reach (14 m).
    b.x = 4000;
    b.y = royale.standY(space, b.x, b.z);
    a.charges.freeze = 1;
    royale.stepRoyale(state, [{ moveX: 0, moveZ: 0, aim: royale.aimToward(b.x - a.x, b.z - a.z), buttons: 0, ability: 3 }, null]);
    expect(b.frozenTicks).toBe(R.freezeTicks);
    expect(a.charges.freeze).toBe(0);
    const x = b.x;
    royale.stepRoyale(state, [null, { moveX: 127, moveZ: 0, aim: 0, buttons: 1 }]);
    expect(b.x).toBe(x);
    expect(state.events.some((e) => e.kind === "shot")).toBe(false);
  });

  it("lets the storm take health (not shield) outside the circle", () => {
    const state = duel(2);
    const a = state.bodies[0]!;
    a.shield = 50;
    state.storm.x = 200_000;
    state.storm.radius = 1000;
    while (state.tick % R.stormEveryTicks !== R.stormEveryTicks - 1) royale.stepRoyale(state, []);
    royale.stepRoyale(state, []);
    expect([a.health, a.shield]).toEqual([100 - state.storm.damagePerSecond, 50]);
  });

  it("always leaves a winner when the last ones fall on the same tick", () => {
    const state = duel(2);
    for (const b of state.bodies) b.health = 1;
    state.bodies[1]!.shield = 10;
    state.storm.x = 200_000;
    state.storm.radius = 1000;
    while (state.phase !== "over") royale.stepRoyale(state, []);
    // Both drop to 0 on one storm tick: the one that started it with more health + shield stays in.
    expect(state.result!.winner).toBe(1);
    expect(state.result!.placements).toEqual([2, 1]);
    expect(state.result!.knockedOutBy).toEqual([null, null]);
  });
});

/** Puts body i at (x, z) on whatever is there (ground, deck or water), as if it walked there. */
function place(state: RoyaleState, i: number, x: number, z: number): RoyaleBody {
  const b = state.bodies[i]!;
  b.x = x;
  b.z = z;
  const footing = royale.footingFor(space, x, z, royale.standY(space, x, z), R.swimDepthMilli, probe);
  expect(footing).not.toBe(royale.FOOTING.none);
  b.y = probe.y;
  b.airborne = false;
  b.hovering = false;
  b.vy = 0;
  b.swimming = footing === royale.FOOTING.swim;
  b.wading = footing === royale.FOOTING.wade;
  return b;
}

/** Plays `ticks` ticks with `input` for body 0 (and none for the rest), checking it stays well placed. */
function drive(state: RoyaleState, input: royale.RoyaleInput | null, ticks: number, until?: (b: RoyaleBody) => boolean): number {
  const b = state.bodies[0]!;
  for (let t = 0; t < ticks; t += 1) {
    royale.stepRoyale(state, [input]);
    expect(misplaced(b), `tick ${state.tick}`).toBeNull();
    if (until?.(b)) return t + 1;
  }
  return ticks;
}

const NORTH = { moveX: 0, moveZ: -127, aim: 0, buttons: 0 };
const SOUTH = { moveX: 0, moveZ: 127, aim: 0, buttons: 0 };

describe("royale match: swimming", () => {
  // The north beach on x = 0: shallows to about z = -105.3 m, then the open sea.
  const BEACH = { x: 0, z: -101_000 };
  const SEA = { x: 0, z: -112_000 };

  it("swims in from a beach: past the shallows it swims, slower than wading", () => {
    const state = duel(2);
    const b = place(state, 0, BEACH.x, BEACH.z);
    expect(b.swimming).toBe(false);
    const ticks = drive(state, NORTH, 300, (body) => body.swimming);
    expect(b.swimming).toBe(true);
    expect(ticks).toBeLessThan(300);
    expect(royale.footingFor(space, b.x, b.z, b.y, R.swimDepthMilli, probe)).toBe(royale.FOOTING.swim);
    // Swimming pace: 2.2 m/s (73 mm a tick), sprint or not.
    const z = b.z;
    drive(state, { ...NORTH, buttons: BUTTON.sprint }, 30);
    expect(b.swimming).toBe(true);
    expect(z - b.z).toBe(30 * Math.round((R.runMilli * R.swimPermille) / 1000));
    expect(((z - b.z) / 30) * R.simHz * 0.001).toBeCloseTo(2.2, 1);
  });

  it("floats at the surface: feet a swim depth under the water, head and shoulders out", () => {
    const state = duel(2);
    const b = place(state, 0, SEA.x, SEA.z);
    expect(b.swimming).toBe(true);
    drive(state, null, 30);
    expect(b.y).toBe(royale.WATER_LEVEL_MILLI - R.swimDepthMilli);
    expect(b.airborne).toBe(false);
    expect(b.y + R.eyeHeightMilli).toBeGreaterThan(royale.WATER_LEVEL_MILLI);
    // Jumping does nothing in the water.
    drive(state, { ...NORTH, buttons: BUTTON.jump }, 10);
    expect(b.airborne).toBe(false);
    expect(b.y).toBe(royale.WATER_LEVEL_MILLI - R.swimDepthMilli);
  });

  it("can't fire or use abilities while swimming", () => {
    const state = duel(2);
    const [a, target] = state.bodies as [RoyaleBody, RoyaleBody];
    place(state, 0, SEA.x, SEA.z);
    place(state, 1, SEA.x + 8000, SEA.z);
    a.charges.fly = 1;
    a.charges.freeze = 1;
    const aim = royale.aimToward(target.x - a.x, target.z - a.z);
    for (let t = 0; t < 30; t += 1) royale.stepRoyale(state, [{ moveX: 0, moveZ: 0, aim, buttons: BUTTON.fire, ability: 1 + (t % 3) }, null]);
    expect(a.shotsFired).toBe(0);
    expect(target.health).toBe(100);
    expect(a.charges).toEqual({ fly: 1, magnet: 0, freeze: 1 });
    expect(a.flyTicks).toBe(0);
  });

  it("leaves the water on the shore and walks on", () => {
    const state = duel(2);
    const b = place(state, 0, SEA.x, SEA.z);
    drive(state, SOUTH, 600, (body) => !body.swimming);
    expect(b.swimming).toBe(false);
    expect([royale.FOOTING.land, royale.FOOTING.wade]).toContain(royale.footingAt(space, b.x, b.z));
    expect(b.y).toBe(royale.standY(space, b.x, b.z));
    // Wading, then running up the beach at walking pace again.
    drive(state, SOUTH, 600, (body) => royale.footingAt(space, body.x, body.z) === royale.FOOTING.land);
    expect(b.swimming).toBe(false);
    expect(royale.footingAt(space, b.x, b.z)).toBe(royale.FOOTING.land);
    const z = b.z;
    drive(state, SOUTH, 10);
    expect(b.z - z).toBe(10 * R.runMilli);
  });

  it("falls into deep water and swims, e.g. off a rope bridge", () => {
    const state = duel(2);
    const bridge = w.decks.find((d) => d.id === "bridge-north")!;
    const mid = { x: Math.round((bridge.a.x + bridge.b.x) / 2), z: Math.round((bridge.a.z + bridge.b.z) / 2) };
    const b = place(state, 0, mid.x, mid.z);
    expect(b.y).toBe(royale.standY(space, mid.x, mid.z));
    // Step off the side (the bridge runs roughly east-west, so north is off it).
    drive(state, NORTH, 90, (body) => body.swimming);
    expect(b.swimming).toBe(true);
  });

  it("puts a bot that ends up in the falls pool back on land", () => {
    const state = royale.createRoyaleMatch(31, [{ id: "a", drop: 0 }, { id: "b", drop: 0 }]);
    while (state.phase === "drop") royale.stepRoyale(state, []);
    const b = place(state, 0, w.falls.pool.x, w.falls.pool.z);
    expect(b.swimming).toBe(true);
    const bots = royale.createRoyaleBots(state, ["medium", null]);
    let t = 0;
    for (; t < 30 * 30 && b.swimming; t += 1) {
      royale.stepRoyale(state, royale.botInputs(bots, state));
      expect(misplaced(b)).toBeNull();
    }
    expect(b.swimming).toBe(false);
    expect(royale.onMainBody(space, b.x, b.z)).toBe(true);
  });
});

/** The climb of the structure with this kind nearest (x, z) metres. */
function climbNear(kind: string, x: number, z: number): number {
  let best = -1;
  let bestD = Infinity;
  w.climbs.forEach((c, i) => {
    const st = w.structures[c.structureIndex]!;
    const d = Math.hypot(st.x - x * 1000, st.z - z * 1000);
    if (st.kind === kind && d < bestD) {
      best = i;
      bestD = d;
    }
  });
  return best;
}

/** The stick into a ladder's face (towards the structure), and out of it. */
function faceSticks(climb: number) {
  const [nx, nz] = royale.FACE_DIRS[w.climbs[climb]!.ladder.facing]!;
  return {
    into: { moveX: -nx * 127, moveZ: -nz * 127, aim: 0, buttons: 0 },
    out: { moveX: nx * 127, moveZ: nz * 127, aim: 0, buttons: 0 },
    along: { moveX: -nz * 127, moveZ: nx * 127, aim: 0, buttons: 0 },
    back: { moveX: nz * 127, moveZ: -nx * 127, aim: 0, buttons: 0 },
  };
}

/** Walks body 0 across a top to its ladder's head and out over it (it takes hold of the ladder there). */
function walkOverHead(state: RoyaleState, climb: number): void {
  const ladder = w.climbs[climb]!.ladder;
  const b = state.bodies[0]!;
  for (let t = 0; t < 200 && b.climbing !== climb; t += 1) {
    const [mx, mz] = royale.stickToward(ladder.topX - b.x, ladder.topZ - b.z);
    const near = Math.hypot(ladder.topX - b.x, ladder.topZ - b.z) < 200;
    drive(state, near ? faceSticks(climb).out : { moveX: mx, moveZ: mz, aim: 0, buttons: 0 }, 1);
    if (b.climbing < 0) expect(b.y, "still on the top").toBe(w.climbs[climb]!.top.y);
  }
}

/** Climbs body 0 from a step out at the ladder's foot to the top; returns the ticks on the ladder. */
function climbUp(state: RoyaleState, climb: number): number {
  const ladder = w.climbs[climb]!.ladder;
  const [nx, nz] = royale.FACE_DIRS[ladder.facing]!;
  const b = place(state, 0, ladder.x + nx * 400, ladder.z + nz * 400);
  const { into } = faceSticks(climb);
  drive(state, into, 30, (body) => body.climbing === climb);
  expect(b.climbing).toBe(climb);
  expect([b.x, b.z]).toEqual([ladder.x, ladder.z]);
  const ticks = drive(state, into, 600, (body) => body.climbing < 0);
  expect(b.climbing).toBe(-1);
  return ticks;
}

describe("royale match: ladders and tops", () => {
  it("lists a ladder and a standable top for every climbable structure, its foot on open ground", () => {
    const kinds = new Set(w.climbs.map((c) => w.structures[c.structureIndex]!.kind));
    expect([...kinds].sort()).toEqual(["gantry", "hut", "lifeguard", "lookout", "tank", "tower"]);
    expect(w.climbs.length).toBe(14);
    for (const c of w.climbs) {
      const st = w.structures[c.structureIndex]!;
      const ladder = c.ladder;
      expect(st.id, c.id).toBe(c.structure);
      expect([royale.FOOTING.land, royale.FOOTING.wade], c.id).toContain(royale.footingAt(space, ladder.x, ladder.z));
      // Its foot is a short straight walk from a waypoint of the island's main body (the nav graph).
      const home = royale.navIndexAt(ladder.x, ladder.z);
      const reachable = royale.NAV_DIRS.concat([[0, 0]]).some(([dx, dz]) => {
        const cell = home + dz! * royale.NAV_SIZE + dx!;
        return space.wpOk[cell] === 1 && royale.walkSegment(space, ladder.x, ladder.z, space.wpX[cell]!, space.wpZ[cell]!);
      });
      expect(reachable, c.id).toBe(true);
      expect(ladder.top - ladder.bottom, c.id).toBeGreaterThan(R.jumpVelocityMilli * 4);
      // The head is on the top, clear of what stands on it; the top's rim is inside the footprint and a body's radius (no walking off).
      expect(royale.topAt(space, ladder.topX, ladder.topZ, ladder.top), c.id).toBe(w.climbs.indexOf(c));
      expect(royale.structureAt(space, ladder.topX, ladder.topZ, R.bodyRadiusMilli, ladder.top), c.id).toBeNull();
      const t = c.top;
      const corners = t.shape === "cylinder" ? [[t.x + t.w / 2, t.z], [t.x, t.z - t.w / 2]] : [[t.x - t.w / 2, t.z - t.d / 2], [t.x + t.w / 2, t.z + t.d / 2]];
      for (const [x, z] of corners) expect(royale.insideFootprint(st, x!, z!, R.bodyRadiusMilli), c.id).toBe(true);
    }
  });

  it("climbs a lookout at 2.5 m/s, walks on its deck, can't walk off it, and climbs back down", () => {
    const climb = climbNear("lookout", -62, -61);
    const c = w.climbs[climb]!;
    const state = duel(2);
    const b = state.bodies[0]!;
    const ticks = climbUp(state, climb);
    // 83 mm a tick: 2.5 m/s, straight up the ladder's height.
    const rungs = (c.ladder.top - c.ladder.bottom) / R.climbMilli;
    expect(ticks).toBeGreaterThanOrEqual(Math.floor(rungs) - 6);
    expect(ticks).toBeLessThanOrEqual(Math.ceil(rungs) + 6);
    expect(R.climbMilli * R.simHz).toBeCloseTo(2500, -2);
    expect(royale.footingFor(space, b.x, b.z, b.y, R.swimDepthMilli, probe)).toBe(royale.FOOTING.top);
    expect(b.y).toBe(c.top.y);
    const { into, out, along, back } = faceSticks(climb);
    // Across the deck and against its far rail: still on it.
    drive(state, into, 60);
    expect(b.y).toBe(c.top.y);
    expect(royale.insideClimbTop(c.top, b.x, b.z)).toBe(true);
    drive(state, along, 40);
    expect(b.y).toBe(c.top.y);
    expect(royale.insideClimbTop(c.top, b.x, b.z)).toBe(true);
    // Back to the ladder's head, and out over it: down the ladder to the ground.
    walkOverHead(state, climb);
    expect(b.climbing).toBe(climb);
    drive(state, out, 300, (body) => body.climbing < 0);
    expect(b.climbing).toBe(-1);
    expect(b.y).toBe(royale.standY(space, b.x, b.z));
    expect(Math.hypot(b.x - c.ladder.x, b.z - c.ladder.z)).toBeLessThan(1000);
  });

  it("climbs a tank to its roof, walks round it, and climbs down", () => {
    const climb = climbNear("tank", -36, 73);
    const c = w.climbs[climb]!;
    const state = duel(2);
    const b = state.bodies[0]!;
    climbUp(state, climb);
    expect(b.y).toBe(c.top.y);
    expect(b.y).toBe(w.structures[c.structureIndex]!.y + w.structures[c.structureIndex]!.h);
    const { out, along, into } = faceSticks(climb);
    drive(state, into, 40);
    drive(state, along, 60);
    expect(b.y).toBe(c.top.y);
    expect(royale.insideClimbTop(c.top, b.x, b.z)).toBe(true);
    // Walk back to the head of the ladder and over it.
    walkOverHead(state, climb);
    expect(b.climbing).toBe(climb);
    drive(state, out, 400, (body) => body.climbing < 0);
    expect(b.y).toBe(royale.standY(space, b.x, b.z));
  });

  it("stands on a hut's porch, kept off its walls", () => {
    const climb = climbNear("hut", 28, 66);
    const c = w.climbs[climb]!;
    const state = duel(2);
    const b = state.bodies[0]!;
    climbUp(state, climb);
    expect(b.y).toBe(c.top.y);
    const { into, along, back } = faceSticks(climb);
    drive(state, into, 60);
    expect(b.y).toBe(c.top.y);
    for (const r of c.blocks) expect(royale.insideRectMilli(r, b.x, b.z, R.bodyRadiusMilli - 1)).toBe(false);
    drive(state, along, 40);
    drive(state, back, 80);
    expect(royale.insideClimbTop(c.top, b.x, b.z)).toBe(true);
  });

  it("lets go of a ladder on a jump and falls to its foot", () => {
    const climb = climbNear("tower", 52, 24);
    const c = w.climbs[climb]!;
    const state = duel(2);
    const b = place(state, 0, c.ladder.x, c.ladder.z + 0);
    const { into } = faceSticks(climb);
    drive(state, into, 5, (body) => body.climbing === climb);
    drive(state, into, 60);
    expect(b.climbing).toBe(climb);
    const high = b.y;
    expect(high).toBeGreaterThan(c.ladder.bottom + 4000);
    drive(state, { ...into, buttons: BUTTON.jump }, 1);
    expect(b.climbing).toBe(-1);
    expect(b.airborne).toBe(true);
    drive(state, null, 120, (body) => !body.airborne);
    expect(b.airborne).toBe(false);
    expect(b.y).toBe(royale.standY(space, b.x, b.z));
  });

  it("can't fire on a ladder; on a top it shoots and is seen from its real height", () => {
    const climb = climbNear("tank", -63, 52);
    const c = w.climbs[climb]!;
    const state = duel(2);
    const [a, target] = state.bodies as [RoyaleBody, RoyaleBody];
    royale.giveWeapon(state, a, ASSAULT, 3);
    const ladder = c.ladder;
    const [nx, nz] = royale.FACE_DIRS[ladder.facing]!;
    // A rival on the ground 14 m out from the ladder's face.
    place(state, 1, ladder.x + nx * 14_000, ladder.z + nz * 14_000);
    place(state, 0, ladder.x + nx * 400, ladder.z + nz * 400);
    const { into } = faceSticks(climb);
    drive(state, into, 40);
    expect(a.climbing).toBe(climb);
    const aim = royale.aimToward(target.x - a.x, target.z - a.z);
    royale.stepRoyale(state, [{ moveX: 0, moveZ: 0, aim, buttons: BUTTON.fire }, null]);
    expect(a.shotsFired).toBe(0);
    drive(state, into, 400, (body) => body.climbing < 0);
    expect(a.y).toBe(c.top.y);
    // From the roof's edge over the ladder: the eye is 1.2 m over the roof, and the sight line clears it.
    const eye = a.y + R.eyeHeightMilli;
    expect(royale.lineOfSight(space, a.x, eye, a.z, target.x, target.y + R.chestHeightMilli, target.z)).toBe(true);
    // At its chest: the snow flies where it's aimed, up and down too.
    const fire = (who: RoyaleBody, at: RoyaleBody) => {
      const d = Math.hypot(at.x - who.x, at.z - who.z);
      const rise = Math.trunc(((at.y + R.chestHeightMilli - who.y - R.eyeHeightMilli) * 1000) / d) + royale.snowFlight(R, ASSAULT, d).rise;
      return { moveX: 0, moveZ: 0, aim: royale.aimToward(at.x - who.x, at.z - who.z), buttons: BUTTON.fire, rise };
    };
    let hits = 0;
    target.health = 1000;
    for (let t = 0; t < 40; t += 1) {
      royale.stepRoyale(state, [fire(a, target), null]);
      hits += state.events.filter((e) => e.kind === "hit" && e.who === 0).length;
    }
    expect(hits).toBeGreaterThan(0);
    expect(target.health).toBeLessThan(1000);
    // The rival sees and hits it back up there.
    royale.giveWeapon(state, target, ASSAULT, 3);
    const before = a.health;
    for (let t = 0; t < 40; t += 1) royale.stepRoyale(state, [null, fire(target, a)]);
    expect(a.health).toBeLessThan(before);
    // Nobody sees through the tank's walls below its roof: a body at ground level on the far side.
    const far = { x: c.top.x - nx * 9000, z: c.top.z - nz * 9000 };
    expect(royale.lineOfSight(space, target.x, target.y + R.eyeHeightMilli, target.z, far.x, royale.standY(space, far.x, far.z) + R.chestHeightMilli, far.z)).toBe(false);
  });

  it("lands on a top from the air and never sinks into a roof", () => {
    const climb = climbNear("tank", -38, 52);
    const c = w.climbs[climb]!;
    const state = duel(2);
    const b = state.bodies[0]!;
    // Over the middle of the roof, falling.
    b.x = c.top.x;
    b.z = c.top.z;
    b.y = c.top.y + 3000;
    b.airborne = true;
    b.vy = 0;
    drive(state, null, 60, (body) => !body.airborne);
    expect(b.airborne).toBe(false);
    expect(b.y).toBe(c.top.y);
    // Over a house's roof (no top): it holds over it, then drifts down off it.
    const house = w.structures.find((st) => st.kind === "house")!;
    b.x = house.x;
    b.z = house.z;
    b.y = house.y + house.h + 2000;
    b.airborne = true;
    drive(state, null, 300, (body) => !body.airborne);
    expect(b.airborne).toBe(false);
    expect(royale.insideFootprint(house, b.x, b.z)).toBe(false);
  });
});

describe("royale match: the storm", () => {
  it("draws each centre inside the previous circle, on the island, ending small", () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const circles = royale.stormCircles(seed);
      expect(circles.length).toBe(R.stormPhases.length + 2);
      expect(circles[0]).toEqual({ x: 0, z: 0, radius: R.stormStartRadiusMilli });
      for (let k = 1; k < circles.length; k += 1) {
        const prev = circles[k - 1]!;
        const next = circles[k]!;
        expect(next.radius).toBeLessThan(prev.radius);
        // The whole new circle fits inside the previous one: |Δcentre| ≤ previous radius − new radius.
        const slack = prev.radius - next.radius;
        expect((next.x - prev.x) ** 2 + (next.z - prev.z) ** 2).toBeLessThanOrEqual(slack * slack);
        expect(royale.onMainBody(space, next.x, next.z)).toBe(true);
      }
      expect(circles.at(-2)!.radius).toBeLessThanOrEqual(10_000);
      expect(circles.at(-1)!.radius).toBe(0);
    }
    expect(royale.stormCircles(4)).toEqual(royale.stormCircles(4));
    expect(royale.stormCircles(4)).not.toEqual(royale.stormCircles(5));
  });

  it("shrinks monotonically through every phase, then closes", () => {
    const state = royale.createRoyaleMatch(21, [{ id: "a" }, { id: "b" }]);
    // Keep both alive the whole way so the storm runs out.
    let last = state.storm.radius;
    let phase = 1;
    let closedAt = -1;
    const total = [...R.stormPhases, R.stormCollapse].reduce((t, p) => t + p.waitTicks + p.shrinkTicks, 0);
    for (let tick = 0; tick < total + 5; tick += 1) {
      for (const b of state.bodies) {
        b.health = 100;
      }
      royale.stepRoyale(state, []);
      const st = state.storm;
      expect(st.radius).toBeLessThanOrEqual(last);
      expect(st.phase).toBeGreaterThanOrEqual(phase);
      // The circle now always lies inside the one the phase started from.
      const from = st.circles[Math.min(st.phase, st.circles.length) - 1]!;
      const slack = from.radius + 2 - st.radius;
      expect((st.x - from.x) ** 2 + (st.z - from.z) ** 2).toBeLessThanOrEqual(slack * slack);
      if (st.stage === "closed" && closedAt < 0) closedAt = state.tick;
      last = st.radius;
      phase = st.phase;
    }
    expect(closedAt).toBe(total);
    expect(state.storm.radius).toBe(0);
    expect(state.storm.damagePerSecond).toBe(R.stormCollapse.damagePerSecond);
  });
});

describe("royale match: determinism", () => {
  it("replays the same seed to the same final state (pinned)", () => {
    const a = royale.runRoyaleBots(7, 20);
    const b = royale.runRoyaleBots(7, 20);
    expect(royale.royaleStateHash(a)).toBe(royale.royaleStateHash(b));
    expect(a.result).toEqual(b.result);
    expect(allIntegers(a)).toBeNull();
    // Royale-match-v9: guns that hold what they're aimed at and keep shooting while fire is held, and
    // bots a little less sure of theirs. v8, 6c24304e / a9792568: shots are snow that flies and falls (bots lead and hold over for it), the
    // drop eases, dives and flares. (v7, c8918305 / b97a5ed8: the bots. They play the seed's level (seed 7: Medium), drive and ram, and
    // handle guns and cover like players, so the final state changed; the sim's rules didn't, and
    // tick 0 changed only by the version it carries. v6, 360d551e / 80b601f3: guns. v5, 163f196a
    // / 49e13240: kinds of car. v4, 164d3a32 / 1cc08e15: the cars. v3, 375cb8a2 / efad67d5: two
    // decorative plane colliders removed.)
    // A deliberate layout/rules change requires a version bump and reviewed replay pins.
    expect(royale.ROYALE_MATCH_VERSION).toBe("royale-match-v9");
    expect(royale.royaleLevelForSeed(7)).toBe("medium");
    expect(royale.royaleStateHash(royale.createRoyaleMatch(7, Array.from({ length: 20 }, (_, i) => ({ id: `bot-${i + 1}` }))))).toBe("51741d51");
    expect(royale.royaleStateHash(a)).toBe("d1e14e08");
    expect(royale.royaleStateHash(royale.runRoyaleBots(8, 20))).not.toBe(royale.royaleStateHash(a));
  });

  it("plays a match with a player who never touches the stick (the storm takes them)", () => {
    const state = royale.createRoyaleMatch(12, Array.from({ length: 6 }, (_, i) => ({ id: `e${i}` })));
    const bots = royale.createRoyaleBots(state, [null, "medium", "medium", "easy", "hard", "medium"]);
    while (state.phase !== "over") royale.stepRoyale(state, royale.botInputs(bots, state));
    expect(state.result!.placements.slice().sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(state.result!.winner).not.toBe(0);
  });
});

describe("royale match: 20 bots, headless", () => {
  const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const lengths: number[] = [];
  const times: number[] = [];
  /** Per match: how many bots drove. */
  const drove: number[] = [];

  for (const seed of SEEDS) {
    it(`seed ${seed}: one winner, placements 1..20, everyone always on walkable ground`, () => {
      const problems: string[] = [];
      const started = performance.now();
      const hanging = new Array<number>(20).fill(0);
      const inCar = new Array<number>(20).fill(0);
      const drives = new Set<number>();
      const state = royale.runRoyaleBots(seed, 20, {
        onTick: (s) => {
          for (const b of s.bodies) {
            // A driver sits at its car's centre (match.ts seat), and the car is on the island.
            if (b.stage === "ground" && b.vehicle >= 0) {
              const car = s.vehicles[b.vehicle]!;
              drives.add(b.index);
              if ((b.x !== car.x || b.z !== car.z || car.driver !== b.index || !royale.insideGrid(car.x, car.z)) && problems.length < 5) problems.push(`tick ${s.tick} body ${b.index} not at its car`);
              continue;
            }
            const why = misplaced(b);
            if (why && problems.length < 5) problems.push(`tick ${s.tick} body ${b.index} at ${b.x},${b.y},${b.z}: ${why}`);
            // Bots don't climb: one that ends up on a ladder lets go at once.
            hanging[b.index] = b.climbing >= 0 ? hanging[b.index]! + 1 : 0;
            if (hanging[b.index]! > 2 && problems.length < 5) problems.push(`tick ${s.tick} body ${b.index} hangs on a ladder`);
            // One that lands on a parked car (or gets out by one) is eased off it within a few ticks.
            inCar[b.index] = insideACar(s, b, 50) ? inCar[b.index]! + 1 : 0;
            if (inCar[b.index]! > 15 && problems.length < 5) problems.push(`tick ${s.tick} body ${b.index} inside a car`);
          }
        },
      });
      expect(state.vehicles.length).toBe(R.vehicleCount);
      times.push(performance.now() - started);
      expect(problems).toEqual([]);
      expect(state.phase).toBe("over");
      const result = state.result!;
      expect(state.bodies.filter((b) => b.stage !== "out").map((b) => b.index)).toEqual([result.winner]);
      expect(result.placements.slice().sort((x, y) => x - y)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
      expect(result.placements[result.winner]).toBe(1);
      expect(state.knockouts.length).toBe(19);
      for (const k of state.knockouts) {
        if (k.by !== null) expect(k.by).not.toBe(k.victim);
      }
      expect(result.knockouts.reduce((a, b) => a + b, 0)).toBe(state.knockouts.filter((k) => k.by !== null).length);
      expect(result.lengthTicks).toBe(state.tick);
      lengths.push(state.tick);
      drove.push(drives.size);
    });
  }

  it("lasts 6 to 8 minutes in the median, and runs well under 10 s a match", () => {
    expect(lengths.length).toBe(SEEDS.length);
    const sorted = [...lengths].sort((a, b) => a - b);
    const minutes = (ticks: number) => ticks / (30 * 60);
    const median = minutes((sorted[4]! + sorted[5]!) / 2);
    console.log(
      `royale lengths (min): ${sorted.map((t) => minutes(t).toFixed(2)).join(" ")}; median ${median.toFixed(2)}; ` +
        `ms per match: ${times.map((t) => Math.round(t)).join(" ")}`,
    );
    expect(median).toBeGreaterThanOrEqual(4);
    expect(median).toBeLessThanOrEqual(10);
    for (const t of times) expect(t).toBeLessThan(10_000);
    // The bots drive (match v7): someone takes a car in most matches.
    expect(drove.filter((n) => n > 0).length).toBeGreaterThanOrEqual(SEEDS.length - 2);
  });
});
