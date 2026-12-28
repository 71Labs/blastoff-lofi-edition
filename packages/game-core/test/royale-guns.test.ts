import { describe, expect, it } from "vitest";
import { BUTTON, royale } from "../src";
import type { RoyaleBody, RoyaleEvent, RoyaleInput, RoyaleState } from "../src/royale/match";

/**
 * Royale guns (match v8: they shoot snow that flies and falls): magazines and reloads, fire modes, switching, spread, recoil, falloff,
 * the sniper and headshots, pellets, ammo and swaps, aiming in, and the bots' handling of them.
 */

const R = royale.ROYALE_RULES_V1;
const space = royale.royaleSpace();
const { PISTOL, SNIPER, GUN_BUTTON, SIDEARM_SLOT } = royale;
const SMG = royale.WEAPON_CLASSES.indexOf("smg");
const ASSAULT = royale.WEAPON_CLASSES.indexOf("assault");
const SHOTGUN = royale.WEAPON_CLASSES.indexOf("shotgun");
const LIGHT = royale.AMMO_KINDS.indexOf("light");
const MEDIUM = royale.AMMO_KINDS.indexOf("medium");

/** Landed bodies with nothing on the floor and no cars; body i at spots[i] (mm), on the ground there. */
function arena(spots: readonly (readonly [number, number])[]): RoyaleState {
  const state = royale.createRoyaleMatch(99, spots.map((_, i) => ({ id: `e${i}`, drop: 0 })));
  while (state.phase === "drop") royale.stepRoyale(state, []);
  state.loot = [];
  state.vehicles = [];
  spots.forEach(([x, z], i) => {
    const b = state.bodies[i]!;
    b.x = x;
    b.z = z;
    b.y = royale.standY(space, x, z);
  });
  return state;
}

/** Two bodies 16 m apart across Launch Plaza (clear sight). */
const duel = () => arena([
  [-8000, 12000],
  [8000, 12000],
]);
/** Two bodies 80 m apart down the airstrip (clear sight, level). */
const lane = (far = 80_000) => arena([
  [44_000, -40_000],
  [44_000, -40_000 + far],
]);

const aimAt = (a: RoyaleBody, b: RoyaleBody) => royale.aimToward(b.x - a.x, b.z - a.z);
/** The rise that carries a's snow (its gun in hand's) from its eye to `over` mm above b's feet: straight there, and what makes up for its fall. */
const riseTo = (a: RoyaleBody, b: RoyaleBody, over: number) => {
  const d = Math.hypot(b.x - a.x, b.z - a.z);
  return Math.trunc(((b.y + over - a.y - R.eyeHeightMilli) * 1000) / d) + royale.snowFlight(R, a.weapons[a.slot]!.gun, d).rise;
};
const HEAD = (R.headLowMilli + R.headTopMilli) >> 1;

function input(a: RoyaleBody, b: RoyaleBody, extra: Partial<RoyaleInput> = {}): RoyaleInput {
  return { moveX: 0, moveZ: 0, aim: aimAt(a, b), buttons: BUTTON.fire, ...extra };
}

function step(state: RoyaleState, inputs: (RoyaleInput | null)[], ticks = 1): RoyaleEvent[] {
  const events: RoyaleEvent[] = [];
  for (let t = 0; t < ticks; t += 1) {
    royale.stepRoyale(state, inputs);
    events.push(...state.events);
  }
  return events;
}

const shots = (events: RoyaleEvent[], who = 0) => events.filter((e): e is Extract<RoyaleEvent, { kind: "shot" }> => e.kind === "shot" && e.who === who);
const splats = (events: RoyaleEvent[], who = 0) => events.filter((e): e is Extract<RoyaleEvent, { kind: "splat" }> => e.kind === "splat" && e.who === who);
/** One tick of these inputs, then nobody does anything until all the snow in the air has burst. */
function fly(state: RoyaleState, inputs: (RoyaleInput | null)[]): RoyaleEvent[] {
  const events = step(state, inputs);
  for (let t = 0; t < 300 && state.snow.length > 0; t += 1) events.push(...step(state, []));
  expect(state.snow).toHaveLength(0);
  return events;
}
const hits = (events: RoyaleEvent[], who = 0) => events.filter((e): e is Extract<RoyaleEvent, { kind: "hit" }> => e.kind === "hit" && e.who === who);

describe("royale guns: the kit you land with", () => {
  it("lands everyone with a loaded common pistol in hand and a spare magazine of light rounds", () => {
    const state = duel();
    for (const b of state.bodies) {
      expect(b.weapons).toEqual([null, null, { gun: PISTOL, tier: 0, mag: R.weapons.pistol.magazine }]);
      expect(b.slot).toBe(SIDEARM_SLOT);
      expect(b.ammo[LIGHT]).toBe(R.startAmmo);
      expect(royale.heldWeapon(state, b)?.weapon.gun).toBe(PISTOL);
    }
  });

  it("clamps the guns' input: reload and aim bits, a slot 1 to 3, a rise within ±RISE_MAX (72°)", () => {
    const base = { moveX: 0, moveZ: 0, aim: 0, buttons: 0 };
    expect(royale.clampRoyaleInput({ ...base, gun: 7, slot: 3, rise: 4000 })).toEqual({ ...base, gun: 3, slot: 3, rise: royale.RISE_MAX });
    expect(royale.clampRoyaleInput({ ...base, gun: 0, slot: 9, rise: Number.NaN })).toEqual(base);
    expect(royale.clampRoyaleInput({ ...base, rise: -12.6 })).toEqual({ ...base, rise: -13 });
  });
});

