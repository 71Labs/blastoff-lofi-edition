/**
 * The royale match loop (docs/ROYALE.md, build step 4): one game-core royale match
 * outside React, stepped at 30 Hz from performance.now().
 *
 * - advance(now) adds real elapsed time to an accumulator and plays whole ticks: the bots'
 *   inputs (game-core bots.ts, every bot at the level the seed draws: `level`) plus yours (the latched controller frame, setInput: the guns'
 *   reload and a slot latch like the one-shot buttons; aim in, the rise and the fine aim are held), then
 *   stepRoyale. It keeps every body's position (and every car's centre and heading) at the
 *   previous and the current tick, and `alpha` (how far into the next tick the clock is), so
 *   the scene draws between them.
 * - The match waits on the rocket ("ready") until start(), the drop. pause stops the clock.
 * - Events from the ticks of the last advance are in `frameEvents` (the scene's tracers and
 *   hit flashes read them once a frame) and go to onEvent listeners as they happen.
 * - The HUD reads a snapshot through subscribe/getHud (useSyncExternalStore), published ten
 *   times a second and at once on what matters (a hit on you or your car, a pickup, a
 *   knockout, the storm, getting into a car or out of it).
 *
 * Headless and DOM-free: __tests__/royale-loop.test.mts drives it with fake clocks. Dev
 * builds expose it on window.__royale (RoyaleGame.tsx) for the Playwright run.
 *
 * Owner: Royale client.
 */
import { BUTTON, royale } from "@lofi/game-core";
import type { CharacterId } from "../../contracts";
import { DEFAULT_ROYALE_CHARACTER, entrantCharacters } from "./royale-characters";
import { InputLatch } from "../../input/latch";
import { InputLog } from "../../ranked/input-log";
import {
  FIRE_BLOCK_SECONDS,
  PLAYER_INDEX,
  ROYALE_ENTRANT_COUNT,
  VEHICLE_STRIDE,
  royaleDifficulties,
  royaleEntrants,
  royaleHud,
  fireBlock,
  tickSpeed,
  RUN_SPEED,
  type FireBlock,
  type RoyaleHudSnapshot,
  type RoyaleStatus,
} from "./royale-logic";

/** A backgrounded tab (or a long hitch) doesn't fast-forward the match. */
const MAX_FRAME_SECONDS = 0.25;
const MAX_STEPS_PER_ADVANCE = 8;
const HUD_INTERVAL_MS = 100;

export interface RoyaleLoopOptions {
  seed: number;
  /** The character you drop as (Practice lends one). */
  character?: CharacterId;
  /** Entrants, you included (default 20). */
  entrants?: number;
  /** Where you land (an index into world().dropPoints, from the drop map), or null to drop with the crowd. */
  drop?: number | null;
}

export class RoyaleLoop {
  readonly seed: number;
  /** The landing spot you picked (a world().dropPoints index), or null: with the crowd. */
  readonly drop: number | null;
  /** The bots' level this match, drawn from the seed (game-core royaleLevelForSeed): Medium or Hard. */
  readonly level: royale.RoyaleLevel;
  readonly state: royale.RoyaleState;
  readonly playerIndex = PLAYER_INDEX;
  /** The roster character each entrant is drawn as. */
  readonly characters: readonly CharacterId[];
  readonly stepSeconds: number;
  /** Each body's position (mm, x y z per body) at the previous tick and at the current one. */
  readonly prev: Float64Array;
  readonly curr: Float64Array;
  /** Each car's centre (mm) and heading at the previous tick and the current one (VEHICLE_STRIDE a car). */
  readonly vehiclePrev: Float64Array;
  readonly vehicleCurr: Float64Array;
  /** Per car: the tick of the last shot it took (-1: none), and who drove it as of the last event (-1: nobody). */
  readonly vehicleHitTick: Int32Array;
  readonly vehicleDriver: Int32Array;
  /** How far the clock is into the next tick, 0..1. */
  alpha = 0;
  /** Seconds of play drawn so far (stops while paused or waiting): the scene's animation clock. */
  time = 0;
  /** Events from the ticks of the last advance(), in order. */
  readonly frameEvents: royale.RoyaleEvent[] = [];
  /** Per body: the tick of its last shot, of the last hit it took, and when it was knocked out (-1: none). */
  readonly lastShotTick: Int32Array;
  readonly lastHitTick: Int32Array;
  readonly outTick: Int32Array;
  /** What you pressed each tick until you were out: the server plays a ranked match again from it (ranked/). */
  readonly inputs = new InputLog();
  /** Dev and tests: play the clock this many times faster. */
  timeScale = 1;

