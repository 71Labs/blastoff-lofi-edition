/**
 * What a team's orders are doing to each of its agents right now, for the order rings under
 * the actors. Display only: it reads the match state and mirrors the sim's own checks
 * (match.ts `orderGoal`, `regroupShielded`, `resolveDisrupt`), never changes it.
 */
import { regroupShield, type AgentState, type MatchState, type TeamId } from "@lofi/game-core";
import type { OrderEffect } from "../contracts";

/**
 * One agent's effect, the most urgent first when several apply: shielded (the next pulse on
 * it is blocked), striking (it may pulse an unguarded rival carrier close by), banking (Rush
 * sends it home), rallying (Regroup sends its anchor home to bank while it holds cells).
 */
function orderEffect(state: MatchState, agent: AgentState): OrderEffect | null {
  const rules = state.rules.orders;
  const orders = state.orders[agent.team];
  const tick = state.tick;
  const shield = regroupShield(state, agent.team);
  if (shield) {
    const anchor = state.agents.find((other) => other.team === agent.team && other.slot === shield.anchor);
    if (anchor === agent) return "shielded";
    if (anchor) {
      const dx = anchor.x - agent.x;
      const dy = anchor.y - agent.y;
      const dz = anchor.z - agent.z;
      const radius = rules.regroup.shieldRadiusMilli;
      if (dx * dx + dy * dy + dz * dz <= radius * radius) return "shielded";
    }
  }
  const defend = orders.issued.defend;
  if (defend >= 0 && tick <= defend + rules.defend.strikeTicks) {
    const striker = agent.role === "disrupt" || (agent.role === "escort" && agent.carried === 0);
    // Only while it can still pulse: a striker that already hit (or is stunned) shows its own state.
    if (striker && agent.abilityCooldown === 0 && agent.stunTicks === 0 && agent.recoveryTicks === 0) return "striking";
  }
  const rush = orders.issued.rush;
  if (rush >= 0 && tick <= rush + rules.rush.bankTicks && agent.carried >= Math.max(1, rules.rush.bankMinCells)) return "banking";
  // As match.ts `orderGoal`: the anchor heads home while it holds rallyMinCells+.
  const regroup = orders.issued.regroup;
  const rally = rules.regroup.rallyMinCells;
  if (regroup >= 0 && tick <= regroup + rules.regroup.rallyTicks && agent.slot === orders.anchor && rally > 0 && agent.carried >= rally) {
    return "rallying";
  }
  return null;
}

/** Each of `team`'s agents' effects, by slot. */
export function teamOrderEffects(state: MatchState, team: TeamId): [OrderEffect | null, OrderEffect | null, OrderEffect | null] {
  const out: [OrderEffect | null, OrderEffect | null, OrderEffect | null] = [null, null, null];
  for (const agent of state.agents) if (agent.team === team) out[agent.slot] = orderEffect(state, agent);
  return out;
}
