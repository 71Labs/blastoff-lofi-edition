/**
 * Chapter 1: elites and bosses (src/campaign/bosses.ts; their arenas in
 * chapters/ch1/bosses.ts, their encounters in chapters/ch1/encounters.ts), at 60 Hz:
 *
 *   Bulwark      its front guard blocks a light (a "block", stamina off the player), a heavy breaks
 *                it for 6 s; hits from behind x1.5; its charge's 0.9 s tell, its lane, the hit, a
 *                dodge through it; a barrel's blast staggers it; where chapter 1 puts them
 *   Frosttusk     three containers land on their circles 1.4 s after the tell, solids for 8 s, then
 *                gone; the lane charge; the overheat after 3 attacks: 4 s of x2
 *   Frostwarden   the seal closes on entry (the ramps blocked, the pad dead) and opens on a death
 *                (respawnAtBeacon at the Blast Gate puts him back at full health) or a victory
 *                (its flags, the gantry's power, a save); phase 2 at 50% after an invulnerable 2 s
 *                transition; each move's tell -> active -> recovery and its shape; the feeds
 *                (armour from the relay, wider phase-2 vents from the pipeline, the title only
 *                with both live); a scripted fight that wins (pinned, twice)
 */
import { describe, expect, it } from "vitest";
import { AIM_VECTORS, campaign as C, openWorld as OW } from "../src";

const M = 1000;
const W = C.buildChapter1();
const world = W.world;
const cs = world.colliders;
const E = W.encounters;
const HZ = world.rules.tickHz;
const cx = C.combatCtxOf(W);
const bc = C.bossesCtxOf(W)!;
const CR = cx.rules;
const CT = cx.ticks;
const BR = bc.rules;
const BT = bc.t;
const KT = cx.foeTicks.crusher;
const MAX_HP = W.objects.rules.playerMaxHp;
const RADIUS = world.rules.bodyRadiusMilli;

type Input = Partial<C.WorldInput>;
type Chapter = C.ChapterWorld;
type State = C.CampaignWorldState;
const input = (i: Input = {}): C.WorldInput => ({ ...C.NO_INPUT, ...i });

function step(s: State, i: Input | ((s: State) => Input) = {}, n = 1, log?: string[], ch: Chapter = W): void {
  for (let k = 0; k < n; k += 1) {
    C.stepWorld(ch, s, input(typeof i === "function" ? i(s) : i));
    if (log) for (const e of s.events) if (e.kind !== "land") log.push(`${s.tick}:${e.kind}:${e.index}${e.text ? `:${e.text}` : ""}${e.amount !== undefined ? `:${e.amount}` : ""}`);
  }
}
/** Steps until `done` (at most `limit` ticks): the ticks taken, -1 if never. */
function until(s: State, i: Input | ((s: State) => Input), done: (s: State) => boolean, limit: number, ch: Chapter = W): number {
  for (let t = 1; t <= limit; t += 1) {
    step(s, i, 1, undefined, ch);
    if (done(s)) return t;
  }
  return -1;
}
const encounter = (id: string, ce: C.ChapterEncounters = E): number => {
  const e = ce.defs.findIndex((d) => d.id === id);
  if (e < 0) throw new Error(`no encounter ${id}`);
  return e;
};
const foesOf = (ce: C.ChapterEncounters, e: number): number[] => Array.from({ length: ce.count[e]! }, (_, k) => ce.first[e]! + k);
const toward = (s: State, x: number, z: number, sprint = false): Input => {
  const [moveX, moveZ] = OW.stickVelocity(x - s.player.body.x, z - s.player.body.z, 1000, 1000);
  return { moveX, moveZ, sprint };
};
/** Distance on the ground (Math.sqrt is exact-rounded everywhere, so the scripted fight's choices are too). */
const flat = (ax: number, az: number, bx: number, bz: number): number => Math.sqrt((ax - bx) * (ax - bx) + (az - bz) * (az - bz));
const recordFor = (s: State, foe: number): C.BossState => s.bosses.find((r) => r.foe === foe)!;
const beaconIndex = (id: string): number => W.objects.beacons.findIndex((b) => b.id === id);

/** A chapter with its own encounters (the same world, objects, bosses' furniture and nav). */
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
const look = (x: number, z: number, at: { x: number; z: number }): number => OW.aimToward(at.x - x, at.z - z);

/* ------------------------------------------------------------------ the Bulwark */