  private readonly bots: royale.RoyaleBots;
  private autopilotBots: royale.RoyaleBots | null = null;
  private readonly latch = new InputLatch(0);
  /** The guns' part of your input: aim in and the rise are held; a reload and a slot latch until a tick takes them. */
  private gunHeld = 0;
  private gunLatched = 0;
  private slotLatched = 0;
  private rise: number | null = null;
  private fine = 0;
  private inputActive = false;
  private statusValue: RoyaleStatus = "ready";
  private pausedValue = false;
  private blocked = false;
  private accumulator = 0;
  private lastNow = -1;
  private disposed = false;
  private hud: RoyaleHudSnapshot;
  private hudAt = Number.NEGATIVE_INFINITY;
  private hudDirty = true;
  /** Your last press of fire that did nothing (swimming...), and the tick it happened. */
  private fireBlockReason: FireBlock = null;
  private fireBlockTick = -1;
  private readonly hudListeners = new Set<() => void>();
  private readonly eventListeners = new Set<(event: royale.RoyaleEvent) => void>();

  constructor(options: RoyaleLoopOptions) {
    const count = options.entrants ?? ROYALE_ENTRANT_COUNT;
    this.seed = options.seed >>> 0;
    this.drop = options.drop ?? null;
    this.state = royale.createRoyaleMatch(this.seed, royaleEntrants(count, this.drop));
    this.level = royale.royaleLevelForSeed(this.seed);
    this.bots = royale.createRoyaleBots(this.state, royaleDifficulties(this.seed, count));
    this.characters = entrantCharacters(options.character ?? DEFAULT_ROYALE_CHARACTER, count);
    this.stepSeconds = 1 / this.state.rules.simHz;
    this.prev = new Float64Array(count * 3);
    this.curr = new Float64Array(count * 3);
    this.copyPositions(this.prev);
    this.copyPositions(this.curr);
    const cars = this.state.vehicles.length;
    this.vehiclePrev = new Float64Array(cars * VEHICLE_STRIDE);
    this.vehicleCurr = new Float64Array(cars * VEHICLE_STRIDE);
    this.copyVehicles(this.vehiclePrev);
    this.copyVehicles(this.vehicleCurr);
    this.vehicleHitTick = new Int32Array(cars).fill(-1);
    this.vehicleDriver = new Int32Array(cars).fill(-1);
    this.lastShotTick = new Int32Array(count).fill(-1);
    this.lastHitTick = new Int32Array(count).fill(-1);
    this.outTick = new Int32Array(count).fill(-1);
    this.hud = royaleHud(this.state, this.playerIndex, this.statusValue, false);
  }

  get status(): RoyaleStatus {
    return this.statusValue;
  }

  get paused(): boolean {
    return this.pausedValue;
  }

  /** Your body. */
  get player(): royale.RoyaleBody {
    return this.state.bodies[this.playerIndex]!;
  }

  /** Leave the rocket: the drop begins. */
  start(): void {
    if (this.statusValue !== "ready" || this.disposed) return;
    this.statusValue = "live";
    this.lastNow = -1;
    this.markHud();
  }

  setPaused(paused: boolean): void {
    if (this.pausedValue === paused) return;
    this.pausedValue = paused;
    // Resuming starts the clock afresh: the paused time never reaches the accumulator.
    this.lastNow = -1;
    if (paused) this.releaseInput();
    this.markHud();
  }

  /** Only a healthy renderer can release this; closing Pause or Map cannot resume a blind match. */
  setBlocked(blocked: boolean): void {
    if (this.blocked === blocked) return;
    this.blocked = blocked;
    this.lastNow = -1;
    if (blocked) this.releaseInput();
  }

  /** Your controller's latest input, in the royale frame. Held state replaces, one-shot presses latch until a tick takes them. */
  setInput(input: royale.RoyaleInput): void {
    if (this.disposed || this.blocked) return;
    this.latch.push(input);
    const gun = input.gun ?? 0;
    this.gunHeld = gun & royale.GUN_BUTTON.aim;
    this.gunLatched |= gun & royale.GUN_BUTTON.reload;
    if (input.slot) this.slotLatched = input.slot;
    this.rise = input.rise ?? null;
    this.fine = input.fine ?? 0;
    this.inputActive = true;
  }

