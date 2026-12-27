/**
 * Manual control combat: the aimed pulse (integer cone,
 * range, height, cooldown, the blocking chain), how AI pulses reach a player-driven agent,
 * orders carried in the input's buttons, the pose and event views of shots, and whole
 * matches with a scripted shooter.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { milli, NODES } from "../src/arena";
import { strategyForRoles } from "../src/crews";
import { diffSnapshots, snapshotMatch, type MatchEvent } from "../src/events";
import { AIM_VECTORS, BUTTON, withOrder, type ManualInput } from "../src/input";
import { kitPulseCooldownTicks, kitsForRoles, type KitRole } from "../src/kits";
import { AIM_MAX_DY_MILLI, aimedPulseCooldownTicks, controlledAgent, inAimCone, scriptedManualInput, zoneNode } from "../src/manual";
import {
  applyInput,
  createMatch,
  issueCommand,
  step,
  type AgentState,
  type MatchState,
  type TeamId,
} from "../src/match";
import { agentAbilities, agentPose } from "./pose";
import { RULES } from "../src/rules";
import { fuelConserved } from "./selfplay";
import type { CommandKind } from "../src/strategy";

const A: [KitRole, KitRole, KitRole] = ["Collector", "Defender", "Disruptor"];
const B: [KitRole, KitRole, KitRole] = ["Runner", "Support", "Disruptor"];
const IDLE: ManualInput = { moveX: 0, moveZ: 0, aim: 64, buttons: 0 };
const M = RULES.manual;
const FROZEN = 100_000;

/** A kitted match, team 0 manual on `slot`. */
function arena(options: { seed?: number; slot?: 0 | 1 | 2; kits?: [KitRole[], KitRole[]]; both?: boolean } = {}): MatchState {
  const [a, b] = (options.kits ?? [A, A]) as [[KitRole, KitRole, KitRole], [KitRole, KitRole, KitRole]];
  return createMatch({
    seed: options.seed ?? 7,
    strategies: [strategyForRoles([...a]), strategyForRoles([...b])],
    kits: [kitsForRoles(a), kitsForRoles(b)],
    manual: { teams: [{ slot: options.slot ?? 0 }, options.both ? { slot: 0 } : null] },
  });
}

const me = (state: MatchState, team: TeamId = 0): AgentState => controlledAgent(state, team)!;
const agentAt = (state: MatchState, team: TeamId, slot: number): AgentState =>
  state.agents.find((agent) => agent.team === team && agent.slot === slot)!;

/** Puts an agent at (x, y, z) mm on its zone node, standing (as if it had walked there). */
function place(agent: AgentState, x: number, y: number, z: number): void {
  agent.x = x;
  agent.y = y;
  agent.z = z;
  agent.node = zoneNode(x, y, z);
  agent.path = [agent.node];
  agent.goal = agent.node;
  agent.pathCursor = 0;
}

/** Everyone but the listed agents is stunned for the whole test (stunned agents can still be pulsed). */
function freezeExcept(state: MatchState, ...keep: AgentState[]): void {
  for (const agent of state.agents) if (!keep.includes(agent)) agent.stunTicks = FROZEN;
}

/** Hands `agent` one loose cell, as a pickup would. */
function giveCell(state: MatchState, agent: AgentState): void {
  const cell = state.fuel.find((item) => item.state === "loose")!;
  cell.state = "carried";
  cell.carrier = { team: agent.team, slot: agent.slot };
  agent.carried += 1;
}

const fire = (aim: number, extra = 0): ManualInput => ({ moveX: 0, moveZ: 0, aim, buttons: BUTTON.fire | extra });

/** The pocket in front of team 0's base, on the yard: where the shooter stands. */
const POCKET = milli(NODES.aPocket);

/**
 * One aimed shot from team 0's pocket along `aim` at team 1's slot 0, placed at
 * pocket + (dx, dy, dz) mm. Everyone else is frozen and far away (team 1 at its base).
 */