describe("royale guns: magazines and reloads", () => {
  it("spends a round a shot, reloads on a press (no shots meanwhile), fills the magazine from the reserve", () => {
    const state = duel();
    const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
    b.health = 10_000;
    const rifle = royale.giveWeapon(state, a, ASSAULT, 0);
    a.ammo[MEDIUM] = 40;
    const fire = input(a, b);
    // Automatic: held fire shoots every fireTicks.
    expect(shots(step(state, [fire], R.weapons.assault.fireTicks * 5)).filter((s) => s.pellet === 0)).toHaveLength(5);
    expect(rifle.mag).toBe(25);
    const reload = step(state, [{ ...fire, buttons: 0, gun: GUN_BUTTON.reload }]);
    expect(reload).toContainEqual({ kind: "reload", who: 0, weapon: ASSAULT, ticks: R.weapons.assault.reloadTicks });
    expect(a.reloadTicks).toBe(R.weapons.assault.reloadTicks);
    // Holding reload doesn't restart it; holding fire doesn't shoot while it runs.
    const during = step(state, [{ ...fire, gun: GUN_BUTTON.reload }], R.weapons.assault.reloadTicks - 1);
    expect(shots(during)).toHaveLength(0);
    expect(during.some((e) => e.kind === "reload")).toBe(false);
    expect(rifle.mag).toBe(25);
    step(state, [null], 1);
    expect([rifle.mag, a.ammo[MEDIUM], a.reloadTicks]).toEqual([30, 35, 0]);
  });

  it("reloads by itself when the magazine runs dry, and clicks dry with nothing left to load", () => {
    const state = duel();
    const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
    b.health = 10_000;
    const smg = royale.giveWeapon(state, a, SMG, 0);
    a.ammo[LIGHT] = 4;
    // The last round goes on the last tick.
    step(state, [input(a, b)], R.weapons.smg.fireTicks * (R.weapons.smg.magazine - 1) + 1);
    expect(smg.mag).toBe(0);
    const auto = step(state, [null], 1);
    expect(auto.filter((e) => e.kind === "reload")).toEqual([{ kind: "reload", who: 0, weapon: SMG, ticks: R.weapons.smg.reloadTicks }]);
    step(state, [null], R.weapons.smg.reloadTicks);
    expect([smg.mag, a.ammo[LIGHT]]).toEqual([4, 0]);
    // Shoot the four, then every fresh press clicks dry (a held trigger clicks once).
    step(state, [input(a, b)], R.weapons.smg.fireTicks * 4 + 1);
    expect(smg.mag).toBe(0);
    const dry = step(state, [input(a, b)], 5);
    expect(dry.filter((e) => e.kind === "dry")).toEqual([]);
    step(state, [null]);
    expect(step(state, [input(a, b)]).filter((e) => e.kind === "dry")).toEqual([{ kind: "dry", who: 0, weapon: SMG }]);
  });

  it("reloads rarer guns faster", () => {
    const state = duel();
    const a = state.bodies[0]!;
    royale.giveWeapon(state, a, SNIPER, 3).mag = 0;
    const events = step(state, [null]);
    const ticks = Math.floor((R.weapons.sniper.reloadTicks * R.tierReloadPermille[3]!) / 1000);
    expect(events).toContainEqual({ kind: "reload", who: 0, weapon: SNIPER, ticks });
    expect(ticks).toBeLessThan(R.weapons.sniper.reloadTicks);
  });
});

describe("royale guns: fire modes and switching", () => {
  it("keeps shooting while fire is held, every gun at its own rate", () => {
    for (let gun = 0; gun < royale.WEAPON_CLASSES.length; gun += 1) {
      const state = duel();
      const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
      royale.giveWeapon(state, a, gun, 0);
      const spec = R.weapons[royale.WEAPON_CLASSES[gun]!];
      let fired = 0;
      for (let t = 0; t < spec.fireTicks * 4; t += 1) {
        b.health = 10_000;
        fired += shots(step(state, [input(a, b)])).filter((shot) => shot.pellet === 0).length;
      }
      expect(fired, royale.WEAPON_CLASSES[gun]).toBe(4);
    }
  });

  it("switches slots with a draw before the first shot, cancelling a reload", () => {
    const state = duel();
    const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
    b.health = 10_000;
    royale.giveWeapon(state, a, ASSAULT, 0).mag = 10;
    step(state, [{ ...input(a, b), buttons: 0, gun: GUN_BUTTON.reload }]);
    expect(a.reloadTicks).toBeGreaterThan(0);
    const events = step(state, [{ ...input(a, b), slot: SIDEARM_SLOT + 1 }]);
    expect(events).toContainEqual({ kind: "draw", who: 0, slot: SIDEARM_SLOT, weapon: PISTOL, ticks: R.weapons.pistol.drawTicks });
    expect([a.slot, a.reloadTicks, a.weapons[0]!.mag]).toEqual([SIDEARM_SLOT, 0, 10]);
    expect(shots(events)).toHaveLength(0);
    // Up after its draw: the next fresh press fires.
    step(state, [null], R.weapons.pistol.drawTicks);
    expect(shots(step(state, [input(a, b)]))).toHaveLength(1);
    // An empty slot can't be picked.
    a.weapons[1] = null;
    step(state, [{ ...input(a, b), buttons: 0, slot: 2 }]);
    expect(a.slot).toBe(SIDEARM_SLOT);
  });
});

