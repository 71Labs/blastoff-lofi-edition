/**
 * The house AI (src/house-ai.ts): the ace on a manual body the brain drives; exact replays (its memory lives in the state, and its battles are pinned); and the
 * shots and abilities it uses. How hard the crews are to beat is checked on the real ones in
 * apps/web/src/game/data/house-crews.test.mts.
 */
import { describe, expect, it } from "vitest";
import type { NodeId } from "../src/arena";
import { strategyForRoles } from "../src/crews";
import { diffSnapshots, snapshotMatch } from "../src/events";
import { houseLevelRules, type HouseLevel } from "../src/house-ai";
import { kitsForRoles, type KitRole } from "../src/kits";
import { controlledAgent, scriptedManualInput, zoneNode } from "../src/manual";
import { noviceManualInput } from "../src/manual-balance";
import { applyInput, createMatch, step, type AgentState, type MatchConfig, type MatchState } from "../src/match";
import { RULES, ticks } from "../src/rules";
import { fnv1aHex } from "../src/strategy";
import { fuelConserved } from "./selfplay";

const A: [KitRole, KitRole, KitRole] = ["Collector", "Defender", "Disruptor"];
const B: [KitRole, KitRole, KitRole] = ["Runner", "Support", "Disruptor"];

function setup(level: HouseLevel | null, seed = 11): MatchConfig {
  return {
    seed,
    strategies: [strategyForRoles([...A]), strategyForRoles([...B])],
    kits: [kitsForRoles(A), kitsForRoles(B)],
    manual: { teams: [{ slot: 0 }, null] },
    ...(level ? { house: { team: 1, level } } : {}),
  };
}

/** Plays to the end with the scripted shooter (or the novice) driving team 0; answers a fingerprint of every tick. */
function playOut(state: MatchState, who: "shooter" | "novice" = "shooter"): string[] {
  const trail: string[] = [];
  const limit = ticks(state.rules.regulationSeconds + state.rules.overtimeSeconds, state.rules.simHz) + 5;
  while (state.phase !== "finished" && state.tick < limit) {
    applyInput(state, 0, who === "shooter" ? scriptedManualInput(state, 0, { sprint: true, shoot: true }) : noviceManualInput(state, 0));
    step(state);
    trail.push(`${state.tick}:${state.deposited.join("-")}:${state.agents.map((a) => `${a.x},${a.y},${a.z},${a.carried}`).join("|")}`);
  }
  return trail;
}

describe("the house AI", () => {
  it("puts the ace on a manual body with the level's abilities", () => {
    const state = createMatch(setup("medium"));
    expect(state.house).toMatchObject({ team: 1, level: "medium" });
    expect(state.manual!.teams[1]!.slot).toBe(state.house!.slot);
    expect(controlledAgent(state, 1)?.slot).toBe(state.house!.slot);
    expect(state.abilities!.teams[0]).toBeNull();
    expect(state.abilities!.teams[1]!.kinds).toEqual([...houseLevelRules("medium").abilities]);
    expect(() => createMatch({ ...setup(null), house: { team: 0, level: "medium" } })).toThrow(/player/);
    expect(() => createMatch({ ...setup(null), house: { team: 1, level: "expert" as HouseLevel } })).toThrow(/level/);
  });

  it("replays its battles exactly (pinned fingerprints of every tick's positions, loads and score)", () => {
    const pins: [HouseLevel, number, "shooter" | "novice", string][] = [
      ["medium", 23, "shooter", "6fda3530"],
      ["medium", 23, "novice", "d492fbfd"],
      ["medium", 101, "shooter", "50ee49ef"],
      ["medium", 101, "novice", "9ef98cfe"],
    ];
    const seen = pins.map(([level, seed, who]) => [level, seed, who, fnv1aHex(playOut(createMatch(setup(level, seed)), who).join("\n"))]);
    expect(seen).toEqual(pins);
  });

  it("leaves a setup without a level to the plain AI", () => {
    const plain = createMatch(setup(null));
    expect(plain.house).toBeUndefined();
    expect(plain.manual!.teams[1]).toBeNull();
    expect(createMatch({ ...setup(null), house: null })).toEqual(plain);
  });

  it("plays on identically from a copy of the state taken mid-battle", () => {
    const state = createMatch(setup("medium", 23));
    for (let i = 0; i < 700; i += 1) {
      applyInput(state, 0, scriptedManualInput(state, 0, { sprint: true, shoot: true }));
      step(state);
    }
    const copy = JSON.parse(JSON.stringify(state)) as MatchState;
    copy.rules = state.rules;
    expect(playOut(copy)).toEqual(playOut(state));
  });

  it("drives the ace from the brain alone: applyInput refuses the house team", () => {
    const state = createMatch(setup("medium"));
    expect(applyInput(state, 1, { moveX: 127, moveZ: 0, aim: 64, buttons: 0 })).toBe(false);
    expect(applyInput(state, 0, { moveX: 127, moveZ: 0, aim: 64, buttons: 0 })).toBe(true);
  });

  it("plays like a player: the ace collects, shoots and uses its abilities, and keeps out of the gap", () => {
    const used = { fly: 0, magnet: 0, freeze: 0 };
    let shots = 0;
    let hits = 0;
    let banked = 0;
    let falls = 0;
    let orders = 0;
    for (let seed = 1; seed <= 8; seed += 1) {
      const state = createMatch(setup("medium", seed * 101));
      let prev = snapshotMatch(state);
      while (state.phase !== "finished") {
        applyInput(state, 0, scriptedManualInput(state, 0, { sprint: true, shoot: true }));
        step(state);
        const next = snapshotMatch(state);
        for (const event of diffSnapshots(prev, next)) {
          const ace = "slot" in event && event.team === 1 && event.slot === state.house!.slot;
          if (event.kind === "ability" && ace && (event.ability !== "freeze" || event.target)) used[event.ability] += 1;
          if (event.kind === "shot" && ace) {
            shots += 1;
            if (event.result !== "miss") hits += 1;
          }
          if (event.kind === "deposit" && ace) banked += 1;
          if (event.kind === "knockdown" && ace && event.by === null) falls += 1;
          if (event.kind === "command" && event.team === 1) orders += 1;
        }
        prev = next;
      }
      expect(fuelConserved(state)).toBe(true);
    }
    const seen = JSON.stringify({ used, shots, hits, banked, falls, orders });
    expect(banked, seen).toBeGreaterThan(8 * 4);
    expect(shots, seen).toBeGreaterThan(8);
    expect(hits / shots, seen).toBeGreaterThan(0.5);
    expect(used.magnet, seen).toBeGreaterThan(0);
    expect(used.fly, seen).toBe(0);
    expect(falls, seen).toBeLessThanOrEqual(1);
    // The orders are the crew's own policy's to give, not the ace's.
    expect(orders, seen).toBe(0);
  });
});

