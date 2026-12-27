/**
 * Chapter 1: the crew, dialogue and quests (src/campaign/story.ts, npcs.ts,
 * dialogue.ts, quests.ts, upgrades.ts, save.ts v3; the content in chapters/ch1/npcs.ts,
 * dialogue.ts, quests.ts, story.ts), at 60 Hz:
 *
 *   content       the cast, the conversations and the quests resolve (every line and choice leads
 *                 somewhere, every line short, every voice known); every talk point stands where a
 *                 body can stand, clear of solids, roads, the traversal, the beacons, the vehicles
 *                 and every interactable; the eight beats chain to the chapter's end
 *   dialogue      lines in order, a choice taken (by `choose`, or `choiceStep` and a press), lines
 *                 seen, the press guard, which conversation a talk point opens
 *   freeze        while a conversation is open the tick, foes, fuses and a rolling car all wait
 *   quests        every objective type moves a stage on (talk, flag, item, encounter, boss and a
 *                 boss's foe, trial, area at the wheel, any, all, optional), the rewards, the
 *                 tracker, the compass, the journal; a quest that starts on a condition
 *   talk points   the focus (faced, in reach, ranked against a lever and a beacon), the crew's
 *                 bodies (you slide round them, a car stops at them), spots by quest stage, absence
 *   upgrades      costs, the locked tier, buying; the damage, Rally's cooldown, the flask and
 *                 stamina in the combat context; cosmetics equipped only when owned
 *   saves         v3 round trip mid-story (quests, lines seen, talk points, upgrades, skins); a v2
 *                 save read as v3 with a new game's story; corrupt story fields dropped
 *   the chapter   a headless scripted run of the whole main chain, saving and resuming at every
 *                 beacon it rests at, to chapter-complete, pinned, the same twice
 */
import { describe, expect, it } from "vitest";
import { AIM_VECTORS, campaign as C, openWorld as OW } from "../src";
import { mainChain } from "./campaign-run";

const M = 1000;
const W = C.buildChapter1();
const world = W.world;
const cs = world.colliders;
const T = W.traversal;
const E = W.encounters;
const O = W.objects;
const HZ = world.rules.tickHz;
const STICK = world.rules.stickMax;
const RADIUS = world.rules.bodyRadiusMilli;
const cx = C.combatCtxOf(W);
const sc = C.storyCtxOf(W)!;
const S = W.story!;
const CR = cx.rules;
const Q = C.CH1_QUEST_IDS;
const NR = C.NPC_RULES_V1;
const MIN = C.DIALOGUE_RULES_V1.minTicks;

type Chapter = C.ChapterWorld;
type State = C.CampaignWorldState;
type Input = Partial<C.WorldInput>;
const input = (i: Input = {}): C.WorldInput => ({ ...C.NO_INPUT, ...i });
const flat = (ax: number, az: number, bx: number, bz: number): number => Math.sqrt((ax - bx) * (ax - bx) + (az - bz) * (az - bz));
const byId = <X extends { id: string }>(list: readonly X[], id: string): X => {
  const x = list.find((e) => e.id === id);
  if (!x) throw new Error(`no ${id}`);
  return x;
};
const encounter = (id: string): number => E.defs.findIndex((d) => d.id === id);
const foesOf = (e: number): number[] => Array.from({ length: E.count[e]! }, (_, k) => E.first[e]! + k);
const npc = (id: string): number => sc.npcIndex[id]!;
const questOf = (s: State, id: string): C.QuestState => s.story.quests[sc.questIndex[id]!]!;
const kinds = (s: State): string[] => s.events.map((e) => e.kind);

function step(s: State, i: Input | ((s: State) => Input) = {}, n = 1, ch: Chapter = W, log?: string[]): void {
  for (let k = 0; k < n; k += 1) {
    C.stepWorld(ch, s, input(typeof i === "function" ? i(s) : i));
    if (log) for (const e of s.events) log.push(`${e.kind}:${e.id ?? e.index}${e.text ? `:${e.text}` : ""}${e.amount !== undefined ? `:${e.amount}` : ""}`);
  }
}

/** Stands the player 1.3 m in front of talk point i (facing it) on the ground. */
function standBefore(s: State, i: number, ch: Chapter = W): void {
  const n = s.story.npcs[i]!;
  const [ax, az] = AIM_VECTORS[n.yaw]!;
  C.placePlayer(ch.world, s, n.x + Math.round((ax * 1300) / 4096), n.z + Math.round((az * 1300) / 4096), OW.aimToward(-ax, -az));
  C.syncWorld(ch, s);
  step(s, {}, 1, ch);
}

/** Reads the open conversation to its end (picking `picks` in order at its choices); the events seen. */
function readOut(s: State, picks: number[] = [], ch: Chapter = W): string[] {
  const log: string[] = [];
  let p = 0;
  for (let t = 0; t < 120 * HZ && s.dialogue; t += 1) {
    const d = s.dialogue;
    const i: Input = d.ticks < MIN + 1 ? {} : d.choices.length > 0 ? { choose: picks[p++] ?? 0 } : { interact: true };
    step(s, i, 1, ch, log);
  }
  expect(s.dialogue).toBeNull();
  return log;
}

/** Talks to talk point `id` from in front of it, reading every line. */
function talkTo(s: State, id: string, picks: number[] = [], ch: Chapter = W): string[] {
  standBefore(s, sc.npcIndex[id] ?? C.storyCtxOf(ch)!.npcIndex[id]!, ch);
  step(s, { interact: true }, 1, ch);
  return readOut(s, picks, ch);
}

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