describe("bosses: the Bulwark", () => {
  /** One Bulwark 2.2 m north of the player, facing it. */
  const duel = withEncounters([arenaCamp("crusher-duel", [{ kind: "crusher", x: ARENA.x, z: ARENA.z - 2200, yaw: look(ARENA.x, ARENA.z - 2200, ARENA) }], { activateRadius: 1 })]);
  /** The duel with the Bulwark held still (it neither moves nor charges): a dummy, facing `yaw` (default: the player). */
  const dummy = (yaw?: number): State => {
    const s = C.createWorldState(duel, { x: ARENA.x, z: ARENA.z, yaw: OW.aimToward(0, -1) });
    if (yaw !== undefined) s.foes[0]!.yaw = s.foes[0]!.home.yaw = yaw;
    return s;
  };
  const stepDummy = (s: State, i: Input = {}, n = 1, log?: string[]): void => {
    for (let k = 0; k < n; k += 1) {
      step(s, i, 1, log, duel);
      s.encounters[0]!.phase = "dormant";
      const f = s.foes[0]!;
      if (f.mode !== "dead" && f.mode !== "stagger") {
        f.mode = "idle";
        f.x = f.home.x;
        f.z = f.home.z;
        f.yaw = f.home.yaw;
      }
    }
  };
  const strike = (s: State, heavy: boolean, log?: string[]): number => {
    const f = s.foes[0]!;
    const before = f.hp;
    stepDummy(s, heavy ? { heavy: true } : { attack: true }, 1, log);
    stepDummy(s, {}, (heavy ? CT.heavy : CT.light) - 1, log);
    return before - f.hp;
  };

  it("blocks a light strike from the front (a block, 8 stamina off you); a heavy breaks the guard for 6 s; then lights land", () => {
    const s = dummy();
    const f = s.foes[0]!;
    const r = recordFor(s, 0);
    expect(f.kind).toBe("crusher");
    expect(f.maxHp).toBe(160);
    const log: string[] = [];
    expect(strike(s, false, log)).toBe(0);
    expect(log.some((x) => x.includes(":block:"))).toBe(true);
    expect(log.some((x) => x.includes(":foe-hit:"))).toBe(false);
    // The light's stamina and the block's chip (and a little regen since).
    expect(s.player.combat.stamina).toBeLessThan(CR.staminaMax - CR.lightCost - BR.blockStamina + 15 * CT.regen);
    expect(s.player.combat.pressure).toBe(0);
    // A heavy breaks it (and lands, full damage).
    const log2: string[] = [];
    expect(strike(s, true, log2)).toBe(CR.heavyDamage);
    expect(log2.some((x) => x.includes(":guard-break:"))).toBe(true);
    expect(r.guard).toBeGreaterThan(BT.guardBroken - CT.heavy);
    expect(BT.guardBroken).toBe(6 * HZ);
    // While it's down a light from the front lands.
    expect(strike(s, false)).toBe(CR.lightDamage);
    // It mends: 6 s after the break the guard is up again.
    stepDummy(s, {}, r.guard);
    expect(r.guard).toBe(0);
    expect(strike(s, false)).toBe(0);
  });

  it("takes x1.5 from behind (its fuel pack), the same from the side", () => {
    // Facing away from the player (north): the player stands at its back.
    const s = dummy(OW.aimToward(0, -1));
    const log: string[] = [];
    const dealt = strike(s, false, log);
    expect(dealt).toBe(Math.floor((CR.lightDamage * 1500) / 1000));
    expect(log.some((x) => x.includes(":weak-spot:"))).toBe(true);
    // Facing east: the player at its side, no guard and no bonus.
    const side = dummy(OW.aimToward(1, 0));
    expect(strike(side, false)).toBe(CR.lightDamage);
  });

  it("tells its shoulder charge for 0.9 s down a straight lane, then charges 3 m: 30 to you in it", () => {
    const s = C.createWorldState(duel, { x: ARENA.x, z: ARENA.z, yaw: OW.aimToward(0, -1) });
    const f = s.foes[0]!;
    // Woken by a strike-free walk-in: lure it (it sees you), then stand still.
    s.encounters[0]!.phase = "dormant";
    const log: string[] = [];
    const told = until(s, {}, (x) => x.foes[0]!.mode === "tell", 5 * HZ, duel);
    expect(told).toBeGreaterThan(0);
    const t0 = s.tick;
    const r = recordFor(s, 0);
    expect(r.move).toBe("charge");
    const v = C.foeVolume(C.combatCtxOf(duel), s, 0);
    expect(v?.shape).toBe("lane");
    if (v?.shape !== "lane") return;
    expect(v.live).toBe(false);
    expect(v.length).toBe(cx.foeRules.crusher.reachMilli + cx.foeRules.crusher.radiusMilli + RADIUS + BR.crusherContactMilli);
    // The lane points at the player.
    const b = s.player.body;
    const along = ((b.x - v.x) * (v.ex - v.x) + (b.z - v.z) * (v.ez - v.z)) / v.length;
    const cross = Math.abs((b.x - v.x) * (v.ez - v.z) - (b.z - v.z) * (v.ex - v.x)) / v.length;
    expect(along).toBeGreaterThan(0);
    expect(cross).toBeLessThan(v.halfWidth);
    const swung = until(s, {}, (x) => x.events.some((e) => e.kind === "foe-swing"), 2 * HZ, duel);
    expect(s.tick - t0).toBe(KT.tell);
    expect(KT.tell).toBe(Math.ceil(0.9 * HZ));
    expect(swung).toBeGreaterThan(0);
    until(s, {}, (x) => x.foes[0]!.mode === "recover", HZ, duel);
    for (const e of s.events) log.push(e.kind);
    expect(MAX_HP - s.player.hp).toBe(30);
    // It stopped at the player (a hit), facing the way it went.
    expect(flat(f.x, f.z, s.player.body.x, s.player.body.z)).toBeLessThanOrEqual(v.halfWidth + 10);
    expect(f.timer).toBe(KT.recover);
  });

  it("goes through a dodge timed into its charge (a perfect dodge, no damage), and recovers with its back to you: x1.5", () => {
    const s = C.createWorldState(duel, { x: ARENA.x, z: ARENA.z, yaw: OW.aimToward(0, -1) });
    const f = s.foes[0]!;
    expect(until(s, {}, (x) => x.foes[0]!.mode === "tell", 5 * HZ, duel)).toBeGreaterThan(0);
    const r = recordFor(s, 0);
    // Press the dodge (forward, into it) so its window covers the charge's contact.
    step(s, {}, f.timer - 6, undefined, duel);
    const log: string[] = [];
    step(s, { dodge: true, moveZ: -1000 }, 1, log, duel);
    step(s, {}, 40, log, duel);
    expect(log.some((x) => x.includes(":perfect-dodge:"))).toBe(true);
    expect(s.player.hp).toBe(MAX_HP);
    expect(f.mode).toBe("recover");
    // It went the whole way (3 m), through where the player stood: they passed each other.
    expect(r.travelled).toBeGreaterThanOrEqual(cx.foeRules.crusher.reachMilli - 250);
    expect(f.z).toBeGreaterThan(s.player.body.z);
    // Close in on its back while it recovers, and strike.
    const b = s.player.body;
    expect(until(s, (x) => toward(x, f.x, f.z), () => flat(f.x, f.z, b.x, b.z) < 2600, HZ, duel)).toBeGreaterThan(0);
    expect(f.mode).toBe("recover");
    b.yaw = OW.aimToward(f.x - b.x, f.z - b.z);
    const before = f.hp;
    step(s, { attack: true }, 1, undefined, duel);
    step(s, {}, CT.lightHit, undefined, duel);
    expect(before - f.hp).toBe(Math.floor((CR.lightDamage * 1500) / 1000));
  });

  it("is staggered by a barrel's blast (its guard broken)", () => {
    const s = C.createWorldState(W);
    const e = encounter("pump-station-camp");
    const i = foesOf(E, e).find((k) => s.foes[k]!.kind === "crusher")!;
    const k = W.objects.barrels.findIndex((b) => b.id === "barrel-pump-station-4");
    const barrel = W.objects.barrels[k]!;
    const f = s.foes[i]!;
    // Put the Bulwark by the barrel (and the player by the camp, so it is ticked).
    f.x = f.home.x = f.lastX = barrel.x + 2500;
    f.z = f.home.z = f.lastZ = barrel.z;
    f.y = f.home.y = OW.standY(world, f.x, f.z);
    s.player.body = OW.spawnBody(world, barrel.x + 60_000, barrel.z);
    s.props.barrels[k] = s.tick + 1;
    const log: string[] = [];
    step(s, {}, 1, log);
    expect(log.some((x) => x.includes(":explode:"))).toBe(true);
    expect(f.mode).toBe("stagger");
    expect(recordFor(s, i).guard).toBeGreaterThan(0);
    expect(log.some((x) => x.includes(`:foe-stagger:${i}:blast`))).toBe(true);
  });

  it("stands one at the Pump Station camp and two at the Blast Gate's", () => {
    const by = (id: string): string => foesOf(E, encounter(id)).map((i) => E.spawns[i]!.kind).join(",");
    expect(by("pump-station-camp")).toBe("crusher,sentry,sentry,drone");
    expect(by("blast-gate-guard")).toBe("crusher,crusher,sentry,drone");
    // ...and one at the West Bay outpost.
    expect(by("outpost-west-bay")).toBe("crusher,sentry,sentry");
    expect(E.spawns.filter((s) => s.kind === "crusher")).toHaveLength(4);
  });
});

/* ------------------------------------------------------------------ the Frosttusk */

