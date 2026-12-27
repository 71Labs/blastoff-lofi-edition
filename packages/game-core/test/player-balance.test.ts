/**
 * The player-vs-AI balance (RULES.balance and the stamina tank in src/rules.ts): sprint
 * stamina, sliding past ramp edges, half-drop hits with a shove, the AI's reach, catch-up
 * pace and Rush sprint, escorts that leave a player-driven target, disruptors that cut a
 * player's carrier off and collect while recharging, late passive tackles, side-lane fuel
 * and fuel crates.
 */
import { describe, expect, it } from "vitest";
import { FUEL_SPAWNS, milli, mirrorNode, NODES, type NodeId } from "../src/arena";
import { strategyForRoles } from "../src/crews";
import { BUTTON, type ManualInput } from "../src/input";
import { kitSpeedMilli, kitsForRoles, type KitRole } from "../src/kits";
import { controlledAgent, zoneNode } from "../src/manual";
import { playManualMatch, type ManualPlayerMode } from "../src/manual-balance";
import { applyInput, createMatch, issueCommand, step, type AgentState, type MatchState } from "../src/match";
import { RULES, ticks, type BalanceRules, type Ruleset } from "../src/rules";
import { fuelConserved } from "./selfplay";

const A: [KitRole, KitRole, KitRole] = ["Collector", "Defender", "Disruptor"];
const B: [KitRole, KitRole, KitRole] = ["Runner", "Support", "Disruptor"];
const BALANCE_RULES = RULES.balance;
const STAMINA_RULES = RULES.manual.stamina;
/** The rules with some balance dials changed (0 switches most off): what a test compares against. */
const tuned = (balance: Partial<BalanceRules>): Ruleset => ({ ...RULES, balance: { ...RULES.balance, ...balance } });

function match(rules: Ruleset = RULES, roles: [KitRole, KitRole, KitRole] = A, seed = 5): MatchState {
  return createMatch({
    rules,
    seed,
    strategies: [strategyForRoles([...roles]), strategyForRoles([...B])],
    kits: [kitsForRoles(roles), kitsForRoles(B)],
    manual: { teams: [{ slot: 0 }, null] },
  });
}

const me = (state: MatchState): AgentState => controlledAgent(state, 0)!;
const agent = (state: MatchState, team: 0 | 1, slot: 0 | 1 | 2): AgentState => state.agents.find((a) => a.team === team && a.slot === slot)!;

function place(target: AgentState, x: number, y: number, z: number): void {
  target.x = x;
  target.y = y;
  target.z = z;
  target.node = zoneNode(x, y, z);
  target.path = [target.node];
  target.goal = target.node;
  target.pathCursor = 0;
}

/** Parks every AI agent out of the way (frozen on its goal); `clear` drops the loose fuel too. */
function quiet(state: MatchState, clear = true): void {
  if (clear) {
    state.fuel = [];
    state.spawned = 0;
  }
  for (const other of state.agents) {
    other.commitmentTicks = 100_000;
    other.protectionTicks = 0;
    if (other !== me(state)) place(other, other.team === 0 ? 2000 : 38000, 0, other.slot * 1500 + 5000);
  }
}

/** Gives `holder` `count` carried cells (kept in the fuel ledger as spawned). */
function carry(state: MatchState, holder: AgentState, count: number): void {
  for (let i = 0; i < count; i += 1) {
    state.fuel.push({ id: state.nextFuelId, node: holder.node, state: "carried", carrier: { team: holder.team, slot: holder.slot } });
    state.nextFuelId += 1;
    state.spawned += 1;
    holder.carried += 1;
  }
}

const input = (patch: Partial<ManualInput>): ManualInput => ({ moveX: 0, moveZ: 0, aim: 64, buttons: 0, ...patch });

function drive(state: MatchState, frame: ManualInput, n = 1): void {
  for (let i = 0; i < n; i += 1) {
    applyInput(state, 0, frame);
    step(state);
  }
}

describe("a manual team's state", () => {
  it("starts with a full tank and no shove", () => {
    const body = match().manual!.teams[0]!;
    expect(body.stamina).toBe(STAMINA_RULES.max);
    expect(body.knockTicks).toBe(0);
  });
});

