/**
 * The match loop owns one MatchState outside React.
 *
 * - advance(now) is called every animation frame: by a useFrame(-1) ticker in the scene, or by
 *   the page's own clock while the scene isn't drawing.
 * - It steps game-core at rules.simHz with a fixed timestep, diffs consecutive snapshots
 *   into MatchEvents, and rebuilds `frame` (interpolated ActorFrames and loose fuel).
 * - It hands HUD snapshots, events and the final result to its sinks, which the session
 *   hook wires to the zustand store and the event bus.
 * - You drive one character: setInput() reports the controller's state, and before each
 *   fixed step the latched frame goes in through applyInput. Until it first speaks, the sim
 *   plays that character itself. Every actor, yours too, is drawn between its last two ticks.
 * - The rival crew's orders come from its policy (data/house-crews.ts houseCommand); its AI
 *   level (game-core house-ai.ts) goes to createMatch.
 */
import {
  ABILITY_KINDS,
  COMMANDS,
  activeOrders,
  applyInput,
  commandCooldownRemaining,
  commandCooldownTicks,
  createMatch,
  diffSnapshots,
  emptyStats,
  initialEvents,
  issueCommand,
  kitsForCharacters,
  mostValuable,
  orderReady,
  snapshotMatch,
  step,
  tallyEvents,
  ticks,
  walkableHeightAt,
  type AgentState,
  type AgentStats,
  type CommandKind,
  type ManualInput,
  type ManualTeamState,
  type MatchEvent,
  type MatchSnapshot,
  type MatchState,
  type NodeId,
  type TeamId,
  type TeamKits,
} from "@lofi/game-core";
import { houseCommand, type HouseCommandView } from "../data/house-crews";
import { getCharacter } from "../data/roster";
import { InputLatch } from "../input/latch";
import { worldYawFromAim } from "../input/mapping";
import { nodeToWorld, simToWorld, teamForwardYaw, yawFromWorldDelta } from "../world/coords";
import type {
  AbilityHud,
  ActorFrame,
  ActorMotion,
  AgentHud,
  AgentStatus,
  BattleEvent,
  BattleResult,
  BattleSetup,
  FuelFrame,
  HudSnapshot,
  LoopStatus,
  ManualHud,
  OrderHud,
  RenderFrame,
  Squad,
  WorldVec3,
} from "../contracts";
import { teamOrderEffects } from "./order-effects";
import { createEmptyFrame } from "./runtime";

const INTRO_SECONDS = 3;
/** Long enough for the winner's rocket launch to play before results. */
export const OUTRO_SECONDS = 4.5;
/**
 * How long after a knockdown ActorFrame.knocked stays true, whatever the kit's recovery
 * length. Any recovery left after it is `recovering`; a short one has none.
 */
export const KNOCKED_SECONDS = 0.9;
const HUD_INTERVAL_MS = 100;
/** Events the HUD shows the moment they happen (the score, a knockdown, an ability, the end). */
const URGENT_HUD_EVENTS: ReadonlySet<MatchEvent["kind"]> = new Set(["deposit", "knockdown", "ability", "command", "launch", "overtime", "finished", "steal"]);
/** A backgrounded tab pauses the battle instead of fast-forwarding it. */
const MAX_FRAME_SECONDS = 0.25;
/** This long without a drawn frame and the page's clock takes over (ms). */
const SCENE_QUIET_MS = 200;
const MAX_STEPS_PER_ADVANCE = 8;
/** House crews reconsider commands twice a second. */
const OPPONENT_DECISION_TICKS = 15;
/** Loose cells sharing a node fan out on a ring this wide (metres). */
const FUEL_STACK_RADIUS = 0.35;
/** ActorFrame.firing stays on this long after an aimed pulse (muzzle flash, recoil). */
const FIRING_SECONDS = 0.15;
/**
 * The controlled actor snaps (no interpolation) only on a move this many times the base
 * speed in one tick: a knockdown landing, never a dash (dashPermille ≤ 1900 of a kit's speed).
 */