describe("chapter 1 story: content", () => {
  it("has the cast, 18 quests (8 on the main chain), and a dialogue graph that resolves", () => {
    expect(S.npcs.map((n) => n.id)).toEqual(["pod", "drift", "juniper", "pema", "boulder", "workbench", "momo", "flint", "nima", "tashi"]);
    expect(S.npcs.filter((n) => n.body).map((n) => n.characterId)).toEqual(["drift", "juniper", "pema", "boulder", "momo", "flint", "nima"]);
    expect(byId(S.npcs, "tashi")).toMatchObject({ kind: "recording", characterId: "tashi", body: false });
    expect(S.quests.length).toBe(18);
    expect(S.quests.filter((q) => q.main).map((q) => q.id)).toEqual([Q.arrival, Q.wheels, Q.signal, Q.safehouse, Q.pressure, Q.gate, Q.dockwarden, Q.beacon]);
    const lines = S.dialogue.lines;
    console.info(`story: ${S.npcs.length} talk points, ${S.dialogue.conversations.length} conversations, ${lines.length} lines, ${lines.filter((l) => l.choices.length > 0).length} with choices; ${S.quests.length} quests, ${S.quests.reduce((n, q) => n + q.stages.length, 0)} stages; resolved in ${W.timings.story!.toFixed(1)} ms`);
    expect(lines.length).toBeGreaterThanOrEqual(90);
    for (const l of lines) {
      expect(l.text.length, l.id).toBeLessThanOrEqual(C.DIALOGUE_MAX_CHARS);
      for (const ch of l.choices) expect(ch.next === -1 || lines[ch.next] !== undefined).toBe(true);
      expect(l.next === -1 || lines[l.next] !== undefined).toBe(true);
      expect(S.speakers[l.speaker], l.id).toBeDefined();
    }
    // A broken graph doesn't resolve.
    expect(() => C.resolveDialogue([{ id: "a", with: null, lines: [{ speaker: "lofi", text: "Hi.", next: "nope" }] }], [], ["lofi"])).toThrow(/no such line/);
    expect(() => C.resolveDialogue([{ id: "a", with: null, lines: [{ speaker: "ghost", text: "Boo." }] }], [], ["lofi"])).toThrow(/no speaker/);
    expect(() => C.resolveDialogue([{ id: "a", with: null, lines: [{ speaker: "lofi", text: "x".repeat(141) }] }], [], ["lofi"])).toThrow(/characters/);
  });

  it("gives every talk point something to say whenever it is there", () => {
    for (const [i, n] of S.npcs.entries()) {
      if (n.use) continue;
      const convs = S.dialogue.conversations.filter((c) => c.npc === i);
      expect(convs.length, n.id).toBeGreaterThan(0);
      // An unconditional one, or (the pod) one whose condition is its presence.
      expect(convs.some((c) => !c.when) || JSON.stringify(convs[0]!.when) === JSON.stringify(n.present), n.id).toBe(true);
    }
  });

  it("stands every talk point on footing, clear of solids, roads, the traversal, the beacons, the vehicles and the interactables", () => {
    const bad: string[] = [];
    const probe = { y: 0 };
    const traversal: { id: string; x: number; y: number; z: number; r: number }[] = [];
    for (const l of T.ladders) traversal.push({ id: `${l.id} foot`, x: l.x, y: l.bottom, z: l.z, r: T.rules.ladderReachMilli }, { id: `${l.id} top`, x: l.topX, y: l.top, z: l.topZ, r: T.rules.ladderReachMilli });
    for (const z of T.ziplines) traversal.push({ id: `${z.id} start`, x: z.a.x, y: z.a.y, z: z.a.z, r: T.rules.zipAttachMilli });
    for (const p of T.pads) traversal.push({ id: p.id, x: p.x, y: p.y, z: p.z, r: p.radius + 500 }, { id: `${p.id} landing`, x: p.to.x, y: p.to.y, z: p.to.z, r: 1500 });
    for (const l of T.lifts) {
      const c = C.areaCentre(l.area);
      traversal.push({ id: `${l.id} bottom`, x: c.x, y: l.bottom, z: c.z, r: T.rules.liftCallMilli }, { id: `${l.id} top`, x: c.x, y: l.top, z: c.z, r: T.rules.liftCallMilli });
    }
    for (const t of W.trials) traversal.push({ id: `${t.id} start`, x: t.start.x, y: t.start.y, z: t.start.z, r: C.TRIAL_RULES.startReachMilli });
    const spots = S.npcs.flatMap((n) => n.spots.map((p, k) => ({ id: `${n.id}#${k}`, n, p })));
    for (const { id, n, p } of spots) {
      const f = OW.footingFor(world, p.x, p.z, p.y, probe);
      if ((f !== OW.FOOTING.land && f !== OW.FOOTING.deck && f !== OW.FOOTING.top) || probe.y !== p.y) bad.push(`${id} footing ${f} at ${probe.y} not ${p.y}`);
      if (OW.blockerAt(cs, p.x, p.z, NR.bodyRadiusMilli, p.y + 1, p.y + NR.bodyHeightMilli) >= 0) bad.push(`${id} in a solid`);
      if (f === OW.FOOTING.land) {
        for (const r of W.roads) for (let i = 0; i < r.xs.length; i += 1) if (flat(r.xs[i]!, r.zs[i]!, p.x, p.z) - r.halfWidthMilli < 1000) bad.push(`${id} on ${r.id}`);
      }
      for (const t of traversal) if (Math.abs(t.y - p.y) < 2500 && flat(t.x, t.z, p.x, p.z) < n.talkRadius + t.r) bad.push(`${id} by ${t.id}`);
      for (const it of O.interactables) if (Math.abs(it.pos.y - p.y) < 2500 && flat(it.pos.x, it.pos.z, p.x, p.z) < n.talkRadius + it.radius) bad.push(`${id} by ${it.id}`);
      for (const v of W.spawns.vehicles) if (flat(v.x, v.z, p.x, p.z) < 5000) bad.push(`${id} by ${v.id}`);
      for (const o of spots) if (o.n !== n && Math.abs(o.p.y - p.y) < 2000 && flat(o.p.x, o.p.z, p.x, p.z) < 1600) bad.push(`${id} on ${o.id}`);
    }
    expect([...new Set(bad)]).toEqual([]);
  });

  it("chains the eight beats to the chapter's end", () => {
    const main = S.quests.filter((q) => q.main);
    for (let k = 0; k + 1 < main.length; k += 1) expect(main[k]!.rewards).toContainEqual({ kind: "startQuest", quest: main[k + 1]!.id });
    expect(main[7]!.rewards).toContainEqual({ kind: "completeChapter" });
    expect(main[0]!.auto).toBe(true);
    const s = C.createWorldState(W);
    expect(questOf(s, Q.arrival)).toMatchObject({ status: "active", stage: 0 });
    expect(C.trackedQuest(sc, s)).toMatchObject({ id: Q.arrival, title: "Out of the ice", objectives: [{ id: "staff", text: "Pull your staff from the ice", done: false }] });
    const pod = s.story.npcs[npc("pod")]!;
    expect(C.compassTarget(sc, s)).toMatchObject({ x: pod.x, z: pod.z, objective: "staff" });
    // A new game's story doesn't touch the state's hash.
    expect(C.storyUntouched(s)).toBe(true);
  });
});

