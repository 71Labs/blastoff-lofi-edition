/** What the results screen says, built only from what the sim recorded (BattleResult). Pure. */
import { RULES } from "@lofi/game-core";
import type { AgentStats, BattleResult, CharacterId, SlotIndex, TeamId } from "../contracts";

export interface OutcomeSummary {
  kind: "win" | "loss" | "draw";
  title: "Victory" | "Defeat" | "Draw";
  detail: string;
}

function rivalTeam(result: BattleResult): TeamId {
  return result.playerTeam === 0 ? 1 : 0;
}

export function teamStats(result: BattleResult, team: TeamId): AgentStats[] {
  return result.stats.filter((row) => row.team === team);
}

export function characterAt(result: BattleResult, team: TeamId, slot: SlotIndex): CharacterId {
  return result.squads[team].lineup[slot];
}

export function outcomeSummary(result: BattleResult): OutcomeSummary {
  const player = result.playerTeam;
  const rival = rivalTeam(result);
  const rivalName = result.squads[rival].name;
  const toWin = RULES.fuelToWin;
  if (result.draw) {
    return {
      kind: "draw",
      title: "Draw",
      detail: result.wentToOvertime ? "Nobody scored in overtime." : "Both rockets filled on the same tick.",
    };
  }
  if (result.playerWon) {
    const detail =
      result.score[player] >= toWin
        ? "Your crew filled the rocket first."
        : result.wentToOvertime
          ? "Your crew scored first in overtime."
          : "Your crew led when time ran out.";
    return { kind: "win", title: "Victory", detail };
  }
  const detail =
    result.score[rival] >= toWin
      ? `${rivalName} filled their rocket first.`
      : result.wentToOvertime
        ? `${rivalName} scored first in overtime.`
        : `${rivalName} led when time ran out.`;
  return { kind: "loss", title: "Defeat", detail };
}