describe("sprint stamina", () => {
  /** Sprints back and forth along z = 12 m (clear of props), turning every 30 ticks; returns each tick's [move, stamina]. */
  function sprint(state: MatchState, n: number): [number, number][] {
    const out: [number, number][] = [];
    for (let i = 0; i < n; i += 1) {
      const x = me(state).x;
      drive(state, input({ moveX: Math.floor(i / 30) % 2 === 0 ? 127 : -127, buttons: BUTTON.sprint }));
      out.push([Math.abs(me(state).x - x), state.manual!.teams[0]!.stamina]);
    }
    return out;
  }

  it("drains while sprinting, runs at normal pace once empty, and refills after a rest", () => {
    const state = match();
    quiet(state);
    place(me(state), 20000, 0, 12000);
    const base = kitSpeedMilli(RULES, me(state).kit, false);
    const fast = Math.round((base * RULES.manual!.sprintPermille) / 1000);
    const ticksOfSprint = Math.floor(STAMINA_RULES.max / STAMINA_RULES.drain);
    const log = sprint(state, 260);
    expect(log[0]).toEqual([fast, STAMINA_RULES.max - STAMINA_RULES.drain]);
    expect(log[ticksOfSprint - 1]![0]).toBe(fast);
    // Out of stamina: normal pace, then the tank rests and refills...
    expect(log[ticksOfSprint]![0]).toBe(base);
    // (regenDelayTicks whole ticks of rest after the last sprinting one, then regen a tick).
    const empty = log[ticksOfSprint]![1];
    const rested = ticksOfSprint - 1 + STAMINA_RULES.regenDelayTicks;
    expect(log[rested]![1]).toBe(empty);
    expect(log[rested + 10]![1]).toBe(empty + 10 * STAMINA_RULES.regen);
    // ...and sprint only comes back with minToStart in the tank.
    const back = log.findIndex(([move], i) => i > ticksOfSprint && move === fast);
    expect(back).toBeGreaterThan(ticksOfSprint);
    expect(log[back]![1] + STAMINA_RULES.drain).toBeGreaterThanOrEqual(STAMINA_RULES.minToStart);
  });
});

describe("ramp edges", () => {
  it("lets a run home along the centre lane slide past the aPocket ramp's foot", () => {
    const state = match();
    quiet(state);
    place(me(state), 13000, 0, 14000);
    drive(state, input({ moveX: -127, aim: 192 }), 45);
    expect(me(state).x).toBeLessThan(milli(NODES.aPocket).x - 2000);
  });
});

describe("hits", () => {
  /** The player fires at rival slot 1 (a Support, carrying `cells`) 4 m ahead; returns what it keeps. */
  function shoot(rules: Ruleset, cells: number): number {
    const state = match(rules);
    quiet(state);
    place(me(state), 20000, 0, 7000);
    const victim = agent(state, 1, 1);
    place(victim, 24000, 0, 7000);
    carry(state, victim, cells);
    drive(state, input({ aim: 64, buttons: BUTTON.fire }));
    expect(state.pulses.map((p) => p.result)).toEqual(["hit"]);
    expect(fuelConserved(state)).toBe(true);
    return victim.carried;
  }

  it("knocks loose half the victim's cells, rounded up, never fewer than the kit's own drop", () => {
    expect(shoot(RULES, 3)).toBe(1);
    expect(shoot(RULES, 2)).toBe(1);
    expect(shoot(tuned({ hitDropPermille: 0 }), 3)).toBe(2);
  });

  it("shoves a driven victim away from the attacker over a few ticks", () => {
    const shove = (rules: Ruleset): number => {
      const state = match(rules);
      quiet(state);
      place(me(state), 20000, 0, 7000);
      carry(state, me(state), 2);
      const hunter = agent(state, 1, 2);
      place(hunter, 18000, 0, 7000);
      hunter.abilityCooldown = 0;
      drive(state, input({}));
      expect(state.pulses.map((p) => [p.attacker.slot, p.result])).toEqual([[2, "hit"]]);
      drive(state, input({}), 20);
      return me(state).x - 20000;
    };
    expect(shove(tuned({ knockbackMilli: 0 }))).toBe(0);
    const pushed = shove(RULES);
    expect(pushed).toBeGreaterThanOrEqual(BALANCE_RULES.knockbackMilli - BALANCE_RULES.knockbackTicks);
    expect(pushed).toBeLessThanOrEqual(BALANCE_RULES.knockbackMilli + BALANCE_RULES.knockbackTicks);
  });
});

