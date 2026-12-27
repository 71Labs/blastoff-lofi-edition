/**
 * Pure game-feel rules for the battle HUD: which events buzz the phone (and how), when the
 * scene holds a frame on impact, and the competitive callouts ("You took the lead", "Rival
 * needs 3", pickup streaks). No React, no DOM: tested in feel-model.test.mts.
 *
 * "You" is the character you drive (`controlledSlot`), not your whole crew.
 */
import type { BattleEvent, SlotIndex, TeamId } from "../../contracts";
import type { RumblePreset } from "../../input/haptics";

export interface FeelContext {
  playerTeam: TeamId;
  /** The slot you drive. */
  controlledSlot: SlotIndex;
}

/* ------------------------------------------------------------------ haptics */

/** Vibration patterns, ms (Android; iOS Safari has no vibration API). Light for routine, longer for bad news. */
export const HAPTICS = {
  /** You grabbed a cell. */
  pickup: 10,
  /** A cell went into your rocket. */
  deposit: 16,
  /** Your shot landed: two quick taps, like a hit marker you can feel. */
  hitConfirm: [12, 40, 16],
  /** Your shot knocked a rival off the deck. */
  knockConfirm: [18, 40, 32],
  /** An ability went off. */
  ability: 12,
  /** You took a pulse. */
  hurt: 20,
  /** You got knocked down. */
  knocked: 40,
  /** A rocket launched. */
  launch: [40, 60, 120],
} as const satisfies Record<string, number | readonly number[]>;

export type HapticPattern = number | readonly number[];

function isYou(ctx: FeelContext, team: TeamId, slot: SlotIndex): boolean {
  return team === ctx.playerTeam && slot === ctx.controlledSlot;
}

/** The vibration for one battle event, or null to stay still. */
export function hapticFor(event: BattleEvent, ctx: FeelContext): HapticPattern | null {
  switch (event.kind) {
    case "pickup":
      return isYou(ctx, event.team, event.slot) ? HAPTICS.pickup : null;
    case "deposit":
      return isYou(ctx, event.team, event.slot) ? HAPTICS.deposit : null;
    case "shot":
      if (!isYou(ctx, event.team, event.slot)) return null;
      return event.result === "knockdown" ? HAPTICS.knockConfirm : event.result === "hit" ? HAPTICS.hitConfirm : null;
    case "ability":
      if (!isYou(ctx, event.team, event.slot)) return null;
      return event.ability === "freeze" && !event.target ? null : HAPTICS.ability;
    case "hit":
      return isYou(ctx, event.team, event.slot) ? HAPTICS.hurt : null;
    case "knockdown":
      return isYou(ctx, event.team, event.slot) ? HAPTICS.knocked : null;
    case "launch":
      return HAPTICS.launch;
    default:
      return null;
  }
}

/**
 * The gamepad's rumble for one battle event (game/input/haptics.ts presets), or null: your shots
 * landing (a knockdown heavier), hits on you, your knockdown, pickups and deposits, a launch.
 */
export function rumbleFor(event: BattleEvent, ctx: FeelContext): { preset: RumblePreset; amount: number } | null {
  switch (event.kind) {
    case "pickup":
      return isYou(ctx, event.team, event.slot) ? { preset: "pickup-tick", amount: 1 } : null;
    case "deposit":
      return isYou(ctx, event.team, event.slot) ? { preset: "pickup-tick", amount: 1 } : null;
    case "shot":
      if (!isYou(ctx, event.team, event.slot)) return null;
      return event.result === "knockdown" ? { preset: "heavy-hit-dealt", amount: 1 } : event.result === "hit" ? { preset: "light-hit-dealt", amount: 1 } : null;
    case "hit":
      return isYou(ctx, event.team, event.slot) ? { preset: "hurt", amount: 0.5 } : null;
    case "knockdown":
      return isYou(ctx, event.team, event.slot) ? { preset: "death", amount: 1 } : null;
    case "launch":
      // A rocket going up: a blast felt from across the arena.
      return { preset: "explosion", amount: 12 };
    default:
      return null;
  }
}

/* ----------------------------------------------------------------- hit-stop */

/** How long the scene holds its frame on a knockdown you're part of, ms (render only; the sim runs on). */
export const HIT_STOP_MS = 50;

/** True for a knockdown you landed or took. */
export function hitStopFor(event: BattleEvent, ctx: FeelContext): boolean {
  if (event.kind !== "knockdown") return false;
  if (isYou(ctx, event.team, event.slot)) return true;
  return event.by !== null && isYou(ctx, event.by.team, event.by.slot);
}

/* ----------------------------------------------------------------- callouts */

export type CalloutKind = "lead" | "lostLead" | "rivalClose" | "rivalMatchPoint" | "matchPoint" | "streak";

export interface Callout {
  kind: CalloutKind;
  title: string;
  /** A short line under the title, or null. */
  detail: string | null;
  /** Good news for you, bad news, or neither: the banner's colours and its sound. */
  tone: "good" | "bad";
  /** Higher wins when two arrive together or while one is still up. */
  priority: number;
}

const PRIORITY: Record<CalloutKind, number> = {
  rivalMatchPoint: 5,
  matchPoint: 4,
  rivalClose: 3,
  lead: 2,
  lostLead: 2,
  streak: 1,
};

