/**
 * Read-only views of an agent for presentation: where it is on the path graph, what is
 * under its feet, which way it is heading, and what its kit can do right now. Pure: they
 * never mutate state, and nothing here changes how the sim plays.
 *
 * Frames: positions and yaws are in the SIM frame (metres or milli-metres, Y-up, yaw 0
 * faces +Z sim, the same convention as ARENA_LAYOUT). The web converts with its coords
 * helpers (simYawToWorld adds pi/2).
 *
 * Honesty notes for animation:
 * - AI agents are never airborne. They walk straight lines between nodes, and ramps are
 *   walked (see `slope`). A knockdown is a one-tick teleport from the deck to the landing
 *   node; animate the fall from the `knockdown` event (ARENA_LAYOUT.falls has the arc).
 * - the agent a player controls (`controlled`) moves freely off the node graph,
 *   so its pose comes from its position instead: `from` = `to` = its zone node, `surface`
 *   from what is under it, `airborne` and `heightMilli` while it jumps or falls, and `aim` /
 *   `aimYaw` for the way it faces. Its velocity is the change in position between ticks.
 * - In matches with kits every agent position lies on a path segment, so `progress`,
 *   `surface` and `slope` are exact. Without kits the original rules can cut a corner
 *   when an agent re-routes halfway along an edge; the values are then approximate.
 */
import { NODES, baseOf, type NodeId } from "../src/arena";
import {
  kitCarryLimit,
  kitDepositTicks,
  kitGuardCooldownTicks,
  kitPulseCooldownTicks,
  kitRecoveryTicks,
  kitSpeedMilli,
  kitStunTicks,
  type KitRole,
} from "../src/kits";
import { aimYaw as aimStepYaw } from "../src/input";
import { aimedPulseCooldownTicks, surfaceUnderMilli } from "../src/manual";
import type { AgentState, MatchState, SlotRef } from "../src/match";

export type Surface = "ground" | "ramp" | "upper";

export interface AgentPose {
  /** The node the agent last reached (AgentState.node). */
  from: NodeId;
  /** The node it is walking toward; equal to `from` while standing. */
  to: NodeId;
  /** True when it will move on the next tick: it has somewhere to go and isn't stunned or recovering. */
  moving: boolean;
  /** 0 to 1 along from -> to (0 while standing). */
  progress: number;
  /** What is under its feet: the ground level (yard, wings), a ramp, or the upper deck. */
  surface: Surface;
  /** +1 climbing a ramp, -1 walking down one, 0 on the level. */
  slope: -1 | 0 | 1;
  /** Heading toward `to` in the sim frame (0 faces +Z sim); null while standing. */
  yaw: number | null;
  /** Standing on its own base with fuel: the deposit timer is running. */
  depositing: boolean;
  /** Ticks until the current cell lands (0 when not depositing). */
  depositTicksLeft: number;
  /** This agent is its team's controlled slot (a player drives it while inputs arrive). */
  controlled: boolean;
  /** The controlled agent is in the air (a jump, or a fall off an edge). Never true for an AI agent. */
  airborne: boolean;
  /**
   * How high its feet are above the surface under it, mm: 0 on the ground; while airborne the
   * jump's height (over the void, against its level's floor, so negative while it drops into the gap).
   */
  heightMilli: number;
  /** The controlled agent's vertical speed, mm per tick (up is positive); 0 otherwise. */
  vyMilli: number;
  /** The controlled agent's aim step (AIM_VECTORS index); null for everyone else. */
  aim: number | null;
  /** The sim yaw of `aim` (0 faces +Z sim, like `yaw`), or null. */
  aimYaw: number | null;
  /** It fired an aimed pulse during the latest tick (its ShotRecord is in state.shots). */
  firing: boolean;
}

function destinationOf(agent: AgentState): NodeId {
  return agent.path[Math.min(agent.pathCursor + 1, agent.path.length - 1)] ?? agent.node;
}

