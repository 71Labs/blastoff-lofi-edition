/**
 * Orders: Rush banks loaded carriers, Regroup sends the richest carrier home under a one-block
 * shield that also covers the teammates near it, Defend lets escorts and the hunter strike an
 * open rival carrier close by (never one a guard or shield would block). Each has its own
 * recharge plus a shared lockout, none sets a route or makes anyone stand still.
 *
 * Small scenarios pin each order's effect (a parked arena where only what a test sets up
 * can move), then whole matches pin determinism, the browser's event stream and the "no
 * freeze" target.
 */
import { describe, expect, it } from "vitest";
import { milli, NODES, type NodeId } from "../src/arena";
import { diffSnapshots, snapshotMatch, type MatchEvent } from "../src/events";
import { kitPulseCooldownTicks, kitsForRoles } from "../src/kits";
import {
  activeOrders,
  createMatch,
  issueCommand,
  orderCooldownRemaining,
  orderReady,
  regroupShield,
  step,
  type AgentState,
  type MatchState,
  type TeamId,
} from "../src/match";
import { RULES, type Ruleset } from "../src/rules";
import { parseStrategy, type CommandKind } from "../src/strategy";

/* ------------------------------------------------------------------ helpers */

/** Collector (banks at 3), an escort on it with no guard, a hunter. */
const PLAN = parseStrategy({
  schemaVersion: 1,
  slots: [
    { slot: 0, role: "collect", route: "safe", returnAtFuel: 3 },
    { slot: 1, role: "escort", targetSlot: 0 },
    { slot: 2, role: "disrupt", target: "highest_fuel_enemy", route: "fast" },
  ],
  fallback: "regroup",
});
const CREW = kitsForRoles(["Collector", "Defender", "Disruptor"]);

/** A kitted match with no loose fuel and every agent parked at home until woken. */
function arena(rules: Ruleset = RULES): MatchState {
  const state = createMatch({ rules, seed: 11, strategies: [PLAN, PLAN], kits: [CREW, CREW] });
  state.fuel = [];
  for (const agent of state.agents) agent.commitmentTicks = 1000;
  return state;
}

const agentOf = (state: MatchState, team: TeamId, slot: 0 | 1 | 2): AgentState =>
  state.agents.find((agent) => agent.team === team && agent.slot === slot)!;

/** Moves an agent onto `node` (plus a shift in milli-metres), standing, holding `carried` cells. */
function place(state: MatchState, team: TeamId, slot: 0 | 1 | 2, node: NodeId, carried = 0, shift = { x: 0, z: 0 }): AgentState {
  const agent = agentOf(state, team, slot);
  const at = milli(NODES[node]);
  Object.assign(agent, { node, x: at.x + shift.x, y: at.y, z: at.z + shift.z, path: [node], pathCursor: 0, goal: node, carried });
  for (let i = 0; i < carried; i += 1) {
    state.fuel.push({ id: state.nextFuelId, node, state: "carried", carrier: { team, slot } });
    state.nextFuelId += 1;
  }
  return agent;
}

function looseAt(state: MatchState, node: NodeId): void {
  state.fuel.push({ id: state.nextFuelId, node, state: "loose", carrier: null });
  state.nextFuelId += 1;
}

/** Lets a team's agents re-plan on the next decision tick (issuing an order does this too). */
function wake(state: MatchState, team: TeamId): void {
  for (const agent of state.agents) if (agent.team === team) agent.commitmentTicks = 0;
}

function stepTo(state: MatchState, tick: number): void {
  while (state.tick < tick) step(state);
}

const positions = (state: MatchState): number[] => state.agents.flatMap((agent) => [agent.x, agent.y, agent.z]);

/* ------------------------------------------------------------------ rulesets */

describe("orders", () => {
  it("never make anyone untouchable, and last longer than a reaction", () => {
    const { rush, regroup, defend } = RULES.orders;
    // The shield blocks one pulse and can be up at most shieldTicks / rechargeTicks of a match.
    expect(regroup.shieldBlocks).toBe(1);
    expect((regroup.shieldTicks * 100) / regroup.rechargeTicks).toBeLessThanOrEqual(20);
    // Every window outlasts a 300-400 ms reaction (9-12 ticks) many times over.
    for (const window of [rush.bankTicks, regroup.shieldTicks, regroup.rallyTicks, defend.strikeTicks]) expect(window).toBeGreaterThanOrEqual(90);
  });

  it("start fresh with the match", () => {
    const state = createMatch();
    expect(state.orders).toEqual([0, 1].map(() => ({
      issued: { rush: -1, regroup: -1, defend: -1 },
      until: { rush: -1, regroup: -1, defend: -1 },
      ready: { rush: 0, regroup: 0, defend: 0 },
      anchor: null,
      shieldUntil: -1,
    })));
  });
});

