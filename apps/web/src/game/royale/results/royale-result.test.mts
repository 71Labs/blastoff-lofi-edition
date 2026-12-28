/**
 * Royale results (royale-result.ts): the result read off the bodies works the moment you're
 * knocked out, matches game-core's state.result once the match is over, and says the right
 * words for a win, a rival's knockout and the blizzard.
 * Runs on game-core's vitest (see session/__tests__/vitest.config.mjs).
 */
import { royale } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import type { CharacterId } from "../../contracts";
import { getCharacter } from "../../data/roster";
import { entrantCharacters } from "../session/royale-characters";
import { royaleEntrants } from "../session/royale-logic";
import { formatSurvived, royaleMatchResult, royaleResultView, type RoyaleMatchResult } from "./royale-result";

const COUNT = 20;
const characters = entrantCharacters("lofi", COUNT);

describe("the match result", () => {
  it("reads your place the moment you're out, and matches state.result at the end", () => {
    const state = royale.createRoyaleMatch(3, royaleEntrants(COUNT));
    const bots = royale.createRoyaleBots(state, Array.from({ length: COUNT }, (_, i) => (i % 3 === 0 ? "easy" : "medium")));
    // Play until the first entrant goes out, while the match is still on.
    while (state.knockouts.length === 0 && state.phase !== "over") royale.stepRoyale(state, royale.botInputs(bots, state));
    const out = state.knockouts[0]!.victim;
    const early = royaleMatchResult(state, characters);
    expect(early.winner).toBeNull();
    expect(early.placements[out]).toBe(COUNT);
    expect(early.placements.filter((place) => place === null)).toHaveLength(COUNT - 1);
    expect(early.survivedSeconds[out]).toBeCloseTo(state.knockouts[0]!.tick / state.rules.simHz, 6);
    expect(early.characters).toEqual(characters);

    while (state.phase !== "over") royale.stepRoyale(state, royale.botInputs(bots, state));
    const done = state.result!;
    const final = royaleMatchResult(state, characters);
    expect(final.winner).toBe(done.winner);
    expect(final.placements).toEqual(done.placements);
    expect(final.knockouts).toEqual(done.knockouts);
    expect(final.damageDealt).toEqual(done.damageDealt);
    expect(final.knockedOutBy).toEqual(done.knockedOutBy);
    expect(final.lengthSeconds).toBeCloseTo(done.lengthTicks / state.rules.simHz, 6);
    expect(final.survivedSeconds[done.winner]).toBeCloseTo(final.lengthSeconds, 6);
    // Your early numbers don't change once you're out.
    expect(final.placements[out]).toBe(early.placements[out]);
    expect(final.survivedSeconds[out]).toBe(early.survivedSeconds[out]);
  }, 20_000);
});

/** A result with you (entrant 0) placed as given. */
function made(patch: { placement: number | null; by?: number | null; knockouts?: number; damage?: number; survived?: number }): RoyaleMatchResult {
  const placements: (number | null)[] = Array.from({ length: COUNT }, () => null);
  placements[0] = patch.placement;
  const zeros = Array.from({ length: COUNT }, () => 0);
  return {
    seed: 9,
    entrants: COUNT,
    winner: patch.placement === 1 ? 0 : null,
    placements,
    knockouts: zeros.map((_, i) => (i === 0 ? (patch.knockouts ?? 0) : 0)),
    damageDealt: zeros.map((_, i) => (i === 0 ? (patch.damage ?? 0) : 0)),
    knockedOutBy: placements.map((_, i) => (i === 0 ? (patch.by ?? null) : null)),
    survivedSeconds: zeros.map((_, i) => (i === 0 ? (patch.survived ?? 0) : 0)),
    characters: characters as CharacterId[],
    lengthSeconds: 400,
  };
}

describe("the words", () => {
  it("says you won, with everyone outlasted", () => {
    const view = royaleResultView(made({ placement: 1, knockouts: 6, damage: 1240, survived: 432.6 }), 0);
    expect(view.won).toBe(true);
    expect(view.title).toBe("You won!");
    expect(view.detail).toBe("You outlasted all 19 of them.");
    expect(view.stats).toEqual([
      { label: "Knockouts", value: "6" },
      { label: "Damage", value: "1,240" },
      { label: "Survived", value: "7:12" },
    ]);
  });

  it("gives a loss its place, who did it and how many you outlasted", () => {
    const view = royaleResultView(made({ placement: 7, by: 4, knockouts: 1, survived: 281 }), 0);
    expect(view.won).toBe(false);
    expect(view.title).toBe("#7 of 20");
    expect(view.detail).toBe(`${getCharacter(characters[4]!).name} knocked you out. You outlasted 13.`);
  });

  it("blames the blizzard when no rival did it, and is kind to the first one out", () => {
    expect(royaleResultView(made({ placement: 14, by: null }), 0).detail).toBe("The blizzard caught you. You outlasted 6.");
    expect(royaleResultView(made({ placement: 20, by: 3 }), 0).detail).toMatch(/ knocked you out\. First one out this time\.$/);
    expect(royaleResultView(made({ placement: null }), 0).title).toBe("Still in");
  });

  it("formats time survived in whole seconds", () => {
    expect(formatSurvived(0)).toBe("0:00");
    expect(formatSurvived(59.9)).toBe("0:59");
    expect(formatSurvived(252.4)).toBe("4:12");
    expect(formatSurvived(Number.NaN)).toBe("0:00");
  });
});
