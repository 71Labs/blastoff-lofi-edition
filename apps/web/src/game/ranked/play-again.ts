/**
 * A finished match, played again from what was sent: its setup, and the log of what was pressed. The
 * server does this before a match counts (server/matches.ts), and anyone can do it afterwards from
 * the match's proof (game/proof). Both run this file, so they can't disagree. Pure.
 */
import { parseStrategy, royale, type Strategy } from "@lofi/game-core";
import type { CharacterId, Lineup } from "../contracts";
import { HOUSE_CREWS, getHouseCrew } from "../data/house-crews";
import { ROSTER } from "../data/roster";
import { readInputLog } from "./input-log";
import { replayBattle, replayRoyale, type Played } from "./replay";

export type RankedMode = "royale" | "battle";
export type RankedSetup = { lineup: Lineup; strategy: Strategy; opponent: string } | { drop: number | null };

const TICKS_PER_SECOND = 30;
const MAX_TICKS: Record<RankedMode, number> = { battle: 5 * 60 * TICKS_PER_SECOND, royale: 20 * 60 * TICKS_PER_SECOND };

/** What was sent isn't a match this game could have played. */
export class NotAMatch extends Error {}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isYeti = (id: unknown): id is CharacterId => ROSTER.some((character) => character.id === id);

/** A setup as it's kept: only what the match needs, always in the same order, so its text has one hash. */
export function readSetup(mode: RankedMode, raw: unknown): RankedSetup {
  if (!isObject(raw)) throw new NotAMatch("A match needs its setup and inputs");
  if (mode === "royale") {
    const { drop } = raw;
    if (drop !== null && !(Number.isInteger(drop) && (drop as number) >= 0 && (drop as number) < royale.world().dropPoints.length)) throw new NotAMatch("drop isn’t a place on the map");
    return { drop: drop as number | null };
  }
  const { lineup, strategy, opponent } = raw;
  if (!Array.isArray(lineup) || lineup.length !== 3 || !lineup.every(isYeti) || new Set(lineup).size !== 3) throw new NotAMatch("lineup must be three yetis");
  if (!HOUSE_CREWS.some((crew) => crew.id === opponent)) throw new NotAMatch("opponent isn’t a crew in this game");
  try {
    return { lineup: lineup as unknown as Lineup, strategy: parseStrategy(strategy), opponent: opponent as string };
  } catch {
    throw new NotAMatch("strategy isn’t one this game takes");
  }
}

/** How the match went for the player, or null when the log stops before it's over. */
export function playAgain(mode: RankedMode, seed: number, setup: RankedSetup, log: Uint8Array): Played | null {
  const frames = readInputLog(log, MAX_TICKS[mode]);
  if (!frames) throw new NotAMatch("inputs isn’t a log this game wrote");
  if ("drop" in setup) return replayRoyale(seed, setup.drop, frames);
  const squad = { id: "player", name: "Your crew", lineup: setup.lineup, strategy: setup.strategy };
  return replayBattle({ seed, playerTeam: 0, squads: [squad, getHouseCrew(setup.opponent)], manual: { slot: 0 } }, frames);
}
