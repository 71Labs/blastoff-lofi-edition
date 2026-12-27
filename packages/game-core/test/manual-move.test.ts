/**
 * Manual control movement: free movement for the agent a
 * player drives, on the integer surfaces, with falls, jumps, auto pickup and deposit, the
 * switch and the AI's rejoin walk, autopilot, and full matches driven by the scripted bot.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { milli, NODES, type NodeId } from "../src/arena";
import { strategyForRoles } from "../src/crews";
import { diffSnapshots, snapshotMatch } from "../src/events";
import { BUTTON, type ManualInput } from "../src/input";
import { kitRecoveryTicks, kitSpeedMilli, kitsForRoles, type KitRole } from "../src/kits";
import { ARENA_SURFACES_MILLI, insideGapMilli, isVoidMilli, walkableHeightMilli } from "../src/layout";
import {
  controlledAgent,
  isqrt,
  isqrtCeil,
  maxManualStepMilli,
  rejoinNode,
  scriptedManualInput,
  stickToward,
  stickVelocity,
  zoneNode,
} from "../src/manual";
import { applyInput, createMatch, runMatch, step, type AgentState, type MatchState, type TeamId } from "../src/match";
import { mulberry32 } from "../src/prng";
import { RULES } from "../src/rules";
import { fuelConserved } from "./selfplay";

const A: [KitRole, KitRole, KitRole] = ["Collector", "Defender", "Disruptor"];
const B: [KitRole, KitRole, KitRole] = ["Runner", "Support", "Disruptor"];
const IDLE: ManualInput = { moveX: 0, moveZ: 0, aim: 64, buttons: 0 };
const M = RULES.manual;

/** A kitted match with team 0 manual (slot 0 by default). */
function manualMatch(seed = 7, slot: 0 | 1 | 2 = 0, kitted = true): MatchState {
  return createMatch({
    seed,
    strategies: kitted ? [strategyForRoles([...A]), strategyForRoles([...B])] : undefined,
    kits: kitted ? [kitsForRoles(A), kitsForRoles(B)] : undefined,
    manual: { teams: [{ slot }, null] },
  });
}

const me = (state: MatchState, team: TeamId = 0): AgentState => controlledAgent(state, team)!;
const agentAt = (state: MatchState, team: TeamId, slot: number): AgentState =>
  state.agents.find((agent) => agent.team === team && agent.slot === slot)!;

/** Puts an agent at (x, y, z) mm on its zone node, as if it had walked there. */
function place(agent: AgentState, x: number, y: number, z: number): void {
  agent.x = x;
  agent.y = y;
  agent.z = z;
  agent.node = zoneNode(x, y, z);
  agent.path = [agent.node];
  agent.goal = agent.node;
  agent.pathCursor = 0;
}

/** Steps with `input` (a frame or a function of the state) for `count` ticks. */
function drive(state: MatchState, input: ManualInput | ((state: MatchState) => ManualInput), count: number, team: TeamId = 0): void {
  for (let i = 0; i < count && state.phase !== "finished"; i += 1) {
    applyInput(state, team, typeof input === "function" ? input(state) : input);
    step(state);
  }
}

/** Keeps the rivals away from the test agent: team 1 frozen in a long stun. */
function freezeRivals(state: MatchState): void {
  for (const agent of state.agents) if (agent.team === 1) agent.stunTicks = 100_000;
}

const pos = (agent: AgentState): [number, number, number] => [agent.x, agent.y, agent.z];
const nodePos = (id: NodeId): [number, number, number] => {
  const p = milli(NODES[id]);
  return [p.x, p.y, p.z];
};