/** Where the agent is on the path graph and how to animate it. */
export function agentPose(state: MatchState, agent: AgentState): AgentPose {
  const from = agent.node;
  const to = destinationOf(agent);
  const a = NODES[from];
  const b = NODES[to];
  const walking = to !== from;
  const moving = walking && agent.stunTicks <= 0 && agent.recoveryTicks <= 0;

  let progress = 0;
  let yaw: number | null = null;
  if (walking) {
    const ax = a.x * 1000;
    const ay = a.y * 1000;
    const az = a.z * 1000;
    const total = Math.hypot(b.x * 1000 - ax, b.y * 1000 - ay, b.z * 1000 - az);
    const done = Math.hypot(agent.x - ax, agent.y - ay, agent.z - az);
    progress = total > 0 ? Math.min(1, done / total) : 1;
    const dx = b.x * 1000 - agent.x;
    const dz = b.z * 1000 - agent.z;
    if (dx !== 0 || dz !== 0) yaw = Math.atan2(dx, dz);
  }

  let surface: Surface = a.upper ? "upper" : "ground";
  let slope: -1 | 0 | 1 = 0;
  if (walking && a.y !== b.y) {
    // On a ramp until the agent is exactly at an end.
    const atEnd = progress <= 0 || progress >= 1;
    if (!atEnd) {
      surface = "ramp";
      slope = b.y > a.y ? 1 : -1;
    } else if (progress >= 1) {
      surface = b.upper ? "upper" : "ground";
    }
  }

  const depositing = !walking && agent.node === baseOf(agent.team) && agent.carried > 0 && agent.stunTicks <= 0 && agent.recoveryTicks <= 0;
  const needed = kitDepositTicks(state.rules, agent.kit);
  const pose: AgentPose = {
    from,
    to,
    moving,
    progress,
    surface,
    slope,
    yaw,
    depositing,
    depositTicksLeft: depositing ? Math.max(0, needed - agent.depositTicks) : 0,
    controlled: false,
    airborne: false,
    heightMilli: 0,
    vyMilli: 0,
    aim: null,
    aimYaw: null,
    firing: false,
  };
  const body = state.manual?.teams[agent.team];
  if (!body || body.slot !== agent.slot) return pose;
  // The controlled agent is off the graph; read its pose from its position.
  const under = surfaceUnderMilli(agent.x, agent.y, agent.z);
  pose.controlled = true;
  pose.surface = under.surface;
  pose.airborne = body.airborne;
  pose.heightMilli = body.airborne ? under.heightMilli : 0;
  pose.vyMilli = body.airborne ? body.vy : 0;
  pose.aim = body.aim;
  pose.aimYaw = aimStepYaw(body.aim);
  pose.firing = (state.shots ?? []).some((shot) => shot.tick === state.tick && shot.team === agent.team && shot.slot === agent.slot);
  pose.depositing = agent.carried > 0 && agent.depositTicks > 0 && agent.stunTicks <= 0 && agent.recoveryTicks <= 0;
  pose.depositTicksLeft = pose.depositing ? Math.max(0, needed - agent.depositTicks) : 0;
  return pose;
}

export interface GuardView {
  ready: boolean;
  cooldownTicks: number;
  cooldownTotal: number;
  /** Reach from the guard to a carrier it can protect, in milli-metres. */
  radiusMilli: number;
  /** Carrying teammates inside that reach right now (the ones a pulse would be blocked on). */
  covering: SlotRef[];
}

/** What an agent's kit lets it do right now, for HUD chips, cooldown rings and VFX. */
export interface AgentAbilities {
  /** The plan role of its kit, or null in a match without kits. */
  kit: KitRole | null;
  /** Milli-metres per tick at its current load. */
  speedMilli: number;
  carryLimit: number;
  /**
   * Disruptors, and the agent a player controls whatever its role: the pulse can
   * fire this tick (another pulse can still be blocked).
   */
  pulseReady: boolean;
  pulseCooldownTicks: number;
  /**
   * The full pulse cooldown in ticks; for the controlled agent the aimed pulse's (shorter). A
   * pulse it made on AI autopilot cools for the kit's full time, so clamp a ring at 1.
   */
  pulseCooldownTotal: number;
  /** Escorts whose kit has a guard and whose strategy slot asks for protect_carrier; else null. */
  guard: GuardView | null;
  siphon: boolean;
  scavenge: boolean;
  /** How long a ground pulse would stun this agent, and a knockdown keep it down (ticks). */
  stunTotalTicks: number;
  recoveryTotalTicks: number;
}

export function agentAbilities(state: MatchState, agent: AgentState): AgentAbilities {
  const rules = state.rules;
  const kit = agent.kit;
  const able = agent.stunTicks <= 0 && agent.recoveryTicks <= 0;
  const controlled = state.manual?.teams[agent.team]?.slot === agent.slot;
  let guard: GuardView | null = null;
  if (kit?.guard && agent.role === "escort" && agent.ability === "protect_carrier") {
    const ready = agent.guardCooldown <= 0 && able;
    const reach2 = kit.guard.radiusMilli * kit.guard.radiusMilli;
    const covering: SlotRef[] = [];
    if (ready) {
      for (const other of state.agents) {
        if (other === agent || other.team !== agent.team || other.carried <= 0) continue;
        const dx = other.x - agent.x;
        const dy = other.y - agent.y;
        const dz = other.z - agent.z;
        if (dx * dx + dy * dy + dz * dz <= reach2) covering.push({ team: other.team, slot: other.slot });
      }
      covering.sort((l, r) => l.slot - r.slot);
    }
    guard = {
      ready,
      cooldownTicks: agent.guardCooldown,
      cooldownTotal: kitGuardCooldownTicks(rules, kit),
      radiusMilli: kit.guard.radiusMilli,
      covering,
    };
  }
  return {
    kit: kit?.role ?? null,
    speedMilli: kitSpeedMilli(rules, kit, agent.carried > 0),
    carryLimit: kitCarryLimit(rules, kit),
    pulseReady: (agent.role === "disrupt" || controlled) && agent.abilityCooldown <= 0 && able,
    pulseCooldownTicks: agent.abilityCooldown,
    pulseCooldownTotal: controlled ? aimedPulseCooldownTicks(rules, kit) : kitPulseCooldownTicks(rules, kit),
    guard,
    siphon: kit?.siphon ?? false,
    scavenge: kit?.scavenge ?? false,
    stunTotalTicks: kitStunTicks(rules, kit),
    recoveryTotalTicks: kitRecoveryTicks(rules, kit),
  };
}
