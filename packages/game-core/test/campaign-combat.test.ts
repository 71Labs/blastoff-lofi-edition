/**
 * Chapter 1: open-world combat (src/campaign/combat.ts, foes.ts, encounters.ts; the
 * camps in chapters/ch1/encounters.ts) and the nav grid (src/open-world/nav.ts), at 60 Hz:
 *
 *   the kit       one hit per strike and stamina once, the combo's damage, reach (light vs heavy),
 *                 pressure spent by a heavy, stamina gating, the flask and its interruption, Rally,
 *                 the dodge's invulnerable window and the perfect dodge
 *   foes          a sentry's tell -> hit timing and a dodge through it, a drone's dip window, heights
 *                 (nothing across a 3 m ledge), lock-on's choice
 *   encounters    waking, the leash and the reset, clearing (reward, save round trip), a rest, at
 *                 most 3 engaged and 5 active, death and the respawn
 *   nav           paths from the start to every district within the cap, the leash, the work it takes,
 *                 the same grid whatever order it is built in
 *   determinism   a scripted fight at the Motor Pool camp, pinned
 */
import { describe, expect, it } from "vitest";
import { campaign as C, openWorld as OW } from "../src";

const M = 1000;
const W = C.buildChapter1();
const world = W.world;
const E = W.encounters;
const HZ = world.rules.tickHz;
const cx = C.combatCtxOf(W);
const ec = C.encountersCtxOf(W)!;
const CR = cx.rules;
const CT = cx.ticks;
const ST = cx.foeTicks.sentry;
const DT = cx.foeTicks.drone;
const MAX_HP = W.objects.rules.playerMaxHp;

type Input = Partial<C.WorldInput>;
type Chapter = C.ChapterWorld;
const input = (i: Input = {}): C.WorldInput => ({ ...C.NO_INPUT, ...i });

function step(s: C.CampaignWorldState, i: Input | ((s: C.CampaignWorldState) => Input) = {}, n = 1, log?: string[], ch: Chapter = W): void {
  for (let k = 0; k < n; k += 1) {
    C.stepWorld(ch, s, input(typeof i === "function" ? i(s) : i));
    if (log) for (const e of s.events) log.push(`${s.tick}:${e.kind}:${e.index}${e.amount !== undefined ? `:${e.amount}` : ""}`);
  }
}
const kinds = (s: C.CampaignWorldState): string[] => s.events.map((e) => e.kind);
/** Steps until `done` (at most `limit` ticks): the ticks taken, -1 if never. */
function until(s: C.CampaignWorldState, i: Input | ((s: C.CampaignWorldState) => Input), done: (s: C.CampaignWorldState) => boolean, limit: number, ch: Chapter = W): number {
  for (let t = 1; t <= limit; t += 1) {
    step(s, i, 1, undefined, ch);
    if (done(s)) return t;
  }
  return -1;
}
const encounter = (id: string): number => {
  const e = E.defs.findIndex((d) => d.id === id);
  if (e < 0) throw new Error(`no encounter ${id}`);
  return e;
};
const foesOf = (ce: C.ChapterEncounters, e: number): number[] => Array.from({ length: ce.count[e]! }, (_, k) => ce.first[e]! + k);
const toward = (s: C.CampaignWorldState, x: number, z: number): Input => {
  const [moveX, moveZ] = OW.stickVelocity(x - s.player.body.x, z - s.player.body.z, 1000, 1000);
  return { moveX, moveZ };
};
const flat = (ax: number, az: number, bx: number, bz: number): number => Math.hypot(ax - bx, az - bz);
/** Takes foe i out of the fight (as if it had fallen before). */
const fell = (s: C.CampaignWorldState, i: number): void => {
  s.foes[i]!.hp = 0;
  s.foes[i]!.mode = "dead";
};

/**
 * A chapter with its own encounters (the same world, objects and nav), for set pieces the island's
 * camps don't give: the sim builds its own context for it.
 */
function withEncounters(defs: C.EncounterDef[]): Chapter {
  return { ...W, encounters: C.resolveEncounters(defs, world, C.FOE_RULES_V1) };
}

/** An open stretch of Launch Avenue (concrete, flat, nothing standing) for set pieces: its centre. */
const ARENA = { x: 4 * M, z: -205 * M };
const arenaCamp = (id: string, spawns: C.FoeSpawnDef[], o: Partial<C.EncounterDef> = {}): C.EncounterDef => ({
  id,
  name: id,
  kind: "camp",
  district: null,
  x: ARENA.x,
  z: ARENA.z,
  radius: 15 * M,
  activateRadius: 30 * M,
  leashRadius: 60 * M,
  spawns,
  reward: 5,
  ...o,
});
const sentryAt = (dx: number, dz: number, look = ARENA): C.FoeSpawnDef => ({ kind: "sentry", x: ARENA.x + dx, z: ARENA.z + dz, yaw: OW.aimToward(look.x - (ARENA.x + dx), look.z - (ARENA.z + dz)) });
const droneAt = (dx: number, dz: number): C.FoeSpawnDef => ({ kind: "drone", x: ARENA.x + dx, z: ARENA.z + dz, yaw: 0 });

/** A state on chapter `ch` with the player at the arena's centre (+ offset), facing `face`. */
function arenaState(ch: Chapter, dx = 0, dz = 0, face = { x: ARENA.x, z: ARENA.z - 10 * M }): C.CampaignWorldState {
  const x = ARENA.x + dx;
  const z = ARENA.z + dz;
  return C.createWorldState(ch, { x, z, yaw: OW.aimToward(face.x - x, face.z - z) });
}

/* ------------------------------------------------------------------ the kit */

