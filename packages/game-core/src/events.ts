/**
 * Derived match events for presentation (renderer, HUD, audio).
 *
 * The sim mutates MatchState in place and only keeps a short text log, so the web
 * loop snapshots the state after every step and diffs consecutive snapshots here.
 * Everything in this file is pure and deterministic; test/events.test.ts covers it.
 */
import { FALL_LANDING, type NodeId } from "./arena";
import type { AbilityRecord, MatchState, Outcome, Phase, PointMilli, PulseRecord, ShotRecord, TeamId } from "./match";
import type { AbilityKind } from "./rules";
import type { CommandKind } from "./strategy";

export type SlotIndex = 0 | 1 | 2;

/**
 * Where a pulse's attacker and victim stood when it resolved (mm, sim frame), for
 * a tracer. Present on hit, knockdown, shield and regroupShield events when a
 * player-driven agent fired the pulse or took it (PulseRecord.tracer); absent otherwise.
 */
export interface Tracer {
  from: PointMilli;
  to: PointMilli;
}

export interface AgentRef {
  team: TeamId;
  slot: SlotIndex;
}

/**
 * One thing that happened during a sim tick. `team`/`slot` name the agent the event is
 * about: the carrier for pickup/drop/deposit and the VICTIM for hit/knockdown (`by` is
 * the disruptor that pulsed them, when it can be identified).
 */
export type MatchEvent =
  /** A fuel cell appeared at a spawn node. */
  | { kind: "spawn"; tick: number; cellId: number; node: NodeId }
  | { kind: "pickup"; tick: number; team: TeamId; slot: SlotIndex; cellId: number; node: NodeId; carrying: number }
  /** Cells fell loose at `node` (from a pulse or a knockdown). */
  | { kind: "drop"; tick: number; team: TeamId; slot: SlotIndex; count: number; cellIds: number[]; node: NodeId }
  /** One cell went into the team's rocket. `score` is the team total afterwards. */
  | { kind: "deposit"; tick: number; team: TeamId; slot: SlotIndex; cellId: number; node: NodeId; score: number }
  /** A ground pulse: the victim is stunned briefly and drops one cell. */
  | { kind: "hit"; tick: number; team: TeamId; slot: SlotIndex; node: NodeId; by: AgentRef | null; tracer?: Tracer }
  /**
   * A pulse on an upper node: the victim falls from `from` and recovers at `to`, out of
   * play for `recoveryTicks` more ticks (kits change the length).
   */
  | {
      kind: "knockdown";
      tick: number;
      team: TeamId;
      slot: SlotIndex;
      from: NodeId;
      to: NodeId;
      by: AgentRef | null;
      recoveryTicks: number;
      tracer?: Tracer;
    }
  /**
   * Kits only. A guard (protect_carrier) blocked a pulse: `team`/`slot` is the carrier it
   * saved (who is protected for 1 s), `guard` the escort, `by` the disruptor.
   */
  | { kind: "shield"; tick: number; team: TeamId; slot: SlotIndex; node: NodeId; guard: AgentRef; by: AgentRef; tracer?: Tracer }
  /**
   * Kits only (siphon). During a ground pulse the attacker took cells straight from the
   * victim: `team`/`slot` is the new carrier (the thief), `from` the victim. Follows the
   * victim's `hit` in the same tick.
   */
  | { kind: "steal"; tick: number; team: TeamId; slot: SlotIndex; from: AgentRef; count: number; cellIds: number[]; node: NodeId }
  /**
   * `team` issued `command`: it acts until `untilTick` and no order is accepted before
   * `cooldownUntil`, the shared lockout. `readyAt` is when this order has recharged, and for
   * Regroup `anchor` is the slot its shield is centred on.
   */
  | {
      kind: "command";
      tick: number;
      team: TeamId;
      command: CommandKind;
      untilTick: number;
      cooldownUntil: number;
      readyAt: number;
      anchor: SlotIndex | null;
    }
  /**
   * A Regroup shield blocked a pulse: `team`/`slot` is the agent it covered
   * (protected for 1 s), `by` the attacker, whose pulse still cools down.
   */
  | { kind: "regroupShield"; tick: number; team: TeamId; slot: SlotIndex; node: NodeId; by: AgentRef; tracer?: Tracer }
  /**
   * A player-driven agent `team`/`slot` fired an aimed pulse along AIM step `aim`:
   * the tracer runs `from` the shooter `to` its target (or, on a miss, the end of its range
   * along the aim). `target` is the rival it reached, `result` what happened (a `hit`,
   * `knockdown` or `shield` event for that rival follows in the same tick, unless a miss).
   */
  | {
      kind: "shot";
      tick: number;
      team: TeamId;
      slot: SlotIndex;
      aim: number;
      from: PointMilli;
      to: PointMilli;
      target: AgentRef | null;
      result: ShotRecord["result"];
    }
  /**
   * The driven agent `team`/`slot` used an ability. Freeze
   * names the rival it froze (`target`), or null when no rival was in reach (no use spent).
   */
  | { kind: "ability"; tick: number; team: TeamId; slot: SlotIndex; ability: AbilityKind; target: AgentRef | null }
  | { kind: "overtime"; tick: number }
  | { kind: "finished"; tick: number; outcome: Exclude<Outcome, "pending">; score: [number, number] }
  /** The winner's rocket launches. Follows `finished` in the same tick; never on a draw. */
  | { kind: "launch"; tick: number; team: TeamId };

