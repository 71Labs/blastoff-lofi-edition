/**
 * The royale's knockout feed and badges (hud/royale-feed.ts): names, feed lines and their
 * expiry, and every badge rule, on hand-built events and on a real headless match.
 */
import { royale } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import {
  BADGE_TEXT,
  FEED_LINES,
  FEED_LINE_SECONDS,
  LONG_SHOT_METRES,
  MULTI_KNOCKOUT_SECONDS,
  STORM_SURVIVOR_HEALTH,
  appendFeed,
  badgesForTick,
  createBadgeTracker,
  entrantNames,
  feedText,
  liveFeed,
  type BadgeFacts,
  type FeedLine,
} from "./royale-feed";

const HZ = 30;

function body(x = 0, z = 0, health = 100, stage: royale.RoyaleStage = "ground") {
  return { x, z, health, stage };
}

function facts(over: Partial<BadgeFacts> = {}): BadgeFacts {
  const bodies = over.bodies ?? Array.from({ length: 20 }, () => body());
  return { tick: 100, simHz: HZ, you: 0, alive: bodies.filter((b) => b.stage !== "out").length, ...over, bodies };
}

const ko = (victim: number, by: number | null, placement = 10): royale.RoyaleEvent => ({ kind: "knockout", victim, by, placement });

describe("entrant names", () => {
  it("keeps a unique character's name and numbers the shared ones", () => {
    expect(entrantNames(["Lola", "Kostas", "Zibah", "Kostas", "Evan", "Kostas"])).toEqual(["Lola", "Kostas 1", "Zibah", "Kostas 2", "Evan", "Kostas 3"]);
  });
});

describe("knockout feed", () => {
  const names = ["Lola", "Kostas 1", "Zibah 1", "Kostas 2", "Zibah 2", "Evan"];
  let id = 0;
  const next = () => (id += 1);

  it("reads a line per knockout, naming the blizzard when no one fired", () => {
    const lines = appendFeed([], [ko(1, 0), ko(2, null), { kind: "land", who: 3 }, ko(0, 3)], { names, you: 0, seconds: 12 }, next);
    expect(lines.map(feedText)).toEqual(["Lola knocked out Kostas 1", "The blizzard caught Zibah 1", "Kostas 2 knocked out Lola"]);
    expect(lines.map((line) => line.you)).toEqual(["by", null, "victim"]);
    expect(lines.every((line) => line.at === 12)).toBe(true);
  });

  it("keeps the last three lines, and the same array when nothing happened", () => {
    let lines: readonly FeedLine[] = [];
    for (let i = 1; i <= 6; i += 1) lines = appendFeed(lines, [ko(i % 5, null)], { names, you: 0, seconds: i }, next);
    expect(lines).toHaveLength(FEED_LINES);
    expect(lines[0]!.at).toBe(4);
    const same = appendFeed(lines, [{ kind: "shot", who: 1, weapon: 0, pellet: 0, snow: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }], { names, you: 0, seconds: 7 }, next);
    expect(same).toBe(lines);
  });

  it("reads a line per car wrecked: whose car (the driver as it went) or an empty one", () => {
    const wreck = (who: number, vehicle: number): royale.RoyaleEvent => ({ kind: "vehicle", who, vehicle, action: "wreck" });
    const drivers: Record<number, number | null> = { 1: 0, 2: null, 3: 4 };
    const lines = appendFeed(
      [],
      [wreck(3, 1), { kind: "vehicle", who: 0, vehicle: 1, action: "exit" }, wreck(0, 2), wreck(0, 3), { kind: "vehicle", who: 2, vehicle: 5, action: "enter" }],
      { names, you: 0, seconds: 30, driverOf: (v) => drivers[v] ?? null },
      next,
    );
    expect(lines.map(feedText)).toEqual(["Kostas 2 wrecked Lola's car", "Lola wrecked a car", "Lola wrecked Zibah 2's car"]);
    expect(lines.map((line) => line.you)).toEqual(["victim", "by", "by"]);
    expect(lines.every((line) => line.kind === "wreck")).toBe(true);
    // Without a driver lookup a wreck reads as an empty car's.
    expect(appendFeed([], [wreck(3, 1)], { names, you: 0, seconds: 1 }, next).map(feedText)).toEqual(["Kostas 2 wrecked a car"]);
    // A knockout line keeps its own wording.
    expect(appendFeed([], [ko(1, 0)], { names, you: 0, seconds: 1 }, next)[0]!.kind).toBe("knockout");
  });

  it("reads a ram's knockout as one, led by a car: from the same tick's events or the caller's lookup", () => {
    const ramHit = (who: number, target: number): royale.RoyaleEvent => ({ kind: "hit", who, target, shield: 0, health: 20, ram: 3 });
    const shot = (who: number, target: number): royale.RoyaleEvent => ({ kind: "hit", who, target, shield: 0, health: 20 });
    const lines = appendFeed([], [ramHit(0, 1), ko(1, 0), shot(3, 2), ko(2, 3), ramHit(4, 5), ko(5, 3)], { names, you: 0, seconds: 5 }, next);
    expect(lines.map(feedText)).toEqual(["Lola ran down Kostas 1", "Kostas 2 knocked out Zibah 1", "Kostas 2 knocked out Evan"]);
    expect(lines.map((line) => line.ram === true)).toEqual([true, false, false]);
    // Fed one event at a time (as the HUD does), the lookup says who rammed whom this tick.
    const one = appendFeed([], [ko(1, 0)], { names, you: 0, seconds: 5, rammedBy: (victim) => (victim === 1 ? 0 : null) }, next);
    expect(one.map(feedText)).toEqual(["Lola ran down Kostas 1"]);
    expect(one[0]!.you).toBe("by");
    expect(appendFeed([], [ko(1, 0)], { names, you: 0, seconds: 5, rammedBy: () => null }, next)[0]!.ram).toBeUndefined();
  });

  it("drops a line once it has shown for its time", () => {
    const lines = appendFeed([], [ko(1, 0)], { names, you: 0, seconds: 10 }, next);
    expect(liveFeed(lines, 10 + FEED_LINE_SECONDS - 0.1)).toBe(lines);
    expect(liveFeed(lines, 10 + FEED_LINE_SECONDS)).toHaveLength(0);
  });
});