describe("open-world combat: the player's kit", () => {
  /** One sentry 2.2 m in front of the player (north), a long way from its post's camp so nothing else joins. */
  const duel = withEncounters([arenaCamp("duel", [sentryAt(0, -2200, { x: ARENA.x, z: ARENA.z })], { activateRadius: 1 })]);
  /** The duel with the sentry held still (it neither moves nor swings): a dummy. */
  const dummy = (dz = -2200): C.CampaignWorldState => {
    const s = arenaState(duel);
    const f = s.foes[0]!;
    f.z = ARENA.z + dz;
    f.home.z = f.z;
    f.lastZ = f.z;
    return s;
  };
  /** Steps keeping the sentry a dummy (back at its post, idle, unhurt by time). */
  const stepDummy = (s: C.CampaignWorldState, i: Input = {}, n = 1, log?: string[]): void => {
    for (let k = 0; k < n; k += 1) {
      step(s, i, 1, log, duel);
      s.encounters[0]!.phase = "dormant";
      const f = s.foes[0]!;
      if (f.mode !== "dead") {
        f.mode = "idle";
        f.x = f.home.x;
        f.z = f.home.z;
      }
    }
  };

  it("lands one hit per strike at its hit frame and takes the stamina once", () => {
    const s = dummy();
    const f = s.foes[0]!;
    stepDummy(s, { attack: true });
    expect(s.player.combat.stamina).toBe(CR.staminaMax - CR.lightCost);
    expect(f.hp).toBe(f.maxHp);
    stepDummy(s, {}, CT.lightHit - 2);
    expect(f.hp).toBe(f.maxHp);
    stepDummy(s);
    expect(kinds(s)).toEqual(expect.arrayContaining(["strike", "foe-hit"]));
    expect(f.maxHp - f.hp).toBe(CR.lightDamage);
    // Mashing during the strike doesn't land it again before it is over (a press is held 0.2 s for the next).
    const hp = f.hp;
    stepDummy(s, { attack: true }, Math.round(0.1 * HZ));
    expect(f.hp).toBe(hp);
    expect(CT.lightHit).toBe(Math.ceil(0.19 * HZ));
    expect(CT.light).toBe(Math.round(0.5 * HZ));
  });

  it("chains a 3-hit combo (25, 32, 39) within the window; a late light starts it over", () => {
    const s = dummy();
    const f = s.foes[0]!;
    f.hp = f.maxHp = 999;
    const dealt: number[] = [];
    for (let k = 0; k < 4; k += 1) {
      const before = f.hp;
      stepDummy(s, { attack: true });
      stepDummy(s, {}, CT.light - 1);
      dealt.push(before - f.hp);
    }
    expect(dealt).toEqual([25, 32, 39, 25]);
    stepDummy(s, {}, CT.comboWindow + 1);
    const before = f.hp;
    stepDummy(s, { attack: true });
    stepDummy(s, {}, CT.light - 1);
    expect(before - f.hp).toBe(25);
    // Each connected light: +0.35 pressure.
    expect(s.player.combat.pressure).toBe(Math.min(CR.pressureMax, 5 * CR.pressurePerHit));
  });

  it("misses a target outside the staff's reach; the heavy strike reaches it", () => {
    const s = dummy(-5000);
    const f = s.foes[0]!;
    f.hp = f.maxHp = 500;
    stepDummy(s, { attack: true });
    stepDummy(s, {}, CT.light + 2);
    expect(f.hp).toBe(f.maxHp);
    stepDummy(s, { heavy: true });
    expect(s.player.combat.action).toBe("heavy");
    stepDummy(s, {}, CT.heavyHit - 1);
    expect(f.maxHp - f.hp).toBe(CR.heavyDamage);
    expect(CT.heavyHit).toBe(Math.ceil(0.48 * HZ));
  });

  it("a held attack (380 ms) is a heavy; a tap a light", () => {
    const s = dummy(-5000);
    stepDummy(s, { attack: true, attackHeld: true });
    expect(s.player.combat.action).toBe("idle");
    stepDummy(s, { attackHeld: true }, CT.heavyHold - 1);
    expect(s.player.combat.action).toBe("idle");
    stepDummy(s, { attackHeld: true });
    expect(s.player.combat.action).toBe("heavy");
    const t = dummy();
    stepDummy(t, { attack: true, attackHeld: true });
    stepDummy(t, { attackHeld: false });
    expect(t.player.combat.action).toBe("light");
    // A charge whose held state stops coming is let go: a light.
    const u = dummy();
    stepDummy(u, { attack: true, attackHeld: true });
    stepDummy(u, {});
    expect(u.player.combat.action).toBe("light");
  });

  it("spends the pressure on a heavy strike that connects (65 + 16 a point)", () => {
    const s = dummy();
    const f = s.foes[0]!;
    f.hp = f.maxHp = 500;
    s.player.combat.pressure = CR.pressureMax;
    stepDummy(s, { heavy: true });
    stepDummy(s, {}, CT.heavyHit - 1);
    expect(500 - f.hp).toBe(65 + 3 * 16);
    expect(s.player.combat.pressure).toBe(0);
  });

  it("gates actions on stamina, and comes back at 23 a second while idle", () => {
    const s = dummy();
    s.player.combat.stamina = CR.dodgeCost - 1;
    stepDummy(s, { dodge: true });
    expect(s.player.combat.action).toBe("idle");
    expect(kinds(s)).toContain("stamina-low");
    s.player.combat.stamina = 0;
    stepDummy(s, {}, HZ);
    expect(s.player.combat.stamina).toBe(HZ * CT.regen);
    expect(Math.abs(s.player.combat.stamina - CR.staminaRegenPerSecond)).toBeLessThan(100);
    // Not while striking.
    s.player.combat.stamina = CR.staminaMax - 20_000;
    stepDummy(s, { attack: true });
    const after = s.player.combat.stamina;
    stepDummy(s, {}, CT.light - 2);
    expect(s.player.combat.stamina).toBe(after);
  });

  it("drinks a flask for 0.9 s: +42 at 0.7 s; a hit before then interrupts it (the flask is spent)", () => {
    const s = dummy();
    s.player.hp = 30;
    stepDummy(s, { flask: true });
    expect(s.inventory.flasks).toBe(W.objects.rules.startFlasks - 1);
    expect(kinds(s)).toContain("flask-start");
    stepDummy(s, {}, CT.flaskHeal - 2);
    expect(s.player.hp).toBe(30);
    stepDummy(s);
    expect(s.player.hp).toBe(72);
    expect(kinds(s)).toContain("flask");
    // Interrupted.
    const t = dummy();
    t.player.hp = 30;
    stepDummy(t, { flask: true });
    stepDummy(t, {}, 20);
    expect(C.damagePlayer(cx, t, 14, -1)).toBe("hit");
    expect(t.player.combat.action).toBe("hit");
    expect(t.events.map((e) => e.kind)).toContain("flask-interrupt");
    stepDummy(t, {}, CT.flask);
    expect(t.player.hp).toBe(16);
    expect(t.inventory.flasks).toBe(W.objects.rules.startFlasks - 1);
    // Full health: no drink.
    const u = dummy();
    stepDummy(u, { flask: true });
    expect(u.player.combat.action).toBe("idle");
    expect(u.inventory.flasks).toBe(W.objects.rules.startFlasks);
  });

  it("Rally: 30% damage for 3.5 s, then 11 s to come round", () => {
    const s = dummy();
    stepDummy(s, { skill: true });
    expect(kinds(s)).toContain("rally");
    expect(s.player.combat.shield).toBe(CT.rallyShield - 1);
    expect(C.damagePlayer(cx, s, 23, -1)).toBe("hit");
    expect(s.player.hp).toBe(MAX_HP - 7);
    stepDummy(s, {}, CT.rally);
    stepDummy(s, { skill: true });
    expect(s.player.combat.action).toBe("idle");
    stepDummy(s, {}, CT.rallyShield);
    s.player.combat.invuln = 0;
    expect(C.damagePlayer(cx, s, 23, -1)).toBe("hit");
    expect(s.player.hp).toBe(MAX_HP - 7 - 23);
    expect(CT.rallyCooldown).toBe(11 * HZ);
  });

  it("protects only the dodge's window (0.055-0.34 s), not the whole roll: a perfect dodge there", () => {
    for (const t of [1, 3, CT.iframeFrom, 12, CT.iframeTo, CT.iframeTo + 1, 28]) {
      const s = dummy();
      s.player.combat.action = "dodge";
      s.player.combat.t = t;
      const r = C.damagePlayer(cx, s, 14, -1);
      const protectedNow = t >= CT.iframeFrom && t <= CT.iframeTo;
      expect(r, `t ${t}`).toBe(protectedNow ? "dodged" : "hit");
      expect(s.player.hp).toBe(protectedNow ? MAX_HP : MAX_HP - 14);
      if (protectedNow) {
        expect(s.player.combat.perfectDodges).toBe(1);
        expect(s.player.combat.pressure).toBe(CR.pressurePerfectDodge);
        expect(s.player.combat.invuln).toBe(CT.perfectInvuln);
      }
    }
    expect([CT.iframeFrom, CT.iframeTo]).toEqual([4, 20]);
  });

  it("rolls 13 m/s along the stick for 0.34 s (back without it), keeping its facing on a backstep", () => {
    const s = dummy();
    const b = s.player.body;
    const [x0, z0, yaw0] = [b.x, b.z, b.yaw];
    stepDummy(s, { dodge: true });
    stepDummy(s, {}, CT.dodge);
    expect(b.z - z0).toBeGreaterThan(4000);
    expect(b.z - z0).toBeLessThan(4800);
    expect(Math.abs(b.x - x0)).toBeLessThan(50);
    expect(b.yaw).toBe(yaw0);
    expect(s.player.combat.stamina).toBeGreaterThan(CR.staminaMax - CR.dodgeCost);
  });
});