export interface AgentSnapshot {
  team: TeamId;
  slot: SlotIndex;
  node: NodeId;
  carried: number;
  stunTicks: number;
  recoveryTicks: number;
  abilityCooldown: number;
  /** Ticks until the agent's guard is ready again (0 without kits). */
  guardCooldown: number;
}

export interface FuelSnapshot {
  id: number;
  node: NodeId;
  state: "loose" | "carried" | "deposited";
  carrier: AgentRef | null;
}

export interface CommandSnapshot {
  kind: CommandKind;
  untilTick: number;
  cooldownUntil: number;
}

/** One team's order state (MatchState.orders), in ticks. */
export interface OrderSnapshot {
  issued: Record<CommandKind, number>;
  until: Record<CommandKind, number>;
  ready: Record<CommandKind, number>;
  anchor: SlotIndex | null;
  shieldUntil: number;
}

/** The parts of MatchState the diff needs, copied so later steps can't mutate them. */
export interface MatchSnapshot {
  tick: number;
  phase: Phase;
  outcome: Outcome;
  deposited: [number, number];
  agents: AgentSnapshot[];
  fuel: FuelSnapshot[];
  commands: [CommandSnapshot | null, CommandSnapshot | null];
  /** Pulses resolved during `tick` (exact attribution for hit, knockdown and shield). */
  pulses: PulseRecord[];
  /** Order state per team (recharges, windows, the Regroup anchor). */
  orders: [OrderSnapshot, OrderSnapshot];
  /** The aimed pulses fired during `tick` (MatchState.shots). Missing without manual control. */
  shots?: ShotRecord[];
  /** The abilities used during `tick` (MatchState.abilities.used). Missing without a loadout. */
  abilities?: AbilityRecord[];
}

export function snapshotMatch(state: MatchState): MatchSnapshot {
  const snapshot: MatchSnapshot = {
    tick: state.tick,
    phase: state.phase,
    outcome: state.outcome,
    deposited: [state.deposited[0], state.deposited[1]],
    agents: state.agents.map((agent) => ({
      team: agent.team,
      slot: agent.slot,
      node: agent.node,
      carried: agent.carried,
      stunTicks: agent.stunTicks,
      recoveryTicks: agent.recoveryTicks,
      abilityCooldown: agent.abilityCooldown,
      guardCooldown: agent.guardCooldown,
    })),
    fuel: state.fuel.map((cell) => ({
      id: cell.id,
      node: cell.node,
      state: cell.state,
      carrier: cell.carrier ? { team: cell.carrier.team, slot: cell.carrier.slot as SlotIndex } : null,
    })),
    commands: [copyCommand(state.commands[0]), copyCommand(state.commands[1])],
    orders: [copyOrders(state.orders[0]), copyOrders(state.orders[1])],
    pulses: state.pulses.map((pulse) => ({
      ...pulse,
      attacker: { ...pulse.attacker },
      victim: { ...pulse.victim },
      guard: pulse.guard ? { ...pulse.guard } : null,
      stolen: [...pulse.stolen],
      ...(pulse.tracer ? { tracer: { from: { ...pulse.tracer.from }, to: { ...pulse.tracer.to } } } : {}),
    })),
  };
  if (state.shots) {
    snapshot.shots = state.shots.map((shot) => ({
      ...shot,
      hit: shot.hit ? { ...shot.hit } : null,
      from: { ...shot.from },
      to: { ...shot.to },
    }));
  }
  if (state.abilities) {
    snapshot.abilities = state.abilities.used.map((record) => ({ ...record, target: record.target ? { ...record.target } : null }));
  }
  return snapshot;
}

