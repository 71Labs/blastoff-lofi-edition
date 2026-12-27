/**
 * Chapter 1: the side activities (src/campaign/side.ts, fishing.ts, trials.ts' driving
 * courses and medals; the content in chapters/ch1/trials.ts, fishing.ts, lore.ts, quests.ts and
 * dialogue.ts), at 60 Hz:
 *
 *   content     Juniper's three courses (gates on the roads, starts on them, the kinds), the six
 *               shoals (the pier's in a cast's reach of its deck, the rest deep enough for a boat
 *               and in the same sea as a boat), six species that all bite somewhere, the lore, the
 *               three new quests and two skins
 *   Boulder      turning in 8, 16 and 24 fragments unlocks a lore entry each; at 24 the Signal skin
 *   trials      a driving trial starts only at the wheel of a car it allows, stopped in its ring;
 *               getting out, going off the line or a drop resets or quits it; bests are kept per
 *               course; a medal first reached pays once; a scripted drive completes each course
 *               (pinned), and its time sets the medals; Juniper's quest to the Racing stripe
 *   fishing     the cast (only with the rod; from the pier, from a boat), the bite fixed by the
 *               cast's tick and the shoal, the hook, the reel (tension up while held, down when
 *               let go, the runs), every way to lose one, a catch and the catch log, a scripted
 *               session pinned; Drift's quest to the Gold Fin
 *   beacons     Pema's network: six lit, a flask slot and a lore line
 *   100%        completion(): the categories, the weights, 0 in a new game, 100 only when
 *               everything is done
 *   saves       the side state round-trips (bests, catches, lore; a line out isn't kept); a v3
 *               save from before the side activities and a corrupt side field read without
 *               throwing
 */
import { describe, expect, it } from "vitest";
import { AIM_VECTORS, campaign as C, openWorld as OW } from "../src";

const M = 1000;
const W = C.buildChapter1();
const world = W.world;
const HZ = world.rules.tickHz;
const STICK = world.rules.stickMax;
const VR = C.CAMPAIGN_VEHICLE_RULES;
const sc = C.storyCtxOf(W)!;
const S = W.story!;
const F = W.fishing!;
const O = W.objects;
const Q = C.CH1_QUEST_IDS;
const TI = C.CH1_TRIAL_IDS;
const MIN = C.DIALOGUE_RULES_V1.minTicks;
const FR = F.rules;

type State = C.CampaignWorldState;
type Input = Partial<C.WorldInput>;
const input = (i: Input = {}): C.WorldInput => ({ ...C.NO_INPUT, ...i });
const flat = (ax: number, az: number, bx: number, bz: number): number => Math.sqrt((ax - bx) * (ax - bx) + (az - bz) * (az - bz));
const byId = <X extends { id: string }>(list: readonly X[], id: string): X => {
  const x = list.find((e) => e.id === id);
  if (!x) throw new Error(`no ${id}`);
  return x;
};
const road = (id: string): C.Road => byId(W.roads, id);
const courseIndex = (id: string): number => W.trials.findIndex((t) => t.id === id);
const course = (id: string): C.TrialCourse => W.trials[courseIndex(id)]!;
const questOf = (s: State, id: string): C.QuestState => s.story.quests[sc.questIndex[id]!]!;
const kinds = (s: State): string[] => s.events.map((e) => e.kind);

function step(s: State, i: Input = {}, n = 1, log?: string[]): void {
  for (let k = 0; k < n; k += 1) {
    C.stepWorld(W, s, input(i));
    if (log) for (const e of s.events) log.push(`${s.tick}:${e.kind}:${e.index}${e.id ? `:${e.id}` : ""}${e.text ? `:${e.text}` : ""}${e.amount !== undefined ? `:${e.amount}` : ""}`);
  }
}

/** Reads the open conversation to its end, picking `picks` in order at its choices. */
function readOut(s: State, picks: number[] = []): void {
  let p = 0;
  for (let t = 0; t < 120 * HZ && s.dialogue; t += 1) {
    const d = s.dialogue;
    step(s, d.ticks < MIN + 1 ? {} : d.choices.length > 0 ? { choose: picks[p++] ?? 0 } : { interact: true });
  }
  expect(s.dialogue).toBeNull();
}

/** Talks to talk point `id` from 1.3 m in front of it, reading every line. */
function talkTo(s: State, id: string, picks: number[] = []): void {
  const i = sc.npcIndex[id]!;
  const n = s.story.npcs[i]!;
  const [ax, az] = AIM_VECTORS[n.yaw]!;
  C.placePlayer(world, s, n.x + Math.round((ax * 1300) / 4096), n.z + Math.round((az * 1300) / 4096), OW.aimToward(-ax, -az));
  C.syncWorld(W, s);
  step(s);
  expect(s.story.talk, id).toBe(i);
  step(s, { interact: true });
  expect(s.dialogue, id).not.toBeNull();
  readOut(s, picks);
}

/** Puts the player at the wheel of vehicle `id`, moved to (x, z) facing `heading`, stopped. */
function atWheel(s: State, id: string, x: number, z: number, heading: number): number {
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
  return i;
}

/* ------------------------------------------------------------------ the driving bot */

/** The angle (radians, + to the right) from a vehicle's heading to (tx, tz). */
function bearing(v: C.VehicleState, tx: number, tz: number): number {
  const [hx, hz] = OW.headingVector(v.heading);
  const dx = tx - v.x;
  const dz = tz - v.z;
  return Math.atan2(hx * dz - hz * dx, hx * dx + hz * dz);
}

interface P2 {
  x: number;
  z: number;
}

/** A course's line for the bot: the road samples it runs along. */
function pathOf(id: string): P2[] {
  const pts = (r: C.Road, from: number, to: number): P2[] => {
    const out: P2[] = [];
    for (let k = from; from <= to ? k <= to : k >= to; k += from <= to ? 1 : -1) out.push({ x: r.xs[k]!, z: r.zs[k]! });
    return out;
  };
  if (id === TI.coast) return pts(road("coast-road"), 89, 200);
  if (id === TI.pipeline) return [...pts(road("pipeline-track"), 128, 89), ...pts(road("pipeline-road"), 97, 62)];
  if (id === TI.hill) return pts(road("signal-hill-road"), 2, 74);
  throw new Error(id);
}

/** The vehicles the bot may race each course in (one of each kind allowed, parked somewhere). */
const BOT_CARS: Record<string, string[]> = {
  [TI.coast]: ["car-motor-pool-1", "car-motor-pool-2", "car-motor-pool-4", "car-motor-pool-5"],
  [TI.pipeline]: ["car-pump-station-2", "car-pump-station-1"],
  [TI.hill]: ["car-motor-pool-1", "car-motor-pool-2", "car-motor-pool-4", "car-motor-pool-5"],
};

interface Drive {
  s: State;
  ticks: number;
  log: string[];
  gates: number[];
  car: string;
}

/**
 * The scripted driver: at the wheel of `car` stopped in the course's start ring (facing along
 * it), Interact starts the trial, then it follows the course's road samples: full throttle (a
 * boost on the straights), braking for the bends ahead to a pace that takes them, steering at a
 * point ahead that grows with speed. Without encounters: this pins the trial alone.
 */