describe("AI", () => {
  it("sends an escort assigned to the player's slot to guard an AI collector instead", () => {
    // Collector (driven), Defender (escort of slot 0), Runner (AI collector).
    const roles: [KitRole, KitRole, KitRole] = ["Collector", "Defender", "Runner"];
    const state = match(RULES, roles);
    drive(state, input({}), 150);
    const escort = agent(state, 0, 1);
    const gap = (other: AgentState): number => Math.hypot(other.x - escort.x, other.z - escort.z);
    expect(gap(me(state))).toBeGreaterThan(6000);
    expect(gap(agent(state, 0, 2))).toBeLessThan(gap(me(state)));
  });

  it("cuts a driven carrier off at its pocket, or its base once it's past the pocket", () => {
    const goal = (rules: Ruleset, x: number): NodeId => {
      const state = match(rules);
      quiet(state);
      place(me(state), x, 0, 14000);
      carry(state, me(state), 1);
      const hunter = agent(state, 1, 2);
      place(hunter, milli(NODES.bPocket).x, 0, milli(NODES.bPocket).z);
      hunter.commitmentTicks = 0;
      drive(state, input({}), 6);
      return hunter.goal;
    };
    expect(goal(tuned({ interceptBeyondMilli: 0 }), 20000)).toBe("mid");
    expect(goal(RULES, 20000)).toBe("aPocket");
    expect(goal(RULES, 6000)).toBe("aBase");
  });

  it("lets a disruptor whose pulse is recharging collect", () => {
    const picks = (rules: Ruleset, cooldown: number): number => {
      const state = match(rules);
      quiet(state);
      const hunter = agent(state, 1, 2);
      const node = milli(NODES.bLower);
      place(hunter, node.x, 0, node.z);
      hunter.commitmentTicks = 0;
      hunter.abilityCooldown = cooldown;
      state.fuel.push({ id: state.nextFuelId++, node: "bLower", state: "loose", carrier: null });
      state.spawned += 1;
      drive(state, input({}), 6);
      return hunter.carried;
    };
    expect(picks(RULES, 200)).toBe(1);
    expect(picks(RULES, 0)).toBe(0);
    expect(picks(tuned({ disruptorCollectTicks: 0 }), 200)).toBe(0);
  });

  it("tackles a driven carrier with an empty-handed escort late in a match, never an AI carrier", () => {
    const tackles = (deposited: [number, number], victim: "player" | "ai"): number => {
      const state = match();
      quiet(state);
      state.deposited = deposited;
      const escort = agent(state, 1, 1);
      place(escort, 20000, 0, 7000);
      escort.abilityCooldown = 0;
      const target = victim === "player" ? me(state) : agent(state, 0, 1);
      place(me(state), victim === "player" ? 21500 : 5000, 0, victim === "player" ? 7000 : 14000);
      if (victim === "ai") place(target, 20000, 0, 7000);
      carry(state, target, 1);
      drive(state, input({}));
      return state.pulses.filter((p) => p.attacker.team === 1 && p.attacker.slot === 1).length;
    };
    expect(tackles([BALANCE_RULES.lateTackleScore, 0], "player")).toBe(1);
    expect(tackles([BALANCE_RULES.lateTackleScore - 1, 0], "player")).toBe(0);
    expect(tackles([BALANCE_RULES.lateTackleScore, 0], "ai")).toBe(0);
  });

  it("paces a house crew by the score, sprints it on Rush, and never past a driven agent's top step", () => {
    const pace = (rules: Ruleset, deposited: [number, number], rush = false): number => {
      const state = match(rules);
      quiet(state);
      state.deposited = deposited;
      const runner = agent(state, 1, 0);
      place(runner, milli(NODES.bPocket).x, 0, milli(NODES.bPocket).z);
      runner.path = ["bPocket", "mid"];
      if (rush) expect(issueCommand(state, 1, "rush")).toBe(true);
      const x = runner.x;
      drive(state, input({}));
      return x - runner.x;
    };
    const base = kitSpeedMilli(RULES, kitsForRoles(B)[0], false);
    const b = BALANCE_RULES;
    expect(pace(RULES, [0, 0])).toBe(Math.round((base * b.opponentSpeedPermille) / 1000));
    const trailing = b.opponentSpeedPermille + (3 - b.opponentPressGrace) * b.opponentPressPermille;
    expect(pace(RULES, [3, 0])).toBe(Math.round((base * trailing) / 1000));
    expect(pace(RULES, [0, 2])).toBe(Math.round((base * (b.opponentSpeedPermille - 2 * b.opponentEasePermille)) / 1000));
    expect(pace(RULES, [0, 9])).toBe(Math.round((base * b.opponentMinPermille) / 1000));
    expect(pace(RULES, [0, 0], true)).toBe(Math.round((base * Math.round((b.opponentSpeedPermille * b.rushSprintPermille) / 1000)) / 1000));
    expect(pace(RULES, [6, 0], true)).toBe(Math.floor((RULES.speedMilli * 1800) / 1000));
  });
});

