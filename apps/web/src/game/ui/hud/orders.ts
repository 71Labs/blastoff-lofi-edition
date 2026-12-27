/** What each order does, in one line, from the ruleset's own numbers. Pure; no React. */
import { RULES, type CommandKind, type OrderRules } from "@lofi/game-core";

const seconds = (ticks: number) => Math.round(ticks / RULES.simHz);
const metres = (milli: number) => Math.round(milli / 1000);

export function orderLines({ rush, regroup, defend }: OrderRules): Record<CommandKind, string> {
  // shieldBlocks n > 0: the shield drops after the n-th pulse it blocks (0: it lasts its window).
  const n = regroup.shieldBlocks;
  const blocks = n === 1 ? "the next pulse" : n > 1 ? `the next ${n} pulses` : "pulses";
  const rally = regroup.rallyTicks > 0 && regroup.rallyMinCells > 0 ? ", and that carrier heads home to bank" : "";
  return {
    rush: `Carriers holding ${rush.bankMinCells}+ cells run home and bank.`,
    regroup: `Your richest carrier and anyone within ${metres(regroup.shieldRadiusMilli)} m block ${blocks} for ${seconds(regroup.shieldTicks)} s${rally}.`,
    defend: `For ${seconds(defend.strikeTicks)} s, your escorts and hunter hit any unguarded rival carrier within ${metres(defend.strikeRangeMilli)} m.`,
  };
}

export const ORDER_LINES: Record<CommandKind, string> = orderLines(RULES.orders);