function copyOrders(orders: MatchState["orders"][number]): OrderSnapshot {
  return {
    issued: { ...orders.issued },
    until: { ...orders.until },
    ready: { ...orders.ready },
    anchor: orders.anchor,
    shieldUntil: orders.shieldUntil,
  };
}

function copyCommand(command: MatchState["commands"][number]): CommandSnapshot | null {
  return command ? { kind: command.kind, untilTick: command.untilTick, cooldownUntil: command.cooldownUntil } : null;
}

/** Events for the state as created: the fuel cells that exist at tick 0. */
export function initialEvents(snapshot: MatchSnapshot): MatchEvent[] {
  return snapshot.fuel
    .filter((cell) => cell.state === "loose")
    .map((cell) => ({ kind: "spawn", tick: snapshot.tick, cellId: cell.id, node: cell.node }));
}

const agentKey = (ref: AgentRef): string => `${ref.team}:${ref.slot}`;
const byOrder = (a: AgentRef, b: AgentRef): number => a.team - b.team || a.slot - b.slot;

/** The upper node a knocked agent fell from, given where it landed. */
const FALL_ORIGIN = new Map<NodeId, NodeId>(
  (Object.keys(FALL_LANDING) as NodeId[]).map((from) => [FALL_LANDING[from]!, from]),
);

/**
 * Everything that happened between two consecutive snapshots, in a stable order:
 * spawn, command, pickup, shot, hit / knockdown (by victim) then shield, regroupShield, steal, drop, deposit,
 * overtime, finished, launch.
 * Works across several ticks too (events then carry `next.tick`), but the loop diffs
 * every tick so attribution stays exact: `by` comes from the sim's pulse records for
 * `next.tick`, falling back to matching cooldowns and nodes when there are none.
 */
