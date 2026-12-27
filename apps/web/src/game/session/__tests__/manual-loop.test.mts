/**
 * The player's input in the browser loop: setInput → applyInput before every fixed step,
 * one-shot latching across steps, orders in the buttons byte, every actor (yours too) drawn
 * between its last two ticks, the HUD's block for your character, and pausing. What the loop
 * fed the sim is checked by playing the same frames straight on game-core and comparing the
 * whole match state. Headless (no React, no WebGL).
 */
import { ABILITY_KINDS, BUTTON, RULES, applyInput, createMatch, kitsForCharacters, step, withOrder, type ManualInput, type MatchState } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import type { BattleResult, BattleSetup, HudSnapshot, Lineup, Squad } from "../../contracts";
import { HOUSE_CREWS } from "../../data/house-crews";
import { DEFAULT_LINEUP, getCharacter, strategyForLineup } from "../../data/roster";
import { simToWorld } from "../../world/coords";
import { MatchLoop } from "../match-loop";

const squad: Squad = { id: "player", name: "Test crew", lineup: DEFAULT_LINEUP, strategy: strategyForLineup(DEFAULT_LINEUP) };
// It never gives an order, so the player's frames are all that goes into a battle.
const rival = { ...HOUSE_CREWS[0]!, commandPolicy: "none" as const };
const STEP_MS = 1000 / 30;

function setupWith(extra: Partial<BattleSetup> = {}): BattleSetup {
  return { id: 7, seed: 4242, playerTeam: 0, squads: [squad, rival], rules: RULES, manual: { slot: 0 }, ...extra };
}

function harness(setup: BattleSetup) {
  let hud: HudSnapshot | null = null;
  let result: BattleResult | null = null;
  const loop = new MatchLoop({
    setup,
    introSeconds: 0,
    outroSeconds: 0,
    sinks: { hud: (snapshot) => (hud = snapshot), event: () => {}, finished: (value) => (result = value) },
  });
  let now = 1000;
  loop.advance(now);
  /**
   * Advances by whole steps (plus an optional fraction of one), a step per advance (the
   * loop caps a frame at 0.25 s and 8 steps). Each step is a hair long, so float error
   * never drops one.
   */
  const steps = (count: number, fraction = 0) => {
    for (let i = 0; i < count; i += 1) {
      now += STEP_MS + 1e-6;
      loop.advance(now);
    }
    if (fraction > 0) {
      now += fraction * STEP_MS;
      loop.advance(now);
    }
  };
  /** One rendered frame that covers several steps. */
  const longFrame = (count: number) => {
    now += count * STEP_MS + 1e-6;
    loop.advance(now);
  };
  return { loop, steps, longFrame, hud: () => hud as unknown as HudSnapshot, result: () => result as BattleResult | null };
}

const input = (moveX: number, moveZ: number, aim: number, buttons = 0): ManualInput => ({ moveX, moveZ, aim, buttons });
const repeat = <T,>(count: number, value: T): T[] => new Array<T>(count).fill(value);

/** The same battle straight on game-core, one entry a tick: the player's frame, or null for autopilot. */
function simulate(setup: BattleSetup, frames: readonly (ManualInput | null)[]): MatchState {
  const kits = (lineup: Lineup) => {
    const [a, b, c] = lineup.map((id) => ({ id, role: getCharacter(id).role }));
    return kitsForCharacters([a!, b!, c!]);
  };
  const [home, away] = setup.squads;
  const state = createMatch({
    rules: setup.rules,
    seed: setup.seed,
    strategies: [home.strategy, away.strategy],
    kits: [kits(home.lineup), kits(away.lineup)],
    manual: { teams: [setup.manual, null] },
    abilities: { teams: [ABILITY_KINDS, null] },
    house: away.level ? { team: 1, level: away.level } : null,
  });
  for (const frame of frames) {
    if (frame) applyInput(state, 0, frame);
    step(state);
  }
  return state;
}

