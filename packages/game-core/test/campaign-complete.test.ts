/**
 * Chapter 1 to 100%, headless: the main chain (test/campaign-run.ts mainChain), then
 * everything else the way a player does it, teleporting only between activities: every crew
 * member's side quest taken on and reported, every camp, outpost and boss fought by the scripted
 * fighter (a death respawns at the last beacon and goes again), every crew flag raised, every
 * beacon lit, every cache, fragment and log taken, Nima's course run under par and Juniper's three
 * driven for gold by the scripted driver, every fish species caught by the scripted angler, and
 * the Undercroft's route (the barrels, the line, the valve, a swim, the ladders, the ledge, the
 * lift, the tin, the log, the hatch). It ends at 100% and saves; it plays the same twice, pinned.
 */
import { describe, expect, it } from "vitest";
import { AIM_VECTORS, campaign as C, openWorld as OW } from "../src";
import {
  HZ,
  M,
  O,
  Q,
  S,
  STICK,
  T,
  W,
  type Run,
  type State,
  beaconAndSave,
  bearing,
  byId,
  climb,
  encounter,
  fight,
  flat,
  leg,
  mainChain,
  place,
  questOf,
  record,
  run,
  talk,
  toward,
  walkTo,
  world,
} from "./campaign-run";

const VR = C.CAMPAIGN_VEHICLE_RULES;
const F = W.fishing!;
const U = C.CH1_UNDERCROFT;
const UF = C.CH1_UNDERCROFT_FLAGS;
const UI = C.CH1_UNDERCROFT_IDS;
const TI = C.CH1_TRIAL_IDS;
const itIndex = (id: string): number => O.interactables.findIndex((x) => x.id === id);

/** A spot within 8 m of (x, z) mm where a body stands on land (spiralling out a metre at a time). */
function landNear(x: number, z: number): { x: number; z: number } {
  for (let r = 0; r <= 8; r += 1) {
    for (let k = 0; k < Math.max(1, r * 8); k += 1) {
      const [ax, az] = AIM_VECTORS[Math.floor((k * 256) / Math.max(1, r * 8))]!;
      const px = x + Math.round((ax * r * M) / 4096);
      const pz = z + Math.round((az * r * M) / 4096);
      if (OW.groundFooting(world, px, pz) === OW.FOOTING.land && !OW.blocked(world.colliders, px, pz, 500, OW.standY(world, px, pz), OW.standY(world, px, pz) + 1800)) return { x: px, z: pz };
    }
  }
  throw new Error(`no land near (${x}, ${z})`);
}

/** Teleports the player on its feet at (x, z) on floor y (a deck, a top), facing (fx, fz). */
function placeOn(r: Run, x: number, z: number, y: number, fx: number, fz: number): void {
  leg(r, "settle", {}, (s) => s.player.combat.action === "idle", 3 * HZ);
  C.placePlayer(world, r.s, x, z, OW.aimToward(fx - x, fz - z));
  Object.assign(r.s.player.body, { y, vy: 0, mode: "land" });
  r.s.player.mode = "ground";
  r.s.player.modeData = { kind: "none" };
  C.syncWorld(W, r.s);
  run(r);
}

