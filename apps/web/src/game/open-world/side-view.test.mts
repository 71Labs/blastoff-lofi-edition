/**
 * The side activities on the client (side-view.ts, traversal-view playPrompt, walker getOut):
 * the trial panel and its medals, a finish's card, the reel's meter, the cards a turn-in or a
 * catch puts up, where a cast lands, and at the wheel in a start ring or over a shoal: the prompt
 * (game-core's focus first, "Get out" on a hold) and getting out there, on chapter 1.
 */
import { describe, expect, it } from "vitest";
import { campaign, openWorld } from "@lofi/game-core";
import { CAST_MAX, CAST_MIN, castArc, castLanding, catchRows, medalInReach, medalTargets, meterKey, modalCard, reelMeter, sideCards, trialPanel, trialResult } from "./side-view";
import { fishingPrompt, playPrompt } from "./traversal-view";
import { OpenWalker, SIM_HZ } from "./walker";

const ch = campaign.buildChapter1();
const VR = campaign.CAMPAIGN_VEHICLE_RULES;
const courseIndex = (id: string): number => ch.trials.findIndex((c) => c.id === id);
const COAST = courseIndex(campaign.CH1_TRIAL_IDS.coast);

/** The walker at the wheel of vehicle `id`, moved to (x, z) mm facing `heading`, stopped. */
function atWheel(w: OpenWalker, id: string, x: number, z: number, heading: number): number {
  const s = w.state;
  const i = s.vehicles.findIndex((v) => v.id === id);
  const v = s.vehicles[i]!;
  const spec = openWorld.vehicleSpec(VR, v.kind);
  const y = openWorld.vehicleGround(ch.world, VR, v.kind, x, z, heading, spec.medium === "water" ? ch.world.waterMilli : openWorld.heightAt(ch.world.field, x, z), 0);
  if (y === null) throw new Error(`${id} can't be at (${x}, ${z})`);
  Object.assign(v, { x, y, z, heading, speed: 0, steer: 0, driven: true });
  s.player.mode = "drive";
  s.player.modeData = { kind: "drive", vehicle: i };
  Object.assign(s.player.body, { x, y, z, vy: 0, mode: "land" });
  campaign.syncWorld(ch, s);
  return i;
}

const tick = (w: OpenWalker, n = 1) => {
  for (let k = 0; k < n; k += 1) w.step();
};

describe("trials on the HUD", () => {
  it("lists a course's medals gold first and says which the clock can still make", () => {
    const c = ch.trials[COAST]!;
    const m = c.medals!;
    expect(medalTargets(c).map((t) => [t.medal, t.ticks])).toEqual([
      [3, m.gold],
      [2, m.silver],
      [1, m.bronze],
    ]);
    expect(medalInReach(c, 0)).toBe(3);
    expect(medalInReach(c, m.gold + 1)).toBe(2);
    expect(medalInReach(c, m.bronze)).toBe(1);
    expect(medalInReach(c, m.bronze + 1)).toBe(0);
    expect(medalTargets({})).toEqual([]);
  });

  it("shows a driving trial's gates, its clock's medal and the finish card with a first medal's scrap", () => {
    const c = ch.trials[COAST]!;
    const s = campaign.createWorldState(ch);
    expect(trialPanel(ch, s)).toBeNull();
    s.trial = { id: COAST, active: true, next: 2, startTick: s.tick, bestTicks: -1, lastTicks: -1 };
    const p = trialPanel(ch, s)!;
    expect(p).toMatchObject({ course: COAST, drive: true, gates: c.checkpoints.length, next: 2, progress: `Gate 3 of ${c.checkpoints.length}`, best: -1, reach: 3 });
    s.trial.next = c.checkpoints.length - 1;
    expect(trialPanel(ch, s)!.progress).toBe("Finish");
    const ticks = c.medals!.silver - 10;
    const finish: campaign.WorldEvent = { kind: "trial-finish", index: COAST, ticks };
    const r = trialResult(ch, finish, [finish, { kind: "trial-medal", index: COAST, id: c.id, amount: 2 }, { kind: "item", index: -1, id: "scrap", amount: 25 }], -1)!;
    expect(r).toMatchObject({ medal: 2, newMedal: true, scrap: 25, best: ticks, newBest: true });
    // Slower than the best and no new medal: no scrap, the old best.
    const again = trialResult(ch, { ...finish, ticks: ticks + 5 }, [], ticks)!;
    expect(again).toMatchObject({ medal: 2, newMedal: false, scrap: 0, best: ticks, newBest: false });
  });
});

