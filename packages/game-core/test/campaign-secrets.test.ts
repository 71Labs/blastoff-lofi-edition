/**
 * Chapter 1: the Undercroft and the five rogue outposts (chapters/ch1/undercroft.ts, outposts.ts; objects.ts's cracked rock, specials and discoveries;
 * sim.ts's swimmer's ladder). The content is checked against the world (the cave's walls close it
 * but for the cracked rock, the column is out of a swimmer's reach, the hatch comes up outside the
 * dock's seal, the outposts stand clear of the beacons, the roads and every other camp), then
 * played through stepWorld at 60 Hz: the blast that opens the rock, the zipline onto the column,
 * the valve, a swim to the jetty and up its ladder, the step's ledge, the dead lift and the live
 * one, the chamber's discovery, the golden tin and its skin, Tashi's log and its lore, the loft's
 * ladder and the hatch (one way), a save round trip; an outpost's flag (locked, then raised: its
 * scrap, its flask, its event), Pema's quest and its compass, and the 100%.
 */
import { describe, expect, it } from "vitest";
import { AIM_VECTORS, campaign as C, openWorld as OW } from "../src";

const M = 1000;
const W = C.buildChapter1();
const world = W.world;
const cs = world.colliders;
const T = W.traversal;
const O = W.objects;
const E = W.encounters;
const S = W.story!;
const sc = C.storyCtxOf(W)!;
const R = world.rules;
const HZ = R.tickHz;
const STICK = R.stickMax;
const U = C.CH1_UNDERCROFT;
const UF = C.CH1_UNDERCROFT_FLAGS;
const UI = C.CH1_UNDERCROFT_IDS;
const Q = C.CH1_QUEST_IDS;
const MIN = C.DIALOGUE_RULES_V1.minTicks;

type State = C.CampaignWorldState;
type Input = Partial<C.WorldInput>;
const input = (i: Input = {}): C.WorldInput => ({ ...C.NO_INPUT, ...i });
const flat = (ax: number, az: number, bx: number, bz: number): number => Math.hypot(ax - bx, az - bz);
const byId = <X extends { id: string }>(list: readonly X[], id: string): X => {
  const x = list.find((e) => e.id === id);
  if (!x) throw new Error(`no ${id}`);
  return x;
};
const itIndex = (id: string): number => O.interactables.findIndex((x) => x.id === id);
const kinds = (s: State): string[] => s.events.map((e) => e.kind);
const toward = (s: State, x: number, z: number, sprint = false): Input => {
  const [moveX, moveZ] = OW.stickVelocity(x - s.player.body.x, z - s.player.body.z, 1000, 1000);
  return { moveX, moveZ, sprint };
};

function step(s: State, i: Input | ((s: State) => Input) = {}, n = 1, log?: string[]): void {
  for (let k = 0; k < n; k += 1) {
    C.stepWorld(W, s, input(typeof i === "function" ? i(s) : i));
    if (log) for (const e of s.events) log.push(`${s.tick}:${e.kind}:${e.index}${e.id ? `:${e.id}` : ""}`);
  }
}
function until(s: State, i: Input | ((s: State) => Input), done: (s: State) => boolean, limit: number, log?: string[]): number {
  for (let t = 1; t <= limit; t += 1) {
    step(s, i, 1, log);
    if (done(s)) return t;
  }
  return -1;
}

/** The player on its feet at (x, z) on floor y (a deck, a top; default its footing), facing (fx, fz). */
function standAt(s: State, x: number, z: number, fx: number, fz: number, y?: number): void {
  C.placePlayer(world, s, x, z, OW.aimToward(fx - x, fz - z));
  if (y !== undefined) {
    Object.assign(s.player.body, { y, vy: 0, mode: "land" });
    s.player.mode = "ground";
    s.player.modeData = { kind: "none" };
  }
  C.syncWorld(W, s);
  step(s);
}

/** Holds Interact on interactable `id` from where the player stands until it's used (or `limit`). */
function hold(s: State, id: string, log?: string[]): void {
  const i = itIndex(id);
  expect(s.focus, `${id} in focus`).toBe(i);
  step(s, { interact: true, interactHeld: true }, 1, log);
  for (let t = 0; t < 5 * HZ && s.hold.target >= 0; t += 1) step(s, { interactHeld: true }, 1, log);
}