/** Uses interactable `id` from 0.9 m in front of it (on its floor), holding Interact until it's spent or its flag set. */
function take(r: Run, id: string, done: (s: State) => boolean = (s) => s.props.used[itIndex(id)] === 1): void {
  const i = itIndex(id);
  const it = O.interactables[i]!;
  let at: { x: number; z: number; deck: boolean } | null = null;
  for (const [dx, dz] of [
    [0, 900],
    [900, 0],
    [0, -900],
    [-900, 0],
  ] as const) {
    const x = it.pos.x + dx;
    const z = it.pos.z + dz;
    if (OW.blocked(world.colliders, x, z, 349, it.pos.y, it.pos.y + 1800)) continue;
    const p = OW.platformAt(world.colliders, x, z, it.pos.y, 0);
    const onDeck = p >= 0 && OW.platformTop(world.colliders, p) === it.pos.y;
    const onTop = OW.groundUnder(world, x, z, it.pos.y + 450) === it.pos.y && OW.standY(world, x, z) < it.pos.y;
    const onGround = OW.groundFooting(world, x, z) !== OW.FOOTING.none && Math.abs(OW.standY(world, x, z) - it.pos.y) <= 450;
    if (onDeck || onTop || onGround) {
      at = { x, z, deck: onDeck || onTop };
      break;
    }
  }
  if (!at) throw new Error(`nowhere to stand at ${id}`);
  if (at.deck) placeOn(r, at.x, at.z, it.pos.y, it.pos.x, it.pos.z);
  else place(r, at.x, at.z, it.pos.x, it.pos.z);
  leg(r, `face ${id}`, (s) => toward(s, it.pos.x, it.pos.z), (s) => s.focus === i && s.story.talk < 0, 2 * HZ);
  run(r, { interact: true, interactHeld: true });
  leg(r, `use ${id}`, { interactHeld: true }, (s) => s.hold.target < 0 && done(s), 6 * HZ);
}

/** Every crew flag's outpost is cleared before it is raised. */
function fightOutpost(r: Run, id: string, from: { x: number; z: number }): void {
  fight(r, id, [id], from);
}

/* ------------------------------------------------------------------ Nima's course */

function nineLives(r: Run): void {
  const course = byId(W.trials, TI.nineLives);
  const k = W.trials.indexOf(course);
  place(r, course.start.x, course.start.z, course.start.x, course.start.z - M);
  run(r, { interact: true });
  expect(r.s.trial).toMatchObject({ id: k, active: true });
  const mm = (v: number): number => Math.round(v * M);
  const walk = (name: string, x: number, z: number, d = 400, sprint = true): void => walkTo(r, name, mm(x), mm(z), d, 30 * HZ, sprint);
  const onGround = (s: State): boolean => s.player.mode === "ground";
  const launched = (s: State): boolean => s.events.some((e) => e.kind === "pad-launch");
  const padN = byId(T.pads, "pad-containers-2");
  const padW = byId(T.pads, "pad-containers-1");
  const ledge = byId(T.ledges, "ledge-containers-2");
  const ladder = byId(T.ladders, "ladder-crane");
  const line = byId(T.ziplines, "zip-crane-beach");
  walk("west of the stacks", 68, 244);
  leg(r, "onto the north pad", (s) => toward(s, padN.x, padN.z, true), launched, 20 * HZ);
  leg(r, "its flight", {}, (s) => onGround(s) && s.trial.next >= 2, 5 * HZ);
  walk("off the stack", 75.5, 222);
  leg(r, "down", {}, onGround, 3 * HZ);
  walk("down the lane", 66, 192);
  walk("by the edge", 73.8, 188, 300, false);
  leg(r, "hang", { moveZ: -STICK }, (s) => s.player.mode === "ledge", 3 * HZ);
  leg(r, "shimmy", { moveX: STICK }, (s) => s.player.modeData.kind === "ledge" && s.player.modeData.t >= mm(6), 10 * HZ);
  leg(r, "climb up", { moveZ: -STICK }, onGround, 3 * HZ);
  walk("off the top", ledge.ax / M + 6, 189);
  leg(r, "down again", {}, onGround, 3 * HZ);
  walk("toward the west pad", 60, 190);
  leg(r, "onto the west pad", (s) => toward(s, padW.x, padW.z, true), launched, 20 * HZ);
  leg(r, "its flight", {}, (s) => onGround(s) && s.trial.next >= 6, 5 * HZ);
  walk("off the west stack", 49.5, 194);
  leg(r, "down to the lane", {}, onGround, 3 * HZ);
  walk("up the lane", 56, 245);
  walk("round the shed", 88, 262);
  walk("to the ladder", ladder.x / M, ladder.z / M + 1, 300, false);
  leg(r, "onto the ladder", { moveZ: -STICK }, (s) => s.player.mode === "ladder", 2 * HZ);
  leg(r, "up the ladder", { moveZ: -STICK, sprint: true }, (s) => s.player.mode !== "ladder", 30 * HZ);
  walk("to the zipline", line.a.x / M, line.a.z / M, 300, false);
  run(r, { interact: true });
  expect(r.s.player.mode).toBe("zipline");
  leg(r, "down the zipline", {}, (s) => s.player.mode !== "zipline", 40 * HZ);
  run(r, {}, 2);
  expect(r.s.trial.active).toBe(false);
  expect(C.trialBest(r.s, k)).toBeLessThan(C.CH1_NINE_LIVES_PAR_TICKS);
}

