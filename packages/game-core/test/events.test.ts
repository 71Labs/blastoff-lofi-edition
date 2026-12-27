import { describe, expect, it } from "vitest";
import { NODES } from "../src/arena";
import {
  diffSnapshots,
  emptyStats,
  initialEvents,
  mostValuable,
  snapshotMatch,
  tallyEvents,
  type MatchEvent,
  type MatchSnapshot,
} from "../src/events";
import { createMatch, issueCommand, step, type MatchState } from "../src/match";
import { RULES } from "../src/rules";
import { strategyForRoles, type RoleLineup } from "../src/crews";
import { kitsForRoles } from "../src/kits";

/** Runs a match tick by tick, diffing every step the way the web loop does. */
function play(state: MatchState, maxTicks = 20_000): MatchEvent[] {
  let prev = snapshotMatch(state);
  const events = initialEvents(prev);
  while (state.phase !== "finished" && state.tick < maxTicks) {
    step(state);
    const next = snapshotMatch(state);
    events.push(...diffSnapshots(prev, next));
    prev = next;
  }
  return events;
}

const of = <K extends MatchEvent["kind"]>(events: MatchEvent[], kind: K) =>
  events.filter((event): event is Extract<MatchEvent, { kind: K }> => event.kind === kind);

function clone(snapshot: MatchSnapshot): MatchSnapshot {
  return structuredClone(snapshot);
}