function botDrive(id: string, car: string, opts: { encounters?: boolean } = {}): Drive {
  const s = C.createWorldState(W, undefined, { encounters: opts.encounters ?? false });
  const k = courseIndex(id);
  const c = W.trials[k]!;
  const path = pathOf(id);
  const heading = OW.headingToward(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z);
  const vi = atWheel(s, car, c.start.x, c.start.z, heading);
  const v = s.vehicles[vi]!;
  const log: string[] = [];
  const gates: number[] = [];
  step(s);
  expect(C.focusFor(W, s)).toEqual({ kind: "trial", index: k, prompt: "Start trial" });
  step(s, { interact: true }, 1, log);
  expect(s.trial).toMatchObject({ id: k, active: true, next: 0 });
  expect(s.player.mode).toBe("drive");
  const top = VR.kinds[v.kind].topMilliPerSecond;
  const last = path.length - 1;
  let near = 0;
  let ticks = -1;
  for (let t = 0; t < 120 * HZ && ticks < 0; t += 1) {
    for (let j = near; j <= Math.min(last, near + 6); j += 1) if (flat(path[j]!.x, path[j]!.z, v.x, v.z) < flat(path[near]!.x, path[near]!.z, v.x, v.z)) near = j;
    const look = Math.max(10 * M, (Math.abs(v.speed) * 6) / 10);
    let ahead = near;
    let along = 0;
    while (ahead < last && along < look) {
      along += flat(path[ahead + 1]!.x, path[ahead + 1]!.z, path[ahead]!.x, path[ahead]!.z);
      ahead += 1;
    }
    // The bend in the next 30 m.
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
    const throttle = v.speed > pace ? -STICK : STICK;
    const steer = Math.max(-STICK, Math.min(STICK, Math.round((bearing(v, path[ahead]!.x, path[ahead]!.z) / 0.35) * STICK)));
    step(s, { moveZ: throttle, moveX: steer, sprint: turn < 0.15 }, 1, log);
    for (const e of s.events) {
      if (e.kind === "trial-checkpoint") gates.push(e.index);
      if (e.kind === "trial-finish") ticks = e.ticks!;
      if (e.kind === "trial-reset" || e.kind === "trial-quit") throw new Error(`${id} in ${car}: ${e.kind} at gate ${s.trial.next}, car at (${v.x}, ${v.z})`);
    }
  }
  return { s, ticks, log, gates, car };
}

/** The bot's best run on a course: every car it may race in, the fastest (the first on a tie). */
function botBest(id: string): Drive {
  let best: Drive | null = null;
  for (const car of BOT_CARS[id]!) {
    const d = botDrive(id, car);
    if (d.ticks > 0 && (!best || d.ticks < best.ticks)) best = d;
  }
  return best!;
}

/** Gold: the bot's best plus a second, rounded up to a half second; silver 15% over, bronze 35% over, each rounded up to a half second. */
const halfUp = (ticks: number): number => Math.ceil(ticks / 30) * 30;
const medalsFor = (bot: number): { gold: number; silver: number; bronze: number } => {
  const gold = halfUp(bot + HZ);
  return { gold, silver: halfUp((gold * 115) / 100), bronze: halfUp((gold * 135) / 100) };
};

/** Moves the main chain on (advanceQuest) until quest `id` is at stage `k`. */
function advanceTo(s: State, id: string, k: number): void {
  for (let guard = 0; guard < 60; guard += 1) {
    const q = questOf(s, id);
    if (q.status === "active" && q.stage === k) return;
    const main = S.quests.find((d, i) => d.main && s.story.quests[i]!.status === "active")!;
    C.advanceQuest(sc, s, main.id);
  }
  throw new Error(`never reached ${id} stage ${k}`);
}

/* ------------------------------------------------------------------ content */