function shootAt(dx: number, dy: number, dz: number, aim: number): { state: MatchState; target: AgentState } {
  const state = arena();
  const shooter = me(state);
  const target = agentAt(state, 1, 0);
  place(shooter, POCKET.x, POCKET.y, POCKET.z);
  place(target, POCKET.x + dx, POCKET.y + dy, POCKET.z + dz);
  freezeExcept(state, shooter);
  applyInput(state, 0, fire(aim));
  step(state);
  return { state, target };
}

const hitSomeone = (state: MatchState): boolean => state.shots!.length === 1 && state.shots![0]!.hit !== null;

describe("the aim cone (integers only)", () => {
  it("includes both edges and nothing past them, on every aim step", () => {
    for (let aim = 0; aim < 256; aim += 1) {
      for (const [inside, outside] of [
        [aim + M.pulseConeSteps, aim + M.pulseConeSteps + 1],
        [aim - M.pulseConeSteps, aim - M.pulseConeSteps - 1],
      ] as const) {
        const [ix, iz] = AIM_VECTORS[(inside + 256) % 256]!;
        const [ox, oz] = AIM_VECTORS[(outside + 256) % 256]!;
        expect(inAimCone(aim, M.pulseConeSteps, ix, iz), `aim ${aim} edge ${inside}`).toBe(true);
        expect(inAimCone(aim, M.pulseConeSteps, ox, oz), `aim ${aim} past ${outside}`).toBe(false);
      }
      const [ax, az] = AIM_VECTORS[aim]!;
      expect(inAimCone(aim, M.pulseConeSteps, ax * 3, az * 3)).toBe(true);
      // Straight behind is never inside (the cross products alone can't tell the opposite cone).
      expect(inAimCone(aim, M.pulseConeSteps, -ax, -az)).toBe(false);
      expect(inAimCone(aim, 0, ax, az)).toBe(true);
    }
    expect(inAimCone(0, M.pulseConeSteps, 0, 0)).toBe(true);
  });

  it("keeps float trig out of the sim modules", () => {
    for (const file of ["../src/manual.ts", "../src/match.ts"]) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(source, file).not.toMatch(/Math\.(sin|cos|tan|atan2?|hypot|pow|exp|log)\b/);
    }
  });
});