export function diffSnapshots(prev: MatchSnapshot, next: MatchSnapshot): MatchEvent[] {
  const tick = next.tick;
  const spawns: MatchEvent[] = [];
  const commands: MatchEvent[] = [];
  const pickups: MatchEvent[] = [];
  const shots: MatchEvent[] = [];
  const hits: MatchEvent[] = [];
  const steals: MatchEvent[] = [];
  const drops: MatchEvent[] = [];
  const deposits: MatchEvent[] = [];
  const tail: MatchEvent[] = [];

  // Commands.
  for (const team of [0, 1] as const) {
    const before = prev.commands[team];
    const after = next.commands[team];
    if (after && (!before || before.untilTick !== after.untilTick || before.kind !== after.kind)) {
      const orders = next.orders[team];
      commands.push({
        kind: "command",
        tick,
        team,
        command: after.kind,
        untilTick: after.untilTick,
        cooldownUntil: after.cooldownUntil,
        readyAt: orders.ready[after.kind],
        anchor: after.kind === "regroup" ? orders.anchor : null,
      });
    }
  }

  // Aimed pulses, in the order they were fired.
  for (const shot of next.shots ?? []) {
    if (shot.tick !== tick) continue;
    shots.push({
      kind: "shot",
      tick,
      team: shot.team,
      slot: shot.slot,
      aim: shot.aim,
      from: { ...shot.from },
      to: { ...shot.to },
      target: shot.hit ? { team: shot.hit.team, slot: shot.hit.slot } : null,
      result: shot.result,
    });
  }

  // Abilities used, in the order they were used. A Freeze holds its target
  // through stunTicks: that stun is the ability's, not a pulse's, so it isn't a hit.
  const frozenNow = new Set<string>();
  for (const record of next.abilities ?? []) {
    if (record.tick !== tick) continue;
    shots.push({
      kind: "ability",
      tick,
      team: record.team,
      slot: record.slot,
      ability: record.kind,
      target: record.target ? { team: record.target.team, slot: record.target.slot } : null,
    });
    if (record.kind === "freeze" && record.target) frozenNow.add(agentKey(record.target));
  }

  // Pulses: who fired (cooldown went up) and who was hit (stun or recovery went up).
  const prevAgents = new Map(prev.agents.map((agent) => [agentKey(agent), agent]));
  const attackers = next.agents
    .filter((agent) => agent.abilityCooldown > (prevAgents.get(agentKey(agent))?.abilityCooldown ?? 0))
    .sort(byOrder);
  const usedAttackers = new Set<string>();
  const pulses = (next.pulses ?? []).filter((pulse) => pulse.tick === tick);
  const usedPulses = new Set<PulseRecord>();
  // The tracer of the pulse recordedAttacker matched last, or undefined.
  let lastTracer: Tracer | undefined;
  const recordedAttacker = (victim: AgentRef, result: PulseRecord["result"]): AgentRef | null => {
    lastTracer = undefined;
    const pulse = pulses.find(
      (item) =>
        !usedPulses.has(item) &&
        item.result === result &&
        item.victim.team === victim.team &&
        item.victim.slot === victim.slot,
    );
    if (!pulse) return null;
    usedPulses.add(pulse);
    usedAttackers.add(agentKey(pulse.attacker));
    lastTracer = tracerOf(pulse);
    return { team: pulse.attacker.team, slot: pulse.attacker.slot };
  };
  const findAttacker = (victim: AgentRef, node: NodeId, result: "hit" | "knockdown"): AgentRef | null => {
    const recorded = recordedAttacker(victim, result);
    if (recorded) return recorded;
    const attacker = attackers.find(
      (agent) => agent.team !== victim.team && agent.node === node && !usedAttackers.has(agentKey(agent)),
    );
    if (!attacker) return null;
    usedAttackers.add(agentKey(attacker));
    return { team: attacker.team, slot: attacker.slot };
  };

  const knocked = new Map<string, { from: NodeId; to: NodeId }>();
  for (const agent of [...next.agents].sort(byOrder)) {
    const before = prevAgents.get(agentKey(agent));
    if (!before) continue;
    const victim: AgentRef = { team: agent.team, slot: agent.slot };
    if (agent.recoveryTicks > before.recoveryTicks) {
      const from = FALL_ORIGIN.get(agent.node) ?? before.node;
      knocked.set(agentKey(agent), { from, to: agent.node });
      const by = findAttacker(victim, from, "knockdown");
      hits.push({
        kind: "knockdown",
        tick,
        ...victim,
        from,
        to: agent.node,
        by,
        recoveryTicks: agent.recoveryTicks,
        ...withTracer(by ? lastTracer : undefined),
      });
    } else if (agent.stunTicks > 0 && agent.stunTicks >= before.stunTicks) {
      // Stun only ever counts down by one per tick, so "not lower" means a fresh pulse
      // (this also catches a second pulse landing while the victim is still stunned).
      // Several pulses can land in one tick (two disruptors, or a counter-stun plus an
      // enemy pulse): one event per recorded pulse.
      let by = recordedAttacker(victim, "hit");
      if (!by && !frozenNow.has(agentKey(agent))) hits.push({ kind: "hit", tick, ...victim, node: agent.node, by: findAttacker(victim, agent.node, "hit") });
      while (by) {
        hits.push({ kind: "hit", tick, ...victim, node: agent.node, by, ...withTracer(lastTracer) });
        by = recordedAttacker(victim, "hit");
      }
    }
  }
  // Recorded ground pulses the stun check above couldn't see (say, a normal stun landing
  // on a longer counter-stun) still count.
  for (const pulse of pulses) {
    if (pulse.result !== "hit" || usedPulses.has(pulse)) continue;
    usedPulses.add(pulse);
    hits.push({
      kind: "hit",
      tick,
      team: pulse.victim.team,
      slot: pulse.victim.slot,
      node: pulse.node,
      by: { team: pulse.attacker.team, slot: pulse.attacker.slot },
      ...withTracer(tracerOf(pulse)),
    });
  }
  for (const pulse of pulses) {
    if (pulse.result !== "shield" || !pulse.guard) continue;
    hits.push({
      kind: "shield",
      tick,
      team: pulse.victim.team,
      slot: pulse.victim.slot,
      node: pulse.node,
      guard: { team: pulse.guard.team, slot: pulse.guard.slot },
      by: { team: pulse.attacker.team, slot: pulse.attacker.slot },
      ...withTracer(tracerOf(pulse)),
    });
  }
  // A shield with no guard that a Regroup shield made.
  for (const pulse of pulses) {
    if (pulse.result !== "shield" || pulse.guard || pulse.blockedBy !== "regroup") continue;
    hits.push({
      kind: "regroupShield",
      tick,
      team: pulse.victim.team,
      slot: pulse.victim.slot,
      node: pulse.node,
      by: { team: pulse.attacker.team, slot: pulse.attacker.slot },
      ...withTracer(tracerOf(pulse)),
    });
  }

  // Fuel transitions.
  const prevFuel = new Map(prev.fuel.map((cell) => [cell.id, cell]));
  const dropped = new Map<string, { ref: AgentRef; node: NodeId; cellIds: number[] }>();
  const addDrop = (ref: AgentRef, node: NodeId, cellId: number): void => {
    const key = agentKey(ref);
    const entry = dropped.get(key) ?? { ref, node, cellIds: [] };
    entry.cellIds.push(cellId);
    entry.node = node;
    dropped.set(key, entry);
  };
  const carryCount = new Map(next.agents.map((agent) => [agentKey(agent), agent.carried]));
  const stolen = new Map<string, { thief: AgentRef; from: AgentRef; node: NodeId; cellIds: number[] }>();

  for (const cell of next.fuel) {
    let before = prevFuel.get(cell.id);
    if (!before) {
      // New this tick. It may already have been picked up (spawn happens first).
      before = { id: cell.id, node: cell.node, state: "loose", carrier: null };
      spawns.push({ kind: "spawn", tick, cellId: cell.id, node: cell.node });
    }
    if (before.state === "carried" && cell.state === "carried" && before.carrier && cell.carrier) {
      // Siphon: the cell changed hands without touching the ground.
      if (agentKey(before.carrier) !== agentKey(cell.carrier)) {
        const key = `${agentKey(cell.carrier)}<${agentKey(before.carrier)}`;
        const entry = stolen.get(key) ?? {
          thief: { team: cell.carrier.team, slot: cell.carrier.slot },
          from: { team: before.carrier.team, slot: before.carrier.slot },
          node: nodeOf(next, cell.carrier) ?? cell.node,
          cellIds: [],
        };
        entry.cellIds.push(cell.id);
        stolen.set(key, entry);
      }
      continue;
    }
    if (before.state === cell.state) {
      // Picked up and knocked loose again in the same tick: it moved to a landing node.
      if (cell.state === "loose" && before.node !== cell.node) {
        for (const [key, fall] of knocked) {
          if (fall.from !== before.node || fall.to !== cell.node) continue;
          const [team, slot] = key.split(":").map(Number) as [TeamId, SlotIndex];
          addDrop({ team, slot }, cell.node, cell.id);
          break;
        }
      }
      continue;
    }
    if (before.state === "loose" && cell.state === "carried" && cell.carrier) {
      pickups.push({
        kind: "pickup",
        tick,
        team: cell.carrier.team,
        slot: cell.carrier.slot,
        cellId: cell.id,
        node: cell.node,
        carrying: carryCount.get(agentKey(cell.carrier)) ?? 1,
      });
    } else if (before.state === "carried" && cell.state === "loose" && before.carrier) {
      addDrop(before.carrier, cell.node, cell.id);
    } else if (before.state === "carried" && cell.state === "deposited" && before.carrier) {
      deposits.push({
        kind: "deposit",
        tick,
        team: before.carrier.team,
        slot: before.carrier.slot,
        cellId: cell.id,
        node: nodeOf(next, before.carrier) ?? cell.node,
        score: next.deposited[before.carrier.team],
      });
    }
  }
  for (const entry of [...stolen.values()].sort((a, b) => byOrder(a.thief, b.thief) || byOrder(a.from, b.from))) {
    steals.push({
      kind: "steal",
      tick,
      ...entry.thief,
      from: entry.from,
      count: entry.cellIds.length,
      cellIds: entry.cellIds,
      node: entry.node,
    });
  }
  for (const entry of [...dropped.values()].sort((a, b) => byOrder(a.ref, b.ref))) {
    drops.push({ kind: "drop", tick, ...entry.ref, count: entry.cellIds.length, cellIds: entry.cellIds, node: entry.node });
  }

  if (prev.phase === "regulation" && next.phase === "overtime") tail.push({ kind: "overtime", tick });
  if (prev.phase !== "finished" && next.phase === "finished" && next.outcome !== "pending") {
    tail.push({ kind: "finished", tick, outcome: next.outcome, score: [next.deposited[0], next.deposited[1]] });
    if (next.outcome === "team0") tail.push({ kind: "launch", tick, team: 0 });
    if (next.outcome === "team1") tail.push({ kind: "launch", tick, team: 1 });
  }

  // Deposits sort by team/slot so simultaneous deposits have a stable order.
  deposits.sort((a, b) => byOrder(a as AgentRef, b as AgentRef));
  return [...spawns, ...commands, ...pickups, ...shots, ...hits, ...steals, ...drops, ...deposits, ...tail];
}