/* ------------------------------------------------------------------ foes */

describe("open-world combat: foes", () => {
  const duel = withEncounters([arenaCamp("duel", [sentryAt(0, -2000, { x: ARENA.x, z: ARENA.z })])]);

  it("a sentry tells for 0.8 s, then its swing lands (14) at once; recovers 1.2 s", () => {
    const s = arenaState(duel);
    const log: string[] = [];
    const tell = until(s, {}, (x) => kinds(x).includes("foe-tell"), 3 * HZ, duel);
    expect(tell).toBeGreaterThan(0);
    const t0 = s.tick;
    expect(s.foes[0]!.mode).toBe("tell");
    const hit = until(s, {}, (x) => kinds(x).includes("player-hurt"), 2 * HZ, duel);
    expect(s.tick - t0).toBe(ST.tell);
    expect(hit).toBe(ST.tell);
    expect(s.events.find((e) => e.kind === "player-hurt")!.amount).toBe(14);
    expect(s.player.hp).toBe(MAX_HP - 14);
    step(s, {}, ST.active, log, duel);
    expect(s.foes[0]!.mode).toBe("recover");
    expect(ST.tell).toBe(Math.round(0.8 * HZ));
  });

  it("a dodge timed into the swing goes through it: a perfect dodge, no damage, +0.5 pressure", () => {
    const s = arenaState(duel);
    until(s, {}, (x) => kinds(x).includes("foe-tell"), 3 * HZ, duel);
    // The swing lands ST.tell ticks after the tell began; dodge so it's 6 ticks into the roll then.
    step(s, {}, ST.tell - 6, undefined, duel);
    const log: string[] = [];
    step(s, { dodge: true, moveX: 1000 }, 1, log, duel);
    step(s, {}, 8, log, duel);
    expect(log.some((e) => e.includes(":perfect-dodge:"))).toBe(true);
    expect(log.some((e) => e.includes(":player-hurt:"))).toBe(false);
    expect(s.player.hp).toBe(MAX_HP);
    expect(s.player.combat.pressure).toBe(CR.pressurePerfectDodge);
  });

  it("the second attack is a combo of two swings; never more", () => {
    const s = arenaState(duel);
    const log: string[] = [];
    // Invulnerable throughout (the swings still go through their motions).
    step(
      s,
      (x) => {
        x.player.combat.invuln = 5;
        return {};
      },
      10 * HZ,
      log,
      duel,
    );
    const swings = log.filter((e) => e.includes(":foe-swing:")).map((e) => Number(e.split(":")[3]));
    expect(swings.slice(0, 5)).toEqual([0, 0, 1, 0, 0]);
  });

  it("staggers after three lights (poise 3) and then can't be staggered for 2 s (no stun-lock)", () => {
    const ch = withEncounters([arenaCamp("tank", [{ ...sentryAt(0, -2000, { x: ARENA.x, z: ARENA.z }), hp: 999 }])]);
    const s = arenaState(ch);
    const f = s.foes[0]!;
    const log: string[] = [];
    for (let k = 0; k < 9; k += 1) {
      s.player.combat.invuln = 99;
      step(s, { attack: true, lock: k === 0 }, 1, log, ch);
      step(s, (x) => ((x.player.combat.invuln = 99), {}), CT.light, log, ch);
    }
    expect(f.hp).toBeLessThan(999);
    const staggers = log.filter((e) => e.includes(":foe-stagger:")).map((e) => Number(e.split(":")[0]));
    expect(staggers.length).toBeGreaterThanOrEqual(1);
    for (let k = 1; k < staggers.length; k += 1) expect(staggers[k]! - staggers[k - 1]!).toBeGreaterThanOrEqual(ST.stagger + ST.staggerGuard);
  });

  it("a drone tells a bolt at where you stood (1.0 s), dips low for 1.5 s: only then do strikes reach it; two lights down it", () => {
    const ch = withEncounters([arenaCamp("nest", [droneAt(0, -6000)])]);
    const s = arenaState(ch);
    const d = s.foes[0]!;
    const log: string[] = [];
    expect(until(s, {}, (x) => kinds(x).includes("foe-tell"), 4 * HZ, ch)).toBeGreaterThan(0);
    const circle = C.foeVolume(cx, s, 0)! as Extract<C.FoeVolume, { shape: "circle" }>;
    expect(circle).toMatchObject({ shape: "circle", radius: 1800, live: false });
    expect(flat(circle.x, circle.z, s.player.body.x, s.player.body.z)).toBe(0);
    // Out of the circle in time: no damage.
    const out = until(s, { moveX: 1000 }, (x) => kinds(x).includes("bolt"), 2 * HZ, ch);
    expect(out).toBe(DT.tell);
    expect(s.player.hp).toBe(MAX_HP);
    expect(until(s, {}, (x) => kinds(x).includes("foe-dip"), HZ, ch)).toBeGreaterThan(0);
    // While it's still up it can't be struck, even from right under it.
    C.placePlayer(world, s, d.x + 1500, d.z, OW.aimToward(-1500, 0));
    expect(C.strikeReaches(cx, s, 0, false)).toBe(false);
    expect(C.strikeReaches(cx, s, 0, true)).toBe(false);
    // Low: two lights.
    expect(until(s, {}, (x) => Math.abs(x.foes[0]!.y - (x.player.body.y + CR.centreMilli)) < CR.reachRiseMilli, HZ, ch)).toBeGreaterThan(0);
    step(s, { attack: true, lock: true }, 1, log, ch);
    step(s, {}, CT.light, log, ch);
    step(s, { attack: true }, 1, log, ch);
    step(s, {}, CT.lightHit, log, ch);
    expect(d.mode).toBe("dead");
    expect(log.filter((e) => e.includes(":foe-hit:")).length).toBe(2);
    expect(s.encounters[0]!.phase).toBe("cleared");
  });

  it("a bolt that lands on you hurts (18); under Rally it's reflected (40 to the drone)", () => {
    const ch = withEncounters([arenaCamp("nest", [droneAt(0, -6000)])]);
    const s = arenaState(ch);
    until(s, {}, (x) => kinds(x).includes("foe-tell"), 4 * HZ, ch);
    until(s, {}, (x) => kinds(x).includes("bolt"), 2 * HZ, ch);
    expect(s.player.hp).toBe(MAX_HP - 18);
    const t = arenaState(ch);
    until(t, {}, (x) => kinds(x).includes("foe-tell"), 4 * HZ, ch);
    step(t, { skill: true }, 1, undefined, ch);
    until(t, {}, (x) => kinds(x).includes("bolt"), 2 * HZ, ch);
    expect(kinds(t)).toContain("reflect");
    expect(t.player.hp).toBe(MAX_HP);
    expect(t.foes[0]!.hp).toBe(t.foes[0]!.maxHp - CR.rallyReflectDamage);
  });

  it("locks on to the nearest engaged foe within 20 m in front (not one behind, not one too far); off again", () => {
    const ch = withEncounters([arenaCamp("four", [sentryAt(-3000, -8000), sentryAt(0, 4000), sentryAt(3000, -15_000), sentryAt(0, -24_000)])]);
    const s = arenaState(ch);
    const cc = C.combatCtxOf(ch);
    C.alertEncounter(C.encountersCtxOf(ch)!, s, 0);
    step(s, { lock: true }, 1, undefined, ch);
    expect(s.player.lock).toBe(0);
    step(s, { lock: true }, 1, undefined, ch);
    expect(s.player.lock).toBe(-1);
    fell(s, 0);
    step(s, { lock: true }, 1, undefined, ch);
    expect(s.player.lock).toBe(2);
    // Facing it while locked.
    step(s, {}, 1, undefined, ch);
    const f = s.foes[2]!;
    expect(s.player.body.yaw).toBe(OW.aimToward(f.x - s.player.body.x, f.z - s.player.body.z));
    // It falls: the lock goes.
    C.hitFoe(cc, s, 2, 999, true);
    expect(s.player.lock).toBe(-1);
    // A dormant foe isn't engaged: no lock.
    const t = arenaState(ch);
    step(t, { lock: true }, 1, undefined, ch);
    expect(t.player.lock === -1 || t.encounters[0]!.phase !== "dormant").toBe(true);
  });

  it("auto-faces the nearest foe within 6 m when a strike winds up (not locked)", () => {
    const ch = withEncounters([arenaCamp("side", [sentryAt(4000, 0)], { activateRadius: 1 })]);
    const s = arenaState(ch);
    s.foes[0]!.mode = "idle";
    step(s, { attack: true }, 1, undefined, ch);
    const f = s.foes[0]!;
    expect(s.player.body.yaw).toBe(OW.aimToward(f.x - s.player.body.x, f.z - s.player.body.z));
  });

  it("hits nothing across a 3 m ledge: neither the player's strikes nor a sentry's swing", () => {
    // A traversal ledge with about 3 m from its top down to the ground at its face.
    const T = W.traversal;
    const lk = T.ledges.findIndex((l) => {
      const p = C.ledgePoint(l, Math.floor(l.length / 2), 1500);
      const drop = l.y - OW.standY(world, p.x, p.z);
      return drop >= 2800 && drop <= 4500 && OW.groundFooting(world, p.x, p.z) === OW.FOOTING.land;
    });
    expect(lk).toBeGreaterThanOrEqual(0);
    const l = T.ledges[lk]!;
    const t = Math.floor(l.length / 2);
    const top = C.ledgePoint(l, t, -700);
    const below = C.ledgePoint(l, t, 1500);
    const ch = withEncounters([{ ...arenaCamp("ledge", [{ kind: "sentry", x: top.x, z: top.z, y: l.y }]), x: top.x, z: top.z }]);
    const s = C.createWorldState(ch, { x: below.x, z: below.z, yaw: OW.aimToward(top.x - below.x, top.z - below.z) });
    const f = s.foes[0]!;
    expect(f.y - s.player.body.y).toBeGreaterThanOrEqual(2800);
    expect(flat(f.x, f.z, s.player.body.x, s.player.body.z)).toBeLessThan(2500);
    expect(C.strikeReaches(cx, s, 0, false)).toBe(false);
    expect(C.strikeReaches(cx, s, 0, true)).toBe(false);
    // Its swing, aimed at the player, from up there.
    f.mode = "tell";
    f.timer = 1;
    f.aim = OW.aimToward(below.x - top.x, below.z - top.z);
    s.encounters[0]!.phase = "engaged";
    step(s, {}, 2, undefined, ch);
    expect(s.player.hp).toBe(MAX_HP);
    // The same at one level: both land.
    const u = C.createWorldState(ch, { x: below.x, z: below.z, yaw: OW.aimToward(top.x - below.x, top.z - below.z) });
    const g = u.foes[0]!;
    g.y = u.player.body.y;
    expect(C.strikeReaches(cx, u, 0, false)).toBe(true);
    g.mode = "tell";
    g.timer = 1;
    g.aim = OW.aimToward(below.x - top.x, below.z - top.z);
    u.encounters[0]!.phase = "engaged";
    C.stepWorld(ch, u, input());
    expect(u.player.hp).toBe(MAX_HP - 14);
  });
});