/* ---------------------------------------------------------- recharge, lockout */

describe("order recharges and lockout", () => {
  it("gives each order its own 15 s recharge and any order a 2 s lockout", () => {
    const state = arena();
    expect(issueCommand(state, 0, "rush")).toBe(true);
    expect(state.commands[0]).toEqual({ kind: "rush", untilTick: 300, cooldownUntil: 60 });
    expect(state.orders![0].ready.rush).toBe(450);
    expect(issueCommand(state, 0, "regroup")).toBe(false);
    expect(orderCooldownRemaining(state, 0, "regroup")).toBe(60);
    expect(orderCooldownRemaining(state, 0, "rush")).toBe(450);
    expect(orderReady(state, 1, "rush")).toBe(true);

    state.tick = 60;
    expect(orderReady(state, 0, "rush")).toBe(false);
    expect(issueCommand(state, 0, "regroup")).toBe(true);
    // Regroup acts for its rally (6 s); the shield inside it lasts 3 s.
    expect(state.commands[0]).toEqual({ kind: "regroup", untilTick: 240, cooldownUntil: 120 });
    expect(issueCommand(state, 0, "defend")).toBe(false);
    state.tick = 120;
    expect(issueCommand(state, 0, "defend")).toBe(true);
    expect(state.commands[0]).toEqual({ kind: "defend", untilTick: 210, cooldownUntil: 180 });
    expect(activeOrders(state, 0)).toEqual(["rush", "regroup", "defend"]);
    state.tick = 211;
    expect(activeOrders(state, 0)).toEqual(["rush", "regroup"]);
    state.tick = 241;
    expect(activeOrders(state, 0)).toEqual(["rush"]);
    state.tick = 301;
    expect(activeOrders(state, 0)).toEqual([]);

    state.tick = 449;
    expect(orderReady(state, 0, "rush")).toBe(false);
    expect(orderCooldownRemaining(state, 0, "rush")).toBe(1);
    state.tick = 450;
    expect(orderReady(state, 0, "rush")).toBe(true);
    expect(orderReady(state, 0, "regroup")).toBe(false);
    expect(orderCooldownRemaining(state, 0, "regroup")).toBe(60);
  });

  it("accepts nothing once the match is over", () => {
    const state = arena();
    state.phase = "finished";
    expect(orderReady(state, 0, "rush")).toBe(false);
    expect(issueCommand(state, 0, "rush")).toBe(false);
  });
});

/* -------------------------------------------------------------------- Regroup */