describe("chapter 1 side activities: content", () => {
  it("lays Juniper's three driving courses on the roads: starts and gates on the carriageway, the kinds they allow, the medals", () => {
    expect(W.trials.map((t) => t.id)).toEqual([TI.nineLives, TI.coast, TI.pipeline, TI.hill]);
    expect(course(TI.nineLives).drive).toBeUndefined();
    expect(course(TI.nineLives).medals!.gold).toBe(C.CH1_NINE_LIVES_PAR_TICKS);
    const crew = S.npcs.flatMap((n) => n.spots);
    for (const id of [TI.coast, TI.pipeline, TI.hill]) {
      const c = course(id);
      expect(c.giver, id).toBe("Juniper");
      expect(c.drive, id).toBeDefined();
      expect(c.medals!.gold).toBeLessThan(c.medals!.silver);
      expect(c.medals!.silver).toBeLessThan(c.medals!.bronze);
      expect(c.medalScrap).toEqual([10, 15, 25]);
      const pts = [c.start, ...c.checkpoints];
      for (const p of pts) {
        // On a road's carriageway (its centreline within a metre), at its height, clear of every crew member's spot.
        const d = Math.min(...W.roads.map((r) => C.nearestOnRoad(r, p.x, p.z).distance));
        expect(d, `${id} ${JSON.stringify(p)}`).toBeLessThanOrEqual(M);
        expect(Math.abs(p.y - OW.standY(world, p.x, p.z)), `${id} y`).toBeLessThan(1500);
        for (const n of crew) expect(flat(n.x, n.z, p.x, p.z), `${id} by ${n.label}`).toBeGreaterThan(10 * M);
      }
      // Gates 20 to 80 m apart (the hairpins' closest), the whole course (gate to gate) 240 to 450 m.
      let len = 0;
      for (let k = 1; k < pts.length; k += 1) {
        const g = flat(pts[k]!.x, pts[k]!.z, pts[k - 1]!.x, pts[k - 1]!.z);
        expect(g, `${id} gate ${k}`).toBeGreaterThan(20 * M);
        expect(g, `${id} gate ${k}`).toBeLessThan(80 * M);
        len += g;
      }
      expect(len, id).toBeGreaterThan(240 * M);
      expect(len, id).toBeLessThan(450 * M);
      // On foot a driving course's ring starts nothing.
      expect(C.trialStartAt(W.trials, c.start.x, c.start.y, c.start.z)).toBe(-1);
      expect(C.trialAllows(c, "boat")).toBe(false);
      console.info(`${c.name}: ${Math.round(len / M)} m, ${c.checkpoints.length} gates, ${c.drive!.kinds?.join("/") ?? "any car"}, gold ${c.medals!.gold / HZ} s, silver ${c.medals!.silver / HZ} s, bronze ${c.medals!.bronze / HZ} s`);
    }
    expect(course(TI.pipeline).drive!.kinds).toEqual(["suv", "pickup"]);
    expect(C.trialAllows(course(TI.pipeline), "sports")).toBe(false);
    expect(C.trialAllows(course(TI.coast), "truck")).toBe(true);
    // Every start ring is clear of every parked vehicle (Interact there gets you in, never starts a trial on foot).
    for (const id of [TI.coast, TI.pipeline, TI.hill]) for (const v of W.spawns.vehicles) expect(flat(v.x, v.z, course(id).start.x, course(id).start.z), `${id} by ${v.id}`).toBeGreaterThan(12 * M);
  });

  it("puts six shoals in the water: the pier's two in a cast's reach of its deck, four out at sea, all one sea with the boats; six species that all bite somewhere", () => {
    expect(F.shoals.map((x) => `${x.id}:${x.from}`)).toEqual(["pier-shallows:pier", "pier-end:pier", "cove-mouth:boat", "east-reef:boat", "sea-stacks:boat", "sea-caves:boat"]);
    const pier = byId(W.piers, "cove-pier");
    const deck: P2[] = [];
    for (let t = 0; t <= 100; t += 2) for (const off of [-1, 0, 1]) {
      const len = flat(pier.a.x, pier.a.z, pier.b.x, pier.b.z);
      const nx = (pier.b.z - pier.a.z) / len;
      const nz = -(pier.b.x - pier.a.x) / len;
      deck.push({ x: Math.round(pier.a.x + ((pier.b.x - pier.a.x) * t) / 100 + nx * off * (pier.halfWidth - 500)), z: Math.round(pier.a.z + ((pier.b.z - pier.a.z) * t) / 100 + nz * off * (pier.halfWidth - 500)) });
    }
    for (const sh of F.shoals) {
      // Deep enough for a boat to sit in.
      expect(sh.depth, sh.id).toBeGreaterThanOrEqual(VR.boatDepthMilli);
      const reach = Math.min(...deck.map((p) => flat(p.x, p.z, sh.x, sh.z)));
      if (sh.from === "pier") {
        expect(reach, sh.id).toBeLessThan(FR.castReachMilli - 1500);
        // A boat can sit on it too.
        expect(OW.vehicleGround(world, VR, "boat", sh.x, sh.z, 0, world.waterMilli, 0), sh.id).not.toBeNull();
      } else expect(reach, sh.id).toBeGreaterThan(FR.castReachMilli + 5 * M);
    }
    // One sea: a flood over the cells a boat floats in, from Meltwater Cove's boat, reaches every shoal and the sea-cave boat.
    const f = world.field;
    const N = f.cellsX;
    const seen = new Uint8Array(N * f.cellsZ);
    const cell = (x: number, z: number): number => Math.floor((z - f.originZMilli) / f.cellMilli) * N + Math.floor((x - f.originXMilli) / f.cellMilli);
    const deep = (c: number): boolean => OW.heightAt(f, f.originXMilli + (c % N) * f.cellMilli + f.cellMilli / 2, f.originZMilli + Math.floor(c / N) * f.cellMilli + f.cellMilli / 2) <= world.waterMilli - VR.boatDepthMilli - 50;
    const boat = byId(W.spawns.vehicles, "boat-coconut-cove");
    const todo = [cell(boat.x, boat.z)];
    seen[todo[0]!] = 1;
    while (todo.length > 0) {
      const c = todo.pop()!;
      const i = c % N;
      const j = Math.floor(c / N);
      for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]] as const) {
        if (a < 0 || b < 0 || a >= N || b >= f.cellsZ) continue;
        const k = b * N + a;
        if (seen[k] || !deep(k)) continue;
        seen[k] = 1;
        todo.push(k);
      }
    }
    const caves = byId(W.spawns.vehicles, "boat-sea-caves");
    expect(seen[cell(caves.x, caves.z)]).toBe(1);
    for (const sh of F.shoals) expect(seen[cell(sh.x, sh.z)], sh.id).toBe(1);
    // The species: six, each in some shoal; the perch never runs; the Sunfin only far out.
    expect(F.species.map((x) => x.id)).toEqual(C.CH1_SPECIES.map((x) => x.id));
    expect(F.species.length).toBe(6);
    F.species.forEach((sp, k) => expect(F.shoals.some((sh) => sh.fish.some((x) => x.species === k)), sp.id).toBe(true));
    expect(byId(F.species, "lagoon-perch").runTicks).toBe(0);
    const tuna = F.species.findIndex((x) => x.id === "sunfin-tuna");
    expect(F.shoals.filter((sh) => sh.fish.some((x) => x.species === tuna)).map((sh) => sh.from)).toEqual(["boat", "boat", "boat"]);
    // A broken fishing table doesn't resolve.
    expect(() => C.resolveFishing({ species: [], shoals: [{ id: "x", name: "X", district: null, x: 0, z: 0, radius: 1000, from: "boat", fish: [{ species: "nope", weight: 1 }] }] }, world)).toThrow(/water|species/);
  });

  it("adds three side quests after the rest, two skins and four lore entries (the outposts' quest and the golden tin's after them, two more skins, a fifth entry)", () => {
    expect(S.quests.slice(13).map((q) => `${q.id}:${q.giver}`)).toEqual([`${Q.trials}:juniper`, `${Q.fishing}:drift`, `${Q.network}:pema`, `${Q.outposts}:pema`, `${Q.goldenTin}:null`]);
    for (const q of S.quests.slice(13, 17)) expect(q.main === true || q.hidden === true || q.auto === true || q.starts !== undefined, q.id).toBe(false);
    expect(byId(S.quests, Q.goldenTin)).toMatchObject({ hidden: true });
    expect(S.cosmetics.map((c) => c.id)).toEqual(expect.arrayContaining([C.CH1_COSMETICS.racing, C.CH1_COSMETICS.goldFin]));
    expect(S.lore.map((l) => l.id)).toEqual(Object.values(C.CH1_LORE_IDS));
    for (const l of S.lore) expect(l.text.length, l.id).toBeLessThanOrEqual(C.LORE_MAX_CHARS);
    // The gold objectives show the medal times.
    expect(byId(byId(S.quests, Q.trials).stages, "gold").objectives.map((o) => o.text)).toEqual(["Gold on the Coast Road sprint (0:16.5)", "Gold on the Pipeline run (0:17.0)", "Gold on the Signal Hill climb (0:20.5)"]);
  });
});

/* ------------------------------------------------------------------ Boulder */

describe("chapter 1 side activities: Boulder decodes the fragments", () => {
  it("unlocks a lore entry at each turn-in (8, 16, 24), and at 24 the Signal skin", () => {
    const s = C.createWorldState(W);
    C.startQuest(sc, s, Q.fragments);
    const lore = (): string[] => C.loreJournal(S.lore, s).map((l) => l.id);
    const log: string[] = [];
    for (const [n, stage, entry] of [
      [8, 1, C.CH1_LORE_IDS.rollCall],
      [16, 3, C.CH1_LORE_IDS.secondSignal],
      [24, 5, C.CH1_LORE_IDS.core],
    ] as const) {
      s.inventory.fragments = n;
      step(s);
      expect(questOf(s, Q.fragments).stage, `${n}`).toBe(stage);
      // Not before the turn-in.
      expect(lore()).not.toContain(entry);
      const before = s.events.length;
      talkTo(s, "boulder");
      void before;
      step(s, {}, 1, log);
      expect(lore(), `${n}`).toContain(entry);
    }
    expect(lore()).toEqual([C.CH1_LORE_IDS.rollCall, C.CH1_LORE_IDS.secondSignal, C.CH1_LORE_IDS.core]);
    expect(questOf(s, Q.fragments).status).toBe("complete");
    expect(s.story.cosmetics.owned).toContain(C.CH1_COSMETICS.signal);
    expect(s.story.seen).toContain("boulder-frag24:4");
    expect(C.loreJournal(S.lore, s)[0]).toMatchObject({ title: "The roll call", from: "boulder" });
    // Each entry unlocked once (its "lore" event), never again.
    step(s, {}, 30, log);
    expect(s.side.lore).toEqual([...s.side.lore].sort());
    expect(s.side.lore.length).toBe(3);
  });

  it("raises each lore entry's event the tick it unlocks", () => {
    const s = C.createWorldState(W);
    C.startQuest(sc, s, Q.fragments);
    for (let k = 0; k < 6; k += 1) C.advanceQuest(sc, s, Q.fragments);
    step(s);
    expect(s.events.filter((e) => e.kind === "lore").map((e) => e.id)).toEqual([C.CH1_LORE_IDS.rollCall, C.CH1_LORE_IDS.secondSignal, C.CH1_LORE_IDS.core]);
    step(s);
    expect(kinds(s)).not.toContain("lore");
  });
});

/* ------------------------------------------------------------------ driving trials */

