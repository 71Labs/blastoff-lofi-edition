/**
 * The royale's knockout feed and badges (docs/ROYALE.md, "the knockout feed and badges"),
 * from game-core's per-tick `state.events`. Pure: no React, no DOM; tested in
 * royale-feed.test.mts.
 *
 *   names    each entrant's name for the feed: its character's ("Lola", "Kostas"), numbered
 *            when several bots wear the same character ("Kostas 2")
 *   feed     one line per knockout: "Lola knocked out Kostas 2", "The blizzard caught Zibah",
 *            "Lola ran down Kostas 2" (a car's ram did it: the line leads with a car);
 *            and per car wrecked: "Kostas 2 wrecked Lola's car", "Zibah wrecked a car";
 *            the HUD shows the last FEED_LINES, each for FEED_LINE_SECONDS of match time
 *   badges   what you earned this tick:
 *              Knockout!          you knocked someone out
 *              Double knockout    your second within MULTI_KNOCKOUT_SECONDS (Triple: a third)
 *              Long shot          a knockout from over LONG_SHOT_METRES away
 *              Blizzard survivor  a blizzard phase ended with you still in on under
 *                                 STORM_SURVIVOR_HEALTH health
 *              Top 10, Top 5      you're among the last 10 (5) still in
 */
import type { royale } from "@lofi/game-core";

/* ------------------------------------------------------------------- names */

/**
 * The feed name of every entrant: its character's name, with a number when more than one
 * entrant wears that character (bots share the five bot rigs: "Kostas 1" … "Kostas 4").
 */