describe("royale guns: spread, recoil and aiming in", () => {
  it("scatters more on the move and in the air, less aimed in once settled", () => {
    const g = R.weapons.assault;
    const hip = royale.gunSpread(g, 0, 0, false, false);
    expect(hip).toBe(g.spreadHip);
    expect(royale.gunSpread(g, 0, 0, true, false)).toBe(g.spreadHip + g.spreadMove);
    expect(royale.gunSpread(g, 0, 0, false, true)).toBe(g.spreadHip + g.spreadAir);
    expect(royale.gunSpread(g, 1, 0, false, false)).toBeLessThan(hip);
    expect(royale.gunSpread(g, 1, 0, false, false)).toBeGreaterThan(g.spreadAim);
    expect(royale.gunSpread(g, g.aimSettleTicks, 0, false, false)).toBe(g.spreadAim);
    expect(royale.gunSpread(g, 99, 10, false, false)).toBe(g.spreadAim + 10);
    // A scope settles to dead on.
    expect(royale.gunSpread(R.weapons.sniper, R.weapons.sniper.aimSettleTicks, 0, false, false)).toBe(0);
  });

  it("blooms over a spray and kicks sideways along its recoil pattern, then settles", () => {
    const state = duel();
    const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
    b.health = 10_000;
    royale.giveWeapon(state, a, ASSAULT, 0);
    step(state, [input(a, b)], R.weapons.assault.fireTicks * 10);
    expect(a.spray).toBe(10);
    expect(a.bloom).toBe(Math.min(R.weapons.assault.bloomMax, 10 * R.weapons.assault.bloomShot));
    step(state, [null], R.weapons.assault.fireTicks + 40);
    expect([a.spray, a.bloom]).toEqual([0, 0]);
  });

  it("walks slower aimed in, and doesn't sprint", () => {
    const state = duel();
    const a = state.bodies[0]!;
    royale.giveWeapon(state, a, SNIPER, 0);
    const x = a.x;
    step(state, [{ moveX: 127, moveZ: 0, aim: 64, buttons: BUTTON.sprint, gun: GUN_BUTTON.aim }], 10);
    const pace = Math.round((R.runMilli * R.weapons.sniper.aimPacePermille) / 1000);
    expect(a.x - x).toBe(10 * pace);
    expect(a.aimTicks).toBe(10);
    // Out of the aim: it sprints again, and aimTicks resets.
    const x2 = a.x;
    step(state, [{ moveX: 127, moveZ: 0, aim: 64, buttons: BUTTON.sprint }], 10);
    expect(a.x - x2).toBe(10 * Math.round((R.runMilli * R.sprintPermille) / 1000));
    expect(a.aimTicks).toBe(0);
  });
});