/* ------------------------------------------------------------------ Juniper's courses */

function atWheel(r: Run, id: string, x: number, z: number, heading: number): number {
  const s = r.s;
  const i = s.vehicles.findIndex((v) => v.id === id);
  const v = s.vehicles[i]!;
  const spec = OW.vehicleSpec(VR, v.kind);
  const y = OW.vehicleGround(world, VR, v.kind, x, z, heading, spec.medium === "water" ? world.waterMilli : OW.heightAt(world.field, x, z), 0);
  if (y === null) throw new Error(`${id} can't be at (${x}, ${z})`);
  Object.assign(v, { x, y, z, heading, speed: 0, steer: 0, driven: true });
  s.player.mode = "drive";
  s.player.modeData = { kind: "drive", vehicle: i };
  Object.assign(s.player.body, { x, y, z, vy: 0, mode: "land" });
  C.syncWorld(W, s);
  run(r);
  return i;
}

/** The road samples a course runs along (test/campaign-side.test.ts's driver's line). */
function pathOf(id: string): { x: number; z: number }[] {
  const pts = (roadId: string, from: number, to: number): { x: number; z: number }[] => {
    const rd = byId(W.roads, roadId);
    const out: { x: number; z: number }[] = [];
    for (let k = from; from <= to ? k <= to : k >= to; k += from <= to ? 1 : -1) out.push({ x: rd.xs[k]!, z: rd.zs[k]! });
    return out;
  };
  if (id === TI.coast) return pts("coast-road", 89, 200);
  if (id === TI.pipeline) return [...pts("pipeline-track", 128, 89), ...pts("pipeline-road", 97, 62)];
  return pts("signal-hill-road", 2, 74);
}

