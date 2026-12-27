import { describe, expect, it } from "vitest";
import { NODES, milli } from "../src/arena";
import { strategyForRoles } from "../src/crews";
import {
  KITS,
  KitError,
  assertKit,
  kitCarryLimit,
  kitDepositTicks,
  kitHash,
  kitPulseCooldownTicks,
  kitRecoveryTicks,
  kitSpeedMilli,
  kitStunTicks,
  kitsForRoles,
  type Kit,
  type KitRole,
} from "../src/kits";
import { ARENA_LAYOUT, surfaceHeightsAt } from "../src/layout";
import {
  createMatch,
  issueCommand,
  runMatch,
  step,
  teamFirst,
  type AgentState,
  type MatchState,
} from "../src/match";
import { RULES, ticks } from "../src/rules";
import { parseStrategy, type Strategy } from "../src/strategy";
import { fuelConserved } from "./selfplay";

/**
 * Folds every per-tick field the sim owns into one hash (positions, paths, cooldowns, fuel,
 * scores, outcome): the pins below hold how a match without kits plays.
 */
function fingerprint(state: MatchState, commands: [number, 0 | 1, "rush" | "regroup" | "defend"][] = []): string {
  let h = 2166136261 >>> 0;
  const mix = (v: number): void => {
    h ^= v >>> 0;
    h = Math.imul(h, 16777619) >>> 0;
  };
  const code = (s: string): number => {
    let c = 0;
    for (let i = 0; i < s.length; i += 1) c = (c * 31 + s.charCodeAt(i)) >>> 0;
    return c;
  };
  while (state.phase !== "finished" && state.tick < 5000) {
    for (const [tick, team, kind] of commands) if (tick === state.tick) issueCommand(state, team, kind);
    step(state);
    mix(state.tick);
    for (const a of state.agents) {
      mix(a.x);
      mix(a.y);
      mix(a.z);
      mix(code(a.node));
      mix(a.carried);
      mix(a.depositTicks);
      mix(a.stunTicks);
      mix(a.recoveryTicks);
      mix(a.protectionTicks);
      mix(a.abilityCooldown);
      mix(code(a.goal));
      mix(a.pathCursor);
      mix(a.path.length);
    }
    for (const f of state.fuel) {
      mix(f.id);
      mix(code(f.node));
      mix(f.state === "loose" ? 1 : f.state === "carried" ? 2 : 3);
      mix(f.carrier ? f.carrier.team * 3 + f.carrier.slot : 9);
    }
    mix(state.deposited[0]);
    mix(state.deposited[1]);
    mix(state.spawned);
  }
  mix(state.outcome.length);
  mix(state.tick);
  return `${(h >>> 0).toString(16).padStart(8, "0")}:${state.tick}:${state.outcome}:${state.deposited.join("-")}`;
}

const S = (slots: unknown[]): Strategy => parseStrategy({ schemaVersion: 1, slots, fallback: "regroup" });
const GREEDY = S([
  { slot: 0, role: "collect", route: "fast", returnAtFuel: 1 },
  { slot: 1, role: "collect", route: "safe", returnAtFuel: 3 },
  { slot: 2, role: "collect", route: "safe", returnAtFuel: 2 },
]);
const MIXED = S([
  { slot: 0, role: "collect", route: "safe", returnAtFuel: 2 },
  { slot: 1, role: "escort", targetSlot: 0, ability: "protect_carrier" },
  { slot: 2, role: "disrupt", target: "highest_fuel_enemy", route: "fast" },
]);
const AGGRO = S([
  { slot: 0, role: "collect", route: "fast", returnAtFuel: 2 },
  { slot: 1, role: "disrupt", target: "highest_fuel_enemy", route: "fast" },
  { slot: 2, role: "disrupt", target: "highest_fuel_enemy", route: "safe" },
]);

const agentAt = (state: MatchState, team: 0 | 1, slot: 0 | 1 | 2): AgentState =>
  state.agents.find((agent) => agent.team === team && agent.slot === slot)!;

/** Parks an agent on a node with nowhere to go. */
function park(agent: AgentState, node: keyof typeof NODES, carried = 0): void {
  const pos = milli(NODES[node]);
  agent.x = pos.x;
  agent.y = pos.y;
  agent.z = pos.z;
  agent.node = node;
  agent.goal = node;
  agent.path = [node];
  agent.pathCursor = 0;
  agent.commitmentTicks = 1_000_000;
  agent.carried = carried;
}

