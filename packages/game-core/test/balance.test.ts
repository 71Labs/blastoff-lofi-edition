/**
 * Balance, on the rules a battle plays: no crew wins everything, no role is dead weight, and
 * nothing a crew can field stalls a battle or loses count of its fuel.
 */
import { describe, expect, it } from "vitest";
import { strategyForRoles, type RoleLineup } from "../src/crews";
import { abilityCode } from "../src/input";
import { KIT_ROLES, kitCarryLimit } from "../src/kits";
import { scriptedManualInput } from "../src/manual";
import { applyInput, createMatch, issueCommand, step } from "../src/match";
import { kitsForCharacters, PERK_CHARACTER_IDS, PERKS, type PerkCharacterId } from "../src/perks";
import { hashSeed } from "../src/prng";
import { ABILITY_KINDS, RULES, ticks } from "../src/rules";
import { fuelConserved, playLineups, points, roleCompositions } from "./selfplay";

describe("crews against crews", () => {
  it("has no composition that wins everything and no dead role, and is fair to both sides", () => {
    const comps = roleCompositions();
    expect(new Set(comps.map((roles) => roles.join("+"))).size).toBe(56);
    const won = comps.map(() => 0);
    const games = comps.map(() => 0);
    let home = 0;
    let matches = 0;
    for (let i = 0; i < comps.length; i += 1)
      for (let j = i + 1; j < comps.length; j += 1) {
        if ((i + j) % 3 !== 0) continue; // a third of the pairings, spread evenly
        const seed = hashSeed([i, j, 0x5eed]);
        for (const [a, b] of [[i, j], [j, i]] as const) {
          const played = playLineups(comps[a]!, comps[b]!, seed);
          expect(played.broken).toBeNull();
          won[a]! += points(played, 0);
          won[b]! += points(played, 1);
          games[a]! += 1;
          games[b]! += 1;
          home += points(played, 0);
          matches += 1;
        }
      }
    const rates = comps.map((roles, i) => ({ roles, rate: won[i]! / games[i]! }));
    for (const { roles, rate } of rates) {
      expect(rate, roles.join("+")).toBeGreaterThan(0.1);
      expect(rate, roles.join("+")).toBeLessThan(0.9);
    }
    for (const role of KIT_ROLES) {
      const own = rates.filter(({ roles }) => roles.includes(role)).map(({ rate }) => rate);
      const mean = own.reduce((sum, rate) => sum + rate, 0) / own.length;
      expect(mean, role).toBeGreaterThan(0.38);
      expect(mean, role).toBeLessThan(0.62);
    }
    expect(home / matches).toBeGreaterThan(0.44);
    expect(home / matches).toBeLessThan(0.56);
  });
});

describe("a player's battles", () => {
  it("end in time with the fuel accounted for every tick, whoever is on the crews and whatever is pressed", () => {
    const lineups: RoleLineup[] = [];
    for (const a of KIT_ROLES) for (const b of KIT_ROLES) for (const c of KIT_ROLES) lineups.push([a, b, c]);
    const cast = (roles: RoleLineup, salt: number) =>
      kitsForCharacters(
        roles.map((role, slot) => {
          const ids = PERK_CHARACTER_IDS.filter((id) => PERKS[id].role === role);
          return { id: ids[(salt + slot) % ids.length] as PerkCharacterId, role };
        }) as never,
      );
    // Every fifth lineup: each role turns up in each slot.
    for (let i = 0; i < lineups.length; i += 5) {
      const mine = lineups[i]!;
      const rivals = lineups[(i * 37 + 11) % lineups.length]!;
      const state = createMatch({
        rules: RULES,
        seed: hashSeed([i, 0xc0de]),
        strategies: [strategyForRoles(mine), strategyForRoles(rivals)],
        kits: [cast(mine, i), cast(rivals, i + 1)],
        manual: { teams: [{ slot: 0 }, null] },
        abilities: { teams: [ABILITY_KINDS, null] },
        ...(i % 2 ? { house: { team: 1 as const, level: "medium" as const } } : {}),
      });
      const name = `${mine.join("+")} v ${rivals.join("+")}`;
      while (state.phase !== "finished") {
        if (state.tick % 97 === 13) issueCommand(state, (state.tick % 2) as 0 | 1, (["rush", "regroup", "defend"] as const)[state.tick % 3]!);
        const input = scriptedManualInput(state, 0, { sprint: true, shoot: true });
        applyInput(state, 0, state.tick % 211 === 7 ? { ...input, ability: abilityCode(ABILITY_KINDS[state.tick % 3]!) } : input);
        step(state);
        if (state.tick % 10 !== 0) continue; // sampled, to keep the test quick
        expect(fuelConserved(state), `${name} @${state.tick}`).toBe(true);
        for (const agent of state.agents) {
          expect(Number.isInteger(agent.x) && Number.isInteger(agent.y) && Number.isInteger(agent.z)).toBe(true);
          expect(agent.carried).toBeGreaterThanOrEqual(0);
          expect(agent.carried).toBeLessThanOrEqual(kitCarryLimit(state.rules, agent.kit));
        }
      }
      expect(fuelConserved(state), name).toBe(true);
      expect(state.outcome).not.toBe("pending");
      expect(state.tick).toBeLessThanOrEqual(ticks(RULES.regulationSeconds + RULES.overtimeSeconds));
      expect(state.deposited[0] + state.deposited[1], name).toBeGreaterThan(0);
    }
  });
});
