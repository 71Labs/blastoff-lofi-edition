/**
 * Chapter 1, headless: the scripted player the whole-chapter runs share (the main chain
 * in test/campaign-quests.test.ts, the 100% run in test/campaign-complete.test.ts). Teleports
 * between beats; every objective done the way a player does it: walking, climbing, driving,
 * talking, fighting by a pure function of the state.
 */
import { expect } from "vitest";
import { AIM_VECTORS, campaign as C, openWorld as OW } from "../src";

export const M = 1000;
export const W = C.buildChapter1();
export const world = W.world;
export const T = W.traversal;
export const E = W.encounters;
export const O = W.objects;
export const HZ = world.rules.tickHz;
export const STICK = world.rules.stickMax;
export const RADIUS = world.rules.bodyRadiusMilli;
export const cx = C.combatCtxOf(W);
export const sc = C.storyCtxOf(W)!;
export const S = W.story!;
export const CR = cx.rules;
export const Q = C.CH1_QUEST_IDS;
export const MIN = C.DIALOGUE_RULES_V1.minTicks;

export type State = C.CampaignWorldState;
export type Input = Partial<C.WorldInput>;
export const input = (i: Input = {}): C.WorldInput => ({ ...C.NO_INPUT, ...i });
export const flat = (ax: number, az: number, bx: number, bz: number): number => Math.sqrt((ax - bx) * (ax - bx) + (az - bz) * (az - bz));
export const toward = (s: State, x: number, z: number, sprint = false): Input => {
  const [moveX, moveZ] = OW.stickVelocity(x - s.player.body.x, z - s.player.body.z, 1000, 1000);
  return { moveX, moveZ, sprint };
};
export const byId = <X extends { id: string }>(list: readonly X[], id: string): X => {
  const x = list.find((e) => e.id === id);
  if (!x) throw new Error(`no ${id}`);
  return x;
};
export const encounter = (id: string): number => E.defs.findIndex((d) => d.id === id);
export const foesOf = (e: number): number[] => Array.from({ length: E.count[e]! }, (_, k) => E.first[e]! + k);
export const npc = (id: string): number => sc.npcIndex[id]!;
export const questOf = (s: State, id: string): C.QuestState => s.story.quests[sc.questIndex[id]!]!;

/* ------------------------------------------------------------------ the whole chapter, headless */

export interface Run {
  s: State;
  log: string[];
  legs: [string, number][];
  saves: number;
}

export const quiet = new Set(["land", "lock", "unlock", "lock-none", "attack", "strike", "stamina-low", "dialogue-line", "foe-hit"]);

export function record(r: Run): void {
  for (const e of r.s.events) if (!quiet.has(e.kind)) r.log.push(`${r.s.tick}:${e.kind}:${e.index}${e.id ? `:${e.id}` : ""}${e.text ? `:${e.text}` : ""}${e.amount !== undefined ? `:${e.amount}` : ""}`);
}

export function run(r: Run, i: Input | ((s: State, t: number) => Input) = {}, n = 1): void {
  for (let k = 0; k < n; k += 1) {
    C.stepWorld(W, r.s, input(typeof i === "function" ? i(r.s, k) : i));
    record(r);
  }
}

export function leg(r: Run, name: string, i: Input | ((s: State, t: number) => Input), done: (s: State) => boolean, limit: number): void {
  for (let t = 0; t < limit; t += 1) {
    C.stepWorld(W, r.s, input(typeof i === "function" ? i(r.s, t) : i));
    record(r);
    if (done(r.s)) {
      r.legs.push([name, t + 1]);
      return;
    }
  }
  throw new Error(`leg ${name} never finished: player ${JSON.stringify(r.s.player.body)} mode ${r.s.player.mode} hp ${r.s.player.hp}`);
}