const deck = (id: string): C.TraversalDeck => byId(T.decks, id);
const centre = (a: OW.Area): { x: number; z: number } => C.areaCentre(a);
const liftIndex = T.lifts.findIndex((l) => l.id === UI.lift);
const LIFT = T.lifts[liftIndex]!;

/* ------------------------------------------------------------------ the Undercroft: content */

describe("chapter 1 Undercroft: content", () => {
  it("has its cracked rock and barrels, a valve, a lift, a zipline, two ladders (one from the water), a ledge, a tin, a log, two hatches and a discovery", () => {
    const door = byId(O.doors, UI.door);
    expect(door).toMatchObject({ style: "cracked", blast: true, link: UF.wall, initialOpen: false });
    expect(O.interactables[door.interactable]).toMatchObject({ lockedPrompt: "Cracked rock. A blast might bring it down", once: true });
    expect(O.barrels.filter((b) => b.id.startsWith("barrel-undercroft")).map((b) => C.distanceToArea(door.area, b.x, b.z) < O.rules.blastRadiusMilli)).toEqual([true, true]);
    expect(O.liftPower[liftIndex]).toBe(UF.valve);
    expect(LIFT).toMatchObject({ bottom: U.shelf.y * M, top: U.chamberY * M, auto: false });
    const zip = byId(T.ziplines, UI.zip);
    const col = deck("undercroft-column-top");
    expect(OW.platformAt(cs, zip.b.x, zip.b.z, zip.b.y, 0)).toBe(col.platform);
    expect(Math.round(zip.length / M)).toBeLessThanOrEqual(30);
    expect(byId(T.ladders, UI.ladderLanding).bottom).toBe(world.waterMilli - R.swimDepthMilli);
    expect(O.discoveries).toEqual([expect.objectContaining({ id: UI.discovery, name: "The Undercroft", flag: UF.found })]);
    expect(O.hints.map((h) => [h.kind, h.at])).toEqual([
      ["crack", UI.door],
      ["glow", UI.door],
      ["glow", UI.valve],
    ]);
    const ramp = O.interactables[itIndex(UI.rampHatch)]!;
    expect(ramp).toMatchObject({ kind: "hatch", link: UF.hatch, lockedPrompt: "Bolted from below" });
    console.info(
      `Undercroft: cave door (${door.a.x / M}, ${door.a.z / M})-(${door.b.x / M}, ${door.b.z / M}) at ${door.y / M} m; line ${(zip.length / M).toFixed(1)} m from ${zip.a.y / M} m to the column at ${zip.b.y / M} m; ` +
        `lift ${LIFT.bottom / M}-${LIFT.top / M} m; chamber at ${U.chamberY} m; the hatch to the ramp at (${ramp.pos.x / M}, ${ramp.pos.z / M})`,
    );
  });

  it("closes the cave but for the cracked rock: no walk from the plateau to the line's start with the rock shut, one with it open", () => {
    const zs = U.zipStart;
    const nav = (open: boolean): number[] | null => {
      const s = C.createWorldState(W, undefined, { encounters: false });
      if (open) C.setFlag(s.flags, UF.wall);
      // Settle the door from its link (the objects' tick does it).
      step(s);
      const grid = OW.createNavGrid(world);
      const from = OW.nearestNavCell(grid, -250 * M, -334 * M);
      const to = OW.nearestNavCell(grid, zs.x * M - 1500, zs.z * M, 1);
      const path = OW.findPath(grid, from, to, { maxExpand: 20_000 });
      C.syncWorld(W, C.createWorldState(W, undefined, { encounters: false }));
      return path;
    };
    expect(nav(false)).toBeNull();
    expect(nav(true)).not.toBeNull();
  });

  it("puts the valve's column out of a swimmer's reach (no ladder on it), and the jetty's ladder in it", () => {
    const col = byId(W.structures, UI.column);
    for (const l of T.ladders) expect(C.distanceToArea(C.footprintOf(col), l.x, l.z) > 3000 || l.bottom > col.y + col.h - 500, l.id).toBe(true);
    const ladder = byId(T.ladders, UI.ladderLanding);
    expect(OW.swimAt(world, ladder.x, ladder.z)).toBe(true);
  });

  it("brings the hatch up on the Rocket Dock's back ramp, outside the north seal and the fight's wake", () => {
    const arrive = O.interactables[itIndex(UI.hatch)]!.effects.find((e) => e.kind === "teleport") as { x: number; z: number };
    const seal = W.bosses.arenas.find((a) => a.encounter === C.CH1_DOCKWARDEN_ENCOUNTER)!.seals.find((x) => x.id === "seal-dock-north")!;
    expect(arrive.z).toBeLessThan((seal.area as { minZ: number }).minZ);
    expect(C.inRect(C.CH1_DOCK_ARENA.wake, arrive.x, arrive.z)).toBe(false);
    expect(OW.groundFooting(world, arrive.x, arrive.z)).toBe(OW.FOOTING.land);
  });
});

