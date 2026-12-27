import { describe, expect, it } from "vitest";
import { FUEL_SPAWNS, baseOf, reachable } from "../src/arena";
import { createMatch, runMatch, step } from "../src/match";
import { RULES, ticks } from "../src/rules";
import { StrategyError, parseStrategy, strategyHash } from "../src/strategy";
import { fuelConserved } from "./selfplay";

describe("navigation", () => {
  it("reaches every fuel spawn and both deposits from each base", () => {
    for (const origin of [baseOf(0), baseOf(1)] as const) {
      const nodes = reachable(origin);
      for (const spawn of FUEL_SPAWNS) expect(nodes).toContain(spawn);
      expect(nodes).toContain(baseOf(0));
      expect(nodes).toContain(baseOf(1));
    }
  });
});

describe("strategy", () => {
  it("accepts the bounded sample and rejects cycles", () => {
    const strategy = parseStrategy({
      schemaVersion: 1,
      slots: [
        { slot: 0, role: "collect", route: "safe", returnAtFuel: 2 },
        { slot: 1, role: "escort", targetSlot: 0, ability: "protect_carrier" },
        { slot: 2, role: "disrupt", target: "highest_fuel_enemy", route: "fast" },
      ],
      fallback: "regroup",
    });
    expect(strategyHash(strategy)).toHaveLength(8);
    expect(() =>
      parseStrategy({
        schemaVersion: 1,
        slots: [
          { slot: 0, role: "escort", targetSlot: 1 },
          { slot: 1, role: "escort", targetSlot: 0 },
          { slot: 2, role: "collect", route: "safe", returnAtFuel: 1 },
        ],
        fallback: "hold",
      }),
    ).toThrow(StrategyError);
  });
});

describe("match", () => {
  const short = {
    ...RULES,
    regulationSeconds: 20,
    overtimeSeconds: 4,
    fuelToWin: 4,
  };

  it("conserves fuel across a finished match", () => {
    const match = runMatch(createMatch({ rules: short, seed: 7 }));
    expect(fuelConserved(match)).toBe(true);
    expect(match.outcome).not.toBe("pending");
  });

  it("is deterministic for the same seed", () => {
    const left = runMatch(createMatch({ rules: short, seed: 11 }));
    const right = runMatch(createMatch({ rules: short, seed: 11 }));
    expect(left.outcome).toBe(right.outcome);
    expect(left.deposited).toEqual(right.deposited);
    expect(left.tick).toBe(right.tick);
  });

  it("records a draw when overtime ends without a new deposit", () => {
    const match = createMatch({
      rules: { ...RULES, regulationSeconds: 1, overtimeSeconds: 1, fuelToWin: 99 },
      seed: 1,
    });
    for (const agent of match.agents) agent.role = "escort";
    runMatch(match);
    expect(match.deposited).toEqual([0, 0]);
    expect(match.outcome).toBe("draw");
  });

  it("lets the higher deposited total win at regulation", () => {
    const match = createMatch({
      rules: { ...RULES, regulationSeconds: 1, overtimeSeconds: 2, fuelToWin: 99 },
      seed: 3,
    });
    for (const agent of match.agents) agent.role = "escort";
    match.deposited = [2, 1];
    const cell = match.fuel[0];
    if (cell) {
      cell.state = "deposited";
    }
    const limit = ticks(1, RULES.simHz);
    while (match.tick < limit) step(match);
    expect(match.outcome).toBe("team0");
  });
});