describe("chapter 1 side activities: Juniper's driving trials", () => {
  it("starts only at the wheel of a car the course allows, nearly stopped in its ring; Interact elsewhere still gets out", () => {
    const pc = course(TI.pipeline);
    const k = courseIndex(TI.pipeline);
    const path = pathOf(TI.pipeline);
    const heading = OW.headingToward(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z);
    // On foot in the ring: nothing to start.
    const foot = C.createWorldState(W, { x: pc.start.x, z: pc.start.z });
    expect(C.driveTrialInReach(W, foot)).toBe(-1);
    expect(C.focusFor(W, foot)?.kind ?? null).not.toBe("trial");
    // A sports car isn't allowed on the Pipeline run: Interact gets out.
    const sports = C.createWorldState(W, undefined, { encounters: false });
    atWheel(sports, "car-motor-pool-1", pc.start.x, pc.start.z, heading);
    step(sports);
    expect(C.focusFor(W, sports)).toBeNull();
    step(sports, { interact: true });
    expect(kinds(sports)).toContain("vehicle-exit");
    expect(sports.trial.active).toBe(false);
    // The SUV moving at 5 m/s: not yet.
    const s = C.createWorldState(W, undefined, { encounters: false });
    const vi = atWheel(s, "car-pump-station-2", pc.start.x, pc.start.z, heading);
    s.vehicles[vi]!.speed = 5000;
    expect(C.driveTrialInReach(W, s)).toBe(-1);
    s.vehicles[vi]!.speed = 0;
    step(s);
    expect(C.focusFor(W, s)).toEqual({ kind: "trial", index: k, prompt: "Start trial" });
    step(s, { interact: true });
    expect(kinds(s)).toEqual(expect.arrayContaining(["trial-start"]));
    expect(kinds(s)).not.toContain("vehicle-exit");
    expect(s.trial).toMatchObject({ id: k, active: true, next: 0, startTick: s.tick });
    expect(C.focusFor(W, s)).toEqual({ kind: "trial", index: k, prompt: "Restart trial" });
    // Drive on out of the ring, stop, and get out: the trial resets.
    step(s, { moveZ: STICK }, 2 * HZ);
    step(s, { moveZ: -STICK }, 2 * HZ);
    expect(C.driveTrialInReach(W, s)).toBe(-1);
    expect(s.trial.active).toBe(true);
    step(s, { interact: true });
    expect(kinds(s)).toEqual(expect.arrayContaining(["vehicle-exit", "trial-reset"]));
    expect(s.trial.active).toBe(false);
  });

  it("starts from the Pump Station's own pickup: walk to it, drive the 22 m to the ring, stop, Interact", () => {
    const s = C.createWorldState(W, undefined, { encounters: false });
    const pc = course(TI.pipeline);
    const vi = s.vehicles.findIndex((v) => v.id === "car-pump-station-1");
    const v = s.vehicles[vi]!;
    const [lx, lz] = OW.headingVector(v.heading + 1024);
    C.placePlayer(world, s, v.x + Math.round((lx * 2200) / 4096), v.z + Math.round((lz * 2200) / 4096), 0);
    C.syncWorld(W, s);
    step(s);
    expect(C.vehicleInReach(W, s)).toBe(vi);
    step(s, { interact: true });
    expect(s.player.mode).toBe("drive");
    let t = 0;
    for (; t < 20 * HZ && C.driveTrialInReach(W, s) < 0; t += 1) {
      const near = flat(v.x, v.z, pc.start.x, pc.start.z) < 3 * M;
      step(s, { moveZ: near ? (v.speed > 0 ? -STICK : 0) : v.speed > 3000 ? 0 : STICK, moveX: Math.max(-STICK, Math.min(STICK, Math.round((bearing(v, pc.start.x, pc.start.z) / 0.35) * STICK))) });
    }
    expect(C.driveTrialInReach(W, s)).toBe(courseIndex(TI.pipeline));
    step(s, { interact: true });
    expect(s.trial).toMatchObject({ id: courseIndex(TI.pipeline), active: true });
    expect(t / HZ).toBeLessThan(15);
  });

  it("resets more than 30 m off the line, and on a drop press at the wheel it quits", () => {
    const c = course(TI.coast);
    const path = pathOf(TI.coast);
    const heading = OW.headingToward(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z);
    const s = C.createWorldState(W, undefined, { encounters: false });
    atWheel(s, "car-motor-pool-1", c.start.x, c.start.z, heading);
    step(s, { interact: true });
    expect(s.trial.active).toBe(true);
    // 25 m to the east of the line is still on course; 35 m isn't.
    atWheel(s, "car-motor-pool-1", c.start.x + 25 * M, c.start.z - 20 * M, heading);
    step(s);
    expect(s.trial.active).toBe(true);
    atWheel(s, "car-motor-pool-1", c.start.x + 35 * M, c.start.z - 20 * M, heading);
    step(s);
    expect(kinds(s)).toContain("trial-reset");
    expect(s.trial.active).toBe(false);
    atWheel(s, "car-motor-pool-1", c.start.x, c.start.z, heading);
    step(s, { interact: true });
    expect(s.trial.active).toBe(true);
    step(s, { drop: true });
    expect(kinds(s)).toContain("trial-quit");
    expect(s.player.mode).toBe("drive");
  });

  it("keeps each course's best, and pays a medal's scrap once, when first reached", () => {
    const s = C.createWorldState(W);
    const k = courseIndex(TI.hill);
    const c = course(TI.hill);
    const pay = (ticks: number): { scrap: number; medals: number[] } => {
      const before = C.trialBest(s, k);
      const scrap = s.inventory.scrap;
      s.events = [];
      C.recordTrial(W.trials, s, k, ticks, before);
      return { scrap: s.inventory.scrap - scrap, medals: s.events.filter((e) => e.kind === "trial-medal").map((e) => e.amount!) };
    };
    expect(pay(c.medals!.bronze + 1)).toEqual({ scrap: 0, medals: [] });
    expect(C.trialBest(s, k)).toBe(c.medals!.bronze + 1);
    expect(pay(c.medals!.bronze)).toEqual({ scrap: 10, medals: [1] });
    expect(pay(c.medals!.bronze - 10)).toEqual({ scrap: 0, medals: [] });
    // A slower run keeps the best.
    expect(pay(c.medals!.bronze + 500)).toEqual({ scrap: 0, medals: [] });
    expect(C.trialBest(s, k)).toBe(c.medals!.bronze - 10);
    // Straight to gold from bronze: silver's and gold's.
    expect(pay(c.medals!.gold)).toEqual({ scrap: 40, medals: [3] });
    expect(C.medalOf(c, C.trialBest(s, k))).toBe(3);
    expect(pay(c.medals!.gold - 100)).toEqual({ scrap: 0, medals: [] });
    // Another course's start leaves this one's best (the tracker's best is that course's own).
    const coast = courseIndex(TI.coast);
    const path = pathOf(TI.coast);
    atWheel(s, "car-motor-pool-1", course(TI.coast).start.x, course(TI.coast).start.z, OW.headingToward(path[1]!.x - path[0]!.x, path[1]!.z - path[0]!.z));
    step(s, { interact: true });
    expect(s.trial).toMatchObject({ id: coast, active: true, bestTicks: -1 });
    expect(C.trialBest(s, k)).toBe(c.medals!.gold - 100);
    const views = C.trialViews(W, s);
    expect(views.map((v) => [v.id, v.medal, v.drive])).toEqual([
      [TI.nineLives, 0, false],
      [TI.coast, 0, true],
      [TI.pipeline, 0, true],
      [TI.hill, 3, true],
    ]);
    expect(views[coast]!.next).toBe(0);
    expect(views[coast]!.clock).toBe(0);
  });

  it("is driven start to finish on every course by a scripted driver, every gate in order, its best run setting the medals (pinned, the same twice)", () => {
    const hashes: Record<string, string> = {};
    for (const id of [TI.coast, TI.pipeline, TI.hill]) {
      const k = courseIndex(id);
      const c = course(id);
      const one = botBest(id);
      const two = botDrive(id, one.car);
      expect(two.ticks, id).toBe(one.ticks);
      expect(two.log, id).toEqual(one.log);
      expect(C.stateHash(two.s), id).toBe(C.stateHash(one.s));
      expect(one.gates, id).toEqual(c.checkpoints.map((_, i) => i));
      expect(one.s.trial, id).toMatchObject({ id: k, active: false, next: c.checkpoints.length, lastTicks: one.ticks, bestTicks: one.ticks });
      expect(one.s.side.bests[k], id).toBe(one.ticks);
      // The medals are the bot's best plus margins; the bot itself takes gold (all three medals' scrap, once).
      expect(C.CH1_TRIAL_MEDALS[id as keyof typeof C.CH1_TRIAL_MEDALS], id).toEqual(medalsFor(one.ticks));
      expect(one.log.filter((e) => e.split(":")[1] === "trial-medal"), id).toEqual([`${one.s.tick}:trial-medal:${k}:${id}:3`]);
      expect(one.s.inventory.scrap, id).toBe(50);
      hashes[id] = C.stateHash(one.s);
      console.info(`${c.name}: the bot's best ${(one.ticks / HZ).toFixed(2)} s (${one.ticks} ticks) in ${one.car}, hash ${hashes[id]}`);
    }
    // Change only on purpose (the courses, the vehicles' rules, the sim, the roads).
    expect(hashes).toEqual({ [TI.coast]: "adad83e1", [TI.pipeline]: "61970e07", [TI.hill]: "3f4155a6" });
  });

  it("runs Juniper's quest: her offer, the three finished, three golds, the Racing stripe", () => {
    const s = C.createWorldState(W);
    const pick = (): string => S.dialogue.conversations[C.pickConversation(S.dialogue, s, sc.npcIndex.juniper!)]!.id;
    expect(pick()).toBe("juniper-idle");
    advanceTo(s, Q.signal, 0);
    expect(pick()).toBe("juniper-trials-offer");
    talkTo(s, "juniper", [1]);
    expect(questOf(s, Q.trials).status).toBe("inactive");
    talkTo(s, "juniper", [0]);
    expect(questOf(s, Q.trials)).toMatchObject({ status: "active", stage: 0 });
    expect(pick()).toBe("juniper-trials-coach");
    expect(C.trackQuest(sc, s, Q.trials)).toBe(true);
    expect(C.compassTarget(sc, s)).toMatchObject({ objective: "coast", x: course(TI.coast).start.x, z: course(TI.coast).start.z });
    const M3 = [TI.coast, TI.pipeline, TI.hill].map((id) => [courseIndex(id), course(id).medals!] as const);
    for (const [k, m] of M3) s.side.bests[k] = m.bronze;
    step(s);
    expect(questOf(s, Q.trials).stage).toBe(1);
    for (const [k, m] of M3.slice(0, 2)) s.side.bests[k] = m.gold;
    step(s);
    expect(questOf(s, Q.trials).stage).toBe(1);
    expect(C.questView(sc, s, sc.questIndex[Q.trials]!).objectives.map((o) => o.done)).toEqual([true, true, false]);
    s.side.bests[M3[2]![0]] = M3[2]![1].gold;
    step(s);
    expect(questOf(s, Q.trials).stage).toBe(2);
    expect(pick()).toBe("juniper-trials-report");
    const scrap = s.inventory.scrap;
    talkTo(s, "juniper");
    expect(questOf(s, Q.trials).status).toBe("complete");
    expect(s.inventory.scrap).toBe(scrap + 50);
    expect(s.story.cosmetics.owned).toContain(C.CH1_COSMETICS.racing);
    expect(C.tallyCount(sc, s, "golds")).toBe(3);
  });
});

