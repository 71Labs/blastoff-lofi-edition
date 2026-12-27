import {
  baseOf,
  FALL_LANDING,
  FUEL_SPAWNS,
  milli,
  NODES,
  pocketOf,
  shortestPath,
  shortestPathFor,
  type NodeId,
} from "./arena";
import {
  assertKit,
  kitCarryLimit,
  kitCounterStunTicks,
  kitDepositTicks,
  kitGuardCooldownTicks,
  kitHash,
  kitPulseCooldownTicks,
  kitRecoveryTicks,
  kitSpeedMilli,
  kitStunTicks,
  type Kit,
  type TeamKits,
} from "./kits";
import { abilityOf, BUTTON, isManualInput, orderOf, type ManualInput } from "./input";
import {
  aimedPulseCooldownTicks,
  aimedTarget,
  aimEndMilli,
  fallLanding,
  flightCruiseMilli,
  isqrtCeil,
  manualBody,
  manualDriven,
  maxManualStepMilli,
  moveManualBody,
  rejoinNode,
  restStamina,
  zoneNode,
  type Flight,
} from "./manual";
import { freshBrainMemory, houseAceSlot, houseInput, houseLevelRules, type HouseSetup, type HouseState } from "./house-ai";
import { hashSeed, mix32 } from "./prng";
import { ABILITY_KINDS, RULES, ticks, type AbilityKind, type BalanceRules, type Ruleset } from "./rules";
import {
  parseStrategy,
  strategyHash,
  type CommandKind,
  type Route,
  type Strategy,
  type StrategySlot,
} from "./strategy";

export type TeamId = 0 | 1;
export type Phase = "regulation" | "overtime" | "finished";
export type Outcome = "pending" | "team0" | "team1" | "draw";

export interface FuelCell {
  id: number;
  node: NodeId;
  state: "loose" | "carried" | "deposited";
  carrier: { team: TeamId; slot: number } | null;
}

export interface AgentState {
  team: TeamId;
  slot: 0 | 1 | 2;
  x: number;
  y: number;
  z: number;
  node: NodeId;
  path: NodeId[];
  pathCursor: number;
  carried: number;
  depositTicks: number;
  stunTicks: number;
  recoveryTicks: number;
  protectionTicks: number;
  abilityCooldown: number;
  commitmentTicks: number;
  goal: NodeId;
  role: StrategySlot["role"];
  route: Route;
  returnAtFuel: number;
  targetSlot: 0 | 1 | 2 | null;
  /** The strategy slot's ability. "protect_carrier" switches on a kit's guard. */
  ability: "protect_carrier" | "none";
  /** This agent's kit, or null when its team plays the original rules (see kits.ts). */
  kit: Kit | null;
  /** Ticks until this agent's guard can block again; 0 when ready (or no guard). */
  guardCooldown: number;
}

/** One agent, by team and slot. */
export interface SlotRef {
  team: TeamId;
  slot: 0 | 1 | 2;
}

/**
 * A pulse the sim resolved this tick. `hit` is a ground pulse (stun, cells knocked loose
 * or stolen), `knockdown` a pulse on the deck, `shield` a pulse a guard blocked.
 */
export interface PulseRecord {
  tick: number;
  attacker: SlotRef;
  victim: SlotRef;
  /** The node both agents were on (for an aimed pulse, the victim's). */
  node: NodeId;
  result: "hit" | "knockdown" | "shield";
  /** The escort whose guard blocked it (shield only). */
  guard: SlotRef | null;
  /** Cells the attacker took straight from the victim (siphon). */
  stolen: number[];
  /** "regroup" when a Regroup shield blocked the pulse (a shield with no guard); absent otherwise. */
  blockedBy?: "regroup";
  /**
   * When a player-driven agent fired it or was its victim: where the attacker and the victim
   * stood when it resolved (mm, before any knockdown moved the victim), for a tracer.
   */
  tracer?: { from: PointMilli; to: PointMilli };
}

/** A point in the sim frame, in integer milli-metres. */
export interface PointMilli {
  x: number;
  y: number;
  z: number;
}

export interface GameEvent {
  tick: number;
  team: TeamId | null;
  text: string;
}

export interface MatchState {
  rules: Ruleset;
  seed: number;
  tick: number;
  phase: Phase;
  outcome: Outcome;
  strategies: [Strategy, Strategy];
  strategyHashes: [string, string];
  agents: AgentState[];
  fuel: FuelCell[];
  nextFuelId: number;
  deposited: [number, number];
  spawned: number;
  commands: [
    { kind: CommandKind; untilTick: number; cooldownUntil: number } | null,
    { kind: CommandKind; untilTick: number; cooldownUntil: number } | null,
  ];
  events: GameEvent[];
  overtimeDeposit: [number, number] | null;
  /** Each team's kits in slot order, or null for a team on the original rules. */
  kits: [TeamKits | null, TeamKits | null];
  /** kitHash per team (null without kits), for replay identity next to strategyHashes. */
  kitHashes: [string | null, string | null];
  /** Every pulse resolved during the latest tick, in resolution order. */
  pulses: PulseRecord[];
  /** Always null: kept only because the pinned state fingerprints (test/manual-input.test.ts) cover it. */
  tactic: null;
  /**
   * Each team's orders. `commands[team]` is the HUD's view: the latest order, the end of its
   * window and `cooldownUntil`, the shared lockout's end.
   */
  orders: [TeamOrders, TeamOrders];
  /**
   * Manual control: per team, the player's (or a house ace's) state, or null for a team the
   * plan's AI plays. Present only when the setup named one (MatchConfig.manual or .house).
   */
  manual?: { teams: [ManualTeamState | null, ManualTeamState | null] };
  /** Every aimed pulse fired during the latest tick (for tracers). Present exactly when `manual` is. */
  shots?: ShotRecord[];
  /** Present only when a manual team brought a loadout (MatchConfig.abilities, or a house level's). */
  abilities?: AbilitiesState;
  /**
   * A house crew playing a level (house-ai.ts): its team, level, the slot its
   * ace drives and the brain's memory. Present only when the setup named one
   * (MatchConfig.house).
   */
  house?: HouseState;
}

/** One team's abilities, used by the character its player drives. */
export interface AbilityTeamState {
  /** The abilities the team brought, in ABILITY_KINDS order. */
  kinds: AbilityKind[];
  /** Uses left this battle (0 for one it didn't bring). */
  uses: Record<AbilityKind, number>;
  /** Ticks left of Fly's and Magnet's effect (Freeze acts at once). */
  active: { fly: number; magnet: number };
  /** Ticks until each ability can be used again: its effect plus AbilityRules.cooldownTicks. */
  cooldown: Record<AbilityKind, number>;
  /** The slot in flight (the driven one when it took off), or null. */
  flyer: 0 | 1 | 2 | null;
  /** The slot Magnet pulls for, or null. */
  magnet: 0 | 1 | 2 | null;
  /** Fly's cruise height (mm), from where it took off. */
  cruiseY: number;
}

/** An ability used during a tick: who used it and, for Freeze, the rival it froze (null: no rival in reach, no use spent). */
export interface AbilityRecord {
  tick: number;
  team: TeamId;
  slot: 0 | 1 | 2;
  kind: AbilityKind;
  target: SlotRef | null;
}

/** Both teams' abilities. */
export interface AbilitiesState {
  teams: [AbilityTeamState | null, AbilityTeamState | null];
  /** Ticks each agent stays frozen, by team × 3 + slot (the sim holds it through stunTicks; this marks it as ice). */
  frozen: number[];
  /** Abilities used during the latest tick. */
  used: AbilityRecord[];
  /** Cells a Magnet pulled in during the latest tick, with the node each flew from. */
  pulled: { team: TeamId; slot: 0 | 1 | 2; cell: number; node: NodeId }[];
}

/** One manual team's controller state. Integers: mm, ticks, AIM steps. */
export interface ManualTeamState {
  /** The slot the player controls. */
  slot: 0 | 1 | 2;
  /** Ticks until the player may switch to another slot. */
  switchCooldown: number;
  /**
   * The input applyInput set for the coming step, or null when none was applied (a gap,
   * a quit or a rejected chunk: that tick the slot plays on AI autopilot).
   */
  input: ManualInput | null;
  /** Vertical speed, mm per tick (up is positive). */
  vy: number;
  /** In the air after a jump or a fall. */
  airborne: boolean;
  /** Ticks left in the current dash (0: not dashing). */
  dashTicks: number;
  /** Ticks until the next dash. */
  dashCooldown: number;
  /** The aim step the controlled agent faces (kept between inputs). */
  aim: number;
  /**
   * Per slot: the node the AI walks that agent to before it plans again, because a player
   * left it off the node graph; null when it is on the graph. Kept up to date while the slot
   * is driven, and used when the AI takes it back (a switch, a gap in the input or a quit).
   * The walk never crosses the void (manual.ts rejoinNode).
   */
  rejoin: [NodeId | null, NodeId | null, NodeId | null];
  /** The sprint tank, 0 to StaminaRules.max, shared by whichever slot the player drives. */
  stamina: number;
  /** Ticks since the driven agent last sprinted (counts up to regenDelayTicks + 1). */
  staminaRest: number;
  /** Ticks left of a ground hit's shove on the driven agent, and the shove's step per tick along x and z, mm. */
  knockTicks: number;
  knockVx: number;
  knockVz: number;
}