/* ------------------------------------------------------------------ dialogue */

describe("chapter 1 story: dialogue", () => {
  it("opens the pod's conversation with Interact: lines in order, the staff flag set as it is shown, the stage moved on as it ends", () => {
    const s = C.createWorldState(W);
    standBefore(s, npc("pod"));
    expect(C.focusFor(W, s)).toMatchObject({ kind: "talk", id: "pod", prompt: "Take your staff" });
    step(s, { interact: true });
    expect(kinds(s)).toEqual(["dialogue-start", "dialogue-line"]);
    expect(C.dialogueView(sc, s)).toMatchObject({ conversation: "pod-staff", line: "pod-staff:1", speaker: "lofi", name: "Lofi", ready: false, choices: [] });
    // Too soon: a press before minTicks does nothing.
    step(s, { interact: true });
    expect(s.dialogue!.line).toBe(S.dialogue.lineIndex["pod-staff:1"]);
    step(s, {}, MIN);
    expect(C.dialogueView(sc, s)!.ready).toBe(true);
    step(s, { attack: true });
    expect(C.dialogueView(sc, s)).toMatchObject({ line: "pod-staff:2" });
    expect(C.hasFlag(s.flags, C.CH1_STORY_FLAGS.staff)).toBe(true);
    // Pema's call comes over the radio.
    step(s, {}, MIN);
    step(s, { jump: true });
    expect(C.dialogueView(sc, s)).toMatchObject({ line: "pod-staff:3", speaker: "pema", via: "radio", text: "Lofi? It's Pema. If you can hear this: stay away from the rocket. Find us first." });
    // The objective isn't done while it is still open.
    expect(questOf(s, Q.arrival).stage).toBe(0);
    const log = readOut(s);
    expect(log).toContain("dialogue-end:pod:pod-staff");
    expect(log).toContain("quest-stage:m1-arrival:climb:1");
    expect(s.story.seen).toEqual(["pod-staff:1", "pod-staff:2", "pod-staff:3", "pod-staff:4", "pod-staff:5", "pod-staff:6", "pod-staff:7"]);
    // The staff taken, the pod's talk point is gone.
    expect(s.story.npcs[npc("pod")]!.spot).toBe(-1);
    expect(C.focusFor(W, s)).toBeNull();
  });

  it("takes a choice: Pema's relay, left running (the other line unseen), by `choose`; by choiceStep and a press", () => {
    const pick = (how: "choose" | "step"): State => {
      const s = C.createWorldState(W);
      advanceTo(s, Q.signal, 1);
      expect(s.story.npcs[npc("pema")]!.spot).toBe(0);
      // Pema is on the mast's second ring: stand on the ring.
      const n = s.story.npcs[npc("pema")]!;
      C.placePlayer(world, s, n.x + 1300, n.z, OW.aimToward(-1, 0));
      Object.assign(s.player.body, { y: n.y, vy: 0, mode: "land" });
      step(s);
      expect(s.player.body.y).toBe(n.y);
      expect(s.story.talk).toBe(npc("pema"));
      step(s, { interact: true });
      for (let k = 0; k < 4; k += 1) {
        step(s, {}, MIN);
        step(s, { interact: true });
      }
      const v = C.dialogueView(sc, s)!;
      expect(v.choices.map((c) => c.text)).toEqual(["I'll cut it.", "I'll leave it running."]);
      step(s, {}, MIN);
      if (how === "choose") step(s, { choose: 1 });
      else {
        step(s, { choiceStep: 1 });
        expect(C.dialogueView(sc, s)!.choice).toBe(1);
        step(s, { choiceStep: 1 });
        expect(C.dialogueView(sc, s)!.choice).toBe(0);
        step(s, { choiceStep: -1 });
        step(s, { interact: true });
      }
      expect(kinds(s)).toContain("dialogue-choice");
      expect(C.dialogueView(sc, s)).toMatchObject({ line: "pema-relay:leave" });
      readOut(s);
      return s;
    };
    for (const how of ["choose", "step"] as const) {
      const s = pick(how);
      expect(s.story.seen).toContain("pema-relay:leave");
      expect(s.story.seen).toContain("pema-relay:zip");
      expect(s.story.seen).not.toContain("pema-relay:cut");
      expect(questOf(s, Q.signal).stage).toBe(2);
      expect(C.trackedQuest(sc, s)!.objectives.map((o) => [o.id, o.optional])).toEqual([
        ["zipline", false],
        ["relay", true],
      ]);
    }
  });

  it("opens the conversation that fits: Drift before the boardwalk, at his stage, and after the chapter", () => {
    const s = C.createWorldState(W);
    const pickFor = (): string => S.dialogue.conversations[C.pickConversation(S.dialogue, s, npc("drift"))]!.id;
    expect(pickFor()).toBe("chow-early");
    advanceTo(s, Q.arrival, 3);
    expect(pickFor()).toBe("chow-way-north");
    advanceTo(s, Q.wheels, 0);
    // Once the arrival is done he offers his spare rod (side activities: fishing).
    expect(pickFor()).toBe("chow-fish-offer");
    advanceTo(s, Q.beacon, 1);
    C.advanceQuest(sc, s, Q.beacon);
    expect(questOf(s, Q.beacon).status).toBe("complete");
    // His rod first while it's still on offer, then (the fishing done) the chapter's end.
    expect(pickFor()).toBe("chow-fish-offer");
    C.startQuest(sc, s, Q.fishing);
    expect(pickFor()).toBe("chow-fish-tips");
    for (let k = 0; k < 3; k += 1) C.advanceQuest(sc, s, Q.fishing);
    expect(questOf(s, Q.fishing).status).toBe("complete");
    expect(pickFor()).toBe("chow-after");
    // A line whose condition fails is skipped (Pema's lines are all unconditional; a chapter variant's isn't).
    const ch: Chapter = { ...W, story: C.resolveStory({ ...C.ch1StoryDefs({ traversal: T, piers: W.piers, roads: W.roads }), conversations: [{ id: "z", with: "juniper", lines: [{ speaker: "juniper", text: "One." }, { speaker: "juniper", text: "Two.", requires: C.flagIs("never") }, { speaker: "juniper", text: "Three." }] }] }, world) };
    const t = C.createWorldState(ch);
    const log = talkTo(t, "juniper", [], ch);
    expect(t.story.seen).toEqual(["z:1", "z:3"]);
    expect(log.filter((x) => x.startsWith("dialogue-line")).length).toBe(1);
  });
});