/* ------------------------------------------------------------------ fishing */

const shoalIndex = (id: string): number => F.shoals.findIndex((x) => x.id === id);

/** Stands the player on the cove pier's deck `t` of the way out, by its north edge, facing the pier's shallows. */
function onPier(s: State, t = 0.6): void {
  const pier = byId(W.piers, "cove-pier");
  const len = flat(pier.a.x, pier.a.z, pier.b.x, pier.b.z);
  const nx = (pier.b.z - pier.a.z) / len;
  const nz = -(pier.b.x - pier.a.x) / len;
  const x = Math.round(pier.a.x + (pier.b.x - pier.a.x) * t + nx * (pier.halfWidth - 500));
  const z = Math.round(pier.a.z + (pier.b.z - pier.a.z) * t + nz * (pier.halfWidth - 500));
  const sh = F.shoals[shoalIndex("pier-shallows")]!;
  C.placePlayer(world, s, x, z, OW.aimToward(sh.x - x, sh.z - z));
  C.syncWorld(W, s);
  step(s);
  expect(s.player.body.y, "on the deck").toBe(pier.a.y);
}

const withRod = (s: State): void => {
  C.setFlag(s.flags, C.CH1_FISHING_FLAG);
};

interface Session {
  log: string[];
  outcome: string;
  species: string | null;
  maxTension: number;
  minTension: number;
}

/**
 * The scripted angler, from a line just cast: waits, presses at the bite, then holds while the
 * tension is under 640 and lets go over it, until the fish is landed or lost. `hook: false`
 * never hooks it; `hold`: "always" or "never" once hooked.
 */
function angle(s: State, o: { hook?: boolean; hold?: "always" | "never" | "bot" } = {}): Session {
  const log: string[] = [];
  let outcome = "";
  let species: string | null = null;
  let maxTension = 0;
  let minTension = 1000;
  for (let t = 0; t < 60 * HZ && s.side.fishing; t += 1) {
    const f = s.side.fishing;
    let i: Input = {};
    if (f.phase === "bite" && o.hook !== false) i = { interact: true };
    else if (f.phase === "reel") {
      const hold = o.hold ?? "bot";
      i = { interactHeld: hold === "always" || (hold === "bot" && f.tension < 640) };
    }
    step(s, i, 1, log);
    const g = s.side.fishing;
    if (g && g.phase === "reel") {
      maxTension = Math.max(maxTension, g.tension);
      minTension = Math.min(minTension, g.tension);
    }
    for (const e of s.events) {
      if (e.kind === "fish-catch") {
        outcome = "catch";
        species = e.id!;
      }
      if (e.kind === "fish-lost") outcome = e.text!;
    }
  }
  return { log, outcome, species, maxTension, minTension };
}

