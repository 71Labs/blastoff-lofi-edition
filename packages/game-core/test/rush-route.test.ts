import { describe, expect, it } from "vitest";
import { strategyForRoles } from "../src/crews";
import { kitsForRoles, type KitRole } from "../src/kits";
import { createMatch, issueCommand, step, type MatchState } from "../src/match";
import { ticks } from "../src/rules";

const ROLES: [KitRole, KitRole, KitRole] = ["Collector", "Engineer", "Defender"];

function match(): MatchState {
  const strategy = strategyForRoles(ROLES);
  return createMatch({
    seed: 7,
    strategies: [strategy, strategy],
    kits: [kitsForRoles(ROLES), kitsForRoles(ROLES)],
  });
}

function routesAfterRush(state: MatchState): string[] {
  const before = state.agents.filter((a) => a.team === 0).map((a) => a.route);
  step(state);
  expect(issueCommand(state, 0, "rush")).toBe(true);
  const until = state.commands[0]!.untilTick;
  while (state.tick <= until + ticks(1, state.rules.simHz) && state.phase !== "finished") step(state);
  expect(before.every((route) => route === "safe")).toBe(true);
  return state.agents.filter((a) => a.team === 0).map((a) => a.route);
}

describe("Rush route", () => {
  it("agents are on their own route once Rush ends", () => {
    expect(routesAfterRush(match())).toEqual(["safe", "safe", "safe"]);
  });
});
