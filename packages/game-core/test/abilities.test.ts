/**
 * Solid props for the agent a player drives, and the three abilities (Fly, Magnet, Freeze)
 * with their uses, cooldowns and refusals.
 */
import { describe, expect, it } from "vitest";
import { milli, NODES } from "../src/arena";
import { strategyForRoles } from "../src/crews";
import { abilityCode, type ManualInput } from "../src/input";
import { kitsForRoles, type KitRole } from "../src/kits";
import { AGENT_RADIUS_MILLI, ARENA_PROP_SOLIDS_MILLI, ARENA_SURFACES_MILLI, propBlockedAtMilli } from "../src/layout";
import { controlledAgent, zoneNode } from "../src/manual";
import { applyInput, createMatch, runMatch, step, type AgentState, type MatchState } from "../src/match";
import { RULES, type AbilityKind } from "../src/rules";
import { fuelConserved } from "./selfplay";

const A: [KitRole, KitRole, KitRole] = ["Collector", "Defender", "Disruptor"];
const B: [KitRole, KitRole, KitRole] = ["Runner", "Support", "Disruptor"];
const AB = RULES.abilities;

function match(loadout: AbilityKind[] | null = ["fly", "magnet", "freeze"]): MatchState {
  return createMatch({
    seed: 5,
    strategies: [strategyForRoles([...A]), strategyForRoles([...B])],
    kits: [kitsForRoles(A), kitsForRoles(B)],
    manual: { teams: [{ slot: 0 }, null] },
    abilities: loadout ? { teams: [loadout, null] } : null,
  });
}

const me = (state: MatchState): AgentState => controlledAgent(state, 0)!;
const rival = (state: MatchState, slot: 0 | 1 | 2): AgentState => state.agents.find((a) => a.team === 1 && a.slot === slot)!;

function place(agent: AgentState, x: number, y: number, z: number): void {
  agent.x = x;
  agent.y = y;
  agent.z = z;
  agent.node = zoneNode(x, y, z);
  agent.path = [agent.node];
  agent.goal = agent.node;
  agent.pathCursor = 0;
}

/** Parks every AI agent at home, out of the way, and clears the loose fuel. */
function quiet(state: MatchState): void {
  state.fuel = [];
  for (const agent of state.agents) {
    agent.commitmentTicks = 100_000;
    agent.protectionTicks = 0;
    if (agent !== me(state)) place(agent, agent.team === 0 ? 2000 : 38000, 0, agent.slot * 1500 + 5000);
  }
}

const input = (patch: Partial<ManualInput>): ManualInput => ({ moveX: 0, moveZ: 0, aim: 64, buttons: 0, ...patch });

function drive(state: MatchState, frame: ManualInput, n = 1): void {
  for (let i = 0; i < n; i += 1) {
    applyInput(state, 0, frame);
    step(state);
  }
}

describe("an ability loadout", () => {
  it("is off without one", () => {
    expect(match(null).abilities).toBeUndefined();
  });
});

describe("solid props", () => {
  const crate = ARENA_PROP_SOLIDS_MILLI.find((solid) => solid.id === "crates-0")!;
  const barrier = ARENA_PROP_SOLIDS_MILLI.find((solid) => solid.id === "barrier-0")!;

  it("covers the rockets and the dressing props", () => {
    const ids = ARENA_PROP_SOLIDS_MILLI.map((solid) => solid.id);
    for (const id of ["rocket-0", "rocket-1", "crates-0", "island-mid", "island-0", "barrier-0", "beacon-midLow", "flag-0", "console-1"]) expect(ids).toContain(id);
  });

  it("never stands on a lane node, a spawner or a base pad", () => {
    for (const node of Object.values(NODES)) {
      const p = milli(node);
      expect(propBlockedAtMilli(p.x, p.z, p.y, 200, 1600), node.id).toBe(false);
    }
  });

  it("stops a driven agent walking into a crate", () => {
    expect(crate.kind).toBe("cylinder");
    if (crate.kind !== "cylinder") return;
    const state = match();
    quiet(state);
    // West of the crate, walking east (+x) straight at it.
    place(me(state), crate.x - crate.radius - AGENT_RADIUS_MILLI - 600, 0, crate.z);
    drive(state, input({ moveX: 127 }), 30);
    expect(me(state).x).toBeLessThanOrEqual(crate.x - crate.radius - AGENT_RADIUS_MILLI);
  });

  it("glides a driven agent around a crate it meets off-centre, never into it", () => {
    if (crate.kind !== "cylinder") return;
    const state = match();
    quiet(state);
    const reach = crate.radius + AGENT_RADIUS_MILLI;
    // West of the crate and a little north of its centre line, walking east (+x).
    place(me(state), crate.x - reach - 600, 0, crate.z + Math.round(reach * 0.4));
    for (let i = 0; i < 40; i += 1) {
      drive(state, input({ moveX: 127 }));
      const dx = me(state).x - crate.x;
      const dz = me(state).z - crate.z;
      expect(dx * dx + dz * dz, `tick ${i}`).toBeGreaterThanOrEqual(reach * reach);
    }
    // Past the crate's far side, not parked against its face.
    expect(me(state).x).toBeGreaterThan(crate.x);
    expect(me(state).z).toBeGreaterThan(crate.z);
  });

  it("still stops a driven agent walking dead at a crate's centre", () => {
    if (crate.kind !== "cylinder") return;
    const state = match();
    quiet(state);
    place(me(state), crate.x - crate.radius - AGENT_RADIUS_MILLI - 600, 0, crate.z);
    drive(state, input({ moveX: 127 }), 30);
    expect(me(state).z).toBe(crate.z);
    expect(me(state).x).toBeLessThanOrEqual(crate.x - crate.radius - AGENT_RADIUS_MILLI);
  });

  it("lets a jump clear a low barrier", () => {
    expect(barrier.kind).toBe("box");
    if (barrier.kind !== "box") return;
    const state = match();
    quiet(state);
    // South of the barrier (lower z), heading north (+z) across it.
    const startZ = barrier.minZ - AGENT_RADIUS_MILLI - 150;
    place(me(state), (barrier.minX + barrier.maxX) >> 1, 0, startZ);
    drive(state, input({ moveZ: 127 }), 6);
    expect(me(state).z).toBeLessThan(barrier.minZ);
    drive(state, input({ moveZ: 127, buttons: 8 }), 1);
    drive(state, input({ moveZ: 127 }), 25);
    expect(me(state).z).toBeGreaterThan(barrier.maxZ + AGENT_RADIUS_MILLI);
  });
});