describe("chapter 1 side activities: Drift's fishing", () => {
  it("casts only with his rod: from the pier facing a pier shoal, from a boat stopped in any shoal", () => {
    const s = C.createWorldState(W);
    onPier(s);
    const k = shoalIndex("pier-shallows");
    expect(C.castInReach(W, s)).toBe(-1);
    expect(C.focusFor(W, s)).toBeNull();
    withRod(s);
    expect(C.castInReach(W, s)).toBe(k);
    expect(C.focusFor(W, s)).toEqual({ kind: "fish", index: k, id: "pier-shallows", name: "Pier shallows", prompt: "Cast" });
    // Facing the beach: nothing.
    const yaw = s.player.body.yaw;
    s.player.body.yaw = (yaw + 128) % 256;
    expect(C.castInReach(W, s)).toBe(-1);
    s.player.body.yaw = yaw;
    // Out at sea in a boat: in a shoal's radius and nearly stopped.
    const b = C.createWorldState(W, undefined, { encounters: false });
    withRod(b);
    const mouth = F.shoals[shoalIndex("cove-mouth")]!;
    const bi = atWheel(b, "boat-coconut-cove", mouth.x + 4 * M, mouth.z, 0);
    expect(C.castInReach(W, b)).toBe(shoalIndex("cove-mouth"));
    expect(C.focusFor(W, b)).toEqual({ kind: "fish", index: shoalIndex("cove-mouth"), id: "cove-mouth", name: "Meltwater Cove mouth", prompt: "Cast" });
    b.vehicles[bi]!.speed = 3000;
    expect(C.castInReach(W, b)).toBe(-1);
    b.vehicles[bi]!.speed = 0;
    // A cast from the boat: the boat stays put, the line goes out.
    step(b, { interact: true });
    expect(kinds(b)).toContain("fish-cast");
    expect(b.side.fishing).toMatchObject({ shoal: shoalIndex("cove-mouth"), vehicle: bi, phase: "cast", castTick: b.tick });
    expect(b.player.mode).toBe("drive");
    // The pier: Interact casts; while the line is out the stick moves nothing and nothing else is on offer.
    step(s, { interact: true });
    expect(s.side.fishing).toMatchObject({ shoal: k, vehicle: -1, phase: "cast" });
    const at = { ...s.player.body };
    step(s, { moveX: STICK, sprint: true }, 30);
    expect([s.player.body.x, s.player.body.z]).toEqual([at.x, at.z]);
    expect(C.focusFor(W, s)).toBeNull();
    expect(C.fishingView(F, s)).toMatchObject({ shoal: "pier-shallows", phase: "cast", boat: false, hookLeft: -1 });
  });

  it("fixes what bites and when by the cast's tick and the shoal", () => {
    for (const sh of F.shoals) {
      const k = shoalIndex(sh.id);
      const seen = new Map<number, number>();
      for (let tick = 0; tick < 2000; tick += 1) {
        const a = C.biteFor(F, k, tick);
        expect(C.biteFor(F, k, tick)).toEqual(a);
        expect(a.ticks).toBeGreaterThanOrEqual(FR.castTicks + FR.biteMinTicks);
        expect(a.ticks).toBeLessThan(FR.castTicks + FR.biteMinTicks + FR.biteSpanTicks);
        seen.set(a.species, (seen.get(a.species) ?? 0) + 1);
      }
      // Every fish of the shoal bites, about as often as its weight says.
      for (const f of sh.fish) expect(Math.abs((seen.get(f.species) ?? 0) / 2000 - f.weight / sh.totalWeight), `${sh.id} ${f.species}`).toBeLessThan(0.05);
      expect([...seen.keys()].every((x) => sh.fish.some((f) => f.species === x))).toBe(true);
    }
    // In the sim: the bite comes on the tick the cast fixed.
    const s = C.createWorldState(W);
    withRod(s);
    onPier(s);
    step(s, { interact: true });
    const f = s.side.fishing!;
    const want = C.biteFor(F, f.shoal, f.castTick);
    expect(f.biteTick).toBe(f.castTick + want.ticks);
    expect(f.species).toBe(want.species);
    let bite = -1;
    for (let t = 0; t < 10 * HZ && bite < 0; t += 1) {
      step(s);
      if (kinds(s).includes("fish-bite")) bite = s.tick;
    }
    expect(bite).toBe(f.castTick + want.ticks);
  });

  it("lands a fish: hooked at the bite, reeled holding and letting go to keep the tension in the band; the catch log, a new species' scrap once", () => {
    const s = C.createWorldState(W);
    withRod(s);
    onPier(s);
    const caught: string[] = [];
    let scrapPaid = 0;
    for (let n = 0; n < 12 && (caught.length < 2 || new Set(caught).size === caught.length); n += 1) {
      const scrap = s.inventory.scrap;
      step(s, { interact: true });
      expect(kinds(s)).toContain("fish-cast");
      const r = angle(s);
      expect(r.outcome, r.log.slice(-5).join(" ")).toBe("catch");
      expect(r.maxTension).toBeLessThanOrEqual(FR.tensionMax);
      expect(r.minTension).toBeGreaterThanOrEqual(FR.tensionMin);
      const order = r.log.map((e) => e.split(":")[1]).filter((k) => k !== "fish-tension" && k !== "item" && k !== "fish-run");
      expect(order).toEqual(["fish-land", "fish-bite", "fish-hook", "fish-catch"]);
      const sp = byId(F.species, r.species!);
      const first = !caught.includes(sp.id);
      expect(s.inventory.scrap - scrap, sp.id).toBe(first ? sp.scrap : 0);
      if (first) scrapPaid += sp.scrap;
      const n = s.side.catches[F.species.indexOf(sp)]!;
      expect(r.log.filter((e) => e.includes(":fish-catch:")).map((e) => e.split(":").slice(2).join(":"))).toEqual([`${F.species.indexOf(sp)}:${sp.id}${first ? ":new" : ""}:${n}`]);
      caught.push(sp.id);
    }
    // A species caught twice paid once.
    expect(new Set(caught).size).toBeLessThan(caught.length);
    expect(s.inventory.scrap).toBe(scrapPaid);
    const log = C.catchLog(F, s);
    for (const e of log) {
      const n = caught.filter((x) => x === e.id).length;
      expect(e.caught, e.id).toBe(n);
      expect(e.name === null, e.id).toBe(n === 0);
    }
    expect(C.speciesCaught(F, s)).toBe(new Set(caught).size);
    expect(log.find((e) => e.id === "sunfin-tuna")!.shoals).toEqual(["Motor Pool reef", "The sea stacks", "Sea-cave coves"]);
  });

  it("loses one every other way: missed, snapped, slack, reeled in, a hit, too long, a respawn", () => {
    const fresh = (): State => {
      const s = C.createWorldState(W, undefined, { encounters: false });
      withRod(s);
      onPier(s);
      step(s, { interact: true });
      return s;
    };
    expect(angle(fresh(), { hook: false }).outcome).toBe("missed");
    const snap = angle(fresh(), { hold: "always" });
    expect(snap.outcome).toBe("snap");
    expect(angle(fresh(), { hold: "never" }).outcome).toBe("slack");
    // A missed bite goes on the tick its window closes.
    const m = fresh();
    const f = m.side.fishing!;
    const r = angle(m, { hook: false });
    expect(r.log.find((e) => e.includes("fish-lost"))!.startsWith(`${f.biteTick + FR.hookTicks}:`)).toBe(true);
    // A jump reels in.
    const j = fresh();
    step(j, { jump: true });
    expect(j.side.fishing).toBeNull();
    expect(j.events.find((e) => e.kind === "fish-lost")!.text).toBe("reeled-in");
    expect(j.player.body.vy).toBe(0);
    // A hit.
    const h = fresh();
    h.player.hp -= 10;
    step(h);
    expect(h.events.find((e) => e.kind === "fish-lost")!.text).toBe("hit");
    // Too long on the line.
    const a = fresh();
    for (let t = 0; t < 10 * HZ && a.side.fishing!.phase !== "bite"; t += 1) step(a);
    step(a, { interact: true });
    expect(a.side.fishing!.phase).toBe("reel");
    a.side.fishing!.hookTick = a.tick - FR.reelTicks;
    step(a, { interactHeld: true });
    expect(a.events.find((e) => e.kind === "fish-lost")!.text).toBe("away");
    // A respawn.
    const d = fresh();
    C.respawnAtBeacon(W, d);
    expect(d.side.fishing).toBeNull();
    expect(d.events.find((e) => e.kind === "fish-lost")!.text).toBe("respawn");
    expect(C.catchLog(F, d).every((e) => e.caught === 0)).toBe(true);
  });

  it("is fished from a boat at the sea stacks by a scripted angler, three casts, the same twice (pinned)", () => {
    const session = (): { s: State; log: string[]; got: string[] } => {
      const s = C.createWorldState(W, undefined, { encounters: false });
      withRod(s);
      const st = F.shoals[shoalIndex("sea-stacks")]!;
      atWheel(s, "boat-coconut-cove", st.x, st.z, 1024);
      const log: string[] = [];
      const got: string[] = [];
      for (let n = 0; n < 3; n += 1) {
        step(s, {}, 17 + n * 5);
        step(s, { interact: true }, 1, log);
        const r = angle(s);
        log.push(...r.log);
        got.push(r.outcome === "catch" ? r.species! : r.outcome);
      }
      return { s, log, got };
    };
    const one = session();
    const two = session();
    expect(two.log).toEqual(one.log);
    expect(C.stateHash(two.s)).toBe(C.stateHash(one.s));
    expect(one.got.every((g) => F.species.some((x) => x.id === g))).toBe(true);
    expect(one.log.some((e) => e.includes("fish-run"))).toBe(true);
    console.info(`sea stacks: ${one.got.join(", ")}; ${one.s.tick} ticks, scrap ${one.s.inventory.scrap}, hash ${C.stateHash(one.s)}`);
    // Change only on purpose (the fishing rules, the species, the shoals, the sim).
    expect(one.got).toEqual(["lighthouse-eel", "cave-grouper", "lighthouse-eel"]);
    expect(C.stateHash(one.s)).toBe("8e64324b");
  });

  it("runs Drift's quest: his rod, a first fish, all six, the Gold Fin", () => {
    const s = C.createWorldState(W);
    const pick = (): string => S.dialogue.conversations[C.pickConversation(S.dialogue, s, sc.npcIndex.drift!)]!.id;
    advanceTo(s, Q.wheels, 0);
    expect(pick()).toBe("chow-fish-offer");
    talkTo(s, "drift", [1]);
    expect(questOf(s, Q.fishing).status).toBe("inactive");
    expect(C.hasFlag(s.flags, C.CH1_FISHING_FLAG)).toBe(false);
    talkTo(s, "drift", [0]);
    expect(C.hasFlag(s.flags, C.CH1_FISHING_FLAG)).toBe(true);
    expect(questOf(s, Q.fishing)).toMatchObject({ status: "active", stage: 0 });
    expect(pick()).toBe("chow-fish-tips");
    expect(C.trackQuest(sc, s, Q.fishing)).toBe(true);
    const sh = F.shoals[shoalIndex("pier-shallows")]!;
    expect(C.compassTarget(sc, s)).toMatchObject({ x: sh.x, z: sh.z, objective: "first" });
    s.side.catches[0] = 1;
    step(s);
    expect(questOf(s, Q.fishing).stage).toBe(1);
    expect(C.questView(sc, s, sc.questIndex[Q.fishing]!).objectives[0]).toMatchObject({ progress: 1, of: 6 });
    s.side.catches = F.species.map(() => 1);
    step(s);
    expect(questOf(s, Q.fishing).stage).toBe(2);
    expect(pick()).toBe("chow-fish-report");
    const scrap = s.inventory.scrap;
    talkTo(s, "drift");
    expect(questOf(s, Q.fishing).status).toBe("complete");
    expect(s.inventory.scrap).toBe(scrap + 40);
    expect(s.story.cosmetics.owned).toContain(C.CH1_COSMETICS.goldFin);
  });
});