describe("integer helpers", () => {
  it("takes exact integer square roots", () => {
    for (const n of [0, 1, 2, 3, 4, 15, 16, 17, 32258, 99_999_999, 2 ** 52 + 12345]) {
      const root = isqrt(n);
      expect(root * root).toBeLessThanOrEqual(n);
      expect((root + 1) * (root + 1)).toBeGreaterThan(n);
      expect(isqrtCeil(n)).toBe(root * root === n ? root : root + 1);
    }
  });

  it("scales the stick by the pace and keeps diagonals at the pace", () => {
    expect(stickVelocity(127, 0, 280)).toEqual([280, 0]);
    expect(stickVelocity(-127, 0, 280)).toEqual([-280, 0]);
    expect(stickVelocity(0, 64, 280)).toEqual([0, 141]);
    expect(stickVelocity(0, 0, 280)).toEqual([0, 0]);
    for (const [x, z] of [[127, 127], [-127, 90], [50, -127], [127, -1]] as const) {
      const [vx, vz] = stickVelocity(x, z, 504);
      expect(vx * vx + vz * vz).toBeLessThanOrEqual(505 * 505);
      expect(vx * vx + vz * vz).toBeGreaterThan(495 * 495);
    }
    expect(stickToward(3000, -4000)).toEqual([76, -102]);
  });

  it("never uses float trig in manual.ts", () => {
    const source = readFileSync(new URL("../src/manual.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/Math\.(sin|cos|tan|atan2?|hypot|pow|exp|log)\b/);
  });
});

describe("manual movement", () => {
  it("runs at the kit's speed on flat ground, faster sprinting and dashing, and takes its zone node", () => {
    const state = manualMatch();
    freezeRivals(state);
    const agent = me(state);
    const speed = kitSpeedMilli(RULES, agent.kit);
    expect(speed).toBe(280);
    expect(pos(agent)).toEqual(nodePos("aBase"));
    drive(state, { ...IDLE, moveX: 127 }, 5);
    expect(pos(agent)).toEqual([4000 + 5 * speed, 0, 14000]);
    expect([agent.node, agent.goal, agent.path]).toEqual(["aBase", "aBase", ["aBase"]]);
    drive(state, { ...IDLE, moveX: 127, buttons: BUTTON.sprint }, 5);
    expect(agent.x).toBe(4000 + 5 * speed + 5 * 378);
    // Past halfway to the pocket the zone node is the pocket.
    expect(agent.node).toBe("aPocket");
    expect(state.manual!.teams[0]!.aim).toBe(64);
    // A dash: 6 ticks at 1800‰ (504 mm), then 90 ticks of cooldown before the next.
    const before = agent.z;
    drive(state, { ...IDLE, moveZ: -127, aim: 128, buttons: BUTTON.dash }, 1);
    drive(state, { ...IDLE, moveZ: -127, aim: 128 }, 5);
    expect(before - agent.z).toBe(6 * 504);
    expect(state.manual!.teams[0]!.aim).toBe(128);
    drive(state, { ...IDLE, moveZ: 127, buttons: BUTTON.dash }, 1);
    expect(agent.z).toBe(before - 6 * 504 + speed);
    // The cooldown runs once the dash is over: 90 now, ready again 90 ticks later.
    expect(state.manual!.teams[0]!.dashCooldown).toBe(90);
    drive(state, IDLE, 89);
    const z = agent.z;
    drive(state, { ...IDLE, buttons: BUTTON.dash }, 1); // stick centred: along the aim (step 64, +X)
    expect(agent.z).toBe(z);
    expect(state.manual!.teams[0]!.dashTicks).toBe(6);
  });

  it("stops short of the outer bounds and slides along them", () => {
    const state = manualMatch();
    freezeRivals(state);
    const agent = me(state);
    const [left, top] = [500 + M.edgeClearanceMilli, 3500 + M.edgeClearanceMilli];
    place(agent, 3000, 0, 7000);
    drive(state, { ...IDLE, moveX: -127, moveZ: -127 }, 60);
    // The last whole step that keeps the clearance: closer than a stride, never past it.
    expect(agent.x).toBeGreaterThanOrEqual(left);
    expect(agent.x).toBeLessThan(left + 200);
    expect(agent.z).toBeGreaterThanOrEqual(top);
    expect(agent.z).toBeLessThan(top + 200);
    // Sliding along the edge still moves the free axis.
    const [x, z] = [agent.x, agent.z];
    drive(state, { ...IDLE, moveX: 127, moveZ: -127 }, 3);
    expect(agent.z).toBe(z);
    expect(agent.x).toBeGreaterThan(x + 3 * 190);
  });

  it("climbs a ramp onto the deck, stays on the surface and walks the deck", () => {
    const state = manualMatch();
    freezeRivals(state);
    const agent = me(state);
    place(agent, ...nodePos("aPocket"));
    const [mx, mz] = stickToward(4000, 8000);
    let lastY = agent.y;
    for (let i = 0; i < 40; i += 1) {
      drive(state, { ...IDLE, moveX: mx, moveZ: mz }, 1);
      expect(walkableHeightMilli(agent.x, agent.z, agent.y)).toBe(agent.y);
      expect(agent.y - lastY).toBeGreaterThanOrEqual(0);
      expect(agent.y - lastY).toBeLessThanOrEqual(200);
      lastY = agent.y;
      if (agent.z >= 22000) break;
    }
    expect(agent.y).toBe(3200);
    expect(agent.node).toBe("aUpper");
    expect(state.manual!.teams[0]!.airborne).toBe(false);
    // Along the deck to midHigh and past it, on the upper level throughout.
    drive(state, { ...IDLE, moveX: 127 }, 25);
    expect(agent.y).toBe(3200);
    expect(agent.x).toBeGreaterThan(20000);
    expect(agent.node).toBe("midHigh");
    // The deck's back edge holds it, a clearance short of the bound.
    drive(state, { ...IDLE, moveZ: 127 }, 10);
    expect(agent.y).toBe(3200);
    expect(agent.z).toBeGreaterThan(22500);
    expect(agent.z).toBeLessThanOrEqual(23500 - M.edgeClearanceMilli);
  });

  it("walks down a ramp and steps off its side onto the yard with a short drop", () => {
    const state = manualMatch();
    freezeRivals(state);
    const agent = me(state);
    place(agent, ...nodePos("aUpper"));
    const [mx, mz] = stickToward(-4000, -8000);
    drive(state, { ...IDLE, moveX: mx, moveZ: mz }, 20);
    expect(agent.y).toBe(walkableHeightMilli(agent.x, agent.z, agent.y));
    // Over the yard part of the ramp (z < 16.5 m), step off its side: a fall of under a metre onto the yard.
    place(agent, 10500, walkableHeightMilli(10500, 15500, 600)!, 15500);
    let edgeY = -1;
    for (let i = 0; i < 10 && edgeY < 0; i += 1) {
      const y = agent.y;
      drive(state, { ...IDLE, moveX: -127 }, 1);
      if (state.manual!.teams[0]!.airborne) edgeY = y;
    }
    expect(edgeY).toBeGreaterThan(200); // a drop deeper than a step: it falls
    drive(state, IDLE, 15);
    expect(state.manual!.teams[0]!.airborne).toBe(false);
    expect(agent.y).toBe(0);
    expect(agent.recoveryTicks).toBe(0);
  });

  it("slides along a ramp's side from the yard, never up onto it", () => {
    const state = manualMatch();
    freezeRivals(state);
    const agent = me(state);
    place(agent, 12500, 0, 16000);
    drive(state, { ...IDLE, moveX: -127 }, 10);
    expect(agent.y).toBe(0);
    expect(agent.x).toBeGreaterThan(12500 - 10 * 100);
    expect(agent.z).toBeLessThan(16000);
    // Pushing diagonally towards the high end slides the other way.
    place(agent, 12500, 0, 16000);
    drive(state, { ...IDLE, moveX: -127, moveZ: 127 }, 4);
    expect(agent.y).toBe(0);
    expect(agent.z).toBeGreaterThan(16000);
  });

  it("jumps in an integer arc and lands back on the ground", () => {
    const state = manualMatch();
    freezeRivals(state);
    const agent = me(state);
    const heights: number[] = [];
    drive(state, { ...IDLE, buttons: BUTTON.jump }, 1);
    heights.push(agent.y);
    while (state.manual!.teams[0]!.airborne && heights.length < 40) {
      drive(state, { ...IDLE, buttons: BUTTON.jump }, 1); // held jump never double-jumps
      heights.push(agent.y);
    }
    // Move, then gravity: 210, 392, 546, ... peaking at 896 mm; down at 210 mm a tick at most.
    expect(heights.slice(0, 4)).toEqual([210, 392, 546, 672]);
    expect(Math.max(...heights)).toBe(896);
    expect(heights.at(-1)).toBe(0);
    expect(heights.length).toBe(16);
    for (let i = 1; i < heights.length; i += 1) expect(Math.abs(heights[i]! - heights[i - 1]!)).toBeLessThanOrEqual(M.jumpVelocityMilli);
    // Autopilot mid-jump: the jump still finishes under gravity.
    drive(state, { ...IDLE, buttons: BUTTON.jump }, 3);
    expect(state.manual!.teams[0]!.airborne).toBe(true);
    for (let i = 0; i < 20; i += 1) step(state);
    expect(state.manual!.teams[0]!.airborne).toBe(false);
    expect(agent.y).toBe(0);
  });

  it("falls off the deck front into the gap: a knockdown at the fall landing that drops its cells", () => {
    const state = manualMatch();
    freezeRivals(state);
    const agent = me(state);
    place(agent, ...nodePos("midHigh"));
    drive(state, IDLE, 1);
    expect(agent.carried).toBe(1); // the deck's cell, picked up on the spot
    const cell = state.fuel.find((item) => item.carrier?.team === 0 && item.carrier.slot === agent.slot)!;
    let snapshot = snapshotMatch(state);
    let fell = -1;
    const knockdowns = [];
    for (let i = 0; i < 60 && fell < 0; i += 1) {
      const before = pos(agent);
      drive(state, { ...IDLE, moveZ: -127 }, 1);
      const next = snapshotMatch(state);
      knockdowns.push(...diffSnapshots(snapshot, next).filter((event) => event.kind === "knockdown"));
      snapshot = next;
      if (agent.recoveryTicks > 0) fell = state.tick;
      else expect(Math.hypot(agent.x - before[0], agent.y - before[1], agent.z - before[2])).toBeLessThan(2 * RULES.speedMilli);
    }
    expect(fell).toBeGreaterThan(0);
    expect(pos(agent)).toEqual(nodePos("midLow"));
    expect([agent.node, agent.goal, agent.path]).toEqual(["midLow", "midLow", ["midLow"]]);
    expect(agent.recoveryTicks).toBe(kitRecoveryTicks(RULES, agent.kit));
    expect(agent.carried).toBe(0);
    expect(cell.state).toBe("loose");
    expect(cell.node).toBe("midLow");
    expect(state.manual!.teams[0]!.airborne).toBe(false);
    expect(state.events.some((event) => event.text === "Fell into the gap")).toBe(true);
    expect(knockdowns).toHaveLength(1);
    expect(knockdowns[0]).toMatchObject({ kind: "knockdown", team: 0, slot: 0, from: "midHigh", to: "midLow", by: null });
    // Knocked down: no steering until it recovers.
    const at = pos(agent);
    drive(state, { ...IDLE, moveX: 127 }, agent.recoveryTicks);
    expect(pos(agent)).toEqual(at);
    drive(state, { ...IDLE, moveX: 127 }, 1);
    expect(agent.x).toBeGreaterThan(at[0]);
  });

  it("stops at the yard's railed edge over the gap instead of falling into it", () => {
    for (const x of [20000, 12000, 29000]) {
      const state = manualMatch();
      freezeRivals(state);
      const agent = me(state);
      place(agent, x, 0, 15500);
      drive(state, { ...IDLE, moveZ: 127 }, 30);
      // It may stand on a ramp's foot beside the edge, but it never drops into the pit.
      expect(agent.y).toBeGreaterThanOrEqual(0);
      expect(agent.recoveryTicks, `x=${x} at ${agent.x},${agent.y},${agent.z}`).toBe(0);
      expect(insideGapMilli(agent.x, agent.z)).toBe(false);
      expect(agent.z).toBeLessThanOrEqual(ARENA_SURFACES_MILLI.gap.minZ);
    }
  });

  it("can't walk through the perimeter railings, and jumping doesn't carry it over them", () => {
    const state = manualMatch();
    freezeRivals(state);
    const agent = me(state);
    place(agent, 4000, 0, 14000);
    drive(state, { ...IDLE, moveX: -127 }, 60);
    drive(state, { ...IDLE, moveX: -127, buttons: BUTTON.jump }, 2);
    drive(state, { ...IDLE, moveX: -127 }, 30);
    expect(agent.recoveryTicks).toBe(0);
    expect(isVoidMilli(agent.x, agent.z)).toBe(false);
  });

  it("is frozen by a stun but still lands a jump", () => {
    const state = manualMatch();
    freezeRivals(state);
    const agent = me(state);
    drive(state, { ...IDLE, moveX: 127, buttons: BUTTON.jump }, 2);
    agent.stunTicks = 20;
    const x = agent.x;
    drive(state, { ...IDLE, moveX: 127 }, 20);
    expect(agent.x).toBe(x);
    expect(agent.y).toBe(0);
    expect(state.manual!.teams[0]!.airborne).toBe(false);
    drive(state, { ...IDLE, moveX: 127 }, 1);
    expect(agent.x).toBe(x + 280);
  });
});

describe("pickup and deposit", () => {
  it("picks up the nearest loose cell within reach whatever the role, up to the carry limit, and banks near the base", () => {
    const state = manualMatch(7, 2); // the Disruptor: never picks up under the AI
    freezeRivals(state);
    const agent = me(state);
    expect(agent.role).toBe("disrupt");
    const mid = milli(NODES.mid);
    place(agent, mid.x - 1000, 0, mid.z); // just out of reach
    drive(state, IDLE, 1);
    expect(agent.carried).toBe(0);
    drive(state, { ...IDLE, moveX: 127 }, 1); // 720 mm away: in reach
    expect(agent.carried).toBe(1);
    // The Disruptor's kit carries one: the next cell stays put.
    place(agent, ...nodePos("midLow"));
    drive(state, IDLE, 2);
    expect(agent.carried).toBe(1);
    // Home: banks within 1.5 m of the base node, standing or moving.
    const base = milli(NODES.aBase);
    place(agent, base.x + 1400, 0, base.z);
    const deposited = state.deposited[0];
    drive(state, IDLE, 29);
    expect(agent.depositTicks).toBe(29);
    drive(state, IDLE, 1);
    expect(state.deposited[0]).toBe(deposited + 1);
    expect(agent.carried).toBe(0);
    expect(state.events.at(-1)?.text).toMatch(/^Deposited fuel/);
    // Outside the radius the timer resets.
    place(agent, ...nodePos("midLow"));
    drive(state, IDLE, 1);
    expect(agent.carried).toBe(1);
    place(agent, base.x + 1600, 0, base.z);
    drive(state, IDLE, 40);
    expect(agent.depositTicks).toBe(0);
    expect(agent.carried).toBe(1);
  });
});

describe("switch and rejoin", () => {
  it("hands the agent back to the AI, which walks to the nearest node it can reach without crossing the void", () => {
    const state = manualMatch();
    freezeRivals(state);
    const agent = me(state);
    // The wing corner: the pocket is nearer, but the straight walk there crosses the gap.
    place(agent, 8000, 0, 20000);
    drive(state, IDLE, 1);
    expect(agent.node).toBe("aPocket");
    expect(state.manual!.teams[0]!.rejoin[0]).toBe("aBase");
    drive(state, { ...IDLE, buttons: BUTTON.switch }, 1);
    expect(state.manual!.teams[0]!.slot).toBe(1);
    expect(state.manual!.teams[0]!.switchCooldown).toBe(M.switchCooldownTicks);
    let arrived = -1;
    for (let i = 0; i < 60; i += 1) {
      drive(state, IDLE, 1);
      expect(isVoidMilli(agent.x, agent.z)).toBe(false);
      expect(walkableHeightMilli(agent.x, agent.z, agent.y)).toBe(agent.y);
      if (arrived < 0 && state.manual!.teams[0]!.rejoin[0] === null) arrived = i;
    }
    expect(arrived).toBeGreaterThan(0);
    // Then it plays its plan again: off the base, on a path.
    expect(agent.goal).not.toBe("aBase");
    expect(agent.path.length).toBeGreaterThan(1);
  });

  it("rejoins along the deck from the upper level and along a ramp from its middle", () => {
    expect(rejoinNode(17000, 3200, 21000)).toBe("aUpper");
    expect(rejoinNode(20500, 3200, 23000)).toBe("midHigh");
    expect(rejoinNode(12500, 2000, 19000)).toBe("aUpper");
    expect(rejoinNode(11000, 800, 16000)).toBe("aPocket");
    expect(rejoinNode(8000, 0, 20000)).toBe("aBase");
    expect(rejoinNode(...nodePos("mid"))).toBeNull();
  });

  it("switches only once the cooldown is over, to the next slot that isn't knocked down, never mid-air", () => {
    const state = manualMatch();
    freezeRivals(state);
    const body = state.manual!.teams[0]!;
    drive(state, { ...IDLE, buttons: BUTTON.switch }, 1);
    expect(body.slot).toBe(1);
    drive(state, { ...IDLE, buttons: BUTTON.switch }, M.switchCooldownTicks - 1);
    expect(body.slot).toBe(1);
    agentAt(state, 0, 2).recoveryTicks = 50;
    drive(state, { ...IDLE, buttons: BUTTON.switch }, 1);
    expect(body.slot).toBe(0); // slot 2 is down: on to slot 0
    drive(state, IDLE, M.switchCooldownTicks);
    drive(state, { ...IDLE, buttons: BUTTON.jump }, 1);
    drive(state, { ...IDLE, buttons: BUTTON.switch }, 1);
    expect(body.slot).toBe(0);
    expect(body.airborne).toBe(true);
  });

  it("plays a slot with no input on autopilot: it rejoins, then follows its plan", () => {
    const state = manualMatch();
    const agent = me(state);
    drive(state, { ...IDLE, moveX: 127, moveZ: 60 }, 20);
    expect(state.manual!.teams[0]!.rejoin[0]).not.toBeNull();
    const target = state.manual!.teams[0]!.rejoin[0]!;
    for (let i = 0; i < 30 && state.manual!.teams[0]!.rejoin[0] !== null; i += 1) step(state);
    expect(state.manual!.teams[0]!.rejoin[0]).toBeNull();
    expect(state.manual!.teams[0]!.slot).toBe(0);
    for (let i = 0; i < 200; i += 1) step(state);
    expect(agent.node === target && agent.path.length === 1 && agent.goal === target).toBe(false);
    // Taking the controls back at any time.
    const x = agent.x;
    drive(state, { ...IDLE, moveX: -127 }, 1);
    expect(agent.path).toEqual([agent.node]);
    expect(agent.x).toBeLessThan(x + 1);
  });

  it("takes a null input as autopilot, and keeps no input past its step", () => {
    const state = manualMatch();
    const agent = me(state);
    const body = state.manual!.teams[0]!;
    // null: accepted for a manual team, refused for an AI team or a finished match.
    expect(applyInput(state, 0, { ...IDLE, moveX: 127 })).toBe(true);
    expect(applyInput(state, 0, null)).toBe(true);
    expect(body.input).toBeNull();
    expect(applyInput(state, 1, null)).toBe(false);
    expect(applyInput(createMatch(), 0, null)).toBe(false);
    // One step per input: the next step without one is autopilot (the AI moves it off its pad).
    applyInput(state, 0, { ...IDLE, moveZ: -127 });
    step(state);
    expect(body.input).toBeNull();
    expect(agent.path).toEqual([agent.node]);
    const z = agent.z;
    for (let i = 0; i < 40; i += 1) {
      expect(applyInput(state, 0, null)).toBe(true);
      step(state);
    }
    expect(agent.z).not.toBe(z - 40 * 280);
    expect(body.rejoin[0]).toBeNull();
    expect(agent.path.length).toBeGreaterThan(1);
    // A null frame and no applyInput at all play the same match.
    const a = manualMatch(11);
    const b = manualMatch(11);
    for (let i = 0; i < 600; i += 1) {
      const input = i % 200 < 100 ? scriptedManualInput(a, 0) : null;
      applyInput(a, 0, input);
      if (input) applyInput(b, 0, input);
      step(a);
      step(b);
    }
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    runMatch(a);
    expect(applyInput(a, 0, null)).toBe(false);
  });

  it("never walks a handed-back agent across the void (random play with switches, every tick)", () => {
    for (const seed of [3, 11]) {
      const state = manualMatch(seed);
      const rand = mulberry32(seed);
      let input = IDLE;
      while (state.phase !== "finished") {
        if (rand() < 0.08) {
          const buttons = (rand() < 0.3 ? BUTTON.sprint : 0) | (rand() < 0.2 ? BUTTON.switch : 0) | (rand() < 0.1 ? BUTTON.jump : 0);
          input = { moveX: Math.floor(rand() * 255) - 127, moveZ: Math.floor(rand() * 255) - 127, aim: Math.floor(rand() * 256), buttons };
        }
        const body = state.manual!.teams[0]!;
        drive(state, rand() < 0.1 ? scriptedManualInput(state, 0) : input, 1);
        for (const agent of state.agents) {
          if (agent.team !== 0 || agent.slot === body.slot) continue;
          // Within a few cm: the AI's straight 3D lines round a little differently from a ramp's surface.
          const h = walkableHeightMilli(agent.x, agent.z, agent.y);
          expect(h !== null && Math.abs(h - agent.y) <= 30, `slot ${agent.slot} at tick ${state.tick}: y ${agent.y}, surface ${h}`).toBe(true);
        }
      }
      expect(fuelConserved(state)).toBe(true);
    }
  });
});

/* ------------------------------------------------------------- whole matches */

/** Plays a whole match with the scripted bot on team 0 and returns the inputs it sent. */
function botMatch(seed: number, options: { sprint?: boolean } = {}): { state: MatchState; frames: ManualInput[] } {
  const state = manualMatch(seed);
  const frames: ManualInput[] = [];
  const limit = 3305;
  while (state.phase !== "finished" && state.tick < limit) {
    const input = scriptedManualInput(state, 0, options);
    frames.push(input);
    applyInput(state, 0, input);
    step(state);
  }
  return { state, frames };
}

/** Plays the same frames again: frame i before the step at tick i. */
function replay(seed: number, frames: readonly ManualInput[]): MatchState {
  const state = manualMatch(seed);
  for (const frame of frames) {
    applyInput(state, 0, frame);
    step(state);
  }
  return state;
}

describe("whole matches", () => {
  it("the scripted bot collects and banks cells for its team", () => {
    const { state } = botMatch(7, { sprint: true });
    expect(state.phase).toBe("finished");
    const agent = me(state);
    expect(state.deposited[0]).toBeGreaterThan(3);
    expect(fuelConserved(state)).toBe(true);
    expect(agent.slot).toBe(0);
  });

  it("is deterministic: the same seed and inputs give the same match", () => {
    for (const seed of [7, 1234]) {
      const first = botMatch(seed);
      const second = botMatch(seed);
      expect(JSON.stringify(second.state)).toBe(JSON.stringify(first.state));
      expect(JSON.stringify(replay(seed, first.frames))).toBe(JSON.stringify(first.state));
    }
  });

  it("keeps every tick's move under 2 × speedMilli (the web loop's teleport) outside knockdowns", () => {
    const fastest = maxManualStepMilli(RULES);
    expect(fastest).toBe(504);
    expect(fastest * fastest + M.jumpVelocityMilli * M.jumpVelocityMilli).toBeLessThan((2 * RULES.speedMilli) ** 2);
    const limit2 = (2 * RULES.speedMilli) ** 2;
    for (const [seed, kitted] of [[5, true], [6, false], [8, true]] as const) {
      // Team 0 plays the fastest kits (Runner, Support) on manual: dash, sprint, jump at random.
      const state = createMatch({
        seed,
        strategies: kitted ? [strategyForRoles(["Runner", "Support", "Disruptor"]), strategyForRoles([...A])] : undefined,
        kits: kitted ? [kitsForRoles(["Runner", "Support", "Disruptor"]), kitsForRoles(A)] : undefined,
        manual: { teams: [{ slot: 0 }, { slot: 1 }] },
      });
      const rand = mulberry32(seed);
      const inputs: [ManualInput, ManualInput] = [IDLE, IDLE];
      let biggest = 0;
      while (state.phase !== "finished") {
        for (const team of [0, 1] as const) {
          if (rand() < 0.1) {
            let buttons = rand() < 0.5 ? BUTTON.sprint : 0;
            if (rand() < 0.3) buttons |= BUTTON.dash;
            if (rand() < 0.3) buttons |= BUTTON.jump;
            if (rand() < 0.05) buttons |= BUTTON.switch;
            inputs[team] = { moveX: Math.floor(rand() * 255) - 127, moveZ: Math.floor(rand() * 255) - 127, aim: Math.floor(rand() * 256), buttons };
          }
          const input = rand() < 0.15 ? scriptedManualInput(state, team, { sprint: true }) : { ...inputs[team], buttons: inputs[team].buttons | (rand() < 0.1 ? BUTTON.dash : 0) };
          applyInput(state, team, input);
        }
        const before = state.agents.map((agent) => [agent.x, agent.y, agent.z, agent.recoveryTicks] as const);
        step(state);
        for (const [i, agent] of state.agents.entries()) {
          const [x, y, z, recovery] = before[i]!;
          if (agent.recoveryTicks > recovery) continue; // a knockdown lands in one tick by design
          const moved = (agent.x - x) ** 2 + (agent.y - y) ** 2 + (agent.z - z) ** 2;
          biggest = Math.max(biggest, moved);
          expect(moved, `team ${agent.team} slot ${agent.slot} at tick ${state.tick}`).toBeLessThan(limit2);
          for (const value of [agent.x, agent.y, agent.z]) expect(Number.isInteger(value)).toBe(true);
        }
      }
      expect(fuelConserved(state)).toBe(true);
      expect(biggest).toBeGreaterThan(400 * 400);
    }
  });
});
