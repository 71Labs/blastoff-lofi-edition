/**
 * Game feel rules (hud/feel-model.ts): which events buzz the phone, when the scene holds a
 * frame, and the competitive callouts; plus the countdown's objective (hud-model.ts).
 */
import { describe, expect, it } from "vitest";
import type { BattleEvent } from "../../contracts";
import { battleObjective, centerMessage, type CenterInput } from "../hud-model";
import {
  CALLOUT_MIN_MS,
  CalloutTracker,
  HAPTICS,
  STREAK_GAP_TICKS,
  hapticFor,
  hitStopFor,
  replacesCallout,
  type FeelContext,
} from "./feel-model";

const you: FeelContext = { playerTeam: 0, controlledSlot: 0 };

const pickup = (team: 0 | 1, slot: 0 | 1 | 2, tick = 10, carrying = 1): BattleEvent => ({ kind: "pickup", tick, team, slot, cellId: tick, node: "mid", carrying });
const deposit = (team: 0 | 1, score: number, tick = 10, slot: 0 | 1 | 2 = 0): BattleEvent => ({ kind: "deposit", tick, team, slot, cellId: tick, node: team === 0 ? "aBase" : "bBase", score });
const shot = (result: "miss" | "hit" | "knockdown" | "shield", team: 0 | 1 = 0, slot: 0 | 1 | 2 = 0): BattleEvent => ({
  kind: "shot",
  tick: 5,
  team,
  slot,
  aim: 0,
  from: { x: 0, y: 0, z: 0 },
  to: { x: 0, y: 0, z: 1000 },
  target: result === "miss" ? null : { team: team === 0 ? 1 : 0, slot: 1 },
  result,
});
const knockdown = (team: 0 | 1, slot: 0 | 1 | 2, by: { team: 0 | 1; slot: 0 | 1 | 2 } | null): BattleEvent => ({
  kind: "knockdown",
  tick: 5,
  team,
  slot,
  from: "midHigh",
  to: "midLow",
  by,
  recoveryTicks: 60,
});

describe("hapticFor", () => {
  it("buzzes lightly for your own pickups and deposits", () => {
    expect(hapticFor(pickup(0, 0), you)).toBe(HAPTICS.pickup);
    expect(hapticFor(deposit(0, 3), you)).toBe(HAPTICS.deposit);
    // A teammate's pickup, a rival's deposit: still.
    expect(hapticFor(pickup(0, 1), you)).toBeNull();
    expect(hapticFor(deposit(1, 3), you)).toBeNull();
  });

  it("confirms your shot landing with a double tap, harder for a knockdown, and nothing for a miss", () => {
    expect(hapticFor(shot("hit"), you)).toEqual(HAPTICS.hitConfirm);
    expect(hapticFor(shot("knockdown"), you)).toEqual(HAPTICS.knockConfirm);
    expect(hapticFor(shot("miss"), you)).toBeNull();
    expect(hapticFor(shot("shield"), you)).toBeNull();
    expect(hapticFor(shot("hit", 1), you)).toBeNull();
  });

  it("buzzes when you're hit or knocked down, and on the launch", () => {
    expect(hapticFor({ kind: "hit", tick: 1, team: 0, slot: 0, node: "mid", by: null }, you)).toBe(HAPTICS.hurt);
    expect(hapticFor(knockdown(0, 0, { team: 1, slot: 2 }), you)).toBe(HAPTICS.knocked);
    // A teammate's hit isn't yours.
    expect(hapticFor({ kind: "hit", tick: 1, team: 0, slot: 2, node: "mid", by: null }, you)).toBeNull();
    expect(hapticFor({ kind: "launch", tick: 1, team: 1 }, you)).toEqual(HAPTICS.launch);
  });

  it("ticks for an ability that went off, not a Freeze that found nobody", () => {
    expect(hapticFor({ kind: "ability", tick: 1, team: 0, slot: 0, ability: "fly", target: null }, you)).toBe(HAPTICS.ability);
    expect(hapticFor({ kind: "ability", tick: 1, team: 0, slot: 0, ability: "freeze", target: null }, you)).toBeNull();
  });
});

describe("hitStopFor", () => {
  it("holds only for a knockdown you land or take", () => {
    expect(hitStopFor(knockdown(1, 1, { team: 0, slot: 0 }), you)).toBe(true);
    expect(hitStopFor(knockdown(0, 0, { team: 1, slot: 1 }), you)).toBe(true);
    expect(hitStopFor(knockdown(1, 1, { team: 0, slot: 2 }), you)).toBe(false);
    expect(hitStopFor(knockdown(0, 1, null), you)).toBe(false);
    expect(hitStopFor({ kind: "hit", tick: 1, team: 0, slot: 0, node: "mid", by: null }, you)).toBe(false);
  });
});