/** Hands `count` fresh carried cells to an agent, keeping the fuel books balanced. */
function giveCells(state: MatchState, agent: AgentState, count: number): void {
  for (let i = 0; i < count; i += 1) {
    state.fuel.push({ id: state.nextFuelId, node: agent.node, state: "carried", carrier: { team: agent.team, slot: agent.slot } });
    state.nextFuelId += 1;
    state.spawned += 1;
  }
  agent.carried += count;
}

const roles = (a: KitRole, b: KitRole, c: KitRole): [KitRole, KitRole, KitRole] => [a, b, c];

describe("kits: without kits agents play by the base rules", () => {
  it("plays kit-less matches the same way every time (pinned trajectories)", () => {
    expect(fingerprint(createMatch({ seed: 7 }))).toBe("393d0333:1929:team1:18-20");
    expect(
      fingerprint(createMatch({ seed: 11, rules: { ...RULES, regulationSeconds: 20, overtimeSeconds: 4, fuelToWin: 4 } })),
    ).toBe("9e3e0457:495:team1:2-4");
    expect(fingerprint(createMatch({ seed: 3, strategies: [GREEDY, MIXED] }))).toBe("83154b8b:1571:team0:20-8");
    expect(fingerprint(createMatch({ seed: 42, strategies: [MIXED, AGGRO] }))).toBe("c3708c49:2700:team0:15-4");
    expect(
      fingerprint(createMatch({ seed: 99, strategies: [AGGRO, GREEDY] }), [
        [60, 0, "rush"],
        [200, 1, "defend"],
        [500, 0, "regroup"],
        [900, 1, "rush"],
        [1500, 0, "defend"],
      ]),
    ).toBe("4631206a:1794:team1:12-20");
  });

  it("treats kits: [null, null] like no kits", () => {
    const plain = fingerprint(createMatch({ seed: 42, strategies: [MIXED, AGGRO] }));
    const nulls = fingerprint(createMatch({ seed: 42, strategies: [MIXED, AGGRO], kits: [null, null] }));
    expect(nulls).toBe(plain);
    const state = createMatch({ seed: 42 });
    expect(state.kits).toEqual([null, null]);
    expect(state.kitHashes).toEqual([null, null]);
    expect(state.agents.every((agent) => agent.kit === null && agent.guardCooldown === 0)).toBe(true);
  });

  it("resolves every kit stat to the base rule for a null kit", () => {
    const r = RULES;
    expect(kitSpeedMilli(r, null)).toBe(r.speedMilli);
    expect(kitSpeedMilli(r, null, true)).toBe(r.speedMilli);
    expect(kitCarryLimit(r, null)).toBe(r.carryLimit);
    expect(kitDepositTicks(r, null)).toBe(ticks(r.depositSeconds));
    expect(kitPulseCooldownTicks(r, null)).toBe(ticks(r.disruptCooldownSeconds));
    expect(kitStunTicks(r, null)).toBe(ticks(r.knockbackSeconds));
    expect(kitRecoveryTicks(r, null)).toBe(ticks(r.recoverySeconds));
  });
});