/* ------------------------------------------------------------------ the freeze */

describe("chapter 1 story: the world waits while you talk", () => {
  it("freezes the tick, the foes, a lit barrel's fuse and a rolling car until the conversation ends", () => {
    const s = C.createWorldState(W);
    const octx = C.objectsCtxOf(W)!;
    // A fight at the Motor Pool's fuel yard, a barrel lit by the pumps, a car rolling on the Coast Road.
    const e = encounter("motor-pool-yard");
    C.placePlayer(world, s, E.defs[e]!.x + 6000, E.defs[e]!.z, OW.aimToward(-1, 0));
    step(s, {}, 90);
    expect(s.encounters[e]!.phase).not.toBe("dormant");
    const k = O.barrels.findIndex((b) => b.id.includes("motor-pool"));
    C.igniteBarrel(octx, s, k, 120);
    const car = s.vehicles.findIndex((v) => v.id === "car-motor-pool-1");
    s.vehicles[car]!.speed = 8000;
    // Juniper's conversation, opened from here (as a startDialogue effect would).
    expect(C.openConversation(sc, s, S.dialogue.conversationIndex["juniper-idle"]!, npc("juniper"))).toBe(true);
    const before = JSON.stringify({ tick: s.tick, foes: s.foes, props: s.props, vehicles: s.vehicles, player: s.player, encounters: s.encounters });
    step(s, {}, 600);
    expect(JSON.stringify({ tick: s.tick, foes: s.foes, props: s.props, vehicles: s.vehicles, player: s.player, encounters: s.encounters })).toBe(before);
    expect(C.fastTravel(W, s, 0)).toBe(false);
    readOut(s);
    const tick = s.tick;
    step(s, {}, 130);
    expect(s.tick).toBe(tick + 130);
    expect(s.props.barrels[k]).toBe(-1);
    expect(s.vehicles[car]!.speed).toBe(0);
  });
});

/* ------------------------------------------------------------------ quests */

/** Chapter 1 with an extra quest that has every objective type in turn. */
function everyObjectiveChapter(): Chapter {
  const defs = C.ch1StoryDefs({ traversal: T, piers: W.piers, roads: W.roads });
  const yard = E.defs[encounter("crash-beach-boardwalk")]!;
  const pad = { x: 400 * M, z: 300 * M };
  defs.quests.push(
    {
      id: "t-every",
      title: "Every objective",
      giver: "juniper",
      auto: true,
      summary: "A test of everything.",
      done: "Everything.",
      stages: [
        { id: "talk", journal: "Talk to Juniper.", objectives: [{ id: "talk", text: "Talk to Juniper", goal: { kind: "talk", npc: "juniper" } }] },
        { id: "flag", journal: "A flag.", objectives: [{ id: "flag", text: "Set t-flag", goal: { kind: "flag", flag: "t-flag" } }] },
        { id: "item", journal: "Scrap.", objectives: [{ id: "item", text: "Hold 30 scrap", goal: { kind: "item", item: "scrap", min: 30 } }] },
        { id: "encounter", journal: "A camp.", objectives: [{ id: "encounter", text: "Clear the boardwalk", goal: { kind: "encounter", encounter: yard.id } }] },
        { id: "boss", journal: "A Bulwark.", objectives: [{ id: "boss", text: "Down the pump Bulwark", goal: { kind: "boss", encounter: "pump-station-camp", foe: "crusher" } }] },
        { id: "trial", journal: "A trial.", objectives: [{ id: "trial", text: "Nine Lives under 1:20", goal: { kind: "trial", trial: "nine-lives", underTicks: 80 * HZ } }] },
        { id: "area", journal: "A drive.", objectives: [{ id: "area", text: "Drive to the spot", goal: { kind: "area", x: pad.x, z: pad.z, radius: 10 * M, driving: true } }] },
        {
          id: "any",
          journal: "Either.",
          objectives: [{ id: "any", text: "t-a or a cache", goal: { kind: "any", of: [{ kind: "flag", flag: "t-a" }, { kind: "item", item: "caches", min: 1 }] } }],
        },
        {
          id: "all",
          journal: "Both.",
          objectives: [
            { id: "all", text: "t-b and t-c", goal: { kind: "all", of: [{ kind: "flag", flag: "t-b" }, { kind: "flag", flag: "t-c" }] } },
            { id: "extra", text: "Optional: t-d", goal: { kind: "flag", flag: "t-d" }, optional: true },
          ],
        },
      ],
      rewards: [
        { kind: "give", item: "scrap", n: 7 },
        { kind: "give", item: "key:test", n: 1 },
        { kind: "setFlag", flag: "t-done" },
        { kind: "giveCosmetic", cosmetic: "staff-signal" },
        { kind: "unlockUpgrade", unlock: "staff-3" },
        { kind: "startQuest", quest: "t-next" },
      ],
    },
    {
      id: "t-next",
      title: "After",
      giver: null,
      summary: "Started by a reward.",
      done: "Done.",
      stages: [{ id: "one", journal: "One.", objectives: [{ id: "one", text: "Set t-next", goal: { kind: "flag", flag: "t-next" } }] }],
      rewards: [],
    },
  );
  return { ...W, story: C.resolveStory(defs, world) };
}