/** Rival totals this far from the win get a warning ("Rival needs 3", then "Rival needs 1"). */
const RIVAL_WARNINGS: readonly number[] = [3, 1];
/** Pickups by you closer together than this (sim ticks, 4 s at 30 Hz) make a streak. */
export const STREAK_GAP_TICKS = 120;
/** Cells one character can carry (game-core RULES carryLimit). */
export const CARRY_LIMIT = 3;
/** How long a callout stays up, ms. */
export const CALLOUT_MS = 1900;
/** A newer callout of lower priority waits until the current one has been up this long, ms. */
export const CALLOUT_MIN_MS = 900;

const STREAK_TITLES: Record<number, string> = { 2: "Double grab", 3: "Triple grab" };

function scoreLine(mine: number, rival: number): string {
  return `${mine}–${rival}`;
}

/**
 * Follows a battle's events and says when something competitive happened. Feed it every
 * event in order (`push`); it returns the callout an event earns, the most important one
 * when it earns several, or null.
 */
export class CalloutTracker {
  private readonly scores: [number, number] = [0, 0];
  /** -1 level, else the team ahead. */
  private leader: -1 | TeamId = -1;
  private overtime = false;
  private readonly warned = new Set<string>();
  private streak = 0;
  private lastPickup = -Infinity;

  private readonly ctx: FeelContext;

  constructor(
    ctx: FeelContext,
    private readonly fuelToWin = 20,
  ) {
    this.ctx = { ...ctx };
  }

  /** The slot you drive now (a switch moves control mid-battle); a switch ends a streak. */
  setControlledSlot(slot: SlotIndex): void {
    if (slot === this.ctx.controlledSlot) return;
    this.ctx.controlledSlot = slot;
    this.streak = 0;
  }

  push(event: BattleEvent): Callout | null {
    switch (event.kind) {
      case "overtime":
        this.overtime = true;
        return null;
      case "deposit":
        return this.deposit(event.team, event.score, event.tick, event.slot);
      case "pickup":
        return this.pickup(event.team, event.slot, event.carrying, event.tick);
      case "drop":
      case "knockdown":
        if (isYou(this.ctx, event.team, event.slot)) this.streak = 0;
        return null;
      default:
        return null;
    }
  }

  private deposit(team: TeamId, score: number, tick: number, slot: SlotIndex): Callout | null {
    if (isYou(this.ctx, team, slot)) this.streak = 0;
    this.scores[team] = Math.max(this.scores[team], score);
    const you = this.ctx.playerTeam;
    const rival: TeamId = you === 0 ? 1 : 0;
    const mine = this.scores[you];
    const theirs = this.scores[rival];
    const calls: Callout[] = [];

    const leader: -1 | TeamId = mine === theirs ? -1 : mine > theirs ? you : rival;
    if (leader !== this.leader && leader !== -1) {
      calls.push(
        leader === you
          ? this.call("lead", "You took the lead", scoreLine(mine, theirs), "good")
          : this.call("lostLead", "Rival took the lead", scoreLine(mine, theirs), "bad"),
      );
    }
    this.leader = leader;

    // Overtime is sudden death: the next deposit wins, so the countdowns mean nothing there.
    if (!this.overtime && score < this.fuelToWin) {
      const left = this.fuelToWin - score;
      if (team === rival) {
        // Each warning once; a deposit that crosses both calls only the tighter one.
        const [close, last] = RIVAL_WARNINGS as [number, number];
        if (left <= last && !this.warned.has("rival:last")) {
          this.warned.add("rival:last").add("rival:close");
          calls.push(this.call("rivalMatchPoint", `Rival needs ${left}`, "Stop their carriers", "bad"));
        } else if (left <= close && !this.warned.has("rival:close")) {
          this.warned.add("rival:close");
          calls.push(this.call("rivalClose", `Rival needs ${left}`, "Knock out their carriers", "bad"));
        }
      } else if (left === 1 && !this.warned.has("you:1")) {
        this.warned.add("you:1");
        calls.push(this.call("matchPoint", "One more to win", "Bank one more cell", "good"));
      }
    }
    return best(calls);
  }

  private pickup(team: TeamId, slot: SlotIndex, carrying: number, tick: number): Callout | null {
    if (!isYou(this.ctx, team, slot)) return null;
    this.streak = tick - this.lastPickup <= STREAK_GAP_TICKS ? this.streak + 1 : 1;
    this.lastPickup = tick;
    const title = STREAK_TITLES[this.streak];
    if (!title) return null;
    const detail = carrying >= CARRY_LIMIT ? "Full load · bank it" : null;
    return this.call("streak", title, detail, "good");
  }

  private call(kind: CalloutKind, title: string, detail: string | null, tone: Callout["tone"]): Callout {
    return { kind, title, detail, tone, priority: PRIORITY[kind] };
  }
}

function best(calls: readonly Callout[]): Callout | null {
  let top: Callout | null = null;
  for (const call of calls) if (!top || call.priority > top.priority) top = call;
  return top;
}

/**
 * Whether `incoming` replaces the callout on screen: always when nothing is up or it's at
 * least as important, else only once the current one has had CALLOUT_MIN_MS.
 */
export function replacesCallout(current: Callout | null, currentAgeMs: number, incoming: Callout): boolean {
  if (!current) return true;
  return incoming.priority >= current.priority || currentAgeMs >= CALLOUT_MIN_MS;
}