describe("the aimed pulse", () => {
  it("hits a rival on the cone's edge and misses one a step past it", () => {
    const aim = 64;
    for (const [step, hit] of [
      [aim + M.pulseConeSteps, true],
      [aim + M.pulseConeSteps + 1, false],
      [aim - M.pulseConeSteps, true],
      [aim - M.pulseConeSteps - 1, false],
    ] as const) {
      // 4096 mm along the direction of `step`: in range, so only the angle decides.
      const [x, z] = AIM_VECTORS[step]!;
      const { state, target } = shootAt(x, 0, z, aim);
      expect(hitSomeone(state), `step ${step}`).toBe(hit);
      if (hit) {
        expect(state.pulses).toEqual([
          expect.objectContaining({ attacker: { team: 0, slot: 0 }, victim: { team: 1, slot: 0 }, result: "hit", node: target.node }),
        ]);
        expect(target.stunTicks).toBeGreaterThan(0);
        expect(target.stunTicks).toBeLessThan(FROZEN);
      } else {
        expect(state.pulses).toEqual([]);
      }
    }
  });

  it("reaches exactly pulseRangeMilli on the ground and 1.5 m up or down", () => {
    expect(hitSomeone(shootAt(M.pulseRangeMilli, 0, 0, 64).state)).toBe(true);
    expect(hitSomeone(shootAt(M.pulseRangeMilli + 1, 0, 0, 64).state)).toBe(false);
    // Diagonal: the ground distance counts, not each axis.
    expect(hitSomeone(shootAt(4243, 0, 4243, 32).state)).toBe(false);
    expect(hitSomeone(shootAt(4242, 0, 4242, 32).state)).toBe(true);
    expect(AIM_MAX_DY_MILLI).toBe(1500);
    expect(hitSomeone(shootAt(3000, 1500, 0, 64).state)).toBe(true);
    expect(hitSomeone(shootAt(3000, 1501, 0, 64).state)).toBe(false);
    expect(hitSomeone(shootAt(3000, -1500, 0, 64).state)).toBe(true);
    expect(hitSomeone(shootAt(3000, -1501, 0, 64).state)).toBe(false);
  });

  it("takes the nearest rival in the cone and passes over protected or knocked-down ones", () => {
    const state = arena();
    const shooter = me(state);
    const [near, far, behind] = [agentAt(state, 1, 0), agentAt(state, 1, 1), agentAt(state, 1, 2)];
    place(shooter, POCKET.x, POCKET.y, POCKET.z);
    place(near, POCKET.x + 2000, 0, POCKET.z + 300);
    place(far, POCKET.x + 5000, 0, POCKET.z);
    place(behind, POCKET.x - 1000, 0, POCKET.z);
    freezeExcept(state, shooter);
    near.protectionTicks = 5;
    applyInput(state, 0, fire(64));
    step(state);
    expect(state.shots![0]!.hit).toEqual({ team: 1, slot: 1 });
  });

  it("records every shot with its tracer, spends the cooldown on a miss and refires once it is over", () => {
    const state = arena();
    const shooter = me(state);
    place(shooter, POCKET.x, POCKET.y, POCKET.z);
    freezeExcept(state, shooter);
    const cooldown = aimedPulseCooldownTicks(RULES, shooter.kit);
    expect(cooldown).toBe(Math.round((kitPulseCooldownTicks(RULES, shooter.kit) * M.pulseCooldownPermille) / 1000));
    expect(cooldown).toBe(144);
    applyInput(state, 0, fire(64));
    step(state);
    expect(state.shots).toEqual([
      {
        tick: 1,
        team: 0,
        slot: 0,
        aim: 64,
        hit: null,
        from: { x: POCKET.x, y: 0, z: POCKET.z },
        to: { x: POCKET.x + M.pulseRangeMilli, y: 0, z: POCKET.z },
        result: "miss",
      },
    ]);
    expect(state.pulses).toEqual([]);
    expect(shooter.abilityCooldown).toBe(cooldown);
    // Held fire: nothing until the cooldown has run out, then the next shot (step 0 faces +Z).
    let shots = 0;
    for (let i = 0; i < cooldown - 1; i += 1) {
      applyInput(state, 0, fire(0));
      step(state);
      shots += state.shots!.length;
    }
    expect(shots).toBe(0);
    applyInput(state, 0, fire(0));
    step(state);
    expect(state.shots).toHaveLength(1);
    expect(state.shots![0]!.to).toEqual({ x: POCKET.x, y: 0, z: POCKET.z + M.pulseRangeMilli });
    // The shot list holds the latest tick only.
    applyInput(state, 0, IDLE);
    step(state);
    expect(state.shots).toEqual([]);
  });

  it("can't fire while stunned, and fires in mid-air", () => {
    const state = arena();
    const shooter = me(state);
    place(shooter, POCKET.x, POCKET.y, POCKET.z);
    freezeExcept(state, shooter);
    shooter.stunTicks = 3;
    applyInput(state, 0, fire(64));
    step(state);
    expect(state.shots).toEqual([]);
    shooter.stunTicks = 0;
    applyInput(state, 0, { ...IDLE, buttons: BUTTON.jump });
    step(state);
    applyInput(state, 0, fire(64));
    step(state);
    expect(state.manual!.teams[0]!.airborne).toBe(true);
    expect(state.shots).toHaveLength(1);
    expect(state.shots![0]!.from.y).toBeGreaterThan(0);
  });

  it("knocks a rival off the deck", () => {
    const state = arena();
    const shooter = me(state);
    const target = agentAt(state, 1, 0);
    const deck = milli(NODES.aUpper);
    place(shooter, deck.x, deck.y, deck.z);
    place(target, deck.x + 4000, deck.y, deck.z);
    freezeExcept(state, shooter);
    giveCell(state, target);
    applyInput(state, 0, fire(64));
    step(state);
    expect(state.shots![0]).toMatchObject({ result: "knockdown", hit: { team: 1, slot: 0 }, to: { x: deck.x + 4000, y: deck.y, z: deck.z } });
    // Recorded on the victim's node (its zone node, 4 m along the deck), not the shooter's.
    expect(state.pulses[0]).toMatchObject({ result: "knockdown", node: "midHigh" });
    expect(target.recoveryTicks).toBeGreaterThan(0);
    expect(target.y).toBe(0);
    expect(target.carried).toBe(0);
    expect(fuelConserved(state)).toBe(true);
  });

  it("goes through the usual chain: Regroup shield and then a guard (with its counter-stun)", () => {
    const ready = (): { state: MatchState; shooter: AgentState; target: AgentState; guard: AgentState } => {
      const state = arena();
      const shooter = me(state);
      const target = agentAt(state, 1, 0);
      const guard = agentAt(state, 1, 1); // Defender, escorting slot 0 with protect_carrier
      place(shooter, POCKET.x, POCKET.y, POCKET.z);
      place(target, POCKET.x + 3000, 0, POCKET.z);
      place(guard, POCKET.x + 3500, 0, POCKET.z + 500);
      freezeExcept(state, shooter, guard);
      giveCell(state, target);
      return { state, shooter, target, guard };
    };
    // A guard in reach blocks it and stuns the shooter back; the shot still cools down.
    {
      const { state, shooter, target } = ready();
      applyInput(state, 0, fire(64));
      step(state);
      expect(state.shots![0]).toMatchObject({ result: "shield", hit: { team: 1, slot: 0 } });
      expect(state.pulses[0]).toMatchObject({ result: "shield", guard: { team: 1, slot: 1 } });
      expect(state.pulses[1]).toMatchObject({ result: "hit", attacker: { team: 1, slot: 1 }, victim: { team: 0, slot: 0 } });
      expect(target.carried).toBe(1);
      expect(shooter.stunTicks).toBeGreaterThan(0);
      expect(shooter.abilityCooldown).toBe(aimedPulseCooldownTicks(RULES, shooter.kit));
    }
    // The Regroup shield comes first and spends no guard.
    {
      const { state, guard } = ready();
      expect(issueCommand(state, 1, "regroup")).toBe(true);
      applyInput(state, 0, fire(64));
      step(state);
      expect(state.pulses[0]).toMatchObject({ result: "shield", guard: null, blockedBy: "regroup" });
      expect(state.shots![0]!.result).toBe("shield");
      expect(guard.guardCooldown).toBe(0);
    }
  });

  it("is the only pulse a player-driven agent makes: no automatic pulse, whatever its role", () => {
    const state = arena({ slot: 2 }); // the Disruptor
    const shooter = me(state);
    const rival = agentAt(state, 1, 0);
    place(shooter, POCKET.x, POCKET.y, POCKET.z);
    place(rival, POCKET.x + 300, 0, POCKET.z);
    freezeExcept(state, shooter);
    expect(rival.node).toBe(shooter.node);
    applyInput(state, 0, IDLE);
    step(state);
    expect(state.pulses).toEqual([]);
    applyInput(state, 0, fire(192)); // aimed away: a miss, and still no automatic pulse
    step(state);
    expect(state.pulses).toEqual([]);
    expect(state.shots![0]!.result).toBe("miss");
    // Back on autopilot, the disruptor pulses on its node as usual once its pulse is ready.
    shooter.abilityCooldown = 0;
    applyInput(state, 0, null);
    step(state);
    expect(state.pulses[0]).toMatchObject({ attacker: { team: 0, slot: 2 }, victim: { team: 1, slot: 0 } });
    expect(state.pulses[0]!.tracer).toBeUndefined();
  });
});