describe("the player's input in the match loop", () => {
  it("gives the player the lead, and the rival crew to the sim", () => {
    const { loop } = harness(setupWith());
    expect(loop.state.manual?.teams[0]).toMatchObject({ slot: 0 });
    expect(loop.state.manual?.teams[1]).toBeNull();
    expect(loop.controlledSlot).toBe(0);
    expect(harness(setupWith({ manual: { slot: 2 } })).loop.controlledSlot).toBe(2);
  });

  it("plays on autopilot until setInput first speaks", () => {
    const setup = setupWith();
    const { loop, steps } = harness(setup);
    steps(5);
    expect(loop.state.manual?.teams[0]?.input).toBeNull();
    expect(loop.state).toEqual(simulate(setup, repeat(5, null)));
    loop.setInput(input(30, -20, 70));
    steps(1);
    expect(loop.state).toEqual(simulate(setup, [...repeat(5, null), input(30, -20, 70)]));
    // The sim used it: the driven agent turned to the frame's aim.
    expect(loop.state.manual?.teams[0]?.aim).toBe(70);
  });

  it("drives the lead: a centred stick holds it still where autopilot walks it", () => {
    const lead = (loop: MatchLoop) => loop.state.agents.find((agent) => agent.team === 0 && agent.slot === 0)!;
    const auto = harness(setupWith());
    const driven = harness(setupWith());
    const start = { x: lead(driven.loop).x, z: lead(driven.loop).z };
    driven.loop.setInput(input(0, 0, 64));
    auto.steps(30);
    driven.steps(30);
    expect(lead(driven.loop)).toMatchObject(start);
    expect(lead(auto.loop).x !== start.x || lead(auto.loop).z !== start.z).toBe(true);
    // Full stick toward the rival base: it moves along +X.
    driven.loop.setInput(input(127, 0, 64));
    driven.steps(10);
    expect(lead(driven.loop).x).toBeGreaterThan(start.x);
  });

  it("applies the held input before every step, a new one from the next step on", () => {
    const setup = setupWith();
    const { loop, steps } = harness(setup);
    const sprint = input(127, 0, 64, BUTTON.sprint);
    const turn = input(0, 127, 0);
    loop.setInput(sprint);
    steps(3);
    loop.setInput(turn);
    steps(2);
    expect(loop.state.tick).toBe(5);
    expect(loop.state).toEqual(simulate(setup, [sprint, sprint, sprint, turn, turn]));
    // One step early or late is a different battle, so the comparison would notice.
    expect(loop.state).not.toEqual(simulate(setup, [sprint, sprint, turn, turn, turn]));
    expect(loop.state).not.toEqual(simulate(setup, [sprint, sprint, sprint, sprint, turn]));
  });

  it("latches a one-shot press for exactly one step, even when one frame runs several", () => {
    const setup = setupWith();
    const { loop, steps, longFrame } = harness(setup);
    const press = input(0, 0, 64, BUTTON.jump | BUTTON.fire);
    const rest = input(0, 0, 64);
    loop.setInput(press);
    // The controller's next report has no presses: they stay latched.
    loop.setInput(rest);
    longFrame(3);
    expect(loop.state.tick).toBe(3);
    // Long enough to land and recharge: a press that stuck would jump and fire again.
    steps(87);
    expect(loop.state).toEqual(simulate(setup, [press, ...repeat(89, rest)]));
    expect(loop.state).not.toEqual(simulate(setup, repeat(90, press)));
    expect(loop.state).not.toEqual(simulate(setup, repeat(90, rest)));
  });

  it("puts an order in the frame's buttons byte, once, for the next step", () => {
    const setup = setupWith();
    const { loop, steps } = harness(setup);
    const rest = input(0, 0, 64);
    const rush = input(0, 0, 64, withOrder(0, "rush"));
    loop.setInput(rest);
    steps(2);
    expect(loop.command("rush")).toBe(true);
    // One order at a time until a step takes it.
    expect(loop.command("defend")).toBe(false);
    steps(1);
    expect(loop.state.orders[0].issued).toMatchObject({ rush: 2, defend: -1 });
    expect(loop.state).toEqual(simulate(setup, [rest, rest, rush]));
    // A press the controller sends while the order recharges changes nothing.
    loop.setInput(rush);
    steps(1);
    expect(loop.state.orders[0].issued.rush).toBe(2);
  });

  it("keeps driving through releaseInput: the character stands still, never back on autopilot", () => {
    const setup = setupWith();
    const { loop, steps } = harness(setup);
    loop.setInput(input(50, 0, 64));
    steps(200);
    loop.releaseInput();
    steps(4);
    loop.setInput(input(0, 50, 64));
    steps(2);
    const walk = repeat(200, input(50, 0, 64));
    const turn = repeat(2, input(0, 50, 64));
    expect(loop.state).toEqual(simulate(setup, [...walk, ...repeat(4, input(0, 0, 64)), ...turn]));
    expect(loop.state).not.toEqual(simulate(setup, [...walk, ...repeat(4, null), ...turn]));
  });

  it("draws every actor between its last two ticks, the one you drive too (no snap back at a stop)", () => {
    const { loop, steps } = harness(setupWith());
    loop.setInput(input(0, 0, 64));
    steps(20);
    const prev = loop.state.agents.map((agent) => ({ x: agent.x, y: agent.y, z: agent.z, team: agent.team, slot: agent.slot }));
    steps(1, 0.5);
    let checkedOther = false;
    for (const actor of loop.frame.actors) {
      const agent = loop.state.agents.find((a) => a.team === actor.team && a.slot === actor.slot)!;
      const before = prev.find((p) => p.team === actor.team && p.slot === actor.slot)!;
      const dx = agent.x - before.x;
      const dz = agent.z - before.z;
      expect(actor.controlled).toBe(actor.team === 0 && actor.slot === 0);
      if (dx !== 0 || dz !== 0) {
        const behind = simToWorld(before.x + dx * 0.5, before.y, before.z + dz * 0.5);
        expect(actor.position.x).toBeCloseTo(behind.x, 6);
        expect(actor.position.z).toBeCloseTo(behind.z, 6);
        checkedOther = true;
      }
    }
    expect(checkedOther).toBe(true);
    expect(loop.frame.actors.filter((actor) => actor.controlled)).toHaveLength(1);
  });

  it("never draws the character you drive stepping back when it stops (smooth at a stop or a wall)", () => {
    const { loop, steps } = harness(setupWith());
    steps(5);
    const actor = () => loop.frame.actors.find((entry) => entry.controlled)!;
    const start = { ...actor().position };
    const trail: { x: number; z: number }[] = [];
    let now = 1000 + 5 * (STEP_MS + 1e-6);
    // Run for 8 ticks, then let go, drawing four frames a tick.
    const frame = (move: number) => {
      loop.setInput(input(0, move, 64));
      now += STEP_MS / 4;
      loop.advance(now);
      trail.push({ x: actor().position.x, z: actor().position.z });
    };
    for (let i = 0; i < 32; i += 1) frame(127);
    for (let i = 0; i < 16; i += 1) frame(0);
    const end = trail[trail.length - 1]!;
    const dirX = end.x - start.x;
    const dirZ = end.z - start.z;
    expect(Math.hypot(dirX, dirZ)).toBeGreaterThan(0.5);
    for (let i = 1; i < trail.length; i += 1) {
      const step = (trail[i]!.x - trail[i - 1]!.x) * dirX + (trail[i]!.z - trail[i - 1]!.z) * dirZ;
      expect(step, `frame ${i}`).toBeGreaterThanOrEqual(-1e-9);
    }
  });

  it("shows sprint stamina on the HUD, draining while you sprint", () => {
    const { loop, steps, hud } = harness(setupWith());
    steps(2);
    expect(hud().manual.stamina).toBe(1);
    loop.setInput(input(0, 127, 64, BUTTON.sprint));
    steps(45);
    const left = hud().manual.stamina;
    expect(left).toBeLessThan(1);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(Math.round(left * 20)).toBe(left * 20);
  });

  it("fills your character's ActorFrame fields and its HUD block", () => {
    const { loop, steps, hud } = harness(setupWith());
    loop.setInput(input(0, 0, 64));
    steps(3);
    const lead = loop.frame.actors[0]!;
    expect(lead).toMatchObject({ controlled: true, height: 0, firing: false });
    // Aim step 64 faces the rival base: world yaw π, like team 0's facing.
    expect(Math.abs(Math.cos(lead.aimYaw) + 1)).toBeLessThan(1e-9);
    const rivalLead = loop.frame.actors[3]!;
    expect(rivalLead.controlled).toBe(false);
    expect(rivalLead.aimYaw).toBe(rivalLead.facing);
    expect(hud().manual).toMatchObject({ slot: 0, characterId: DEFAULT_LINEUP[0], dashCooldown: 0, switchCooldown: 0, airborne: false });
    expect(hud().manual.abilities.map((ability) => ability.kind)).toEqual([...ABILITY_KINDS]);
    expect(typeof hud().manual.pulseCooldown).toBe("number");
  });

  it("pauses and resumes", () => {
    const { loop, steps } = harness(setupWith());
    steps(3);
    loop.setPaused(true);
    steps(5);
    expect(loop.isPaused).toBe(true);
    expect(loop.state.tick).toBe(3);
    loop.setPaused(false);
    steps(2);
    expect(loop.state.tick).toBe(5);
  });

  it("plays the same inputs to the same result, and gives no orders of its own without any", () => {
    const setup = setupWith({ seed: 99 });
    const battle = (drive: boolean) => {
      const live = harness(setup);
      for (let i = 0; !live.result() && i < 20_000; i += 1) {
        if (drive) {
          const turn = i % 90 < 45;
          live.loop.setInput(input(turn ? 127 : -60, turn ? 0 : 90, (i * 3) % 256, i % 37 === 0 ? BUTTON.fire : 0));
          if (i === 400) expect(live.loop.command("regroup")).toBe(true);
        }
        live.steps(1);
      }
      expect(live.result()).not.toBeNull();
      return { state: live.loop.state, result: live.result()! };
    };
    const first = battle(true);
    const second = battle(true);
    expect(second.result).toEqual(first.result);
    expect(second.state).toEqual(first.state);
    expect(first.state.orders[0].issued.regroup).toBe(400);

    const autopilot = battle(false);
    expect(autopilot.state.orders[0].issued).toEqual({ rush: -1, regroup: -1, defend: -1 });
    expect(autopilot.state).not.toEqual(first.state);
  });
});

describe("who drives the clock", () => {
  it("builds each frame once: the page's clock waits while the scene draws, and takes over when it stops", () => {
    const { loop } = harness(setupWith());
    const tick = () => loop.state.tick;
    loop.advance(1100, "scene");
    const drawn = tick();
    expect(drawn).toBeGreaterThan(0);
    loop.advance(1101);
    loop.advance(1290);
    expect(tick()).toBe(drawn);
    loop.advance(1310);
    expect(tick()).toBeGreaterThan(drawn);
  });
});