const HB = encounter("container-yard-haulback");
const HBF = E.first[HB]!;
const YARD = W.bosses.arenas.find((a) => a.encounter === C.CH1_HAULBACK_ENCOUNTER)!;

/** A state with the player walked onto the yard's apron (the Frosttusk's fight on), then put at `at` (m); its two yard hands down (so only it attacks). */
function yardFight(invulnerable = false, at?: [number, number]): State {
  const s = C.createWorldState(W, { x: 60 * M, z: 225 * M, yaw: OW.aimToward(0, 1) });
  for (const i of foesOf(E, HB)) if (s.foes[i]!.kind === "sentry") {
    s.foes[i]!.hp = 0;
    s.foes[i]!.mode = "dead";
  }
  const walk = (x: State): Input => {
    if (invulnerable) x.player.combat.invuln = 100;
    return toward(x, 60 * M, 244 * M);
  };
  expect(until(s, walk, (x) => x.encounters[HB]!.phase === "alert", 10 * HZ)).toBeGreaterThan(0);
  if (at) s.player.body = OW.spawnBody(world, at[0] * M, at[1] * M, OW.aimToward(59 * M - at[0] * M, 249 * M - at[1] * M));
  return s;
}

describe("bosses: the Frosttusk", () => {
  it("sits on the yard's apron with two yard hands, its drop sites clear on flat ground", () => {
    expect(foesOf(E, HB).map((i) => E.spawns[i]!.kind)).toEqual(["haulback", "sentry", "sentry"]);
    expect(E.defs[HB]!.kind).toBe("boss");
    expect(E.spawns[HBF]!.hp).toBe(600);
    expect(YARD.sites.length).toBeGreaterThanOrEqual(40);
    const area = C.CH1_YARD_ARENA.area;
    for (const site of YARD.sites) {
      expect(site.x >= area.minX && site.x <= area.maxX && site.z >= area.minZ && site.z <= area.maxZ, `${site.x},${site.z} in the arena`).toBe(true);
      // Clear of the trial's marker and rings, the beacons, the vehicles' spots.
      for (const t of W.trials) {
        expect(flat(site.x, site.z, t.start.x, t.start.z)).toBeGreaterThan(6000);
        for (const c of t.checkpoints) expect(flat(site.x, site.z, c.x, c.z)).toBeGreaterThan(c.radius + 3000);
      }
      for (const b of W.spawns.beacons) expect(flat(site.x, site.z, b.x, b.z)).toBeGreaterThan(20_000);
    }
    // A fresh state has every site's slot off (no container) and the nav grid saw them so.
    const s = C.createWorldState(W);
    C.syncWorld(W, s);
    for (const site of YARD.sites) expect(OW.blocked(cs, site.x, site.z, 0, site.y + 100, site.y + 1000)).toBe(false);
  });

  it("drops three containers on marked circles 1.4 s after its tell (40 inside one); each is a solid for 8 s, then gone", () => {
    // 11 m from it (the circles keep off its own body).
    const s = yardFight(false, [50, 256]);
    const f = s.foes[HBF]!;
    const r = recordFor(s, HBF);
    expect(until(s, {}, (x) => x.events.some((e) => e.kind === "boss-move"), 5 * HZ)).toBeGreaterThan(0);
    const t0 = s.tick;
    expect(r.move).toBe("drop");
    expect(r.circles).toHaveLength(BR.dropCount);
    const v = C.foeVolume(cx, s, HBF);
    expect(v?.shape).toBe("circles");
    if (v?.shape !== "circles") return;
    expect(v.live).toBe(false);
    for (const c of v.circles) expect(c.radius).toBe(BR.dropRadiusMilli);
    for (let a = 0; a < 3; a += 1) for (let b = a + 1; b < 3; b += 1) expect(flat(v.circles[a]!.x, v.circles[a]!.z, v.circles[b]!.x, v.circles[b]!.z)).toBeGreaterThanOrEqual(BR.dropSpreadMilli);
    // One is where the player stands (the nearest free site), none under the Frosttusk.
    const b = s.player.body;
    expect(Math.min(...v.circles.map((c) => flat(c.x, c.z, b.x, b.z)))).toBeLessThanOrEqual(BR.dropRadiusMilli);
    for (const c of v.circles) expect(flat(c.x, c.z, f.x, f.z)).toBeGreaterThan(cx.foeRules.haulback.radiusMilli + W.bosses.siteSizeMilli);
    const sites = r.sites.map((k) => YARD.sites[k]!);
    const log: string[] = [];
    step(s, {}, BT.dropTell - 1, log);
    expect(log.some((x) => x.includes("container-land"))).toBe(false);
    for (const site of sites) expect(OW.blocked(cs, site.x, site.z, 0, site.y + 100, site.y + 1000)).toBe(false);
    step(s, {}, 1, log);
    expect(s.tick - t0).toBe(BT.dropTell);
    expect(BT.dropTell).toBe(Math.ceil(1.4 * HZ));
    expect(log.filter((x) => x.includes("container-land"))).toHaveLength(3);
    expect(s.events.find((e) => e.kind === "player-hurt")?.amount).toBe(BR.dropDamage);
    // Solids now (the player pushed out from under its box).
    for (const site of sites) expect(OW.blocked(cs, site.x, site.z, 0, site.y + 100, site.y + 1000)).toBe(true);
    expect(OW.blocked(cs, b.x, b.z, RADIUS - 1, b.y, b.y + 1800)).toBe(false);
    const landed = s.tick;
    expect(until(s, {}, (x) => x.events.some((e) => e.kind === "container-gone"), 10 * HZ)).toBeGreaterThan(0);
    expect(s.tick - landed).toBe(BT.container);
    expect(BT.container).toBe(8 * HZ);
    step(s);
    for (const site of sites) expect(OW.blocked(cs, site.x, site.z, 0, site.y + 100, site.y + 1000)).toBe(false);
  });

  it("charges down a lane after a 1.2 s tell (35 to you in it), stopping where it meets you", () => {
    const s = yardFight(false, [66, 243]);
    const f = s.foes[HBF]!;
    const r = recordFor(s, HBF);
    // Its turn for the lane (its attacks alternate: containers, the lane).
    r.moves = 1;
    expect(until(s, {}, (x) => recordFor(x, HBF).move === "lane", 5 * HZ)).toBeGreaterThan(0);
    const t0 = s.tick;
    const v = C.foeVolume(cx, s, HBF);
    expect(v?.shape).toBe("lane");
    if (v?.shape !== "lane") return;
    expect(v.halfWidth).toBe(cx.foeRules.haulback.radiusMilli + RADIUS + BR.laneContactMilli);
    expect(v.length).toBeLessThanOrEqual(BR.laneMaxMilli);
    const hp = s.player.hp;
    expect(until(s, {}, (x) => x.foes[HBF]!.mode === "recover", 5 * HZ)).toBeGreaterThan(0);
    expect(s.tick - t0).toBeGreaterThanOrEqual(BT.laneTell);
    expect(BT.laneTell).toBe(Math.ceil(1.2 * HZ));
    expect(hp - s.player.hp).toBe(BR.laneDamage);
    expect(r.travelled).toBeLessThanOrEqual(v.length);
    expect(flat(f.x, f.z, s.player.body.x, s.player.body.z)).toBeLessThanOrEqual(v.halfWidth + 10);
  });

  it("overheats after 3 attacks: 4 s exposed, every hit x2", () => {
    const s = yardFight(true);
    const f = s.foes[HBF]!;
    const r = recordFor(s, HBF);
    const log: string[] = [];
    const inv = (x: State): Input => {
      x.player.combat.invuln = 100;
      return {};
    };
    expect(until(s, inv, (x) => x.events.some((e) => e.kind === "overheat"), 40 * HZ)).toBeGreaterThan(0);
    expect(r.moves).toBe(3);
    expect(f.mode).toBe("recover");
    expect(f.timer).toBe(BT.overheat);
    expect(BT.overheat).toBe(4 * HZ);
    expect(C.bossBar(W, s)?.exposed).toBe(true);
    // Close in and strike: x2.
    const b = s.player.body;
    const reach = CR.lightReachMilli + cx.foeRules.haulback.hitRadiusMilli - 500;
    until(s, (x) => ({ ...inv(x), ...toward(x, f.x, f.z) }), () => flat(f.x, f.z, b.x, b.z) <= reach, 3 * HZ);
    b.yaw = OW.aimToward(f.x - b.x, f.z - b.z);
    let before = f.hp;
    step(s, { attack: true }, 1, log);
    step(s, inv, CT.lightHit, log);
    expect(before - f.hp).toBe(2 * CR.lightDamage);
    // Once it cools down, the same light is 25 (in its next recovery).
    expect(until(s, inv, (x) => x.foes[HBF]!.mode === "chase", 5 * HZ)).toBeGreaterThan(0);
    expect(C.bossBar(W, s)?.exposed).toBe(false);
    b.yaw = OW.aimToward(f.x - b.x, f.z - b.z);
    if (flat(f.x, f.z, b.x, b.z) <= reach) {
      before = f.hp;
      step(s, { attack: true }, 1, log);
      step(s, inv, CT.lightHit, log);
      expect(before - f.hp).toBeLessThanOrEqual(CR.lightDamage + CR.comboStepDamage * 2);
    }
  });

  it("shows on the boss bar while it fights, and falls: its flag, the encounter cleared (the yard hands too), its containers left to stand their time", () => {
    const s = yardFight(false, [50, 256]);
    expect(until(s, {}, (x) => x.events.some((e) => e.kind === "container-land"), 5 * HZ)).toBeGreaterThan(0);
    const bar = C.bossBar(W, s);
    expect(bar).toMatchObject({ kind: "haulback", name: "Frosttusk", maxHp: 600, phase: 1, arena: C.CH1_YARD_ARENA.area, fighting: true });
    expect(C.bossViews(W, s).map((v) => v.kind)).toEqual(s.bosses.map((r) => r.kind));
    const f = s.foes[HBF]!;
    f.hp = 5;
    // In close (east of it, clear of the containers), a light.
    s.player.body = OW.spawnBody(world, f.x + 4500, f.z, OW.aimToward(-1, 0));
    const log: string[] = [];
    step(s, { attack: true }, 1, log);
    step(s, {}, CT.lightHit, log);
    expect(f.mode).toBe("dead");
    expect(log.some((x) => x.includes(":boss-defeated:"))).toBe(true);
    expect(C.hasFlag(s.flags, C.CH1_FLAGS.haulback)).toBe(true);
    expect(s.cleared).toContain(C.CH1_HAULBACK_ENCOUNTER);
    expect(C.bossBar(W, s)).toBeNull();
    expect(recordFor(s, HBF).containers.length).toBe(3);
    expect(until(s, {}, (x) => recordFor(x, HBF).containers.length === 0, BT.container)).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------------ the Frostwarden */

const DW = encounter(C.CH1_DOCKWARDEN_ENCOUNTER);
const DWF = E.first[DW]!;
const DOCK = W.bosses.arenas.find((a) => a.encounter === C.CH1_DOCKWARDEN_ENCOUNTER)!;
const FLOOR = C.CH1_DOCK_FLOOR;
const BOTH_CUT = [C.CH1_FLAGS.relayCut, C.CH1_FLAGS.vented];

/** A state with the player walked down the south ramp onto the dock's floor (the fight on, the seal closed), with `flags` set first. */
function dockFight(flags: readonly string[] = BOTH_CUT): State {
  const s = C.createWorldState(W, { x: 0, z: -300 * M, yaw: OW.aimToward(0, -1) });
  for (const fl of flags) C.setFlag(s.flags, fl);
  expect(until(s, (x) => toward(x, 0, -318 * M), (x) => x.events.some((e) => e.kind === "seal-close"), 10 * HZ)).toBeGreaterThan(0);
  return s;
}

/** Puts the Frostwarden at (bx, bz) and the player at (px, pz) (m) on the floor, the fight engaged and its `move`-th move (0 sweep, 1 charge, 2 vents) starting on the next tick. */
function stage(s: State, bx: number, bz: number, px: number, pz: number, move: number): { f: C.FoeState; r: C.BossState } {
  const f = s.foes[DWF]!;
  const r = recordFor(s, DWF);
  s.encounters[DW]!.phase = "engaged";
  f.x = bx * M;
  f.z = bz * M;
  f.y = FLOOR;
  f.mode = "chase";
  f.timer = 1;
  r.moves = move;
  r.wait = 0;
  s.player.body = OW.spawnBody(world, px * M, pz * M, OW.aimToward(f.x - px * M, f.z - pz * M));
  s.player.mode = "ground";
  return { f, r };
}

/** Plays a move from its tell to the end of its recovery: the ticks of each (tell, active, recover), the damage taken and the volume at the tell's start. */
function playMove(s: State, onTell?: (s: State) => void): { tell: number; active: number; recover: number; hurt: number; volume: C.FoeVolume | null; log: string[] } {
  const f = s.foes[DWF]!;
  const log: string[] = [];
  const hp = s.player.hp;
  expect(until(s, {}, (x) => x.foes[DWF]!.mode === "tell", 3 * HZ)).toBeGreaterThan(0);
  const volume = C.foeVolume(cx, s, DWF);
  onTell?.(s);
  const t0 = s.tick;
  let t1 = -1;
  let t2 = -1;
  for (let k = 0; k < 10 * HZ; k += 1) {
    step(s, {}, 1, log);
    if (t1 < 0 && f.mode === "active") t1 = s.tick;
    if (t2 < 0 && f.mode === "recover") t2 = s.tick;
    if (t2 >= 0 && f.mode !== "recover") break;
  }
  return { tell: t1 - t0, active: t2 - t1 + 1, recover: s.tick - t2, hurt: hp - s.player.hp, volume, log };
}

describe("bosses: the Frostwarden", () => {
  it("waits on the Rocket Dock's floor; stepping onto it closes the seal across both ramps (and the dock's pad is dead) until the fight ends", () => {
    expect(E.defs[DW]!.kind).toBe("boss");
    expect(E.spawns[DWF]!.kind).toBe("dockwarden");
    expect(E.spawns[DWF]!.hp).toBe(1200);
    expect(DOCK.seals).toHaveLength(2);
    const fresh = C.createWorldState(W);
    C.syncWorld(W, fresh);
    for (const seal of DOCK.seals) {
      const a = seal.area as Extract<OW.Area, { shape: "box" }>;
      expect(OW.blocked(cs, (a.minX + a.maxX) / 2, (a.minZ + a.maxZ) / 2, 0, FLOOR + 200, FLOOR + 1500)).toBe(false);
    }
    // On the ramp, not yet in: nothing.
    const s = C.createWorldState(W, { x: 0, z: -300 * M, yaw: OW.aimToward(0, -1) });
    const log: string[] = [];
    step(s, (x) => toward(x, 0, -310 * M), 2 * HZ, log);
    expect(s.encounters[DW]!.phase).toBe("dormant");
    expect(until(s, (x) => toward(x, 0, -318 * M), (x) => x.events.some((e) => e.kind === "seal-close"), 5 * HZ)).toBeGreaterThan(0);
    expect(s.encounters[DW]!.phase).toBe("alert");
    expect(s.player.body.z).toBeLessThan(C.CH1_DOCK_ARENA.wake.maxZ + 1);
    expect(C.bossBar(W, s)).toMatchObject({ kind: "dockwarden", name: "The Frostwarden", hp: 1200, maxHp: 1200, phase: 1, sealed: true });
    step(s);
    for (const seal of DOCK.seals) {
      const a = seal.area as Extract<OW.Area, { shape: "box" }>;
      expect(OW.blocked(cs, (a.minX + a.maxX) / 2, (a.minZ + a.maxZ) / 2, 0, FLOOR + 200, FLOOR + 1500)).toBe(true);
    }
    // Walk back up the south ramp: the seal stops you on the floor.
    const inv = (x: State): void => {
      x.player.combat.invuln = 100;
      x.player.hp = MAX_HP;
    };
    step(s, (x) => (inv(x), toward(x, 0, -290 * M, true)), 3 * HZ);
    expect(s.player.body.z).toBeLessThan(DOCK.seals[0]!.area.shape === "box" ? (DOCK.seals[0]!.area as { minZ: number }).minZ - RADIUS + 2 : 0);
    // ...and the north one.
    step(s, (x) => (inv(x), toward(x, 0, -370 * M, true)), 8 * HZ);
    expect(s.player.body.z).toBeGreaterThan((DOCK.seals[1]!.area as { maxZ: number }).maxZ + RADIUS - 2);
    // The dock's pad doesn't launch while the seal is closed.
    const [pad] = [W.traversal.pads.find((p) => p.id === "pad-rocket-dock")!];
    s.player.body = OW.spawnBody(world, pad.x, pad.z);
    const pads: string[] = [];
    step(s, (x) => (inv(x), {}), 30, pads);
    expect(pads.some((x) => x.includes("pad-launch"))).toBe(false);
    expect(s.player.body.y).toBe(OW.standY(world, pad.x, pad.z));
    // Nor is there fast travel out of it.
    s.props.used[W.objects.beacons[beaconIndex("beacon-blast-gate")]!.interactable] = 1;
    expect(C.fastTravel(W, s, "beacon-blast-gate")).toBe(false);
  });

  it("vents into phase 2 at 50%: 2 s of invulnerable transition, then harder (29, shorter recoveries)", () => {
    const s = dockFight();
    const { f, r } = stage(s, 0, -340, 0, -336, 0);
    f.hp = 640;
    const b = s.player.body;
    b.yaw = OW.aimToward(f.x - b.x, f.z - b.z);
    const log: string[] = [];
    step(s, { heavy: true }, 1, log);
    step(s, {}, CT.heavyHit, log);
    // The phase line holds: 640 - 65 stops at 600.
    expect(f.hp).toBe(600);
    expect(log.some((x) => x.includes(":boss-phase:"))).toBe(true);
    expect(r.phase).toBe(2);
    expect(f.mode).toBe("transition");
    expect(C.foeVolume(cx, s, DWF)).toBeNull();
    // Invulnerable throughout, and nothing it does hurts.
    const left = f.timer;
    expect(left).toBeGreaterThan(BT.transition - CT.heavyHit - 2);
    expect(BT.transition).toBe(2 * HZ);
    const hp = s.player.hp;
    until(s, {}, (x) => x.player.combat.action === "idle", CT.heavy);
    step(s, { attack: true }, 1, log);
    step(s, {}, CT.lightHit, log);
    expect(f.hp).toBe(600);
    expect(log.some((x) => x.includes(":boss-immune:"))).toBe(true);
    expect(until(s, {}, (x) => x.foes[DWF]!.mode !== "transition", left + 2)).toBeGreaterThan(0);
    expect(s.player.hp).toBe(hp);
    expect(f.mode).toBe("chase");
    // Phase 2: a sweep (and its follow-up) hits for 29, and recovers in 1.25 s.
    stage(s, 0, -340, 0, -336, 0);
    const m = playMove(s);
    expect(m.log.filter((x) => x.includes(":player-hurt:")).map((x) => Number(x.split(":").at(-1)))).toEqual([BR.damage2, BR.damage2]);
    expect(m.recover).toBe(BT.recover2);
    expect(BT.recover2).toBe(Math.ceil(1.25 * HZ));
  });

  it("sweeps: a 1.15 s tell, a 7 m arc live 0.25 s, a 1.65 s recovery; 23 inside it, nothing behind it", () => {
    const s = dockFight();
    stage(s, 0, -340, 0, -336, 0);
    const m = playMove(s);
    expect(m.volume).toMatchObject({ shape: "arc", reach: BR.sweepReachMilli, cone: BR.sweepCone, live: false });
    expect(m.tell).toBe(BT.sweepTell);
    expect(BT.sweepTell).toBe(Math.ceil(1.15 * HZ));
    expect(m.active).toBe(BT.sweepActive);
    expect(m.recover).toBe(BT.recover1);
    expect(BT.recover1).toBe(Math.ceil(1.65 * HZ));
    expect(m.hurt).toBe(BR.damage1);
    // Behind it (its back to you once the tell has locked its aim): nothing.
    const t = dockFight();
    stage(t, 0, -340, 0, -336, 0);
    const n = playMove(t, (x) => {
      x.player.body = OW.spawnBody(world, 0, -344 * M);
    });
    expect(n.hurt).toBe(0);
  });

  it("follows a phase-2 sweep with a second after its own 0.7 s tell, re-aimed", () => {
    const s = dockFight();
    const { r } = stage(s, 0, -340, 0, -336, 0);
    r.phase = 2;
    const f = s.foes[DWF]!;
    const log: string[] = [];
    expect(until(s, {}, (x) => x.foes[DWF]!.mode === "tell", 2 * HZ)).toBeGreaterThan(0);
    // Out of the first's reach in time, then back in for the second.
    s.player.body = OW.spawnBody(world, 9 * M, -340 * M);
    expect(until(s, {}, (x) => x.foes[DWF]!.mode === "active", 2 * HZ)).toBeGreaterThan(0);
    expect(until(s, {}, (x) => x.foes[DWF]!.mode === "tell", BT.sweepActive)).toBe(BT.sweepActive - 1);
    expect(r.step).toBe(1);
    expect(f.timer).toBe(BT.followTell);
    expect(BT.followTell).toBe(Math.ceil(0.7 * HZ));
    // Re-aimed at the player (east now).
    expect(Math.abs(f.aim - OW.aimToward(1, 0))).toBeLessThanOrEqual(2);
    s.player.body = OW.spawnBody(world, 3 * M, -340 * M);
    const hp = s.player.hp;
    step(s, {}, BT.followTell + BT.sweepActive, log);
    expect(hp - s.player.hp).toBe(BR.damage2);
    expect(f.mode).toBe("recover");
    expect(f.timer).toBeGreaterThan(BT.recover2 - 3);
  });

  it("charges: a 1.3 s tell down a straight lane, 21 m/s for up to 0.8 s; 23 where it meets you, stopping at cover", () => {
    const s = dockFight();
    // West to east across the dock, nothing between.
    const { f, r } = stage(s, -8, -326, 6, -326, 1);
    const m = playMove(s);
    expect(m.volume?.shape).toBe("lane");
    if (m.volume?.shape !== "lane") return;
    expect(m.volume.halfWidth).toBe(cx.foeRules.dockwarden.radiusMilli + RADIUS + BR.dwContactMilli);
    expect(m.volume.length).toBeLessThanOrEqual(BT.chargeStep * BT.chargeActive);
    expect(m.tell).toBe(BT.chargeTell);
    expect(BT.chargeTell).toBe(Math.ceil(1.3 * HZ));
    expect(m.hurt).toBe(BR.damage1);
    expect(r.travelled).toBeLessThan(m.volume.length);
    expect(flat(f.x, f.z, s.player.body.x, s.player.body.z)).toBeLessThanOrEqual(m.volume.halfWidth + 10);
    expect(m.recover).toBe(BT.recover1);
    // Behind the barrier (its north face at -330.6 m): it stops against it, and you aren't touched.
    const t = dockFight();
    const g = stage(t, 0, -336, 0, -324, 1);
    const n = playMove(t);
    expect(n.hurt).toBe(0);
    expect(n.volume?.shape === "lane" && n.volume.length).toBeGreaterThan(10 * M);
    expect(g.r.travelled).toBeLessThan(4000 + 50);
    expect(g.f.z).toBeLessThanOrEqual(-330_600 - cx.foeRules.dockwarden.radiusMilli);
  });

  it("vents: a 1.45 s tell marks its layout's circles and one where you stand; 23 inside one", () => {
    const s = dockFight();
    stage(s, 0, -342, -7, -321, 2);
    const m = playMove(s);
    expect(m.volume?.shape).toBe("circles");
    if (m.volume?.shape !== "circles") return;
    expect(m.volume.circles).toHaveLength(DOCK.vents[0]!.length + 1);
    for (const c of m.volume.circles) expect(c.radius).toBe(BR.ventRadiusMilli);
    expect(m.tell).toBe(BT.ventTell);
    expect(BT.ventTell).toBe(Math.ceil(1.45 * HZ));
    expect(m.active).toBe(BT.ventActive);
    expect(m.hurt).toBe(BR.damage1);
    // Stepped out of every circle: nothing.
    const t = dockFight();
    stage(t, 0, -342, -7, -321, 2);
    const n = playMove(t, (x) => {
      x.player.body = OW.spawnBody(world, -12 * M, -330 * M);
    });
    expect(n.volume?.shape === "circles" && n.volume.circles.every((c) => flat(c.x, c.z, -12 * M, -330 * M) > c.radius)).toBe(true);
    expect(n.hurt).toBe(0);
    // Phase 2: a new layout.
    const u = dockFight();
    const { r } = stage(u, 0, -342, -7, -321, 2);
    r.phase = 2;
    const p = playMove(u);
    expect(p.volume?.shape === "circles" && p.volume.circles.length).toBe(DOCK.vents[1]!.length + 1);
  });

  it("opens the seal and comes back at full health when you die (respawnAtBeacon at the Blast Gate)", () => {
    const s = dockFight();
    s.respawn = beaconIndex("beacon-blast-gate");
    const f = s.foes[DWF]!;
    const r = recordFor(s, DWF);
    f.hp = 500;
    r.phase = 2;
    s.player.hp = 1;
    expect(until(s, {}, (x) => x.player.dead, 20 * HZ)).toBeGreaterThan(0);
    // Dead: still sealed until the respawn.
    expect(r.sealed).toBe(true);
    C.respawnAtBeacon(W, s);
    expect(s.events.some((e) => e.kind === "seal-open")).toBe(true);
    expect(s.encounters[DW]!.phase).toBe("dormant");
    const g = s.foes[DWF]!;
    expect(g.hp).toBe(1200);
    expect(g.mode).toBe("idle");
    expect(recordFor(s, DWF)).toMatchObject({ phase: 1, move: "none", sealed: false, armour: 0 });
    const spot = W.objects.beacons[beaconIndex("beacon-blast-gate")]!.spot;
    expect(flat(s.player.body.x, s.player.body.z, spot.x, spot.z)).toBeLessThan(10);
    step(s);
    for (const seal of DOCK.seals) {
      const a = seal.area as Extract<OW.Area, { shape: "box" }>;
      expect(OW.blocked(cs, (a.minX + a.maxX) / 2, (a.minZ + a.maxZ) / 2, 0, FLOOR + 200, FLOOR + 1500)).toBe(false);
    }
  });

  it("falls: its flag (the gantry's lift has power), the seal open, the camp cleared, kept by a save", () => {
    const s = dockFight();
    const { f, r } = stage(s, 0, -340, 0, -336, 0);
    r.phase = 2;
    f.hp = 20;
    const b = s.player.body;
    b.yaw = OW.aimToward(f.x - b.x, f.z - b.z);
    const log: string[] = [];
    step(s, { heavy: true }, 1, log);
    step(s, {}, CT.heavyHit, log);
    expect(f.mode).toBe("dead");
    expect(log.some((x) => x.includes(":boss-defeated:"))).toBe(true);
    expect(C.hasFlag(s.flags, C.CH1_FLAGS.dockwarden)).toBe(true);
    expect(C.hasFlag(s.flags, C.CH1_FLAGS.title)).toBe(false);
    expect(s.cleared).toContain(C.CH1_DOCKWARDEN_ENCOUNTER);
    expect(log.some((x) => x.includes(":seal-open:"))).toBe(true);
    const gantry = W.traversal.lifts.findIndex((l) => l.id === "lift-gantry");
    expect(C.liftPowered(W.objects, s, gantry)).toBe(true);
    expect(C.bossBar(W, s)).toBeNull();
    // A save keeps it: the boss stays down, the dock stays open.
    const back = C.restore(W, JSON.parse(JSON.stringify(C.snapshot(W, s))));
    expect(C.persistentHash(W, back)).toBe(C.persistentHash(W, s));
    expect(back.foes[DWF]!.mode).toBe("dead");
    expect(back.encounters[DW]!.phase).toBe("cleared");
    expect(C.hasFlag(back.flags, C.CH1_FLAGS.dockwarden)).toBe(true);
    back.player.body = OW.spawnBody(world, 0, -300 * M, OW.aimToward(0, -1));
    const after: string[] = [];
    step(back, (x) => toward(x, 0, -330 * M), 6 * HZ, after);
    expect(after.some((x) => x.includes("seal-close"))).toBe(false);
  });
});

/* ------------------------------------------------------------------ the feeds */

describe("bosses: the Frostwarden's feeds (soft gating)", () => {
  it("cuts the relay feed at the relay mast's top: a held, one-way lever", () => {
    const k = W.objects.interactables.findIndex((x) => x.id === "lever-relay-feed");
    const it = W.objects.interactables[k]!;
    expect(it).toMatchObject({ kind: "lever", district: "signal-hill", prompt: "Cut the relay feed", once: true, holdTicks: 90 });
    const top = W.traversal.decks.find((d) => d.id === "mast-top")!;
    expect(it.pos.y).toBe(top.y);
    expect(it.effects).toContainEqual({ kind: "setFlag", flag: C.CH1_FLAGS.relayCut });
    // Held 1.5 s: the flag is set; once cut it can't be used again.
    const s = C.createWorldState(W, { x: it.pos.x - 900, z: it.pos.z, yaw: OW.aimToward(1, 0) });
    s.player.body = { ...s.player.body, y: top.y, mode: "land" };
    step(s);
    expect(s.focus).toBe(k);
    step(s, { interact: true, interactHeld: true });
    step(s, { interactHeld: true }, 90);
    expect(C.hasFlag(s.flags, C.CH1_FLAGS.relayCut)).toBe(true);
    expect(s.focus).not.toBe(k);
  });

  it("while the relay feed is live it wears armour: x0.75, a heavy chips a pip, one back every 8 s; cut, none", () => {
    const s = dockFight([C.CH1_FLAGS.vented]);
    const { f, r } = stage(s, 0, -340, 0, -336.5, 0);
    expect(r.armour).toBe(BR.armourPips);
    // Hold it still (a dummy) and strike.
    const hold = (): void => {
      f.mode = "chase";
      f.timer = 50;
      f.x = 0;
      f.z = -340 * M;
    };
    const b = s.player.body;
    const strike = (heavy: boolean, log?: string[]): number => {
      b.yaw = OW.aimToward(f.x - b.x, f.z - b.z);
      const before = f.hp;
      hold();
      step(s, heavy ? { heavy: true } : { attack: true }, 1, log);
      for (let k = 0; k < (heavy ? CT.heavy : CT.light); k += 1) {
        hold();
        step(s, {}, 1, log);
      }
      return before - f.hp;
    };
    expect(strike(false)).toBe(Math.floor((CR.lightDamage * 750) / 1000));
    const log: string[] = [];
    // The heavy with the light's pressure (0.35 of a point: +5).
    expect(strike(true, log)).toBe(Math.floor(((CR.heavyDamage + Math.floor((CR.pressurePerHit * CR.heavyPressureDamage) / 1000)) * 750) / 1000));
    expect(log.some((x) => x.includes(":armour-chip:"))).toBe(true);
    expect(r.armour).toBe(BR.armourPips - 1);
    // A pip back 8 s after the chip.
    expect(until(s, () => (hold(), {}), (x) => recordFor(x, DWF).armour === BR.armourPips, 9 * HZ)).toBeGreaterThan(8 * HZ - CT.heavy - 2);
    expect(C.bossBar(W, s)?.armour).toBe(BR.armourPips);
    // Cut: no armour at all.
    const t = dockFight(BOTH_CUT);
    expect(recordFor(t, DWF).armour).toBe(0);
  });

  it("while the pipeline is live phase 2's vents are 40% wider", () => {
    const radius = (flags: readonly string[], phase: number): number => {
      const s = dockFight(flags);
      const { r } = stage(s, 0, -342, -7, -321, 2);
      r.phase = phase;
      expect(until(s, {}, (x) => x.foes[DWF]!.mode === "tell", 2 * HZ)).toBeGreaterThan(0);
      return r.radius;
    };
    expect(radius([C.CH1_FLAGS.relayCut], 2)).toBe(Math.floor((BR.ventRadiusMilli * 1400) / 1000));
    expect(radius(BOTH_CUT, 2)).toBe(BR.ventRadiusMilli);
    expect(radius([C.CH1_FLAGS.relayCut], 1)).toBe(BR.ventRadiusMilli);
  });

  it("sets title-unplugged only when he falls with both feeds live", () => {
    const won = (flags: readonly string[]): State => {
      const s = dockFight(flags);
      const { f, r } = stage(s, 0, -340, 0, -336, 0);
      r.armour = 0;
      r.phase = 2;
      f.hp = 10;
      const b = s.player.body;
      b.yaw = OW.aimToward(f.x - b.x, f.z - b.z);
      step(s, { heavy: true });
      step(s, {}, CT.heavyHit);
      expect(f.mode).toBe("dead");
      expect(C.hasFlag(s.flags, C.CH1_FLAGS.dockwarden)).toBe(true);
      return s;
    };
    expect(C.hasFlag(won([]).flags, C.CH1_FLAGS.title)).toBe(true);
    expect(C.hasFlag(won([C.CH1_FLAGS.relayCut]).flags, C.CH1_FLAGS.title)).toBe(false);
    expect(C.hasFlag(won([C.CH1_FLAGS.vented]).flags, C.CH1_FLAGS.title)).toBe(false);
    expect(C.hasFlag(won(BOTH_CUT).flags, C.CH1_FLAGS.title)).toBe(false);
  });
});

/* ------------------------------------------------------------------ a scripted fight, and the cost */

/** Whether (x, z) is inside a telegraph (grown by `margin`). */
function inVolume(v: C.FoeVolume, x: number, z: number, margin: number): boolean {
  switch (v.shape) {
    case "arc": {
      const d = flat(v.x, v.z, x, z);
      if (d > v.reach + RADIUS + margin) return false;
      if (d < 1) return true;
      const a = (((OW.aimToward(x - v.x, z - v.z) - v.aim) % 256) + 256) % 256;
      return (a > 128 ? 256 - a : a) <= v.cone + Math.ceil((margin / d) * 41);
    }
    case "lane": {
      const lx = v.ex - v.x;
      const lz = v.ez - v.z;
      const len = Math.max(1, Math.sqrt(lx * lx + lz * lz));
      const along = ((x - v.x) * lx + (z - v.z) * lz) / len;
      const cross = Math.abs((x - v.x) * lz - (z - v.z) * lx) / len;
      return along >= -v.halfWidth - margin && along <= len + v.halfWidth + margin && cross <= v.halfWidth + margin;
    }
    case "circles":
      return v.circles.some((c) => flat(c.x, c.z, x, z) <= c.radius + margin);
    case "circle":
      return flat(v.x, v.z, x, z) <= v.radius + margin;
  }
}

/** Somewhere to run to out of a telegraph: the nearest of 16 ways x 2.5-7 m that is outside it (+1.2 m), on the dock's floor and a clear walk, not through the boss. */
function refuge(s: State, v: C.FoeVolume, boss: C.FoeState): [number, number] | null {
  const b = s.player.body;
  const dock = C.CH1_DOCK_ARENA.area;
  let best: [number, number] | null = null;
  let bestD = 0;
  for (const r of [2500, 4000, 5500, 7000]) {
    for (let k = 0; k < 16; k += 1) {
      const [ax, az] = AIM_VECTORS[k * 16]!;
      const x = b.x + Math.round((ax * r) / 4096);
      const z = b.z + Math.round((az * r) / 4096);
      if (x < dock.minX + 1800 || x > dock.maxX - 1800 || z < dock.minZ + 1800 || z > dock.maxZ - 1800) continue;
      if (inVolume(v, x, z, 1200) || !OW.clearWalk(world, b.x, b.z, x, z)) continue;
      const d = r + (flat(x, z, boss.x, boss.z) < 3000 ? 10_000 : 0);
      if (best === null || d < bestD) {
        best = [x, z];
        bestD = d;
      }
    }
    if (best) return best;
  }
  return best;
}

/**
 * The scripted Frostwarden fighter: walks onto the dock's floor, locks on; out of every telegraph it
 * is in (to the nearest refuge, sprinting; a dodge into it when the tell is 6 ticks from live or the
 * charge is running); otherwise it punishes: lights in reach (a heavy spent on pressure late in a
 * recovery), a heavy from range while it recovers, closing in otherwise; a flask under 50 hp in an
 * opening. A pure function of the state, so the fight is the same every time.
 */
function dockFighter(s: State, t: number): Input {
  const f = s.foes[DWF]!;
  const b = s.player.body;
  const c = s.player.combat;
  const r = recordFor(s, DWF);
  if (s.encounters[DW]!.phase === "dormant") return toward(s, 0, -318 * M);
  if (f.mode === "dead") return {};
  const inp: Input = {};
  if (s.player.lock !== DWF && t % 10 === 0) inp.lock = true;
  const d = flat(f.x, f.z, b.x, b.z);
  const v = C.foeVolume(cx, s, DWF);
  const light = CR.lightReachMilli + cx.foeRules.dockwarden.hitRadiusMilli - 400;
  const heavy = CR.heavyReachMilli + cx.foeRules.dockwarden.hitRadiusMilli - 600;
  if (v && inVolume(v, b.x, b.z, 700)) {
    const safe = refuge(s, v, f);
    if (c.action === "idle" && c.stamina >= CR.dodgeCost && ((f.mode === "tell" && f.timer === 6) || (f.mode === "active" && r.move === "charge"))) {
      const go = safe ? toward(s, safe[0], safe[1]) : {};
      return { ...inp, dodge: true, moveX: go.moveX ?? 0, moveZ: go.moveZ ?? 0 };
    }
    return safe ? { ...inp, ...toward(s, safe[0], safe[1], true) } : inp;
  }
  if (s.player.hp < 50 && s.inventory.flasks > 0 && c.action === "idle" && (f.mode === "recover" || f.mode === "transition" || (f.mode === "chase" && d > 7000))) return { flask: true };
  if (f.mode === "transition") return d < 8000 ? { ...inp, ...toward(s, b.x + (b.x - f.x), b.z + (b.z - f.z)) } : inp;
  if (f.mode !== "recover" && f.mode !== "chase" && !(f.mode === "tell" && f.timer > 40)) return inp;
  if (d <= light) {
    if (c.pressure >= 1000 && c.stamina >= CR.heavyCost + CR.dodgeCost && f.mode === "recover" && f.timer > 32) return { ...inp, heavy: true };
    return c.stamina >= CR.lightCost + CR.dodgeCost ? { ...inp, attack: true } : inp;
  }
  if (d <= heavy && c.stamina >= CR.heavyCost + CR.dodgeCost + 10_000 && f.mode === "recover" && f.timer > 32) return { ...inp, heavy: true };
  return f.mode === "recover" || f.mode === "chase" ? { ...inp, ...toward(s, f.x, f.z, d > 6000) } : inp;
}

function scriptedDockFight(): { s: State; log: string[] } {
  const s = C.createWorldState(W, { x: 0, z: -292 * M, yaw: OW.aimToward(0, -1) });
  // The feeds cut first (the relay at the mast, the pipeline at the Pump Station).
  for (const fl of BOTH_CUT) C.setFlag(s.flags, fl);
  const log: string[] = [];
  for (let t = 0; t < 180 * HZ && !s.player.dead && s.foes[DWF]!.mode !== "dead"; t += 1) {
    C.stepWorld(W, s, input(dockFighter(s, t)));
    for (const e of s.events) if (!["land", "lock", "unlock", "lock-none", "attack", "strike", "stamina-low"].includes(e.kind)) log.push(`${s.tick}:${e.kind}:${e.index}${e.text ? `:${e.text}` : ""}${e.amount !== undefined ? `:${e.amount}` : ""}`);
  }
  return { s, log };
}

describe("bosses: a scripted Frostwarden fight and the cost", () => {
  it("is won by dodging its tells and punishing its recoveries, the same way twice (pinned)", () => {
    const one = scriptedDockFight();
    const two = scriptedDockFight();
    expect(two.log).toEqual(one.log);
    expect(C.stateHash(two.s)).toBe(C.stateHash(one.s));
    const s = one.s;
    const f = s.foes[DWF]!;
    const count = (k: string): number => one.log.filter((x) => x.includes(`:${k}:`)).length;
    console.info(
      `Frostwarden: won in ${(s.tick / HZ).toFixed(1)} s, ${count("foe-hit")} hits, ${count("boss-move")} moves, ${count("perfect-dodge")} perfect dodges, hurt ${count("player-hurt")} times, ` +
        `hp ${s.player.hp}, flasks ${s.inventory.flasks}; hash ${C.stateHash(s)}`,
    );
    expect(s.player.dead).toBe(false);
    expect(f.mode).toBe("dead");
    expect(count("boss-phase")).toBe(1);
    expect(count("boss-defeated")).toBe(1);
    expect(count("seal-close")).toBe(1);
    expect(count("seal-open")).toBe(1);
    // Every move of the cycle came, and the phase-2 follow-up.
    for (const m of ["sweep", "charge", "vents"]) expect(one.log.some((x) => x.includes(`:boss-move:${DWF}:${m}`))).toBe(true);
    expect(recordFor(s, DWF).phase).toBe(2);
    expect(C.hasFlag(s.flags, C.CH1_FLAGS.dockwarden)).toBe(true);
    expect(C.hasFlag(s.flags, C.CH1_FLAGS.title)).toBe(false);
    // Change only on purpose (the bosses' rules, the dock, the combat, the sim).
    expect(C.stateHash(s)).toBe("f97549bf");
  });
});
