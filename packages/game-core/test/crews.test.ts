import { describe, expect, it } from "vitest";
import { strategyForRoles, type RoleLineup } from "../src/crews";
import { KIT_ROLES } from "../src/kits";
import { parseStrategy } from "../src/strategy";

const allLineups = (): RoleLineup[] => {
  const out: RoleLineup[] = [];
  for (const a of KIT_ROLES) for (const b of KIT_ROLES) for (const c of KIT_ROLES) out.push([a, b, c]);
  return out;
};

describe("strategyForRoles", () => {
  it("gives a valid strategy for all 216 ordered lineups", () => {
    for (const roles of allLineups()) {
      const strategy = strategyForRoles(roles);
      // Round-trips through the parser unchanged.
      expect(parseStrategy(strategy)).toEqual(strategy);
      expect(strategy.slots.some((slot) => slot.role === "collect")).toBe(true);
      for (const slot of strategy.slots) {
        if (slot.role !== "escort") continue;
        expect(slot.ability).toBe("protect_carrier");
        expect(strategy.slots[slot.targetSlot!]!.role).toBe("collect");
      }
    }
  });

  it("has escorts guard the first other collector; with no collector, slot 0 collects", () => {
    const a = strategyForRoles(["Defender", "Runner", "Collector"]);
    expect(a.slots[0]).toMatchObject({ role: "escort", targetSlot: 1 });
    expect(a.slots[1]).toMatchObject({ role: "collect", route: "fast", returnAtFuel: 1 });
    expect(a.slots[2]).toMatchObject({ role: "collect", route: "safe", returnAtFuel: 3 });
    const b = strategyForRoles(["Support", "Defender", "Disruptor"]);
    expect(b.slots[0]).toMatchObject({ role: "collect", route: "safe", returnAtFuel: 2 });
    expect(b.slots[1]).toMatchObject({ role: "escort", targetSlot: 0 });
    expect(b.slots[2]).toMatchObject({ role: "disrupt", route: "fast", target: "highest_fuel_enemy" });
  });
});