/* ------------------------------------------------------------------ encounters */

describe("open-world combat: chapter 1's camps and patrols", () => {
  it("has 8 camps and 6 road patrols on footing a body walks to from the start, every post 25 m or more from every beacon (the outposts: test/campaign-secrets.test.ts)", () => {
    const camps = E.defs.filter((d) => d.kind === "camp").map((d) => d.id);
    expect(camps).toEqual([
      "crash-beach-boardwalk",
      "coast-road-roadblock",
      "motor-pool-yard",
      "signal-hill-nest",
      "crew-quarters-raid",
      "pump-station-camp",
      "blast-gate-guard",
      "container-yard-camp",
    ]);
    expect(E.defs.filter((d) => d.kind === "patrol")).toHaveLength(6);
    for (const d of E.defs.filter((x) => x.kind === "patrol")) expect(d.spawns).toHaveLength(2);
    const counts = Object.fromEntries(E.defs.map((d, e) => [d.id, foesOf(E, e).map((i) => E.spawns[i]!.kind[0]).join("")]));
    expect(counts).toMatchObject({
      "crash-beach-boardwalk": "ss",
      "coast-road-roadblock": "sss",
      "motor-pool-yard": "sssdd",
      "signal-hill-nest": "ddd",
      "pump-station-camp": "cssd",
      "blast-gate-guard": "ccsd",
    });
    const nav = OW.createNavGrid(world);
    const start = OW.nearestNavCell(nav, W.spawns.start.x, W.spawns.start.z);
    for (const sp of E.spawns) {
      const d = E.defs[sp.encounter]!;
      if (d.kind === "outpost") continue;
      expect(d.activateRadius).toBeLessThan(d.leashRadius);
      const points = [{ x: sp.x, z: sp.z }, ...sp.patrol];
      for (const p of points) {
        for (const b of W.spawns.beacons) expect(flat(p.x, p.z, b.x, b.z), `${sp.id} by ${b.id}`).toBeGreaterThanOrEqual(25 * M);
        expect(flat(p.x, p.z, d.x, d.z), `${sp.id} in its leash`).toBeLessThan(d.leashRadius);
        if (sp.kind === "drone") continue;
        expect(OW.groundFooting(world, p.x, p.z), `${sp.id} footing`).not.toBe(OW.FOOTING.none);
        const cell = OW.nearestNavCell(nav, p.x, p.z, 1);
        expect(OW.findPath(nav, start, cell, { maxExpand: 30_000 }), `${sp.id} reached from the start`).not.toBeNull();
      }
      if (sp.kind === "drone") expect(sp.y - Math.max(OW.standY(world, sp.x, sp.z), world.waterMilli)).toBe(C.FOE_RULES_V1.drone.hoverMilli);
      else expect(sp.y).toBe(OW.standY(world, sp.x, sp.z));
    }
  });

  it("wakes when the player walks in (alert, then engaged 0.5 s later); not ticked at all beyond 160 m", () => {
    const e = encounter("crash-beach-boardwalk");
    const d = E.defs[e]!;
    const s = C.createWorldState(W);
    step(s, {}, HZ);
    expect(s.encounters[e]!.phase).toBe("dormant");
    // The patrol 530 m off hasn't moved; the boardwalk's walker (40 m off) has.
    const far = encounter("patrol-pipeline-track");
    for (const i of foesOf(E, far)) expect([s.foes[i]!.x, s.foes[i]!.z]).toEqual([E.spawns[i]!.x, E.spawns[i]!.z]);
    expect(s.foes[E.first[e]!]!.x).not.toBe(E.spawns[E.first[e]!]!.x);
    const log: string[] = [];
    const t = until(s, toward(s, d.x, d.z), (x) => x.encounters[e]!.phase !== "dormant", 20 * HZ);
    expect(t).toBeGreaterThan(0);
    expect(s.encounters[e]!.phase).toBe("alert");
    expect(flat(s.player.body.x, s.player.body.z, d.x, d.z)).toBeLessThanOrEqual(d.activateRadius + 15 * M);
    step(s, {}, ec.ticks.alert, log);
    expect(s.encounters[e]!.phase).toBe("engaged");
    expect(log.some((x) => x.includes(":encounter-engaged:"))).toBe(true);
  });

  it("the leash: the player gone 40 m for 4 s (or a foe pulled past it) sends them home at full health; home, dormant", () => {
    const e = encounter("crash-beach-boardwalk");
    const d = E.defs[e]!;
    const s = C.createWorldState(W, { x: d.x, z: d.z + 3000 });
    step(s, {}, ec.ticks.alert + 2);
    expect(s.encounters[e]!.phase).toBe("engaged");
    const [a, b] = foesOf(E, e);
    C.hitFoe(cx, s, a!, 20, false);
    expect(s.foes[a!]!.hp).toBe(s.foes[a!]!.maxHp - 20);
    C.placePlayer(world, s, d.x - 70 * M, d.z, 0);
    const log: string[] = [];
    const t = until(s, {}, (x) => x.encounters[e]!.phase === "reset", 6 * HZ);
    expect(t).toBe(ec.ticks.away);
    for (const i of [a!, b!]) {
      expect(s.foes[i]!.mode).toBe("return");
      expect(s.foes[i]!.hp).toBe(s.foes[i]!.maxHp);
    }
    expect(until(s, {}, (x) => x.encounters[e]!.phase === "dormant", 30 * HZ, W)).toBeGreaterThan(0);
    // Home: the guard at its post, the walker back on its patrol.
    for (const i of [a!, b!]) {
      if (E.spawns[i]!.patrol.length > 0) expect(s.foes[i]!.mode).toBe("patrol");
      else expect(flat(s.foes[i]!.x, s.foes[i]!.z, E.spawns[i]!.x, E.spawns[i]!.z)).toBeLessThanOrEqual(1500);
    }
    // A foe dragged past the leash: reset on the next tick.
    const u = C.createWorldState(W, { x: d.x, z: d.z + 3000 });
    step(u, {}, ec.ticks.alert + 2);
    u.foes[a!]!.x = d.x + d.leashRadius + 1000;
    step(u, {}, 1, log);
    expect(u.encounters[e]!.phase).toBe("reset");
  });

  it("clears when every foe falls: the reward once, the id kept, and a save round trip keeps it", () => {
    const e = encounter("crash-beach-boardwalk");
    const d = E.defs[e]!;
    const s = C.createWorldState(W, { x: d.x, z: d.z + 3000 });
    step(s, {}, 5);
    const scrap = s.inventory.scrap;
    for (const i of foesOf(E, e)) C.hitFoe(cx, s, i, 999, true);
    expect(s.encounters[e]!.phase).toBe("cleared");
    expect(s.cleared).toEqual(["crash-beach-boardwalk"]);
    expect(s.inventory.scrap).toBe(scrap + d.reward);
    expect(s.events.map((x) => x.kind)).toContain("encounter-cleared");
    step(s, {}, HZ);
    expect(s.encounters[e]!.phase).toBe("cleared");
    expect(s.inventory.scrap).toBe(scrap + d.reward);
    // Save, JSON, restore.
    C.placePlayer(world, s, d.x - 30 * M, d.z, 0);
    step(s);
    const save = C.snapshot(W, s);
    expect(save.camps).toEqual(["crash-beach-boardwalk"]);
    const back = C.restore(W, JSON.parse(JSON.stringify(save)));
    expect(back.cleared).toEqual(["crash-beach-boardwalk"]);
    expect(back.encounters[e]!.phase).toBe("cleared");
    for (const i of foesOf(E, e)) expect(back.foes[i]!.mode).toBe("dead");
    expect(C.persistentHash(W, back)).toBe(C.persistentHash(W, s));
    // Every other camp is as fresh.
    for (let k = 0; k < E.defs.length; k += 1) if (k !== e) expect(back.encounters[k]!.phase).toBe("dormant");
    // A save from before camps (no field) restores none.
    const old = { ...save } as Partial<C.CampaignSaveV2>;
    delete old.camps;
    expect(C.restore(W, old).cleared).toEqual([]);
  });

  it("a rest at a beacon brings back every camp not cleared (the fallen too); cleared camps stay down", () => {
    const e = encounter("crash-beach-boardwalk");
    const r = encounter("coast-road-roadblock");
    const s = C.createWorldState(W);
    for (const i of foesOf(E, e)) C.hitFoe(cx, s, i, 999, true);
    const [r0] = foesOf(E, r);
    C.hitFoe(cx, s, r0!, 999, true);
    expect(s.encounters[r]!.phase).toBe("alert");
    const ctx = C.objectsCtxOf(W)!;
    C.useObject(ctx, s, W.objects.beacons[0]!.interactable);
    expect(s.encounters[r]!.phase).toBe("dormant");
    for (const i of foesOf(E, r)) {
      expect(s.foes[i]!.mode === "idle" || s.foes[i]!.mode === "patrol").toBe(true);
      expect(s.foes[i]!.hp).toBe(s.foes[i]!.maxHp);
      expect([s.foes[i]!.x, s.foes[i]!.z]).toEqual([E.spawns[i]!.x, E.spawns[i]!.z]);
    }
    expect(s.encounters[e]!.phase).toBe("cleared");
    for (const i of foesOf(E, e)) expect(s.foes[i]!.mode).toBe("dead");
  });

  it("the Crew Quarters raid isn't there until you hold the Motor Pool key", () => {
    const e = encounter("crew-quarters-raid");
    const d = E.defs[e]!;
    const s = C.createWorldState(W, { x: d.x, z: d.z + 3000 });
    step(s, {}, HZ);
    expect(s.encounters[e]!.phase).toBe("dormant");
    expect(C.foePresent(ec, s, E.first[e]!)).toBe(false);
    // Not there: not struck, not in the way.
    const f = s.foes[E.first[e]!]!;
    C.placePlayer(world, s, f.x + 1500, f.z, OW.aimToward(-1, 0));
    expect(C.strikeReaches(cx, s, E.first[e]!, false)).toBe(false);
    const x0 = s.player.body.x;
    step(s, { moveX: -1000 }, 30);
    expect(s.player.body.x).toBeLessThan(x0 - 2000);
    C.placePlayer(world, s, d.x, d.z + 3000, 0);
    C.addItem(s.inventory, `key:${C.CH1_MOTOR_POOL_KEY}`, 1);
    step(s, {}, 2);
    expect(s.encounters[e]!.phase).not.toBe("dormant");
    expect(C.foePresent(ec, s, E.first[e]!)).toBe(true);
  });

  it("no more than 3 encounters are awake at once; a 4th wakes when one is cleared", () => {
    const ch = withEncounters(
      [0, 1, 2, 3].map((k) => ({ ...arenaCamp(`c${k}`, [sentryAt((k - 1.5) * 6000, -12_000)], { activateRadius: 20 * M }), x: ARENA.x + (k - 1.5) * 6000 })),
    );
    const s = arenaState(ch);
    step(s, (x) => ((x.player.combat.invuln = 9), {}), 2, undefined, ch);
    const awake = (): number => s.encounters.filter((x) => x.phase === "alert" || x.phase === "engaged").length;
    expect(awake()).toBe(3);
    expect(s.encounters[3]!.phase).toBe("dormant");
    C.hitFoe(C.combatCtxOf(ch), s, 0, 999, true);
    expect(s.encounters[0]!.phase).toBe("cleared");
    step(s, (x) => ((x.player.combat.invuln = 9), {}), 2, undefined, ch);
    expect(awake()).toBe(3);
    expect(s.encounters[3]!.phase).not.toBe("dormant");
  });

  it("no more than 5 foes press the attack at once; the rest hold back (and never tell)", () => {
    const ring = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => sentryAt(Math.round(Math.cos((k * Math.PI) / 4) * 7000), Math.round(Math.sin((k * Math.PI) / 4) * 7000)));
    const ch = withEncounters([arenaCamp("brawl", [...ring, droneAt(0, 9000)])]);
    const s = arenaState(ch);
    let most = 0;
    let tells = 0;
    for (let t = 0; t < 12 * HZ; t += 1) {
      s.player.hp = MAX_HP;
      s.player.combat.invuln = 9;
      step(s, {}, 1, undefined, ch);
      const active = C.activeFoes(s);
      most = Math.max(most, active);
      expect(active).toBeLessThanOrEqual(5);
      for (const ev of s.events)
        if (ev.kind === "foe-tell") {
          tells += 1;
          expect(s.foes[ev.index]!.token, `tell by ${ev.index} without a token`).toBe(true);
        }
    }
    expect(most).toBe(5);
    expect(tells).toBeGreaterThan(5);
    // The ones holding back keep their distance.
    const b = s.player.body;
    for (const f of s.foes) if (!f.token && f.mode === "chase") expect(flat(f.x, f.z, b.x, b.z)).toBeGreaterThan(3500);
  });
});