describe("chapter 1 story: quests", () => {
  it("moves a stage on for every objective type, with the events, the rewards and the journal", () => {
    const ch = everyObjectiveChapter();
    const st = C.storyCtxOf(ch)!;
    const s = C.createWorldState(ch);
    const qi = st.questIndex["t-every"]!;
    const q = (): C.QuestState => s.story.quests[qi]!;
    const log: string[] = [];
    const tick = (n = 1): void => step(s, {}, n, ch, log);
    expect(q()).toMatchObject({ status: "active", stage: 0 });
    // The main quest is tracked; the test quest isn't (a side quest only takes an empty tracker).
    expect(s.story.tracked).toBe(st.questIndex[Q.arrival]);
    // talk
    talkTo(s, "juniper", [], ch);
    tick();
    expect(q().stage).toBe(1);
    // flag
    C.setFlag(s.flags, "t-flag");
    tick();
    expect(q().stage).toBe(2);
    // item: progress counts up toward 30 (an objective-update each time it moves)
    s.inventory.scrap = 12;
    tick();
    expect(C.questView(st, s, qi).objectives[0]).toMatchObject({ id: "item", progress: 12, of: 30, done: false });
    expect(log).toContain("objective-update:t-every:item:12");
    s.inventory.scrap = 31;
    tick();
    expect(q().stage).toBe(3);
    // encounter (cleared)
    C.restoreCleared(ch, s, ["crash-beach-boardwalk"]);
    tick();
    expect(q().stage).toBe(4);
    // boss, by its foe: the Pump Station's Bulwark down (its camp not cleared)
    const pump = encounter("pump-station-camp");
    const crusher = foesOf(pump).find((i) => s.foes[i]!.kind === "crusher")!;
    expect(C.questView(st, s, qi).objectives[0]!.target).toMatchObject({ x: E.defs[pump]!.x, z: E.defs[pump]!.z });
    Object.assign(s.foes[crusher]!, { hp: 0, mode: "dead" });
    tick();
    expect(q().stage).toBe(5);
    // trial: a best of 1:21 isn't enough, 1:19 is
    s.trial = { id: 0, active: false, next: 0, startTick: 0, bestTicks: 81 * HZ, lastTicks: 81 * HZ };
    tick();
    expect(q().stage).toBe(5);
    s.trial.bestTicks = 79 * HZ;
    tick();
    expect(q().stage).toBe(6);
    // area, at the wheel only
    C.placePlayer(world, s, 400 * M, 302 * M, 0);
    tick();
    expect(q().stage).toBe(6);
    const v = s.vehicles.findIndex((x) => x.kind === "sports");
    Object.assign(s.vehicles[v]!, { x: 400 * M, z: 303 * M, y: OW.standY(world, 400 * M, 303 * M), driven: true });
    s.player.mode = "drive";
    s.player.modeData = { kind: "drive", vehicle: v };
    tick();
    expect(q().stage).toBe(7);
    // any
    s.inventory.caches = 1;
    tick();
    expect(q().stage).toBe(8);
    // all (the optional one needn't be done)
    C.setFlag(s.flags, "t-b");
    tick();
    expect(q().stage).toBe(8);
    const scrapBefore = s.inventory.scrap;
    C.setFlag(s.flags, "t-c");
    tick();
    expect(q().status).toBe("complete");
    // The rewards.
    expect(s.inventory.scrap).toBe(scrapBefore + 7);
    expect(s.inventory.keys).toContain("test");
    expect(C.hasFlag(s.flags, "t-done")).toBe(true);
    expect(s.story.cosmetics.owned).toContain("staff-signal");
    expect(s.story.upgrades.unlocked).toEqual(["staff-3"]);
    expect(s.story.quests[st.questIndex["t-next"]!]!.status).toBe("active");
    for (const k of ["quest-complete:t-every:Every objective:9", "quest-start:t-next:After:0", "cosmetic:staff-signal", "upgrade-unlock:staff-3", "quest-stage:t-every:all:8"]) expect(log, k).toContain(k);
    // The journal: the summary, every stage reached, the done line.
    const j = C.journal(st, s).find((x) => x.id === "t-every")!;
    expect(j.lines).toEqual(["A test of everything.", "Talk to Juniper.", "A flag.", "Scrap.", "A camp.", "A Bulwark.", "A trial.", "A drive.", "Either.", "Both.", "Everything."]);
    expect(C.journal(st, s)[0]).toMatchObject({ id: Q.arrival, main: true, lines: [S.quests[0]!.summary, S.quests[0]!.stages[0]!.journal] });
  });

  it("settles as far as a stage's objectives already hold, and starts a quest on its condition (the hidden Unplugged skin)", () => {
    const s = C.createWorldState(W);
    advanceTo(s, Q.safehouse, 1);
    C.setFlag(s.flags, C.CH1_STORY_FLAGS.workbench);
    C.setFlag(s.flags, C.CH1_FLAGS.title);
    const log: string[] = [];
    step(s, {}, 1, W, log);
    // The workbench used before: Safehouse completes at once, Pressure begins and is tracked.
    expect(questOf(s, Q.safehouse).status).toBe("complete");
    expect(questOf(s, Q.pressure)).toMatchObject({ status: "active", stage: 0 });
    expect(s.story.tracked).toBe(sc.questIndex[Q.pressure]);
    // The title's quest started, settled and gave its skin in the same tick; it's not in the journal.
    expect(questOf(s, Q.unplugged).status).toBe("complete");
    expect(s.story.cosmetics.owned).toContain("staff-unplugged");
    expect(C.journal(sc, s).some((x) => x.id === Q.unplugged)).toBe(false);
    expect(log).toContain("quest-complete:x-unplugged:Unplugged:1");
  });

  it("takes on side quests from a choice: Nima's Nine Lives (the trial, then the par, then his reward)", () => {
    const s = C.createWorldState(W);
    talkTo(s, "nima", [1]);
    expect(questOf(s, Q.nineLives).status).toBe("inactive");
    talkTo(s, "nima", [0]);
    expect(questOf(s, Q.nineLives)).toMatchObject({ status: "active", stage: 0 });
    // Nothing else tracked would hand it the tracker; the main quest keeps it.
    expect(s.story.tracked).toBe(sc.questIndex[Q.arrival]);
    expect(C.trackQuest(sc, s, Q.nineLives)).toBe(true);
    expect(C.compassTarget(sc, s)).toMatchObject({ x: W.trials[0]!.start.x, z: W.trials[0]!.start.z });
    s.trial = { id: 0, active: false, next: 0, startTick: 0, bestTicks: 85 * HZ, lastTicks: 85 * HZ };
    step(s);
    expect(questOf(s, Q.nineLives).stage).toBe(1);
    s.trial.bestTicks = 70 * HZ;
    step(s);
    expect(questOf(s, Q.nineLives).stage).toBe(2);
    const scrap = s.inventory.scrap;
    talkTo(s, "nima");
    expect(questOf(s, Q.nineLives).status).toBe("complete");
    expect(s.inventory.scrap).toBe(scrap + 40);
    expect(s.story.cosmetics.owned).toContain("staff-nine-lives");
    // The tracker goes back to the main quest.
    expect(s.story.tracked).toBe(sc.questIndex[Q.arrival]);
  });
});