const CONTROLLED_SNAP_SPEEDS = 4;

export interface MatchLoopSinks {
  /** A fresh HUD snapshot plus the MatchEvents since the previous one. */
  hud(snapshot: HudSnapshot, events: MatchEvent[]): void;
  /** Every MatchEvent and loop signal, synchronously, as it happens. */
  event(event: BattleEvent): void;
  /** Once, when the outro ends. */
  finished(result: BattleResult): void;
}

export interface MatchLoopOptions {
  setup: BattleSetup;
  sinks: MatchLoopSinks;
  introSeconds?: number;
  outroSeconds?: number;
  /**
   * Start with the intro held (see setHeld): the countdown waits until the 3D scene has
   * loaded, so a slow first download never eats into live play.
   */
  holdIntro?: boolean;
}


/** The order a team has in effect: the latest issued of those still acting (they run side by side). */
function activeCommand(state: MatchState, team: TeamId): CommandKind | null {
  const issued = state.orders[team].issued;
  let latest: CommandKind | null = null;
  for (const kind of activeOrders(state, team)) if (latest === null || issued[kind] > issued[latest]) latest = kind;
  return latest;
}

/**
 * Seconds left in the current phase (regulation, then overtime). Once finished, the clock
 * stays where the match ended: a rocket filled with 13 s to go shows 0:13, not 0:00.
 */
function secondsLeft(state: MatchState): number {
  const hz = state.rules.simHz;
  const regulation = ticks(state.rules.regulationSeconds, hz);
  const overtime = ticks(state.rules.overtimeSeconds, hz);
  const inRegulation = state.phase === "regulation" || (state.phase === "finished" && state.tick <= regulation);
  if (inRegulation) return Math.max(0, (regulation - state.tick) / hz);
  return Math.max(0, (regulation + overtime - state.tick) / hz);
}

/**
 * ActorFrame.knocked: true for the whole fall (knockedTicks from the knockdown), even when
 * a kit's recovery is shorter than it (spawn protection covers the extra ticks). Whatever
 * recovery is left after the fall is `recovering`. `knockedAtTick` is -1 before any knockdown.
 */
export function isFalling(knockedAtTick: number, tick: number, knockedTicks: number, finished: boolean): boolean {
  return knockedAtTick >= 0 && !finished && tick - knockedAtTick < knockedTicks;
}

/** Each slot's kit comes from its character: the role's kit plus the character's own perk. */
function kitsOf(squad: Squad): TeamKits {
  const [a, b, c] = squad.lineup.map((id) => ({ id, role: getCharacter(id).role }));
  return kitsForCharacters([a!, b!, c!]);
}

export class MatchLoop {
  readonly setup: BattleSetup;
  readonly state: MatchState;
  /** Mutated in place every advance. The scene reads it through renderFrameRef. */
  readonly frame: RenderFrame;
  readonly stats: AgentStats[] = emptyStats();

  private readonly sinks: MatchLoopSinks;
  private readonly stepSeconds: number;
  private readonly knockedTicks: number;
  private readonly outroSeconds: number;
  /** Agents in team/slot order; the same objects the sim mutates. */
  private readonly agents: AgentState[];
  private prevSnapshot: MatchSnapshot;
  private readonly prevPos: Float64Array;

  private loopStatus: LoopStatus;
  private paused = false;
  /** The 3D scene failed or lost its GPU context. Separate from paused, so Resume can't lift it. */
  private blocked = false;
  private held: boolean;
  private disposed = false;
  private introLeft: number;
  private outroLeft = 0;
  private lastCountdown = 0;
  private accumulator = 0;
  private lastNow = -1;
  /** When the scene last advanced it. */
  private sceneAt = -Infinity;
  private clock = 0;
  private pendingInitial: MatchEvent[];