describe("kits: table and validation", () => {
  it("has a valid kit for every plan role", () => {
    for (const [role, kit] of Object.entries(KITS)) {
      expect(kit.role).toBe(role);
      expect(() => assertKit(kit, RULES)).not.toThrow();
    }
    // Guards only on escorts, siphon only on the disruptor.
    expect(KITS.Defender.guard).not.toBeNull();
    expect(KITS.Support.guard).not.toBeNull();
    expect(KITS.Disruptor.siphon).toBe(true);
    expect(KITS.Runner.carrySpeedPermille).toBeGreaterThan(KITS.Runner.speedPermille);
  });

  it("rejects out-of-range kits, and createMatch refuses them", () => {
    const bad: Kit[] = [
      { ...KITS.Runner, speedPermille: 2000 },
      { ...KITS.Runner, speedPermille: 1000.5 },
      { ...KITS.Runner, carryLimit: 0 },
      { ...KITS.Runner, carryLimit: 4 },
      { ...KITS.Runner, resistPermille: 1000 },
      { ...KITS.Runner, pulseDrop: 0 },
      { ...KITS.Defender, guard: { radiusMilli: 5000, cooldownSeconds: 0.3, counterStunSeconds: 0 } },
      { ...KITS.Runner, role: "Pilot" as KitRole },
    ];
    for (const kit of bad) expect(() => assertKit(kit, RULES)).toThrow(KitError);
    const kits = kitsForRoles(roles("Runner", "Engineer", "Collector"));
    expect(() => createMatch({ kits: [[{ ...KITS.Runner, carryLimit: 9 }, kits[1], kits[2]], null] })).toThrow(KitError);
  });

  it("hashes kits stably and records the hashes on the match", () => {
    const a = kitsForRoles(roles("Runner", "Defender", "Disruptor"));
    const b = kitsForRoles(roles("Runner", "Defender", "Disruptor"));
    const c = kitsForRoles(roles("Disruptor", "Defender", "Runner"));
    expect(kitHash(a)).toMatch(/^[0-9a-f]{8}$/);
    expect(kitHash(a)).toBe(kitHash(b));
    expect(kitHash(a)).not.toBe(kitHash(c));
    const state = createMatch({ kits: [a, null] });
    expect(state.kitHashes).toEqual([kitHash(a), null]);
  });
});