describe("Regroup", () => {
  /** Our carrier (2 cells) on aLower with their ready hunter on the same node. */
  function hunted(order: boolean, delay = 0): MatchState {
    const state = arena();
    place(state, 0, 0, "aLower", 2);
    place(state, 1, 2, "aLower");
    if (order) expect(issueCommand(state, 0, "regroup")).toBe(true);
    state.tick += delay;
    step(state);
    return state;
  }

  it("shields the richest carrier: the pulse is blocked, spent and recorded", () => {
    const state = hunted(true);
    expect(state.orders![0].anchor).toBe(0);
    expect(state.pulses).toEqual([
      { tick: 1, attacker: { team: 1, slot: 2 }, victim: { team: 0, slot: 0 }, node: "aLower", result: "shield", guard: null, stolen: [], blockedBy: "regroup" },
    ]);
    const carrier = agentOf(state, 0, 0);
    expect([carrier.carried, carrier.stunTicks, carrier.protectionTicks]).toEqual([2, 0, 30]);
    expect(agentOf(state, 1, 2).abilityCooldown).toBe(kitPulseCooldownTicks(RULES, CREW[2]));
    expect(state.events.map((event) => event.text)).toContain("Regroup shield blocked a pulse");

    const control = hunted(false);
    expect(control.pulses.map((pulse) => pulse.result)).toEqual(["hit"]);
    expect(agentOf(control, 0, 0).carried).toBeLessThan(2);
    expect(agentOf(control, 0, 0).stunTicks).toBeGreaterThan(0);
  });

  it("lasts shieldTicks (3 s) from the order", () => {
    const state = arena();
    place(state, 0, 0, "aLower", 2);
    issueCommand(state, 0, "regroup");
    expect(regroupShield(state, 0)).toEqual({ anchor: 0, untilTick: 90 });
    expect(regroupShield(state, 1)).toBeNull();
    state.tick = 91;
    expect(regroupShield(state, 0)).toBeNull();

    expect(hunted(true, 89).pulses.map((pulse) => pulse.result)).toEqual(["shield"]);
    expect(hunted(true, 90).pulses.map((pulse) => pulse.result)).toEqual(["hit"]);
  });

  it("blocks one pulse, then drops: nobody is untouchable (T6)", () => {
    const state = hunted(true);
    expect(state.pulses.map((pulse) => pulse.result)).toEqual(["shield"]);
    expect(regroupShield(state, 0)).toBeNull();
    // The hunter's pulse is ready again and the carrier's protection is over: the next one lands.
    agentOf(state, 1, 2).abilityCooldown = 0;
    agentOf(state, 0, 0).protectionTicks = 0;
    step(state);
    expect(state.pulses.map((pulse) => pulse.result)).toEqual(["hit"]);
  });

  it("covers teammates within 6 m of the anchor, and nobody further out", () => {
    const pulseOnEscort = (shift: { x: number; z: number }): string[] => {
      const state = arena();
      place(state, 0, 0, "aPocket", 2); // the anchor
      place(state, 0, 1, "aLower", 0, shift); // empty escort, on aLower's node
      place(state, 1, 2, "aLower");
      issueCommand(state, 0, "regroup");
      step(state);
      return state.pulses.map((pulse) => `${pulse.victim.team}:${pulse.victim.slot}:${pulse.result}`);
    };
    // (12, 0, 10) is 4.5 m from aPocket; aLower itself is 8.9 m away.
    expect(pulseOnEscort({ x: -2000, z: 4000 })).toEqual(["0:1:shield"]);
    expect(pulseOnEscort({ x: 0, z: 0 })).toEqual(["0:1:hit"]);
  });

  it("anchors on the carrier holding most, lowest slot on a tie; else the collector nearest their hunter", () => {
    const anchorOf = (setup: (state: MatchState) => void): number | null => {
      const state = arena();
      setup(state);
      issueCommand(state, 0, "regroup");
      return state.orders![0].anchor;
    };
    expect(anchorOf((state) => { place(state, 0, 0, "mid", 1); place(state, 0, 2, "midLow", 2); })).toBe(2);
    expect(anchorOf((state) => { place(state, 0, 1, "mid", 1); place(state, 0, 2, "midLow", 1); })).toBe(1);
    expect(anchorOf(() => undefined)).toBe(0);
  });

  it("sends the anchor home to bank for 6 s, even holding one cell, and leaves everyone else on the plan", () => {
    const goals = (order: boolean, at = 6): NodeId[] => {
      const state = arena();
      place(state, 0, 0, "midLow", 1); // the collector holding 1 (it banks at 3): the anchor
      looseAt(state, "midHigh");
      place(state, 0, 1, "aPocket"); // empty escort
      place(state, 0, 2, "mid"); // the hunter
      if (order) issueCommand(state, 0, "regroup");
      else wake(state, 0);
      state.tick = at - 6;
      stepTo(state, at);
      return [0, 1, 2].map((slot) => agentOf(state, 0, slot as 0 | 1 | 2).goal);
    };
    const ordered = goals(true);
    const plan = goals(false);
    expect(ordered[0]).toBe("aBase");
    expect(plan[0]).toBe("midHigh");
    expect(ordered[2]).toBe(plan[2]);
    // After rallyTicks the plan is back in charge.
    expect(goals(true, 186)[0]).toBe("midHigh");
  });
});

/* ----------------------------------------------------------------------- Rush */