  /** Let go of every stick and button (a menu opened): you stand still until the next setInput. */
  releaseInput(): void {
    this.latch.clear();
    this.gunHeld = 0;
    this.gunLatched = 0;
    this.slotLatched = 0;
    this.rise = null;
    this.fine = 0;
  }

  /** The frame for your next tick: the latch's, plus the guns (their one-shots cleared). */
  private takeInput(): royale.RoyaleInput {
    const frame: royale.RoyaleInput = this.latch.take();
    const gun = this.gunHeld | this.gunLatched;
    if (gun) frame.gun = gun;
    if (this.slotLatched) frame.slot = this.slotLatched;
    if (this.rise !== null) frame.rise = this.rise;
    if (this.fine) frame.fine = this.fine;
    this.gunLatched = 0;
    this.slotLatched = 0;
    return frame;
  }

  /** Dev and tests: let a bot brain drive you (at a difficulty), or give you back the controls (null). */
  setAutopilot(difficulty: royale.BotDifficulty | null): void {
    if (!difficulty) {
      this.autopilotBots = null;
      return;
    }
    const difficulties: (royale.BotDifficulty | null)[] = this.state.bodies.map(() => null);
    difficulties[this.playerIndex] = difficulty;
    this.autopilotBots = royale.createRoyaleBots(this.state, difficulties);
  }

  get autopilot(): boolean {
    return this.autopilotBots !== null;
  }

  /** Advance to `nowMs` (performance.now()). Call it once per animation frame. */
  advance(nowMs: number): void {
    this.frameEvents.length = 0;
    if (this.disposed) return;
    const first = this.lastNow < 0;
    const dt = first ? 0 : Math.min(MAX_FRAME_SECONDS, Math.max(0, (nowMs - this.lastNow) / 1000)) * this.timeScale;
    this.lastNow = nowMs;
    if (this.statusValue !== "ready" && !this.pausedValue && !this.blocked && dt > 0) {
      this.time += dt;
      if (this.statusValue === "live") {
        this.accumulator += dt;
        const cap = MAX_STEPS_PER_ADVANCE * Math.max(1, Math.ceil(this.timeScale));
        let steps = 0;
        while (this.accumulator >= this.stepSeconds && steps < cap && this.statusValue === "live") {
          this.accumulator -= this.stepSeconds;
          steps += 1;
          this.stepOnce();
        }
        // Drop a backlog rather than spiral.
        if (this.accumulator >= this.stepSeconds) this.accumulator = this.stepSeconds * 0.999;
        this.alpha = this.statusValue === "live" ? Math.min(1, this.accumulator / this.stepSeconds) : 1;
      } else {
        this.alpha = 1;
      }
    }
    this.publishHud(nowMs);
  }

  /**
   * Dev and tests: put you at (x, z) metres on whatever is there (the ground, a deck or the
   * water), on your feet, as if you'd walked there. Returns false (and leaves you be) where
   * nobody could be: off the grid, in a solid, on a cliff.
   */
  teleport(x: number, z: number): boolean {
    const b = this.player;
    // At the wheel your body goes where the car goes: get out first.
    if (b.stage !== "ground" || b.vehicle >= 0) return false;
    const space = royale.royaleSpace();
    const mx = Math.round(x * 1000);
    const mz = Math.round(z * 1000);
    const probe = { y: 0 };
    const footing = royale.footingFor(space, mx, mz, royale.standY(space, mx, mz), this.state.rules.swimDepthMilli, probe);
    if (footing === royale.FOOTING.none) return false;
    b.x = mx;
    b.z = mz;
    b.y = probe.y;
    b.airborne = false;
    b.hovering = false;
    b.vy = 0;
    b.flyTicks = 0;
    b.swimming = footing === royale.FOOTING.swim;
    b.wading = footing === royale.FOOTING.wade;
    this.copyPositions(this.prev);
    this.copyPositions(this.curr);
    this.markHud();
    return true;
  }

  /** Dev and tests: play `ticks` ticks at once (no rendering in between). Returns the ticks played. */
  fastForward(ticks: number): number {
    if (this.statusValue === "ready") this.start();
    let played = 0;
    while (played < ticks && this.statusValue === "live") {
      this.stepOnce();
      played += 1;
    }
    this.alpha = 1;
    this.hudDirty = true;
    this.publishHud(this.hudAt);
    return played;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.hudListeners.add(listener);
    return () => this.hudListeners.delete(listener);
  };

  getHud = (): RoyaleHudSnapshot => this.hud;