/* ------------------------------------------------------------------ death and the respawn */

describe("open-world combat: death and the respawn", () => {
  it("dies at 0 hp (nothing acts), and respawnAtBeacon puts you back at the beacon with full health and flasks, the fight reset", () => {
    const e = encounter("crash-beach-boardwalk");
    const d = E.defs[e]!;
    const s = C.createWorldState(W, { x: d.x, z: d.z + 2500 });
    s.player.hp = 10;
    s.inventory.flasks = 0;
    const log: string[] = [];
    const t = until(s, {}, (x) => x.player.dead, 10 * HZ);
    expect(t).toBeGreaterThan(0);
    expect(s.player.hp).toBe(0);
    expect(kinds(s)).toEqual(expect.arrayContaining(["player-down", "player-dead"]));
    const b = { ...s.player.body };
    step(s, { moveX: 1000, attack: true, dodge: true, jump: true }, HZ, log);
    expect(s.player.body.x).toBe(b.x);
    expect(s.player.body.z).toBe(b.z);
    expect(log.some((x) => /:(attack|dodge):/.test(x))).toBe(false);
    expect(s.player.dead).toBe(true);
    // Back at the respawn (no beacon rested: the start).
    C.respawnAtBeacon(W, s);
    const at = C.respawnSpot(W, s);
    expect([s.player.body.x, s.player.body.z]).toEqual([at.x, at.z]);
    expect(s.player.dead).toBe(false);
    expect(s.player.hp).toBe(MAX_HP);
    expect(s.inventory.flasks).toBe(s.inventory.maxFlasks);
    expect(s.player.combat.stamina).toBe(CR.staminaMax);
    expect(kinds(s)).toContain("respawn");
    expect(s.encounters[e]!.phase).toBe("dormant");
    for (const i of foesOf(E, e)) expect([s.foes[i]!.x, s.foes[i]!.z, s.foes[i]!.hp]).toEqual([E.spawns[i]!.x, E.spawns[i]!.z, E.spawns[i]!.hp]);
    step(s, {}, 2);
    expect(s.player.dead).toBe(false);
  });

  it("a client that gives the health back itself revives the player too", () => {
    const s = C.createWorldState(W);
    C.hurtPlayer(s, 999);
    step(s);
    expect(s.player.dead).toBe(true);
    s.player.hp = MAX_HP;
    step(s, { attack: true });
    expect(s.player.dead).toBe(false);
    expect(kinds(s)).toContain("attack");
  });

  it("a cleared camp stays cleared through a death", () => {
    const e = encounter("crash-beach-boardwalk");
    const r = encounter("coast-road-roadblock");
    const s = C.createWorldState(W);
    for (const i of foesOf(E, e)) C.hitFoe(cx, s, i, 999, true);
    C.hitFoe(cx, s, E.first[r]!, 5, false);
    C.hurtPlayer(s, 999);
    expect(s.player.dead).toBe(true);
    C.respawnAtBeacon(W, s);
    expect(s.encounters[e]!.phase).toBe("cleared");
    expect(s.encounters[r]!.phase).toBe("dormant");
    expect(s.foes[E.first[r]!]!.hp).toBe(E.spawns[E.first[r]!]!.hp);
  });
});