/** An aimed pulse a manual agent fired, hit or miss. */
export interface ShotRecord {
  tick: number;
  team: TeamId;
  slot: 0 | 1 | 2;
  /** The aim step it was fired along. */
  aim: number;
  /** The agent it hit, or null for a miss. */
  hit: SlotRef | null;
  /** Where the shooter stood (mm): the tracer's start. */
  from: PointMilli;
  /** The tracer's end (mm): where the target stood, or for a miss pulseRangeMilli along the aim, level. */
  to: PointMilli;
  /**
   * What the shot did: a ground `hit` or a `knockdown` (as the PulseRecord), `shield` when a
   * Regroup shield or a guard blocked it, or `miss`.
   */
  result: PulseRecord["result"] | "miss";
}

/** A manual team in a match setup: the slot the player starts on. */
export interface ManualSetup {
  slot: 0 | 1 | 2;
}

/** One team's orders, in ticks: when each was issued (-1: never), its window's end and when it recharges. */
export interface TeamOrders {
  issued: Record<CommandKind, number>;
  until: Record<CommandKind, number>;
  ready: Record<CommandKind, number>;
  /** Regroup's anchor slot, picked when Regroup was issued (null before the first). */
  anchor: 0 | 1 | 2 | null;
  /** Last tick the Regroup shield is up (-1 before the first Regroup). */
  shieldUntil: number;
}

export interface MatchConfig {
  rules?: Ruleset;
  seed?: number;
  strategies?: [Strategy, Strategy];
  /**
   * Optional kits per team, in slot order (`kitsForRoles` builds them from plan roles).
   * Without them, a team's agents all play alike, on the rules' own numbers.
   */
  kits?: readonly [TeamKits | null, TeamKits | null];
  /** The team(s) a player drives and the slot each starts on; null for an AI team. */
  manual?: { teams: readonly [ManualSetup | null, ManualSetup | null] } | null;
  /** The abilities each team brought, or null for none. Only a manual team uses them. */
  abilities?: { teams: readonly [readonly AbilityKind[] | null, readonly AbilityKind[] | null] } | null;
  /**
   * An AI team that plays a house level (house-ai.ts): its ace is driven by the brain through
   * the manual rules, with the level's abilities. The team must not be a player's.
   */
  house?: HouseSetup | null;
}

const SPAWN_INTERVAL = ticks(4);

export function createMatch(config: MatchConfig = {}): MatchState {
  const rules = config.rules ?? RULES;
  const strategies = config.strategies ?? [defaultStrategy(0), defaultStrategy(1)];
  const seed = config.seed ?? 1;
  const kits: [TeamKits | null, TeamKits | null] = [config.kits?.[0] ?? null, config.kits?.[1] ?? null];
  for (const teamKits of kits) for (const kit of teamKits ?? []) assertKit(kit, rules);
  const agents: AgentState[] = [];
  for (const team of [0, 1] as const) {
    for (const slot of strategies[team].slots) {
      const home = baseOf(team);
      const pos = milli(NODES[home]);
      agents.push({
        team,
        slot: slot.slot,
        x: pos.x,
        y: pos.y,
        z: pos.z,
        node: home,
        path: [home],
        pathCursor: 0,
        carried: 0,
        depositTicks: 0,
        stunTicks: 0,
        recoveryTicks: 0,
        protectionTicks: 0,
        abilityCooldown: 0,
        commitmentTicks: 0,
        goal: home,
        role: slot.role,
        route: slot.route ?? "safe",
        returnAtFuel: slot.returnAtFuel ?? 2,
        targetSlot: slot.targetSlot ?? null,
        ability: slot.ability ?? "none",
        kit: kits[team]?.[slot.slot] ?? null,
        guardCooldown: 0,
      });
    }
  }

  const state: MatchState = {
    rules,
    seed,
    tick: 0,
    phase: "regulation",
    outcome: "pending",
    strategies,
    strategyHashes: [strategyHash(strategies[0]), strategyHash(strategies[1])],
    agents,
    fuel: [],
    nextFuelId: 1,
    deposited: [0, 0],
    spawned: 0,
    commands: [null, null],
    events: [],
    overtimeDeposit: null,
    kits,
    kitHashes: [kits[0] ? kitHash(kits[0]) : null, kits[1] ? kitHash(kits[1]) : null],
    pulses: [],
    tactic: null,
    orders: [freshOrders(), freshOrders()],
  };
  const manual = manualTeams(config.manual, rules);
  if (manual) {
    state.manual = { teams: manual };
    state.shots = [];
  }
  const house = houseSetupFor(config);
  if (house) {
    // The ace is a manual body the brain drives (house-ai.ts), so it plays by the player's rules.
    const slot = houseAceSlot(agents, house.team, (agent) => kitCarryLimit(rules, agent.kit));
    if (!state.manual) {
      state.manual = { teams: [null, null] };
      state.shots = [];
    }
    state.manual.teams[house.team] = newManualBody(house.team, slot, rules);
    state.house = { team: house.team, level: house.level, slot, memory: freshBrainMemory() };
  }
  if (state.manual && (config.abilities || house)) {
    const loadouts: [readonly AbilityKind[] | null, readonly AbilityKind[] | null] = [config.abilities?.teams[0] ?? null, config.abilities?.teams[1] ?? null];
    if (house) loadouts[house.team] = houseLevelRules(house.level).abilities;
    const teams = abilityTeams(rules, loadouts, state.manual.teams);
    if (teams) state.abilities = { teams, frozen: [0, 0, 0, 0, 0, 0], used: [], pulled: [] };
  }
  spawnFuel(state, true);
  return state;
}

/** The setup's house crew, checked, or null. It must be an AI team. */
function houseSetupFor(config: MatchConfig): HouseSetup | null {
  const house = config.house;
  if (!house) return null;
  if (house.team !== 0 && house.team !== 1) throw new Error("house team must be 0 or 1");
  houseLevelRules(house.level);
  if (config.manual?.teams[house.team]) throw new Error(`team ${house.team} is a player's, not a house crew`);
  return house;
}

/** Each manual team's ability state from its loadout, or null when no manual team brought any. */
function abilityTeams(
  rules: Ruleset,
  loadouts: readonly [readonly AbilityKind[] | null, readonly AbilityKind[] | null],
  manual: [ManualTeamState | null, ManualTeamState | null],
): [AbilityTeamState | null, AbilityTeamState | null] | null {
  const teams: [AbilityTeamState | null, AbilityTeamState | null] = [null, null];
  for (const team of [0, 1] as const) {
    const brought = loadouts[team];
    if (!brought || brought.length === 0 || !manual[team]) continue;
    for (const kind of brought) if (!ABILITY_KINDS.includes(kind)) throw new Error(`unknown ability ${String(kind)}`);
    const kinds = ABILITY_KINDS.filter((kind) => brought.includes(kind));
    const uses = { fly: 0, magnet: 0, freeze: 0 };
    for (const kind of kinds) uses[kind] = rules.abilities.uses[kind];
    teams[team] = { kinds, uses, active: { fly: 0, magnet: 0 }, cooldown: { fly: 0, magnet: 0, freeze: 0 }, flyer: null, magnet: null, cruiseY: 0 };
  }
  return teams[0] || teams[1] ? teams : null;
}

/** Each manual team's starting state, or null when the setup names no manual team. */
function manualTeams(setup: MatchConfig["manual"], rules: Ruleset): [ManualTeamState | null, ManualTeamState | null] | null {
  if (!setup || (!setup.teams[0] && !setup.teams[1])) return null;
  const team = (id: TeamId): ManualTeamState | null => {
    const entry = setup.teams[id];
    if (!entry) return null;
    if (entry.slot !== 0 && entry.slot !== 1 && entry.slot !== 2) throw new Error(`manual slot for team ${id} must be 0, 1 or 2`);
    return newManualBody(id, entry.slot, rules);
  };
  return [team(0), team(1)];
}

/** A manual body's starting state for `team` driving `slot`. */
function newManualBody(id: TeamId, slot: 0 | 1 | 2, rules: Ruleset): ManualTeamState {
  const tank = rules.manual.stamina;
  return {
    slot,
    switchCooldown: 0,
    input: null,
    vy: 0,
    airborne: false,
    dashTicks: 0,
    dashCooldown: 0,
    // Facing the rival base: team 0 looks along +X (step 64), team 1 along -X (step 192).
    aim: id === 0 ? 64 : 192,
    rejoin: [null, null, null],
    stamina: tank.max,
    staminaRest: tank.regenDelayTicks + 1,
    knockTicks: 0,
    knockVx: 0,
    knockVz: 0,
  };
}

/**
 * Sets `team`'s input for the coming step (call it before each `step`, like
 * issueCommand). Stores a copy on `state.manual.teams[team].input`; `null` means
 * no input this tick, so the controlled slot plays on AI autopilot. Each input acts for one
 * step only: `step` clears it, so a step with no applyInput is autopilot too. False, and
 * nothing changes, when the match is over, the team isn't manual or the input is malformed
 * (see isManualInput).
 */
export function applyInput(state: MatchState, team: TeamId, input: ManualInput | null): boolean {
  if (state.phase === "finished") return false;
  const manual = state.manual?.teams[team];
  // A house crew's ace takes its input from the brain alone (house-ai.ts).
  if (!manual || state.house?.team === team) return false;
  if (input === null) {
    manual.input = null;
    return true;
  }
  if (!isManualInput(input)) return false;
  manual.input = { moveX: input.moveX, moveZ: input.moveZ, aim: input.aim, buttons: input.buttons };
  if (state.abilities && input.ability) manual.input.ability = input.ability;
  return true;
}