describe("AI pulses on a player-driven agent", () => {
  /** Team 1's disruptor at `gap` mm from the driven agent along X, both in the pocket. */
  function hunted(gap: number, input: ManualInput | null = IDLE): MatchState {
    const state = arena();
    const player = me(state);
    const hunter = agentAt(state, 1, 2);
    place(player, POCKET.x, POCKET.y, POCKET.z);
    place(hunter, POCKET.x + gap, 0, POCKET.z);
    freezeExcept(state, player, hunter);
    applyInput(state, 0, input);
    step(state);
    return state;
  }

  it("reaches it within aiReachMilli instead of on the same node", () => {
    const within = hunted(M.aiReachMilli);
    expect(within.pulses).toEqual([
      expect.objectContaining({
        attacker: { team: 1, slot: 2 },
        victim: { team: 0, slot: 0 },
        tracer: { from: { x: POCKET.x + M.aiReachMilli, y: 0, z: POCKET.z }, to: { x: POCKET.x, y: 0, z: POCKET.z } },
      }),
    ]);
    // One mm further: no pulse, although both are on the same zone node.
    const beyond = hunted(M.aiReachMilli + 1);
    expect(zoneNode(POCKET.x + M.aiReachMilli + 1, 0, POCKET.z)).toBe("aPocket");
    expect(beyond.pulses).toEqual([]);
    // On autopilot the same agent is an AI agent again: the node decides.
    expect(hunted(M.aiReachMilli + 1, null).pulses).toEqual([expect.objectContaining({ victim: { team: 0, slot: 0 } })]);
  });

  it("goes for a driven carrier first", () => {
    const state = arena({ slot: 1 }); // the Defender, so the collector (slot 0) is an AI teammate
    const player = me(state);
    const mate = agentAt(state, 0, 0);
    const hunter = agentAt(state, 1, 2);
    place(player, POCKET.x, POCKET.y, POCKET.z);
    place(mate, POCKET.x + 500, 0, POCKET.z);
    place(hunter, POCKET.x + 2000, 0, POCKET.z);
    freezeExcept(state, player, hunter);
    giveCell(state, player);
    giveCell(state, mate);
    giveCell(state, mate);
    applyInput(state, 0, IDLE);
    step(state);
    // A kitted disruptor would take the richest (the mate, 2 cells); the driven carrier comes first.
    expect(state.pulses[0]).toMatchObject({ attacker: { team: 1, slot: 2 }, victim: { team: 0, slot: 1 } });
  });

  it("still lets the AI escorts guard the driven carrier through its position", () => {
    const state = arena({ slot: 0 });
    const player = me(state);
    const guard = agentAt(state, 0, 1);
    const hunter = agentAt(state, 1, 2);
    place(player, POCKET.x, POCKET.y, POCKET.z);
    place(guard, POCKET.x - 3000, 0, POCKET.z);
    place(hunter, POCKET.x + 2000, 0, POCKET.z);
    freezeExcept(state, player, hunter, guard);
    giveCell(state, player);
    applyInput(state, 0, IDLE);
    step(state);
    expect(state.pulses[0]).toMatchObject({ result: "shield", guard: { team: 0, slot: 1 }, victim: { team: 0, slot: 0 } });
    expect(player.carried).toBe(1);
  });
});