/* ------------------------------------------------------------------ talk points */

describe("chapter 1 story: talk points", () => {
  it("puts a crew member in focus when you face them in reach; not from behind, not out of reach", () => {
    const s = C.createWorldState(W);
    const i = npc("juniper");
    standBefore(s, i);
    expect(s.story.talk).toBe(i);
    expect(C.focusFor(W, s)).toEqual({ kind: "talk", index: i, id: "juniper", name: "Juniper", prompt: "Talk" });
    s.player.body.yaw = (s.player.body.yaw + 128) % 256;
    step(s);
    expect(s.story.talk).toBe(-1);
    const n = s.story.npcs[i]!;
    C.placePlayer(world, s, n.x + NR.talkRadiusMilli + 400, n.z, OW.aimToward(-1, 0));
    step(s);
    expect(s.story.talk).toBe(-1);
  });

  it("ranks a talk point over a lever and under a beacon", () => {
    const lever = byId(O.interactables, "lever-crane-power");
    const b = O.beacons.find((x) => x.id === "beacon-motor-pool")!;
    const defs = C.ch1StoryDefs({ traversal: T, piers: W.piers, roads: W.roads });
    defs.npcs.push(
      { id: "by-lever", kind: "crew", characterId: "juniper", name: "By the lever", role: "", district: null, home: { x: lever.pos.x + 1500, z: lever.pos.z, yaw: OW.aimToward(-1, 0), label: "" } },
      { id: "by-beacon", kind: "crew", characterId: "juniper", name: "By the beacon", role: "", district: null, home: { x: b.at.x + 2200, z: b.at.z, yaw: 0, label: "" } },
    );
    defs.conversations.push({ id: "lever-talk", with: "by-lever", lines: [{ speaker: "by-lever", text: "Hi." }] }, { id: "beacon-talk", with: "by-beacon", lines: [{ speaker: "by-beacon", text: "Hi." }] });
    const ch: Chapter = { ...W, story: C.resolveStory(defs, world) };
    const s = C.createWorldState(ch);
    // South of the lever and the NPC, facing north: both in reach and faced.
    C.placePlayer(world, s, lever.pos.x + 750, lever.pos.z + 800, OW.aimToward(0, -1));
    step(s, {}, 1, ch);
    expect(s.focus).toBe(O.interactables.indexOf(lever));
    expect(C.focusFor(ch, s)).toMatchObject({ kind: "talk", id: "by-lever" });
    step(s, { interact: true }, 1, ch);
    expect(s.dialogue).not.toBeNull();
    readOut(s, [], ch);
    // By the beacon: the beacon has the press.
    C.placePlayer(world, s, b.at.x + 1100, b.at.z, OW.aimToward(1, 0));
    step(s, {}, 1, ch);
    expect(C.storyCtxOf(ch)!.story.npcs[s.story.talk]?.id).toBe("by-beacon");
    expect(C.focusFor(ch, s)).toMatchObject({ kind: "object", object: "beacon" });
    step(s, { interact: true }, 1, ch);
    expect(s.dialogue).toBeNull();
    expect(kinds(s)).toContain("beacon-lit");
  });

  it("stands in your way: walking into Juniper slides round her, never through; a rolling car stops at her", () => {
    const s = C.createWorldState(W);
    const n = s.story.npcs[npc("juniper")]!;
    // At her from 4 m east (a little off her middle), and on past.
    C.placePlayer(world, s, n.x + 4000, n.z + 300, OW.aimToward(-1, 0));
    let least = Number.POSITIVE_INFINITY;
    for (let t = 0; t < 4 * HZ; t += 1) {
      step(s, { moveX: -STICK, moveZ: 0 });
      least = Math.min(least, flat(s.player.body.x, s.player.body.z, n.x, n.z));
    }
    expect(least).toBeGreaterThanOrEqual(NR.bodyRadiusMilli + RADIUS - 2);
    expect(s.player.body.x).toBeLessThan(n.x - 1000);
    // A car rolling at her from 12 m stops short.
    const t = C.createWorldState(W);
    C.placePlayer(world, t, n.x, n.z + 30 * M, 0);
    const v = t.vehicles.findIndex((x) => x.id === "car-motor-pool-3");
    const heading = OW.headingToward(n.x - (n.x + 12 * M), 0);
    Object.assign(t.vehicles[v]!, { x: n.x + 12 * M, z: n.z, heading, speed: 12_000 });
    C.syncWorld(W, t);
    step(t, {}, 3 * HZ);
    const car = t.vehicles[v]!;
    expect(car.speed).toBe(0);
    expect(OW.rimDistance(OW.vehicleShape(C.CAMPAIGN_VEHICLE_RULES, car), n.x, n.z)).toBeGreaterThan(NR.bodyRadiusMilli - 50);
  });

  it("moves to the spots their quests give (Pema: the mast, the safehouse, the gate, the safehouse); a prop that's gone has no focus or body", () => {
    const s = C.createWorldState(W);
    const i = npc("pema");
    const at = (): string => S.npcs[i]!.spots[s.story.npcs[i]!.spot]!.label;
    expect(at()).toBe("Relay mast, second ring");
    advanceTo(s, Q.safehouse, 0);
    const log: string[] = [];
    step(s, {}, 1, W, log);
    expect(at()).toBe("The safehouse, Crew Quarters");
    expect(log).toContain("npc-move:pema:1");
    advanceTo(s, Q.gate, 0);
    step(s);
    expect(at()).toBe("Inside the Blast Gate");
    advanceTo(s, Q.beacon, 1);
    C.advanceQuest(sc, s, Q.beacon);
    step(s);
    expect(at()).toBe("The safehouse, Crew Quarters");
    // Tashi's recording is there only from the beacon's last stage.
    const t = C.createWorldState(W);
    expect(t.story.npcs[npc("tashi")]!.spot).toBe(-1);
    advanceTo(t, Q.beacon, 1);
    step(t);
    expect(t.story.npcs[npc("tashi")]!.spot).toBe(0);
  });
});

/* ------------------------------------------------------------------ upgrades and cosmetics */