/* ------------------------------------------------------------------ nav */

describe("open-world nav: the island's A* on chapter 1", () => {
  const districts = W.districts.map((d) => d.id);
  const pathsFrom = (nav: OW.NavGrid, order: readonly string[]): Record<string, number[] | null> => {
    const start = OW.nearestNavCell(nav, W.spawns.start.x, W.spawns.start.z);
    const out: Record<string, number[] | null> = {};
    for (const id of order) {
      const d = W.districts.find((x) => x.id === id)!;
      const to = OW.nearestNavCell(nav, d.centre.x, d.centre.z, 6);
      out[id] = OW.findPath(nav, start, to, { maxExpand: 12_000 });
    }
    return out;
  };

  it("finds a way from the start to every district within the cap, building only the cells it looks at", () => {
    const nav = OW.createNavGrid(world);
    const paths = pathsFrom(nav, districts);
    // Each path is a walk: every step to a linked neighbour.
    for (const id of districts) {
      const p = paths[id]!;
      expect(p, id).not.toBeNull();
      for (let k = 1; k < p.length; k += 1) {
        const a = p[k - 1]!;
        const b = p[k]!;
        expect(Math.abs((a % nav.cellsX) - (b % nav.cellsX))).toBeLessThanOrEqual(1);
        expect(Math.abs(Math.floor(a / nav.cellsX) - Math.floor(b / nav.cellsX))).toBeLessThanOrEqual(1);
      }
    }
    // The work, counted: 12,632 of the island's 65,536 cells built and 12,003 looked at.
    const cold = { ...nav.stats };
    expect(cold.waypoints).toBeLessThan(14_000);
    expect(cold.links).toBeLessThan(52_000);
    expect(cold.expanded).toBeLessThan(13_500);
    // Built once: the same searches again build nothing.
    pathsFrom(nav, districts);
    expect(nav.stats).toMatchObject({ waypoints: cold.waypoints, links: cold.links, expanded: 2 * cold.expanded });
  });

  it("is the same grid whatever order it is built in, and the same paths", () => {
    const a = pathsFrom(OW.createNavGrid(world), districts);
    const b = pathsFrom(OW.createNavGrid(world), [...districts].reverse());
    for (const id of districts) expect(b[id]).toEqual(a[id]);
  });

  it("keeps a search inside its leash circle, and gives up at the cap", () => {
    const nav = OW.createNavGrid(world);
    const d = E.defs[encounter("motor-pool-yard")]!;
    const from = OW.nearestNavCell(nav, d.x, d.z);
    const inside = OW.nearestNavCell(nav, d.x + 30 * M, d.z + 20 * M);
    const outside = OW.nearestNavCell(nav, d.x + 80 * M, d.z);
    const leash = { x: d.x, z: d.z, r: d.leashRadius };
    const p = OW.findPath(nav, from, inside, { leash });
    expect(p).not.toBeNull();
    for (const c of p!) expect(flat(nav.wpX[c]!, nav.wpZ[c]!, d.x, d.z)).toBeLessThanOrEqual(d.leashRadius);
    expect(OW.findPath(nav, from, outside, { leash })).toBeNull();
    expect(OW.findPath(nav, from, outside, {})).not.toBeNull();
    const far = OW.nearestNavCell(nav, W.districts.find((x) => x.id === "launch-plaza")!.centre.x, W.districts.find((x) => x.id === "launch-plaza")!.centre.z, 6);
    expect(OW.findPath(nav, from, far, { maxExpand: 50 })).toBeNull();
  });
});