describe("kits: mechanics", () => {
  const kitted = (home: [KitRole, KitRole, KitRole], away: [KitRole, KitRole, KitRole], seed = 1): MatchState =>
    createMatch({
      seed,
      strategies: [strategyForRoles(home), strategyForRoles(away)],
      kits: [kitsForRoles(home), kitsForRoles(away)],
    });

  it("moves at the kit's speed, faster while carrying for a Runner", () => {
    const state = kitted(roles("Runner", "Engineer", "Engineer"), roles("Engineer", "Engineer", "Engineer"));
    const runner = agentAt(state, 0, 0);
    const empty = kitSpeedMilli(state.rules, runner.kit, false);
    const loaded = kitSpeedMilli(state.rules, runner.kit, true);
    expect(empty).toBe(Math.round((RULES.speedMilli * KITS.Runner.speedPermille) / 1000));
    expect(loaded).toBeGreaterThan(empty);

    // Walk the straight base -> pocket edge (6 m, along x) and measure one tick.
    park(runner, "aBase");
    runner.path = ["aBase", "aPocket"];
    const x0 = runner.x;
    step(state);
    expect(runner.x - x0).toBe(empty);
    park(runner, "aBase");
    giveCells(state, runner, 1);
    runner.path = ["aBase", "aPocket"];
    const x1 = runner.x;
    step(state);
    expect(runner.x - x1).toBe(loaded);
  });

  it("never carries more than the kit allows", () => {
    for (const seed of [1, 2, 3]) {
      const state = kitted(roles("Runner", "Support", "Disruptor"), roles("Collector", "Defender", "Engineer"), seed);
      while (state.phase !== "finished") {
        step(state);
        for (const agent of state.agents) expect(agent.carried).toBeLessThanOrEqual(kitCarryLimit(state.rules, agent.kit));
      }
    }
  });

  it("deposits at the kit's pace (Engineer 0.55 s per cell)", () => {
    const state = kitted(roles("Engineer", "Engineer", "Engineer"), roles("Engineer", "Engineer", "Engineer"));
    const engineer = agentAt(state, 0, 0);
    park(engineer, "aBase");
    giveCells(state, engineer, 1);
    const needed = kitDepositTicks(state.rules, engineer.kit);
    expect(needed).toBe(Math.round((ticks(RULES.depositSeconds) * 550) / 1000));
    let steps = 0;
    while (state.deposited[0] === 0 && steps < 100) {
      step(state);
      steps += 1;
    }
    expect(steps).toBe(needed);
  });

  it("guards (protect_carrier) block a pulse on a nearby carrier and stun the attacker", () => {
    const state = kitted(roles("Collector", "Defender", "Engineer"), roles("Disruptor", "Engineer", "Engineer"));
    const carrier = agentAt(state, 0, 0);
    const defender = agentAt(state, 0, 1);
    const disruptor = agentAt(state, 1, 0);
    // aLower never spawns fuel, so nobody picks anything up there.
    park(carrier, "aLower");
    giveCells(state, carrier, 2);
    park(defender, "aLower");
    park(disruptor, "aLower");
    step(state);

    const shield = state.pulses.find((pulse) => pulse.result === "shield");
    expect(shield).toMatchObject({ attacker: { team: 1, slot: 0 }, victim: { team: 0, slot: 0 }, guard: { team: 0, slot: 1 } });
    expect(carrier.carried).toBe(2);
    expect(carrier.stunTicks).toBe(0);
    expect(carrier.protectionTicks).toBeGreaterThan(0);
    expect(defender.guardCooldown).toBe(ticks(KITS.Defender.guard!.cooldownSeconds));
    expect(disruptor.abilityCooldown).toBe(kitPulseCooldownTicks(state.rules, disruptor.kit));
    expect(disruptor.stunTicks).toBe(ticks(KITS.Defender.guard!.counterStunSeconds));
    // The counter-stun is recorded as the guard's own hit.
    expect(state.pulses).toContainEqual(
      expect.objectContaining({ result: "hit", attacker: { team: 0, slot: 1 }, victim: { team: 1, slot: 0 } }),
    );
  });

  it("only guards when the strategy asks for protect_carrier, and only carriers in reach", () => {
    const home = roles("Collector", "Defender", "Engineer");
    const away = roles("Disruptor", "Engineer", "Engineer");
    const noAbility = parseStrategy({
      schemaVersion: 1,
      slots: [
        { slot: 0, role: "collect", route: "safe", returnAtFuel: 3 },
        { slot: 1, role: "escort", targetSlot: 0, ability: "none" },
        { slot: 2, role: "collect", route: "safe", returnAtFuel: 2 },
      ],
      fallback: "regroup",
    });
    const state = createMatch({ seed: 1, strategies: [noAbility, strategyForRoles(away)], kits: [kitsForRoles(home), kitsForRoles(away)] });
    park(agentAt(state, 0, 0), "aLower");
    giveCells(state, agentAt(state, 0, 0), 1);
    park(agentAt(state, 0, 1), "aLower");
    park(agentAt(state, 1, 0), "aLower");
    step(state);
    expect(state.pulses.map((pulse) => pulse.result)).toEqual(["hit"]);

    // Out of reach: the defender waits at its base while the carrier is pulsed at mid.
    const far = kitted(home, away);
    park(agentAt(far, 0, 0), "aLower");
    giveCells(far, agentAt(far, 0, 0), 1);
    park(agentAt(far, 0, 1), "aBase");
    park(agentAt(far, 1, 0), "aLower");
    step(far);
    expect(far.pulses.map((pulse) => pulse.result)).toEqual(["hit"]);
  });

  it("siphons one cell straight to a disruptor and knocks another loose on a ground pulse, keeping fuel conserved", () => {
    const state = kitted(roles("Collector", "Engineer", "Engineer"), roles("Disruptor", "Engineer", "Engineer"));
    const carrier = agentAt(state, 0, 0);
    const disruptor = agentAt(state, 1, 0);
    park(carrier, "aLower");
    giveCells(state, carrier, 3);
    park(disruptor, "aLower");
    step(state);
    const pulse = state.pulses.find((item) => item.result === "hit" && item.attacker.team === 1)!;
    expect(pulse.stolen).toHaveLength(1);
    expect(disruptor.carried).toBe(1);
    // Half of the three it held, rounded up, left it: one stolen, one on the ground.
    expect(carrier.carried).toBe(1);
    expect(state.fuel.find((cell) => cell.id === pulse.stolen[0])!.carrier).toEqual({ team: 1, slot: 0 });
    // Resisted stun: Collector shrugs off 40%.
    expect(carrier.stunTicks).toBe(kitStunTicks(state.rules, KITS.Collector));
    expect(kitStunTicks(state.rules, KITS.Collector)).toBeLessThan(ticks(RULES.knockbackSeconds));
    expect(fuelConserved(state)).toBe(true);
    // Full, so it heads home to bank the cell at its next decision.
    disruptor.commitmentTicks = 0;
    for (let i = 0; i < 12; i += 1) step(state);
    expect(disruptor.goal).toBe("bBase");
  });

  it("knockdown recovery honours resistance", () => {
    expect(kitRecoveryTicks(RULES, KITS.Defender)).toBe(Math.round((ticks(RULES.recoverySeconds) * 400) / 1000));
    expect(kitRecoveryTicks(RULES, KITS.Runner)).toBeGreaterThan(ticks(RULES.recoverySeconds));
    expect(kitStunTicks(RULES, { ...KITS.Defender, resistPermille: 900 })).toBeGreaterThanOrEqual(1);
  });
});