/** A copy of a pulse record's tracer, or undefined. */
function tracerOf(pulse: PulseRecord): Tracer | undefined {
  return pulse.tracer ? { from: { ...pulse.tracer.from }, to: { ...pulse.tracer.to } } : undefined;
}

/** `{ tracer }` when there is one, else nothing, so events without one keep their shape. */
function withTracer(tracer: Tracer | undefined): { tracer?: Tracer } {
  return tracer ? { tracer } : {};
}

function nodeOf(snapshot: MatchSnapshot, ref: AgentRef): NodeId | undefined {
  return snapshot.agents.find((agent) => agent.team === ref.team && agent.slot === ref.slot)?.node;
}

/** Per-agent totals for the results screen. */
export interface AgentStats extends AgentRef {
  pickups: number;
  deposits: number;
  /** Cells this agent lost to pulses and knockdowns. */
  dropped: number;
  /** Pulses this agent landed on enemies. */
  hits: number;
  knockdowns: number;
  /** Times this agent was pulsed. */
  timesHit: number;
  timesKnocked: number;
  /** Cells this agent siphoned from enemies (kits only). */
  steals: number;
  /** Pulses this agent's guard blocked (kits only). */
  shields: number;
}

export function emptyStats(): AgentStats[] {
  const stats: AgentStats[] = [];
  for (const team of [0, 1] as const) {
    for (const slot of [0, 1, 2] as const) {
      stats.push({
        team,
        slot,
        pickups: 0,
        deposits: 0,
        dropped: 0,
        hits: 0,
        knockdowns: 0,
        timesHit: 0,
        timesKnocked: 0,
        steals: 0,
        shields: 0,
      });
    }
  }
  return stats;
}