/* ------------------------------------------------------------------ determinism and cost */

/** A simple fighter: walks into the Motor Pool camp, locks on, strikes the nearest sentry, dodges its swings, drinks when low, heavies dipped drones. */
function fighter(s: C.CampaignWorldState, e: number, t: number): Input {
  const d = E.defs[e]!;
  const b = s.player.body;
  if (t < 3 * HZ) return toward(s, d.x, d.z);
  let best = -1;
  let bestD = 0;
  for (const i of foesOf(E, e)) {
    const f = s.foes[i]!;
    if (f.mode === "dead") continue;
    const dd = flat(f.x, f.z, b.x, b.z) + (f.kind === "drone" && f.mode !== "recover" ? 20 * M : 0);
    if (best < 0 || dd < bestD) {
      best = i;
      bestD = dd;
    }
  }
  if (best < 0) return {};
  const f = s.foes[best]!;
  const inp: Input = {};
  if (s.player.lock !== best && t % 20 === 0) inp.lock = true;
  if (s.player.hp < 45 && s.inventory.flasks > 0 && t % 15 === 0) return { flask: true };
  if (bestD > 2400) return { ...inp, ...toward(s, f.x, f.z), sprint: bestD > 8000 };
  if (f.kind === "sentry" && f.mode === "tell" && f.timer === 5) return { ...inp, dodge: true, moveX: 1000 };
  if (f.kind === "drone") return { ...inp, heavy: t % 10 === 0 };
  return { ...inp, attack: t % 4 === 0 };
}