function defaultStrategy(team: TeamId): Strategy {
  const mirror: Strategy = parseStrategy({
    schemaVersion: 1,
    slots: [
      { slot: 0, role: "collect", route: "safe", returnAtFuel: 2 },
      { slot: 1, role: "collect", route: "fast", returnAtFuel: 1 },
      { slot: 2, role: "disrupt", target: "highest_fuel_enemy", route: "fast" },
    ],
    fallback: "regroup",
  });
  void team;
  return mirror;
}

function freshOrders(): TeamOrders {
  return {
    issued: { rush: -1, regroup: -1, defend: -1 },
    until: { rush: -1, regroup: -1, defend: -1 },
    ready: { rush: 0, regroup: 0, defend: 0 },
    anchor: null,
    shieldUntil: -1,
  };
}

/** Issues an order for `team` (see OrderRules); false when it isn't accepted now (see orderReady). */
export function issueCommand(state: MatchState, team: TeamId, kind: CommandKind): boolean {
  if (!orderReady(state, team, kind)) return false;
  const rules = state.rules.orders;
  const orders = state.orders[team];
  const window = orderWindowTicks(rules, kind);
  orders.issued[kind] = state.tick;
  orders.until[kind] = state.tick + window;
  orders.ready[kind] = state.tick + rules[kind].rechargeTicks;
  state.commands[team] = { kind, untilTick: state.tick + window, cooldownUntil: state.tick + commandCooldownTicks(state) };
  if (kind === "regroup") {
    orders.anchor = regroupAnchor(state, team).slot;
    orders.shieldUntil = state.tick + rules.regroup.shieldTicks;
  }
  const label = kind === "rush" ? "Rush" : kind === "regroup" ? "Regroup" : "Defend";
  pushEvent(state, team, `${label} ordered`);
  for (const agent of teamAgents(state, team)) agent.commitmentTicks = 0;
  return true;
}

/** How long an order acts, in ticks: Rush's bank, Regroup's shield or rally (the longer), Defend's strike. */
function orderWindowTicks(rules: Ruleset["orders"], kind: CommandKind): number {
  if (kind === "rush") return rules.rush.bankTicks;
  if (kind === "regroup") return Math.max(rules.regroup.shieldTicks, rules.regroup.rallyTicks);
  return rules.defend.strikeTicks;
}

/**
 * Regroup's anchor, picked when it is issued: the agent carrying the most (lowest slot on a
 * tie); with nobody carrying, the collector nearest a rival disruptor; else the first
 * collector; else slot 0.
 */
function regroupAnchor(state: MatchState, team: TeamId): AgentState {
  const mine = teamAgents(state, team).sort((a, b) => a.slot - b.slot);
  let best: AgentState | undefined;
  for (const agent of mine) if (agent.carried > 0 && (!best || agent.carried > best.carried)) best = agent;
  if (best) return best;
  const hunters = state.agents.filter((other) => other.team !== team && other.role === "disrupt");
  let bestDistance = -1;
  for (const agent of mine) {
    if (agent.role !== "collect") continue;
    for (const hunter of hunters) {
      const distance = distance2(agent, hunter);
      if (bestDistance < 0 || distance < bestDistance) {
        bestDistance = distance;
        best = agent;
      }
    }
  }
  return best ?? mine.find((agent) => agent.role === "collect") ?? mine[0]!;
}

/** Whether `team` may issue `kind` now: the match is on, the shared lockout is over and that order has recharged. */
export function orderReady(state: MatchState, team: TeamId, kind: CommandKind): boolean {
  if (state.phase === "finished") return false;
  const current = state.commands[team];
  if (current && state.tick < current.cooldownUntil) return false;
  return state.tick >= state.orders[team].ready[kind];
}

/** Ticks until `team` may issue `kind`: the longer of the shared lockout and that order's recharge. */
export function orderCooldownRemaining(state: MatchState, team: TeamId, kind: CommandKind): number {
  return Math.max(commandCooldownRemaining(state, team), state.orders[team].ready[kind] - state.tick, 0);
}

/**
 * The orders acting on `team` this tick, in Rush, Regroup, Defend order: each one whose window
 * is open (Rush banking, Regroup shielding or rallying, Defend striking).
 */
export function activeOrders(state: MatchState, team: TeamId): CommandKind[] {
  const orders = state.orders[team];
  return (["rush", "regroup", "defend"] as const).filter((kind) => orders.issued[kind] >= 0 && state.tick <= orders.until[kind]);
}

/** The Regroup shield's anchor slot and last tick while it is up, else null. */
export function regroupShield(state: MatchState, team: TeamId): { anchor: 0 | 1 | 2; untilTick: number } | null {
  const orders = state.orders[team];
  if (orders.anchor === null || state.tick > orders.shieldUntil) return null;
  return { anchor: orders.anchor, untilTick: orders.shieldUntil };
}

export function step(state: MatchState): MatchState {
  if (state.phase === "finished") return state;
  // A house crew's ace decides its input as a player would, before the step (house-ai.ts).
  if (state.house && state.manual) driveHouse(state, state.house, state.manual.teams);
  // An order in the input acts as issueCommand would just before this step.
  if (state.manual) issueInputOrders(state, state.manual.teams);
  state.tick += 1;
  state.pulses = [];
  if (state.manual) beginManualTick(state, state.manual.teams);
  if (state.abilities && state.manual) beginAbilitiesTick(state, state.abilities, state.manual.teams);
  // Sorted once per step: team and slot never change, so every pass sees the same order.
  const ordered = turnOrder(state);
  const decisionEvery = Math.max(1, Math.round(state.rules.simHz / state.rules.decisionHz));
  if (state.tick % SPAWN_INTERVAL === 0) spawnFuel(state, false);
  spawnBalanceFuel(state, state.rules.balance);
  if (state.tick % decisionEvery === 0) {
    for (const agent of ordered) {
      // A player-driven agent has no goal: its zone node stands in (tickManual).
      if (state.manual && manualDriven(state, agent)) continue;
      chooseGoal(state, agent);
    }
  }
  for (const agent of ordered) tickAgent(state, agent);
  resolveDisrupt(state, ordered);
  resolveOutcome(state);
  // Each input acts for one step; a step with none applied plays that slot on autopilot.
  if (state.manual) for (const body of state.manual.teams) if (body) body.input = null;
  return state;
}

/**
 * House AI (house-ai.ts): the brain's input for the ace this step, stored as applyInput
 * would store a player's (an ability press only rides along when the match has abilities).
 * The ace's body is the house team's manual state, so it can't be driven from outside too.
 */
function driveHouse(state: MatchState, house: HouseState, teams: [ManualTeamState | null, ManualTeamState | null]): void {
  const body = teams[house.team];
  if (!body) return;
  const input = houseInput(state, house);
  body.input = { moveX: input.moveX, moveZ: input.moveZ, aim: input.aim, buttons: input.buttons };
  if (state.abilities && input.ability) body.input.ability = input.ability;
}

/**
 * An order in a manual team's input (bits 5–6 of buttons, orderOf) is issued
 * exactly as issueCommand(state, team, kind) would be before this step, with the same rules
 * and cooldowns. The press is used up either way: the input acts for this one step only.
 */
function issueInputOrders(state: MatchState, teams: [ManualTeamState | null, ManualTeamState | null]): void {
  for (const team of [0, 1] as const) {
    const input = teams[team]?.input;
    const kind = input ? orderOf(input.buttons) : null;
    if (kind) issueCommand(state, team, kind);
  }
}

/**
 * Start of a step: the shot list resets, the switch and dash timers count down
 * (the dash cooldown only once the dash is over), and a switch press moves control on.
 */
function beginManualTick(state: MatchState, teams: [ManualTeamState | null, ManualTeamState | null]): void {
  state.shots = [];
  for (const team of [0, 1] as const) {
    const body = teams[team];
    if (!body) continue;
    if (body.switchCooldown > 0) body.switchCooldown -= 1;
    if (body.dashTicks > 0) body.dashTicks -= 1;
    else if (body.dashCooldown > 0) body.dashCooldown -= 1;
    // The sprint tank rests (and refills) before this tick's move spends it.
    restStamina(body, state.rules.manual.stamina);
    if (body.input && (body.input.buttons & BUTTON.switch) !== 0) switchControl(state, team, body);
  }
}

/**
 * The switch button: control moves to the next teammate (slot + 1, then slot + 2) that isn't
 * knocked down, once switchCooldown has run out and the current agent is on the ground (a jump
 * or fall finishes first). The agent left behind goes back to the AI, which walks it to its
 * rejoin node first and re-decides its goal on the next decision tick. A refused press is
 * simply used up.
 */
function switchControl(state: MatchState, team: TeamId, body: ManualTeamState): void {
  if (body.switchCooldown > 0 || body.airborne) return;
  const mine = teamAgents(state, team);
  for (const offset of [1, 2]) {
    const slot = ((body.slot + offset) % 3) as 0 | 1 | 2;
    const next = mine.find((agent) => agent.slot === slot);
    if (!next || next.recoveryTicks > 0) continue;
    const previous = mine.find((agent) => agent.slot === body.slot);
    if (previous) previous.commitmentTicks = 0;
    body.slot = slot;
    body.switchCooldown = state.rules.manual.switchCooldownTicks;
    body.dashTicks = 0;
    body.vy = 0;
    body.rejoin[slot] = null;
    // A shove in progress stays with the agent it hit.
    body.knockTicks = 0;
    return;
  }
}

/* --------------------------------------------------------------- abilities */

