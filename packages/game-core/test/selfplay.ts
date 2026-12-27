/** Battles between AI crews, played without a screen, and what must hold in any battle. */
import { strategyForRoles, type RoleLineup } from "../src/crews";
import { KIT_ROLES, kitsForRoles } from "../src/kits";
import { createMatch, runMatch, type MatchState, type Outcome } from "../src/match";
import { RULES, ticks } from "../src/rules";

/** Every multiset of three roles (56), each in KIT_ROLES order. */
export function roleCompositions(): RoleLineup[] {
  const out: RoleLineup[] = [];
  for (let a = 0; a < KIT_ROLES.length; a += 1)
    for (let b = a; b < KIT_ROLES.length; b += 1) for (let c = b; c < KIT_ROLES.length; c += 1) out.push([KIT_ROLES[a]!, KIT_ROLES[b]!, KIT_ROLES[c]!]);
  return out;
}

export interface Played {
  /** What went wrong: it never ended, or cells appeared or vanished. Null when all is well. */
  broken: string | null;
  outcome: Outcome;
  ticks: number;
}

/** One battle under the rules the game plays, with each side's roles, plans and kits. */
export function playLineups(home: RoleLineup, away: RoleLineup, seed: number): Played {
  const rules = RULES;
  const state = runMatch(createMatch({ rules, seed, strategies: [strategyForRoles(home), strategyForRoles(away)], kits: [kitsForRoles(home), kitsForRoles(away)] }));
  const ended = state.phase === "finished" && state.tick <= ticks(rules.regulationSeconds + rules.overtimeSeconds, rules.simHz);
  const broken = !ended ? "never ended" : !fuelConserved(state) ? "lost count of its fuel" : null;
  return { broken: broken && `${home.join("+")} v ${away.join("+")} seed ${seed} ${broken}`, outcome: state.outcome, ticks: state.tick };
}

/** Points for `team`: 1 for a win, half for a draw. */
export const points = (played: Played, team: 0 | 1): number => (played.outcome === "draw" ? 0.5 : played.outcome === `team${team}` ? 1 : 0);

/**
 * Fuel is never made or lost: every cell is loose, banked or held by exactly the agent that
 * counts it, and the score is the cells banked.
 */
export function fuelConserved(state: MatchState): boolean {
  if (state.fuel.length !== state.spawned) return false;
  if (state.fuel.filter((cell) => cell.state === "deposited").length !== state.deposited[0] + state.deposited[1]) return false;
  if (state.fuel.some((cell) => (cell.state === "carried") !== (cell.carrier !== null))) return false;
  return state.agents.every((agent) => state.fuel.filter((cell) => cell.carrier?.team === agent.team && cell.carrier.slot === agent.slot).length === agent.carried);
}