/** Adds events to `stats` in place (index = team * 3 + slot) and returns it. */
export function tallyEvents(stats: AgentStats[], events: readonly MatchEvent[]): AgentStats[] {
  const at = (ref: AgentRef): AgentStats | undefined => stats[ref.team * 3 + ref.slot];
  for (const event of events) {
    switch (event.kind) {
      case "pickup": {
        const s = at(event);
        if (s) s.pickups += 1;
        break;
      }
      case "deposit": {
        const s = at(event);
        if (s) s.deposits += 1;
        break;
      }
      case "drop": {
        const s = at(event);
        if (s) s.dropped += event.count;
        break;
      }
      case "hit": {
        const s = at(event);
        if (s) s.timesHit += 1;
        const by = event.by ? at(event.by) : undefined;
        if (by) by.hits += 1;
        break;
      }
      case "knockdown": {
        const s = at(event);
        if (s) s.timesKnocked += 1;
        const by = event.by ? at(event.by) : undefined;
        if (by) by.knockdowns += 1;
        break;
      }
      case "shield": {
        const guard = at(event.guard);
        if (guard) guard.shields += 1;
        break;
      }
      case "steal": {
        const thief = at(event);
        if (thief) thief.steals += event.count;
        // A stolen cell is lost to a pulse, like a dropped one.
        const victim = at(event.from);
        if (victim) victim.dropped += event.count;
        break;
      }
      default:
        break;
    }
  }
  return stats;
}

/**
 * Most valuable agent on `team`: deposits count 3, knockdowns, steals and shields 2,
 * hits and pickups 1. Ties go to the lower slot. Null when nobody on the team did anything.
 */
export function mostValuable(stats: readonly AgentStats[], team: TeamId): AgentRef | null {
  let best: AgentStats | null = null;
  let bestScore = 0;
  for (const s of stats) {
    if (s.team !== team) continue;
    const score = s.deposits * 3 + (s.knockdowns + s.steals + s.shields) * 2 + s.hits + s.pickups;
    if (score > bestScore) {
      best = s;
      bestScore = score;
    }
  }
  return best ? { team: best.team, slot: best.slot } : null;
}
