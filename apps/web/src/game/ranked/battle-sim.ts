/**
 * The parts of a 3v3 that decide it: how the match is made, and what happens before each tick. The
 * loop you play on (session/match-loop.ts) and the server's replay (replay.ts) both run on these,
 * so they can't drift apart. Pure.
 */
import {
  ABILITY_KINDS,
  applyInput,
  commandCooldownRemaining,
  createMatch,
  issueCommand,
  kitsForCharacters,
  ticks,
  type ManualInput,
  type MatchState,
  type TeamId,
  type TeamKits,
} from "@lofi/game-core";
import type { BattleSetup, Squad } from "../contracts";
import { houseCommand } from "../data/house-crews";
import { getCharacter } from "../data/roster";

/** House crews reconsider commands twice a second. */
const OPPONENT_DECISION_TICKS = 15;

/** Each slot's kit comes from its character: the role's kit plus the character's own perk. */
function kitsOf(squad: Squad): TeamKits {
  const [a, b, c] = squad.lineup.map((id) => ({ id, role: getCharacter(id).role }));
  return kitsForCharacters([a!, b!, c!]);
}

export function createBattle({ rules, seed, squads: [home, away], manual }: Pick<BattleSetup, "rules" | "seed" | "squads" | "manual">): MatchState {
  return createMatch({
    rules,
    seed,
    strategies: [home.strategy, away.strategy],
    kits: [kitsOf(home), kitsOf(away)],
    manual: { teams: [{ slot: manual.slot }, null] },
    abilities: { teams: [ABILITY_KINDS, null] },
    house: away.level ? { team: 1, level: away.level } : null,
  });
}

/**
 * Seconds left in the current phase (regulation, then overtime). Once finished, the clock
 * stays where the match ended: a rocket filled with 13 s to go shows 0:13, not 0:00.
 */
export function secondsLeft(state: MatchState): number {
  const hz = state.rules.simHz;
  const regulation = ticks(state.rules.regulationSeconds, hz);
  const overtime = ticks(state.rules.overtimeSeconds, hz);
  const inRegulation = state.phase === "regulation" || (state.phase === "finished" && state.tick <= regulation);
  if (inRegulation) return Math.max(0, (regulation - state.tick) / hz);
  return Math.max(0, (regulation + overtime - state.tick) / hz);
}

/**
 * Before a tick: the player's frame (null until they've touched anything, and the sim plays their
 * character), and twice a second the rival crew's own order.
 */
export function beforeTick(state: MatchState, setup: Pick<BattleSetup, "playerTeam" | "squads">, frame: ManualInput | null): void {
  const mine = setup.playerTeam;
  if (frame) applyInput(state, mine, frame);
  if (state.tick % OPPONENT_DECISION_TICKS !== 0) return;
  const rival: TeamId = mine === 0 ? 1 : 0;
  const kind = houseCommand(setup.squads[1].commandPolicy, {
    secondsLeft: secondsLeft(state),
    phase: state.phase === "overtime" ? "overtime" : "regulation",
    ownScore: state.deposited[rival],
    rivalScore: state.deposited[mine],
    ready: state.phase !== "finished" && commandCooldownRemaining(state, rival) === 0,
  });
  if (kind) issueCommand(state, rival, kind);
}