/** test/campaign-side.test.ts's scripted driver on a course (the car moved to its start ring), then out of the car. */
function driveTrial(r: Run, id: string, car: string): void {
  const k = W.trials.findIndex((t) => t.id === id);
  const c = W.trials[k]!;
  const path = pathOf(id);
  leg(r, "settle", {}, (s) => s.player.combat.action === "idle", 3 * HZ);
  const vi = atWheel(r, car, c.start.x, c.start.z, OW.headingToward(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z));
  const v = r.s.vehicles[vi]!;
  run(r, { interact: true });
  expect(r.s.trial).toMatchObject({ id: k, active: true });
  const top = VR.kinds[v.kind].topMilliPerSecond;
  const last = path.length - 1;
  let near = 0;
  leg(
    r,
    `drive ${id}`,
    () => {
      for (let j = near; j <= Math.min(last, near + 6); j += 1) if (flat(path[j]!.x, path[j]!.z, v.x, v.z) < flat(path[near]!.x, path[near]!.z, v.x, v.z)) near = j;
      const look = Math.max(10 * M, (Math.abs(v.speed) * 6) / 10);
      let ahead = near;
      let along = 0;
      while (ahead < last && along < look) {
        along += flat(path[ahead + 1]!.x, path[ahead + 1]!.z, path[ahead]!.x, path[ahead]!.z);
        ahead += 1;
      }
      let j = near;
      let span = 0;
      while (j < last && span < 30 * M) {
        span += flat(path[j + 1]!.x, path[j + 1]!.z, path[j]!.x, path[j]!.z);
        j += 1;
      }
      const n1 = Math.min(near + 1, last);
      const a0 = Math.atan2(path[n1]!.x - path[near]!.x, path[n1]!.z - path[near]!.z);
      const a1 = Math.atan2(path[j]!.x - path[Math.max(j - 1, 0)]!.x, path[j]!.z - path[Math.max(j - 1, 0)]!.z);
      let turn = Math.abs(a1 - a0);
      if (turn > Math.PI) turn = 2 * Math.PI - turn;
      const pace = Math.max(6 * M, top * (1 - turn / 2));
      const steer = Math.max(-STICK, Math.min(STICK, Math.round((bearing(v, path[ahead]!.x, path[ahead]!.z) / 0.35) * STICK)));
      return { moveZ: v.speed > pace ? -STICK : STICK, moveX: steer, sprint: turn < 0.15 };
    },
    (s) => !s.trial.active,
    120 * HZ,
  );
  expect(C.medalOf(c, C.trialBest(r.s, k)), id).toBe(3);
  leg(r, "brake", { moveZ: -STICK }, (s) => s.vehicles[vi]!.speed <= 0, 10 * HZ);
  run(r, { interact: true });
  run(r, {}, 10);
}

/* ------------------------------------------------------------------ Drift's fish */

/** Casts from the boat stopped in shoal `id` and plays the fish (hook at the bite, hold under 640 tension). */
function castAt(r: Run, id: string): string {
  const sh = byId(F.shoals, id);
  leg(r, "settle", {}, (s) => s.player.combat.action === "idle", 3 * HZ);
  if (r.s.player.mode !== "drive") atWheel(r, "boat-coconut-cove", sh.x, sh.z, 1024);
  else {
    const v = r.s.vehicles.find((x) => x.driven)!;
    if (flat(v.x, v.z, sh.x, sh.z) > sh.radius - 2 * M) atWheel(r, v.id, sh.x, sh.z, 1024);
  }
  run(r, {}, 12);
  run(r, { interact: true });
  expect(r.s.side.fishing, `a cast at ${id}`).not.toBeNull();
  let got = "";
  leg(
    r,
    `fish ${id}`,
    (s) => {
      const f = s.side.fishing;
      if (!f) return {};
      if (f.phase === "bite") return { interact: true };
      if (f.phase === "reel") return { interactHeld: f.tension < 640 };
      return {};
    },
    (s) => {
      for (const e of s.events) {
        if (e.kind === "fish-catch") got = e.id!;
        if (e.kind === "fish-lost") got = `lost:${e.text}`;
      }
      return s.side.fishing === null;
    },
    60 * HZ,
  );
  return got;
}

function fishAll(r: Run): string[] {
  const order = ["pier-shallows", "pier-end", "east-reef", "sea-stacks", "sea-caves", "cove-mouth"];
  const caught: string[] = [];
  for (let n = 0; n < 60 && r.s.side.catches.some((c) => c === 0); n += 1) {
    // The next shoal with a species still missing.
    const missing = F.species.map((_, i) => i).filter((i) => r.s.side.catches[i] === 0);
    const id = order.find((o) => byId(F.shoals, o).fish.some((f) => missing.includes(f.species)))!;
    caught.push(`${id}:${castAt(r, id)}`);
  }
  expect(r.s.side.catches.every((c) => c > 0), caught.join(" ")).toBe(true);
  // Out of the boat on the pier's beach.
  const v = r.s.vehicles.findIndex((x) => x.driven);
  if (v >= 0) {
    r.s.vehicles[v]!.driven = false;
    const at = landNear(330 * M, 372 * M);
    place(r, at.x, at.z, at.x, at.z - M);
  }
  return caught;
}