export const walkTo = (r: Run, name: string, x: number, z: number, d = 300, limit = 30 * HZ, sprint = true): void =>
  leg(r, name, (s) => toward(s, x, z, sprint && flat(s.player.body.x, s.player.body.z, x, z) > 6000), (s) => flat(s.player.body.x, s.player.body.z, x, z) <= d, limit);

/** Teleports the player (once its kit is idle) on its feet at (x, z) facing (fx, fz): between beats. */
export function place(r: Run, x: number, z: number, fx: number, fz: number): void {
  leg(r, "settle", {}, (s) => s.player.combat.action === "idle", 3 * HZ);
  C.placePlayer(world, r.s, x, z, OW.aimToward(fx - x, fz - z));
  C.syncWorld(W, r.s);
  run(r);
}

/** Talks to talk point `id` (from in front of it, or walking up to it from where the player is), reading every line and picking `picks` in order. */
export function talk(r: Run, id: string, picks: number[] = [], walk = false): void {
  const i = npc(id);
  const n = r.s.story.npcs[i]!;
  leg(r, `settle before ${id}`, {}, (s) => s.player.combat.action === "idle", 3 * HZ);
  if (!walk) {
    const [ax, az] = AIM_VECTORS[n.yaw]!;
    place(r, n.x + Math.round((ax * 1300) / 4096), n.z + Math.round((az * 1300) / 4096), n.x, n.z);
  }
  leg(r, `face ${id}`, (s) => toward(s, n.x, n.z), (s) => s.story.talk === i, 3 * HZ);
  run(r, { interact: true });
  if (S.npcs[i]!.use) return;
  expect(r.s.dialogue, id).not.toBeNull();
  let p = 0;
  leg(r, `talk ${id}`, (s, t) => (s.dialogue!.ticks < MIN + 2 ? {} : s.dialogue!.choices.length > 0 ? { choose: picks[p++] ?? 0 } : { interact: t % 2 === 0 }), (s) => s.dialogue === null, 120 * HZ);
}

export const face = (l: C.TraversalLadder): [number, number] => (l.facing === 0 ? [0, 1] : l.facing === 1 ? [1, 0] : l.facing === 2 ? [0, -1] : [-1, 0]);

/** Climbs ladder `id` from 0.9 m out from its face, the stick into it, until it steps off the top. */
export function climb(r: Run, id: string): void {
  const l = byId(T.ladders, id);
  const [nx, nz] = face(l);
  walkTo(r, `to ${id}`, l.x + nx * 900, l.z + nz * 900, 250, 20 * HZ);
  leg(r, `onto ${id}`, { moveX: -nx * STICK, moveZ: -nz * STICK }, (s) => s.player.mode === "ladder", 60);
  leg(r, `up ${id}`, { moveX: -nx * STICK, moveZ: -nz * STICK }, (s) => s.player.mode !== "ladder", 20 * HZ);
}

/** Climbs down ladder `id`: Interact at its head, the stick away from its face, to its foot. */
export function descend(r: Run, id: string): void {
  const l = byId(T.ladders, id);
  const [nx, nz] = face(l);
  walkTo(r, `to ${id} top`, l.topX, l.topZ, 250, 10 * HZ);
  run(r, { interact: true });
  expect(r.s.player.mode).toBe("ladder");
  leg(r, `down ${id}`, { moveX: nx * STICK, moveZ: nz * STICK }, (s) => s.player.mode !== "ladder", 20 * HZ);
}

/**
 * Lights (and rests at) beacon `id`, then saves there and plays on from the save: snapshot, JSON,
 * restore (the persistent hash the same).
 */
export function beaconAndSave(r: Run, id: string): void {
  const b = byId(O.beacons, id);
  place(r, b.spot.x, b.spot.z, b.at.x, b.at.z);
  run(r, { interact: true });
  run(r, {}, 2);
  expect(r.s.respawn).toBe(O.beacons.indexOf(b));
  const json = JSON.stringify(C.snapshot(W, r.s));
  const back = C.restore(W, json);
  expect(C.persistentHash(W, back), id).toBe(C.persistentHash(W, r.s));
  r.s = back;
  r.saves += 1;
  r.log.push(`${r.s.tick}:saved:${id}:${json.length}`);
}

