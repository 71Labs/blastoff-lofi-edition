/**
 * The rival crews: the order policies, and a seeded check that the difficulty labels hold in
 * battles as the game plays them.
 */
import { kitsForCharacters, playManualMatch, type ManualPlayerMode } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import type { HouseCrew, Lineup } from "../contracts";
import { DEFAULT_OPPONENT_ID, HOUSE_CREWS, getHouseCrew, houseCommand, type HouseCommandView } from "./house-crews";
import { DEFAULT_LINEUP, getCharacter, strategyForLineup } from "./roster";

const view = (patch: Partial<HouseCommandView>): HouseCommandView => ({ secondsLeft: 60, phase: "regulation", ownScore: 5, rivalScore: 5, ready: true, ...patch });
const kitsOf = (lineup: Lineup) => kitsForCharacters(lineup.map((id) => ({ id, role: getCharacter(id).role })) as never);

describe("house crew orders", () => {
  it("never orders when not ready, or for policy none", () => {
    for (const policy of ["none", "balanced", "aggressive", "defensive"] as const) expect(houseCommand(policy, view({ ready: false }))).toBeNull();
    for (const lead of [-5, 0, 5]) expect(houseCommand("none", view({ ownScore: 5 + lead }))).toBeNull();
  });

  it("rushes to keep pace, harder the harder the crew, and defends a late lead", () => {
    expect(houseCommand("balanced", view({ ownScore: 5 }))).toBe("rush");
    expect(houseCommand("balanced", view({ ownScore: 6 }))).toBeNull();
    expect(houseCommand("balanced", view({ ownScore: 8, secondsLeft: 20 }))).toBe("defend");
    expect(houseCommand("aggressive", view({ ownScore: 7 }))).toBe("rush");
    expect(houseCommand("aggressive", view({ ownScore: 8, secondsLeft: 20 }))).toBe("defend");
    expect(houseCommand("defensive", view({ ownScore: 6 }))).toBe("defend");
    expect(houseCommand("defensive", view({ ownScore: 3 }))).toBeNull();
    expect(houseCommand("defensive", view({ ownScore: 2 }))).toBe("rush");
  });
});

describe("difficulty as battles play it (seeded sample)", () => {
  const SEEDS = 24;

  /** How often Lofi's crew wins with a player of this skill, all three abilities in hand. */
  function winRate(crew: HouseCrew, mode: ManualPlayerMode): number {
    let wins = 0;
    for (let i = 0; i < SEEDS; i += 1) {
      const result = playManualMatch({
        seed: 1000 + i * 7919,
        player: { strategy: strategyForLineup(DEFAULT_LINEUP), kits: kitsOf(DEFAULT_LINEUP), abilities: ["fly", "magnet", "freeze"] },
        house: { strategy: crew.strategy, kits: kitsOf(crew.lineup), orders: (v) => houseCommand(crew.commandPolicy, v), ...(crew.level ? { level: crew.level } : {}) },
        mode,
      });
      if (result.outcome === "team0") wins += 1;
    }
    return wins / SEEDS;
  }

  it("Easy, Medium and Hard are what they say for a decent player, and the list runs easiest first", () => {
    const rates = HOUSE_CREWS.map((crew) => ({ id: crew.id, difficulty: crew.difficulty, rate: winRate(crew, "competent") }));
    const seen = JSON.stringify(rates);
    for (const { difficulty, rate } of rates) {
      if (difficulty === "easy") expect(rate, seen).toBeGreaterThanOrEqual(0.9);
      if (difficulty === "normal") expect(rate, seen).toBeGreaterThanOrEqual(0.65);
      if (difficulty === "hard") expect(rate, seen).toBeLessThanOrEqual(0.5);
    }
    expect(rates.map((r) => r.difficulty)).toEqual(["easy", "normal", "normal", "hard"]);
  });

  it("a newcomer wins the first battle more often than not, and standing still doesn't", () => {
    const first = getHouseCrew(DEFAULT_OPPONENT_ID);
    expect(winRate(first, "novice")).toBeGreaterThanOrEqual(0.55);
    expect(winRate(first, "idle")).toBeLessThanOrEqual(0.4);
  });
});