describe("CalloutTracker", () => {
  it("calls lead changes both ways, with the score", () => {
    const tracker = new CalloutTracker(you, 20);
    expect(tracker.push(deposit(0, 1))).toMatchObject({ kind: "lead", title: "You took the lead", detail: "1–0", tone: "good" });
    // Still ahead: nothing new.
    expect(tracker.push(deposit(0, 2))).toBeNull();
    expect(tracker.push(deposit(1, 1))).toBeNull();
    expect(tracker.push(deposit(1, 2))).toBeNull(); // level
    expect(tracker.push(deposit(1, 3))).toMatchObject({ kind: "lostLead", title: "Rival took the lead", detail: "2–3", tone: "bad" });
    expect(tracker.push(deposit(0, 3))).toBeNull(); // level again
    expect(tracker.push(deposit(0, 4))).toMatchObject({ kind: "lead" });
  });

  it("warns when the rival needs 3, then 1, once each, and says when you need 1", () => {
    const tracker = new CalloutTracker(you, 20);
    for (let s = 1; s <= 16; s += 1) tracker.push(deposit(1, s));
    expect(tracker.push(deposit(1, 17))).toMatchObject({ kind: "rivalClose", title: "Rival needs 3" });
    expect(tracker.push(deposit(1, 18))).toBeNull();
    expect(tracker.push(deposit(1, 19))).toMatchObject({ kind: "rivalMatchPoint", title: "Rival needs 1" });
    for (let s = 1; s <= 18; s += 1) tracker.push(deposit(0, s));
    expect(tracker.push(deposit(0, 19))).toMatchObject({ kind: "matchPoint", title: "One more to win" });
  });

  it("calls only the more important news when one deposit makes two", () => {
    const tracker = new CalloutTracker(you, 20);
    for (let s = 1; s <= 16; s += 1) tracker.push(deposit(0, s));
    for (let s = 1; s <= 16; s += 1) tracker.push(deposit(1, s));
    // 16–17: the rival leads and needs 3; the warning wins.
    expect(tracker.push(deposit(1, 17))?.kind).toBe("rivalClose");
  });

  it("says nothing about countdowns in overtime (the next deposit wins)", () => {
    const tracker = new CalloutTracker(you, 20);
    tracker.push({ kind: "overtime", tick: 2700 });
    expect(tracker.push(deposit(1, 19))?.kind).toBe("lostLead");
  });

  it("counts your quick pickups as a streak and resets it on a drop, a deposit or a switch", () => {
    const tracker = new CalloutTracker(you, 20);
    expect(tracker.push(pickup(0, 0, 100, 1))).toBeNull();
    expect(tracker.push(pickup(0, 0, 130, 2))).toMatchObject({ kind: "streak", title: "Double grab", detail: null });
    expect(tracker.push(pickup(0, 0, 160, 3))).toMatchObject({ title: "Triple grab", detail: "Full load · bank it" });
    // Too slow: a new streak.
    tracker.push(deposit(0, 3, 200));
    expect(tracker.push(pickup(0, 0, 210, 1))).toBeNull();
    expect(tracker.push(pickup(0, 0, 210 + STREAK_GAP_TICKS + 1, 2))).toBeNull();
    // A teammate's pickup isn't yours.
    expect(tracker.push(pickup(0, 1, 400))).toBeNull();
    tracker.setControlledSlot(1);
    expect(tracker.push(pickup(0, 1, 410))).toBeNull();
    expect(tracker.push(pickup(0, 1, 420, 2))?.title).toBe("Double grab");
  });

  it("lets a more important call replace one still on screen, and anything after a moment", () => {
    const streak = { kind: "streak", title: "Double grab", detail: null, tone: "good", priority: 1, tick: 1 } as const;
    const warning = { kind: "rivalMatchPoint", title: "Rival needs 1", detail: null, tone: "bad", priority: 5, tick: 2 } as const;
    expect(replacesCallout(null, 0, streak)).toBe(true);
    expect(replacesCallout(streak, 100, warning)).toBe(true);
    expect(replacesCallout(warning, 100, streak)).toBe(false);
    expect(replacesCallout(warning, CALLOUT_MIN_MS, streak)).toBe(true);
  });
});

describe("the countdown's objective", () => {
  const intro: CenterInput = {
    status: "intro",
    loading: false,
    countdown: 3,
    tick: 0,
    phase: "regulation",
    secondsLeft: 90,
    outcome: "pending",
    playerTeam: 0,
    fuelToWin: 20,
  };

  it("puts the goal under 3, 2, 1 and under the loading card", () => {
    const message = centerMessage(intro);
    expect(message).toMatchObject({ kind: "countdown", title: "3", detail: "Grab fuel · bring it to your rocket · first to 20" });
    expect(message?.kind === "countdown" ? message.objective.map((step) => step.text) : []).toEqual(["Grab fuel", "Bring it to your rocket", "First to 20"]);
    const loading = centerMessage({ ...intro, loading: true });
    expect(loading?.kind === "loading" ? loading.objective?.length : 0).toBe(3);
    // Reloading mid-battle: no goal (they know it by then).
    const reload = centerMessage({ ...intro, status: "live", loading: true, tick: 300 });
    expect(reload?.kind === "loading" ? reload.objective : "x").toBeNull();
  });

  it("follows the ruleset's target and stays the same object between HUD publishes", () => {
    expect(battleObjective(12).sentence).toContain("first to 12");
    expect(battleObjective(20)).toBe(battleObjective(20));
    expect(battleObjective()).toBe(battleObjective(20));
  });
});