  private readonly knockedAtTick: number[];
  private readonly knockedFrom: (WorldVec3 | null)[];

  private feed: MatchEvent[] = [];
  private hudDirty = true;
  private lastHudAt = Number.NEGATIVE_INFINITY;
  private readonly fuelPool: FuelFrame[] = [];
  private readonly stackTotals = new Map<NodeId, number>();
  private readonly stackSeen = new Map<NodeId, number>();

  /** Between the controller and the steps. */
  private readonly latch: InputLatch;
  /** setInput has spoken: steps apply input (until then the sim plays your character). */
  private inputActive = false;
  private readonly firingTicks: number;
  /** Per agent, the tick of its latest aimed pulse (-1: none). */
  private readonly lastShotTick: number[];
  /** Aimed pulses stepped since the last writeFrame. */
  /** What the controlled agent's pulse and dash cooldowns counted down from (the HUD rings). */
  private pulseTotal = 0;
  private dashTotal = 0;
  private lastPulse = 0;
  private lastDash = 0;

  constructor(options: MatchLoopOptions) {
    const { rules, manual } = options.setup;
    this.setup = options.setup;
    this.sinks = options.sinks;
    this.stepSeconds = 1 / rules.simHz;
    this.knockedTicks = ticks(KNOCKED_SECONDS, rules.simHz);
    this.introLeft = options.introSeconds ?? INTRO_SECONDS;
    this.outroSeconds = options.outroSeconds ?? OUTRO_SECONDS;
    this.loopStatus = this.introLeft > 0 ? "intro" : "live";
    this.held = options.holdIntro === true && this.loopStatus === "intro";

    const [home, away] = this.setup.squads;
    this.state = createMatch({
      rules,
      seed: this.setup.seed,
      strategies: [home.strategy, away.strategy],
      kits: [kitsOf(home), kitsOf(away)],
      manual: { teams: [{ slot: manual.slot }, null] },
      abilities: { teams: [ABILITY_KINDS, null] },
      house: away.level ? { team: 1, level: away.level } : null,
    });
    this.agents = [...this.state.agents].sort((a, b) => a.team - b.team || a.slot - b.slot);
    this.prevSnapshot = snapshotMatch(this.state);
    this.pendingInitial = initialEvents(this.prevSnapshot);

    this.latch = new InputLatch(this.manualState().aim);
    this.firingTicks = Math.max(1, ticks(FIRING_SECONDS, rules.simHz));

    const count = this.agents.length;
    this.prevPos = new Float64Array(count * 3);
    this.capturePositions();
    this.knockedAtTick = new Array<number>(count).fill(-1);
    this.knockedFrom = new Array<WorldVec3 | null>(count).fill(null);
    this.lastShotTick = new Array<number>(count).fill(-1);

    this.frame = createEmptyFrame();
    this.frame.fuelToWin = rules.fuelToWin;
    this.frame.actors = this.agents.map(
      (agent): ActorFrame => ({
        team: agent.team,
        slot: agent.slot,
        position: simToWorld(agent.x, agent.y, agent.z),
        facing: teamForwardYaw(agent.team),
        speed: 0,
        motion: "idle",
        carrying: 0,
        stunned: false,
        knocked: false,
        recovering: false,
        protected: false,
        knockedFrom: null,
        node: agent.node,
        effect: null,
        controlled: false,
        aimYaw: teamForwardYaw(agent.team),
        height: 0,
        firing: false,
        frozen: false,
        flying: false,
        magnet: false,
      }),
    );
    this.writeFrame();
  }