export function entrantNames(characterNames: readonly string[]): string[] {
  const count = new Map<string, number>();
  for (const name of characterNames) count.set(name, (count.get(name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return characterNames.map((name) => {
    if ((count.get(name) ?? 0) < 2) return name;
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return `${name} ${n}`;
  });
}

/* -------------------------------------------------------------------- feed */

/** Lines on screen at once, and how long each stays (match seconds; it fades out over the last FEED_FADE_SECONDS). */
export const FEED_LINES = 3;
export const FEED_LINE_SECONDS = 6;
export const FEED_FADE_SECONDS = 1.2;

export interface FeedLine {
  id: number;
  /** Match seconds when it happened. */
  at: number;
  /** A knockout, or a car wrecked ("Kostas 2 wrecked Lola's car"). Default: a knockout. */
  kind?: "knockout" | "wreck";
  /** Who knocked them out or wrecked the car (a name), or null for the blizzard. */
  by: string | null;
  /** Who was knocked out; for a wreck, who was driving (null: nobody was in it). */
  victim: string | null;
  /** You knocked them out or wrecked it ("by"), it was you or your car ("victim"), or neither. */
  you: "by" | "victim" | null;
  /** A knockout a car's ram did ("by" drove it into them). */
  ram?: boolean;
}

/** The sentence a line reads as (screen readers, tests). */
export function feedText(line: Pick<FeedLine, "kind" | "by" | "victim" | "ram">): string {
  const victim = line.victim ?? "A rival";
  if (line.kind === "wreck") return `${line.by ?? "A rival"} wrecked ${line.victim === null ? "a car" : `${victim}'s car`}`;
  if (line.by === null) return `The blizzard caught ${victim}`;
  return line.ram ? `${line.by} ran down ${victim}` : `${line.by} knocked out ${victim}`;
}

/**
 * The feed after this tick's events: a line per knockout and per car wrecked, appended; only
 * the newest FEED_LINES kept. `nextId` numbers new lines (React keys). `driverOf` names who
 * drove a car as its "wreck" event happens (RoyaleLoop.vehicleDriver: the driver's "exit"
 * follows it); without it a wreck reads as an empty car's. A knockout is a ram's when a "hit"
 * with `ram` from its knocker landed on its victim earlier in `events` (the same tick), or when
 * `rammedBy` says so (the caller fed this tick's earlier events one at a time).
 */
export function appendFeed(
  lines: readonly FeedLine[],
  events: readonly royale.RoyaleEvent[],
  ctx: { names: readonly string[]; you: number; seconds: number; driverOf?: (vehicle: number) => number | null; rammedBy?: (victim: number) => number | null },
  nextId: () => number,
): readonly FeedLine[] {
  let out: FeedLine[] | null = null;
  // This batch's rams: victim → the driver whose car hit them.
  let rams: Map<number, number> | null = null;
  for (const event of events) {
    if (event.kind === "hit" && event.ram !== undefined) {
      rams ??= new Map();
      rams.set(event.target, event.who);
      continue;
    }
    if (event.kind === "vehicle" && event.action === "wreck") {
      const driver = ctx.driverOf?.(event.vehicle) ?? null;
      out ??= [...lines];
      out.push({
        id: nextId(),
        at: ctx.seconds,
        kind: "wreck",
        by: ctx.names[event.who] ?? "A rival",
        victim: driver === null ? null : (ctx.names[driver] ?? "A rival"),
        you: event.who === ctx.you ? "by" : driver !== null && driver === ctx.you ? "victim" : null,
      });
      continue;
    }
    if (event.kind !== "knockout") continue;
    out ??= [...lines];
    const rammer = rams?.get(event.victim) ?? ctx.rammedBy?.(event.victim) ?? null;
    out.push({
      id: nextId(),
      at: ctx.seconds,
      kind: "knockout",
      by: event.by === null ? null : (ctx.names[event.by] ?? "A rival"),
      victim: ctx.names[event.victim] ?? "A rival",
      you: event.by === ctx.you ? "by" : event.victim === ctx.you ? "victim" : null,
      ...(event.by !== null && rammer === event.by ? { ram: true } : {}),
    });
  }
  if (!out) return lines;
  return out.length > FEED_LINES ? out.slice(out.length - FEED_LINES) : out;
}

/** The lines still showing at `seconds` (match time). */
export function liveFeed(lines: readonly FeedLine[], seconds: number): readonly FeedLine[] {
  const live = lines.filter((line) => seconds - line.at < FEED_LINE_SECONDS);
  return live.length === lines.length ? lines : live;
}

/* ------------------------------------------------------------------ badges */

export type BadgeKind = "knockout" | "double" | "triple" | "longShot" | "stormSurvivor" | "top10" | "top5";

export const BADGE_TEXT: Record<BadgeKind, string> = {
  knockout: "Knockout!",
  double: "Double knockout",
  triple: "Triple knockout",
  longShot: "Long shot",
  stormSurvivor: "Blizzard survivor",
  top10: "Top 10",
  top5: "Top 5",
};

/** Knockouts this close together (match seconds) count as a double (a triple for three). */
export const MULTI_KNOCKOUT_SECONDS = 10;
/** A knockout from further than this (metres) is a long shot. */
export const LONG_SHOT_METRES = 30;
/** Finishing a storm phase on less health than this earns Blizzard survivor. */
export const STORM_SURVIVOR_HEALTH = 25;

export interface BadgeTracker {
  /** Ticks of your recent knockouts (within the multi-knockout window). */
  recent: number[];
  top10: boolean;
  top5: boolean;
  /** Storm phases you already got Blizzard survivor for. */
  survived: Set<number>;
}

export function createBadgeTracker(): BadgeTracker {
  return { recent: [], top10: false, top5: false, survived: new Set() };
}

/** What the badge rules read from the state after a tick. */
export interface BadgeFacts {
  tick: number;
  simHz: number;
  /** Your entrant index. */
  you: number;
  /** Every body after the tick (positions in mm). */
  bodies: readonly Pick<royale.RoyaleBody, "x" | "z" | "health" | "stage">[];
  /** Entrants still in after the tick. */
  alive: number;
}

/**
 * The badges you earned on this tick, in the order to show them. Mutates `tracker` (what
 * you already have). Badges for knockouts come first, then storm, then placement.
 */
export function badgesForTick(tracker: BadgeTracker, events: readonly royale.RoyaleEvent[], facts: BadgeFacts): BadgeKind[] {
  const out: BadgeKind[] = [];
  const me = facts.bodies[facts.you];
  if (!me) return out;
  const windowTicks = MULTI_KNOCKOUT_SECONDS * facts.simHz;
  for (const event of events) {
    if (event.kind === "knockout" && event.by === facts.you && event.victim !== facts.you) {
      tracker.recent = tracker.recent.filter((tick) => facts.tick - tick < windowTicks);
      tracker.recent.push(facts.tick);
      const streak = tracker.recent.length;
      out.push(streak >= 3 ? "triple" : streak === 2 ? "double" : "knockout");
      const victim = facts.bodies[event.victim];
      if (victim && Math.hypot(victim.x - me.x, victim.z - me.z) / 1000 > LONG_SHOT_METRES) out.push("longShot");
    } else if (event.kind === "storm" && (event.stage === "wait" || event.stage === "closed")) {
      // A phase just finished closing (the storm moved on to the next one's wait, or closed for good).
      const ended = event.phase - 1;
      if (me.stage !== "out" && me.health > 0 && me.health < STORM_SURVIVOR_HEALTH && !tracker.survived.has(ended)) {
        tracker.survived.add(ended);
        out.push("stormSurvivor");
      }
    }
  }
  if (me.stage !== "out") {
    const total = facts.bodies.length;
    if (!tracker.top5 && total > 5 && facts.alive <= 5) {
      tracker.top5 = true;
      tracker.top10 = true;
      out.push("top5");
    } else if (!tracker.top10 && total > 10 && facts.alive <= 10) {
      tracker.top10 = true;
      out.push("top10");
    }
  }
  return out;
}

/** How long a badge stays up (ms) and how many show at once. */
export const BADGE_MS = 2400;
export const BADGE_STACK = 2;
