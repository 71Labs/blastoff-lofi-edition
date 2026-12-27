/**
 * The house AI: how a rival crew plays a level. A level puts a brain on one house agent, the
 * ace, which drives it exactly as a player drives theirs: one ManualInput a tick through the
 * same rules (free movement, sprint stamina, aimed pulses, Magnet and Freeze with their uses
 * and cooldowns). Its two teammates stay the plan's AI agents. The ace gets no stat the player
 * doesn't have, only the abilities the level brings.
 *
 * The brain (`brainInput`) is a pure function of the match state and its memory, which lives
 * in the state (MatchState.house.memory): integers only, ties broken by node order, slot and
 * cell id, aim noise from the seed (hashSeed), never Math.random. The same battle played twice
 * therefore drives the ace the same way.
 *
 * What the ace does, re-planning every `thinkTicks`:
 * - Bank: any load goes home.
 * - Hunt: a rival carrier it can shoot (or Freeze) before the carrier banks. It chases where
 *   the carrier will be, sprinting.
 * - Collect: the loose cell it reaches first.
 * - Guard: with nothing better, it meets a rival that stalks a carrying teammate.
 * - Hold: it waits at the centre spawn.
 */
import { baseOf, EDGES, milli, mirrorNode, NODES, type NodeId } from "./arena";
import { abilityCode, AIM_SCALE, AIM_STEPS, AIM_VECTORS, BUTTON, MOVE_MAX, type ManualInput } from "./input";
import { kitCarryLimit, kitSpeedMilli } from "./kits";
import { ARENA_SURFACES_MILLI } from "./layout";
import { AIM_MAX_DY_MILLI, aimedTarget, aimStepToward, controlledAgent, isqrtCeil, steerPoint, stickToward, walkableSegmentMilli } from "./manual";
import type { AgentState, FuelCell, MatchState, TeamId } from "./match";
import { hashSeed, mix32 } from "./prng";
import type { AbilityKind } from "./rules";

/** A house level's name. Crews without one play the plain AI. */
export type HouseLevel = "medium";

/** One level's dials (see the module comment). Integers: ticks, AIM steps, cells, mm. */
export interface HouseLevelRules {
  /** Ticks between re-plans. */
  thinkTicks: number;
  /** Ticks a rival must stay a clean shot before the ace fires: its reaction time. */
  reactTicks: number;
  /** The most AIM steps its aim strays from the true line, either way. */
  aimErrorSteps: number;
  /** The abilities the house brings, each with RULES' uses per battle. */
  abilities: readonly AbilityKind[];
  /** Loose cells in reach before the ace Magnets them. */
  magnetCells: number;
  /** The farthest a carrier may be for the ace to go after it, mm. */
  huntMilli: number;
}

/** The ace re-plans every 1.3 s, reacts in 0.4 s and aims within 18 steps of true (the pulse cone is 12). */
const LEVELS: Readonly<Record<HouseLevel, HouseLevelRules>> = {
  medium: { thinkTicks: 40, reactTicks: 12, aimErrorSteps: 18, abilities: ["magnet", "freeze"], magnetCells: 3, huntMilli: 9000 },
};

/** A level's rules; throws for a level that doesn't exist. */
export function houseLevelRules(level: HouseLevel): HouseLevelRules {
  if (!Object.prototype.hasOwnProperty.call(LEVELS, level)) throw new Error(`unknown house level ${String(level)}`);
  return LEVELS[level];
}

/** A house crew in a match setup (MatchConfig.house): the team it plays and its level. */
export interface HouseSetup {
  team: TeamId;
  level: HouseLevel;
}

