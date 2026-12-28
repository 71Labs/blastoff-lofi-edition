/**
 * How a Royale match went, for the results screen and your record, and the words the screen shows.
 * Pure, so it's tested.
 *
 * You usually go out while the others play on, before game-core has a result, so this reads the
 * bodies as they stand: everyone's place (null while still in), knockouts, damage, who knocked them
 * out and how long they lasted. Once the match is over it's the same as `state.result`.
 */
import type { royale } from "@lofi/game-core";
import type { CharacterId } from "../../contracts";
import { getCharacter } from "../../data/roster";

export interface RoyaleMatchResult {
  /** The match's seed: your record counts each one once. */
  seed: number;
  entrants: number;
  /** The last one standing (an entrant index), or null while the match is still on. */
  winner: number | null;
  /** Per entrant: its finishing place (1 = winner), or null while it's still in. */
  placements: (number | null)[];
  /** Per entrant: how many it knocked out. */
  knockouts: number[];
  /** Per entrant: damage its shots dealt (shield and health). */
  damageDealt: number[];
  /** Per entrant: who knocked it out (an entrant index); null for the blizzard, the winner, or still in. */
  knockedOutBy: (number | null)[];
  /** Per entrant: seconds from the drop to its knockout; the match so far while still in (the winner: its length). */
  survivedSeconds: number[];
  /** Per entrant: the roster character it's drawn as. */
  characters: CharacterId[];
  /** Seconds played so far, the whole match once it's over. */
  lengthSeconds: number;
}

/**
 * The result as it stands: call it when you're knocked out or the match ends (the
 * loop's `state` and `characters`).
 */
export function royaleMatchResult(state: royale.RoyaleState, characters: readonly CharacterId[]): RoyaleMatchResult {
  const hz = state.rules.simHz;
  const done = state.result;
  const endTick = done ? done.lengthTicks : state.tick;
  return {
    seed: state.seed,
    entrants: state.bodies.length,
    winner: done ? done.winner : null,
    placements: state.bodies.map((body) => body.placement),
    knockouts: state.bodies.map((body) => body.knockouts),
    damageDealt: state.bodies.map((body) => body.damageDealt),
    knockedOutBy: state.bodies.map((body) => body.knockedOutBy),
    survivedSeconds: state.bodies.map((body) => (body.knockedOutTick ?? endTick) / hz),
    characters: state.bodies.map((body, i) => characters[i] ?? characters[0]!),
    lengthSeconds: endTick / hz,
  };
}

/* ------------------------------------------------------------------ words */

/** 252.4 -> "4:12" (whole seconds, rounded down: time you actually lasted). */
export function formatSurvived(seconds: number): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const number = new Intl.NumberFormat("en-US");

export interface RoyaleStat {
  label: string;
  value: string;
}

export interface RoyaleResultView {
  won: boolean;
  /** "You won!", "#7 of 20". */
  title: string;
  /** What happened, in a line. */
  detail: string;
  /** Knockouts, damage, time survived. */
  stats: RoyaleStat[];
}

/** What the results say about entrant `playerId`'s match. */
export function royaleResultView(result: RoyaleMatchResult, playerId: number): RoyaleResultView {
  const place = result.placements[playerId] ?? null;
  const rivals = Math.max(0, result.entrants - 1);
  const by = result.knockedOutBy[playerId] ?? null;
  const won = place === 1;
  const outlasted = place === null ? 0 : result.entrants - place;
  const how = by === null ? "The blizzard caught you." : `${getCharacter(result.characters[by] ?? result.characters[0]!).name} knocked you out.`;
  return {
    won,
    title: won ? "You won!" : place === null ? "Still in" : `#${place} of ${result.entrants}`,
    detail: won ? `You outlasted all ${rivals} of them.` : place === null ? "The match is still on." : outlasted === 0 ? `${how} First one out this time.` : `${how} You outlasted ${outlasted}.`,
    stats: [
      { label: "Knockouts", value: number.format(result.knockouts[playerId] ?? 0) },
      { label: "Damage", value: number.format(Math.round(result.damageDealt[playerId] ?? 0)) },
      { label: "Survived", value: formatSurvived(result.survivedSeconds[playerId] ?? 0) },
    ],
  };
}