/* ------------------------------------------------------------------ Pema's beacons */

/** Lights beacon `id` the way a player does: on its spot, facing it, Interact. */
function lightBeacon(s: State, id: string): void {
  const b = byId(O.beacons, id);
  C.placePlayer(world, s, b.spot.x, b.spot.z, OW.aimToward(b.at.x - b.spot.x, b.at.z - b.spot.z));
  C.syncWorld(W, s);
  step(s);
  step(s, { interact: true });
  expect(C.beaconLit(W, s, id), id).toBe(true);
}

describe("chapter 1 side activities: Pema's beacon network", () => {
  it("lights all six for a flask slot and a lore line; the compass points at the nearest unlit one", () => {
    const s = C.createWorldState(W);
    const pick = (): string => S.dialogue.conversations[C.pickConversation(S.dialogue, s, sc.npcIndex.pema!)]!.id;
    advanceTo(s, Q.safehouse, 0);
    // Pema moves to the safehouse on the tick after.
    step(s);
    expect(pick()).toBe("pema-network-offer");
    talkTo(s, "pema", [0]);
    expect(questOf(s, Q.network)).toMatchObject({ status: "active", stage: 0 });
    expect(C.trackQuest(sc, s, Q.network)).toBe(true);
    const ids = O.beacons.map((b) => b.id);
    for (const id of ids.slice(0, 5)) lightBeacon(s, id);
    expect(C.tallyCount(sc, s, "beacons")).toBe(5);
    expect(C.questView(sc, s, sc.questIndex[Q.network]!).objectives[0]).toMatchObject({ progress: 5, of: 6, done: false });
    const last = byId(O.beacons, ids[5]!);
    expect(C.compassTarget(sc, s)).toMatchObject({ x: last.at.x, z: last.at.z, objective: "light" });
    lightBeacon(s, ids[5]!);
    expect(questOf(s, Q.network).stage).toBe(1);
    expect(pick()).toBe("pema-network-report");
    const inv = { ...s.inventory };
    const log: string[] = [];
    talkTo(s, "pema");
    step(s, {}, 1, log);
    expect(questOf(s, Q.network).status).toBe("complete");
    expect(s.inventory.maxFlasks).toBe(inv.maxFlasks + 1);
    expect(s.inventory.flasks).toBe(inv.flasks + 1);
    expect(s.inventory.scrap).toBe(inv.scrap + 30);
    expect(s.side.lore).toContain(C.CH1_LORE_IDS.network);
    expect(C.loreJournal(S.lore, s).map((l) => l.id)).toEqual([C.CH1_LORE_IDS.network]);
  });
});

/* ------------------------------------------------------------------ 100% */

/** A state with everything done: every quest complete, every cache, log, beacon, fragment, crew flag and tin taken, gold on every course, every species, every camp, outpost and boss cleared, the Undercroft found. */
function everything(): State {
  const s = C.createWorldState(W);
  S.quests.forEach((d, i) => Object.assign(s.story.quests[i]!, { status: "complete", stage: d.stages.length, done: [], progress: [], base: [] }));
  O.interactables.forEach((it, i) => {
    if (it.kind === "cache" || it.kind === "log" || it.kind === "beacon" || it.kind === "crew-flag" || it.kind === "tin") s.props.used[i] = 1;
  });
  s.props.fragments = s.props.fragments.map(() => 1);
  W.trials.forEach((c, k) => (s.side.bests[k] = c.medals!.gold));
  s.side.catches = F.species.map(() => 2);
  s.cleared = W.encounters.defs.filter((d) => d.kind === "camp" || d.kind === "boss" || d.kind === "outpost").map((d) => d.id).sort();
  for (const d of O.discoveries) C.setFlag(s.flags, d.flag);
  return s;
}