describe("kits: honest movement and fair turns", () => {
  const segments = ARENA_LAYOUT.paths;
  const offPath = (x: number, y: number, z: number): number => {
    let best = Number.POSITIVE_INFINITY;
    for (const s of segments) {
      const bx = s.to.x - s.from.x;
      const by = s.to.y - s.from.y;
      const bz = s.to.z - s.from.z;
      const len2 = bx * bx + by * by + bz * bz;
      const t = Math.max(0, Math.min(1, ((x - s.from.x) * bx + (y - s.from.y) * by + (z - s.from.z) * bz) / len2));
      best = Math.min(best, Math.hypot(x - s.from.x - bx * t, y - s.from.y - by * t, z - s.from.z - bz * t));
    }
    return best;
  };

  it("keeps every kitted agent on a path segment and on a walkable surface, every tick", () => {
    const lineups: [KitRole, KitRole, KitRole][] = [
      roles("Runner", "Defender", "Disruptor"),
      roles("Collector", "Support", "Engineer"),
      roles("Disruptor", "Disruptor", "Runner"),
      roles("Support", "Support", "Defender"),
    ];
    let samples = 0;
    let worst = 0;
    let offSurface = 0;
    for (let i = 0; i < lineups.length; i += 1) {
      for (let j = 0; j < lineups.length; j += 1) {
        const state = createMatch({
          seed: 100 + i * 7 + j,
          strategies: [strategyForRoles(lineups[i]!), strategyForRoles(lineups[j]!)],
          kits: [kitsForRoles(lineups[i]!), kitsForRoles(lineups[j]!)],
        });
        let tick = 0;
        while (state.phase !== "finished") {
          // A few commands so re-routing mid-edge gets exercised.
          if (tick % 170 === 60) issueCommand(state, (tick % 2) as 0 | 1, (["rush", "regroup", "defend"] as const)[tick % 3]!);
          step(state);
          tick += 1;
          for (const agent of state.agents) {
            const x = agent.x / 1000;
            const y = agent.y / 1000;
            const z = agent.z / 1000;
            samples += 1;
            worst = Math.max(worst, offPath(x, y, z));
            if (!surfaceHeightsAt(x, z).some((h) => Math.abs(h - y) < 0.05)) offSurface += 1;
          }
        }
      }
    }
    expect(samples).toBeGreaterThan(10_000);
    expect(worst).toBeLessThan(0.02);
    expect(offSurface).toBe(0);
  });

  it("lets either team act first from the seed (kits only)", () => {
    const plain = createMatch({ seed: 5 });
    const kitsState = createMatch({ seed: 5, kits: [kitsForRoles(roles("Runner", "Runner", "Runner")), null] });
    let first = 0;
    for (let tick = 0; tick < 3000; tick += 1) {
      plain.tick = tick;
      kitsState.tick = tick;
      expect(teamFirst(plain)).toBe(0);
      first += teamFirst(kitsState);
    }
    expect(first / 3000).toBeGreaterThan(0.45);
    expect(first / 3000).toBeLessThan(0.55);
  });

  it("is deterministic with kits", () => {
    const run = (): MatchState =>
      runMatch(
        createMatch({
          seed: 1234,
          strategies: [strategyForRoles(roles("Runner", "Defender", "Disruptor")), strategyForRoles(roles("Engineer", "Support", "Collector"))],
          kits: [kitsForRoles(roles("Runner", "Defender", "Disruptor")), kitsForRoles(roles("Engineer", "Support", "Collector"))],
        }),
      );
    const a = run();
    const b = run();
    expect(a.tick).toBe(b.tick);
    expect(a.deposited).toEqual(b.deposited);
    expect(a.fuel).toEqual(b.fuel);
    expect(a.agents.map((agent) => [agent.x, agent.y, agent.z, agent.carried])).toEqual(
      b.agents.map((agent) => [agent.x, agent.y, agent.z, agent.carried]),
    );
  });
});