/* ------------------------------------------------------------------ the Undercroft: played */

/** From in front of the cave, the barrel struck and run from; the rock open. */
function blowTheRock(s: State, log: string[]): void {
  const b = byId(O.barrels, "barrel-undercroft-1");
  standAt(s, b.x - 1300, b.z, b.x, b.z);
  step(s, { attack: true }, 1, log);
  step(s, {}, 14, log);
  expect(s.props.barrels[O.barrels.indexOf(b)]).toBeGreaterThan(0);
  until(s, (x) => toward(x, b.x - 12 * M, b.z + 4 * M, true), (x) => C.hasFlag(x.flags, UF.wall), 4 * HZ, log);
  step(s, {}, 2, log);
}

/** Into the cave and down the line onto the column. */
function rideTheLine(s: State, log: string[]): void {
  const zip = byId(T.ziplines, UI.zip);
  const d = U.caveDoor;
  standAt(s, (d.x - 2) * M, ((d.z0 + d.z1) / 2) * M, zip.a.x, zip.a.z);
  expect(until(s, (x) => toward(x, zip.a.x, zip.a.z), (x) => flat(x.player.body.x, x.player.body.z, zip.a.x, zip.a.z) < 500, 10 * HZ, log)).toBeGreaterThan(0);
  step(s, { interact: true }, 1, log);
  expect(s.player.mode).toBe("zipline");
  expect(until(s, {}, (x) => x.player.mode !== "zipline", 20 * HZ, log)).toBeGreaterThan(0);
  step(s, {}, 5, log);
}

/** Off the column, a swim to the jetty, up its ladder. */
function swimToTheJetty(s: State, log: string[]): void {
  const ladder = byId(T.ladders, UI.ladderLanding);
  // To the column's south edge, and a jump off it into the water.
  expect(until(s, { moveZ: STICK }, (x) => x.player.body.z > (byId(T.decks, "undercroft-column-top").area as { maxZ: number }).maxZ - 400, 4 * HZ, log)).toBeGreaterThan(0);
  expect(until(s, (x) => ({ moveZ: STICK, jump: x.player.mode === "ground" }), (x) => x.player.mode === "swim", 6 * HZ, log)).toBeGreaterThan(0);
  expect(until(s, (x) => toward(x, ladder.x, ladder.z - 800), (x) => flat(x.player.body.x, x.player.body.z, ladder.x, ladder.z - 800) < 400, 30 * HZ, log)).toBeGreaterThan(0);
  expect(until(s, { moveZ: STICK }, (x) => x.player.mode === "ladder", 2 * HZ, log)).toBeGreaterThan(0);
  expect(until(s, { moveZ: STICK }, (x) => x.player.mode !== "ladder", 5 * HZ, log)).toBeGreaterThan(0);
  step(s, {}, 2, log);
}

