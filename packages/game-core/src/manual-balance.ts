/**
 * A scripted player against a house crew, played without a screen: it drives slot 0 of team 0
 * the way a battle in the game plays. The balance checks use it here and in the web
 * (apps/web/src/game/data/house-crews.test.mts, which keeps the difficulty labels honest).
 *
 * The player models, all deterministic functions of the state (integers only):
 * - idle: never moves.
 * - novice: 1.5 s on the errand (scriptedManualInput, shooting, no sprint), then 1.5 s
 *   wandering at a slow stick in a pseudo-random direction, and so on.
 * - competent: scriptedManualInput holding sprint (it heads for the nearest cell and banks
 *   each one).
 * - competentShoots: the same, also aiming and firing at rivals in reach.
 * A player walking into something steers off at an angle for a moment, as a person would.
 *
 * The house crew plays the plain AI, or a house level (`house.level`, house-ai.ts), with its
 * order policy (`house.orders`).
 */
import { AIM_SCALE, AIM_STEPS, AIM_VECTORS, MOVE_MAX, type ManualInput } from "./input";
import { diffSnapshots, emptyStats, snapshotMatch, tallyEvents } from "./events";
import type { TeamKits } from "./kits";
import type { HouseLevel } from "./house-ai";
import { controlledAgent, scriptedManualInput } from "./manual";
import { applyInput, commandCooldownRemaining, createMatch, issueCommand, step, type MatchState, type Outcome, type TeamId } from "./match";
import { RULES, ticks, type AbilityKind, type Ruleset } from "./rules";
import type { CommandKind, Strategy } from "./strategy";

/** What a house crew sees when it picks an order. */
export interface HouseCommandView {
  secondsLeft: number;
  phase: "regulation" | "overtime";
  ownScore: number;
  rivalScore: number;
  ready: boolean;
  elapsed: number;
}

/** A house crew's order policy. */
export type HouseOrders = (view: HouseCommandView) => CommandKind | null;

export type ManualPlayerMode = "idle" | "novice" | "competent" | "competentShoots";

export interface ManualMatchSetup {
  /** Default RULES. */
  rules?: Ruleset;
  seed: number;
  /** Team 0: the player drives slot 0; `abilities` is its loadout. */
  player: { strategy: Strategy; kits: TeamKits | null; abilities?: readonly AbilityKind[] };
  /** Team 1: the house crew, asked for an order every half second, and its level (none: the plain AI). */
  house: { strategy: Strategy; kits: TeamKits | null; orders?: HouseOrders; level?: HouseLevel };
  mode: ManualPlayerMode;
}

export interface ManualMatchResult {
  outcome: Outcome;
  score: [number, number];
  ticks: number;
  /** Times the lead passed from one team to the other. */
  leadChanges: number;
  /** Cells each agent banked, by team × 3 + slot. */
  deposits: number[];
}

/** The house crew is asked for an order this often, in ticks. */
const HOUSE_DECISION_TICKS = 15;
/** The novice switches between its errand and wandering this often, in ticks. */
const NOVICE_PHASE_TICKS = 45;
/** AIM steps between one wander's heading and the next (about the golden angle). */
const NOVICE_TURN_STEPS = 98;
/** The novice's wandering stick (of MOVE_MAX). */
const NOVICE_STICK = 90;
/** A move shorter than this (mm) with the stick off centre counts as walking into something. */
const STUCK_MILLI = 40;
/** How long, and how far round (AIM steps), a stuck player steers off. */
const UNSTICK_TICKS = 10;
const UNSTICK_STEPS = 49;

const roundDiv = (a: number, b: number): number => (a < 0 ? -Math.round(-a / b) : Math.round(a / b)) + 0;

/** Seconds left in the current phase. */
function secondsLeft(state: MatchState): number {
  const hz = state.rules.simHz;
  const regulation = ticks(state.rules.regulationSeconds, hz);
  const overtime = ticks(state.rules.overtimeSeconds, hz);
  if (state.phase === "regulation") return Math.max(0, (regulation - state.tick) / hz);
  return Math.max(0, (regulation + overtime - state.tick) / hz);
}

function houseCommandView(state: MatchState, team: TeamId): HouseCommandView {
  return {
    secondsLeft: secondsLeft(state),
    phase: state.phase === "overtime" ? "overtime" : "regulation",
    ownScore: state.deposited[team],
    rivalScore: state.deposited[team === 0 ? 1 : 0],
    ready: state.phase !== "finished" && commandCooldownRemaining(state, team) === 0,
    elapsed: state.tick / state.rules.simHz,
  };
}