describe("orders in the input", () => {
  const order = (kind: CommandKind, extra = 0): ManualInput => ({ ...IDLE, buttons: withOrder(extra, kind) });

  it("issues the order as issueCommand would before the step, once; an explicit issueCommand the same tick changes nothing", () => {
    for (const kind of ["rush", "regroup", "defend"] as const) {
      const viaInput = arena();
      applyInput(viaInput, 0, order(kind));
      step(viaInput);
      expect(viaInput.commands[0]?.kind).toBe(kind);
      expect(viaInput.orders![0].issued[kind]).toBe(0);

      const viaCommand = arena();
      expect(issueCommand(viaCommand, 0, kind)).toBe(true);
      applyInput(viaCommand, 0, IDLE);
      step(viaCommand);
      expect(JSON.stringify(viaCommand)).toBe(JSON.stringify(viaInput));

      // The client stopgap: issueCommand, then the same order in the input; the second is refused.
      const both = arena();
      expect(issueCommand(both, 0, kind)).toBe(true);
      applyInput(both, 0, order(kind));
      step(both);
      expect(JSON.stringify(both)).toBe(JSON.stringify(viaInput));
    }
  });

  it("uses up a refused order, and plays a whole match the same as explicit commands", () => {
    const state = arena();
    applyInput(state, 0, order("rush"));
    step(state);
    const events = state.events.length;
    applyInput(state, 0, order("rush", BUTTON.sprint));
    step(state);
    expect(state.orders![0].issued.rush).toBe(0);
    expect(state.events.filter((event) => event.text === "Rush ordered")).toHaveLength(1);
    expect(state.events.length).toBeGreaterThanOrEqual(events);

    const kinds = ["rush", "regroup", "defend"] as const;
    const viaInput = arena({ seed: 99 });
    const viaCommand = arena({ seed: 99 });
    while (viaInput.phase !== "finished") {
      const base = scriptedManualInput(viaInput, 0, { shoot: true });
      const kind = viaInput.tick % 97 === 5 ? kinds[viaInput.tick % 3]! : null;
      applyInput(viaInput, 0, kind ? { ...base, buttons: withOrder(base.buttons, kind) } : base);
      step(viaInput);
      if (kind) issueCommand(viaCommand, 0, kind);
      applyInput(viaCommand, 0, base);
      step(viaCommand);
    }
    expect(JSON.stringify(viaCommand)).toBe(JSON.stringify(viaInput));
    expect(viaInput.events.length).toBeGreaterThan(0);
  });
});