  /** Calls `listener` for every match event as it happens; returns the unsubscribe. */
  onEvent(listener: (event: royale.RoyaleEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  dispose(): void {
    this.disposed = true;
    this.hudListeners.clear();
    this.eventListeners.clear();
  }

  /* ----------------------------------------------------------- private */

  private stepOnce(): void {
    const state = this.state;
    this.copyPositions(this.prev);
    this.copyVehicles(this.vehiclePrev);
    const inputs = royale.botInputs(this.bots, state);
    inputs[this.playerIndex] = this.autopilotBots
      ? (royale.botInputs(this.autopilotBots, state)[this.playerIndex] ?? null)
      : this.inputActive
        ? this.takeInput()
        : null;
    const mine = inputs[this.playerIndex];
    if (this.player.stage !== "out") this.inputs.push(mine ?? null);
    const blocked = mine && (mine.buttons & BUTTON.fire) !== 0 ? fireBlock(this.player, state) : null;
    royale.stepRoyale(state, inputs);
    if (blocked) {
      if (this.fireBlockReason !== blocked || state.tick - this.fireBlockTick > 1) this.markHud();
      this.fireBlockReason = blocked;
      this.fireBlockTick = state.tick;
    }
    this.copyPositions(this.curr);
    this.copyVehicles(this.vehicleCurr);
    for (const event of state.events) this.note(event);
    if (state.phase === "over") {
      this.statusValue = "over";
      this.markHud();
    }
  }

  private note(event: royale.RoyaleEvent): void {
    const tick = this.state.tick;
    switch (event.kind) {
      case "shot":
        this.lastShotTick[event.who] = tick;
        break;
      case "hit":
        // A hit a car took (its target is the driver, or -1 for an empty car) isn't a flinch.
        if (event.vehicle === undefined) this.lastHitTick[event.target] = tick;
        else this.vehicleHitTick[event.vehicle] = tick;
        if (event.target === this.playerIndex || event.who === this.playerIndex) this.markHud();
        break;
      case "vehicle":
        // Listeners see the driver as of this event: a "wreck" still has its driver (the "exit" follows).
        if (event.action === "enter") this.vehicleDriver[event.vehicle] = event.who;
        else if (event.action === "exit") this.vehicleDriver[event.vehicle] = -1;
        this.markHud();
        break;
      case "knockout":
        this.outTick[event.victim] = tick;
        this.markHud();
        break;
      case "pickup":
      case "ability":
      case "reload":
      case "draw":
      case "dry":
        if (event.who === this.playerIndex) this.markHud();
        break;
      case "storm":
      case "land":
        this.markHud();
        break;
    }
    this.frameEvents.push(event);
    for (const listener of this.eventListeners) listener(event);
  }

  private copyVehicles(out: Float64Array): void {
    const cars = this.state.vehicles;
    for (let i = 0; i < cars.length; i += 1) {
      const c = cars[i]!;
      const o = i * VEHICLE_STRIDE;
      out[o] = c.x;
      out[o + 1] = c.y;
      out[o + 2] = c.z;
      out[o + 3] = c.heading;
    }
  }

  private copyPositions(out: Float64Array): void {
    const bodies = this.state.bodies;
    for (let i = 0; i < bodies.length; i += 1) {
      const b = bodies[i]!;
      out[i * 3] = b.x;
      out[i * 3 + 1] = b.y;
      out[i * 3 + 2] = b.z;
    }
  }

  /** Your blocked press of fire, while its reason still shows. */
  private fireBlockedNow(): FireBlock {
    if (this.fireBlockReason === null) return null;
    return this.state.tick - this.fireBlockTick < FIRE_BLOCK_SECONDS * this.state.rules.simHz ? this.fireBlockReason : null;
  }

  private markHud(): void {
    this.hudDirty = true;
  }

  /** Publishes a fresh snapshot when something urgent happened, or every HUD_INTERVAL_MS of live play. */
  private publishHud(nowMs: number): void {
    const running = this.statusValue === "live" && !this.pausedValue;
    const due = this.hudDirty || (running && !(nowMs - this.hudAt < HUD_INTERVAL_MS));
    if (!due) return;
    this.hudAt = nowMs;
    this.hudDirty = false;
    const moving = tickSpeed(this.prev, this.curr, this.playerIndex, this.state.rules.simHz) > RUN_SPEED;
    this.hud = royaleHud(this.state, this.playerIndex, this.statusValue, this.pausedValue, this.fireBlockedNow(), moving);
    for (const listener of this.hudListeners) listener();
  }
}