describe("Rush", () => {
  /** Our collector on midLow holding `carried` (it banks at 3), one loose cell on midHigh. */
  function rush(carried: number, order: boolean, at = 6): MatchState {
    const state = arena();
    place(state, 0, 0, "midLow", carried);
    looseAt(state, "midHigh");
    if (order) expect(issueCommand(state, 0, "rush")).toBe(true);
    else wake(state, 0);
    state.tick = at - 6;
    stepTo(state, at);
    return state;
  }

  it("sends carriers holding 2+ cells home to bank for 10 s", () => {
    expect(agentOf(rush(2, true), 0, 0).goal).toBe("aBase");
    expect(agentOf(rush(2, false), 0, 0).goal).toBe("midHigh");
    // Past bankTicks the plan is back in charge.
    expect(agentOf(rush(2, true, 306), 0, 0).goal).toBe("midHigh");
  });

  it("leaves carriers holding fewer than bankMinCells alone", () => {
    expect(agentOf(rush(1, true), 0, 0).goal).toBe("midHigh");
  });

  it("sprints the AI at rushSprintPermille and changes no route", () => {
    // Holding 3 the collector heads home anyway: only its pace differs.
    const pace = (order: boolean): number => {
      const state = rush(3, order, 96);
      const agent = agentOf(state, 0, 0);
      const from = { ...agent };
      step(state);
      return Math.hypot(agent.x - from.x, agent.y - from.y, agent.z - from.z);
    };
    expect(pace(true) / pace(false)).toBeCloseTo(RULES.balance.rushSprintPermille / 1000, 1);
    expect(rush(3, true, 96).agents.map((agent) => agent.route)).toEqual(rush(3, false, 96).agents.map((agent) => agent.route));
    // Agents without kits keep their own route too.
    const kitless = createMatch({ seed: 3 });
    const routes = kitless.agents.map((agent) => agent.route);
    issueCommand(kitless, 0, "rush");
    issueCommand(kitless, 1, "rush");
    stepTo(kitless, 400);
    expect(kitless.agents.map((agent) => agent.route)).toEqual(routes);
  });
});

/* --------------------------------------------------------------------- Defend */

describe("Defend", () => {
  /** Their collector on bLower holding `carried`; our empty escort `gapMilli` west of it, on midLow's edge. */
  function strike(order: boolean, gapMilli = 2000, carried = 2, delay = 0, striker: 1 | 2 = 1): MatchState {
    const state = arena();
    place(state, 1, 0, "bLower", carried);
    place(state, 0, striker, "midLow", 0, { x: 6000 - gapMilli, z: 0 });
    if (order) expect(issueCommand(state, 0, "defend")).toBe(true);
    state.tick += delay;
    step(state);
    return state;
  }

  it("lets an empty escort hit a rival carrier within 3 m", () => {
    const state = strike(true);
    expect(state.pulses.map((pulse) => ({ ...pulse.attacker, v: pulse.victim.slot, r: pulse.result }))).toEqual([{ team: 0, slot: 1, v: 0, r: "hit" }]);
    const victim = agentOf(state, 1, 0);
    expect(victim.carried).toBe(2 - CREW[1].pulseDrop);
    expect(victim.stunTicks).toBeGreaterThan(0);
    expect(agentOf(state, 0, 1).abilityCooldown).toBe(kitPulseCooldownTicks(RULES, CREW[1]));
    // The hunter strikes from range too.
    expect(strike(true, 2000, 2, 0, 2).pulses.map((pulse) => pulse.attacker.slot)).toEqual([2]);
  });

  it("strikes only while it runs (3 s), only carriers, only within range", () => {
    expect(strike(false).pulses).toEqual([]);
    expect(strike(false, 2000, 2, 0, 2).pulses).toEqual([]);
    expect(strike(true, 3500).pulses).toEqual([]);
    expect(strike(true, 2000, 0).pulses).toEqual([]);
    expect(strike(true, 2000, 2, 89).pulses).toHaveLength(1);
    expect(strike(true, 2000, 2, 90).pulses).toEqual([]);
  });

  /** Their carrier on bLower with their guarding escort beside it; our striker (escort 2 m away, or the hunter on the node). */
  function guarded(order: boolean, striker: 1 | 2, guardReady = true): MatchState {
    const GUARDED = parseStrategy({
      schemaVersion: 1,
      slots: [
        { slot: 0, role: "collect", route: "safe", returnAtFuel: 3 },
        { slot: 1, role: "escort", targetSlot: 0, ability: "protect_carrier" },
        { slot: 2, role: "disrupt", target: "highest_fuel_enemy", route: "fast" },
      ],
      fallback: "regroup",
    });
    const state = createMatch({ rules: RULES, seed: 11, strategies: [PLAN, GUARDED], kits: [CREW, CREW] });
    state.fuel = [];
    for (const agent of state.agents) agent.commitmentTicks = 1000;
    place(state, 1, 0, "bLower", 2);
    place(state, 1, 1, "bLower").guardCooldown = guardReady ? 0 : 30;
    if (striker === 1) place(state, 0, 1, "midLow", 0, { x: 4000, z: 0 });
    else place(state, 0, 2, "bLower");
    if (order) expect(issueCommand(state, 0, "defend")).toBe(true);
    step(state);
    return state;
  }

  it("never strikes into a guard (T4): the striker holds its pulse or takes an open target, never stunned", () => {
    // The escort holds its pulse: no counter-stun, no cooldown spent.
    const escort = guarded(true, 1);
    expect(escort.pulses).toEqual([]);
    expect(agentOf(escort, 0, 1)).toMatchObject({ stunTicks: 0, abilityCooldown: 0 });
    // The hunter skips the guarded carrier on its node and pulses the open one there (the guard itself).
    const hunter = guarded(true, 2);
    expect(hunter.pulses.map((pulse) => `${pulse.victim.slot}:${pulse.result}`)).toEqual(["1:hit"]);
    expect(agentOf(hunter, 0, 2).stunTicks).toBe(0);
    for (const state of [escort, hunter]) expect(agentOf(state, 1, 0).carried).toBe(2);
    // With the guard cooling down the carrier is open, and the strike lands on it.
    for (const striker of [1, 2] as const) {
      expect(guarded(true, striker, false).pulses.map((pulse) => `${pulse.attacker.slot}>${pulse.victim.slot}:${pulse.result}`)).toEqual([`${striker}>0:hit`]);
    }
    // Without Defend the hunter's own plan pulse still runs into the guard.
    const plan = guarded(false, 2);
    expect(plan.pulses.map((pulse) => pulse.result)).toEqual(["shield", "hit"]);
    expect(agentOf(plan, 0, 2).stunTicks).toBeGreaterThan(0);
  });

  it("never strikes into a Regroup shield either", () => {
    const shielded = (theirs: boolean): MatchState => {
      const state = arena();
      place(state, 1, 0, "bLower", 2);
      place(state, 0, 1, "midLow", 0, { x: 4000, z: 0 });
      if (theirs) expect(issueCommand(state, 1, "regroup")).toBe(true);
      expect(issueCommand(state, 0, "defend")).toBe(true);
      step(state);
      return state;
    };
    expect(shielded(true).pulses).toEqual([]);
    expect(regroupShield(shielded(true), 1)).not.toBeNull();
    expect(agentOf(shielded(true), 0, 1).abilityCooldown).toBe(0);
    expect(shielded(false).pulses).toHaveLength(1);
  });

  it("gives each striker one tackle per window (the pulse cooldown)", () => {
    const state = strike(true);
    const victim = agentOf(state, 1, 0);
    Object.assign(victim, { stunTicks: 0, protectionTicks: 0 });
    step(state);
    expect(state.pulses).toEqual([]);
  });

  it("moves nobody: with no rival carrier in reach Defend changes nothing", () => {
    const run = (kind: CommandKind | null): number[] => {
      const state = arena();
      looseAt(state, "mid");
      looseAt(state, "midLow");
      if (kind) issueCommand(state, 0, kind);
      wake(state, 0);
      wake(state, 1);
      stepTo(state, 50);
      return positions(state);
    };
    expect(run("defend")).toEqual(run(null));
  });
});