/** Holds Interact on interactable `id` (a valve, a held lever, a lever) facing it from (x, z), until `flag` is set. */
export function useAt(r: Run, id: string, x: number, z: number, flag: string, walk = false): void {
  const it = byId(O.interactables, id);
  if (walk) walkTo(r, `to ${id}`, x, z, 200, 10 * HZ);
  else place(r, x, z, it.pos.x, it.pos.z);
  leg(r, `face ${id}`, (s) => toward(s, it.pos.x, it.pos.z), (s) => s.focus === O.interactables.indexOf(it) && s.story.talk < 0, 2 * HZ);
  run(r, { interact: true });
  leg(r, `hold ${id}`, {}, (s) => C.hasFlag(s.flags, flag), 4 * HZ);
}

/** The angle (radians, + to the right) from a vehicle's heading to (tx, tz). */
export function bearing(v: C.VehicleState, tx: number, tz: number): number {
  const [hx, hz] = OW.headingVector(v.heading);
  return Math.atan2(hx * (tz - v.z) - hz * (tx - v.x), hx * (tx - v.x) + hz * (tz - v.z));
}

/** Gets into vehicle `id` (walking up to it), drives road `roadId` looking ahead to its sample `to`, brakes and gets out. */
export function drive(r: Run, id: string, roadId: string, to: number): void {
  const vi = r.s.vehicles.findIndex((v) => v.id === id);
  const v = r.s.vehicles[vi]!;
  const [lx, lz] = OW.headingVector(v.heading + 1024);
  const tx = v.x + Math.round((lx * 2200) / 4096);
  const tz = v.z + Math.round((lz * 2200) / 4096);
  leg(r, `to ${id}`, (s) => toward(s, tx, tz, true), (s) => C.vehicleInReach(W, s) === vi, 30 * HZ);
  run(r, { interact: true });
  expect(r.s.player.mode).toBe("drive");
  const road = byId(W.roads, roadId);
  let near = 0;
  leg(
    r,
    `drive ${roadId}`,
    (s) => {
      const car = s.vehicles[vi]!;
      for (let k = near; k <= Math.min(to, near + 6); k += 1) if (flat(road.xs[k]!, road.zs[k]!, car.x, car.z) < flat(road.xs[near]!, road.zs[near]!, car.x, car.z)) near = k;
      let k = near;
      let along = 0;
      const look = Math.max(10 * M, (Math.abs(car.speed) * 6) / 10);
      while (k < to && along < look) {
        along += flat(road.xs[k + 1]!, road.zs[k + 1]!, road.xs[k]!, road.zs[k]!);
        k += 1;
      }
      return { moveZ: STICK, moveX: Math.max(-STICK, Math.min(STICK, Math.round((bearing(car, road.xs[k]!, road.zs[k]!) / 0.35) * STICK))) };
    },
    (s) => flat(road.xs[to]!, road.zs[to]!, s.vehicles[vi]!.x, s.vehicles[vi]!.z) < 8 * M,
    60 * HZ,
  );
  leg(r, "brake", { moveZ: -STICK }, (s) => s.vehicles[vi]!.speed <= 0, 10 * HZ);
  run(r, { interact: true });
  run(r, {}, 10);
}

/* ---------------------------------------------------------------- the fighters */

