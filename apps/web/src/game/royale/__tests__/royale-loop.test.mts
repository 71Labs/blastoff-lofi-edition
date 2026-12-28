/**
 * The royale match loop (session/royale-loop.ts), headless with a fake clock: it waits on the
 * rocket until start, steps at 30 Hz from real time with an accumulator, keeps the previous
 * and current tick for drawing, latches your input, pauses, publishes the HUD, and plays a
 * whole match to one winner. The loop is a thin driver over game-core, so its ticks must be
 * exactly what stepRoyale with the same inputs gives.
 */
import { BUTTON, royale, type ManualInput } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { RoyaleLoop } from "../session/royale-loop";
import { PLAYER_INDEX, ROYALE_ENTRANT_COUNT, VEHICLE_STRIDE, royaleDifficulties, royaleEntrants } from "../session/royale-logic";

const STEP_MS = 1000 / 30;

function clock(loop: RoyaleLoop, start = 1000) {
  let now = start;
  loop.advance(now);
  return {
    /** Advances by whole ticks (a hair long each, so float error never drops one), one per frame. */
    ticks(count: number) {
      for (let i = 0; i < count; i += 1) {
        now += STEP_MS + 1e-6;
        loop.advance(now);
      }
    },
    ms(value: number) {
      now += value;
      loop.advance(now);
    },
  };
}