describe("match events", () => {
  it("reports the initial fuel as spawns", () => {
    const state = createMatch({ seed: 5 });
    const events = initialEvents(snapshotMatch(state));
    expect(events.map((event) => event.kind)).toEqual(["spawn", "spawn", "spawn"]);
    expect(of(events, "spawn").map((event) => event.node)).toEqual(["mid", "midLow", "midHigh"]);
  });

  it("accounts for every cell and every point over a full match", () => {
    const state = createMatch({ seed: 7 });
    const events = play(state);
    const spawns = of(events, "spawn");
    const deposits = of(events, "deposit");

    expect(spawns).toHaveLength(state.spawned);
    expect(new Set(spawns.map((event) => event.cellId)).size).toBe(spawns.length);
    expect(deposits.filter((event) => event.team === 0)).toHaveLength(state.deposited[0]);
    expect(deposits.filter((event) => event.team === 1)).toHaveLength(state.deposited[1]);
    // Scores count up by one per deposit.
    for (const team of [0, 1] as const) {
      expect(deposits.filter((event) => event.team === team).map((event) => event.score)).toEqual(
        Array.from({ length: state.deposited[team] }, (_, i) => i + 1),
      );
    }
    // Every deposited cell was picked up first.
    const picked = new Set(of(events, "pickup").map((event) => event.cellId));
    for (const deposit of deposits) expect(picked.has(deposit.cellId)).toBe(true);
    // Deposits happen at the depositor's own base.
    for (const deposit of deposits) expect(deposit.node).toBe(deposit.team === 0 ? "aBase" : "bBase");

    const finished = of(events, "finished");
    expect(finished).toHaveLength(1);
    expect(finished[0]!.outcome).toBe(state.outcome);
    expect(finished[0]!.score).toEqual(state.deposited);
    expect(events.at(-1)!.kind).toBe(state.outcome === "draw" ? "finished" : "launch");
  });

  it("sees pulses: hits and knockdowns with their attacker, and the fuel they drop", () => {
    let hits = 0;
    let knockdowns = 0;
    let drops = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const state = createMatch({ seed });
      const events = play(state);
      for (const event of of(events, "hit")) {
        hits += 1;
        expect(event.by).not.toBeNull();
        expect(event.by!.team).not.toBe(event.team);
      }
      for (const event of of(events, "knockdown")) {
        knockdowns += 1;
        expect(NODES[event.from].upper).toBe(true);
        expect(NODES[event.to].upper).toBe(false);
        expect(event.by).not.toBeNull();
      }
      for (const event of of(events, "drop")) {
        drops += 1;
        expect(event.count).toBe(event.cellIds.length);
        expect(event.count).toBeGreaterThan(0);
      }
      // Conservation: dropped cells come from pickups.
      const pickups = of(events, "pickup").length;
      const dropped = of(events, "drop").reduce((sum, event) => sum + event.count, 0);
      expect(dropped).toBeLessThanOrEqual(pickups);
    }
    // The default crews each field a disruptor, so pulses do happen.
    expect(hits + knockdowns).toBeGreaterThan(0);
    expect(drops).toBeGreaterThanOrEqual(0);
  });

  it("reports commands once, when issued", () => {
    const state = createMatch({ seed: 9 });
    let prev = snapshotMatch(state);
    step(state);
    expect(issueCommand(state, 0, "rush")).toBe(true);
    step(state);
    let next = snapshotMatch(state);
    const events = diffSnapshots(prev, next);
    expect(of(events, "command")).toEqual([
      expect.objectContaining({ kind: "command", team: 0, command: "rush" }),
    ]);
    prev = next;
    step(state);
    next = snapshotMatch(state);
    expect(of(diffSnapshots(prev, next), "command")).toHaveLength(0);
    // On cooldown: the sim refuses, so no event either.
    expect(issueCommand(state, 0, "defend")).toBe(false);
  });

  it("derives overtime, a draw and no launch", () => {
    const state = createMatch({
      rules: { ...RULES, regulationSeconds: 1, overtimeSeconds: 1, fuelToWin: 99 },
      seed: 1,
    });
    for (const agent of state.agents) agent.role = "escort";
    const events = play(state);
    expect(of(events, "overtime")).toHaveLength(1);
    expect(of(events, "finished")[0]!.outcome).toBe("draw");
    expect(of(events, "launch")).toHaveLength(0);
  });

  it("diffs hand-built snapshots: pickup, drop, deposit and a same-tick pickup-then-knockdown", () => {
    const base = snapshotMatch(createMatch({ seed: 1 }));
    const prev = clone(base);
    prev.agents[0]!.node = "midHigh";
    prev.fuel = [
      { id: 1, node: "mid", state: "loose", carrier: null },
      { id: 2, node: "aPocket", state: "carried", carrier: { team: 1, slot: 0 } },
      { id: 3, node: "mid", state: "carried", carrier: { team: 0, slot: 1 } },
      { id: 4, node: "midHigh", state: "loose", carrier: null },
    ];
    const next = clone(prev);
    next.tick = prev.tick + 1;
    next.fuel = [
      { id: 1, node: "mid", state: "carried", carrier: { team: 0, slot: 2 } },
      { id: 2, node: "aPocket", state: "loose", carrier: null },
      { id: 3, node: "mid", state: "deposited", carrier: null },
      // Picked up at midHigh and knocked down to midLow within the tick.
      { id: 4, node: "midLow", state: "loose", carrier: null },
      { id: 5, node: "midLow", state: "loose", carrier: null },
    ];
    next.deposited = [1, 0];
    next.agents[0]!.node = "midLow";
    next.agents[0]!.recoveryTicks = 60;
    next.agents[1]!.node = "aBase";
    next.agents[4]!.node = "aPocket";
    next.agents[4]!.stunTicks = 12;
    // Team 1 slot 2 pulsed at midHigh (its cooldown went up). Nobody pulsed at aPocket.
    next.agents[5]!.node = "midHigh";
    next.agents[5]!.abilityCooldown = 240;

    const events = diffSnapshots(prev, next);
    // Victims are listed in team/slot order: team 0 slot 0 (knocked) before team 1 slot 1 (hit).
    expect(events.map((event) => event.kind)).toEqual(["spawn", "pickup", "knockdown", "hit", "drop", "drop", "deposit"]);
    expect(of(events, "pickup")[0]).toMatchObject({ team: 0, slot: 2, cellId: 1 });
    expect(of(events, "knockdown")[0]).toMatchObject({ team: 0, slot: 0, from: "midHigh", to: "midLow", by: { team: 1, slot: 2 } });
    expect(of(events, "hit")[0]).toMatchObject({ team: 1, slot: 1, node: "aPocket", by: null });
    expect(of(events, "drop")).toEqual([
      expect.objectContaining({ team: 0, slot: 0, count: 1, cellIds: [4], node: "midLow" }),
      expect.objectContaining({ team: 1, slot: 0, count: 1, cellIds: [2], node: "aPocket" }),
    ]);
    expect(of(events, "deposit")[0]).toMatchObject({ team: 0, slot: 1, cellId: 3, score: 1, node: "aBase" });
  });

  it("reports every pulse that lands on one victim in the same tick", () => {
    const prev = clone(snapshotMatch(createMatch({ seed: 1 })));
    for (const agent of prev.agents) agent.node = "mid";
    prev.fuel = [
      { id: 1, node: "mid", state: "carried", carrier: { team: 0, slot: 0 } },
      { id: 2, node: "mid", state: "carried", carrier: { team: 0, slot: 0 } },
    ];
    const next = clone(prev);
    next.tick = prev.tick + 1;
    next.fuel = prev.fuel.map((cell) => ({ ...cell, state: "loose", carrier: null }));
    next.agents[0]!.stunTicks = 12;
    next.agents[4]!.abilityCooldown = 240;
    next.agents[5]!.abilityCooldown = 240;
    next.pulses = [
      { tick: next.tick, attacker: { team: 1, slot: 1 }, victim: { team: 0, slot: 0 }, node: "mid", result: "hit", guard: null, stolen: [] },
      { tick: next.tick, attacker: { team: 1, slot: 2 }, victim: { team: 0, slot: 0 }, node: "mid", result: "hit", guard: null, stolen: [] },
    ];
    const events = diffSnapshots(prev, next);
    expect(of(events, "hit").map((event) => event.by)).toEqual([
      { team: 1, slot: 1 },
      { team: 1, slot: 2 },
    ]);
    // Both pulses' cells still come out as one drop.
    expect(of(events, "drop")).toEqual([expect.objectContaining({ team: 0, slot: 0, count: 2 })]);
    const stats = tallyEvents(emptyStats(), events);
    expect(stats[0]).toMatchObject({ timesHit: 2 });
    expect(stats[4]).toMatchObject({ hits: 1 });
    expect(stats[5]).toMatchObject({ hits: 1 });
  });

  it("reports a counter-stun and an enemy pulse on the same disruptor", () => {
    const prev = clone(snapshotMatch(createMatch({ seed: 1 })));
    for (const agent of prev.agents) agent.node = "mid";
    const next = clone(prev);
    next.tick = prev.tick + 1;
    // Team 1 slot 1 pulsed a carrier, team 0 slot 1's guard blocked it and counter-stunned
    // it, and team 0 slot 2 (a disruptor) pulsed it too.
    next.agents[4]!.abilityCooldown = 240;
    next.agents[4]!.stunTicks = 30;
    next.agents[2]!.abilityCooldown = 240;
    next.pulses = [
      { tick: next.tick, attacker: { team: 1, slot: 1 }, victim: { team: 0, slot: 0 }, node: "mid", result: "shield", guard: { team: 0, slot: 1 }, stolen: [] },
      { tick: next.tick, attacker: { team: 0, slot: 1 }, victim: { team: 1, slot: 1 }, node: "mid", result: "hit", guard: null, stolen: [] },
      { tick: next.tick, attacker: { team: 0, slot: 2 }, victim: { team: 1, slot: 1 }, node: "mid", result: "hit", guard: null, stolen: [] },
    ];
    const events = diffSnapshots(prev, next);
    expect(events.map((event) => event.kind)).toEqual(["hit", "hit", "shield"]);
    expect(of(events, "hit").map((event) => [event.team, event.slot, event.by])).toEqual([
      [1, 1, { team: 0, slot: 1 }],
      [1, 1, { team: 0, slot: 2 }],
    ]);
  });

  it("gives a knockdown the victim's recovery length", () => {
    const prev = clone(snapshotMatch(createMatch({ seed: 1 })));
    prev.agents[0]!.node = "midHigh";
    const next = clone(prev);
    next.tick = prev.tick + 1;
    next.agents[0]!.node = "midLow";
    next.agents[0]!.recoveryTicks = 24;
    const [knockdown] = of(diffSnapshots(prev, next), "knockdown");
    expect(knockdown).toMatchObject({ team: 0, slot: 0, from: "midHigh", to: "midLow", recoveryTicks: 24 });
  });

  it("tallies stats and picks an MVP", () => {
    const state = createMatch({ seed: 7 });
    const events = play(state);
    const stats = tallyEvents(emptyStats(), events);
    expect(stats).toHaveLength(6);
    const deposits = stats.reduce((sum, s) => sum + s.deposits, 0);
    expect(deposits).toBe(state.deposited[0] + state.deposited[1]);
    const hitsLanded = stats.reduce((sum, s) => sum + s.hits + s.knockdowns, 0);
    const hitsTaken = stats.reduce((sum, s) => sum + s.timesHit + s.timesKnocked, 0);
    expect(hitsLanded).toBeLessThanOrEqual(hitsTaken);
    if (state.deposited[0] > 0) expect(mostValuable(stats, 0)).not.toBeNull();
    expect(mostValuable(emptyStats(), 1)).toBeNull();
  });
});