/**
 * Start of a step (after a switch): the ability timers count down, then an
 * ability pressed in each manual team's input is used by the driven agent.
 *
 * - An ability is refused (the press is simply used up) when the team didn't bring it, has
 *   no use left, it is cooling down, or the driven agent is stunned, frozen or knocked down.
 * - Fly takes off toward its cruise height; Fly pressed in flight lands (no use spent).
 * - Magnet starts pulling for magnetTicks.
 * - Freeze holds the rival aimedTarget picks along the aim (freezeRangeMilli, freezeConeSteps)
 *   for freezeTicks through stunTicks; with no rival in reach no use is spent.
 */
function beginAbilitiesTick(state: MatchState, abilities: AbilitiesState, manual: [ManualTeamState | null, ManualTeamState | null]): void {
  const rules = state.rules.abilities;
  abilities.used = [];
  abilities.pulled = [];
  for (let i = 0; i < abilities.frozen.length; i += 1) if (abilities.frozen[i]! > 0) abilities.frozen[i]! -= 1;
  for (const team of [0, 1] as const) {
    const own = abilities.teams[team];
    const body = manual[team];
    if (!own || !body) continue;
    for (const kind of ABILITY_KINDS) if (own.cooldown[kind] > 0) own.cooldown[kind] -= 1;
    if (own.active.fly > 0) {
      own.active.fly -= 1;
      if (own.active.fly === 0) own.flyer = null;
    }
    if (own.active.magnet > 0) {
      own.active.magnet -= 1;
      if (own.active.magnet === 0) own.magnet = null;
    }
    const kind = body.input ? abilityOf(body.input) : null;
    if (!kind) continue;
    const agent = teamAgents(state, team).find((candidate) => candidate.slot === body.slot);
    if (!agent) continue;
    // Fly pressed in flight: land now (gravity takes over), no use spent.
    if (kind === "fly" && own.active.fly > 0 && own.flyer === agent.slot) {
      own.active.fly = 0;
      own.flyer = null;
      continue;
    }
    if (!own.kinds.includes(kind) || own.uses[kind] <= 0 || own.cooldown[kind] > 0) continue;
    if (agent.stunTicks > 0 || agent.recoveryTicks > 0) continue;
    if (kind === "fly") {
      own.active.fly = rules.flyTicks;
      own.flyer = agent.slot;
      own.cruiseY = flightCruiseMilli(agent.y, rules.flyLiftMilli, rules.flyCeilingMilli);
      own.cooldown.fly = rules.flyTicks + rules.cooldownTicks;
    } else if (kind === "magnet") {
      own.active.magnet = rules.magnetTicks;
      own.magnet = agent.slot;
      own.cooldown.magnet = rules.magnetTicks + rules.cooldownTicks;
    } else {
      const victim = aimedTarget(state.agents, agent, body.aim, { ...state.rules.manual, pulseRangeMilli: rules.freezeRangeMilli, pulseConeSteps: rules.freezeConeSteps });
      if (!victim) {
        abilities.used.push({ tick: state.tick, team, slot: agent.slot, kind, target: null });
        continue;
      }
      victim.stunTicks = Math.max(victim.stunTicks, rules.freezeTicks);
      victim.depositTicks = 0;
      abilities.frozen[victim.team * 3 + victim.slot] = rules.freezeTicks;
      own.cooldown.freeze = rules.freezeTicks + rules.cooldownTicks;
      endFlight(state, victim);
      abilities.used.push({ tick: state.tick, team, slot: agent.slot, kind, target: { team: victim.team, slot: victim.slot } });
      own.uses.freeze -= 1;
      pushEvent(state, team, "Froze a rival for 3 seconds");
      continue;
    }
    own.uses[kind] -= 1;
    abilities.used.push({ tick: state.tick, team, slot: agent.slot, kind, target: null });
  }
}

/** The flight the agent is on (Fly), or null. */
function flightOf(state: MatchState, agent: AgentState): Flight | null {
  const rules = state.rules.abilities;
  const own = state.abilities?.teams[agent.team];
  if (!own || own.active.fly <= 0 || own.flyer !== agent.slot) return null;
  return { cruiseY: own.cruiseY, climbMilli: rules.flyClimbMilli, permille: rules.flyPermille };
}

/** Ends the agent's flight, if it is flying (stunned, frozen or knocked out of the air). */
function endFlight(state: MatchState, agent: AgentState): void {
  const own = state.abilities?.teams[agent.team];
  if (!own || own.flyer !== agent.slot) return;
  own.active.fly = 0;
  own.flyer = null;
}

/**
 * Magnet: every loose cell within magnetRadiusMilli of the agent on the ground
 * plane is pulled in and picked up, nearest first (lowest id on a tie), up to its carry limit.
 */
function magnetPull(state: MatchState, agent: AgentState): void {
  const rules = state.rules.abilities;
  const abilities = state.abilities;
  const own = abilities?.teams[agent.team];
  if (!abilities || !own || own.active.magnet <= 0 || own.magnet !== agent.slot) return;
  const limit = kitCarryLimit(state.rules, agent.kit);
  const reach2 = rules.magnetRadiusMilli * rules.magnetRadiusMilli;
  const near: { cell: FuelCell; distance: number }[] = [];
  for (const cell of state.fuel) {
    if (cell.state !== "loose") continue;
    const node = milli(NODES[cell.node]);
    const dx = node.x - agent.x;
    const dz = node.z - agent.z;
    const distance = dx * dx + dz * dz;
    if (distance <= reach2) near.push({ cell, distance });
  }
  near.sort((a, b) => a.distance - b.distance || a.cell.id - b.cell.id);
  for (const { cell } of near) {
    if (agent.carried >= limit) break;
    abilities.pulled.push({ team: agent.team, slot: agent.slot, cell: cell.id, node: cell.node });
    takeCell(agent, cell);
  }
}

/**
 * One tick of the agent a player drives. The usual timers apply: a stunned or
 * knocked-down agent can't steer (gravity still finishes a jump). It moves (manual.ts), takes
 * its zone node, picks up the nearest loose cell in reach (any role, up to its carry limit)
 * and banks near its base. Falling into the void is a knockdown at the fall landing.
 */
function tickManual(state: MatchState, agent: AgentState, body: ManualTeamState): void {
  const rules = state.rules.manual;
  let input = body.input;
  if (input) body.aim = input.aim;
  if (agent.stunTicks > 0) {
    agent.stunTicks -= 1;
    agent.depositTicks = 0;
    input = null;
    // A stun or a freeze knocks a flier out of the air (gravity brings it down).
    endFlight(state, agent);
  } else if (agent.recoveryTicks > 0) {
    agent.recoveryTicks -= 1;
    agent.depositTicks = 0;
    input = null;
  }
  const steering = input !== null;
  const carrying = agent.carried > 0;
  const speed = kitSpeedMilli(state.rules, agent.kit, carrying);
  if (moveManualBody(agent, body, input, speed, state.rules, flightOf(state, agent))) {
    knockDown(state, agent, fallLanding(agent.x, agent.z), kitRecoveryTicks(state.rules, agent.kit));
    pushEvent(state, agent.team, "Fell into the gap");
    return;
  }
  const zone = zoneNode(agent.x, agent.y, agent.z);
  agent.node = zone;
  agent.path = [zone];
  agent.pathCursor = 0;
  agent.goal = zone;
  agent.commitmentTicks = 0;
  if (!body.airborne) body.rejoin[agent.slot] = rejoinNode(agent.x, agent.y, agent.z);
  if (state.abilities && agent.stunTicks === 0 && agent.recoveryTicks === 0) magnetPull(state, agent);
  if (!steering) return;
  const reach = rules.pickupRadiusMilli;
  if (agent.carried < kitCarryLimit(state.rules, agent.kit)) {
    const cell = nearestLooseCell(state, agent, reach);
    if (cell) takeCell(agent, cell);
  }
  const base = milli(NODES[baseOf(agent.team)]);
  depositAt(state, agent, distance2(agent, base) <= rules.depositRadiusMilli * rules.depositRadiusMilli);
}

/**
 * An AI agent a player left off the node graph walks straight to its rejoin node
 * (never across the void) before it follows a path again; its zone node stands in on the way.
 * On arrival it plans its path to its goal from there. False when it has no rejoin to do.
 */
function rejoinStep(state: MatchState, agent: AgentState): boolean {
  const body = state.manual?.teams[agent.team];
  const target = body?.rejoin[agent.slot];
  if (!body || !target) return false;
  const speed = aiSpeedMilli(state, agent);
  agent.depositTicks = 0;
  if (!moveToward(agent, milli(NODES[target]), speed)) {
    agent.node = zoneNode(agent.x, agent.y, agent.z);
    return true;
  }
  body.rejoin[agent.slot] = null;
  agent.node = target;
  agent.path = planPath(agent, agent.goal, agent.route);
  agent.pathCursor = 0;
  tryPickup(state, agent);
  return true;
}

export function runMatch(state: MatchState, maxTicks?: number): MatchState {
  const limit =
    maxTicks ??
    ticks(state.rules.regulationSeconds + state.rules.overtimeSeconds, state.rules.simHz) + 5;
  while (state.phase !== "finished" && state.tick < limit) step(state);
  return state;
}

/** Ticks a team waits between orders. */
export function commandCooldownTicks(state: MatchState): number {
  return ticks(state.rules.commandCooldownSeconds, state.rules.simHz);
}

export function commandCooldownRemaining(state: MatchState, team: TeamId): number {
  const current = state.commands[team];
  if (!current) return 0;
  return Math.max(0, current.cooldownUntil - state.tick);
}