describe("chapter 1 side activities: 100%", () => {
  it("counts every category, weighted to 100: none of it in a new game", () => {
    const c = C.completion(W, C.createWorldState(W));
    expect(c.items.map((x) => [x.id, x.done, x.of, x.weight])).toEqual([
      ["main", 0, 8, 28],
      ["side", 0, 8, 13],
      ["caches", 0, 8, 7],
      ["fragments", 0, 24, 8],
      ["logs", 0, 11, 5],
      ["beacons", 0, 6, 6],
      ["trials", 0, 4, 4],
      ["medals", 0, 4, 7],
      ["species", 0, 6, 6],
      ["camps", 0, 8, 5],
      ["bosses", 0, 2, 5],
      ["outposts", 0, 5, 4],
      ["secrets", 0, 2, 2],
    ]);
    expect(Object.values(C.COMPLETION_WEIGHTS).reduce((a, b) => a + b, 0)).toBe(100);
    expect(c).toMatchObject({ points: 0, percent: 0 });
  });

  it("is 100 only when everything is done, and adds each category's share", () => {
    const s = everything();
    const all = C.completion(W, s);
    expect(all.items.every((x) => x.done === x.of)).toBe(true);
    expect(all).toMatchObject({ points: 100_000, percent: 100 });
    // One fragment short: 8 × 23/24 of the fragments' 8 points.
    const k = s.props.fragments.indexOf(1);
    s.props.fragments[k] = 0;
    expect(C.completion(W, s)).toMatchObject({ points: 100_000 - 8000 + Math.floor((8000 * 23) / 24), percent: 99 });
    s.props.fragments[k] = 1;
    // A silver instead of a gold.
    const hill = courseIndex(TI.hill);
    s.side.bests[hill] = course(TI.hill).medals!.silver;
    expect(C.completion(W, s).points).toBe(100_000 - 7000 / 4);
    s.side.bests[hill] = course(TI.hill).medals!.gold;
    // An outpost cleared but its flag not raised: not taken.
    const flag = O.interactables.findIndex((it) => it.kind === "crew-flag");
    s.props.used[flag] = 0;
    expect(C.completion(W, s).points).toBe(100_000 - 4000 + Math.floor((4000 * 4) / 5));
    s.props.used[flag] = 1;
    // The Undercroft not found (its tin taken all the same): one secret of two.
    s.flags = s.flags.filter((f) => f !== C.CH1_UNDERCROFT_FLAGS.found);
    expect(C.completion(W, s)).toMatchObject({ points: 99_000, percent: 99 });
    // A main chain half done, nothing else.
    const h = C.createWorldState(W);
    advanceTo(h, Q.pressure, 0);
    const c = C.completion(W, h);
    expect(c.items.find((x) => x.id === "main")!.done).toBe(4);
    expect(c.points).toBe(14_000);
    expect(c.percent).toBe(14);
  });

  it("reads the live state: a fish caught, a camp cleared, a trial finished", () => {
    const s = C.createWorldState(W);
    s.side.catches[2] = 1;
    s.cleared = ["crash-beach-boardwalk"];
    s.side.bests[courseIndex(TI.coast)] = course(TI.coast).medals!.bronze;
    const c = C.completion(W, s);
    const of = (id: string): [number, number] => {
      const x = c.items.find((i) => i.id === id)!;
      return [x.done, x.of];
    };
    expect([of("species"), of("camps"), of("trials"), of("medals")]).toEqual([
      [1, 6],
      [1, 8],
      [1, 4],
      [0, 4],
    ]);
    expect(c.points).toBe(Math.floor(6000 / 6) + Math.floor(5000 / 8) + Math.floor(4000 / 4));
  });
});

/* ------------------------------------------------------------------ saves */

describe("chapter 1 side activities: saves (v3)", () => {
  it("round-trips every course's best, the catch log and the lore; a line out isn't kept", () => {
    const s = C.createWorldState(W);
    W.trials.forEach((c, k) => (s.side.bests[k] = c.medals!.silver + k));
    s.trial = { id: courseIndex(TI.pipeline), active: false, next: 0, startTick: 0, bestTicks: course(TI.pipeline).medals!.silver + 2, lastTicks: -1 };
    s.side.catches = [3, 0, 1, 0, 0, 2];
    C.startQuest(sc, s, Q.fragments);
    for (let k = 0; k < 3; k += 1) C.advanceQuest(sc, s, Q.fragments);
    step(s);
    expect(s.side.lore).toEqual([C.CH1_LORE_IDS.rollCall]);
    withRod(s);
    onPier(s);
    step(s, { interact: true });
    expect(s.side.fishing).not.toBeNull();
    const save = C.snapshot(W, s);
    expect(save.trials).toEqual(Object.fromEntries(W.trials.map((c, k) => [c.id, c.medals!.silver + k])));
    expect(save.side).toEqual({ catches: { "lagoon-perch": 3, "silver-mackerel": 1, "sunfin-tuna": 2 }, lore: [C.CH1_LORE_IDS.rollCall] });
    const back = C.restore(W, JSON.stringify(save));
    expect(back.side.bests).toEqual(s.side.bests);
    expect(back.side.catches).toEqual(s.side.catches);
    expect(back.side.lore).toEqual(s.side.lore);
    expect(back.side.fishing).toBeNull();
    expect(C.persistentHash(W, back)).toBe(C.persistentHash(W, s));
    expect(C.completion(W, back)).toEqual(C.completion(W, s));
    // The restored state plays on: its lore doesn't fire again.
    step(back);
    expect(kinds(back)).not.toContain("lore");
  });

  it("reads a v3 save from before the side activities (none caught, the lore catching up), and drops a corrupt side field without throwing", () => {
    const s = C.createWorldState(W);
    C.startQuest(sc, s, Q.fragments);
    for (let k = 0; k < 6; k += 1) C.advanceQuest(sc, s, Q.fragments);
    const old = C.snapshot(W, s) as Partial<C.CampaignSaveV3>;
    delete old.side;
    const back = C.restore(W, JSON.stringify(old));
    expect(back.side.catches.every((n) => n === 0)).toBe(true);
    expect(back.side.lore).toEqual([]);
    step(back);
    expect(back.side.lore).toEqual([C.CH1_LORE_IDS.core, C.CH1_LORE_IDS.rollCall, C.CH1_LORE_IDS.secondSignal]);
    expect(back.events.filter((e) => e.kind === "lore").length).toBe(3);
    for (const side of ["x", 5, null, [], { catches: "x", lore: 3 }, { catches: { "sunfin-tuna": -3, "lagoon-perch": 2.5, nope: 4, "cave-grouper": 2 }, lore: [5, "lore-roll-call", "nope", "lore-roll-call"] }]) {
      const bad = { ...C.freshSave(), side };
      const r = C.restore(W, JSON.stringify(bad));
      expect(r.side.fishing, JSON.stringify(side)).toBeNull();
      if (typeof side === "object" && side !== null && !Array.isArray(side) && typeof side.catches === "object") {
        expect(r.side.catches).toEqual([0, 0, 0, 2, 0, 0]);
        expect(r.side.lore).toEqual(["lore-roll-call"]);
      } else expect(C.stateHash(r)).toBe(C.stateHash(C.createWorldState(W)));
    }
    // Trials by unknown ids, or negative, are left out.
    const t = C.restore(W, JSON.stringify({ ...C.freshSave(), trials: { nope: 5, [TI.coast]: -4, [TI.hill]: 900 } }));
    expect(t.side.bests).toEqual([-1, -1, -1, 900]);
  });
});
