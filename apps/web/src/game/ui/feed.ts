/**
 * Turns MatchEvents into short feed lines for the battle HUD, from the player's point
 * of view ("Your Pema deposited 2 fuel", "Rival Static pulsed your Boulder").
 * Consecutive deposits by the same agent merge into one line. Pure.
 */
import type { MatchEvent, SlotIndex, TeamId } from "../contracts";
import type { IconName } from "./components/Icon";
import { COMMAND_ICONS, COMMAND_LABELS } from "./format";

/** Deposits by one agent this close together (in sim ticks) merge into one line. 1 s per cell at 30 Hz, plus slack. */
const DEPOSIT_MERGE_TICKS = 45;
/** How long a line stays on screen, in sim ticks (4 s at 30 Hz). */
const FEED_LINE_TICKS = 120;
const FEED_LINE_LIMIT = 6;

export interface FeedContext {
  playerTeam: TeamId;
  /** Character name for an agent, e.g. "Pema". */
  name(team: TeamId, slot: SlotIndex): string;
}

export interface FeedLine {
  /** Stable React key: kept when later deposits merge into the line. */
  id: number;
  kind: "deposit" | "hit" | "knockdown" | "shield" | "steal" | "command" | "overtime";
  /** Tick of the latest event in the line; the HUD hides lines older than FEED_LINE_TICKS. */
  tick: number;
  /** The team the line is good news for, or null when neutral. */
  team: TeamId | null;
  icon: IconName;
  text: string;
  /** For deposit lines: the depositor and how many cells so far. */
  agent: { team: TeamId; slot: SlotIndex } | null;
  count: number;
}

function who(ctx: FeedContext, team: TeamId, slot: SlotIndex, start: boolean): string {
  const owner = team === ctx.playerTeam ? "your" : "rival";
  const prefix = start ? owner.charAt(0).toUpperCase() + owner.slice(1) : owner;
  return `${prefix} ${ctx.name(team, slot)}`;
}

function other(team: TeamId): TeamId {
  return team === 0 ? 1 : 0;
}

function depositText(ctx: FeedContext, team: TeamId, slot: SlotIndex, count: number): string {
  return `${who(ctx, team, slot, true)} deposited ${count} fuel`;
}

/** A fresh line for one event, or null for events the feed skips (spawns, pickups, drops, the end). */
function describeFeedEvent(event: MatchEvent, ctx: FeedContext, id: number): FeedLine | null {
  switch (event.kind) {
    case "deposit":
      return {
        id,
        kind: "deposit",
        tick: event.tick,
        team: event.team,
        icon: "deposit",
        text: depositText(ctx, event.team, event.slot, 1),
        agent: { team: event.team, slot: event.slot },
        count: 1,
      };
    case "hit":
      return {
        id,
        kind: "hit",
        tick: event.tick,
        team: event.by ? event.by.team : other(event.team),
        icon: "stun",
        text: event.by
          ? `${who(ctx, event.by.team, event.by.slot, true)} pulsed ${who(ctx, event.team, event.slot, false)}`
          : `${who(ctx, event.team, event.slot, true)} got pulsed`,
        agent: null,
        count: 1,
      };
    case "knockdown":
      return {
        id,
        kind: "knockdown",
        tick: event.tick,
        team: event.by ? event.by.team : other(event.team),
        icon: "stun",
        text: event.by
          ? `${who(ctx, event.by.team, event.by.slot, true)} knocked ${who(ctx, event.team, event.slot, false)} off the deck`
          : `${who(ctx, event.team, event.slot, true)} fell off the deck`,
        agent: null,
        count: 1,
      };
    case "shield":
      return {
        id,
        kind: "shield",
        tick: event.tick,
        team: event.guard.team,
        icon: "shield",
        text: `${who(ctx, event.guard.team, event.guard.slot, true)} blocked a pulse on ${who(ctx, event.team, event.slot, false)}`,
        agent: null,
        count: 1,
      };
    case "regroupShield":
      // The Regroup shield (no guard) blocked a pulse on the agent it covered.
      return {
        id,
        kind: "shield",
        tick: event.tick,
        team: event.team,
        icon: "shield",
        text: `Regroup shield blocked a pulse on ${who(ctx, event.team, event.slot, false)}`,
        agent: null,
        count: 1,
      };
    case "steal":
      return {
        id,
        kind: "steal",
        tick: event.tick,
        team: event.team,
        icon: "fuel-cell",
        text: `${who(ctx, event.team, event.slot, true)} stole ${event.count === 1 ? "a cell" : `${event.count} cells`} from ${who(ctx, event.from.team, event.from.slot, false)}`,
        agent: null,
        count: event.count,
      };
    case "command":
      return {
        id,
        kind: "command",
        tick: event.tick,
        team: event.team,
        icon: COMMAND_ICONS[event.command],
        text: `${event.team === ctx.playerTeam ? "You" : "Rival"} called ${COMMAND_LABELS[event.command]}`,
        agent: null,
        count: 1,
      };
    case "overtime":
      return {
        id,
        kind: "overtime",
        tick: event.tick,
        team: null,
        icon: "cooldown",
        text: "Overtime: the next deposit wins",
        agent: null,
        count: 1,
      };
    default:
      return null;
  }
}

/**
 * Appends events to the feed, oldest first. Returns a new array (or `lines` itself when
 * nothing changed). `nextId` hands out React keys.
 */
export function appendFeedLines(
  lines: readonly FeedLine[],
  events: readonly MatchEvent[],
  ctx: FeedContext,
  nextId: () => number,
  limit = FEED_LINE_LIMIT,
): readonly FeedLine[] {
  let out: FeedLine[] | null = null;
  for (const event of events) {
    const current: FeedLine[] = out ?? [...lines];
    if (event.kind === "deposit") {
      const index = findLastIndex(
        current,
        (line) =>
          line.kind === "deposit" &&
          line.agent !== null &&
          line.agent.team === event.team &&
          line.agent.slot === event.slot &&
          event.tick - line.tick <= DEPOSIT_MERGE_TICKS,
      );
      const merged = index >= 0 ? current[index] : undefined;
      if (merged) {
        const count = merged.count + 1;
        current[index] = { ...merged, tick: event.tick, count, text: depositText(ctx, event.team, event.slot, count) };
        out = current;
        continue;
      }
    }
    const line = describeFeedEvent(event, ctx, 0);
    if (!line) continue;
    current.push({ ...line, id: nextId() });
    out = current;
  }
  if (!out) return lines;
  return out.length > limit ? out.slice(out.length - limit) : out;
}

/** Lines still on screen at `tick`, newest last, at most `max`. */
export function visibleFeedLines(lines: readonly FeedLine[], tick: number, max = 3): FeedLine[] {
  return lines.filter((line) => tick - line.tick < FEED_LINE_TICKS).slice(-max);
}

function findLastIndex<T>(items: readonly T[], test: (item: T) => boolean): number {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item !== undefined && test(item)) return i;
  }
  return -1;
}