describe("chapter 1 story: the workbench", () => {
  it("prices the tiers, locks the staff's top one until Flint unlocks it, and takes the scrap", () => {
    const s = C.createWorldState(W);
    const offers = (): C.UpgradeOffer[] => C.upgradeOffers(S.upgrades, s);
    expect(S.upgrades.map((u) => [u.id, u.tiers.map((t) => t.cost)])).toEqual([
      ["staff", [50, 100, 180]],
      ["rally", [70, 140]],
      ["flask", [40, 90]],
      ["stamina", [40, 90]],
    ]);
    expect(offers().every((o) => !o.affordable && o.level === 0)).toBe(true);
    expect(C.buyUpgrade(S.upgrades, s, "staff")).toBe(false);
    s.inventory.scrap = 1000;
    expect(C.buyUpgrade(S.upgrades, s, "staff")).toBe(true);
    expect(C.buyUpgrade(S.upgrades, s, "staff")).toBe(true);
    expect(kinds(s)).toContain("upgrade");
    expect(s.inventory.scrap).toBe(850);
    expect(offers()[0]).toMatchObject({ level: 2, cost: 180, locked: "staff-3", affordable: false });
    expect(C.buyUpgrade(S.upgrades, s, "staff")).toBe(false);
    C.applyStoryEffect(sc, s, { kind: "unlockUpgrade", unlock: "staff-3" });
    expect(C.buyUpgrade(S.upgrades, s, "staff")).toBe(true);
    expect(offers()[0]).toMatchObject({ level: 3, maxLevel: 3, cost: null, affordable: false });
    expect(s.inventory.scrap).toBe(670);
  });

  it("applies the levels in the combat context: staff damage, Rally's cooldown, the flask's heal, stamina", () => {
    const base = C.createWorldState(W);
    expect(C.playerCombatCtxOf(W, base)).toBe(cx);
    const s = C.createWorldState(W);
    s.inventory.scrap = 1000;
    for (const u of ["staff", "rally", "flask", "stamina"] as const) C.buyUpgrade(S.upgrades, s, u, CR);
    const pcx = C.playerCombatCtxOf(W, s);
    expect(pcx).not.toBe(cx);
    expect(pcx.rules).toMatchObject({ lightDamage: 29, comboStepDamage: 8, heavyDamage: 75, heavyPressureDamage: 18, rallyCooldownMillis: 9000, flaskHeal: 52, staminaMax: 115_000 });
    expect(C.strikeDamage(pcx, s.player.combat, false)).toBe(29);
    expect(s.player.combat.stamina).toBe(115_000);
    // Rally: back after 9 s, not 11.
    step(s, { skill: true });
    expect(s.player.combat.rallyCd).toBe(9 * HZ - 1);
    step(base, { skill: true });
    expect(base.player.combat.rallyCd).toBe(11 * HZ - 1);
    // A flask heals 52.
    step(s, {}, HZ);
    s.player.hp = 40;
    step(s, { flask: true });
    step(s, {}, HZ);
    expect(s.player.hp).toBe(92);
    // Stamina comes back to 115.
    step(s, { dodge: true });
    step(s, {}, 8 * HZ);
    expect(s.player.combat.stamina).toBe(115_000);
    // A respawn keeps the upgraded kit.
    C.respawnAtBeacon(W, s);
    expect(s.player.combat.stamina).toBe(115_000);
  });

  it("equips only a skin you own (no gameplay effect)", () => {
    const s = C.createWorldState(W);
    expect(s.story.cosmetics).toEqual({ owned: ["staff-standard"], equipped: "staff-standard" });
    expect(C.equipCosmetic(s, "staff-beacon")).toBe(false);
    C.applyStoryEffect(sc, s, { kind: "giveCosmetic", cosmetic: "staff-beacon" });
    expect(C.equipCosmetic(s, "staff-beacon")).toBe(true);
    expect(s.story.cosmetics.equipped).toBe("staff-beacon");
    expect(C.playerCombatCtxOf(W, s)).toBe(cx);
  });
});

/* ------------------------------------------------------------------ saves */

/** A state partway through: Pema talked to (the relay left running), Boulder's fragments begun, upgrades bought, a skin equipped. */
function midStory(): State {
  const s = C.createWorldState(W);
  talkTo(s, "pod");
  advanceTo(s, Q.signal, 1);
  const n = s.story.npcs[npc("pema")]!;
  C.placePlayer(world, s, n.x + 1300, n.z, OW.aimToward(-1, 0));
  Object.assign(s.player.body, { y: n.y, vy: 0, mode: "land" });
  step(s);
  step(s, { interact: true });
  readOut(s, [1]);
  C.advanceQuest(sc, s, Q.signal);
  talkTo(s, "boulder");
  talkTo(s, "momo", [0]);
  s.inventory.scrap = 200;
  C.buyUpgrade(S.upgrades, s, "staff", CR);
  C.buyUpgrade(S.upgrades, s, "flask", CR);
  C.applyStoryEffect(sc, s, { kind: "giveCosmetic", cosmetic: "staff-yard" });
  C.equipCosmetic(s, "staff-yard");
  s.inventory.fragments = 5;
  const b = O.beacons.find((x) => x.id === "beacon-crew-quarters")!;
  C.placePlayer(world, s, b.spot.x + 3000, b.spot.z + 1000, 40);
  step(s, {}, 2);
  return s;
}