/** The brain's memory between ticks (all integers, so a state copy carries it exactly). */
export interface BrainMemory {
  /** Every agent's x and z at the previous call, by (team × 3 + slot) × 2; empty before the first. */
  prev: number[];
  /** Ticks in a row each rival slot has been in pulse reach (its reaction clock). */
  seen: number[];
  /** The plan: TASK_* below, its argument (a cell id, a rival slot or a node index) and the next re-plan's tick. */
  task: number;
  arg: number;
  thinkAt: number;
  /** Steering off something it walked into: ticks left and which way round (±1). */
  steerOff: number;
  steerSide: number;
  /** Where it stood at the previous call, and whether it pushed the stick then (1) or not (0). */
  lastX: number;
  lastZ: number;
  pushed: number;
}

export function freshBrainMemory(): BrainMemory {
  return { prev: [], seen: [0, 0, 0], task: 0, arg: 0, thinkAt: 0, steerOff: 0, steerSide: 1, lastX: 0, lastZ: 0, pushed: 0 };
}

/** MatchState.house: the house crew's level, the slot its ace drives and the brain's memory. */
export interface HouseState {
  team: TeamId;
  level: HouseLevel;
  slot: 0 | 1 | 2;
  memory: BrainMemory;
}

/**
 * The slot the ace drives: the teammate who carries the most (it banks, Magnets and shoots),
 * the disruptor first on a tie, then the escort, then the higher slot.
 */
export function houseAceSlot(agents: readonly AgentState[], team: TeamId, carryLimit: (agent: AgentState) => number): 0 | 1 | 2 {
  const role = (agent: AgentState): number => (agent.role === "disrupt" ? 2 : agent.role === "escort" ? 1 : 0);
  const rank = (agent: AgentState): number => carryLimit(agent) * 100 + role(agent) * 10 + agent.slot;
  let best: AgentState | undefined;
  for (const agent of agents) if (agent.team === team && (!best || rank(agent) > rank(best))) best = agent;
  return best?.slot ?? 0;
}

/** The ace's input for the coming step (match.ts step calls it before the step's orders). */
export function houseInput(state: MatchState, house: HouseState): ManualInput {
  return brainInput(state, house.team, houseLevelRules(house.level), house.memory);
}

/* ------------------------------------------------------------------ the graph */

interface Point {
  x: number;
  y: number;
  z: number;
}

const NODE_IDS = Object.keys(NODES) as NodeId[];
const NODE_MILLI: Readonly<Record<NodeId, Point>> = Object.fromEntries(NODE_IDS.map((id) => [id, milli(NODES[id])])) as Record<NodeId, Point>;
/** Agents at or above this height are on the deck (halfway up), mm. */
const LEVEL_SPLIT_MILLI = Math.floor((ARENA_SURFACES_MILLI.groundY + ARENA_SURFACES_MILLI.upperY) / 2);