/* ------------------------------------------------------------------ the Undercroft */

function undercroft(r: Run): void {
  // The barrels by the cracked rock: one struck, then away.
  const b = byId(O.barrels, "barrel-undercroft-1");
  place(r, b.x - 1300, b.z, b.x, b.z);
  run(r, { attack: true });
  run(r, {}, 14);
  leg(r, "away from the barrels", (s) => toward(s, b.x - 12 * M, b.z + 4 * M, true), (s) => C.hasFlag(s.flags, UF.wall), 4 * HZ);
  run(r, {}, 30);
  // Through the opening to the line, and down it onto the column.
  const zip = byId(T.ziplines, UI.zip);
  walkTo(r, "into the cave", U.caveDoor.x * M - 1500, ((U.caveDoor.z0 + U.caveDoor.z1) / 2) * M, 400, 10 * HZ, false);
  walkTo(r, "to the line", zip.a.x, zip.a.z, 400, 10 * HZ, false);
  run(r, { interact: true });
  expect(r.s.player.mode).toBe("zipline");
  leg(r, "down the line", {}, (s) => s.player.mode !== "zipline", 20 * HZ);
  run(r, {}, 5);
  // The valve, then a jump into the water and a swim to the jetty's ladder.
  take(r, UI.valve, (s) => C.hasFlag(s.flags, UF.valve));
  const top = byId(T.decks, "undercroft-column-top");
  leg(r, "to the column's edge", { moveZ: STICK }, (s) => s.player.body.z > (top.area as { maxZ: number }).maxZ - 400, 4 * HZ);
  leg(r, "dive", (s) => ({ moveZ: STICK, jump: s.player.mode === "ground" }), (s) => s.player.mode === "swim", 6 * HZ);
  const ladder = byId(T.ladders, UI.ladderLanding);
  leg(r, "swim to the jetty", (s) => toward(s, ladder.x, ladder.z - 800), (s) => flat(s.player.body.x, s.player.body.z, ladder.x, ladder.z - 800) < 400, 30 * HZ);
  leg(r, "onto the ladder", { moveZ: STICK }, (s) => s.player.mode === "ladder", 2 * HZ);
  leg(r, "up the ladder", { moveZ: STICK }, (s) => s.player.mode !== "ladder", 5 * HZ);
  run(r, {}, 2);
  // The step's ledge, onto the shelf and the car; up into the chamber.
  const ledge = byId(T.ledges, UI.ledge);
  const lx = Math.floor((ledge.ax + ledge.bx) / 2);
  walkTo(r, "under the step", lx, ledge.az - 900, 300, 5 * HZ, false);
  leg(r, "hang", { moveZ: STICK }, (s) => s.player.mode === "ledge", 3 * HZ);
  leg(r, "climb", { moveZ: STICK }, (s) => s.player.mode === "ground" && s.player.body.y === U.shelf.y * M, 3 * HZ);
  const lift = byId(T.lifts, UI.lift);
  const li = T.lifts.indexOf(lift);
  const car = C.areaCentre(lift.area);
  leg(r, "onto the car", (s) => toward(s, car.x, car.z), (s) => s.player.mode === "lift", 5 * HZ);
  run(r, { interact: true });
  leg(r, "up the lift", {}, (s) => s.lifts[li]!.pos === lift.travel, 10 * HZ);
  expect(C.hasFlag(r.s.flags, UF.found)).toBe(true);
  // The tin, Tashi's log, the loft's ladder, the hatch.
  take(r, UI.tin);
  take(r, UI.log);
  const up = byId(T.ladders, UI.ladderHatch);
  placeOn(r, up.x, up.z - 900, up.bottom, up.x, up.z + 1000);
  leg(r, "onto the loft's ladder", { moveZ: STICK }, (s) => s.player.mode === "ladder", 2 * HZ);
  leg(r, "up it", { moveZ: STICK }, (s) => s.player.mode !== "ladder", 5 * HZ);
  run(r);
  const hatch = O.interactables[itIndex(UI.hatch)]!;
  walkTo(r, "to the hatch", hatch.pos.x + 900, hatch.pos.z, 300, 3 * HZ, false);
  leg(r, "face the hatch", (s) => toward(s, hatch.pos.x, hatch.pos.z), (s) => s.focus === itIndex(UI.hatch), HZ);
  run(r, { interact: true });
  expect(C.hasFlag(r.s.flags, UF.hatch)).toBe(true);
  run(r, {}, 5);
}