/** Up the step's ledge onto the shelf, onto the lift's car. */
function upTheStep(s: State, log: string[]): void {
  const ledge = byId(T.ledges, UI.ledge);
  const lx = Math.floor((ledge.ax + ledge.bx) / 2);
  expect(until(s, (x) => toward(x, lx, ledge.az - 900), (x) => flat(x.player.body.x, x.player.body.z, lx, ledge.az - 900) < 300, 5 * HZ, log)).toBeGreaterThan(0);
  expect(until(s, { moveZ: STICK }, (x) => x.player.mode === "ledge", 3 * HZ, log)).toBeGreaterThan(0);
  expect(until(s, { moveZ: STICK }, (x) => x.player.mode === "ground" && x.player.body.y === U.shelf.y * M, 3 * HZ, log)).toBeGreaterThan(0);
  const car = centre(LIFT.area);
  expect(until(s, (x) => toward(x, car.x, car.z), (x) => x.player.mode === "lift", 5 * HZ, log)).toBeGreaterThan(0);
}

describe("chapter 1 Undercroft: the way in", () => {
  it("is cracked rock that Interact can't open and a barrel's blast does, for good", () => {
    const s = C.createWorldState(W, undefined, { encounters: false });
    const door = byId(O.doors, UI.door);
    standAt(s, door.a.x - 1500, Math.floor((door.a.z + door.b.z) / 2), door.a.x, Math.floor((door.a.z + door.b.z) / 2));
    expect(C.focusFor(W, s)).toMatchObject({ kind: "object", prompt: "Cracked rock. A blast might bring it down" });
    step(s, { interact: true });
    expect(kinds(s)).toContain("locked");
    expect(C.doorOpen(door, s)).toBe(false);
    const log: string[] = [];
    blowTheRock(s, log);
    expect(log.some((e) => e.includes(":door-open:") && e.endsWith(UI.door))).toBe(true);
    expect(C.doorOpen(door, s)).toBe(true);
    expect(s.player.dead).toBe(false);
    // A rest puts the barrels back; the rock stays open.
    const b = byId(O.beacons, "beacon-signal-hill");
    standAt(s, b.spot.x, b.spot.z, b.at.x, b.at.z);
    step(s, { interact: true });
    step(s, {}, 2);
    expect(s.props.barrels.slice(-2)).toEqual([0, 0]);
    expect(C.doorOpen(door, s)).toBe(true);
  });

  it("takes a swimmer up a ladder whose foot is in the water (the jetty's), stick into its face", () => {
    const s = C.createWorldState(W, undefined, { encounters: false });
    const ladder = byId(T.ladders, UI.ladderLanding);
    C.placePlayer(world, s, ladder.x, ladder.z - 1500, 0);
    C.syncWorld(W, s);
    step(s);
    expect(s.player.mode).toBe("swim");
    expect(until(s, { moveZ: STICK }, (x) => x.player.mode === "ladder", 2 * HZ)).toBeGreaterThan(0);
    expect(until(s, { moveZ: STICK }, (x) => x.player.mode !== "ladder", 5 * HZ)).toBeGreaterThan(0);
    step(s);
    expect(s.player.body.y).toBe(U.landing.y * M);
    // ...and back down it into the water.
    step(s, { interact: true });
    expect(s.player.mode).toBe("ladder");
    expect(until(s, { moveZ: -STICK }, (x) => x.player.mode !== "ladder", 5 * HZ)).toBeGreaterThan(0);
    step(s, {}, 3);
    expect(s.player.mode).toBe("swim");
  });

  it("goes the whole way: the rock, the line, the valve, a swim, the jetty's ladder, the step's ledge, the lift, the chamber, the tin, the log, the loft's ladder, the hatch", () => {
    const s = C.createWorldState(W, undefined, { encounters: false });
    const log: string[] = [];
    blowTheRock(s, log);
    rideTheLine(s, log);
    expect(s.player.body.y).toBe(deck("undercroft-column-top").y);
    // The valve, held.
    const valve = O.interactables[itIndex(UI.valve)]!;
    standAt(s, valve.pos.x, valve.pos.z + 1000, valve.pos.x, valve.pos.z, valve.pos.y);
    hold(s, UI.valve, log);
    expect(C.hasFlag(s.flags, UF.valve)).toBe(true);
    swimToTheJetty(s, log);
    upTheStep(s, log);
    step(s, { interact: true }, 1, log);
    expect(until(s, {}, (x) => x.lifts[liftIndex]!.pos === LIFT.travel, 10 * HZ, log)).toBeGreaterThan(0);
    // Up into the chamber: the discovery, once (the car rising into it).
    expect(C.hasFlag(s.flags, UF.found)).toBe(true);
    const cw = deck("undercroft-chamber-w");
    expect(until(s, (x) => toward(x, centre(cw.area).x, centre(cw.area).z), (x) => x.player.mode === "ground" && flat(x.player.body.x, x.player.body.z, centre(cw.area).x, centre(cw.area).z) < 400, 3 * HZ, log)).toBeGreaterThan(0);
    expect(log.filter((e) => e.includes(":discovery:"))).toEqual([expect.stringMatching(/:discovery:0:undercroft$/)]);
    // The golden tin: 75 scrap and the Golden paw.
    const tin = O.interactables[itIndex(UI.tin)]!;
    standAt(s, tin.pos.x + 1000, tin.pos.z, tin.pos.x, tin.pos.z, tin.pos.y);
    const scrap = s.inventory.scrap;
    hold(s, UI.tin, log);
    step(s);
    expect(s.inventory.scrap).toBe(scrap + 75);
    expect(s.story.cosmetics.owned).toContain(C.CH1_COSMETICS.goldenPaw);
    expect(log.some((e) => e.includes(":tin:"))).toBe(true);
    // Tashi's log, and the lore it unlocks.
    const tashi = O.interactables[itIndex(UI.log)]!;
    standAt(s, tashi.pos.x + 1000, tashi.pos.z, tashi.pos.x, tashi.pos.z, tashi.pos.y);
    step(s, { interact: true }, 1, log);
    step(s);
    expect(s.inventory.logs).toContain(UI.log);
    expect(s.side.lore).toContain(C.CH1_LORE_IDS.underplaza);
    // Up the loft's ladder, and through the hatch: out on the ramp.
    const ladder = byId(T.ladders, UI.ladderHatch);
    standAt(s, ladder.x, ladder.z - 900, ladder.x, ladder.z + 1000, ladder.bottom);
    expect(until(s, { moveZ: STICK }, (x) => x.player.mode === "ladder", 2 * HZ, log)).toBeGreaterThan(0);
    expect(until(s, { moveZ: STICK }, (x) => x.player.mode !== "ladder", 5 * HZ, log)).toBeGreaterThan(0);
    step(s);
    expect(s.player.body.y).toBe(U.loft.y * M);
    const hatch = O.interactables[itIndex(UI.hatch)]!;
    expect(until(s, (x) => toward(x, hatch.pos.x + 900, hatch.pos.z), (x) => flat(x.player.body.x, x.player.body.z, hatch.pos.x + 900, hatch.pos.z) < 300, 3 * HZ, log)).toBeGreaterThan(0);
    expect(until(s, (x) => toward(x, hatch.pos.x, hatch.pos.z), (x) => x.focus === itIndex(UI.hatch), HZ, log)).toBeGreaterThan(0);
    step(s, { interact: true }, 1, log);
    expect(kinds(s)).toContain("teleport");
    expect(C.hasFlag(s.flags, UF.hatch)).toBe(true);
    expect(flat(s.player.body.x, s.player.body.z, U.rampArrive.x * M, U.rampArrive.z * M)).toBeLessThan(10);
    expect(s.player.mode).toBe("ground");
    console.info(`Undercroft run: ${s.tick} ticks, ${log.filter((e) => /discovery|tin|audio-log|teleport|door-open|zip-attach|ladder-grab|ledge-grab|lift-depart/.test(e)).join(" ")}`);
  });

  it("keeps the lift dead until the valve is turned (no power), then it runs", () => {
    const s = C.createWorldState(W, undefined, { encounters: false });
    const car = centre(LIFT.area);
    standAt(s, car.x, car.z, car.x, car.z - 1000, LIFT.bottom);
    expect(s.player.mode).toBe("lift");
    step(s, { interact: true });
    expect(kinds(s)).toContain("lift-no-power");
    step(s, {}, 60);
    expect(s.lifts[liftIndex]!.pos).toBe(0);
    C.setFlag(s.flags, UF.valve);
    step(s, { interact: true });
    expect(kinds(s)).toContain("lift-depart");
    expect(until(s, {}, (x) => x.lifts[liftIndex]!.pos === LIFT.travel, 10 * HZ)).toBeGreaterThan(0);
    expect(s.player.body.y).toBe(LIFT.top);
  });

  it("is a hatch you can't open from the ramp: bolted from below, before and after you've come up through it", () => {
    const s = C.createWorldState(W, undefined, { encounters: false });
    const ramp = O.interactables[itIndex(UI.rampHatch)]!;
    standAt(s, ramp.pos.x - 1000, ramp.pos.z, ramp.pos.x, ramp.pos.z);
    expect(C.focusFor(W, s)).toMatchObject({ kind: "object", prompt: "Bolted from below" });
    for (const up of [false, true]) {
      if (up) C.setFlag(s.flags, UF.hatch);
      const at = { x: s.player.body.x, z: s.player.body.z };
      step(s, { interact: true });
      expect(kinds(s)).toContain("locked");
      expect(kinds(s)).not.toContain("teleport");
      expect(flat(s.player.body.x, s.player.body.z, at.x, at.z)).toBeLessThan(10);
    }
  });

  it("keeps what you did there through a save: the rock open, the valve, the tin, the hatch, the discovery", () => {
    const s = C.createWorldState(W);
    C.setFlag(s.flags, UF.wall);
    for (const id of [UI.valve, UI.tin]) s.props.used[itIndex(id)] = 1;
    for (const f of [UF.valve, UF.tin, UF.found, UF.hatch]) C.setFlag(s.flags, f);
    step(s);
    const back = C.restore(W, JSON.stringify(C.snapshot(W, s)));
    expect(C.persistentHash(W, back)).toBe(C.persistentHash(W, s));
    expect(C.doorOpen(byId(O.doors, UI.door), back)).toBe(true);
    expect([UI.valve, UI.tin].map((id) => back.props.used[itIndex(id)])).toEqual([1, 1]);
    expect(C.completion(W, back).items.find((x) => x.id === "secrets")).toMatchObject({ done: 2, of: 2 });
  });

  it("gives Momo a hint at the tin once his eight are found, until it's opened", () => {
    const s = C.createWorldState(W);
    const pick = (): string => S.dialogue.conversations[C.pickConversation(S.dialogue, s, sc.npcIndex.momo!)]!.id;
    expect(pick()).toBe("bread-offer");
    C.startQuest(sc, s, Q.caches);
    Object.assign(s.story.quests[sc.questIndex[Q.caches]!]!, { status: "complete" });
    expect(pick()).toBe("bread-golden");
    C.setFlag(s.flags, UF.tin);
    expect(pick()).toBe("bread-idle");
  });
});

