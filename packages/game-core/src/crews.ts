/** How each role plays, and the plan a crew of three roles gets by default. */
import type { KitRole } from "./kits";
import { parseStrategy, type Fallback, type Role, type Route, type Strategy, type StrategySlot } from "./strategy";

/** Three roles in slot order: index 0 plays slot 0. */
export type RoleLineup = readonly [KitRole, KitRole, KitRole];

/** How a role plays by default. */
export interface RoleTactic {
  role: Role;
  /** Route for collect and disrupt; escorts follow their target. */
  route: Route | null;
  /** Collectors head home at this many cells. */
  returnAtFuel: number | null;
}

export const ROLE_TACTICS: Readonly<Record<KitRole, RoleTactic>> = {
  Runner: { role: "collect", route: "fast", returnAtFuel: 1 },
  Collector: { role: "collect", route: "safe", returnAtFuel: 3 },
  Engineer: { role: "collect", route: "safe", returnAtFuel: 2 },
  Defender: { role: "escort", route: null, returnAtFuel: null },
  Support: { role: "escort", route: null, returnAtFuel: null },
  Disruptor: { role: "disrupt", route: "fast", returnAtFuel: null },
};

/**
 * A valid Strategy for a role lineup.
 * - Escorts guard the first collector other than themselves, with protect_carrier.
 * - A lineup with no collector would never score, so slot 0 collects (safe, return at 2).
 */
export function strategyForRoles(roles: RoleLineup, fallback: Fallback = "regroup"): Strategy {
  const tactics = roles.map((role) => ROLE_TACTICS[role]);
  let collectors = tactics.flatMap((tactic, slot) => (tactic.role === "collect" ? [slot] : []));
  if (collectors.length === 0) {
    tactics[0] = ROLE_TACTICS.Engineer;
    collectors = [0];
  }
  const slots = tactics.map((tactic, index): StrategySlot => {
    const slot = index as 0 | 1 | 2;
    if (tactic.role === "escort") {
      const target = collectors.find((candidate) => candidate !== slot) ?? collectors[0]!;
      return { slot, role: "escort", targetSlot: target as 0 | 1 | 2, ability: "protect_carrier" };
    }
    if (tactic.role === "disrupt") {
      return { slot, role: "disrupt", target: "highest_fuel_enemy", route: tactic.route ?? "fast" };
    }
    return { slot, role: "collect", route: tactic.route ?? "safe", returnAtFuel: tactic.returnAtFuel ?? 2 };
  });
  return parseStrategy({ schemaVersion: 1, slots, fallback });
}