const span = (a: Point, b: Point): number => isqrtCeil((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2);
const flat2 = (a: { x: number; z: number }, b: { x: number; z: number }): number => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
const upper = (p: { y: number }): boolean => p.y >= LEVEL_SPLIT_MILLI;

/** All-pairs walking distance on the node graph (edge length in mm) and the first hop of each shortest walk. */
const { DIST, NEXT } = (() => {
  const far = Number.MAX_SAFE_INTEGER / 4;
  const dist: Record<string, Record<string, number>> = {};
  const next: Record<string, Record<string, NodeId>> = {};
  for (const a of NODE_IDS) {
    dist[a] = {};
    next[a] = {};
    for (const b of NODE_IDS) {
      const linked = EDGES[a].includes(b);
      dist[a]![b] = a === b ? 0 : linked ? span(NODE_MILLI[a], NODE_MILLI[b]) : far;
      next[a]![b] = b;
    }
  }
  for (const k of NODE_IDS)
    for (const a of NODE_IDS)
      for (const b of NODE_IDS) {
        const via = dist[a]![k]! + dist[k]![b]!;
        if (via < dist[a]![b]!) {
          dist[a]![b] = via;
          next[a]![b] = next[a]![k]!;
        }
      }
  return { DIST: dist as Record<NodeId, Record<NodeId, number>>, NEXT: next as Record<NodeId, Record<NodeId, NodeId>> };
})();

/** The next node on `team`'s shortest walk (team 1 plans on the mirrored graph, so its choices mirror team 0's). */
function nextHop(team: TeamId, from: NodeId, to: NodeId): NodeId {
  if (team === 0) return NEXT[from][to];
  return mirrorNode(NEXT[mirrorNode(from)][mirrorNode(to)]);
}

function routeOf(team: TeamId, from: NodeId, to: NodeId): NodeId[] {
  const path: NodeId[] = [from];
  let at = from;
  while (at !== to && path.length <= NODE_IDS.length) {
    at = nextHop(team, at, to);
    path.push(at);
  }
  return path;
}

/** About how far an agent walks to `node`: through its zone node or a neighbour of it, whichever is shorter (mm). */
function walkTo(agent: AgentState, node: NodeId): number {
  let best = span(agent, NODE_MILLI[agent.node]) + DIST[agent.node][node];
  for (const via of EDGES[agent.node]) {
    if (upper(NODE_MILLI[via]) !== upper(agent) && !upper(NODE_MILLI[agent.node])) continue;
    best = Math.min(best, span(agent, NODE_MILLI[via]) + DIST[via][node]);
  }
  return best;
}

/* ------------------------------------------------------------------- the brain */

const TASK_BANK = 1;
const TASK_CELL = 2;
const TASK_HUNT = 3;
const TASK_GUARD = 4;
const TASK_HOLD = 5;

/** Steering: straight at a goal on the same level this close, else along the graph (mm). */
const DIRECT_MILLI = 7000;
/** It stops this close to its base node, well inside the deposit radius, so the bank runs (mm). */
const HOME_STOP_MILLI = 700;
/** A move shorter than this with the stick pushed means it walked into something (mm); then it steers off for a moment. */
const STUCK_MILLI = 40;
const STEER_OFF_TICKS = 10;
const STEER_OFF_STEPS = 49;
/** A guard stops this far from the rival it meets: inside pulse reach (mm). */
const GUARD_STOP_MILLI = 4000;
/** It Freezes carriers this close (mm), inside the ability's own reach. */
const FREEZE_MILLI = 7000;
/** A rival with its pulse ready within this many ticks and this close threatens a carrier (mm). */
const THREAT_TICKS = 30;
const THREAT_MILLI = 8000;
/** Salt for the aim noise. */
const AIM_SALT = 0xa1e;

interface Ctx {
  state: MatchState;
  team: TeamId;
  level: HouseLevelRules;
  mem: BrainMemory;
  me: AgentState;
  aim: number;
  limit: number;
  rivals: AgentState[];
  mates: AgentState[];
  /** The rival a player drives, if any. */
  ace: AgentState | undefined;
  loose: FuelCell[];
  pulseRange: number;
}

/**
 * One tick of the brain for the agent `team` drives: its ManualInput for the coming step.
 * `mem` is updated in place. Deterministic: a function of the state and `mem` alone.
 */
function brainInput(state: MatchState, team: TeamId, level: HouseLevelRules, mem: BrainMemory): ManualInput {
  const body = state.manual?.teams[team];
  const me = controlledAgent(state, team);
  if (!body || !me) return { moveX: 0, moveZ: 0, aim: body?.aim ?? 64, buttons: 0 };
  const rival: TeamId = team === 0 ? 1 : 0;
  const ctx: Ctx = {
    state,
    team,
    level,
    mem,
    me,
    aim: body.aim,
    limit: kitCarryLimit(state.rules, me.kit),
    rivals: state.agents.filter((agent) => agent.team === rival).sort((a, b) => a.slot - b.slot),
    mates: state.agents.filter((agent) => agent.team === team && agent !== me).sort((a, b) => a.slot - b.slot),
    ace: controlledAgent(state, rival),
    loose: state.fuel.filter((cell) => cell.state === "loose"),
    pulseRange: state.rules.manual.pulseRangeMilli,
  };
  if (mem.seen.length !== 3) mem.seen = [0, 0, 0];
  noteStuck(ctx);
  let input: ManualInput;
  if (me.stunTicks > 0 || me.recoveryTicks > 0) {
    mem.steerOff = 0;
    input = { moveX: 0, moveZ: 0, aim: body.aim, buttons: 0 };
  } else {
    plan(ctx);
    input = drive(ctx);
    input = shoot(ctx, input);
    input = useAbilities(ctx, input);
  }
  remember(ctx, input);
  return input;
}

/* ---------------------------------------------------------------- perception */

/** An agent's motion over the last tick (mm), or none after a jump in position (a knockdown landing). */
function motionOf(ctx: Ctx, agent: AgentState): [number, number] {
  const prev = ctx.mem.prev;
  const i = (agent.team * 3 + agent.slot) * 2;
  if (prev.length < 12) return [0, 0];
  const vx = agent.x - prev[i]!;
  const vz = agent.z - prev[i + 1]!;
  return vx * vx + vz * vz > 1_000_000 ? [0, 0] : [vx, vz];
}

function remember(ctx: Ctx, input: ManualInput): void {
  const prev: number[] = new Array<number>(12).fill(0);
  for (const agent of ctx.state.agents) {
    const i = (agent.team * 3 + agent.slot) * 2;
    prev[i] = agent.x;
    prev[i + 1] = agent.z;
  }
  ctx.mem.prev = prev;
  ctx.mem.lastX = ctx.me.x;
  ctx.mem.lastZ = ctx.me.z;
  ctx.mem.pushed = input.moveX !== 0 || input.moveZ !== 0 ? 1 : 0;
}

/** Walked into something last tick (pushed the stick, barely moved, free to move): steer off for a moment, the other way each time. */
function noteStuck(ctx: Ctx): void {
  const { me, mem, state } = ctx;
  const body = state.manual!.teams[ctx.team]!;
  if (mem.pushed === 0 || mem.steerOff > 0 || me.stunTicks > 0 || me.recoveryTicks > 0 || body.airborne || body.knockTicks > 0) return;
  const dx = me.x - mem.lastX;
  const dz = me.z - mem.lastZ;
  if (dx * dx + dz * dz >= STUCK_MILLI * STUCK_MILLI) return;
  mem.steerOff = STEER_OFF_TICKS;
  mem.steerSide = -mem.steerSide;
}

function speedOf(ctx: Ctx, agent: AgentState): number {
  return Math.max(1, kitSpeedMilli(ctx.state.rules, agent.kit, agent.carried > 0));
}

/** Whether the driven rival can hit `target` soon: its pulse (nearly) ready, in reach soon, able to act. */
function stalks(rival: AgentState, target: AgentState): boolean {
  if (rival.stunTicks > 0 || rival.recoveryTicks > 0 || rival.abilityCooldown > THREAT_TICKS) return false;
  return flat2(rival, target) <= THREAT_MILLI * THREAT_MILLI && Math.abs(rival.y - target.y) <= AIM_MAX_DY_MILLI;
}

/* -------------------------------------------------------------------- planning */

function setTask(ctx: Ctx, task: number, arg: number): void {
  ctx.mem.task = task;
  ctx.mem.arg = arg;
}

/** Re-plans every thinkTicks. */
function plan(ctx: Ctx): void {
  const { mem, me, state, level } = ctx;
  if (state.tick < mem.thinkAt) return;
  mem.thinkAt = state.tick + level.thinkTicks;
  if (me.carried > 0) return setTask(ctx, TASK_BANK, 0);
  const cell = nearestCell(ctx);
  const hunt = bestHunt(ctx);
  if (hunt && (!cell || hunt.carried >= 2 || hunt.time <= cell.eta)) return setTask(ctx, TASK_HUNT, hunt.slot);
  if (cell) return setTask(ctx, TASK_CELL, cell.id);
  const stalker = guardTarget(ctx);
  if (stalker) return setTask(ctx, TASK_GUARD, stalker.slot);
  setTask(ctx, TASK_HOLD, NODE_IDS.indexOf("mid"));
}

/** The loose cell the ace walks to soonest, whoever else is going for it, and the ticks that takes. */
function nearestCell(ctx: Ctx): { id: number; eta: number } | null {
  const speed = speedOf(ctx, ctx.me);
  let best: { id: number; eta: number } | null = null;
  for (const cell of ctx.loose) {
    const eta = Math.floor(walkTo(ctx.me, cell.node) / speed);
    if (!best || eta < best.eta || (eta === best.eta && cell.id < best.id)) best = { id: cell.id, eta };
  }
  return best;
}

/** Ticks until this agent's pulse can fire (0: now). */
const pulseWait = (agent: AgentState): number => Math.max(0, agent.abilityCooldown - 1);

/** Whether the ace's team still has `kind` to use now. */
function abilityReady(ctx: Ctx, kind: AbilityKind): boolean {
  const own = ctx.state.abilities?.teams[ctx.team];
  return !!own && own.kinds.includes(kind) && own.uses[kind] > 0 && own.cooldown[kind] === 0;
}

/**
 * The rival carrier worth chasing: one the ace can shoot (or Freeze) before it banks, the
 * richest first, then the soonest.
 */
function bestHunt(ctx: Ctx): { slot: 0 | 1 | 2; carried: number; time: number } | null {
  const { me, state, level } = ctx;
  const sprint = Math.floor((speedOf(ctx, me) * state.rules.manual.sprintPermille) / 1000);
  const freezeRange = state.rules.abilities.freezeRangeMilli;
  const canFreeze = abilityReady(ctx, "freeze");
  let best: { slot: 0 | 1 | 2; carried: number; time: number } | null = null;
  let bestValue = 0;
  for (const target of ctx.rivals) {
    if (target.carried <= 0 || target.recoveryTicks > 0) continue;
    const sameLevel = upper(target) === upper(me);
    const distance = sameLevel ? span(me, target) : walkTo(me, target.node);
    if (distance > level.huntMilli) continue;
    const toHome = Math.max(0, span(target, NODE_MILLI[baseOf(target.team)]) - 1500);
    const bankIn = Math.floor(toHome / speedOf(ctx, target)) + 15;
    const close = Math.max(0, distance - ctx.pulseRange + 1000);
    const time = Math.max(Math.floor(close / Math.max(60, sprint - Math.floor(speedOf(ctx, target) / 2))), pulseWait(me));
    const frozen = canFreeze && sameLevel && distance <= freezeRange - 500;
    if (time > bankIn && !frozen) continue;
    const value = target.carried * 1000 - time + (target === ctx.ace ? 50 : 0);
    if (!best || value > bestValue) {
      best = { slot: target.slot, carried: target.carried, time };
      bestValue = value;
    }
  }
  return best;
}

/** With nothing else to do: the driven rival stalking a carrying teammate. */
function guardTarget(ctx: Ctx): AgentState | null {
  const ace = ctx.ace;
  if (!ace || ace.recoveryTicks > 0) return null;
  return ctx.mates.some((mate) => mate.carried > 0 && stalks(ace, mate)) ? ace : null;
}

/* --------------------------------------------------------------------- driving */

/** The goal point, its node and how close is close enough, for the current task. */
function goalOf(ctx: Ctx): { at: Point; node: NodeId; stop: number } {
  const { mem, me, team } = ctx;
  if (mem.task === TASK_BANK) {
    const home = baseOf(team);
    return { at: NODE_MILLI[home], node: home, stop: HOME_STOP_MILLI };
  }
  if (mem.task === TASK_CELL) {
    const cell = ctx.loose.find((item) => item.id === mem.arg);
    if (cell) return { at: NODE_MILLI[cell.node], node: cell.node, stop: 0 };
  }
  if (mem.task === TASK_HUNT || mem.task === TASK_GUARD) {
    const target = ctx.rivals.find((agent) => agent.slot === mem.arg);
    if (target) {
      // Run where it will be: its motion times the ticks to get there (at most a second).
      const [vx, vz] = motionOf(ctx, target);
      const ahead = Math.min(30, Math.floor(span(me, target) / Math.max(1, speedOf(ctx, me))));
      const at = { x: target.x + vx * ahead, y: target.y, z: target.z + vz * ahead };
      return { at, node: target.node, stop: mem.task === TASK_GUARD ? GUARD_STOP_MILLI : 0 };
    }
  }
  const hold: NodeId = "mid";
  return { at: NODE_MILLI[hold], node: hold, stop: 600 };
}

/** The stick turned by `steps` AIM steps (positive: clockwise in x, z). */
function turnStick(moveX: number, moveZ: number, steps: number): [number, number] {
  const [c, s] = AIM_VECTORS[(64 + steps + AIM_STEPS) % AIM_STEPS]!;
  const round = (a: number): number => (a < 0 ? -Math.round(-a / AIM_SCALE) : Math.round(a / AIM_SCALE)) + 0;
  const x = round(moveX * c - moveZ * s);
  const z = round(moveX * s + moveZ * c);
  return [Math.max(-MOVE_MAX, Math.min(MOVE_MAX, x)), Math.max(-MOVE_MAX, Math.min(MOVE_MAX, z))];
}

/** The stick toward `goal`: straight when it is near and the walk there stays on one floor, else along the node graph. */
function steer(ctx: Ctx, goal: { at: Point; node: NodeId; stop: number }): [number, number] {
  const { me } = ctx;
  const dx = goal.at.x - me.x;
  const dz = goal.at.z - me.z;
  const d2 = dx * dx + dz * dz;
  if (d2 <= goal.stop * goal.stop) return [0, 0];
  if (upper(goal.at) === upper(me) && d2 <= DIRECT_MILLI * DIRECT_MILLI && walkableSegmentMilli(me, goal.at)) return stickToward(dx, dz);
  const path = routeOf(ctx.team, me.node, goal.node);
  if (path.length === 1) return stickToward(dx, dz);
  const [px, pz] = steerPoint(me, path);
  return stickToward(px - me.x, pz - me.z);
}

/** Movement for this tick: the stick, and sprint to run a carrier down (it jogs everywhere else). */
function drive(ctx: Ctx): ManualInput {
  const { me, mem } = ctx;
  const goal = goalOf(ctx);
  let [moveX, moveZ] = steer(ctx, goal);
  if (mem.steerOff > 0 && (moveX !== 0 || moveZ !== 0)) {
    [moveX, moveZ] = turnStick(moveX, moveZ, mem.steerSide * STEER_OFF_STEPS);
    mem.steerOff -= 1;
  }
  const moving = moveX !== 0 || moveZ !== 0;
  const sprint = moving && mem.task === TASK_HUNT && flat2(me, goal.at) > (ctx.pulseRange - 1500) ** 2;
  return { moveX, moveZ, aim: moving ? aimStepToward(moveX, moveZ) : ctx.aim, buttons: sprint ? BUTTON.sprint : 0 };
}

/* --------------------------------------------------------------------- shooting */

/** How much a pulse on `target` is worth: carriers first, the fuller the better. */
function shotValue(target: AgentState): number {
  return target.carried > 0 ? 100 * target.carried + (upper(target) ? 50 : 0) : 10;
}

/** Aim noise for this tick: ±aimErrorSteps from the seed and tick. */
function aimNoise(ctx: Ctx): number {
  const spread = ctx.level.aimErrorSteps;
  return (mix32(hashSeed([ctx.state.seed, ctx.state.tick, ctx.team, AIM_SALT])) % (2 * spread + 1)) - spread;
}

/** Aims at the best target in reach, and fires when the pulse is ready and the target has been in reach for its reaction time. */
function shoot(ctx: Ctx, input: ManualInput): ManualInput {
  const { me, mem, level } = ctx;
  const reach = ctx.pulseRange - 300;
  const seen = [0, 0, 0];
  let best: { target: AgentState; value: number; d2: number } | null = null;
  for (const target of ctx.rivals) {
    if (target.protectionTicks > 0 || target.recoveryTicks > 0) continue;
    const dy = target.y - me.y;
    if (dy > AIM_MAX_DY_MILLI - 100 || dy < -AIM_MAX_DY_MILLI + 100) continue;
    const d2 = flat2(target, me);
    if (d2 > reach * reach) continue;
    seen[target.slot] = (mem.seen[target.slot] ?? 0) + 1;
    const value = shotValue(target);
    if (!best || value > best.value || (value === best.value && d2 < best.d2)) best = { target, value, d2 };
  }
  mem.seen = seen;
  if (!best) return input;
  const aim = (aimStepToward(best.target.x - me.x, best.target.z - me.z) + aimNoise(ctx) + AIM_STEPS) % AIM_STEPS;
  // The cooldown counts down at the start of the step, so 1 now is ready when the pulse resolves.
  if (me.abilityCooldown > 1 || seen[best.target.slot]! < level.reactTicks) return { ...input, aim };
  return { ...input, aim, buttons: input.buttons | BUTTON.fire };
}

/* -------------------------------------------------------------------- abilities */

function useAbilities(ctx: Ctx, input: ManualInput): ManualInput {
  const freeze = freezeStep(ctx, input);
  if (freeze) return freeze;
  if (wantsMagnet(ctx)) return { ...input, ability: abilityCode("magnet") };
  return input;
}

/**
 * Freeze a carrier with two cells or more close by, the fullest first, then one about to bank.
 * Freeze uses the aim the ace already holds (the last tick's), so it first turns to the target,
 * then presses.
 */
function freezeStep(ctx: Ctx, input: ManualInput): ManualInput | null {
  const { me, state } = ctx;
  const { abilities: rules, manual } = state.rules;
  if (!abilityReady(ctx, "freeze")) return null;
  let best: AgentState | null = null;
  let bestValue = 0;
  for (const target of ctx.rivals) {
    if (target.carried < 2 || target.protectionTicks > 0 || target.recoveryTicks > 0 || target.stunTicks > 0) continue;
    const dy = target.y - me.y;
    if (dy > AIM_MAX_DY_MILLI - 100 || dy < -AIM_MAX_DY_MILLI + 100) continue;
    if (flat2(me, target) > FREEZE_MILLI * FREEZE_MILLI) continue;
    const banking = flat2(target, NODE_MILLI[baseOf(target.team)]) <= 7000 * 7000;
    const value = target.carried * 10 + (banking ? 5 : 0);
    if (!best || value > bestValue) {
      best = target;
      bestValue = value;
    }
  }
  if (!best) return null;
  const toward = aimStepToward(best.x - me.x, best.z - me.z);
  const freezeRules = { ...manual, pulseRangeMilli: rules.freezeRangeMilli, pulseConeSteps: rules.freezeConeSteps };
  if (aimedTarget(state.agents, me, ctx.aim, freezeRules) === best) return { ...input, aim: toward, ability: abilityCode("freeze") };
  return { ...input, aim: toward };
}

/** Magnet enough loose cells in reach, with room for two or more. */
function wantsMagnet(ctx: Ctx): boolean {
  const { me, state } = ctx;
  const rules = state.rules.abilities;
  if (!abilityReady(ctx, "magnet") || (state.abilities?.teams[ctx.team]?.active.magnet ?? 0) > 0) return false;
  if (ctx.limit - me.carried < 2) return false;
  const reach = rules.magnetRadiusMilli - 500;
  return ctx.loose.filter((cell) => flat2(me, NODE_MILLI[cell.node]) <= reach * reach).length >= ctx.level.magnetCells;
}