function spawnFuel(state: MatchState, initial: boolean): void {
  for (const node of FUEL_SPAWNS) {
    const occupied = state.fuel.some((cell) => cell.state === "loose" && cell.node === node);
    if (occupied) continue;
    if (!initial && state.fuel.filter((cell) => cell.state === "loose").length >= 6) return;
    state.fuel.push({
      id: state.nextFuelId,
      node,
      state: "loose",
      carrier: null,
    });
    state.nextFuelId += 1;
    state.spawned += 1;
  }
}

/** Salts for the balance spawns' seeded picks, so they never echo teamFirst's or tie's hashes. */
const SIDE_SALT = 0x51de5;
const CRATE_SALT = 0xc7a7e;

/**
 * The seeded extra fuel (BalanceRules). Every sideEveryTicks, from a seeded offset
 * after the first interval, a mirrored pair of cells lands on a seeded side lane (both nodes
 * free and room under sideLooseCap), so neither half gets more; and at each crate mark of
 * regulation a crate of crateCells lands on a seeded centre spawn.
 */
function spawnBalanceFuel(state: MatchState, balance: BalanceRules): void {
  const regulation = ticks(state.rules.regulationSeconds, state.rules.simHz);
  if (state.phase === "regulation") {
    for (const left of balance.crateTicksLeft) {
      if (left <= 0 || state.tick !== regulation - left) continue;
      const node = FUEL_SPAWNS[mix32(hashSeed([state.seed, left, CRATE_SALT])) % FUEL_SPAWNS.length]!;
      for (let i = 0; i < balance.crateCells; i += 1) addLooseCell(state, node);
      pushEvent(state, null, "A fuel crate landed");
    }
  }
  const every = balance.sideEveryTicks;
  if (every <= 0 || balance.sidePairs.length === 0 || state.tick < every) return;
  if (state.tick % every !== mix32(hashSeed([state.seed, SIDE_SALT])) % every) return;
  const pair = balance.sidePairs[mix32(hashSeed([state.seed, state.tick, SIDE_SALT])) % balance.sidePairs.length]!;
  const loose = looseFuel(state);
  if (loose.length + pair.length > balance.sideLooseCap) return;
  if (loose.some((cell) => pair.includes(cell.node))) return;
  for (const node of pair) addLooseCell(state, node);
}

function addLooseCell(state: MatchState, node: NodeId): void {
  state.fuel.push({ id: state.nextFuelId, node, state: "loose", carrier: null });
  state.nextFuelId += 1;
  state.spawned += 1;
}

function chooseGoal(state: MatchState, agent: AgentState): void {
  if (agent.commitmentTicks > 0) {
    agent.commitmentTicks -= 1;
    return;
  }
  // An order moves only the carriers it names (loaded carriers on Rush, the anchor on Regroup)
  // and never changes a route; everyone else plays the plan.
  setGoal(agent, orderGoal(state, agent) ?? planGoal(state, agent), agent.route);
}

/** The goal the agent's role gives it. */
function planGoal(state: MatchState, agent: AgentState): NodeId {
  if (agent.role === "collect") return collectGoal(state, agent);
  if (agent.role === "escort") return escortCollects(state, agent) ? collectGoal(state, agent) : escortGoal(state, agent);
  return disruptorCollects(state, agent) ? collectGoal(state, agent) : disruptGoal(state, agent);
}

/** Whether a disruptor with its pulse recharging plays collector (BalanceRules.disruptorCollectTicks). */
function disruptorCollects(state: MatchState, agent: AgentState): boolean {
  const ticksLeft = state.rules.balance.disruptorCollectTicks;
  return ticksLeft > 0 && agent.role === "disrupt" && agent.abilityCooldown > ticksLeft;
}

/** Whether a player controls `agent`: its team's manual slot, driven this tick or on autopilot. */
function playerSlot(state: MatchState, agent: AgentState): boolean {
  return state.manual?.teams[agent.team]?.slot === agent.slot;
}

/**
 * The teammate an escort shadows: its plan's target, unless a player drives that slot (a
 * player outruns any bodyguard). Then it is the team's next collector the AI plays
 * (slot order), or undefined when there is none (the escort collects, escortCollects).
 */
function escortTargetOf(state: MatchState, agent: AgentState): AgentState | undefined {
  const target = state.agents.find((other) => other.team === agent.team && other.slot === agent.targetSlot);
  if (!target || !playerSlot(state, target)) return target;
  return teamAgents(state, agent.team)
    .sort((a, b) => a.slot - b.slot)
    .find((other) => other !== agent && other !== target && other.role === "collect" && !playerSlot(state, other));
}

/** An escort whose target a player drives, with no AI collector to guard instead, plays collector. */
function escortCollects(state: MatchState, agent: AgentState): boolean {
  if (agent.role !== "escort") return false;
  const target = state.agents.find((other) => other.team === agent.team && other.slot === agent.targetSlot);
  return !!target && playerSlot(state, target) && !escortTargetOf(state, agent);
}

/**
 * The loose cell an AI teammate leaves to its player: the
 * one nearest the player's agent (lowest id on a tie), while it has room and is no further
 * from that cell than `agent`. Null otherwise, or for the player's own agent.
 */
function playerCell(state: MatchState, agent: AgentState, loose: readonly FuelCell[]): FuelCell | null {
  const body = state.manual?.teams[agent.team];
  if (!body || body.slot === agent.slot) return null;
  const player = state.agents.find((other) => other.team === agent.team && other.slot === body.slot);
  if (!player || player.carried >= kitCarryLimit(state.rules, player.kit)) return null;
  let best: FuelCell | null = null;
  let bestDistance = 0;
  for (const cell of loose) {
    const distance = distanceMilli(player, NODES[cell.node]);
    if (!best || distance < bestDistance || (distance === bestDistance && cell.id < best.id)) {
      best = cell;
      bestDistance = distance;
    }
  }
  return best && bestDistance <= distanceMilli(agent, NODES[best.node]) ? best : null;
}

/** Whether `team`'s Rush window (orders.rush.bankTicks from the order) is open. */
function rushOpen(state: MatchState, team: TeamId): boolean {
  const issued = state.orders[team].issued.rush;
  return issued >= 0 && state.tick <= issued + state.rules.orders.rush.bankTicks;
}

/**
 * How far an AI agent moves this tick: its kit's speed times its catch-up pace (BalanceRules:
 * a house crew presses when behind and eases off ahead, a player's AI teammates press when
 * their team is behind) and rushSprintPermille while its team's Rush is open, never past
 * maxManualStepMilli.
 */
function aiSpeedMilli(state: MatchState, agent: AgentState): number {
  const carrying = agent.carried > 0;
  const speed = kitSpeedMilli(state.rules, agent.kit, carrying);
  const balance = state.rules.balance;
  let permille = 1000;
  const teams = state.manual?.teams;
  if (teams && (teams[0] || teams[1])) {
    // Catch-up pace: the side that trails presses (a player's teammates never ease off). A
    // house crew's agents keep the house pace beside their ace (house-ai.ts).
    const lead = state.deposited[agent.team] - state.deposited[agent.team === 0 ? 1 : 0];
    if (teams[agent.team] && state.house?.team !== agent.team) {
      permille = Math.min(balance.allyMaxPermille, balance.allySpeedPermille + Math.max(0, -lead) * balance.allyPressPermille);
    } else {
      const swing = lead < 0 ? Math.max(0, -lead - balance.opponentPressGrace) * balance.opponentPressPermille : -lead * balance.opponentEasePermille;
      permille = Math.max(balance.opponentMinPermille, Math.min(balance.opponentMaxPermille, balance.opponentSpeedPermille + swing));
    }
  }
  if (rushOpen(state, agent.team)) permille = Math.round((permille * balance.rushSprintPermille) / 1000);
  if (permille === 1000) return speed;
  // Never past a driven agent's top step, which the web loop stays under to tell a move from a teleport.
  return Math.max(1, Math.min(Math.round((speed * permille) / 1000), maxManualStepMilli(state.rules)));
}

/** Whether an AI agent is within aiDepositRadiusMilli of its base (it banks from there). */
function inBankReach(state: MatchState, agent: AgentState): boolean {
  const reach = state.rules.balance.aiDepositRadiusMilli;
  return reach > 0 && distance2(agent, milli(NODES[baseOf(agent.team)])) <= reach * reach;
}

function setGoal(agent: AgentState, goal: NodeId, route: Route): void {
  if (goal !== agent.goal) {
    agent.goal = goal;
    agent.path = planPath(agent, goal, route);
    agent.pathCursor = 0;
    agent.commitmentTicks = 2;
  }
}

/**
 * The goal an open order gives this agent, or null to play the plan. Rush sends a carrier
 * holding bankMinCells+ home; Regroup's rally sends the anchor home while it holds
 * rallyMinCells+. Both only ever send a carrier home to bank.
 */
function orderGoal(state: MatchState, agent: AgentState): NodeId | null {
  const rules = state.rules.orders;
  const orders = state.orders[agent.team];
  const rush = orders.issued.rush;
  if (rush >= 0 && state.tick <= rush + rules.rush.bankTicks && agent.carried >= Math.max(1, rules.rush.bankMinCells)) return baseOf(agent.team);
  const regroup = orders.issued.regroup;
  const rally = regroup >= 0 && state.tick <= regroup + rules.regroup.rallyTicks && agent.slot === orders.anchor;
  if (rally && rules.regroup.rallyMinCells > 0 && agent.carried >= rules.regroup.rallyMinCells) return baseOf(agent.team);
  return null;
}

/** The node an agent is walking toward (its own node when standing). */
function headingOf(agent: AgentState): NodeId {
  return agent.path[Math.min(agent.pathCursor + 1, agent.path.length - 1)] ?? agent.node;
}

