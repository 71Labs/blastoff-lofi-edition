/**
 * How the rival crews (data/crew.ts) play. Each has its own plan, order policy and AI level (game-core
 * house-ai.ts; null: the plain AI). The difficulty is measured, not guessed: how often a decent
 * player's crew beats them (house-crews.test.mts keeps the labels honest).
 */
import { parseStrategy, type CommandKind } from "@lofi/game-core";
import type { CommandPolicy, HouseCrew } from "../contracts";
import { RIVALS } from "./crew";

export const HOUSE_CREWS: readonly HouseCrew[] = [
  {
    ...RIVALS[0],
    level: null,
    commandPolicy: "none",
    strategy: parseStrategy({
      schemaVersion: 1,
      slots: [
        { slot: 0, role: "collect", route: "safe", returnAtFuel: 3 },
        { slot: 1, role: "collect", route: "safe", returnAtFuel: 2 },
        { slot: 2, role: "escort", targetSlot: 0, ability: "protect_carrier" },
      ],
      fallback: "regroup",
    }),
  },
  {
    ...RIVALS[1],
    level: null,
    commandPolicy: "defensive",
    strategy: parseStrategy({
      schemaVersion: 1,
      slots: [
        { slot: 0, role: "collect", route: "safe", returnAtFuel: 3 },
        { slot: 1, role: "collect", route: "safe", returnAtFuel: 1 },
        { slot: 2, role: "escort", targetSlot: 0, ability: "protect_carrier" },
      ],
      fallback: "hold",
    }),
  },
  {
    ...RIVALS[2],
    level: null,
    commandPolicy: "aggressive",
    strategy: parseStrategy({
      schemaVersion: 1,
      slots: [
        { slot: 0, role: "collect", route: "fast", returnAtFuel: 1 },
        { slot: 1, role: "collect", route: "fast", returnAtFuel: 2 },
        { slot: 2, role: "disrupt", target: "highest_fuel_enemy", route: "fast" },
      ],
      fallback: "regroup",
    }),
  },
  {
    ...RIVALS[3],
    level: "medium",
    commandPolicy: "balanced",
    strategy: parseStrategy({
      schemaVersion: 1,
      slots: [
        { slot: 0, role: "collect", route: "safe", returnAtFuel: 2 },
        { slot: 1, role: "escort", targetSlot: 0, ability: "protect_carrier" },
        { slot: 2, role: "disrupt", target: "highest_fuel_enemy", route: "fast" },
      ],
      fallback: "regroup",
    }),
  },
];

export const DEFAULT_OPPONENT_ID = "snow-pups";

export function getHouseCrew(id: string): HouseCrew {
  return HOUSE_CREWS.find((crew) => crew.id === id) ?? HOUSE_CREWS.find((crew) => crew.id === DEFAULT_OPPONENT_ID)!;
}

/** What a house crew can see when deciding on a command. All sim-derived, so a battle's seed and inputs decide it. */
export interface HouseCommandView {
  /** Seconds left in the current phase. */
  secondsLeft: number;
  phase: "regulation" | "overtime";
  ownScore: number;
  rivalScore: number;
  /** True when the sim would accept a command now. */
  ready: boolean;
}

/**
 * Pure and deterministic: the same view always gives the same answer. The loop asks
 * twice a second and applies the answer before the next sim step.
 *
 * The policy is one of the crew's difficulty dials: a Rush also sprints the crew's AI for its
 * window (game-core BalanceRules.rushSprintPermille), so how often a crew rushes sets how
 * hard it pushes:
 * - none (easy): never orders.
 * - balanced (normal): rushes while it isn't ahead; late, 3 up, it defends the lead.
 * - defensive (normal): defends any lead, rushes only once 3 behind.
 * - aggressive (hard): rushes from the start unless 3 up; late, 3 up, it defends.
 */
export function houseCommand(policy: CommandPolicy, view: HouseCommandView): CommandKind | null {
  if (!view.ready || policy === "none") return null;
  const lead = view.ownScore - view.rivalScore;
  const late = view.phase === "overtime" || view.secondsLeft <= 30;
  switch (policy) {
    case "balanced":
      if (lead <= 0) return "rush";
      return late && lead >= 3 ? "defend" : null;
    case "aggressive":
      if (lead <= 2) return "rush";
      return late ? "defend" : null;
    case "defensive":
      if (lead > 0) return "defend";
      return lead <= -3 ? "rush" : null;
    default:
      return null;
  }
}