describe("match events with kits", () => {
  const lineups: [RoleLineup, RoleLineup][] = [
    [["Collector", "Defender", "Engineer"], ["Runner", "Disruptor", "Disruptor"]],
    [["Engineer", "Support", "Disruptor"], ["Collector", "Defender", "Disruptor"]],
    [["Runner", "Runner", "Disruptor"], ["Engineer", "Engineer", "Support"]],
  ];

  it("reports shields and steals with consistent attribution, and keeps the books", () => {
    let shields = 0;
    let steals = 0;
    for (const [home, away] of lineups) {
      for (const seed of [1, 2, 3]) {
        const state = createMatch({
          seed,
          strategies: [strategyForRoles(home), strategyForRoles(away)],
          kits: [kitsForRoles(home), kitsForRoles(away)],
        });
        const events = play(state);
        for (const event of of(events, "shield")) {
          shields += 1;
          expect(event.guard.team).toBe(event.team);
          expect(event.guard.slot).not.toBe(event.slot);
          expect(event.by.team).not.toBe(event.team);
        }
        for (const event of of(events, "steal")) {
          steals += 1;
          expect(event.from.team).not.toBe(event.team);
          expect(event.count).toBe(event.cellIds.length);
          // The victim's hit by the thief comes first in the same tick (another rival may have hit it too).
          const hits = events.filter(
            (item) => item.kind === "hit" && item.tick === event.tick && item.team === event.from.team && item.slot === event.from.slot,
          );
          const byThief = hits.find((item) => item.kind === "hit" && item.by?.team === event.team && item.by.slot === event.slot);
          expect(byThief).toBeDefined();
          expect(events.indexOf(byThief!)).toBeLessThan(events.indexOf(event));
        }
        // Every point is a deposit event, and every deposited cell was picked up first.
        const deposits = of(events, "deposit");
        expect(deposits.filter((event) => event.team === 0)).toHaveLength(state.deposited[0]);
        expect(deposits.filter((event) => event.team === 1)).toHaveLength(state.deposited[1]);
        const picked = new Set(of(events, "pickup").map((event) => event.cellId));
        for (const deposit of deposits) expect(picked.has(deposit.cellId)).toBe(true);
        // Stats agree with the events.
        const stats = tallyEvents(emptyStats(), events);
        expect(stats.reduce((sum, s) => sum + s.shields, 0)).toBe(of(events, "shield").length);
        expect(stats.reduce((sum, s) => sum + s.steals, 0)).toBe(of(events, "steal").reduce((sum, e) => sum + e.count, 0));
        for (const hit of of(events, "hit")) expect(hit.by).not.toBeNull();
      }
    }
    expect(shields).toBeGreaterThan(0);
    expect(steals).toBeGreaterThan(0);
  });

  it("diffs a hand-built steal and shield", () => {
    const base = snapshotMatch(createMatch({ seed: 1 }));
    const prev = clone(base);
    prev.fuel = [{ id: 7, node: "aPocket", state: "carried", carrier: { team: 0, slot: 0 } }];
    prev.agents[0]!.node = "aPocket";
    prev.agents[3]!.node = "aPocket";
    const next = clone(prev);
    next.tick = prev.tick + 1;
    next.fuel = [{ id: 7, node: "aPocket", state: "carried", carrier: { team: 1, slot: 0 } }];
    next.agents[0]!.stunTicks = 12;
    next.agents[3]!.abilityCooldown = 216;
    next.agents[3]!.carried = 1;
    next.pulses = [
      { tick: next.tick, attacker: { team: 1, slot: 0 }, victim: { team: 0, slot: 0 }, node: "aPocket", result: "hit", guard: null, stolen: [7] },
      { tick: next.tick, attacker: { team: 0, slot: 2 }, victim: { team: 1, slot: 1 }, node: "mid", result: "shield", guard: { team: 1, slot: 2 }, stolen: [] },
      // A stale record from an earlier tick is ignored.
      { tick: prev.tick, attacker: { team: 0, slot: 2 }, victim: { team: 1, slot: 2 }, node: "mid", result: "shield", guard: { team: 1, slot: 1 }, stolen: [] },
    ];
    const events = diffSnapshots(prev, next);
    expect(events.map((event) => event.kind)).toEqual(["hit", "shield", "steal"]);
    expect(of(events, "hit")[0]).toMatchObject({ team: 0, slot: 0, by: { team: 1, slot: 0 } });
    expect(of(events, "shield")[0]).toMatchObject({ team: 1, slot: 1, node: "mid", guard: { team: 1, slot: 2 }, by: { team: 0, slot: 2 } });
    expect(of(events, "steal")[0]).toMatchObject({ team: 1, slot: 0, from: { team: 0, slot: 0 }, count: 1, cellIds: [7], node: "aPocket" });
    const stats = tallyEvents(emptyStats(), events);
    expect(stats[3]).toMatchObject({ steals: 1, hits: 1 });
    expect(stats[0]).toMatchObject({ dropped: 1, timesHit: 1 });
    expect(stats[5]).toMatchObject({ shields: 1 });
    expect(mostValuable(stats, 1)).toEqual({ team: 1, slot: 0 });
  });
});