describe("abilities", () => {
  it("Fly lifts the agent over the deck's edge and lands it after flyTicks", () => {
    const state = match();
    quiet(state);
    const yard = milli(NODES.mid);
    place(me(state), yard.x, 0, yard.z);
    drive(state, input({ ability: abilityCode("fly") }));
    expect(state.abilities!.teams[0]!.uses.fly).toBe(AB.uses.fly - 1);
    drive(state, input({}), 20);
    expect(me(state).y).toBeGreaterThan(ARENA_SURFACES_MILLI.upperY);
    // Fly north over the gap onto the deck, then let the flight run out.
    drive(state, input({ moveZ: 127 }), AB.flyTicks - 21);
    drive(state, input({}), 40);
    expect(me(state).y).toBe(ARENA_SURFACES_MILLI.upperY);
    expect(state.manual!.teams[0]!.airborne).toBe(false);
  });

  it("Fly pressed in flight lands without spending a use", () => {
    const state = match();
    quiet(state);
    drive(state, input({ ability: abilityCode("fly") }));
    drive(state, input({}), 5);
    drive(state, input({ ability: abilityCode("fly") }));
    expect(state.abilities!.teams[0]!.active.fly).toBe(0);
    expect(state.abilities!.teams[0]!.uses.fly).toBe(AB.uses.fly - 1);
  });

  it("Magnet pulls loose cells within reach up to the carry limit", () => {
    const state = match();
    quiet(state);
    const mid = milli(NODES.mid);
    place(me(state), mid.x - 3500, 0, mid.z);
    state.fuel = [
      { id: 900, node: "mid", state: "loose", carrier: null },
      { id: 901, node: "mid", state: "loose", carrier: null },
      { id: 902, node: "midLow", state: "loose", carrier: null },
    ];
    drive(state, input({ ability: abilityCode("magnet") }));
    expect(me(state).carried).toBe(2);
    expect(state.abilities!.pulled.map((p) => p.cell)).toEqual([900, 901]);
    expect(state.fuel.find((cell) => cell.id === 902)!.state).toBe("loose");
  });

  it("Freeze holds the rival in the aim for freezeTicks, twice a battle", () => {
    const state = match();
    quiet(state);
    const target = rival(state, 0);
    place(me(state), 20000, 0, 10000);
    place(target, 25000, 0, 10000);
    // Aim step 64 faces +x.
    drive(state, input({ aim: 64, ability: abilityCode("freeze") }));
    expect(state.abilities!.used[0]!.target).toEqual({ team: 1, slot: 0 });
    expect(state.abilities!.frozen[3]).toBe(AB.freezeTicks);
    const x = target.x;
    target.commitmentTicks = 0;
    drive(state, input({}), AB.freezeTicks - 2);
    expect(target.x).toBe(x);
    expect(state.abilities!.teams[0]!.uses.freeze).toBe(1);
    // Cooling down: refused, nothing spent.
    drive(state, input({ aim: 64, ability: abilityCode("freeze") }));
    expect(state.abilities!.teams[0]!.uses.freeze).toBe(1);
    drive(state, input({}), AB.cooldownTicks + 5);
    place(target, 25000, 0, 10000);
    drive(state, input({ aim: 64, ability: abilityCode("freeze") }));
    expect(state.abilities!.teams[0]!.uses.freeze).toBe(0);
    drive(state, input({}), AB.freezeTicks + AB.cooldownTicks + 5);
    place(target, 25000, 0, 10000);
    drive(state, input({ aim: 64, ability: abilityCode("freeze") }));
    expect(state.abilities!.used).toEqual([]);
  });

  it("Freeze with no rival in reach spends nothing", () => {
    const state = match();
    quiet(state);
    place(me(state), 20000, 0, 10000);
    drive(state, input({ aim: 192, ability: abilityCode("freeze") }));
    expect(state.abilities!.used[0]!.target).toBeNull();
    expect(state.abilities!.teams[0]!.uses.freeze).toBe(AB.uses.freeze);
  });

  it("refuses an ability the team didn't bring", () => {
    const state = match(["magnet"]);
    quiet(state);
    drive(state, input({ ability: abilityCode("fly") }));
    expect(state.abilities!.teams[0]!.active.fly).toBe(0);
    expect(state.abilities!.used).toEqual([]);
  });

  it("plays whole matches deterministically with abilities pressed, fuel conserved", () => {
    const play = (): string => {
      const state = match();
      for (let tick = 0; tick < 3000 && state.phase !== "finished"; tick += 1) {
        const code = tick % 400 === 10 ? 1 : tick % 400 === 150 ? 2 : tick % 400 === 300 ? 3 : 0;
        applyInput(state, 0, { moveX: (tick * 7) % 255 - 127, moveZ: (tick * 13) % 255 - 127, aim: tick % 256, buttons: tick % 9 === 0 ? 1 : 2, ability: code });
        step(state);
        expect(fuelConserved(state)).toBe(true);
      }
      runMatch(state);
      return JSON.stringify([state.deposited, state.outcome, state.abilities!.teams[0]!.uses]);
    };
    expect(play()).toBe(play());
  });
});