describe("royale guns: damage, the sniper and headshots", () => {
  it("falls off past each gun's full-damage reach, down to its floor at its reach", () => {
    for (const cls of royale.WEAPON_CLASSES) {
      const g = R.weapons[cls];
      const w = { gun: royale.WEAPON_CLASSES.indexOf(cls), tier: 0, mag: 1 };
      expect(royale.shotDamage(R, w, g.falloffStartMilli, false), cls).toBe(g.damage);
      expect(royale.shotDamage(R, w, g.rangeMilli, false), cls).toBe(Math.max(1, Math.floor((g.damage * g.falloffMinPermille) / 1000)));
      expect(royale.shotDamage(R, w, 0, true), cls).toBe(Math.floor((g.damage * g.headPermille) / 1000));
    }
    // Rarity adds damage.
    expect(royale.shotDamage(R, { gun: SNIPER, tier: 3, mag: 1 }, 0, false)).toBe(Math.floor((R.weapons.sniper.damage * 1300) / 1000));
  });

  it("scoped and settled, hits a body 80 m off dead on, through the head with the rise on it, once a bolt", () => {
    const state = lane();
    const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
    b.health = 10_000;
    royale.giveWeapon(state, a, SNIPER, 0);
    const scope = { ...input(a, b), buttons: 0, gun: GUN_BUTTON.aim, rise: riseTo(a, b, HEAD) };
    step(state, [scope], R.weapons.sniper.aimSettleTicks);
    const events = fly(state, [{ ...scope, buttons: BUTTON.fire }]);
    const [shot] = shots(events);
    expect(shot).toMatchObject({ weapon: SNIPER, pellet: 0, x: a.x, y: a.y + R.eyeHeightMilli, z: a.z });
    expect(splats(events)).toHaveLength(1);
    expect(splats(events)[0]).toMatchObject({ snow: shot!.snow, on: "body", target: 1, head: true });
    const damage = royale.shotDamage(R, a.weapons[a.slot]!, 80_000, true);
    expect(hits(events)).toEqual([{ kind: "hit", who: 0, target: 1, shield: 0, health: damage, weapon: SNIPER, head: true }]);
    expect(a.headshots).toBe(1);
    // The bolt: held or pressed again, nothing until fireTicks.
    let more = 0;
    while (a.fireCooldown > 1) more += shots(step(state, [a.fireCooldown % 2 ? { ...scope, buttons: BUTTON.fire } : scope])).length;
    expect(more).toBe(0);
  });

  it("aims to the sixteenth of a step: a body between two whole aim steps at 80 m is hit only with the fine aim", () => {
    const fire = (fine: number | undefined, aim?: number) => {
      const state = lane();
      const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
      b.x += 1000;
      b.y = royale.standY(space, b.x, b.z);
      royale.giveWeapon(state, a, SNIPER, 0);
      a.aimTicks = 100;
      const heading = royale.headingToward(b.x - a.x, b.z - a.z);
      const input: RoyaleInput = { moveX: 0, moveZ: 0, aim: aim ?? heading >> 4, buttons: BUTTON.fire, gun: GUN_BUTTON.aim, rise: riseTo(a, b, R.chestHeightMilli) };
      if (fine !== undefined) input.fine = fine;
      return { hit: hits(fly(state, [input])).length > 0, heading };
    };
    const { heading } = fire(undefined);
    expect(heading & 15).toBeGreaterThan(3);
    expect(heading & 15).toBeLessThan(13);
    expect(fire(undefined).hit).toBe(false);
    expect(fire(undefined, (heading >> 4) + 1).hit).toBe(false);
    expect(fire(heading & 15).hit).toBe(true);
  });

  it("knocks out a full-health, shieldless rival with one rare sniper headshot; a body shot doesn't", () => {
    const g = R.weapons.sniper;
    expect(royale.shotDamage(R, { gun: SNIPER, tier: 1, mag: 1 }, 30_000, true)).toBeGreaterThanOrEqual(R.maxHealth);
    expect(royale.shotDamage(R, { gun: SNIPER, tier: 3, mag: 1 }, 30_000, false)).toBeLessThan(R.maxHealth);
    expect(g.headPermille).toBe(2000);
  });

  it("from the hip at 80 m the sniper mostly misses", () => {
    let hit = 0;
    for (let seed = 0; seed < 12; seed += 1) {
      const state = lane();
      state.seed = seed;
      const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
      royale.giveWeapon(state, a, SNIPER, 0);
      hit += hits(step(state, [input(a, b)])).length;
    }
    expect(hit).toBeLessThanOrEqual(4);
  });

  it("hits the head only through the head band: the chest's rise, or no rise, is a body shot; over the head misses", () => {
    for (const [over, head] of [
      [HEAD, true],
      [R.headLowMilli + 60, true],
      [R.headLowMilli - 60, false],
      [R.chestHeightMilli, false],
      [R.headTopMilli + 400, null],
      [null, false],
    ] as const) {
      const state = duel();
      const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
      royale.giveWeapon(state, a, SNIPER, 0);
      a.aimTicks = 100;
      const fire: RoyaleInput = { ...input(a, b), gun: GUN_BUTTON.aim };
      if (over !== null) fire.rise = riseTo(a, b, over);
      const [hit] = hits(fly(state, [fire]));
      expect(hit?.target, String(over)).toBe(head === null ? undefined : 1);
      if (head === null) continue;
      expect(hit?.head === true, String(over)).toBe(head);
    }
  });

  it("holds a whole magazine on what it's aimed at", () => {
    const state = duel();
    const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
    royale.giveWeapon(state, a, ASSAULT, 0);
    a.aimTicks = 100;
    b.health = 10_000;
    const fire = { ...input(a, b), gun: GUN_BUTTON.aim, rise: riseTo(a, b, R.chestHeightMilli) };
    const events = step(state, [fire], R.weapons.assault.fireTicks * R.weapons.assault.magazine);
    while (state.snow.length > 0) events.push(...step(state, []));
    const fired = shots(events);
    const landed = fired.filter((shot) => splats(events).some((e) => e.snow === shot.snow && e.on === "body"));
    expect(landed.length).toBeGreaterThanOrEqual(Math.floor(fired.length * 0.9));
  });
});