/* ------------------------------------------------------------------ the rest of the island */

/** Picks up every signal fragment still lying about (on its floor, or swimming to it). */
function fragments(r: Run): void {
  O.fragments.forEach((f, k) => {
    if (r.s.props.fragments[k] === 1) return;
    leg(r, "settle", {}, (s) => s.player.combat.action === "idle", 3 * HZ);
    if (f.y < world.waterMilli) {
      // In the water beside it (under a pier: off its side), and a swim to it.
      let from: { x: number; z: number } | null = null;
      for (let k = 0; k < 16 && !from; k += 1) {
        const [ax, az] = AIM_VECTORS[k * 16]!;
        const x = f.x + Math.round((ax * 5000) / 4096);
        const z = f.z + Math.round((az * 5000) / 4096);
        if (OW.swimAt(world, x, z) && OW.deckIndexAt(world.colliders, x, z) < 0) from = { x, z };
      }
      C.placePlayer(world, r.s, from!.x, from!.z, OW.aimToward(f.x - from!.x, f.z - from!.z));
      C.syncWorld(W, r.s);
      leg(r, `swim to ${f.id}`, (s) => toward(s, f.x, f.z), (s) => s.props.fragments[k] === 1, 10 * HZ);
    } else placeOn(r, f.x, f.z, f.y, f.x, f.z - M);
    run(r, {}, 2);
    expect(r.s.props.fragments[k], f.id).toBe(1);
  });
}

/** The outposts and where each fight starts from. */
const OUTPOST_FROM: Record<string, [number, number]> = {
  "outpost-lighthouse": [340, -305],
  "outpost-west-bay": [-338, 64],
  "outpost-airstrip": [222, 122],
  "outpost-back-road": [-246, 132],
};