function scriptedFight(ticks: number): { s: C.CampaignWorldState; log: string[] } {
  const e = encounter("motor-pool-yard");
  const d = E.defs[e]!;
  const s = C.createWorldState(W, { x: d.x + 24 * M, z: d.z + 4 * M, yaw: OW.aimToward(-1, 0) });
  const log: string[] = [];
  for (let t = 0; t < ticks && !s.player.dead; t += 1) {
    C.stepWorld(W, s, input(fighter(s, e, t)));
    for (const ev of s.events) if (ev.kind !== "land") log.push(`${s.tick}:${ev.kind}:${ev.index}${ev.amount !== undefined ? `:${ev.amount}` : ""}`);
  }
  return { s, log };
}

describe("open-world combat: determinism and cost", () => {
  it("replays a scripted fight at the Motor Pool camp to the same state, twice (pinned)", () => {
    const one = scriptedFight(25 * HZ);
    const two = scriptedFight(25 * HZ);
    expect(two.log).toEqual(one.log);
    expect(C.stateHash(two.s)).toBe(C.stateHash(one.s));
    const e = encounter("motor-pool-yard");
    const s = one.s;
    const hits = one.log.filter((x) => x.includes(":foe-hit:")).length;
    const downs = one.log.filter((x) => x.includes(":foe-down:")).length;
    const hurt = one.log.filter((x) => x.includes(":player-hurt:")).length;
    console.info(
      `scripted fight: ${s.tick} ticks, ${hits} hits, ${downs} foes down, hurt ${hurt} times, hp ${s.player.hp}, flasks ${s.inventory.flasks}, phase ${s.encounters[e]!.phase}, ` +
        `foes ${foesOf(E, e).map((i) => `${s.foes[i]!.kind}:${s.foes[i]!.mode}:${s.foes[i]!.hp}`).join(" ")}, hash ${C.stateHash(s)}`,
    );
    expect(hits).toBeGreaterThan(5);
    expect(downs).toBeGreaterThanOrEqual(3);
    // Change only on purpose (the combat rules, the camps, the sim).
    expect(C.stateHash(s)).toBe("d22bd5b7");
  });
});