describe("badges", () => {
  it("names every badge in words", () => {
    expect(Object.values(BADGE_TEXT)).toContain("Knockout!");
    expect(BADGE_TEXT.double).toBe("Double knockout");
    expect(BADGE_TEXT.longShot).toBe("Long shot");
    expect(BADGE_TEXT.stormSurvivor).toBe("Blizzard survivor");
  });

  it("gives Knockout!, then Double knockout inside the window, then Triple", () => {
    const tracker = createBadgeTracker();
    expect(badgesForTick(tracker, [ko(1, 0)], facts({ tick: 100 }))).toEqual(["knockout"]);
    expect(badgesForTick(tracker, [ko(2, 0)], facts({ tick: 100 + HZ * 4 }))).toEqual(["double"]);
    expect(badgesForTick(tracker, [ko(3, 0)], facts({ tick: 100 + HZ * 8 }))).toEqual(["triple"]);
    // Long after: a plain knockout again.
    expect(badgesForTick(tracker, [ko(4, 0)], facts({ tick: 100 + HZ * (8 + MULTI_KNOCKOUT_SECONDS + 1) }))).toEqual(["knockout"]);
  });

  it("ignores knockouts that aren't yours", () => {
    const tracker = createBadgeTracker();
    expect(badgesForTick(tracker, [ko(1, 2), ko(3, null)], facts())).toEqual([]);
  });

  it("adds Long shot for a knockout from over 30 m", () => {
    const tracker = createBadgeTracker();
    const far = Array.from({ length: 20 }, () => body());
    far[1] = body((LONG_SHOT_METRES + 1) * 1000, 0, 0, "out");
    expect(badgesForTick(tracker, [ko(1, 0)], facts({ bodies: far }))).toEqual(["knockout", "longShot"]);
    const near = Array.from({ length: 20 }, () => body());
    near[2] = body((LONG_SHOT_METRES - 1) * 1000, 0, 0, "out");
    expect(badgesForTick(tracker, [ko(2, 0)], facts({ bodies: near, tick: 100 + HZ * 30 }))).toEqual(["knockout"]);
  });

  it("gives Blizzard survivor when a phase ends with you in on low health, once a phase", () => {
    const tracker = createBadgeTracker();
    const low = Array.from({ length: 20 }, () => body());
    low[0] = body(0, 0, STORM_SURVIVOR_HEALTH - 1);
    const ended: royale.RoyaleEvent = { kind: "storm", phase: 3, stage: "wait" };
    expect(badgesForTick(tracker, [ended], facts({ bodies: low }))).toEqual(["stormSurvivor"]);
    expect(badgesForTick(tracker, [ended], facts({ bodies: low }))).toEqual([]);
    // The shrink starting isn't the end of a phase; healthy at the end isn't a survivor.
    expect(badgesForTick(tracker, [{ kind: "storm", phase: 3, stage: "shrink" }], facts({ bodies: low }))).toEqual([]);
    expect(badgesForTick(createBadgeTracker(), [{ kind: "storm", phase: 4, stage: "wait" }], facts())).toEqual([]);
    // The collapse closing counts too.
    expect(badgesForTick(tracker, [{ kind: "storm", phase: 7, stage: "closed" }], facts({ bodies: low }))).toEqual(["stormSurvivor"]);
  });

  it("gives Top 10, then Top 5, once each, only while you're in", () => {
    const tracker = createBadgeTracker();
    const bodies = Array.from({ length: 20 }, (_, i) => body(0, 0, 100, i >= 11 ? "out" : "ground"));
    expect(badgesForTick(tracker, [], facts({ bodies, alive: 11 }))).toEqual([]);
    expect(badgesForTick(tracker, [], facts({ bodies, alive: 10 }))).toEqual(["top10"]);
    expect(badgesForTick(tracker, [], facts({ bodies, alive: 9 }))).toEqual([]);
    expect(badgesForTick(tracker, [], facts({ bodies, alive: 5 }))).toEqual(["top5"]);
    expect(badgesForTick(tracker, [], facts({ bodies, alive: 4 }))).toEqual([]);
    const out = Array.from({ length: 20 }, () => body());
    out[0] = body(0, 0, 0, "out");
    expect(badgesForTick(createBadgeTracker(), [], facts({ bodies: out, alive: 5 }))).toEqual([]);
  });

  it("skips Top 10 when straight into the top 5", () => {
    const tracker = createBadgeTracker();
    expect(badgesForTick(tracker, [], facts({ alive: 4 }))).toEqual(["top5"]);
    expect(badgesForTick(tracker, [], facts({ alive: 3 }))).toEqual([]);
  });

  it("follows a whole headless match: one feed line per knockout and per wreck, badges only for the player", () => {
    const state = royale.createRoyaleMatch(5, Array.from({ length: 20 }, (_, i) => ({ id: `e${i}` })));
    const bots = royale.createRoyaleBots(state, state.bodies.map(() => "medium" as const));
    const tracker = createBadgeTracker();
    const names = entrantNames(state.bodies.map((b) => `E${b.index}`));
    let lines: readonly FeedLine[] = [];
    let knockouts = 0;
    let wrecks = 0;
    let n = 0;
    const earned: string[] = [];
    while (state.phase !== "over" && state.tick < 30 * 60 * 12) {
      royale.stepRoyale(state, royale.botInputs(bots, state));
      knockouts += state.events.filter((e) => e.kind === "knockout").length;
      // The bots drive (match v7), so cars get wrecked: each is a feed line too.
      wrecks += state.events.filter((e) => e.kind === "vehicle" && e.action === "wreck").length;
      lines = appendFeed(lines, state.events, { names, you: 0, seconds: state.tick / HZ }, () => (n += 1));
      earned.push(...badgesForTick(tracker, state.events, { tick: state.tick, simHz: HZ, you: 0, bodies: state.bodies, alive: state.alive }));
    }
    expect(state.phase).toBe("over");
    expect(knockouts).toBe(19);
    expect(n).toBe(19 + wrecks);
    expect(lines.length).toBeLessThanOrEqual(FEED_LINES);
    const mine = state.bodies[0]!;
    const kos = earned.filter((b) => b === "knockout" || b === "double" || b === "triple").length;
    expect(kos).toBe(mine.knockouts);
    expect(earned.some((b) => b === "top10" || b === "top5")).toBe(mine.placement! <= 10);
  });
});