  get status(): LoopStatus {
    return this.loopStatus;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get isBlocked(): boolean {
    return this.blocked;
  }

  /** True while the intro waits for the scene (the HUD shows it as loading). */
  get isHeld(): boolean {
    return this.held && this.loopStatus === "intro";
  }

  /** The slot the player drives now (it changes on a switch). */
  get controlledSlot(): 0 | 1 | 2 {
    return this.manualState().slot;
  }

  /**
   * The controller's latest state (call it every animation frame). Sticks, aim and sprint are
   * held; fire, dash, jump, switch and an order (buttons bits 5–6) latch until the next fixed
   * step takes them. The first call takes control: from then on every step applies an input.
   */
  setInput(input: ManualInput): void {
    if (this.disposed) return;
    this.latch.push(input);
    this.inputActive = true;
  }

  /**
   * Lets go of every stick and button (a menu opened over the battle): your character stands
   * still, keeping its aim, until the next setInput.
   */
  releaseInput(): void {
    this.latch.clear();
  }

  /**
   * Advance to `nowMs` (performance.now()). The scene calls it as it draws; the page's own clock
   * calls it too, and is only heeded while the scene isn't drawing, so a frame is built once.
   */
  advance(nowMs: number, from: "page" | "scene" = "page"): void {
    if (this.disposed) return;
    if (from === "scene") this.sceneAt = nowMs;
    else if (nowMs - this.sceneAt < SCENE_QUIET_MS) return;
    if (this.lastNow < 0) {
      this.lastNow = nowMs;
      for (const event of this.pendingInitial) this.emit(event);
      this.pendingInitial = [];
      this.publishHud(nowMs);
      return;
    }
    const dt = Math.min(MAX_FRAME_SECONDS, (nowMs - this.lastNow) / 1000);
    this.lastNow = Math.max(this.lastNow, nowMs);
    if (dt <= 0) return;

    // A held intro or a blocked scene stands still like a pause: nothing runs until it's drawn.
    if (!this.paused && !this.blocked && !this.isHeld) {
      this.clock += dt;
      if (this.loopStatus === "intro") this.tickIntro(dt);
      else if (this.loopStatus === "live") this.tickLive(dt);
      else if (this.loopStatus === "outro") this.tickOutro(dt);
      this.writeFrame();
    }
    this.publishHud(nowMs);
  }

  /**
   * Queue an order for the player's team: it rides the next input frame into the sim. False
   * when the sim would refuse it now (the lockout after any order, or this one recharging).
   */
  command(kind: CommandKind): boolean {
    if (!this.canCommand() || !orderReady(this.state, this.setup.playerTeam, kind)) return false;
    this.latch.pushOrder(kind);
    this.inputActive = true;
    this.hudDirty = true;
    return true;
  }

  /** Pauses or resumes. */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.hudDirty = true;
  }

  /**
   * Stop the match while the 3D scene can't be drawn (it failed, or lost its WebGL
   * context). Unlike setPaused, the HUD's Resume doesn't lift it: only the scene does,
   * once it draws again.
   */
  setBlocked(blocked: boolean): void {
    if (this.blocked === blocked) return;
    this.blocked = blocked;
    this.hudDirty = true;
  }

  /** Hold or release the intro countdown. Only matters during the intro. */
  setHeld(held: boolean): void {
    if (this.held === held) return;
    this.held = held;
    this.hudDirty = true;
  }

  dispose(): void {
    this.disposed = true;
  }

  private canCommand(): boolean {
    return (
      this.loopStatus === "live" &&
      !this.paused &&
      !this.blocked &&
      this.state.phase !== "finished" &&
      this.latch.pendingOrder === null &&
      commandCooldownRemaining(this.state, this.setup.playerTeam) === 0
    );
  }

  private emit(event: BattleEvent): void {
    this.sinks.event(event);
  }

  private tickIntro(dt: number): void {
    this.introLeft -= dt;
    if (this.introLeft > 0) {
      const value = Math.ceil(this.introLeft);
      if (value !== this.lastCountdown) {
        this.lastCountdown = value;
        this.hudDirty = true;
        this.emit({ kind: "countdown", value });
      }
      return;
    }
    this.loopStatus = "live";
    this.hudDirty = true;
    this.emit({ kind: "go" });
    this.tickLive(-this.introLeft);
  }