export function inVolume(v: C.FoeVolume, x: number, z: number, margin: number): boolean {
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

export const gap = (a: number, b: number): number => {
  const d = (((a - b) % 256) + 256) % 256;
  return d > 128 ? 256 - d : d;
};

/** The nearest of 16 ways x 2.5-7 m out of every volume (+1.2 m) on a clear walk, away from the foes (bounded by `box`, if given). */
export function refuge(s: State, vs: C.FoeVolume[], foes: number[], box?: { minX: number; maxX: number; minZ: number; maxZ: number }): [number, number] | null {
  const b = s.player.body;
  for (const r of [2500, 4000, 5500, 7000]) {
    let best: [number, number] | null = null;
    let bestD = 0;
    for (let k = 0; k < 16; k += 1) {
      const [ax, az] = AIM_VECTORS[k * 16]!;
      const x = b.x + Math.round((ax * r) / 4096);
      const z = b.z + Math.round((az * r) / 4096);
      if (box && (x < box.minX + 1800 || x > box.maxX - 1800 || z < box.minZ + 1800 || z > box.maxZ - 1800)) continue;
      if (vs.some((v) => inVolume(v, x, z, 1200)) || !OW.clearWalk(world, b.x, b.z, x, z)) continue;
      let d = r;
      for (const i of foes) if (flat(s.foes[i]!.x, s.foes[i]!.z, x, z) < 3000) d += 10_000;
      if (best === null || d < bestD) {
        best = [x, z];
        bestD = d;
      }
    }
    if (best) return best;
  }
  return null;
}

/**
 * A camp fighter (a pure function of the state, like the combat tests'): out of every telegraph it
 * is in (a dodge into a refuge as it lands), Rally into a drone's bolt, a flask when low in a lull;
 * the target a dipped drone, else the nearest sentry, else a Bulwark (a heavy into its guard,
 * lights once it's broken or from behind); waits under a hovering drone; closes in otherwise.
 */
export function campFighter(s: State, camps: number[], t: number): Input {
  const b = s.player.body;
  const c = s.player.combat;
  const PR = C.playerCombatCtxOf(W, s).rules;
  const live = camps.flatMap(foesOf).filter((i) => s.foes[i]!.mode !== "dead" && s.foes[i]!.hp > 0);
  if (live.length === 0) return {};
  const vs: C.FoeVolume[] = [];
  let soon = false;
  for (const i of live) {
    const f = s.foes[i]!;
    const v = C.foeVolume(cx, s, i);
    if (!v || !inVolume(v, b.x, b.z, 700)) continue;
    vs.push(v);
    if ((f.mode === "tell" && f.timer <= 7) || f.mode === "active") soon = true;
  }
  if (c.action === "idle" && c.rallyCd === 0 && live.some((i) => s.foes[i]!.kind === "drone" && s.foes[i]!.mode === "tell" && s.foes[i]!.timer < 30 && flat(s.foes[i]!.boltX, s.foes[i]!.boltZ, b.x, b.z) < 2500)) return { skill: true };
  if (vs.length > 0) {
    const safe = refuge(s, vs, live);
    if (soon && c.action === "idle" && c.stamina >= PR.dodgeCost && c.shield === 0) {
      const go = safe ? toward(s, safe[0], safe[1]) : {};
      return { dodge: true, moveX: go.moveX ?? 0, moveZ: go.moveZ ?? 0 };
    }
    if (safe) return toward(s, safe[0], safe[1], true);
  }
  const busy = live.some((i) => flat(s.foes[i]!.x, s.foes[i]!.z, b.x, b.z) < 5000 && ["tell", "active", "chase"].includes(s.foes[i]!.mode));
  if (s.player.hp < 55 && s.inventory.flasks > 0 && c.action === "idle" && !busy) return { flask: true };
  const score = (i: number): number => {
    const f = s.foes[i]!;
    const d = flat(f.x, f.z, b.x, b.z);
    if (f.kind === "drone") return f.mode === "recover" ? d - 30_000 : d + 60_000;
    return f.kind === "crusher" ? d + 20_000 : d;
  };
  let target = live[0]!;
  for (const i of live) if (score(i) < score(target)) target = i;
  const f = s.foes[target]!;
  const inp: Input = {};
  if (s.player.lock !== target && t % 10 === 0 && (f.kind !== "drone" || f.mode === "recover")) inp.lock = true;
  const d = flat(f.x, f.z, b.x, b.z);
  const light = PR.lightReachMilli + cx.foeRules[f.kind].hitRadiusMilli - 400;
  if (f.kind === "drone" && f.mode !== "recover") return d > 3000 ? { ...inp, ...toward(s, f.x, f.z) } : inp;
  if (c.action !== "idle") return inp;
  if (d > light) return { ...inp, ...toward(s, f.x, f.z, d > 6000) };
  if (f.kind === "crusher") {
    const broken = (s.bosses.find((x) => x.foe === target)?.guard ?? 0) > 0;
    const behind = gap(OW.aimToward(b.x - f.x, b.z - f.z), f.yaw) > 70;
    if (!broken && !behind) return c.stamina >= PR.heavyCost + PR.dodgeCost ? { ...inp, heavy: true } : inp;
  }
  return c.stamina >= PR.lightCost + PR.dodgeCost ? { ...inp, attack: true } : inp;
}

/** Fights camps until they are cleared, from `from`; a death respawns at the last beacon and goes again. */
export function fight(r: Run, name: string, camps: string[], from: { x: number; z: number }, limit = 240 * HZ): void {
  const es = camps.map(encounter);
  place(r, from.x, from.z, E.defs[es[0]!]!.x, E.defs[es[0]!]!.z);
  let deaths = 0;
  let t = 0;
  for (; t < limit && !es.every((e) => r.s.encounters[e]!.phase === "cleared"); t += 1) {
    if (r.s.player.dead) {
      deaths += 1;
      C.respawnAtBeacon(W, r.s);
      record(r);
      place(r, from.x, from.z, E.defs[es[0]!]!.x, E.defs[es[0]!]!.z);
      continue;
    }
    C.stepWorld(W, r.s, input(campFighter(r.s, es, t)));
    record(r);
  }
  r.legs.push([name, t], [`${name} deaths`, deaths]);
  expect(es.map((e) => r.s.encounters[e]!.phase), name).toEqual(es.map(() => "cleared"));
}

export const DW = encounter(C.CH1_DOCKWARDEN_ENCOUNTER);
export const DWF = E.first[DW]!;

/** test/campaign-bosses.test.ts's Frostwarden fighter, reading the player's (upgraded) rules. */
export function dockFighter(s: State, t: number): Input {
  const f = s.foes[DWF]!;
  const b = s.player.body;
  const c = s.player.combat;
  const r = s.bosses.find((x) => x.foe === DWF)!;
  const PR = C.playerCombatCtxOf(W, s).rules;
  if (s.encounters[DW]!.phase === "dormant") return toward(s, 0, -318 * M);
  if (f.mode === "dead") return {};
  const inp: Input = {};
  if (s.player.lock !== DWF && t % 10 === 0) inp.lock = true;
  const d = flat(f.x, f.z, b.x, b.z);
  const v = C.foeVolume(cx, s, DWF);
  const light = PR.lightReachMilli + cx.foeRules.dockwarden.hitRadiusMilli - 400;
  const heavy = PR.heavyReachMilli + cx.foeRules.dockwarden.hitRadiusMilli - 600;
  if (v && inVolume(v, b.x, b.z, 700)) {
    const safe = refuge(s, [v], [DWF], C.CH1_DOCK_ARENA.area);
    if (c.action === "idle" && c.stamina >= PR.dodgeCost && ((f.mode === "tell" && f.timer === 6) || (f.mode === "active" && r.move === "charge"))) {
      const go = safe ? toward(s, safe[0], safe[1]) : {};
      return { ...inp, dodge: true, moveX: go.moveX ?? 0, moveZ: go.moveZ ?? 0 };
    }
    return safe ? { ...inp, ...toward(s, safe[0], safe[1], true) } : inp;
  }
  if (s.player.hp < 50 && s.inventory.flasks > 0 && c.action === "idle" && (f.mode === "recover" || f.mode === "transition" || (f.mode === "chase" && d > 7000))) return { flask: true };
  if (f.mode === "transition") return d < 8000 ? { ...inp, ...toward(s, b.x + (b.x - f.x), b.z + (b.z - f.z)) } : inp;
  if (f.mode !== "recover" && f.mode !== "chase" && !(f.mode === "tell" && f.timer > 40)) return inp;
  if (d <= light) {
    if (c.pressure >= 1000 && c.stamina >= PR.heavyCost + PR.dodgeCost && f.mode === "recover" && f.timer > 32) return { ...inp, heavy: true };
    return c.stamina >= PR.lightCost + PR.dodgeCost ? { ...inp, attack: true } : inp;
  }
  if (d <= heavy && c.stamina >= PR.heavyCost + PR.dodgeCost + 10_000 && f.mode === "recover" && f.timer > 32) return { ...inp, heavy: true };
  return f.mode === "recover" || f.mode === "chase" ? { ...inp, ...toward(s, f.x, f.z, d > 6000) } : inp;
}

export function dockFight(r: Run): void {
  place(r, 0, -292 * M, 0, -330 * M);
  let deaths = 0;
  let t = 0;
  for (; t < 300 * HZ && r.s.foes[DWF]!.mode !== "dead"; t += 1) {
    if (r.s.player.dead) {
      deaths += 1;
      C.respawnAtBeacon(W, r.s);
      record(r);
      place(r, 0, -292 * M, 0, -330 * M);
      continue;
    }
    C.stepWorld(W, r.s, input(dockFighter(r.s, t)));
    record(r);
  }
  r.legs.push(["dockwarden", t], ["dockwarden deaths", deaths]);
  expect(r.s.foes[DWF]!.mode).toBe("dead");
}

/**
 * The main chain, start to finish (teleporting between beats; every objective done the way a
 * player does it):
 *
 *   1  the pod's staff and Pema's call; the lifeguard tower's ladder; the boardwalk camp; Drift
 *   2  the sports car up the Coast Road, straight through the roadblock; Juniper
 *   3  Signal Hill's beacon (saved there); the mast's lift and ladder; Pema (cut the feed); the top
 *      ladder and the held relay lever; back down; round the ring to the zipline, down to the
 *      Crew Quarters
 *   4  Boulder; the workbench (the staff's first tier and stamina bought)
 *   5  the Pump Station's beacon (saved); its camp and Bulwark; the three valves
 *   6  Pema inside the Blast Gate; the east lookout's ladder and the floodlight lever; the pad onto
 *      the east wall; the Blast Gate's beacon (saved)
 *   7  the Frostwarden (both feeds cut)
 *   8  the gantry's lift to its top; the beacon restored and Tashi's message: chapter complete
 */
export function mainChain(): Run {
  const r: Run = { s: C.createWorldState(W), log: [], legs: [], saves: 0 };
  // 1. A broken arrival.
  talk(r, "pod");
  climb(r, "climb-crash-beach:lifeguard-2");
  fight(r, "boardwalk", ["crash-beach-boardwalk"], { x: 330 * M, z: 357 * M });
  talk(r, "drift");
  // 2. Wheels.
  drive(r, "car-crash-beach-1", "coast-road", 44);
  talk(r, "juniper");
  // 3. A signal in the wreckage.
  beaconAndSave(r, "beacon-signal-hill");
  const lift = byId(T.lifts, "lift-relay-mast");
  const li = T.lifts.indexOf(lift);
  const ladder = byId(T.ladders, "ladder-mast-ring-2");
  const car = C.areaCentre(lift.area);
  walkTo(r, "to the lift", car.x, car.z, 200);
  leg(r, "onto the car", {}, (s) => s.player.mode === "lift", 10);
  run(r, { interact: true });
  leg(r, "up the lift", {}, (s) => s.lifts[li]!.pos === lift.travel, 10 * HZ);
  walkTo(r, "off the car", car.x, ladder.z + 5000);
  walkTo(r, "east on the ring", ladder.x + 3700, ladder.z + 5000);
  walkTo(r, "round to the north", ladder.x + 3700, ladder.z - 1200);
  climb(r, "ladder-mast-ring-2");
  talk(r, "pema", [0], true);
  // Along the north strip to its west end, then the west strip (the inner corner is open to the ring below).
  walkTo(r, "ring north-west", -250_100, -12_900, 250, 10 * HZ, false);
  climb(r, "ladder-mast-top");
  const relay = byId(O.interactables, "lever-relay-feed");
  useAt(r, "lever-relay-feed", relay.pos.x - 800, relay.pos.z, C.CH1_FLAGS.relayCut, true);
  descend(r, "ladder-mast-top");
  const line = byId(T.ziplines, "zip-signal-crew");
  walkTo(r, "ring north-west again", -249_900, -12_900, 250, 10 * HZ, false);
  walkTo(r, "ring north-east", -242_200, -13_200, 250, 10 * HZ, false);
  walkTo(r, "onto the crew line", line.a.x, line.a.z, 300, 10 * HZ, false);
  run(r, { interact: true });
  expect(r.s.player.mode).toBe("zipline");
  leg(r, "down the line", {}, (s) => s.player.mode !== "zipline", 40 * HZ);
  run(r, {}, 30);
  // 4. Safehouse.
  talk(r, "boulder");
  talk(r, "workbench");
  r.s.events = [];
  for (const u of ["staff", "stamina"] as const) expect(C.buyUpgrade(S.upgrades, r.s, u, CR), u).toBe(true);
  record(r);
  // 5. Pressure.
  beaconAndSave(r, "beacon-pump-station");
  fight(r, "pump camp", ["pump-station-camp"], { x: -146 * M, z: -207 * M });
  useAt(r, "valve-pump-1", -163_600, -185_000, C.CH1_FLAGS.valve1);
  useAt(r, "valve-pump-2", -170_000, -211_100, C.CH1_FLAGS.valve2);
  useAt(r, "valve-pump-3", -170_000, -234_900, C.CH1_FLAGS.valve3);
  // 6. Lights at the gate.
  talk(r, "pema");
  const look = byId(T.ladders, "climb-launch-plaza:lookout-2");
  place(r, look.x, look.z + 2500, look.x, look.z);
  climb(r, "climb-launch-plaza:lookout-2");
  const flood = byId(O.interactables, "lever-floodlights");
  useAt(r, "lever-floodlights", flood.pos.x, flood.pos.z + 800, C.CH1_FLAGS.floodlights, true);
  const pad = byId(T.pads, "pad-blast-gate");
  place(r, pad.x, pad.z - 4000, pad.x, pad.z);
  leg(r, "onto the wall pad", (s) => toward(s, pad.x, pad.z), (s) => s.events.some((e) => e.kind === "pad-launch"), 10 * HZ);
  leg(r, "the pad's flight", {}, (s) => s.player.mode === "ground", 5 * HZ);
  run(r, {}, 5);
  beaconAndSave(r, "beacon-blast-gate");
  // 7. The Frostwarden.
  dockFight(r);
  run(r, {}, 30);
  // 8. The Silent Beacon.
  const glift = byId(T.lifts, "lift-gantry");
  const gli = T.lifts.indexOf(glift);
  const gcar = C.areaCentre(glift.area);
  place(r, gcar.x, gcar.z + 5000, gcar.x, gcar.z);
  walkTo(r, "to the gantry lift", gcar.x, gcar.z, 200, 10 * HZ);
  leg(r, "onto the gantry car", {}, (s) => s.player.mode === "lift", 30);
  leg(r, "up the gantry", {}, (s) => s.lifts[gli]!.pos === glift.travel, 30 * HZ);
  walkTo(r, "onto the gantry top", gcar.x, gcar.z - 4000, 250, 10 * HZ, false);
  run(r, {}, 2);
  talk(r, "tashi", [], true);
  run(r, {}, 2);
  return r;
}