/* --------------------------------------------------------------- whole matches */

describe("whole matches with orders", () => {
  function diffStep(state: MatchState, act: () => void = () => undefined): MatchEvent[] {
    const before = snapshotMatch(state);
    act();
    step(state);
    return diffSnapshots(before, snapshotMatch(state));
  }

  it("reports a Regroup block as regroupShield and a Defend strike as the striker's hit", () => {
    const shielded = arena();
    place(shielded, 0, 0, "aLower", 2);
    place(shielded, 1, 2, "aLower");
    const shieldEvents = diffStep(shielded, () => issueCommand(shielded, 0, "regroup"));
    expect(shieldEvents.filter((event) => event.kind === "command")).toEqual([
      { kind: "command", tick: 1, team: 0, command: "regroup", untilTick: 180, cooldownUntil: 60, readyAt: 450, anchor: 0 },
    ]);
    expect(shieldEvents.filter((event) => event.kind !== "command")).toEqual([
      { kind: "regroupShield", tick: 1, team: 0, slot: 0, node: "aLower", by: { team: 1, slot: 2 } },
    ]);

    const struck = arena();
    place(struck, 1, 0, "bLower", 2);
    place(struck, 0, 1, "midLow", 0, { x: 4000, z: 0 });
    const events = diffStep(struck, () => issueCommand(struck, 0, "defend"));
    expect(events.filter((event) => event.kind === "hit")).toEqual([
      { kind: "hit", tick: 1, team: 1, slot: 0, node: "bLower", by: { team: 0, slot: 1 } },
    ]);
    expect(events.filter((event) => event.kind === "drop").map((event) => (event.kind === "drop" ? event.count : 0))).toEqual([CREW[1].pulseDrop]);
  });
});