/**
 * A new path from the agent's node to `goal`. The original rules re-route from the last
 * node reached even when the agent is halfway along an edge, so it walks straight to the
 * new first hop and can cut across the void. Kitted agents finish the edge they're on
 * first, so every position stays on a path segment (test/kits.test.ts checks this).
 */
function planPath(agent: AgentState, goal: NodeId, route: Route): NodeId[] {
  if (!agent.kit) return shortestPath(agent.node, goal, route);
  const direct = shortestPathFor(agent.team, agent.node, goal, route);
  const heading = headingOf(agent);
  if (heading === agent.node || direct[1] === heading) return direct;
  const at = milli(NODES[agent.node]);
  if (agent.x === at.x && agent.y === at.y && agent.z === at.z) return direct;
  return [agent.node, ...shortestPathFor(agent.team, heading, goal, route)];
}

function collectGoal(state: MatchState, agent: AgentState): NodeId {
  if (agent.carried >= returnThreshold(state, agent) || (agent.carried > 0 && looseFuel(state).length === 0)) {
    return baseOf(agent.team);
  }
  const loose = looseFuel(state);
  if (loose.length === 0) return baseOf(agent.team);
  const ranked = [...loose].sort((a, b) => {
    const da = distanceMilli(agent, NODES[a.node]);
    const db = distanceMilli(agent, NODES[b.node]);
    if (da !== db) return da - db;
    return tie(state, agent, a.id) - tie(state, agent, b.id);
  });
  // Never race the player to the cell it is nearer to; take the next one instead.
  if (ranked.length > 1) {
    const yielded = playerCell(state, agent, loose);
    if (yielded) return ranked.find((cell) => cell !== yielded)!.node;
  }
  return ranked[0]!.node;
}

function escortGoal(state: MatchState, agent: AgentState): NodeId {
  const target = escortTargetOf(state, agent);
  if (agent.kit) return kitEscortGoal(state, agent, target);
  return target?.node ?? pocketOf(agent.team);
}

/** Loose cells a scavenging escort will leave its target for, within this reach of the target. */
const SCAVENGE_REACH_MILLI = 9000;

/**
 * Kitted escorts shadow the node their target is heading to (not the one it just left),
 * so a guard is close when a pulse comes. A scavenger also grabs loose cells near its
 * target and runs them home when it is full or its target heads home.
 */
function kitEscortGoal(state: MatchState, agent: AgentState, target: AgentState | undefined): NodeId {
  const home = baseOf(agent.team);
  const limit = kitCarryLimit(state.rules, agent.kit);
  const targetHome = !target || target.goal === home;
  if (agent.carried > 0 && (agent.carried >= limit || targetHome)) return home;
  if (agent.kit?.scavenge && agent.carried < limit && target) {
    let best: FuelCell | undefined;
    let bestDistance = SCAVENGE_REACH_MILLI * SCAVENGE_REACH_MILLI;
    for (const cell of state.fuel) {
      if (cell.state !== "loose") continue;
      const distance = distanceMilli(target, NODES[cell.node]);
      if (distance < bestDistance || (distance === bestDistance && best && cell.id < best.id)) {
        best = cell;
        bestDistance = distance;
      }
    }
    if (best) return best.node;
  }
  if (agent.carried > 0) return home;
  return target ? headingOf(target) : pocketOf(agent.team);
}

function disruptGoal(state: MatchState, agent: AgentState): NodeId {
  // A kitted disruptor that is full (usually after a siphon) banks its cells first.
  if (agent.kit && agent.carried > 0 && agent.carried >= kitCarryLimit(state.rules, agent.kit)) return baseOf(agent.team);
  const enemies = state.agents.filter((other) => other.team !== agent.team);
  const ranked = [...enemies].sort((a, b) => {
    if (a.carried !== b.carried) return b.carried - a.carried;
    return tie(state, agent, a.slot) - tie(state, agent, b.slot);
  });
  const quarry = ranked[0];
  const beyond = state.rules.balance.interceptBeyondMilli;
  // A player's carrier outruns a chase, so cut it off where it must go to bank:
  // its pocket, or its base once it is past the pocket.
  if (quarry && beyond > 0 && quarry.carried > 0 && playerSlot(state, quarry) && distance2(agent, quarry) > beyond * beyond) {
    const base = milli(NODES[baseOf(quarry.team)]);
    const pocket = milli(NODES[pocketOf(quarry.team)]);
    return distance2(quarry, base) <= distance2(pocket, base) ? baseOf(quarry.team) : pocketOf(quarry.team);
  }
  return quarry?.node ?? pocketOf(agent.team === 0 ? 1 : 0);
}

function tickAgent(state: MatchState, agent: AgentState): void {
  if (agent.abilityCooldown > 0) agent.abilityCooldown -= 1;
  if (agent.protectionTicks > 0) agent.protectionTicks -= 1;
  if (agent.guardCooldown > 0) agent.guardCooldown -= 1;
  if (state.manual) {
    const body = manualBody(state, agent);
    if (body) {
      tickManual(state, agent, body);
      return;
    }
  }
  if (agent.stunTicks > 0) {
    agent.stunTicks -= 1;
    agent.depositTicks = 0;
    return;
  }
  if (agent.recoveryTicks > 0) {
    agent.recoveryTicks -= 1;
    agent.depositTicks = 0;
    return;
  }
  if (state.manual && rejoinStep(state, agent)) return;

  const destination = agent.path[Math.min(agent.pathCursor + 1, agent.path.length - 1)] ?? agent.node;
  if (destination !== agent.node) {
    const target = milli(NODES[destination]);
    const speed = aiSpeedMilli(state, agent);
    const arrived = moveToward(agent, target, speed);
    // A carrier within aiDepositRadiusMilli of its base banks on its way in.
    if (inBankReach(state, agent)) depositAt(state, agent, true);
    else agent.depositTicks = 0;
    if (arrived) {
      agent.node = destination;
      agent.pathCursor += 1;
      tryPickup(state, agent);
    } else {
      // A cell within reach is grabbed on the way, before its node is reached.
      tryPickup(state, agent);
    }
    return;
  }

  tryPickup(state, agent);
  tryDeposit(state, agent);
}

function moveToward(agent: AgentState, target: { x: number; y: number; z: number }, speed: number): boolean {
  const dx = target.x - agent.x;
  const dy = target.y - agent.y;
  const dz = target.z - agent.z;
  const dist2 = dx * dx + dy * dy + dz * dz;
  if (dist2 <= speed * speed) {
    agent.x = target.x;
    agent.y = target.y;
    agent.z = target.z;
    return true;
  }
  const dist = Math.round(Math.sqrt(dist2));
  agent.x += Math.round((dx * speed) / dist);
  agent.y += Math.round((dy * speed) / dist);
  agent.z += Math.round((dz * speed) / dist);
  return false;
}

function tryPickup(state: MatchState, agent: AgentState): void {
  if (agent.role !== "collect" && !agent.kit?.scavenge && !escortCollects(state, agent) && !disruptorCollects(state, agent)) return;
  if (agent.carried >= kitCarryLimit(state.rules, agent.kit)) return;
  if (agent.carried >= agent.returnAtFuel && agent.node === baseOf(agent.team)) return;
  const cell = nearestLooseCell(state, agent, state.rules.balance.aiPickupRadiusMilli);
  if (!cell) return;
  takeCell(agent, cell);
}

function takeCell(agent: AgentState, cell: FuelCell): void {
  cell.state = "carried";
  cell.carrier = { team: agent.team, slot: agent.slot };
  agent.carried += 1;
}

/** The nearest loose cell whose node is within `reach` mm of the agent, lowest id on a tie. */
function nearestLooseCell(state: MatchState, agent: AgentState, reach: number): FuelCell | undefined {
  let best: FuelCell | undefined;
  let bestDistance = reach * reach;
  for (const cell of state.fuel) {
    if (cell.state !== "loose") continue;
    const distance = distanceMilli(agent, NODES[cell.node]);
    if (distance > bestDistance || (best && distance === bestDistance && cell.id > best.id)) continue;
    best = cell;
    bestDistance = distance;
  }
  return best;
}

function tryDeposit(state: MatchState, agent: AgentState): void {
  depositAt(state, agent, agent.node === baseOf(agent.team) || inBankReach(state, agent));
}

/** One tick of banking: progress while the agent is at its base with a cell, else the timer resets. */
function depositAt(state: MatchState, agent: AgentState, atBase: boolean): void {
  if (!atBase || agent.carried <= 0) {
    agent.depositTicks = 0;
    return;
  }
  agent.depositTicks += 1;
  const needed = kitDepositTicks(state.rules, agent.kit);
  if (agent.depositTicks < needed) return;
  agent.depositTicks = 0;
  const cell = state.fuel.find(
    (item) => item.state === "carried" && item.carrier?.team === agent.team && item.carrier.slot === agent.slot,
  );
  if (!cell) {
    agent.carried = 0;
    return;
  }
  cell.state = "deposited";
  cell.carrier = null;
  agent.carried -= 1;
  state.deposited[agent.team] += 1;
  pushEvent(state, agent.team, `Deposited fuel. Score ${state.deposited[agent.team]}`);
}

/**
 * Whether an AI pulse from `agent` reaches `other`: on the same node, or for a
 * player-driven victim, which is off the node graph, within aiReachMilli.
 */
function inPulseReach(state: MatchState, agent: AgentState, other: AgentState): boolean {
  const reach = state.rules.manual.aiReachMilli;
  if (manualDriven(state, other)) return distance2(agent, other) <= reach * reach;
  return other.node === agent.node;
}