  private tickLive(dt: number): void {
    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= this.stepSeconds && steps < MAX_STEPS_PER_ADVANCE) {
      this.accumulator -= this.stepSeconds;
      steps += 1;
      this.stepOnce();
      if (this.state.phase === "finished") {
        this.loopStatus = "outro";
        this.outroLeft = this.outroSeconds;
        this.accumulator = 0;
        this.hudDirty = true;
        return;
      }
    }
    // Drop any backlog we couldn't simulate this frame rather than spiral.
    if (this.accumulator >= this.stepSeconds) this.accumulator = this.stepSeconds * 0.999;
  }

  private tickOutro(dt: number): void {
    this.outroLeft -= dt;
    if (this.outroLeft > 0) return;
    this.loopStatus = "done";
    this.hudDirty = true;
    this.publishHud(this.lastNow);
    this.emit({ kind: "results" });
    this.sinks.finished(this.buildResult());
  }

  private capturePositions(): void {
    this.agents.forEach((agent, i) => {
      this.prevPos[i * 3] = agent.x;
      this.prevPos[i * 3 + 1] = agent.y;
      this.prevPos[i * 3 + 2] = agent.z;
    });
  }

  private stepOnce(): void {
    this.capturePositions();
    this.applyInputs();
    step(this.state);
    this.collectShots();
    this.trackCooldowns();
    const snapshot = snapshotMatch(this.state);
    const events = diffSnapshots(this.prevSnapshot, snapshot);
    this.prevSnapshot = snapshot;
    if (events.length === 0) return;
    tallyEvents(this.stats, events);
    for (const event of events) {
      if (event.kind === "knockdown") {
        const index = event.team * 3 + event.slot;
        this.knockedAtTick[index] = event.tick;
        this.knockedFrom[index] = nodeToWorld(event.from);
      }
      // Score, outcome and command changes publish at once; the rest (shots, hits, pickups,
      // drops…) ride the next 10 Hz publish, so six agents firing don't re-render the HUD
      // every frame. Their feed items still go out with that publish.
      if (URGENT_HUD_EVENTS.has(event.kind)) this.hudDirty = true;
      this.feed.push(event);
      this.emit(event);
    }
  }

  /**
   * Before a step: the player's latched frame while they have control (the sim issues the
   * order in it), and twice a second the rival crew's own order.
   */
  private applyInputs(): void {
    const state = this.state;
    if (this.inputActive) applyInput(state, this.setup.playerTeam, this.latch.take());
    if (state.tick % OPPONENT_DECISION_TICKS !== 0) return;
    const rival: TeamId = this.setup.playerTeam === 0 ? 1 : 0;
    const kind = houseCommand(this.setup.squads[1].commandPolicy, this.houseView(rival));
    if (kind) issueCommand(state, rival, kind);
  }

  /** The sim's state of the character the player drives. */
  private manualState(): ManualTeamState {
    return this.state.manual!.teams[this.setup.playerTeam]!;
  }

  /** After a step: a controlled cooldown that rose just started, so that's what its HUD ring counts down from. */
  private trackCooldowns(): void {
    const own = this.manualState();
    const pulse = this.agents[this.setup.playerTeam * 3 + own.slot]!.abilityCooldown;
    if (pulse > this.lastPulse) this.pulseTotal = pulse;
    if (own.dashCooldown > this.lastDash) this.dashTotal = own.dashCooldown;
    this.lastPulse = pulse;
    this.lastDash = own.dashCooldown;
  }

  /** Notes who fired an aimed pulse this step (state.shots resets every tick), for `firing`. */
  private collectShots(): void {
    for (const shot of this.state.shots ?? []) this.lastShotTick[shot.team * 3 + shot.slot] = shot.tick;
  }

  private houseView(team: TeamId): HouseCommandView {
    const state = this.state;
    return {
      secondsLeft: secondsLeft(state),
      phase: state.phase === "overtime" ? "overtime" : "regulation",
      ownScore: state.deposited[team],
      rivalScore: state.deposited[team === 0 ? 1 : 0],
      ready: state.phase !== "finished" && commandCooldownRemaining(state, team) === 0,
    };
  }

  private motionFor(agent: AgentState, moving: boolean): ActorMotion {
    const { phase, outcome } = this.state;
    if (phase === "finished") {
      if (outcome === "team0") return agent.team === 0 ? "victory" : "defeat";
      if (outcome === "team1") return agent.team === 1 ? "victory" : "defeat";
      return "idle";
    }
    if (agent.depositTicks > 0) return "deposit";
    return moving ? "run" : "idle";
  }

  private writeFrame(): void {
    const state = this.state;
    const frame = this.frame;
    const live = this.loopStatus === "live";
    const alpha = live ? Math.min(1, this.accumulator / this.stepSeconds) : 1;
    const teleport = state.rules.speedMilli * 2;
    const teleport2 = teleport * teleport;

    frame.frameId += 1;
    frame.status = this.loopStatus;
    frame.time = this.clock;
    frame.phase = state.phase;
    frame.outcome = state.outcome;
    frame.deposited[0] = state.deposited[0];
    frame.deposited[1] = state.deposited[1];
    frame.commands[0] = activeCommand(state, 0);
    frame.commands[1] = activeCommand(state, 1);
    const effects = [teamOrderEffects(state, 0), teamOrderEffects(state, 1)] as const;
    const manual = state.manual;
    const controlledIndex = this.setup.playerTeam * 3 + this.controlledSlot;
    const controlledSnap2 = (state.rules.speedMilli * CONTROLLED_SNAP_SPEEDS) ** 2;

    for (let i = 0; i < this.agents.length; i += 1) {
      const agent = this.agents[i]!;
      const actor = frame.actors[i]!;
      const px = this.prevPos[i * 3]!;
      const py = this.prevPos[i * 3 + 1]!;
      const pz = this.prevPos[i * 3 + 2]!;
      const dx = agent.x - px;
      const dy = agent.y - py;
      const dz = agent.z - pz;
      const controlled = i === controlledIndex;
      const snap = dx * dx + dy * dy + dz * dz > (controlled ? controlledSnap2 : teleport2);
      // Every actor, the one you drive included, is drawn between its last two ticks. Drawing
      // yours ahead (position + velocity × alpha) showed a key press a tick sooner but snapped
      // it back a step whenever a tick moved it less than the last (a stop, a crate, a wall
      // slide), and the chase camera's tight spring passed each snap to the whole screen.
      const t = snap ? 1 : alpha;
      simToWorld(px + dx * t, py + dy * t, pz + dz * t, actor.position);

      const moving = live && !snap && (dx !== 0 || dz !== 0);
      actor.speed = moving ? Math.hypot(dx, dz) / 1000 / this.stepSeconds : 0;
      // World x follows sim z and world z follows -sim x.
      if (moving) actor.facing = yawFromWorldDelta(dz, -dx);

      const team = manual?.teams[agent.team];
      const driven = team && team.slot === agent.slot ? team : null;
      actor.controlled = controlled;
      actor.aimYaw = driven ? worldYawFromAim(driven.aim) : actor.facing;
      actor.height = driven?.airborne ? this.heightAboveGround(agent) : 0;
      const shotTick = this.lastShotTick[i]!;
      actor.firing = shotTick >= 0 && state.tick - shotTick < this.firingTicks && state.phase !== "finished";
      const abilities = state.abilities;
      const teamAbilities = abilities?.teams[agent.team];
      actor.frozen = (abilities?.frozen[agent.team * 3 + agent.slot] ?? 0) > 0 && state.phase !== "finished";
      actor.flying = teamAbilities ? teamAbilities.active.fly > 0 && teamAbilities.flyer === agent.slot : false;
      actor.magnet = teamAbilities ? teamAbilities.active.magnet > 0 && teamAbilities.magnet === agent.slot : false;

      const knocked = isFalling(this.knockedAtTick[i]!, state.tick, this.knockedTicks, state.phase === "finished");
      const recovering = agent.recoveryTicks > 0 && !knocked;
      actor.carrying = agent.carried;
      actor.node = agent.node;
      actor.stunned = agent.stunTicks > 0;
      actor.knocked = knocked;
      actor.recovering = recovering;
      actor.protected = agent.protectionTicks > 0;
      actor.knockedFrom = knocked ? this.knockedFrom[i]! : null;
      actor.effect = effects[agent.team][agent.slot];
      actor.motion = this.motionFor(agent, moving);
    }

    this.writeFuel();
  }

  /** Metres between an airborne agent's feet and the walkable surface under it (0 over the void). */
  private heightAboveGround(agent: AgentState): number {
    const y = agent.y / 1000;
    const ground = walkableHeightAt(agent.x / 1000, agent.z / 1000, y);
    return ground === null ? 0 : Math.max(0, y - ground);
  }

  private writeFuel(): void {
    const totals = this.stackTotals;
    const seen = this.stackSeen;
    totals.clear();
    seen.clear();
    for (const cell of this.state.fuel) {
      if (cell.state === "loose") totals.set(cell.node, (totals.get(cell.node) ?? 0) + 1);
    }
    const fuel = this.frame.fuel;
    fuel.length = 0;
    for (const cell of this.state.fuel) {
      if (cell.state !== "loose") continue;
      let item = this.fuelPool[fuel.length];
      if (!item) {
        item = { id: 0, node: cell.node, position: { x: 0, y: 0, z: 0 } };
        this.fuelPool.push(item);
      }
      item.id = cell.id;
      item.node = cell.node;
      nodeToWorld(cell.node, item.position);
      const total = totals.get(cell.node) ?? 1;
      if (total > 1) {
        const index = seen.get(cell.node) ?? 0;
        seen.set(cell.node, index + 1);
        const angle = (index / total) * Math.PI * 2;
        item.position.x += Math.cos(angle) * FUEL_STACK_RADIUS;
        item.position.z += Math.sin(angle) * FUEL_STACK_RADIUS;
      }
      fuel.push(item);
    }
  }

  private agentStatus(index: number): AgentStatus {
    const agent = this.agents[index]!;
    const actor = this.frame.actors[index]!;
    if (actor.stunned) return "stunned";
    if (actor.knocked) return "knocked";
    if (actor.recovering) return "recovering";
    if (agent.depositTicks > 0) return "depositing";
    if (agent.carried > 0) return "carrying";
    if (actor.speed > 0) return "moving";
    return "idle";
  }

  private buildHud(): HudSnapshot {
    const state = this.state;
    const player = this.setup.playerTeam;
    const agents = this.agents.map(
      (agent, i): AgentHud => ({
        team: agent.team,
        slot: agent.slot,
        characterId: this.setup.squads[agent.team].lineup[agent.slot],
        simRole: agent.role,
        status: this.agentStatus(i),
        carrying: agent.carried,
      }),
    );
    return {
      status: this.loopStatus,
      paused: this.paused,
      loading: this.isHeld || this.blocked,
      countdown: this.loopStatus === "intro" ? Math.max(1, Math.ceil(this.introLeft)) : 0,
      tick: state.tick,
      phase: state.phase,
      outcome: state.outcome,
      secondsLeft: secondsLeft(state),
      scores: [state.deposited[0], state.deposited[1]],
      fuelToWin: state.rules.fuelToWin,
      playerTeam: player,
      orders: Object.fromEntries(COMMANDS.map((kind) => [kind, this.orderHud(kind)])) as Record<CommandKind, OrderHud>,
      opponentCommand: activeCommand(state, player === 0 ? 1 : 0),
      agents,
      manual: this.manualHud(),
    };
  }

  /** The controlled character's HUD: cooldowns in seconds, each with what it counts down from. */
  private manualHud(): ManualHud {
    const own = this.manualState();
    const state = this.state;
    const hz = state.rules.simHz;
    const player = this.setup.playerTeam;
    const agent = this.agents[player * 3 + own.slot]!;
    return {
      slot: own.slot,
      characterId: this.setup.squads[player].lineup[own.slot],
      pulseCooldown: agent.abilityCooldown / hz,
      pulseCooldownTotal: Math.max(this.pulseTotal, agent.abilityCooldown) / hz,
      dashCooldown: own.dashCooldown / hz,
      dashCooldownTotal: Math.max(this.dashTotal, own.dashCooldown) / hz,
      switchCooldown: own.switchCooldown / hz,
      carried: agent.carried,
      airborne: own.airborne,
      // In twentieths, so the 10 Hz HUD only re-renders when the bar visibly moves.
      stamina: Math.round((own.stamina / state.rules.manual.stamina.max) * 20) / 20,
      abilities: this.abilityHud(agent),
    };
  }

  /** Your abilities for their HUD buttons, in ABILITY_KINDS order. */
  private abilityHud(agent: AgentState): AbilityHud[] {
    const rules = this.state.rules.abilities;
    const own = this.state.abilities!.teams[this.setup.playerTeam]!;
    const hz = this.state.rules.simHz;
    const able = agent.stunTicks === 0 && agent.recoveryTicks === 0;
    return own.kinds.map((kind): AbilityHud => {
      const effect = kind === "fly" ? rules.flyTicks : kind === "magnet" ? rules.magnetTicks : rules.freezeTicks;
      const active = kind === "fly" ? own.active.fly : kind === "magnet" ? own.active.magnet : 0;
      return {
        kind,
        uses: own.uses[kind],
        active: active / hz,
        cooldown: own.cooldown[kind] / hz,
        cooldownTotal: (effect + rules.cooldownTicks) / hz,
        // Fly in flight can be pressed again to land.
        ready: able && ((kind === "fly" && active > 0) || (own.uses[kind] > 0 && own.cooldown[kind] === 0)),
      };
    });
  }

  private orderHud(kind: CommandKind): OrderHud {
    const state = this.state;
    const hz = state.rules.simHz;
    const player = this.setup.playerTeam;
    const orders = state.orders[player];
    const lockout = commandCooldownRemaining(state, player);
    const recharge = Math.max(0, orders.ready[kind] - state.tick);
    return {
      ready: this.canCommand() && orderReady(state, player, kind),
      active: orders.issued[kind] >= 0 && state.tick <= orders.until[kind],
      cooldownSeconds: Math.max(lockout, recharge) / hz,
      cooldownTotal: (recharge >= lockout ? state.rules.orders[kind].rechargeTicks : commandCooldownTicks(state)) / hz,
    };
  }

  private publishHud(nowMs: number): void {
    if (!this.hudDirty && nowMs - this.lastHudAt < HUD_INTERVAL_MS) return;
    const events = this.feed;
    this.feed = [];
    this.hudDirty = false;
    this.lastHudAt = nowMs;
    this.sinks.hud(this.buildHud(), events);
  }

  private buildResult(): BattleResult {
    const state = this.state;
    const outcome = state.outcome === "pending" ? "draw" : state.outcome;
    const player = this.setup.playerTeam;
    const stats = this.stats.map((entry) => ({ ...entry }));
    return {
      setupId: this.setup.id,
      playerTeam: player,
      playerWon: outcome === (player === 0 ? "team0" : "team1"),
      draw: outcome === "draw",
      score: [state.deposited[0], state.deposited[1]],
      wentToOvertime: state.overtimeDeposit !== null,
      squads: this.setup.squads,
      stats,
      mvp: mostValuable(stats, player),
      opponentMvp: mostValuable(stats, player === 0 ? 1 : 0),
    };
  }
}