describe("pose and events", () => {
  it("shows the controlled agent airborne, aiming and firing; AI agents stay grounded", () => {
    const state = arena();
    const shooter = me(state);
    place(shooter, POCKET.x, POCKET.y, POCKET.z);
    freezeExcept(state, shooter);
    expect(agentPose(state, shooter)).toMatchObject({ controlled: true, airborne: false, heightMilli: 0, aim: 64, firing: false, surface: "ground" });
    expect(agentAbilities(state, shooter)).toMatchObject({ pulseReady: true, pulseCooldownTotal: aimedPulseCooldownTicks(RULES, shooter.kit) });
    applyInput(state, 0, { ...IDLE, aim: 10, buttons: BUTTON.jump });
    step(state);
    applyInput(state, 0, fire(10));
    step(state);
    const pose = agentPose(state, shooter);
    expect(pose).toMatchObject({ controlled: true, airborne: true, aim: 10, firing: true });
    expect(pose.heightMilli).toBe(shooter.y);
    expect(pose.heightMilli).toBeGreaterThan(0);
    expect(pose.vyMilli).toBe(state.manual!.teams[0]!.vy);
    expect(pose.aimYaw).toBeCloseTo((10 * 2 * Math.PI) / 256, 12);
    expect(agentAbilities(state, shooter).pulseReady).toBe(false);
    for (const agent of state.agents) {
      if (agent === shooter) continue;
      expect(agentPose(state, agent)).toMatchObject({ controlled: false, airborne: false, heightMilli: 0, aim: null, aimYaw: null, firing: false });
    }
    const deck = milli(NODES.bUpper);
    place(shooter, deck.x, deck.y, deck.z);
    expect(agentPose(state, shooter).surface).toBe("upper");
  });

  it("turns shots into `shot` events and puts tracers on the pulses they cause", () => {
    const state = arena();
    const shooter = me(state);
    const target = agentAt(state, 1, 0);
    place(shooter, POCKET.x, POCKET.y, POCKET.z);
    place(target, POCKET.x + 3000, 0, POCKET.z + 200);
    freezeExcept(state, shooter);
    const before = snapshotMatch(state);
    applyInput(state, 0, fire(64));
    step(state);
    const after = snapshotMatch(state);
    expect(after.shots).toEqual(state.shots);
    const events = diffSnapshots(before, after);
    const shot = events.find((event): event is Extract<MatchEvent, { kind: "shot" }> => event.kind === "shot");
    expect(shot).toEqual({
      kind: "shot",
      tick: 1,
      team: 0,
      slot: 0,
      aim: 64,
      from: { x: POCKET.x, y: 0, z: POCKET.z },
      to: { x: POCKET.x + 3000, y: 0, z: POCKET.z + 200 },
      target: { team: 1, slot: 0 },
      result: "hit",
    });
    const hit = events.find((event) => event.kind === "hit");
    expect(hit).toMatchObject({ team: 1, slot: 0, by: { team: 0, slot: 0 }, tracer: { from: shot!.from, to: shot!.to } });
    expect(events.indexOf(shot!)).toBeLessThan(events.indexOf(hit!));
    // Snapshots are copies: later steps never change them.
    applyInput(state, 0, IDLE);
    step(state);
    expect(after.shots).toHaveLength(1);
    // Without manual control there is no shot list and no tracer.
    const plain = createMatch({ seed: 7 });
    expect("shots" in snapshotMatch(plain)).toBe(false);
  });
});