/** The eligible player-driven rival carrying the most (turn order on a tie), which AI pulses go for first. */
function drivenCarrier(state: MatchState, ordered: AgentState[], eligible: (other: AgentState) => boolean): AgentState | undefined {
  if (!state.manual) return undefined;
  return richestVictim(ordered, (other) => other.carried > 0 && manualDriven(state, other) && eligible(other));
}

/**
 * A pulse from `agent` on `victim` through the blocking chain: the Regroup shield,
 * then a guard; else it lands. `at` overrides the
 * node it is recorded on (an aimed pulse records the victim's).
 */
function strike(state: MatchState, agent: AgentState, victim: AgentState, ordered: AgentState[], at?: NodeId): void {
  if (regroupShielded(state, victim)) {
    agent.abilityCooldown = kitPulseCooldownTicks(state.rules, agent.kit);
    victim.protectionTicks = ticks(state.rules.spawnProtectionSeconds, state.rules.simHz);
    recordPulse(state, agent, victim, "shield", null, [], "regroup", at);
    pushEvent(state, victim.team, "Regroup shield blocked a pulse");
    // shieldBlocks 1: the shield drops once it has blocked a pulse.
    if (state.rules.orders.regroup.shieldBlocks > 0) state.orders[victim.team].shieldUntil = state.tick - 1;
    return;
  }
  const guard = findGuard(state, ordered, victim);
  if (guard) {
    shield(state, agent, victim, guard, at);
    return;
  }
  pulse(state, agent, victim, at);
}

/**
 * The aimed pulse of a player-driven agent, any role. On the fire button, when
 * its pulse is ready and it isn't stunned or knocked down, it hits the rival aimedTarget
 * picks (nearest in range, height and cone) through the usual chain (strike). Hit or miss,
 * the pulse then cools down for aimedPulseCooldownTicks and the shot is recorded in
 * `state.shots` with its tracer.
 */
function fireAimed(state: MatchState, agent: AgentState, ordered: AgentState[]): void {
  const rules = state.rules.manual;
  const body = manualBody(state, agent);
  const input = body?.input;
  if (!body || !input || (input.buttons & BUTTON.fire) === 0) return;
  if (agent.abilityCooldown > 0 || agent.stunTicks > 0 || agent.recoveryTicks > 0) return;
  const aim = body.aim;
  const victim = aimedTarget(ordered, agent, aim, rules);
  const from: PointMilli = { x: agent.x, y: agent.y, z: agent.z };
  const to: PointMilli = victim ? { x: victim.x, y: victim.y, z: victim.z } : aimEndMilli(from, aim, rules.pulseRangeMilli);
  let result: ShotRecord["result"] = "miss";
  if (victim) {
    const first = state.pulses.length;
    strike(state, agent, victim, ordered, victim.node);
    result = state.pulses[first]?.result ?? "hit";
  }
  agent.abilityCooldown = aimedPulseCooldownTicks(state.rules, agent.kit);
  state.shots?.push({
    tick: state.tick,
    team: agent.team,
    slot: agent.slot,
    aim,
    hit: victim ? { team: victim.team, slot: victim.slot } : null,
    from,
    to,
    result,
  });
}

/**
 * This tick's pulses: a player's aimed one, the disruptors' on a rival on their node, and
 * Defend's (empty escorts may pulse a rival carrier on their node while it runs, and every
 * striker may pulse the richest rival carrier within strikeRangeMilli). The Regroup shield is
 * checked before guards, so it never spends one; with shieldBlocks it drops after its first block.
 * While Defend runs, every striker (the disruptor too) skips a rival a guard or a Regroup
 * shield would block, so a strike never ends in a counter-stun or a wasted cooldown: it takes
 * an open target on its node or in range, or holds its pulse.
 */
function resolveDisrupt(state: MatchState, ordered: AgentState[]): void {
  const { defend } = state.rules.orders;
  const late = lateTackle(state);
  for (const agent of ordered) {
    // A player-driven agent never pulses on its own; it fires where it aims.
    if (state.manual && manualDriven(state, agent)) {
      fireAimed(state, agent, ordered);
      continue;
    }
    const issued = state.orders[agent.team].issued.defend;
    const defending = issued >= 0 && state.tick <= issued + defend.strikeTicks;
    // Late in the match an empty-handed escort tackles a player's carrier in reach, unordered.
    const tackler = (defending || late) && agent.role === "escort" && agent.carried === 0;
    const lateOnly = tackler && !defending;
    if (agent.role !== "disrupt" && !tackler) continue;
    if (agent.abilityCooldown > 0 || agent.stunTicks > 0 || agent.recoveryTicks > 0) continue;
    // While Defend runs, a striker never swings at someone a guard or the Regroup shield
    // would block: it picks an open target or holds its pulse (no counter-stun, no cooldown).
    const open = (other: AgentState): boolean => !defending || !(regroupShielded(state, other) || findGuard(state, ordered, other));
    const eligible = (other: AgentState): boolean =>
      other.team !== agent.team &&
      inPulseReach(state, agent, other) &&
      (agent.role === "disrupt" || other.carried > 0) &&
      (!lateOnly || manualDriven(state, other)) &&
      other.protectionTicks <= 0 &&
      other.recoveryTicks <= 0 &&
      open(other);
    // A player-driven carrier in reach first, then someone on its node (a kitted disruptor picks
    // the one carrying the most), then Defend's strike.
    let victim = drivenCarrier(state, ordered, eligible) ?? (agent.kit ? richestVictim(ordered, eligible) : ordered.find(eligible));
    if (!victim && defending && defend.strikeRangeMilli > 0) victim = strikeVictim(ordered, agent, defend.strikeRangeMilli, open);
    if (!victim) continue;
    strike(state, agent, victim, ordered);
  }
}

/**
 * Whether escorts tackle on their own this tick (BalanceRules.lateTackleTicks, lateTackleScore):
 * in the last lateTackleTicks of regulation, in overtime, or once either team
 * has banked lateTackleScore.
 */
function lateTackle(state: MatchState): boolean {
  const balance = state.rules.balance;
  if (balance.lateTackleScore > 0 && Math.max(state.deposited[0], state.deposited[1]) >= balance.lateTackleScore) return true;
  if (balance.lateTackleTicks <= 0) return false;
  return state.phase === "overtime" || state.tick >= ticks(state.rules.regulationSeconds, state.rules.simHz) - balance.lateTackleTicks;
}

/** Defend's strike: the richest rival carrier within `range` of the agent (first in turn order on a tie). */
function strikeVictim(ordered: AgentState[], agent: AgentState, range: number, open: (other: AgentState) => boolean): AgentState | undefined {
  let best: AgentState | undefined;
  for (const other of ordered) {
    if (other.team === agent.team || other.carried <= 0 || other.protectionTicks > 0 || other.recoveryTicks > 0 || !open(other)) continue;
    if (distance2(other, agent) > range * range) continue;
    if (!best || other.carried > best.carried) best = other;
  }
  return best;
}

/** The Regroup shield covers the anchor, and every teammate within shieldRadiusMilli of it, while it is up. */
function regroupShielded(state: MatchState, victim: AgentState): boolean {
  const orders = state.orders[victim.team];
  if (orders.anchor === null || state.tick > orders.shieldUntil) return false;
  const anchor = state.agents.find((other) => other.team === victim.team && other.slot === orders.anchor);
  if (!anchor) return false;
  if (anchor === victim) return true;
  const radius = state.rules.orders.regroup.shieldRadiusMilli;
  return distance2(anchor, victim) <= radius * radius;
}

function richestVictim(ordered: AgentState[], eligible: (other: AgentState) => boolean): AgentState | undefined {
  let best: AgentState | undefined;
  for (const other of ordered) {
    if (eligible(other) && (!best || other.carried > best.carried)) best = other;
  }
  return best;
}

/**
 * protect_carrier: the first ready guard on the victim's team within reach, if the
 * victim is carrying fuel. Only kitted escorts whose strategy slot asks for
 * protect_carrier can guard, so matches without kits never get here with a result.
 */
function findGuard(state: MatchState, ordered: AgentState[], victim: AgentState): AgentState | undefined {
  if (victim.carried <= 0) return undefined;
  for (const other of ordered) {
    const guard = other.kit?.guard;
    if (!guard || other === victim || other.team !== victim.team) continue;
    if (other.role !== "escort" || other.ability !== "protect_carrier") continue;
    if (other.guardCooldown > 0 || other.stunTicks > 0 || other.recoveryTicks > 0) continue;
    const dx = other.x - victim.x;
    const dy = other.y - victim.y;
    const dz = other.z - victim.z;
    const reach = guard.radiusMilli;
    if (dx * dx + dy * dy + dz * dz <= reach * reach) return other;
  }
  return undefined;
}

function shield(state: MatchState, agent: AgentState, victim: AgentState, guard: AgentState, at?: NodeId): void {
  agent.abilityCooldown = kitPulseCooldownTicks(state.rules, agent.kit);
  guard.guardCooldown = kitGuardCooldownTicks(state.rules, guard.kit);
  victim.protectionTicks = ticks(state.rules.spawnProtectionSeconds, state.rules.simHz);
  recordPulse(state, agent, victim, "shield", guard, [], undefined, at);
  pushEvent(state, victim.team, "Guard blocked a pulse");
  // Counter: the guard stuns the attacker (recorded as the guard's own ground hit).
  const counter = kitCounterStunTicks(state.rules, guard.kit);
  if (counter > 0) {
    agent.stunTicks = Math.max(agent.stunTicks, counter);
    agent.depositTicks = 0;
    recordPulse(state, guard, agent, "hit", null, []);
  }
}