describe("chapter 1 story: saves (v3)", () => {
  it("round-trips the story: quests at their stages, the tracker, lines seen, the talk points, upgrades, skins", () => {
    const s = midStory();
    const save = C.snapshot(W, s, { unlocked: 1, selected: 0, cleared: [], checkpoints: [] });
    expect(save.version).toBe(C.CAMPAIGN_SAVE_VERSION);
    expect(save.version).toBe(3);
    const json = JSON.stringify(save);
    expect(json.length).toBeLessThan(6000);
    expect(save.story.quests[Q.safehouse]).toEqual({ status: "active", stage: "workbench", done: [], progress: {}, base: {} });
    expect(save.story.quests[Q.fragments]).toMatchObject({ status: "active", stage: "eight", progress: { eight: 5 } });
    expect(save.story.quests[Q.signal]).toMatchObject({ status: "complete", stage: null });
    expect(save.story.upgrades).toEqual({ staff: 1, flask: 1 });
    expect(save.story.cosmetics).toEqual({ owned: ["staff-standard", "staff-yard"], equipped: "staff-yard" });
    expect(save.story.npcs.pema).toEqual({ talks: 1, met: true });
    expect(save.story.seen).toContain("pema-relay:leave");
    const back = C.restore(W, JSON.parse(json));
    expect(C.persistentHash(W, back)).toBe(C.persistentHash(W, s));
    expect(C.snapshot(W, back, { unlocked: 1, selected: 0, cleared: [], checkpoints: [] })).toEqual(save);
    expect(back.story.quests).toEqual(s.story.quests);
    expect(back.story.tracked).toBe(s.story.tracked);
    expect(back.story.npcs.map((n) => [n.spot, n.talks, n.met])).toEqual(s.story.npcs.map((n) => [n.spot, n.talks, n.met]));
    expect(C.playerCombatCtxOf(W, back).rules).toEqual(C.playerCombatCtxOf(W, s).rules);
    // It plays on: the workbench's stage completes with a use.
    expect(questOf(back, Q.safehouse).stage).toBe(1);
    standBefore(back, npc("workbench"));
    step(back, { interact: true });
    expect(kinds(back)).toContain("workbench-open");
    expect(questOf(back, Q.safehouse).status).toBe("complete");
    expect(questOf(back, Q.pressure).status).toBe("active");
  });

  it("reads a v2 save as v3: its world kept, a new game's story (it catches up as far as the flags go)", () => {
    const s = midStory();
    const v3 = C.snapshot(W, s);
    const { story: _story, ...rest } = v3;
    const v2 = { ...rest, version: 2 };
    const read = C.readSave(JSON.stringify(v2));
    expect(read.version).toBe(3);
    expect(read.story).toEqual(C.emptyStorySave());
    const back = C.restore(W, v2);
    expect(back.flags).toEqual(s.flags);
    expect(back.inventory).toEqual(s.inventory);
    // A new game's quests (the first begun), nothing seen, no upgrades or skins...
    expect(back.story.quests).toEqual(C.createWorldState(W).story.quests);
    expect(back.story.seen).toEqual([]);
    expect(back.story.upgrades.levels).toEqual([0, 0, 0, 0]);
    expect(back.story.cosmetics.owned).toEqual(["staff-standard"]);
    // ...but the talk points stand where its flags put them (the staff taken: the pod is gone).
    expect(back.story.npcs[npc("pod")]!.spot).toBe(-1);
  });

  it("drops corrupt story fields without throwing", () => {
    const s = midStory();
    const save = JSON.parse(JSON.stringify(C.snapshot(W, s)));
    save.story.quests[Q.safehouse].stage = "no-such-stage";
    save.story.quests["no-such-quest"] = { status: "active", stage: "x", done: [], progress: {}, base: {} };
    save.story.quests[Q.wheels] = "broken";
    save.story.seen.push("no:such", 5);
    save.story.npcs.pema = { talks: -4, met: "yes" };
    save.story.upgrades = { staff: 99, rally: "x", nope: 2 };
    save.story.cosmetics = { owned: ["staff-paw", "staff-nope"], equipped: "staff-nope" };
    expect(() => C.restore(W, save)).not.toThrow();
    const back = C.restore(W, save);
    expect(questOf(back, Q.safehouse).status).toBe("inactive");
    expect(back.story.seen).not.toContain("no:such");
    expect(back.story.npcs[npc("pema")]!).toMatchObject({ talks: 0, met: false });
    expect(back.story.upgrades.levels).toEqual([3, 0, 0, 0]);
    expect(back.story.cosmetics).toEqual({ owned: ["staff-standard", "staff-paw"], equipped: "staff-standard" });
    for (const bad of [{ version: 3, chapter: "ch1", story: 7 }, { version: 3, chapter: "ch1", story: { quests: [1, 2], npcs: null, seen: "x" } }]) {
      expect(() => C.restore(W, bad)).not.toThrow();
      expect(C.storyUntouched(C.restore(W, bad))).toBe(true);
    }
  });
});

describe("chapter 1 story: the whole chapter, headless", () => {
  it("plays the main chain to chapter-complete, saving and resuming at each beacon, the same way twice (pinned)", () => {
    const t0 = performance.now();
    const one = mainChain();
    const ms = performance.now() - t0;
    const two = mainChain();
    expect(two.log).toEqual(one.log);
    expect(two.legs).toEqual(one.legs);
    expect(C.stateHash(two.s)).toBe(C.stateHash(one.s));
    const s = one.s;
    const count = (k: string): number => one.log.filter((x) => x.split(":")[1] === k).length;
    console.info(
      `main chain: ${s.tick} ticks (${(s.tick / HZ / 60).toFixed(1)} min of play), ${one.saves} saves, ${count("quest-complete")} quests complete, ${count("quest-stage")} stages, ${count("dialogue-start")} conversations, ` +
        `${count("foe-down")} foes down, deaths ${one.legs.filter(([n]) => n.endsWith("deaths")).map(([n, d]) => `${n.replace(" deaths", "")} ${d}`).join(", ")}, hp ${s.player.hp}, scrap ${s.inventory.scrap}; ${ms.toFixed(0)} ms; hash ${C.stateHash(s)}`,
    );
    // Every main beat complete, the chapter's flag and its event (once), the beacon restored.
    for (const d of S.quests.filter((q) => q.main)) expect(questOf(s, d.id).status, d.id).toBe("complete");
    expect(C.hasFlag(s.flags, C.CH1_STORY_FLAGS.complete)).toBe(true);
    expect(C.hasFlag(s.flags, C.CH1_STORY_FLAGS.beacon)).toBe(true);
    expect(C.hasFlag(s.flags, C.CH1_FLAGS.dockwarden)).toBe(true);
    expect(one.log.filter((x) => x.split(":")[1] === "chapter-complete").length).toBe(1);
    expect(one.saves).toBe(3);
    expect(s.story.cosmetics.owned).toContain("staff-beacon");
    expect(s.story.seen).toContain("tashi-beacon:7");
    expect(C.trackedQuest(sc, s)?.id ?? null).toBe(Q.fragments);
    // Pema back at the safehouse; Tashi's console says so.
    expect(S.npcs[npc("pema")]!.spots[s.story.npcs[npc("pema")]!.spot]!.label).toBe("The safehouse, Crew Quarters");
    // Change only on purpose (the story's content or rules, the sim, the combat, the chapter).
    expect(C.stateHash(s)).toBe("42f9bb7c");
  });
});