describe("fuel", () => {
  /** Every cell created after tick 0 of a frozen match: [tick, node]. */
  function arrivals(rules: Ruleset, seed: number, until: number): [number, NodeId][] {
    const state = match(rules, A, seed);
    quiet(state, false);
    const seen = new Set(state.fuel.map((cell) => cell.id));
    const out: [number, NodeId][] = [];
    while (state.tick < until) {
      drive(state, input({}));
      for (const cell of state.fuel) {
        if (seen.has(cell.id)) continue;
        seen.add(cell.id);
        out.push([state.tick, cell.node]);
      }
      expect(fuelConserved(state)).toBe(true);
    }
    return out;
  }

  it("lands side-lane cells in mirrored pairs at a seeded lane and time", () => {
    const firsts = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const side = arrivals(RULES, seed, 900).filter(([, node]) => !FUEL_SPAWNS.includes(node));
      expect(side.length, `seed ${seed}`).toBeGreaterThanOrEqual(2);
      const [tick, node] = side[0]!;
      expect(tick).toBeGreaterThanOrEqual(BALANCE_RULES.sideEveryTicks);
      expect(tick).toBeLessThan(2 * BALANCE_RULES.sideEveryTicks);
      const pair = side.filter(([t]) => t === tick).map(([, n]) => n);
      expect(pair).toEqual([node, mirrorNode(node)]);
      firsts.add(`${tick}:${node}`);
    }
    expect(firsts.size).toBeGreaterThan(1);
    expect(arrivals(tuned({ sideEveryTicks: 0 }), 1, 900).every(([, node]) => FUEL_SPAWNS.includes(node))).toBe(true);
  });

  it("drops a fuel crate on a centre spawn at each mark", () => {
    const regulation = ticks(RULES.regulationSeconds);
    const cells = arrivals(RULES, 3, regulation - 590);
    for (const left of BALANCE_RULES.crateTicksLeft) {
      const crate = cells.filter(([tick, node]) => tick === regulation - left && FUEL_SPAWNS.includes(node));
      expect(crate.length, `crate at ${left}`).toBeGreaterThanOrEqual(BALANCE_RULES.crateCells);
      expect(new Set(crate.map(([, node]) => node)).size).toBeLessThanOrEqual(2);
    }
  });
});

describe("whole matches", () => {
  const modes: ManualPlayerMode[] = ["idle", "novice", "competent", "competentShoots"];

  it("play deterministically with every player model, fuel conserved", () => {
    for (const mode of modes) {
      const play = () =>
        playManualMatch({
          seed: 77,
          player: { strategy: strategyForRoles([...A]), kits: kitsForRoles(A), abilities: ["fly", "magnet", "freeze"] },
          house: { strategy: strategyForRoles([...B]), kits: kitsForRoles(B), orders: (view) => (view.ready && view.ownScore <= view.rivalScore ? "rush" : null) },
          mode,
        });
      const first = play();
      expect(play(), mode).toEqual(first);
      expect(first.outcome, mode).not.toBe("pending");
    }
  });

  it("keep fuel conserved through hits, shoves, crates and side lanes", () => {
    const state = match();
    for (let tick = 0; tick < 2400 && state.phase !== "finished"; tick += 1) {
      const frame: ManualInput = { moveX: ((tick * 7) % 255) - 127, moveZ: ((tick * 13) % 255) - 127, aim: tick % 256, buttons: tick % 5 === 0 ? BUTTON.fire | BUTTON.sprint : BUTTON.sprint };
      applyInput(state, 0, frame);
      step(state);
      expect(fuelConserved(state)).toBe(true);
    }
  });
});
