/**
 * Orders in the browser loop: the HUD gets each order's recharge and the shared lockout, and
 * each agent's order effect reaches the render frame. Headless (no React, no WebGL).
 */
import { COMMANDS, RULES, activeOrders, baseOf, ticks } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import type { Lineup, BattleSetup, HudSnapshot, Squad } from "../../contracts";
import { HOUSE_CREWS } from "../../data/house-crews";
import { DEFAULT_LINEUP, strategyForLineup } from "../../data/roster";
import { MatchLoop } from "../match-loop";
import { teamOrderEffects } from "../order-effects";
import { newBattle, useGameStore } from "../store";

// A collector, a guard and a striker: every order has someone to act on it.
const crew: Lineup = ["pema", "boulder", "shiver"];
const squad: Squad = { id: "player", name: "Test crew", lineup: crew, strategy: strategyForLineup(crew) };
// A crew that never commands, so only the player's orders act.
const rival = { ...HOUSE_CREWS[0]!, commandPolicy: "none" as const };

function live(setup: BattleSetup) {
  let hud: HudSnapshot | null = null;
  const loop = new MatchLoop({ setup, introSeconds: 0, outroSeconds: 0, sinks: { hud: (snapshot) => (hud = snapshot), event: () => {}, finished: () => {} } });
  let now = 0;
  const run = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 20); i += 1) {
      now += 50;
      loop.advance(now);
    }
  };
  // Past Go, so commands unlock and the HUD has published.
  run(0.2);
  return { loop, run, hud: () => hud as unknown as HudSnapshot };
}

const setup: BattleSetup = { id: 1, seed: 31_337, playerTeam: 0, squads: [squad, rival], rules: RULES, manual: { slot: 0 } };

describe("a new battle", () => {
  it("plays the game's rules with the lead driven", () => {
    const store = useGameStore.getState();
    store.openSquad();
    DEFAULT_LINEUP.forEach((id, slot) => useGameStore.getState().pickCharacter(slot as 0 | 1 | 2, id));
    expect(useGameStore.getState().startBattle()).toBe(true);
    const battle = useGameStore.getState().battle!;
    expect(battle.rules).toBe(RULES);
    expect(battle.manual).toEqual({ slot: 0 });
    useGameStore.getState().quitBattle();
  });
});

describe("orders on the HUD", () => {
  it("recharges each order on its own behind a short shared lockout", () => {
    const { loop, run, hud } = live(setup);
    const lockout = RULES.commandCooldownSeconds;
    const recharge = RULES.orders.rush.rechargeTicks / RULES.simHz;
    for (const kind of COMMANDS) expect(hud().orders[kind].ready).toBe(true);

    expect(loop.command("rush")).toBe(true);
    run(0.2);
    const after = hud().orders;
    // Rush recharges for 15 s; the other two wait out the 2 s lockout only.
    expect(after.rush.ready).toBe(false);
    expect(after.rush.cooldownTotal).toBe(recharge);
    expect(after.rush.cooldownSeconds).toBeGreaterThan(recharge - 1);
    expect(after.regroup.ready).toBe(false);
    expect(after.regroup.cooldownTotal).toBe(lockout);
    expect(after.regroup.cooldownSeconds).toBeLessThanOrEqual(lockout);
    expect(COMMANDS.filter((kind) => after[kind].active)).toEqual(["rush"]);
    expect(loop.frame.commands[0]).toBe("rush");
    expect(loop.command("regroup")).toBe(false);

    run(lockout);
    expect(hud().orders.regroup.ready).toBe(true);
    expect(hud().orders.rush.ready).toBe(false);
    // A tap on a recharging order is refused; another order goes through and runs alongside.
    expect(loop.command("rush")).toBe(false);
    expect(loop.command("regroup")).toBe(true);
    run(0.2);
    // Both chips are lit, as the sim has it; the scene draws the latest.
    expect(COMMANDS.filter((kind) => hud().orders[kind].active)).toEqual(["rush", "regroup"]);
    expect(activeOrders(loop.state, 0)).toEqual(["rush", "regroup"]);
    expect(loop.frame.commands[0]).toBe("regroup");
    expect(loop.state.tick).toBeGreaterThan(ticks(lockout, RULES.simHz));
    loop.dispose();
  });

  it("names what an order is doing to each agent: Regroup shields its anchor", () => {
    const { loop, run } = live(setup);
    const effectsOf = (team: number) => loop.frame.actors.filter((actor) => actor.team === team).map((actor) => actor.effect);
    run(6);
    expect(loop.frame.actors.every((actor) => actor.effect === null)).toBe(true);
    expect(loop.command("regroup")).toBe(true);
    run(0.2);
    const anchor = loop.state.orders[0].anchor;
    expect(anchor).not.toBeNull();
    expect(effectsOf(0)[anchor!]).toBe("shielded");
    expect(effectsOf(0)).toEqual(teamOrderEffects(loop.state, 0));
    // The rival never ordered: no effects on its side.
    expect(effectsOf(1)).toEqual([null, null, null]);
    // The shield lasts 3 s at most (it drops sooner once it has blocked a pulse).
    run(RULES.orders.regroup.shieldTicks / RULES.simHz + 0.3);
    expect(effectsOf(0)).not.toContain("shielded");
    loop.dispose();
  });

  it("Regroup sends a loaded anchor home to bank: Rallying once its shield is down", () => {
    const { loop, run } = live(setup);
    const mine = () => loop.state.agents.filter((agent) => agent.team === 0);
    for (let i = 0; i < 60 && !mine().some((agent) => agent.carried > 0); i += 1) run(0.5);
    expect(mine().some((agent) => agent.carried > 0)).toBe(true);
    expect(loop.command("regroup")).toBe(true);
    run(0.2);
    const slot = loop.state.orders[0].anchor!;
    const anchor = mine().find((agent) => agent.slot === slot)!;
    expect(anchor.carried).toBeGreaterThan(0);
    expect(loop.frame.actors[slot]!.effect).toBe("shielded");
    run(RULES.orders.regroup.shieldTicks / RULES.simHz + 0.3);
    // Still holding cells and inside the rally: heading home, and its ring says so.
    if (anchor.carried > 0) {
      expect(anchor.goal).toBe(baseOf(0));
      expect(loop.frame.actors[slot]!.effect).toBe("rallying");
    }
    expect(loop.frame.actors.slice(0, 3).map((actor) => actor.effect)).toEqual(teamOrderEffects(loop.state, 0));
    loop.dispose();
  });
});

describe("a rematch", () => {
  it("plays the same crews again with a new seed", () => {
    const store = useGameStore.getState();
    store.openSquad();
    DEFAULT_LINEUP.forEach((id, slot) => useGameStore.getState().pickCharacter(slot as 0 | 1 | 2, id));
    expect(useGameStore.getState().startBattle()).toBe(true);
    const first = useGameStore.getState().battle!;
    useGameStore.setState({ screen: "results" });
    useGameStore.getState().rematch();
    const second = useGameStore.getState().battle!;
    expect(second.id).not.toBe(first.id);
    expect(second.squads).toEqual(first.squads);
    expect(second.seed).not.toBe(first.seed);
    useGameStore.getState().quitBattle();
  });
});