/* ------------------------------------------------------------------ the outposts */

const outposts = E.defs.map((d, e) => ({ d, e })).filter((x) => x.d.kind === "outpost");
const foesOf = (e: number): number[] => Array.from({ length: E.count[e]! }, (_, k) => E.first[e]! + k);

describe("chapter 1 outposts: content", () => {
  it("has five, each 2-4 foes (sentries, drones, one Bulwark), after every other encounter, where no camp stood", () => {
    expect(outposts.map((x) => x.d.id)).toEqual(C.CH1_OUTPOSTS.map((o) => o.id));
    expect(outposts.map((x) => x.d.id)).toEqual(["outpost-lighthouse", "outpost-sea-stacks", "outpost-west-bay", "outpost-airstrip", "outpost-back-road"]);
    expect(outposts.map((x) => x.e)).toEqual([16, 17, 18, 19, 20]);
    const mix = outposts.map((x) => foesOf(x.e).map((i) => E.spawns[i]!.kind[0]).join(""));
    expect(mix).toEqual(["ssd", "ssd", "css", "sssd", "ssd"]);
    for (const x of outposts) {
      expect(x.d.spawns.length).toBeGreaterThanOrEqual(2);
      expect(x.d.spawns.length).toBeLessThanOrEqual(4);
      expect(x.d.activateRadius).toBeLessThan(x.d.leashRadius);
      // Clear of every other encounter's ground (its leash circle).
      for (const o of E.defs) if (o !== x.d) expect(flat(o.x, o.z, x.d.x, x.d.z), `${x.d.id} / ${o.id}`).toBeGreaterThan(o.leashRadius + x.d.radius);
    }
    console.info(`outposts: ${outposts.map((x) => `${x.d.id} (${x.d.x / M}, ${x.d.z / M}) ${mix[outposts.indexOf(x)]}`).join(", ")}`);
  });

  it("stands every post 25 m or more from every beacon and off the roads (8 m past a carriageway), every walker's on footing a body walks to (from the start, or the sea stack's ladder's foot)", () => {
    const nav = OW.createNavGrid(world);
    const start = OW.nearestNavCell(nav, W.spawns.start.x, W.spawns.start.z);
    const stackLadder = byId(T.ladders, "ladder-sea-stack-3");
    const foot = OW.nearestNavCell(nav, stackLadder.x, stackLadder.z, 1);
    for (const x of outposts) {
      for (const i of foesOf(x.e)) {
        const sp = E.spawns[i]!;
        for (const p of [{ x: sp.x, z: sp.z }, ...sp.patrol]) {
          for (const b of W.spawns.beacons) expect(flat(p.x, p.z, b.x, b.z), `${sp.id} by ${b.id}`).toBeGreaterThanOrEqual(25 * M);
          for (const r of W.roads) for (let k = 0; k < r.xs.length; k += 1) expect(flat(p.x, p.z, r.xs[k]!, r.zs[k]!), `${sp.id} on ${r.id}`).toBeGreaterThan(r.halfWidthMilli + 8 * M);
          if (sp.kind === "drone") continue;
          expect(OW.groundFooting(world, p.x, p.z), `${sp.id} footing`).not.toBe(OW.FOOTING.none);
          const cell = OW.nearestNavCell(nav, p.x, p.z, 1);
          const from = x.d.id === "outpost-sea-stacks" ? foot : start;
          expect(OW.findPath(nav, from, cell, { maxExpand: 40_000 }), `${sp.id} reached`).not.toBeNull();
        }
      }
    }
  });

  it("gives each its crew flag (held, needing it cleared), the sea stacks' on the tallest stack's top", () => {
    const flags = O.interactables.filter((it) => it.kind === "crew-flag");
    expect(flags.map((it) => it.id)).toEqual(C.CH1_OUTPOSTS.map((o) => C.crewFlagId(o.id)));
    for (const [k, it] of flags.entries()) {
      expect(it).toMatchObject({ prompt: "Raise the crew flag", lockedPrompt: "Clear the outpost first", holdTicks: 90, once: true, requires: { kind: "cleared", encounter: C.CH1_OUTPOSTS[k]!.id } });
      expect(flat(it.pos.x, it.pos.z, E.defs[outposts[k]!.e]!.x, E.defs[outposts[k]!.e]!.z), it.id).toBeLessThan(20 * M);
    }
    expect(flags[1]!.pos.y).toBe(deck("sea-stack-3-top").y);
  });
});