function recordPulse(
  state: MatchState,
  agent: AgentState,
  victim: AgentState,
  result: PulseRecord["result"],
  guard: AgentState | null,
  stolen: number[],
  blockedBy?: PulseRecord["blockedBy"],
  at?: NodeId,
): void {
  const record: PulseRecord = {
    tick: state.tick,
    attacker: { team: agent.team, slot: agent.slot },
    victim: { team: victim.team, slot: victim.slot },
    node: at ?? agent.node,
    result,
    guard: guard ? { team: guard.team, slot: guard.slot } : null,
    stolen,
  };
  if (blockedBy) record.blockedBy = blockedBy;
  if (manualDriven(state, agent) || manualDriven(state, victim)) {
    record.tracer = { from: { x: agent.x, y: agent.y, z: agent.z }, to: { x: victim.x, y: victim.y, z: victim.z } };
  }
  state.pulses.push(record);
}

function pulse(state: MatchState, agent: AgentState, victim: AgentState, at?: NodeId): void {
  agent.abilityCooldown = kitPulseCooldownTicks(state.rules, agent.kit);
  const landing = FALL_LANDING[victim.node];
  if (landing && NODES[victim.node].upper) {
    recordPulse(state, agent, victim, "knockdown", null, [], undefined, at);
    knockDown(state, victim, landing, kitRecoveryTicks(state.rules, victim.kit));
    pushEvent(state, victim.team, "Upper route was blocked");
    return;
  }
  const balance = state.rules.balance;
  let loosened = agent.kit ? agent.kit.pulseDrop : 1;
  // A hit knocks loose at least hitDropPermille of what the victim carries, rounded up.
  if (balance.hitDropPermille > 0) loosened = Math.max(loosened, Math.ceil((victim.carried * balance.hitDropPermille) / 1000));
  const stolen = agent.kit?.siphon ? takeCarried(state, victim, agent, 1) : [];
  recordPulse(state, agent, victim, "hit", null, stolen, undefined, at);
  dropCarried(state, victim, victim.node, loosened - stolen.length);
  victim.stunTicks = kitStunTicks(state.rules, victim.kit);
  victim.depositTicks = 0;
  if (balance.knockbackMilli > 0) knockBack(state, balance, agent, victim);
  pushEvent(state, agent.team, "Pulse pushed an agent");
}

/**
 * A ground hit shoves a player-driven victim knockbackMilli straight away from the
 * attacker (along its aim when they stand on the same spot), spread over knockbackTicks of
 * its stun; manual.ts moves it, stopping at walls and railings. AI victims stay on their
 * path: their stun is their knockback.
 */
function knockBack(state: MatchState, balance: BalanceRules, agent: AgentState, victim: AgentState): void {
  const body = manualBody(state, victim);
  if (!body || balance.knockbackTicks <= 0) return;
  let dx = victim.x - agent.x;
  let dz = victim.z - agent.z;
  if (dx === 0 && dz === 0) dx = victim.team === 0 ? -1 : 1;
  const length = isqrtCeil(dx * dx + dz * dz);
  const stepMilli = Math.floor(balance.knockbackMilli / balance.knockbackTicks);
  body.knockTicks = balance.knockbackTicks;
  // Rounded half away from zero, so a shove and its mirror image round alike.
  const along = (d: number): number => (d < 0 ? -Math.round((-d * stepMilli) / length) : Math.round((d * stepMilli) / length)) + 0;
  body.knockVx = along(dx);
  body.knockVz = along(dz);
}

/**
 * A knockdown: the agent drops everything it carries at `landing`, lands there and recovers
 * for `recoveryTicks` behind a second of protection. A pulse on the deck and a
 * manual fall into the void both end here; a manual agent also lands out of any jump or dash.
 */
function knockDown(state: MatchState, victim: AgentState, landing: NodeId, recoveryTicks: number): void {
  dropCarried(state, victim, landing, victim.carried);
  const pos = milli(NODES[landing]);
  victim.x = pos.x;
  victim.y = pos.y;
  victim.z = pos.z;
  victim.node = landing;
  victim.path = [landing];
  victim.pathCursor = 0;
  victim.goal = landing;
  victim.recoveryTicks = recoveryTicks;
  victim.protectionTicks = ticks(state.rules.spawnProtectionSeconds, state.rules.simHz);
  victim.depositTicks = 0;
  endFlight(state, victim);
  const body = state.manual?.teams[victim.team];
  if (body) {
    body.rejoin[victim.slot] = null;
    if (body.slot === victim.slot) {
      body.airborne = false;
      body.vy = 0;
      body.dashTicks = 0;
      // It lands on its node; no shove carries on from there.
      body.knockTicks = 0;
    }
  }
}

/** Siphon: moves up to `count` of the victim's cells to the attacker, within its carry limit. */
function takeCarried(state: MatchState, victim: AgentState, agent: AgentState, count: number): number[] {
  const room = Math.min(count, kitCarryLimit(state.rules, agent.kit) - agent.carried);
  const taken: number[] = [];
  for (const cell of state.fuel) {
    if (taken.length >= room) break;
    if (cell.state !== "carried" || cell.carrier?.team !== victim.team || cell.carrier.slot !== victim.slot) continue;
    cell.carrier = { team: agent.team, slot: agent.slot };
    victim.carried -= 1;
    agent.carried += 1;
    taken.push(cell.id);
  }
  if (taken.length > 0) pushEvent(state, agent.team, `Siphoned ${taken.length} fuel`);
  return taken;
}

function dropCarried(state: MatchState, agent: AgentState, node: NodeId, count: number): void {
  let dropped = 0;
  for (const cell of state.fuel) {
    if (dropped >= count) break;
    if (cell.state !== "carried" || cell.carrier?.team !== agent.team || cell.carrier.slot !== agent.slot) continue;
    cell.state = "loose";
    cell.node = node;
    cell.carrier = null;
    agent.carried -= 1;
    dropped += 1;
  }
  if (dropped > 0) pushEvent(state, agent.team, `Dropped ${dropped} fuel`);
}

function resolveOutcome(state: MatchState): void {
  const regulation = ticks(state.rules.regulationSeconds, state.rules.simHz);
  const overtime = ticks(state.rules.overtimeSeconds, state.rules.simHz);
  const [a, b] = state.deposited;
  if (state.phase === "regulation") {
    if (a >= state.rules.fuelToWin || b >= state.rules.fuelToWin) {
      finish(state, a === b ? "draw" : a > b ? "team0" : "team1");
      return;
    }
    if (state.tick >= regulation) {
      if (a !== b) {
        finish(state, a > b ? "team0" : "team1");
        return;
      }
      state.phase = "overtime";
      state.overtimeDeposit = [a, b];
      pushEvent(state, null, "Overtime");
    }
    return;
  }
  if (state.overtimeDeposit && (a > state.overtimeDeposit[0] || b > state.overtimeDeposit[1])) {
    finish(state, a > b ? "team0" : b > a ? "team1" : "draw");
    return;
  }
  if (state.tick >= regulation + overtime) finish(state, "draw");
}

function finish(state: MatchState, outcome: Outcome): void {
  state.phase = "finished";
  state.outcome = outcome;
  const text =
    outcome === "draw" ? "Draw" : outcome === "team0" ? "Orange launched" : "Cyan launched";
  pushEvent(state, null, text);
}

function orderedAgents(state: MatchState): AgentState[] {
  return [...state.agents].sort((a, b) => a.team - b.team || a.slot - b.slot);
}

/**
 * Who acts first this tick. The original rules always let team 0 go first, which wins
 * every tie (two collectors reaching a cell together, two disruptors meeting). A match
 * with kits picks the first team per tick from the seed instead, so neither side has a
 * built-in edge; slots keep their order within a team.
 */
export function teamFirst(state: MatchState): TeamId {
  if (!state.kits[0] && !state.kits[1]) return 0;
  return (mix32(hashSeed([state.seed, state.tick])) & 1) as TeamId;
}

function turnOrder(state: MatchState): AgentState[] {
  const ordered = orderedAgents(state);
  if (teamFirst(state) === 0) return ordered;
  return [...ordered.filter((agent) => agent.team === 1), ...ordered.filter((agent) => agent.team === 0)];
}

function teamAgents(state: MatchState, team: TeamId): AgentState[] {
  return state.agents.filter((agent) => agent.team === team);
}

/** Carrying this many sends a collector home. Kits cap it at the kit's carry limit. */
function returnThreshold(state: MatchState, agent: AgentState): number {
  return agent.kit ? Math.min(agent.returnAtFuel, kitCarryLimit(state.rules, agent.kit)) : agent.returnAtFuel;
}

function looseFuel(state: MatchState): FuelCell[] {
  return state.fuel.filter((cell) => cell.state === "loose");
}

/** Squared distance between two positions in milli-metres. */
function distance2(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

function distanceMilli(agent: AgentState, node: { x: number; y: number; z: number }): number {
  const pos = {
    x: Math.round(node.x * 1000),
    y: Math.round(node.y * 1000),
    z: Math.round(node.z * 1000),
  };
  const dx = pos.x - agent.x;
  const dy = pos.y - agent.y;
  const dz = pos.z - agent.z;
  return dx * dx + dy * dy + dz * dz;
}

function tie(state: MatchState, agent: AgentState, salt: number): number {
  return hashSeed([state.seed, state.tick, agent.team, agent.slot, salt]);
}

function pushEvent(state: MatchState, team: TeamId | null, text: string): void {
  state.events.push({ tick: state.tick, team, text });
  if (state.events.length > 40) state.events.shift();
}
