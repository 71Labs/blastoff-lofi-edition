/**
 * Plays a match again from its seed and what the player pressed, with nothing drawn. The engine is
 * exact, so this is the match they played. Null when the log stops before the player's match does.
 */
import { RULES, diffSnapshots, emptyStats, royale, snapshotMatch, step, tallyEvents } from "@lofi/game-core";
import type { BattleSetup } from "../contracts";
import { PLAYER_INDEX, ROYALE_ENTRANT_COUNT, royaleDifficulties, royaleEntrants } from "../royale/session/royale-logic";
import { beforeTick, createBattle } from "./battle-sim";
import type { Frame } from "./input-log";

export interface Played {
  /** 1 for a win; a 3v3 is won (1) or not (2). */
  place: number;
  knockouts: number;
  ticks: number;
}

export function replayBattle(setup: Omit<BattleSetup, "id" | "rules">, frames: readonly Frame[]): Played | null {
  const state = createBattle({ ...setup, rules: RULES });
  const stats = emptyStats();
  let before = snapshotMatch(state);
  for (const frame of frames) {
    beforeTick(state, setup, frame);
    step(state);
    const after = snapshotMatch(state);
    tallyEvents(stats, diffSnapshots(before, after));
    before = after;
    if (state.phase !== "finished") continue;
    const knockouts = stats.filter((agent) => agent.team === setup.playerTeam).reduce((sum, agent) => sum + agent.knockdowns, 0);
    return { place: state.outcome === `team${setup.playerTeam}` ? 1 : 2, knockouts, ticks: state.tick };
  }
  return null;
}

export function replayRoyale(seed: number, drop: number | null, frames: readonly Frame[]): Played | null {
  const state = royale.createRoyaleMatch(seed, royaleEntrants(ROYALE_ENTRANT_COUNT, drop));
  const bots = royale.createRoyaleBots(state, royaleDifficulties(seed, ROYALE_ENTRANT_COUNT));
  const you = state.bodies[PLAYER_INDEX]!;
  for (const frame of frames) {
    const inputs = royale.botInputs(bots, state);
    inputs[PLAYER_INDEX] = frame;
    royale.stepRoyale(state, inputs);
    if (you.placement !== null && (you.stage === "out" || state.phase === "over")) return { place: you.placement, knockouts: you.knockouts, ticks: state.tick };
  }
  return null;
}