function hundred(): { r: Run; caught: string[] } {
  const r = mainChain();
  // The crew's side quests, taken on.
  talk(r, "nima", [0]);
  talk(r, "momo", [0]);
  talk(r, "flint", [0]);
  talk(r, "juniper", [0]);
  talk(r, "drift", [0]);
  talk(r, "pema", [0]);
  talk(r, "pema", [0]);
  for (const q of [Q.nineLives, Q.caches, Q.yard, Q.trials, Q.fishing, Q.network, Q.outposts, Q.fragments]) expect(questOf(r.s, q).status, q).not.toBe("inactive");
  // The beacons not lit yet.
  for (const b of O.beacons) if (r.s.props.used[b.interactable] !== 1) beaconAndSave(r, b.id);
  // Every audio log (the mechanic's gives the Motor Pool key: the Crew Quarters raid comes for it).
  for (const it of O.interactables) if (it.kind === "log" && it.id !== UI.log) take(r, it.id);
  // The camps.
  const camp = (id: string, from: [number, number]): void => {
    const at = landNear(from[0] * M, from[1] * M);
    if (r.s.encounters[encounter(id)]!.phase !== "cleared") fight(r, id, [id], at);
  };
  camp("coast-road-roadblock", [329, 262]);
  camp("motor-pool-yard", [314, 34]);
  camp("signal-hill-nest", [-190, -12]);
  camp("crew-quarters-raid", [48, -46]);
  camp("blast-gate-guard", [0, -198]);
  camp("container-yard-camp", [40, 232]);
  camp(C.CH1_HAULBACK_ENCOUNTER, [60, 225]);
  // The outposts (the sea stacks' drones fought from the tallest stack's islet), and their flags.
  for (const [id, from] of Object.entries(OUTPOST_FROM)) fightOutpost(r, id, landNear(from[0] * M, from[1] * M));
  const stack = byId(W.structures, "wild:sea-stack-3");
  const islet = landNear(stack.x, stack.z + stack.d / 2 + 1500);
  fightOutpost(r, "outpost-sea-stacks", islet);
  for (const o of C.CH1_OUTPOSTS) {
    if (o.deck) {
      // Up the stack's ladder from its islet to the flag on its top.
      place(r, islet.x, islet.z, stack.x, stack.z);
      climb(r, "ladder-sea-stack-3");
    }
    take(r, C.crewFlagId(o.id));
  }
  // Momo's caches, the fragments.
  for (const it of O.interactables) if (it.kind === "cache") take(r, it.id);
  fragments(r);
  // The Undercroft.
  undercroft(r);
  // Nima's course, Juniper's three, the fish.
  nineLives(r);
  driveTrial(r, TI.coast, "car-motor-pool-1");
  driveTrial(r, TI.pipeline, "car-pump-station-2");
  driveTrial(r, TI.hill, "car-motor-pool-4");
  const caught = fishAll(r);
  // Every report: Boulder three times (8, 16, 24), then each giver.
  for (let k = 0; k < 3; k += 1) talk(r, "boulder");
  for (const id of ["nima", "momo", "flint", "juniper", "drift", "pema", "pema"]) talk(r, id);
  run(r, {}, 2);
  // A last save, and on from it.
  const json = JSON.stringify(C.snapshot(W, r.s));
  const back = C.restore(W, json);
  expect(C.persistentHash(W, back)).toBe(C.persistentHash(W, r.s));
  r.s = back;
  r.saves += 1;
  run(r, {}, 2);
  record(r);
  return { r, caught };
}

describe("chapter 1 to 100%, headless", () => {
  it("does everything: every quest, camp, outpost, boss, beacon, cache, fragment, log, gold, fish and secret, the same twice (pinned)", () => {
    const one = hundred();
    const two = hundred();
    expect(two.r.log).toEqual(one.r.log);
    expect(two.r.legs).toEqual(one.r.legs);
    expect(C.stateHash(two.r.s)).toBe(C.stateHash(one.r.s));
    const s = one.r.s;
    const c = C.completion(W, s);
    const count = (k: string): number => one.r.log.filter((x) => x.split(":")[1] === k).length;
    const deaths = one.r.legs.filter(([n]) => n.endsWith("deaths")).reduce((n, [, d]) => n + d, 0);
    console.info(
      `100%: ${s.tick} ticks (${(s.tick / HZ / 60).toFixed(1)} min of play); ${count("quest-complete")} quests complete, ${count("foe-down")} foes down, ${deaths} deaths, ` +
        `${count("dialogue-start")} conversations, ${one.r.saves} saves, scrap ${s.inventory.scrap}; fish ${one.caught.join(" ")}; hash ${C.stateHash(s)}`,
    );
    expect(c.items.filter((x) => x.done < x.of).map((x) => `${x.id} ${x.done}/${x.of}`)).toEqual([]);
    expect(c).toMatchObject({ points: 100_000, percent: 100 });
    for (const [i, q] of S.quests.entries()) if (q.hidden !== true || q.id === Q.goldenTin) expect(s.story.quests[i]!.status, q.id).toBe("complete");
    expect(s.story.cosmetics.owned).toEqual(expect.arrayContaining(Object.values(C.CH1_COSMETICS).filter((x) => x !== C.CH1_COSMETICS.unplugged)));
    // Change only on purpose (any of the chapter's content or rules, the sim).
    expect([s.tick, C.stateHash(s)]).toEqual([56522, "4c1f87dc"]);
  });
});