describe("chapter 1 outposts: played", () => {
  it("won't raise the flag until the outpost is cleared; then a hold: its flag, 30 scrap, a flask, an 'outpost' event", () => {
    const s = C.createWorldState(W);
    const id = C.crewFlagId("outpost-airstrip");
    const it = O.interactables[itIndex(id)]!;
    // The camp is right there: keep its foes down (as if fallen) to look at the flag alone first.
    standAt(s, it.pos.x + 1000, it.pos.z, it.pos.x, it.pos.z);
    expect(C.focusFor(W, s)).toMatchObject({ kind: "object", prompt: "Clear the outpost first" });
    step(s, { interact: true });
    expect(kinds(s)).toContain("locked");
    const e = E.defs.findIndex((d) => d.id === "outpost-airstrip");
    C.restoreCleared(W, s, ["outpost-airstrip"]);
    s.inventory.flasks = 1;
    step(s);
    expect(C.focusFor(W, s)).toMatchObject({ kind: "object", prompt: "Raise the crew flag" });
    const log: string[] = [];
    const scrap = s.inventory.scrap;
    hold(s, id, log);
    expect(s.props.used[itIndex(id)]).toBe(1);
    expect(C.hasFlag(s.flags, C.outpostFlag("outpost-airstrip"))).toBe(true);
    expect(s.inventory.scrap).toBe(scrap + 30);
    expect(s.inventory.flasks).toBe(2);
    expect(log.filter((x) => x.includes(":outpost:"))).toEqual([`${s.tick}:outpost:${itIndex(id)}:${id}`]);
    expect(s.encounters[e]!.phase).toBe("cleared");
    // Spent: out of focus.
    step(s);
    expect(s.focus).not.toBe(itIndex(id));
  });

  it("runs Pema's quest: offered once the beacon network is under way, the compass at the nearest flag still down, five up, her report, the Crew colours", () => {
    const s = C.createWorldState(W);
    const pick = (): string => S.dialogue.conversations[C.pickConversation(S.dialogue, s, sc.npcIndex.pema!)]!.id;
    const read = (picks: number[] = []): void => {
      const i = sc.npcIndex.pema!;
      const n = s.story.npcs[i]!;
      const [ax, az] = AIM_VECTORS[n.yaw]!;
      standAt(s, n.x + Math.round((ax * 1300) / 4096), n.z + Math.round((az * 1300) / 4096), n.x, n.z);
      expect(s.story.talk).toBe(i);
      step(s, { interact: true });
      let p = 0;
      for (let t = 0; t < 60 * HZ && s.dialogue; t += 1) step(s, s.dialogue.ticks < MIN + 1 ? {} : s.dialogue.choices.length > 0 ? { choose: picks[p++] ?? 0 } : { interact: true });
      expect(s.dialogue).toBeNull();
    };
    for (let guard = 0; guard < 40 && C.questStageOf(s.story.quests, Q.safehouse) < 2; guard += 1) {
      const main = S.quests.find((d, i) => d.main && s.story.quests[i]!.status === "active")!;
      C.advanceQuest(sc, s, main.id);
    }
    step(s);
    expect(pick()).toBe("pema-network-offer");
    C.startQuest(sc, s, Q.network);
    step(s);
    expect(pick()).toBe("pema-outposts-offer");
    read([1]);
    expect(C.questStageOf(s.story.quests, Q.outposts)).toBe(0);
    read([0]);
    expect(C.questStageOf(s.story.quests, Q.outposts)).toBe(1);
    expect(C.trackQuest(sc, s, Q.outposts)).toBe(true);
    const flags = O.interactables.map((it, i) => ({ it, i })).filter((x) => x.it.kind === "crew-flag");
    // The compass: the nearest flag not raised.
    const b = s.player.body;
    const nearest = [...flags].sort((p, q) => flat(p.it.pos.x, p.it.pos.z, b.x, b.z) - flat(q.it.pos.x, q.it.pos.z, b.x, b.z))[0]!;
    expect(C.compassTarget(sc, s)).toMatchObject({ x: nearest.it.pos.x, z: nearest.it.pos.z, objective: "raise" });
    for (const f of flags.slice(0, 4)) s.props.used[f.i] = 1;
    step(s);
    expect(C.questView(sc, s, sc.questIndex[Q.outposts]!).objectives[0]).toMatchObject({ progress: 4, of: 5, done: false });
    expect(C.compassTarget(sc, s)).toMatchObject({ x: flags[4]!.it.pos.x, z: flags[4]!.it.pos.z });
    s.props.used[flags[4]!.i] = 1;
    step(s);
    expect(C.questStageOf(s.story.quests, Q.outposts)).toBe(2);
    expect(pick()).toBe("pema-outposts-report");
    const scrap = s.inventory.scrap;
    read();
    step(s);
    expect(s.story.quests[sc.questIndex[Q.outposts]!]!.status).toBe("complete");
    expect(s.inventory.scrap).toBe(scrap + 50);
    expect(s.story.cosmetics.owned).toContain(C.CH1_COSMETICS.crew);
    expect(C.completion(W, s).items.find((x) => x.id === "outposts")).toMatchObject({ done: 5, of: 5, weight: 4 });
  });
});