describe("royale guns: the shotgun's pellets", () => {
  it("fires eight pellets a pump, adding up to one hit up close, far less at range", () => {
    const near = arena([
      [0, 20_000],
      [0, 22_500],
    ]);
    const [a, b] = near.bodies as [RoyaleBody, RoyaleBody];
    b.health = 10_000;
    royale.giveWeapon(near, a, SHOTGUN, 0);
    const events = step(near, [input(a, b)]);
    expect(shots(events).map((s) => s.pellet)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const close = hits(events);
    expect(close).toHaveLength(1);
    const g = R.weapons.shotgun;
    expect(close[0]!.health).toBeGreaterThanOrEqual(g.damage * 6);
    expect(close[0]!.health).toBeLessThanOrEqual(Math.floor((g.damage * g.headPermille) / 1000) * g.pellets);
    // At 15 m most pellets miss and the ones that land are weak.
    const far = duel();
    const [c, d] = far.bodies as [RoyaleBody, RoyaleBody];
    d.health = 10_000;
    royale.giveWeapon(far, c, SHOTGUN, 0);
    const spread = hits(step(far, [input(c, d)]));
    expect(spread.reduce((sum, h) => sum + h.health, 0)).toBeLessThan(close[0]!.health / 2);
  });
});

describe("royale guns: ammo, pickups and swaps", () => {
  it("takes ammo up to the cap, leaving the rest of a pile", () => {
    const state = duel();
    const a = state.bodies[0]!;
    a.ammo[LIGHT] = R.ammoCap[LIGHT]! - 10;
    state.loot = [{ id: 1, kind: "ammo", tier: LIGHT, gun: -1, amount: 30, x: a.x, y: a.y, z: a.z }];
    const events = step(state, [null]);
    expect(a.ammo[LIGHT]).toBe(R.ammoCap[LIGHT]);
    expect(state.loot.map((l) => l.amount)).toEqual([20]);
    expect(events).toContainEqual({ kind: "pickup", who: 0, loot: "ammo", tier: LIGHT, gun: -1, amount: 10 });
    // Full: not wanted any more.
    expect(royale.wantsLoot(state, a, state.loot[0]!)).toBe(false);
  });

  it("swaps the gun in hand for one on the floor with the use button, both slots full; never a pistol", () => {
    const state = duel();
    const a = state.bodies[0]!;
    a.weapons[0] = { gun: SMG, tier: 0, mag: 7 };
    a.weapons[1] = { gun: SHOTGUN, tier: 0, mag: 2 };
    a.slot = 1;
    const at = { x: a.x, y: a.y, z: a.z };
    state.loot = [{ id: 1, kind: "weapon", tier: 2, gun: SNIPER, amount: 5, ...at }];
    // Walking over it: not wanted (no slot free, not a class it carries).
    expect(royale.wantsLoot(state, a, state.loot[0]!)).toBe(false);
    expect(royale.weaponToSwap(state, a)).toBe(state.loot[0]);
    step(state, [{ moveX: 0, moveZ: 0, aim: 0, buttons: royale.ROYALE_USE_BUTTON }]);
    expect(a.weapons[1]).toEqual({ gun: SNIPER, tier: 2, mag: 5 });
    expect(a.slot).toBe(1);
    expect(a.drawTicks).toBe(R.weapons.sniper.drawTicks);
    expect(state.loot.map((l) => [l.kind, l.gun, l.tier, l.amount])).toEqual([["weapon", SHOTGUN, 0, 2]]);
    state.loot[0]!.gun = PISTOL;
    expect(royale.weaponToSwap(state, a)).toBeNull();
  });

  it("drops its primaries as loaded and its ammo as piles when knocked out", () => {
    const state = duel();
    const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
    b.weapons[0] = { gun: ASSAULT, tier: 1, mag: 12 };
    b.ammo = [5, 40, 0, 3];
    b.health = 1;
    royale.giveWeapon(state, a, ASSAULT, 0);
    a.aimTicks = 100;
    fly(state, [{ ...input(a, b), gun: GUN_BUTTON.aim }]);
    expect(b.stage).toBe("out");
    expect(state.loot.map((l) => [l.kind, l.gun, l.tier, l.amount])).toEqual([
      ["weapon", ASSAULT, 1, 12],
      ["ammo", -1, LIGHT, 5],
      ["ammo", -1, MEDIUM, 40],
      ["ammo", -1, royale.AMMO_KINDS.indexOf("heavy"), 3],
    ]);
  });

  it("rolls world weapons loaded with spare rounds, and ammo piles of their kind's size", () => {
    const state = royale.createRoyaleMatch(5, [{ id: "a" }, { id: "b" }]);
    const weapons = state.loot.filter((l) => l.kind === "weapon");
    const ammo = state.loot.filter((l) => l.kind === "ammo");
    expect(weapons.length).toBeGreaterThan(20);
    expect(ammo.length).toBeGreaterThan(10);
    for (const w of weapons) {
      const g = royale.weaponRules(R, w.gun);
      expect(w.gun).not.toBe(PISTOL);
      expect(w.amount).toBe(g.magazine + g.spareRounds);
    }
    for (const p of ammo) expect(p.amount).toBe(R.ammoPile[p.tier]);
    expect(new Set(weapons.map((w) => w.gun)).size).toBe(4);
  });
});

describe("royale guns: bots", () => {
  /** Runs a hard bot (entrant 0) against a still rival for `ticks`, returning every event. */
  function botDuel(state: RoyaleState, ticks: number): RoyaleEvent[] {
    state.storm.phase = 5;
    const bots = royale.createRoyaleBots(state, ["hard", null]);
    const events: RoyaleEvent[] = [];
    for (let t = 0; t < ticks; t += 1) {
      royale.stepRoyale(state, royale.botInputs(bots, state));
      events.push(...state.events);
    }
    return events;
  }

  it("takes the shotgun up close over its rifle", () => {
    const state = arena([
      [0, 20_000],
      [0, 24_000],
    ]);
    const bot = state.bodies[0]!;
    royale.giveWeapon(state, bot, ASSAULT, 0);
    royale.giveWeapon(state, bot, SHOTGUN, 0, 1);
    bot.slot = 0;
    state.bodies[1]!.health = 10_000;
    const events = botDuel(state, 90);
    expect(bot.weapons[bot.slot]!.gun).toBe(SHOTGUN);
    expect(shots(events).some((s) => s.weapon === SHOTGUN)).toBe(true);
  });

  it("takes the sniper at range, scoped in and standing still, and lands shots", () => {
    const state = lane(60_000);
    const bot = state.bodies[0]!;
    royale.giveWeapon(state, bot, SMG, 0);
    royale.giveWeapon(state, bot, SNIPER, 0, 1);
    bot.slot = 0;
    const rival = state.bodies[1]!;
    rival.health = 10_000;
    const events = botDuel(state, 30 * 12);
    expect(bot.weapons[bot.slot]!.gun).toBe(SNIPER);
    const fired = shots(events);
    expect(fired.length).toBeGreaterThan(2);
    expect(fired.every((s) => s.weapon === SNIPER)).toBe(true);
    expect(hits(events).length).toBeGreaterThan(0);
  });

  it("reloads between fights, and swaps off a gun that's out of rounds", () => {
    const state = duel();
    const bot = state.bodies[0]!;
    const rifle = royale.giveWeapon(state, bot, ASSAULT, 0);
    rifle.mag = 4;
    // No rival in reach: the rival is far off behind the rocket.
    state.bodies[1]!.x = 90_000;
    const bots = royale.createRoyaleBots(state, ["medium", null]);
    for (let t = 0; t < R.weapons.assault.reloadTicks + 20; t += 1) royale.stepRoyale(state, royale.botInputs(bots, state));
    expect(rifle.mag).toBe(R.weapons.assault.magazine);
    // Out of medium rounds, it holds the pistol instead.
    rifle.mag = 0;
    bot.ammo[MEDIUM] = 0;
    for (let t = 0; t < 30; t += 1) royale.stepRoyale(state, royale.botInputs(bots, state));
    expect(bot.slot).toBe(SIDEARM_SLOT);
  });
});

describe("royale guns: snow in flight", () => {
  const GUNS = [PISTOL, SMG, ASSAULT, SHOTGUN, SNIPER];
  /** A round of `gun`'s snow (entrant 0's) at (x, y, z) going (vx, vy, vz), as if just fired. */
  function throwSnow(state: RoyaleState, gun: number, [x, y, z]: readonly number[], [vx, vy, vz]: readonly number[]): void {
    const id = state.nextSnowId;
    state.nextSnowId += 1;
    state.snow.push({ id, shot: id, who: 0, gun, tier: 0, x: x!, y: y!, z: z!, vx: vx!, vy: vy!, vz: vz!, flown: 0 });
  }
  /** Runs the snow in the air to its end. */
  const ends = (state: RoyaleState) => splats(fly(state, []));

  it("falls under gravity: each tick it moves, then falls 11 mm a tick faster (9.8 m/s²)", () => {
    expect((R.snowGravityMilli * R.simHz * R.simHz) / 1000).toBeCloseTo(9.8, 0);
    const state = lane();
    throwSnow(state, PISTOL, [44_000, 60_000, -40_000], [0, 0, 2600]);
    for (let n = 1; n <= 12; n += 1) {
      step(state, []);
      const p = state.snow[0]!;
      expect([p.x, p.z, p.vy]).toEqual([44_000, -40_000 + 2600 * n, -R.snowGravityMilli * n]);
      expect(p.y).toBe(60_000 - (R.snowGravityMilli * n * (n - 1)) / 2);
    }
  });

  it("snowFlight's rise lands every gun's snow on a target at 10, 30 and 50 m, in the ticks it says", () => {
    for (const gun of GUNS) {
      for (const distance of [10_000, 30_000, 50_000]) {
        if (distance > royale.weaponRules(R, gun).rangeMilli) continue;
        const state = lane(distance);
        const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
        const { ticks, rise } = royale.snowFlight(R, gun, distance);
        // Straight at the chest, plus the rise.
        const up = ((b.y + R.chestHeightMilli - a.y - R.eyeHeightMilli) * 1000) / distance + rise;
        const speed = royale.weaponRules(R, gun).speedMilli;
        const length = Math.hypot(1000, up);
        throwSnow(state, gun, [a.x, a.y + R.eyeHeightMilli, a.z], [0, Math.round((speed * up) / length), Math.round((speed * 1000) / length)]);
        const from = state.tick;
        const [end] = ends(state);
        const name = `${royale.WEAPON_CLASSES[gun]} ${distance}`;
        expect(end, name).toMatchObject({ on: "body", target: 1 });
        expect(end!.head, name).toBeUndefined();
        expect(Math.abs(end!.y - b.y - R.chestHeightMilli), name).toBeLessThan(60);
        // It bursts on the body's near side, half a metre short of the middle.
        expect(state.tick - from, name).toBe(Math.ceil((ticks * (distance - R.hitRadiusMilli)) / distance));
      }
    }
  });

  it("takes time to arrive: a rival who walks out of its way isn't hit", () => {
    const state = lane(60_000);
    const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
    royale.giveWeapon(state, a, SNIPER, 0);
    a.aimTicks = 100;
    const fire: RoyaleInput = { ...input(a, b), gun: GUN_BUTTON.aim, rise: riseTo(a, b, R.chestHeightMilli) };
    const events = step(state, [fire, { moveX: 127, moveZ: 0, aim: 0, buttons: 0 }]);
    expect(hits(events)).toHaveLength(0);
    while (state.snow.length > 0) events.push(...step(state, [null, { moveX: 127, moveZ: 0, aim: 0, buttons: 0 }]));
    expect(hits(events)).toHaveLength(0);
    expect(b.health).toBe(100);
  });

  it("bursts on the ground, a wall, the water, a car and a body, saying which", () => {
    // The ground: down at the airstrip.
    let state = lane();
    const a = state.bodies[0]!;
    throwSnow(state, ASSAULT, [a.x, a.y + 1200, a.z + 2000], [0, -400, 3000]);
    let [end] = ends(state);
    expect(end).toMatchObject({ on: "ground" });
    expect(Math.abs(end!.y - royale.standY(space, end!.x, end!.z))).toBeLessThan(40);
    expect(end!.target).toBeUndefined();

    // A wall: the big rocket at the plaza's centre, someone right behind it.
    state = arena([
      [-9000, 0],
      [9000, 0],
    ]);
    const [c, behind] = state.bodies as [RoyaleBody, RoyaleBody];
    throwSnow(state, SNIPER, [c.x, c.y + 1200, c.z], [7500, 0, 0]);
    [end] = ends(state);
    expect(end).toMatchObject({ on: "ground" });
    expect(royale.structureAt(space, end!.x, end!.z, 0, end!.y)).toBeNull();
    expect(royale.structureAt(space, end!.x + 60, end!.z, 0, end!.y)).not.toBeNull();
    expect(behind.health).toBe(100);

    // The water: out at sea, past the beach.
    state = lane();
    throwSnow(state, ASSAULT, [170_000, 1000, 0], [3000, -300, 0]);
    [end] = ends(state);
    expect(end).toMatchObject({ on: "water", y: 0 });
    expect(Math.abs(end!.x - 180_000)).toBeLessThan(400);

    // A car, someone behind it.
    state = royale.createRoyaleMatch(99, [{ id: "a", drop: 0 }, { id: "b", drop: 0 }]);
    while (state.phase === "drop") royale.stepRoyale(state, []);
    const car = state.vehicles[0]!;
    state.vehicles = [car];
    Object.assign(car, { x: 44_000, z: -20_000, y: royale.standY(space, 44_000, -20_000) });
    Object.assign(state.bodies[1]!, { x: 44_000, z: -14_000, y: royale.standY(space, 44_000, -14_000) });
    throwSnow(state, ASSAULT, [44_000, car.y + 900, -32_000], [0, 0, 3800]);
    [end] = ends(state);
    expect(end).toMatchObject({ on: "car", vehicle: car.id });
    expect(end!.target).toBeUndefined();
    expect(car.health).toBeLessThan(R.vehicleKinds[car.kind].health);
    expect(state.bodies[1]!.health).toBe(100);

    // A body, on its near side; the one in front takes it.
    state = arena([
      [44_000, -40_000],
      [44_000, -30_000],
      [44_000, -28_800],
    ]);
    const near = state.bodies[1]!;
    throwSnow(state, ASSAULT, [44_000, near.y + 900, -40_000], [0, 0, 3800]);
    [end] = ends(state);
    expect(end).toMatchObject({ on: "body", target: 1 });
    expect(Math.abs(end!.z - (near.z - R.hitRadiusMilli))).toBeLessThan(10);
    expect(state.bodies[2]!.health).toBe(100);
  });

  it("bursts in the air once it has flown its gun's reach", () => {
    for (const gun of GUNS) {
      const state = lane();
      const g = royale.weaponRules(R, gun);
      // High over the airstrip, clear of everything.
      throwSnow(state, gun, [44_000, 90_000, -60_000], [0, 0, g.speedMilli]);
      const [end] = ends(state);
      expect(end!.on).toBe("air");
      const flown = Math.hypot(end!.z + 60_000, end!.y - 90_000);
      expect(Math.abs(flown - g.rangeMilli), royale.WEAPON_CLASSES[gun]).toBeLessThan(g.rangeMilli / 50);
    }
  });

  it("never tunnels through a body at sniper speed, wherever its ticks fall", () => {
    for (let phase = 0; phase < 7500; phase += 125) {
      for (const side of [0, 350, -350]) {
        const state = lane(30_000);
        const b = state.bodies[1]!;
        b.health = 10_000;
        throwSnow(state, SNIPER, [b.x + side, b.y + 1300, b.z - 15_000 - phase], [0, 0, 7500]);
        expect(ends(state), `phase ${phase}, ${side} mm off`).toMatchObject([{ on: "body", target: 1 }]);
      }
    }
  });

  it("never tunnels through a wall thinner than a tick's flight", () => {
    const wall = royale.world().structures.filter((q) => q.solid && q.shape !== "cylinder" && Math.min(q.w, q.d) <= 3000 && royale.structureAt(space, q.x, q.z, 0, q.y + Math.floor(q.h * 0.7)) === q);
    expect(wall.length).toBeGreaterThan(0);
    for (const q of wall) {
      const alongX = q.w <= q.d;
      const half = (alongX ? q.w : q.d) / 2;
      for (let phase = 0; phase < 7500; phase += 500) {
        const state = lane();
        const back = half + 200 + phase;
        // Level through its upper half, from outside on one side.
        const y = q.y + Math.floor(q.h * 0.7);
        const x = alongX ? q.x - back : q.x;
        const z = alongX ? q.z : q.z - back;
        throwSnow(state, SNIPER, [Math.round(x), y, Math.round(z)], alongX ? [7500, 0, 0] : [0, 0, 7500]);
        const [end] = ends(state);
        expect(end!.on).toBe("ground");
        const past = alongX ? end!.x - q.x : end!.z - q.z;
        expect(past, `${q.x},${q.z} phase ${phase}`).toBeLessThan(half);
      }
    }
  });

  it("comes down on a body from above (between its feet and its head somewhere inside its reach)", () => {
    const state = lane();
    const b = state.bodies[1]!;
    // Over the head at the near rim, on it further in.
    throwSnow(state, PISTOL, [b.x, b.y + 3400, b.z - 1000], [0, -1500, 1500]);
    expect(ends(state)).toMatchObject([{ on: "body", target: 1, head: true }]);
  });

  it("doesn't hit whoever stands at the shooter's back", () => {
    const state = arena([
      [44_000, -40_000],
      [44_000, -40_400],
    ]);
    const [a] = state.bodies as [RoyaleBody];
    const events = fly(state, [{ moveX: 0, moveZ: 0, aim: royale.aimToward(0, 1), buttons: BUTTON.fire }]);
    expect(shots(events)).toHaveLength(1);
    expect(hits(events)).toHaveLength(0);
    expect(a.shotsFired).toBe(1);
  });

  it("adds a shot's pellets on one body in one tick up to one hit", () => {
    const state = arena([
      [0, 20_000],
      [0, 26_000],
    ]);
    const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
    b.health = 10_000;
    royale.giveWeapon(state, a, SHOTGUN, 0);
    a.aimTicks = 100;
    let landed = 0;
    let lost = 0;
    let inputs: (RoyaleInput | null)[] = [{ ...input(a, b), gun: GUN_BUTTON.aim }];
    do {
      const events = step(state, inputs);
      inputs = [];
      const on = splats(events).filter((e) => e.on === "body");
      expect(hits(events)).toHaveLength(on.length > 0 ? 1 : 0);
      landed += on.length;
      lost += hits(events).reduce((sum, h) => sum + h.health, 0);
    } while (state.snow.length > 0);
    expect(landed).toBeGreaterThan(2);
    expect(lost).toBe(10_000 - b.health);
    expect(lost).toBeGreaterThanOrEqual(landed * royale.shotDamage(R, a.weapons[a.slot]!, 6000, false));
  });

  it("still lands, and takes the knockout, after its shooter is out", () => {
    const state = arena([
      [44_000, -40_000],
      [44_000, 20_000],
      [-8000, 12_000],
    ]);
    const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
    b.health = 1;
    royale.giveWeapon(state, a, SNIPER, 0);
    a.aimTicks = 100;
    step(state, [{ ...input(a, b), gun: GUN_BUTTON.aim, rise: riseTo(a, b, R.chestHeightMilli) }]);
    expect(state.snow).toHaveLength(1);
    a.health = 0;
    step(state, []);
    expect([a.stage, b.stage]).toEqual(["out", "ground"]);
    const events = fly(state, []);
    expect(hits(events)).toMatchObject([{ target: 1 }]);
    expect([b.stage, b.knockedOutBy, a.knockouts]).toEqual(["out", 0, 1]);
  });

  it("puts the push of the blow on a knockout: along the snow, harder with the damage, capped; none from the storm", () => {
    const push = (gun: number) => {
      const state = duel();
      const [a, b] = state.bodies as [RoyaleBody, RoyaleBody];
      b.health = 1;
      royale.giveWeapon(state, a, gun, 0);
      a.aimTicks = 100;
      const events = fly(state, [{ ...input(a, b), gun: GUN_BUTTON.aim, rise: riseTo(a, b, R.chestHeightMilli) }]);
      const out = events.find((e): e is Extract<RoyaleEvent, { kind: "knockout" }> => e.kind === "knockout")!;
      expect(out).toMatchObject({ victim: 1, by: 0 });
      // b is due east of a.
      expect(out.px).toBeGreaterThan(0);
      expect(Math.abs(out.pz)).toBeLessThan(out.px / 10);
      return Math.hypot(out.px, out.py, out.pz);
    };
    expect(push(ASSAULT)).toBeGreaterThan(30);
    expect(push(SNIPER)).toBeGreaterThan(push(ASSAULT) * 3);
    expect(push(SNIPER)).toBeLessThanOrEqual(301);
    const state = duel();
    state.bodies[1]!.health = 0;
    expect(step(state, [])).toContainEqual({ kind: "knockout", victim: 1, by: null, placement: 2, px: 0, py: 0, pz: 0 });
  });
});
