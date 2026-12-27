/** Building a battle. Pure (no zustand, no DOM). */
import { RULES, parseStrategy, type Strategy } from "@lofi/game-core";
import type { BattleSetup, DraftLineup, Lineup, Squad } from "../contracts";
import { getHouseCrew } from "../data/house-crews";
import { strategyForLineup } from "../data/roster";

/** You start by driving the crew lead. */
const MANUAL_LEAD_SLOT = 0;

let nextBattleId = 1;

/** A battle seed: 1..2^31-1. */
function randomSeed(): number {
  return Math.floor(Math.random() * 0x7fffffff) + 1;
}

/** The three picked characters, or null while a slot is empty. */
export function fullDraft(draft: DraftLineup): Lineup | null {
  const [a, b, c] = draft;
  return a && b && c ? [a, b, c] : null;
}

/** The player's squad: their lineup and plan (checked with parseStrategy), or the lineup's default plan. Null for an invalid plan. */
export function playerSquad(lineup: Lineup, strategy?: Strategy): Squad | null {
  if (!strategy) return { id: "player", name: "Your crew", lineup, strategy: strategyForLineup(lineup) };
  try {
    return { id: "player", name: "Your crew", lineup, strategy: parseStrategy(strategy) };
  } catch {
    return null;
  }
}

/** A battle against the house crew `opponentId`. */
export function newBattle(squad: Squad, opponentId: string, seed = randomSeed()): BattleSetup {
  return {
    id: nextBattleId++,
    seed,
    playerTeam: 0,
    squads: [squad, getHouseCrew(opponentId)],
    rules: RULES,
    manual: { slot: MANUAL_LEAD_SLOT },
  };
}