/** The stick (moveX, moveZ) turned by `steps` AIM steps (positive: clockwise in x, z). */
function turnStick(moveX: number, moveZ: number, steps: number): [number, number] {
  const [cx, sz] = AIM_VECTORS[(64 + steps + AIM_STEPS) % AIM_STEPS]!; // step 64 is +x: (cos, sin) of the turn
  const x = roundDiv(moveX * cx - moveZ * sz, AIM_SCALE);
  const z = roundDiv(moveX * sz + moveZ * cx, AIM_SCALE);
  return [Math.max(-MOVE_MAX, Math.min(MOVE_MAX, x)), Math.max(-MOVE_MAX, Math.min(MOVE_MAX, z))];
}

/** The novice's input this tick (see the module comment). */
export function noviceManualInput(state: MatchState, team: TeamId): ManualInput {
  const window = Math.floor(state.tick / NOVICE_PHASE_TICKS);
  if (window % 2 === 0) return scriptedManualInput(state, team, { shoot: true });
  const [ax, az] = AIM_VECTORS[(window * NOVICE_TURN_STEPS) % AIM_STEPS]!;
  const aim = state.manual?.teams[team]?.aim ?? 64;
  return { moveX: roundDiv(ax * NOVICE_STICK, AIM_SCALE), moveZ: roundDiv(az * NOVICE_STICK, AIM_SCALE), aim, buttons: 0 };
}

/** The scripted player's input for `mode` this tick. */
function playerInput(state: MatchState, mode: ManualPlayerMode): ManualInput {
  switch (mode) {
    case "idle":
      return { moveX: 0, moveZ: 0, aim: state.manual?.teams[0]?.aim ?? 64, buttons: 0 };
    case "novice":
      return noviceManualInput(state, 0);
    case "competent":
      return scriptedManualInput(state, 0, { sprint: true });
    case "competentShoots":
      return scriptedManualInput(state, 0, { sprint: true, shoot: true });
  }
}

/** Plays one player-vs-house match to the end (see the module comment). */
export function playManualMatch(setup: ManualMatchSetup): ManualMatchResult {
  const rules = setup.rules ?? RULES;
  const loadout = setup.player.abilities ?? [];
  const state = createMatch({
    rules,
    seed: setup.seed,
    strategies: [setup.player.strategy, setup.house.strategy],
    kits: [setup.player.kits, setup.house.kits],
    manual: { teams: [{ slot: 0 }, null] },
    ...(loadout.length > 0 ? { abilities: { teams: [loadout, null] as const } } : {}),
    ...(setup.house.level ? { house: { team: 1 as const, level: setup.house.level } } : {}),
  });
  const stats = emptyStats();
  let previous = snapshotMatch(state);
  const limit = ticks(rules.regulationSeconds + rules.overtimeSeconds, rules.simHz) + 5;
  const orders = setup.house.orders;
  let steerOff = 0;
  let steerSide = 1;
  let leader = 0;
  let leadChanges = 0;
  while (state.phase !== "finished" && state.tick < limit) {
    if (orders && state.tick % HOUSE_DECISION_TICKS === 0) {
      const kind = orders(houseCommandView(state, 1));
      if (kind) issueCommand(state, 1, kind);
    }
    let input = playerInput(state, setup.mode);
    if (steerOff > 0 && (input.moveX !== 0 || input.moveZ !== 0)) {
      const [moveX, moveZ] = turnStick(input.moveX, input.moveZ, steerSide * UNSTICK_STEPS);
      input = { ...input, moveX, moveZ };
      steerOff -= 1;
    }
    applyInput(state, 0, input);
    const me = controlledAgent(state, 0)!;
    const x = me.x;
    const z = me.z;
    step(state);
    if ((input.moveX !== 0 || input.moveZ !== 0) && me.stunTicks === 0 && me.recoveryTicks === 0 && steerOff === 0) {
      const dx = me.x - x;
      const dz = me.z - z;
      if (dx * dx + dz * dz < STUCK_MILLI * STUCK_MILLI) {
        steerOff = UNSTICK_TICKS;
        steerSide = -steerSide;
      }
    }
    const snapshot = snapshotMatch(state);
    tallyEvents(stats, diffSnapshots(previous, snapshot));
    previous = snapshot;
    const [a, b] = state.deposited;
    const now = a > b ? 1 : b > a ? -1 : 0;
    if (now !== 0 && leader !== 0 && now !== leader) leadChanges += 1;
    if (now !== 0) leader = now;
  }
  return {
    outcome: state.outcome,
    score: [state.deposited[0], state.deposited[1]],
    ticks: state.tick,
    leadChanges,
    deposits: stats.map((row) => row.deposits),
  };
}