describe("fishing on the HUD", () => {
  const view = (o: Partial<campaign.FishingView>): campaign.FishingView => ({ shoal: "pier-shallows", name: "Pier shallows", phase: "reel", boat: false, tension: 450, tensionMin: 120, tensionMax: 900, progress: 0, running: false, ticks: 0, hookLeft: -1, ...o });

  it("puts the safe band at 120 to 900 and says where the tension sits", () => {
    const m = reelMeter(view({ tension: 450, progress: 500 }), 60);
    expect(m).toMatchObject({ min: 0.12, max: 0.9, tension: 0.45, zone: "safe", progress: 0.5, hook: -1 });
    expect(reelMeter(view({ tension: 110 }), 60).zone).toBe("slack");
    expect(reelMeter(view({ tension: 880, running: true }), 60)).toMatchObject({ zone: "strain", running: true });
    // Waiting or on a bite the tension doesn't count; the bite's window drains.
    expect(reelMeter(view({ phase: "wait", tension: 0 }), 60).zone).toBe("safe");
    expect(reelMeter(view({ phase: "bite", hookLeft: 30 }), 60).hook).toBeCloseTo(0.5);
    // The key moves in whole steps.
    expect(meterKey(reelMeter(view({ tension: 451 }), 60))).toBe(meterKey(reelMeter(view({ tension: 452 }), 60)));
    expect(meterKey(null)).toBe("");
  });

  it("prompts Hook it on a bite, Reel (held) on the hook, Reel in while it waits", () => {
    const s = campaign.createWorldState(ch);
    expect(fishingPrompt(s)).toBeNull();
    s.side.fishing = { shoal: 0, vehicle: -1, phase: "wait", castTick: 0, biteTick: 99, hookTick: -1, species: 0, tension: 0, progress: 0, hp: 100 };
    expect(fishingPrompt(s)).toEqual({ interact: null, drop: "Reel in" });
    s.side.fishing.phase = "bite";
    expect(playPrompt(ch, s)).toEqual({ interact: "Hook it", drop: "Reel in" });
    s.side.fishing.phase = "reel";
    expect(playPrompt(ch, s)).toEqual({ interact: "Reel", drop: "Let it go", hold: 0 });
  });

  it("lands the float toward the shoal, 4 to 9 m out, and flies it there in an arc", () => {
    const far = castLanding({ x: 0, z: 0 }, { x: 0, z: 30 }, 0, -1);
    expect(far).toEqual({ x: 0, y: -1, z: CAST_MAX });
    const near = castLanding({ x: 0, z: 0 }, { x: 5, z: 0 }, 0, -1);
    expect(near.x).toBeCloseTo(5);
    // In the shoal (a boat over it): straight ahead.
    const ahead = castLanding({ x: 0, z: 0 }, { x: 1, z: 1 }, Math.PI / 2, 0);
    expect(ahead.x).toBeCloseTo((CAST_MIN + CAST_MAX) / 2);
    expect(Math.abs(ahead.z)).toBeLessThan(1e-9);
    const out = { x: 0, y: 0, z: 0 };
    expect(castArc({ x: 0, y: 2, z: 0 }, { x: 0, y: 0, z: 8 }, 0.5, 2.5, out)).toEqual({ x: 0, y: 3.5, z: 4 });
    expect(castArc({ x: 0, y: 2, z: 0 }, { x: 0, y: 0, z: 8 }, 1, 2.5, out)).toEqual({ x: 0, y: 0, z: 8 });
  });

  it("keeps the catch log's species secret until caught", () => {
    const s = campaign.createWorldState(ch);
    const rows = catchRows(ch, s);
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.name === null && r.caught === 0 && r.where.length > 0)).toBe(true);
    s.side.catches[2] = 3;
    const after = catchRows(ch, s);
    expect(after[2]).toMatchObject({ name: ch.fishing!.species[2]!.name, caught: 3 });
  });
});