describe("royale loop", () => {
  it("waits on the rocket until the drop starts, then steps at 30 Hz", () => {
    const loop = new RoyaleLoop({ seed: 11 });
    const t = clock(loop);
    t.ticks(30);
    expect(loop.status).toBe("ready");
    expect(loop.state.tick).toBe(0);
    loop.start();
    t.ms(0);
    t.ticks(30);
    expect(loop.status).toBe("live");
    expect(loop.state.tick).toBe(30);
    // Half a tick on: drawn halfway.
    t.ms(STEP_MS / 2);
    expect(loop.state.tick).toBe(30);
    expect(loop.alpha).toBeGreaterThan(0.45);
    expect(loop.alpha).toBeLessThan(0.55);
    // A long hitch doesn't fast-forward: at most a quarter second.
    t.ms(5000);
    expect(loop.state.tick).toBeLessThanOrEqual(30 + 8);
  });

  it("keeps the previous and current tick of every body", () => {
    const loop = new RoyaleLoop({ seed: 3 });
    const t = clock(loop);
    loop.start();
    t.ms(0);
    t.ticks(5);
    const before = loop.state.bodies.map((b) => [b.x, b.y, b.z]);
    t.ticks(1);
    loop.state.bodies.forEach((b, i) => {
      expect([loop.prev[i * 3], loop.prev[i * 3 + 1], loop.prev[i * 3 + 2]]).toEqual(before[i]);
      expect([loop.curr[i * 3], loop.curr[i * 3 + 1], loop.curr[i * 3 + 2]]).toEqual([b.x, b.y, b.z]);
    });
    // Everyone left the rocket and is gliding down.
    expect(loop.state.bodies.every((b) => b.stage === "glide" && b.y < 60_000)).toBe(true);
  });

  it("plays exactly the ticks game-core plays for the same inputs", () => {
    const seed = 21;
    const loop = new RoyaleLoop({ seed });
    const reference = royale.createRoyaleMatch(seed, royaleEntrants());
    const bots = royale.createRoyaleBots(reference, royaleDifficulties(seed));
    // The bots play the level the seed draws, and the HUD says which.
    expect(loop.level).toBe(royale.royaleLevelForSeed(seed));
    expect(loop.getHud().level).toBe(loop.level);
    const input: ManualInput = { moveX: 40, moveZ: 127, aim: 10, buttons: BUTTON.sprint };
    const t = clock(loop);
    loop.start();
    t.ms(0);
    for (let i = 0; i < 400; i += 1) {
      loop.setInput(input);
      t.ticks(1);
      const inputs = royale.botInputs(bots, reference);
      inputs[PLAYER_INDEX] = input;
      royale.stepRoyale(reference, inputs);
    }
    expect(loop.state.tick).toBe(400);
    expect(royale.royaleStateHash(loop.state)).toBe(royale.royaleStateHash(reference));
  });

  it("latches a tap shorter than a tick, once", () => {
    const loop = new RoyaleLoop({ seed: 5 });
    const t = clock(loop);
    loop.start();
    t.ms(0);
    // Land first.
    loop.fastForward(30 * 15);
    expect(loop.player.stage).toBe("ground");
    const still: ManualInput = { moveX: 0, moveZ: 0, aim: 0, buttons: 0 };
    loop.setInput({ ...still, buttons: BUTTON.jump });
    loop.setInput(still);
    t.ticks(1);
    expect(loop.player.airborne).toBe(true);
    t.ticks(40);
    expect(loop.player.airborne).toBe(false);
  });

  it("stops the clock while paused and resumes without a jump", () => {
    const loop = new RoyaleLoop({ seed: 8 });
    const t = clock(loop);
    loop.start();
    t.ms(0);
    t.ticks(10);
    loop.setPaused(true);
    t.ticks(100);
    t.ms(4000);
    expect(loop.state.tick).toBe(10);
    expect(loop.getHud().paused).toBe(true);
    loop.setPaused(false);
    t.ms(4000);
    t.ticks(3);
    expect(loop.state.tick).toBe(13);
  });

  it("holds the same match through graphics loss even if Pause is dismissed", () => {
    const loop = new RoyaleLoop({ seed: 8 });
    const t = clock(loop);
    loop.start(); t.ms(0); t.ticks(10);
    const state = loop.state;
    loop.setBlocked(true);
    loop.setPaused(true); loop.setPaused(false);
    t.ms(20_000); t.ticks(100);
    expect(loop.state.tick).toBe(10);
    expect(loop.state).toBe(state);
    loop.setBlocked(false);
    t.ms(0); t.ticks(3);
    expect(loop.state.tick).toBe(13);
    loop.setPaused(true);
    loop.setBlocked(true); loop.setBlocked(false);
    t.ticks(10);
    expect(loop.state.tick).toBe(13); // Recovering graphics must not dismiss a user pause.
  });

  it("publishes the HUD on time and at once on what matters", () => {
    const loop = new RoyaleLoop({ seed: 9 });
    let publishes = 0;
    loop.subscribe(() => {
      publishes += 1;
    });
    const t = clock(loop);
    const first = loop.getHud();
    expect(first.status).toBe("ready");
    loop.start();
    t.ms(0);
    expect(loop.getHud().status).toBe("live");
    publishes = 0;
    t.ticks(30);
    // Ten a second, give or take one.
    expect(publishes).toBeGreaterThanOrEqual(9);
    expect(publishes).toBeLessThanOrEqual(12);
    // Snapshots are stable between publishes (useSyncExternalStore).
    expect(loop.getHud()).toBe(loop.getHud());
  });

  it("collects each frame's events and remembers shots, hits and knockouts", () => {
    const loop = new RoyaleLoop({ seed: 7 });
    loop.setAutopilot("hard");
    const t = clock(loop);
    loop.start();
    t.ms(0);
    const seen: royale.RoyaleEvent["kind"][] = [];
    loop.onEvent((event) => seen.push(event.kind));
    let framed = 0;
    for (let i = 0; i < 30 * 60 * 3 && loop.state.knockouts.length === 0; i += 1) {
      t.ticks(1);
      framed += loop.frameEvents.length;
    }
    expect(seen).toContain("land");
    expect(framed).toBe(seen.length);
    expect(seen).toContain("shot");
    expect(Array.from(loop.lastShotTick).some((tick) => tick > 0)).toBe(true);
    expect(Array.from(loop.lastHitTick).some((tick) => tick > 0)).toBe(true);
    if (loop.state.knockouts.length > 0) expect(loop.outTick[loop.state.knockouts[0]!.victim]).toBe(loop.state.knockouts[0]!.tick);
  });

  it("plays a whole match to one winner, the autopilot driving you", () => {
    const loop = new RoyaleLoop({ seed: 12 });
    loop.setAutopilot("medium");
    expect(loop.autopilot).toBe(true);
    loop.fastForward(30 * 60 * 12);
    expect(loop.status).toBe("over");
    const result = loop.state.result!;
    expect(result).not.toBeNull();
    expect([...result.placements].sort((a, b) => a - b)).toEqual(Array.from({ length: ROYALE_ENTRANT_COUNT }, (_, i) => i + 1));
    const hud = loop.getHud();
    expect(hud.status).toBe("over");
    expect(hud.placement).toBe(result.placements[PLAYER_INDEX]);
    expect(hud.won).toBe(result.winner === PLAYER_INDEX);
    // The match is over: nothing more steps.
    const tick = loop.state.tick;
    loop.fastForward(100);
    expect(loop.state.tick).toBe(tick);
  });

  it("swims where you're put in deep water, and says why fire does nothing there", () => {
    const loop = new RoyaleLoop({ seed: 5, drop: 0 });
    loop.start();
    while (loop.player.stage === "glide") loop.fastForward(1);
    // The open sea north of the island, and a cliff nobody can stand on.
    expect(loop.teleport(0, -112)).toBe(true);
    const me = loop.player;
    expect(me.swimming).toBe(true);
    expect(me.y).toBe(royale.WATER_LEVEL_MILLI - loop.state.rules.swimDepthMilli);
    expect(Array.from(loop.prev.subarray(0, 3))).toEqual([me.x, me.y, me.z]);
    expect(loop.teleport(1000, 0)).toBe(false);
    const t = clock(loop);
    loop.setInput({ moveX: 0, moveZ: 0, aim: 0, buttons: BUTTON.fire });
    t.ticks(3);
    expect(me.shotsFired).toBe(0);
    expect(loop.getHud()).toMatchObject({ swimming: true, fireBlocked: "swimming" });
    // Let go: the reason shows a moment longer, then clears.
    loop.setInput({ moveX: 0, moveZ: 0, aim: 0, buttons: 0 });
    t.ticks(45);
    expect(loop.getHud().fireBlocked).toBeNull();
    expect(loop.getHud().swimming).toBe(true);
  });

  it("climbs a ladder you walk into, says why fire does nothing there, and stands you on the top", () => {
    const loop = new RoyaleLoop({ seed: 5, drop: 0 });
    loop.start();
    while (loop.player.stage === "glide") loop.fastForward(1);
    const climb = royale.world().climbs.findIndex((c) => c.id.startsWith("climb-lookout"));
    const ladder = royale.world().climbs[climb]!.ladder;
    const [nx, nz] = royale.FACE_DIRS[ladder.facing]!;
    expect(loop.teleport((ladder.x + nx * 400) / 1000, (ladder.z + nz * 400) / 1000)).toBe(true);
    const me = loop.player;
    const t = clock(loop);
    loop.setInput({ moveX: -nx * 127, moveZ: -nz * 127, aim: 0, buttons: 0 });
    t.ticks(10);
    expect(me.climbing).toBe(climb);
    loop.setInput({ moveX: -nx * 127, moveZ: -nz * 127, aim: 0, buttons: BUTTON.fire });
    t.ticks(3);
    expect(me.shotsFired).toBe(0);
    expect(loop.getHud()).toMatchObject({ climbing: true, fireBlocked: "climbing" });
    loop.setInput({ moveX: -nx * 127, moveZ: -nz * 127, aim: 0, buttons: 0 });
    t.ticks(90);
    expect(me.climbing).toBe(-1);
    expect(me.y).toBe(ladder.top);
    expect(loop.getHud()).toMatchObject({ climbing: false, onTop: true });
  });

  it("keeps every car's last two ticks, gets you in and out with the use button, and knows who drove a wreck", () => {
    const loop = new RoyaleLoop({ seed: 12, drop: 0 });
    loop.start();
    while (loop.player.stage === "glide") loop.fastForward(1);
    const cars = loop.state.vehicles;
    expect(cars.length).toBe(loop.state.rules.vehicleCount);
    expect(loop.vehicleCurr.length).toBe(cars.length * VEHICLE_STRIDE);
    // An SUV: the base car, so its health is rules.vehicleHealth.
    const id = cars.findIndex((c) => c.kind === "suv");
    const car = cars[id]!;
    expect(Array.from(loop.vehicleCurr.subarray(id * VEHICLE_STRIDE, (id + 1) * VEHICLE_STRIDE))).toEqual([car.x, car.y, car.z, car.heading]);
    // Beside it (its left side, else its right), then the use button.
    const me = loop.player;
    const placed = [1024, -1024].some((turn) => {
      const [hx, hz] = royale.headingVector(car.heading + turn);
      return loop.teleport((car.x + (hx * 2000) / 4096) / 1000, (car.z + (hz * 2000) / 4096) / 1000);
    });
    expect(placed).toBe(true);
    loop.fastForward(1);
    expect(loop.getHud().canEnter).toBe(id);
    const seen: royale.RoyaleEvent[] = [];
    const drivers: number[] = [];
    loop.onEvent((event) => {
      seen.push(event);
      if (event.kind === "vehicle") drivers.push(loop.vehicleDriver[event.vehicle]!);
    });
    loop.setInput({ moveX: 0, moveZ: 0, aim: 0, buttons: royale.ROYALE_USE_BUTTON });
    loop.fastForward(1);
    loop.setInput({ moveX: 0, moveZ: 0, aim: 0, buttons: 0 });
    loop.fastForward(1);
    expect(me.vehicle).toBe(id);
    expect(loop.vehicleDriver[id]).toBe(PLAYER_INDEX);
    expect(loop.getHud()).toMatchObject({ vehicle: id, carHealth: loop.state.rules.vehicleHealth, canEnter: -1 });
    // At the wheel you can't be teleported (the car carries you).
    expect(loop.teleport(0, 0)).toBe(false);
    // Throttle: the car moves, and its previous tick trails its current one.
    loop.setInput({ moveX: 0, moveZ: 127, aim: 0, buttons: 0 });
    loop.fastForward(8);
    const o = id * VEHICLE_STRIDE;
    expect(loop.vehicleCurr[o]).toBe(car.x);
    expect(loop.vehicleCurr[o + 2]).toBe(car.z);
    expect(Math.hypot(loop.vehicleCurr[o]! - loop.vehiclePrev[o]!, loop.vehicleCurr[o + 2]! - loop.vehiclePrev[o + 2]!)).toBeGreaterThan(0);
    // Shots the car soaks are its own, not a flinch on you.
    const hitTick = loop.lastHitTick[PLAYER_INDEX];
    // A wreck: its event still sees you at the wheel, the exit after it doesn't.
    car.health = 1;
    const shooter = loop.state.bodies.find((b, i) => i !== PLAYER_INDEX && b.stage !== "out")!;
    Object.assign(shooter, { stage: "ground", diving: false, steering: false, x: car.x + 6000, z: car.z, y: car.y, fireCooldown: 0, airborne: false, swimming: false, climbing: -1, vehicle: -1, frozenTicks: 0 });
    royale.giveWeapon(loop.state, shooter, royale.WEAPON_CLASSES.indexOf("assault"), 3);
    loop.setInput({ moveX: 0, moveZ: 0, aim: 0, buttons: 0 });
    for (let i = 0; i < 300 && car.wreckedTick === null; i += 1) loop.fastForward(1);
    expect(car.wreckedTick).not.toBeNull();
    const wreck = seen.findIndex((e) => e.kind === "vehicle" && e.action === "wreck");
    const exit = seen.findIndex((e, i) => i > wreck && e.kind === "vehicle" && e.action === "exit");
    expect(wreck).toBeGreaterThan(-1);
    expect(exit).toBeGreaterThan(wreck);
    const vehicleEvents = seen.filter((e) => e.kind === "vehicle");
    expect(drivers[vehicleEvents.findIndex((e) => e.kind === "vehicle" && e.action === "wreck")]).toBe(PLAYER_INDEX);
    expect(drivers[vehicleEvents.findIndex((e) => e.kind === "vehicle" && e.action === "exit")]).toBe(-1);
    expect(me.vehicle).toBe(-1);
    expect(loop.vehicleHitTick[id]).toBeGreaterThan(-1);
    expect(loop.lastHitTick[PLAYER_INDEX]).toBeGreaterThanOrEqual(hitTick);
  });

  it("stands you still when nobody drives (you never spoke) and when input is let go", () => {
    const loop = new RoyaleLoop({ seed: 4 });
    loop.fastForward(30 * 15);
    const me = loop.player;
    const at = [me.x, me.z];
    loop.fastForward(10);
    expect([me.x, me.z]).toEqual(at);
    loop.setInput({ moveX: 0, moveZ: 127, aim: 0, buttons: 0 });
    loop.fastForward(10);
    expect(me.z).not.toBe(at[1]);
    loop.releaseInput();
    const held = [me.x, me.z];
    loop.fastForward(10);
    expect([me.x, me.z]).toEqual(held);
  });
});