/* ------------------------------------------------------------- whole matches */

/** A whole match with the scripted shooter on team 0 (and team 1 with `both`). */
function shooterMatch(seed: number, both = false): { state: MatchState; frames: ManualInput[]; shots: number; hits: number } {
  const state = arena({ seed, kits: [B, A], both });
  const frames: ManualInput[] = [];
  let shots = 0;
  let hits = 0;
  while (state.phase !== "finished" && state.tick < 3305) {
    const input = scriptedManualInput(state, 0, { shoot: true, sprint: true });
    frames.push(input);
    applyInput(state, 0, input);
    if (both) applyInput(state, 1, scriptedManualInput(state, 1, { shoot: true }));
    step(state);
    shots += state.shots!.length;
    hits += state.shots!.filter((shot) => shot.result !== "miss").length;
  }
  return { state, frames, shots, hits };
}

describe("whole matches with shooting", () => {
  it("the scripted shooter finishes matches, fires and lands pulses, and keeps the fuel", () => {
    for (const seed of [7, 1234, 42]) {
      const { state, shots, hits } = shooterMatch(seed);
      expect(state.phase).toBe("finished");
      expect(shots).toBeGreaterThan(3);
      expect(hits).toBeGreaterThan(0);
      expect(state.deposited[0]).toBeGreaterThan(0);
      expect(fuelConserved(state)).toBe(true);
    }
    const duel = shooterMatch(5, true);
    expect(duel.state.phase).toBe("finished");
    expect(duel.shots).toBeGreaterThan(3);
    expect(fuelConserved(duel.state)).toBe(true);
  });

  it("is deterministic: the same seed and inputs give the same match", () => {
    for (const seed of [7, 1234]) {
      const first = shooterMatch(seed);
      const second = shooterMatch(seed);
      expect(JSON.stringify(second.state)).toBe(JSON.stringify(first.state));
      // The recorded frames alone rebuild it, without the script that chose them.
      const replay = arena({ seed, kits: [B, A] });
      for (const frame of first.frames) {
        applyInput(replay, 0, frame);
        step(replay);
      }
      expect(JSON.stringify(replay)).toBe(JSON.stringify(first.state));
    }
    // A different aim changes the match: the inputs really steer it.
    const other = arena({ seed: 7, kits: [B, A] });
    const first = shooterMatch(7);
    for (const frame of first.frames) {
      if (other.phase === "finished") break;
      applyInput(other, 0, { ...frame, aim: (frame.aim + 128) % 256 });
      step(other);
    }
    expect(JSON.stringify(other)).not.toBe(JSON.stringify(first.state));
  });
});