describe("the ace's abilities", () => {
  /** A battle with no loose fuel and everyone but the ace and the player parked. */
  function scene(): { state: MatchState; ace: AgentState; player: AgentState } {
    const state = createMatch(setup("medium"));
    state.fuel = [];
    state.spawned = 0;
    const ace = controlledAgent(state, 1)!;
    const player = controlledAgent(state, 0)!;
    for (const other of state.agents) {
      other.commitmentTicks = 100_000;
      if (other !== ace && other !== player) place(other, other.team === 0 ? 2000 : 38000, other.slot * 1500 + 5000);
    }
    return { state, ace, player };
  }

  function place(agent: AgentState, x: number, z: number, y = 0): void {
    agent.x = x;
    agent.y = y;
    agent.z = z;
    agent.node = zoneNode(x, y, z);
    agent.path = [agent.node];
    agent.goal = agent.node;
    agent.pathCursor = 0;
  }

  function loose(state: MatchState, node: NodeId, count = 1): void {
    for (let i = 0; i < count; i += 1) {
      state.fuel.push({ id: state.nextFuelId++, node, state: "loose", carrier: null });
      state.spawned += 1;
    }
  }

  function carry(state: MatchState, holder: AgentState, count: number): void {
    for (let i = 0; i < count; i += 1) {
      state.fuel.push({ id: state.nextFuelId++, node: holder.node, state: "carried", carrier: { team: holder.team, slot: holder.slot } });
      state.spawned += 1;
      holder.carried += 1;
    }
  }

  /** Steps with the player standing still; answers the abilities the house used, by tick. */
  function run(state: MatchState, n: number): { tick: number; kind: string; target: string | null }[] {
    const used: { tick: number; kind: string; target: string | null }[] = [];
    for (let i = 0; i < n && state.phase !== "finished"; i += 1) {
      applyInput(state, 0, { moveX: 0, moveZ: 0, aim: 64, buttons: 0 });
      step(state);
      for (const record of state.abilities?.used ?? []) {
        if (record.team === 1) used.push({ tick: record.tick, kind: record.kind, target: record.target ? `${record.target.team}:${record.target.slot}` : null });
      }
    }
    return used;
  }

  it("Freezes a rich carrier close by, turning to it first", () => {
    const { state, ace, player } = scene();
    place(ace, 19000, 10000);
    place(player, 12500, 10000);
    carry(state, player, 2);
    ace.abilityCooldown = 120;
    const used = run(state, 10);
    expect(used.filter((u) => u.kind === "freeze")).toEqual([{ tick: expect.any(Number), kind: "freeze", target: "0:0" }]);
    expect(state.abilities!.teams[1]!.uses.freeze).toBe(RULES.abilities.uses.freeze - 1);
  });

  it("Magnets a cluster it has room for", () => {
    const { state, ace } = scene();
    place(ace, 17000, 14000);
    loose(state, "mid", 3);
    expect(run(state, 3).map((u) => u.kind)).toContain("magnet");
  });
});