describe("the side's cards", () => {
  it("puts up a catch card (new species: its scrap), Boulder's lore with the fragments it took, and a skin", () => {
    const sp = ch.fishing!.species[4]!;
    const cards = sideCards(ch, [
      { kind: "fish-catch", index: 4, id: sp.id, amount: 1, text: "new" },
      { kind: "lore", index: 0, id: campaign.CH1_LORE_IDS.rollCall },
      { kind: "cosmetic", index: -1, id: campaign.CH1_COSMETICS.signal },
      { kind: "fish-catch", index: 4, id: sp.id, amount: 2 },
    ]);
    expect(cards.map((c) => c.kind)).toEqual(["catch", "lore", "skin", "catch"]);
    expect(cards[0]).toMatchObject({ name: sp.name, first: true, scrap: sp.scrap, caught: 1 });
    expect(cards[1]).toMatchObject({ title: "The roll call", from: "boulder", fromName: "Boulder", fragments: 8 });
    expect(cards[2]).toMatchObject({ kind: "skin", name: "Signal hum" });
    expect(cards[3]).toMatchObject({ first: false, scrap: 0, caught: 2 });
    expect(cards.map(modalCard)).toEqual([false, true, true, false]);
    // Pema's network isn't one of Boulder's decodes.
    const net = sideCards(ch, [{ kind: "lore", index: 3, id: campaign.CH1_LORE_IDS.network }])[0]!;
    expect(net).toMatchObject({ fromName: "Pema", fragments: null });
  });
});

describe("at the wheel in a start ring", () => {
  it("prompts Start trial first (Get out held), starts it on a press, and gets out on a hold", () => {
    const c = ch.trials[COAST]!;
    const w = new OpenWalker(ch, c.start.x / 1000, c.start.z / 1000);
    const heading = openWorld.headingToward(c.checkpoints[0]!.x - c.start.x, c.checkpoints[0]!.z - c.start.z);
    const i = atWheel(w, "car-motor-pool-1", c.start.x, c.start.z, heading);
    tick(w);
    expect(campaign.driveTrialInReach(ch, w.state)).toBe(COAST);
    expect(playPrompt(ch, w.state)).toEqual({ interact: "Start trial", drop: null, holdOut: "Get out" });
    // A press: the trial starts (you stay at the wheel).
    w.interact();
    tick(w);
    expect(w.state.trial).toMatchObject({ id: COAST, active: true });
    expect(w.driving).toBe(i);
    expect(playPrompt(ch, w.state)).toEqual({ interact: "Restart trial", drop: "Quit trial", holdOut: "Get out" });
    // Held: out, the car parked where it stood, the trial over.
    w.getOut();
    tick(w);
    expect(w.driving).toBe(-1);
    expect(w.mode).not.toBe("drive");
    expect(w.state.vehicles[i]).toMatchObject({ driven: false, speed: 0 });
    expect(w.state.trial.active).toBe(false);
    expect(w.log.some((e) => e.kind === "vehicle-exit")).toBe(true);
    // Away from a ring at the wheel: Get out as ever.
    w.interact();
    w.advance(2 / SIM_HZ + 1e-6);
    expect(w.driving).toBe(i);
    Object.assign(w.state.vehicles[i]!, { x: c.start.x + 40_000 });
    expect(playPrompt(ch, w.state)).toEqual({ interact: "Get out", drop: null });
  });

  it("casts from a boat over a shoal on a press, and gets out on a hold", () => {
    const shoal = ch.fishing!.shoals.find((s) => s.from === "boat")!;
    const w = new OpenWalker(ch, shoal.x / 1000, shoal.z / 1000);
    campaign.setFlag(w.state.flags, campaign.CH1_FISHING_FLAG);
    const i = atWheel(w, "boat-coconut-cove", shoal.x, shoal.z, 0);
    tick(w);
    expect(playPrompt(ch, w.state)).toEqual({ interact: "Cast", drop: null, holdOut: "Get out" });
    w.getOut();
    tick(w);
    expect(w.driving).toBe(-1);
    expect(w.state.side.fishing).toBeNull();
    expect(w.state.vehicles[i]!.speed).toBe(0);
  });
});