describe("ability events", () => {
  it("reports an ability, and a Freeze's stun isn't a hit", async () => {
    const { diffSnapshots, snapshotMatch } = await import("../src/events");
    const state = match();
    quiet(state);
    place(me(state), 20000, 0, 10000);
    place(rival(state, 0), 25000, 0, 10000);
    const before = snapshotMatch(state);
    drive(state, input({ aim: 64, ability: abilityCode("freeze") }));
    const events = diffSnapshots(before, snapshotMatch(state));
    expect(events.filter((event) => event.kind === "ability")).toEqual([
      { kind: "ability", tick: state.tick, team: 0, slot: 0, ability: "freeze", target: { team: 1, slot: 0 } },
    ]);
    expect(events.some((event) => event.kind === "hit")).toBe(false);
  });
});


describe("railing body clearance", () => {
  it("keeps the driven body 600 mm from the deck back rail", () => {
    const state = match(); quiet(state);
    place(me(state), 20000, 3200, 22000);
    for (let i = 0; i < 40; i += 1) {
      drive(state, input({ moveZ: 127 }));
      expect(me(state).z).toBeLessThanOrEqual(22900);
    }
    expect(me(state).z).toBeGreaterThan(22500);
  });
  it("can return inward from a crowded rim", () => {
    const state = match(); quiet(state);
    place(me(state), 20000, 3200, 23450);
    drive(state, input({ moveZ: -127 }), 6);
    expect(me(state).z).toBeLessThan(22900);
  });
  it("still falls through the open deck front", () => {
    const state = match(); quiet(state);
    place(me(state), 20000, 3200, 22000);
    for (let i = 0; i < 60 && me(state).recoveryTicks === 0; i += 1)
      drive(state, input({ moveZ: -127 }));
    expect(me(state).recoveryTicks).toBeGreaterThan(0);
    expect(me(state).node).toBe("midLow");
  });
  it("climbs both ramps to the deck and walks back down (the clearance never blocks a slope)", () => {
    for (const ramp of ARENA_SURFACES_MILLI.ramps) {
      const state = match();
      quiet(state);
      const run = Math.hypot(ramp.toX - ramp.fromX, ramp.toZ - ramp.fromZ);
      const ux = (ramp.toX - ramp.fromX) / run;
      const uz = (ramp.toZ - ramp.fromZ) / run;
      // A metre before the ramp's foot, on its centre line, heading up it.
      place(me(state), Math.round(ramp.fromX - ux * 1000), ramp.fromY, Math.round(ramp.fromZ - uz * 1000));
      const up = input({ moveX: Math.round(ux * 127), moveZ: Math.round(uz * 127) });
      drive(state, up, 150);
      expect(me(state).y, ramp.id).toBe(ARENA_SURFACES_MILLI.upperY);
      // Down again, the way it came.
      drive(state, input({ moveX: -Math.round(ux * 127), moveZ: -Math.round(uz * 127) }), 150);
      expect(me(state).y, `${ramp.id} down`).toBe(ARENA_SURFACES_MILLI.groundY);
    }
  });

  it("flies across a deck end railing", () => {
    const state = match(); quiet(state);
    place(me(state), 20000, 3200, 22000);
    drive(state, input({ ability: abilityCode("fly") }));
    drive(state, input({}), 20);
    drive(state, input({ moveX: 127 }), 40);
    expect(me(state).x).toBeGreaterThan(26000);
  });
});
