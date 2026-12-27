/**
 * Manual control movement: the physics of the agent a player drives, its zone node, the rejoin node the AI walks it to when it takes the
 * agent back, and a scripted bot that produces ManualInput frames for tests.
 *
 * match.ts owns the bookkeeping (pickup, deposit, the fall's knockdown landing, switching);
 * this module only reads and moves positions. Integers only: mm, ticks, permille and AIM
 * steps. No floating-point trig or hypot; the one square root is an exact integer one.
 */
import { baseOf, FALL_LANDING, milli, NODES, shortestPathFor, type NodeId } from "./arena";
import {
  ARENA_SURFACES_MILLI,
  blockedAtMilli,
  clampToBoundsMilli,
  insideGapMilli,
  propBlockedAtMilli,
  propCylinderAtMilli,
  propSupportMilli,
  supportHeightMilli,
  walkableHeightMilli,
  type RampMilli,
} from "./layout";
import { AIM_SCALE, AIM_STEPS, AIM_VECTORS, BUTTON, MOVE_MAX, type ManualInput } from "./input";
import { kitPulseCooldownTicks, type Kit } from "./kits";
import type { AgentState, ManualTeamState, MatchState, TeamId } from "./match";
import type { ManualRules, Ruleset, StaminaRules } from "./rules";
import type { Route } from "./strategy";

/** Highest ledge a walking agent steps up onto in one tick, mm (a ramp climbs at most ~180 mm a tick). */
export const STEP_UP_MILLI = 200;
/** Deepest drop a walking agent follows down in one tick, mm; anything deeper and it falls. */
export const STEP_DOWN_MILLI = 200;
/** The body height solid geometry is tested against, mm. */
export const BODY_HEIGHT_MILLI = 1600;
/**
 * An agent over the void is knocked down once it sinks this far below its level's floor (the
 * deck for the upper level, the yard below it), mm: walking off the deck's front edge is a
 * short drop and then the knockdown, never a glide across the gap onto the yard.
 */
export const VOID_DROP_MILLI = 200;
/**
 * The fastest a manual agent moves across the ground, as permille of rules.speedMilli. With
 * the vertical speed capped at the jump speed (210 mm a tick) and ramps rising 0.36 mm per mm,
 * a tick's move stays under 2 × speedMilli, the distance the web loop treats as a teleport.
 */
export const MANUAL_MAX_STEP_PERMILLE = 1800;
/** Rejoin: how often the walk to a node is sampled, mm, and how far off the surface a sample may be. */
const REJOIN_SAMPLE_MILLI = 250;
const REJOIN_TOLERANCE_MILLI = 400;

const NODE_IDS = Object.keys(NODES) as NodeId[];
const NODE_MILLI: Readonly<Record<NodeId, { x: number; y: number; z: number }>> = Object.fromEntries(
  NODE_IDS.map((id) => [id, milli(NODES[id])]),
) as Record<NodeId, { x: number; y: number; z: number }>;
/** Agents at or above this height belong to the upper level (halfway between the two), mm. */
const LEVEL_SPLIT_MILLI = Math.floor((ARENA_SURFACES_MILLI.groundY + ARENA_SURFACES_MILLI.upperY) / 2);
const FALL_ORIGINS = NODE_IDS.filter((id) => FALL_LANDING[id] !== undefined);

/* ------------------------------------------------------------------ integers */

/** floor(sqrt(n)) for a non-negative integer n, exact (corrects the double's rounding). */
export function isqrt(n: number): number {
  if (n <= 0) return 0;
  let root = Math.floor(Math.sqrt(n));
  while (root * root > n) root -= 1;
  while ((root + 1) * (root + 1) <= n) root += 1;
  return root;
}

/** ceil(sqrt(n)) for a non-negative integer n. */
export function isqrtCeil(n: number): number {
  const root = isqrt(n);
  return root * root === n ? root : root + 1;
}

/** a / b rounded half away from zero (b > 0), so a move and its mirror image round alike. */
function roundDiv(a: number, b: number): number {
  return a < 0 ? -Math.round(-a / b) : Math.round(a / b);
}

const dist2 = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number => {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
};

/* ------------------------------------------------------------------- control */

/** The agent a manual team controls (its `slot`), or undefined for an AI team. */
export function controlledAgent(state: MatchState, team: TeamId): AgentState | undefined {
  const body = state.manual?.teams[team];
  if (!body) return undefined;
  return state.agents.find((agent) => agent.team === team && agent.slot === body.slot);
}

/**
 * The manual body driving `agent` this tick, or null when the AI plays it: the agent must be
 * its team's controlled slot, with an input this tick or still in the air (a jump or a fall
 * finishes under physics even when the input stops). Goal selection skips a
 * driven agent. Always null in a match nobody drives.
 */
export function manualBody(state: MatchState, agent: AgentState): ManualTeamState | null {
  const body = state.manual?.teams[agent.team];
  if (!body || body.slot !== agent.slot) return null;
  return body.input !== null || body.airborne ? body : null;
}

/** Whether a player's input (or a jump or fall in progress) drives `agent` this tick. */
export function manualDriven(state: MatchState, agent: AgentState): boolean {
  return manualBody(state, agent) !== null;
}

/* ------------------------------------------------------------------ movement */

/** The fastest a manual agent covers ground in a tick, mm. */
export function maxManualStepMilli(rules: Ruleset): number {
  return Math.floor((rules.speedMilli * MANUAL_MAX_STEP_PERMILLE) / 1000);
}

/**
 * The ground velocity (mm per tick, per axis) for a stick and a pace: pace × move / 127, with
 * a diagonal scaled back so the stick's length never passes 127 (an exact integer sqrt, rounded
 * up, so the speed never passes the pace by more than a rounding).
 */
export function stickVelocity(moveX: number, moveZ: number, pace: number): [number, number] {
  const length2 = moveX * moveX + moveZ * moveZ;
  if (length2 === 0 || pace <= 0) return [0, 0];
  const length = Math.max(MOVE_MAX, isqrtCeil(length2));
  return [roundDiv(pace * moveX, length) + 0, roundDiv(pace * moveZ, length) + 0];
}

/**
 * One tick of a manual agent's movement. `input` is null when it may not steer (stunned,
 * knocked down, or on autopilot in mid-air): then only gravity acts. `speed` is its speed this
 * tick (its kit, loaded or not).
 *
 * - Ground speed is speed × move / 127, × sprint while held or × dash during a dash (a dash
 *   starts on the dash button when ready, along the stick or, with the stick centred, the aim),
 *   capped at maxManualStepMilli. Each axis clamps at the bounds; solid geometry stops the move
 *   (sliding along it on one axis when it can).
 * - On the ground the agent follows the surface: up a step of STEP_UP_MILLI at most (ramps),
 *   down one of STEP_DOWN_MILLI; past an edge it starts to fall.
 * - The jump button lifts a grounded agent at jumpVelocityMilli; gravity takes gravityMilli
 *   off the vertical speed each tick (falling no faster than the jump speed) until it lands on
 *   the surface below.
 *
 * Returns true when the agent fell into the void (over it, VOID_DROP_MILLI below its level's
 * floor): match.ts then knocks it down at the fall landing.
 */
export function moveManualBody(
  agent: AgentState,
  body: ManualTeamState,
  input: ManualInput | null,
  speed: number,
  rules: Ruleset,
  flight: Flight | null = null,
): boolean {
  const manual = rules.manual;
  const clearance = manual.edgeClearanceMilli;
  // A hit's shove (match.ts knockBack) plays out over its ticks, stunned or not.
  if (body.knockTicks > 0) {
    body.knockTicks -= 1;
    slide(agent, body.knockVx, body.knockVz, body.airborne, clearance);
  }
  if (flight) {
    fly(agent, body, input, speed, rules, flight);
    return false;
  }
  if (input) {
    if ((input.buttons & BUTTON.dash) !== 0 && body.dashTicks === 0 && body.dashCooldown === 0) {
      body.dashTicks = manual.dashTicks;
      body.dashCooldown = manual.dashCooldownTicks;
    }
    let moveX = input.moveX;
    let moveZ = input.moveZ;
    if (body.dashTicks > 0 && moveX === 0 && moveZ === 0) {
      const [ax, az] = AIM_VECTORS[input.aim]!;
      moveX = roundDiv(ax * MOVE_MAX, AIM_SCALE);
      moveZ = roundDiv(az * MOVE_MAX, AIM_SCALE);
    }
    const sprint = (input.buttons & BUTTON.sprint) !== 0 && (moveX !== 0 || moveZ !== 0) && body.dashTicks === 0 && spendStamina(body, manual.stamina);
    const permille = body.dashTicks > 0 ? manual.dashPermille : sprint ? manual.sprintPermille : 1000;
    const pace = Math.min(roundDiv(speed * permille, 1000), maxManualStepMilli(rules));
    const [vx, vz] = stickVelocity(moveX, moveZ, pace);
    slide(agent, vx, vz, body.airborne, clearance);
  }

  if (!body.airborne) {
    const support = supportAt(agent.x, agent.z, agent.y + STEP_UP_MILLI);
    if (support === null || agent.y - support > STEP_DOWN_MILLI) {
      body.airborne = true;
      body.vy = 0;
    } else {
      agent.y = support;
      if (input && (input.buttons & BUTTON.jump) !== 0) {
        body.airborne = true;
        body.vy = manual.jumpVelocityMilli;
      }
    }
  }
  if (!body.airborne) return false;

  const support = supportAt(agent.x, agent.z, agent.y + STEP_UP_MILLI);
  const floor = agent.y >= LEVEL_SPLIT_MILLI ? ARENA_SURFACES_MILLI.upperY : ARENA_SURFACES_MILLI.groundY;
  const next = agent.y + body.vy;
  body.vy = Math.max(body.vy - manual.gravityMilli, -manual.jumpVelocityMilli);
  if (support !== null && next <= support) {
    agent.y = support;
    body.airborne = false;
    body.vy = 0;
    return false;
  }
  agent.y = next;
  return support === null && next < floor - VOID_DROP_MILLI;
}

/* ----------------------------------------------------------------- stamina */

/**
 * Start of a tick (match.ts beginManualTick): one more tick since the last sprint, and past
 * regenDelayTicks the tank refills `regen`.
 */
export function restStamina(body: ManualTeamState, tank: StaminaRules): void {
  if (body.staminaRest <= tank.regenDelayTicks) body.staminaRest += 1;
  if (body.staminaRest > tank.regenDelayTicks) body.stamina = Math.min(tank.max, body.stamina + tank.regen);
}

/**
 * Spends a tick of sprint and returns true, or false (run at normal pace) when the tank can't:
 * a sprint already going (one last tick) needs `drain`, a fresh one `minToStart`.
 */
function spendStamina(body: ManualTeamState, tank: StaminaRules): boolean {
  const going = body.staminaRest === 1;
  if (body.stamina < tank.drain || (!going && body.stamina < Math.max(tank.drain, tank.minToStart))) return false;
  body.stamina -= tank.drain;
  body.staminaRest = 0;
  return true;
}

/**
 * Whether the edges let a driven agent move to (px, pz) (solid geometry is checked apart, in
 * slide). Railings line every exposed edge but the deck's front over the fall gap (the
 * renderer's arena kit), so walking or jumping off an edge is blocked like a wall, except from
 * the deck itself into the gap, where the agent falls. On the deck a jump never carries it past
 * a railing onto lower ground; below, stepping off a ramp's side onto solid ground is fine.
 */
function edgeAllows(agent: AgentState, airborne: boolean, px: number, pz: number): boolean {
  const upper = agent.y >= LEVEL_SPLIT_MILLI;
  const support = supportHeightMilli(px, pz, agent.y + STEP_UP_MILLI);
  // Nothing underneath: the yard's edges, the perimeter and ramps over open air are railed;
  // only the deck's open front over the gap lets an agent walk off (and fall), so it must be
  // on the deck itself, not partway up a ramp.
  const onDeck = agent.y >= ARENA_SURFACES_MILLI.upperY - STEP_DOWN_MILLI;
  if (support === null) return onDeck && insideGapMilli(px, pz);
  // On the deck, a drop to anything lower crosses a railing (its back and ends are railed);
  // ramps meet it level, so walking onto one is a normal step.
  if (upper && support < ARENA_SURFACES_MILLI.upperY - STEP_DOWN_MILLI && (airborne || agent.y - support > STEP_DOWN_MILLI)) return false;
  // Below, solid ground continues: stepping off a ramp's side onto the yard is a short drop.
  return true;
}

/** Whether a body at (px, pz) is clear of slabs, ramps and props. */
const solidFree = (agent: AgentState, px: number, pz: number): boolean =>
  !blockedAtMilli(px, pz, agent.y, STEP_UP_MILLI, BODY_HEIGHT_MILLI) && !propBlockedAtMilli(px, pz, agent.y, STEP_UP_MILLI, BODY_HEIGHT_MILLI);

/** The surface a body at (x, z) stands on, at most maxY: the walkable surfaces and the tops of props. */
function supportAt(x: number, z: number, maxY: number): number | null {
  const ground = supportHeightMilli(x, z, maxY);
  const prop = propSupportMilli(x, z, maxY);
  if (prop === null) return ground;
  return ground === null ? prop : Math.max(ground, prop);
}

/**
 * The step (vx, vz) less the part that pushes into the round prop a move to (x, z) would
 * enter, so a body glides around a crate, a beacon or a rocket instead of
 * sticking to it; null when no round prop is in the way or the step leads away from it. A
 * step straight at the prop's centre keeps nothing and stops, like a wall.
 */
function aroundProp(agent: AgentState, vx: number, vz: number, x: number, z: number): [number, number] | null {
  const prop = propCylinderAtMilli(x, z, agent.y, STEP_UP_MILLI, BODY_HEIGHT_MILLI);
  if (!prop) return null;
  const nx = agent.x - prop.x;
  const nz = agent.z - prop.z;
  const n2 = nx * nx + nz * nz;
  const into = vx * nx + vz * nz;
  if (n2 === 0 || into >= 0) return null;
  const tx = vx - roundDiv(into * nx, n2);
  const tz = vz - roundDiv(into * nz, n2);
  return tx === 0 && tz === 0 ? null : [tx, tz];
}

/** How far beside a ramp's strip a body still slides along it, mm. */
const RAMP_SLIDE_MARGIN_MILLI = 600;

/**
 * The step (vx, vz) turned along the ramp a body at the agent, or its move to (x, z), is beside
 * or on: its part along the ramp's run, so a body that meets a ramp's
 * side, or the railing along one, slides along it rather than stopping. Null when no ramp is
 * near or the step crosses the ramp square on.
 */
function alongRamp(agent: AgentState, vx: number, vz: number, x: number, z: number): [number, number] | null {
  for (const ramp of ARENA_SURFACES_MILLI.ramps) {
    if (!nearRamp(ramp, agent.x, agent.z) && !nearRamp(ramp, x, z)) continue;
    const dot = vx * ramp.ux + vz * ramp.uz;
    const tx = roundDiv(dot * ramp.ux, ramp.unit2) + 0;
    const tz = roundDiv(dot * ramp.uz, ramp.unit2) + 0;
    return tx === 0 && tz === 0 ? null : [tx, tz];
  }
  return null;
}

/** Whether (x, z) lies along the ramp's run, within RAMP_SLIDE_MARGIN_MILLI of its strip. */
function nearRamp(ramp: RampMilli, x: number, z: number): boolean {
  const rx = x - ramp.fromX;
  const rz = z - ramp.fromZ;
  const along = rx * ramp.ux + rz * ramp.uz;
  if (along < 0 || along > ramp.span) return false;
  const cross = rx * ramp.uz - rz * ramp.ux;
  const reach = ramp.halfWidth + RAMP_SLIDE_MARGIN_MILLI;
  // cross² ≤ reach² × unit2; BigInt when the square could pass 2^53 (as rampHeightMilli does).
  if (ramp.exact) return cross * cross <= reach * reach * ramp.unit2;
  return BigInt(cross) * BigInt(cross) <= BigInt(reach) * BigInt(reach) * BigInt(ramp.unit2);
}

/**
 * Moves the body by (vx, vz) through `free`: the whole step; else along the round prop in the
 * way; else along the ramp beside it; else one axis at a time (a wall or a box slides the other).
 */
function stepThrough(agent: AgentState, vx: number, vz: number, free: (px: number, pz: number) => boolean): void {
  const { x, z } = clampToBoundsMilli(agent.x + vx, agent.z + vz);
  if (x === agent.x && z === agent.z) return;
  if (free(x, z)) {
    agent.x = x;
    agent.z = z;
    return;
  }
  const around = aroundProp(agent, vx, vz, x, z);
  if (around) {
    const next = clampToBoundsMilli(agent.x + around[0], agent.z + around[1]);
    if ((next.x !== agent.x || next.z !== agent.z) && free(next.x, next.z)) {
      agent.x = next.x;
      agent.z = next.z;
      return;
    }
  }
  const along = alongRamp(agent, vx, vz, x, z);
  if (along) {
    const next = clampToBoundsMilli(agent.x + along[0], agent.z + along[1]);
    if ((next.x !== agent.x || next.z !== agent.z) && free(next.x, next.z)) {
      agent.x = next.x;
      agent.z = next.z;
      return;
    }
  }
  if (x !== agent.x && free(x, agent.z)) {
    agent.x = x;
  } else if (z !== agent.z && free(agent.x, z)) {
    agent.z = z;
  }
}

/** Moves (x, z) by (vx, vz), clamped to the bounds per axis, unless geometry or a railing is in the way. */
function slide(agent: AgentState, vx: number, vz: number, airborne: boolean, clearance: number): void {
  // An agent already inside solid geometry (an AI agent brushing a ramp's foot, or one left
  // inside a prop) may move out through it, but never past a railing.
  const stuck = !solidFree(agent, agent.x, agent.z);
  // The body keeps `clearance` from railed edges; one already closer (a landing
  // or a respawn there) may move anywhere a railing allows, so it can always walk back in.
  const crowded = clearance > 0 && !clearOfRailings(agent, agent.x, agent.z, clearance);
  const free = (px: number, pz: number): boolean =>
    (stuck || solidFree(agent, px, pz)) &&
    edgeAllows(agent, airborne, px, pz) &&
    (clearance === 0 || crowded || clearOfRailings(agent, px, pz, clearance));
  stepThrough(agent, vx, vz, free);
}

/** The eight compass offsets at unit length 1000 (diagonals rounded): where clearance is sampled. */
const COMPASS: readonly (readonly [number, number])[] = [
  [1000, 0],
  [707, 707],
  [0, 1000],
  [-707, 707],
  [-1000, 0],
  [-707, -707],
  [0, -1000],
  [707, -707],
];

/**
 * How far above or below its feet the floor may sit at a clearance sample and still count as
 * the same floor, mm: a ramp rises about 0.36 m per metre, so 0.6 m up or down one is 0.22 m,
 * more than a step. Any slope up to 45° over the clearance passes.
 */
const CLEARANCE_BAND_MILLI = 600;

/**
 * Whether a railing stands at (qx, qz) for a body with its feet at `agent.y`, as the renderer
 * rails edges: open air beside the walkable floor (except the deck's open front over the gap),
 * or a drop off the upper level. A ramp climbing or falling away within CLEARANCE_BAND_MILLI is
 * floor, not an edge, so the clearance never stops a climb.
 */
function railedAt(agent: AgentState, qx: number, qz: number): boolean {
  const support = supportHeightMilli(qx, qz, agent.y + CLEARANCE_BAND_MILLI);
  if (support === null) {
    const onDeck = agent.y >= ARENA_SURFACES_MILLI.upperY - STEP_DOWN_MILLI;
    return !(onDeck && insideGapMilli(qx, qz));
  }
  return agent.y >= LEVEL_SPLIT_MILLI && support < agent.y - CLEARANCE_BAND_MILLI;
}

/**
 * True when a body centred at (px, pz) is at least `clearance` mm from every railed edge
 * (railedAt holds nowhere on eight points around it). The deck's open front passes: you can
 * still walk off it and fall.
 */
function clearOfRailings(agent: AgentState, px: number, pz: number, clearance: number): boolean {
  for (const [ux, uz] of COMPASS) {
    if (railedAt(agent, px + roundDiv(ux * clearance, 1000), pz + roundDiv(uz * clearance, 1000))) return false;
  }
  return true;
}

/* ---------------------------------------------------------------- flight */

/** A flight under way (Fly): its cruise height and pace. */
export interface Flight {
  /** Cruise height, mm (absolute). */
  cruiseY: number;
  /** Climb or descent toward cruise per tick, mm. */
  climbMilli: number;
  /** Horizontal pace, permille of the kit's speed. */
  permille: number;
}

/**
 * The cruise height of a flight taking off from feet at `y` over `support`: `liftMilli` over
 * the surface it left, and never lower than `ceilingMilli` over the ground, so a flight from
 * the yard clears the deck's edge.
 */
export function flightCruiseMilli(support: number, liftMilli: number, ceilingMilli: number): number {
  return Math.max(support + liftMilli, ARENA_SURFACES_MILLI.groundY + ceilingMilli);
}

/**
 * One tick of flight: the body climbs (or sinks) toward the cruise height and moves with the
 * stick at the flight's pace. Railings and the gap don't stop it (it flies over them); slabs,
 * ramps and props still do while they rise above its feet, so it climbs over a ledge rather
 * than through it. It stays airborne, with no vertical speed: when the flight ends gravity
 * takes over in moveManualBody.
 */
function fly(agent: AgentState, body: ManualTeamState, input: ManualInput | null, speed: number, rules: Ruleset, flight: Flight): void {
  body.airborne = true;
  body.vy = 0;
  body.dashTicks = 0;
  const dy = flight.cruiseY - agent.y;
  agent.y += Math.max(-flight.climbMilli, Math.min(flight.climbMilli, dy));
  if (!input || (input.moveX === 0 && input.moveZ === 0)) return;
  const pace = Math.min(roundDiv(speed * flight.permille, 1000), maxManualStepMilli(rules));
  const [vx, vz] = stickVelocity(input.moveX, input.moveZ, pace);
  stepThrough(agent, vx, vz, (px, pz) => solidFree(agent, px, pz));
}

/* ---------------------------------------------------------------- aiming */

/** An aimed pulse only reaches a rival whose feet are within this height of the shooter's, mm. */
export const AIM_MAX_DY_MILLI = 1500;

/**
 * The aimed pulse's cooldown: the kit's pulse cooldown (kitPulseCooldownTicks) ×
 * pulseCooldownPermille / 1000, rounded, never below one tick.
 */
export function aimedPulseCooldownTicks(rules: Ruleset, kit: Kit | null): number {
  const base = kitPulseCooldownTicks(rules, kit);
  return Math.max(1, roundDiv(base * rules.manual.pulseCooldownPermille, 1000));
}

/**
 * Whether the ground direction (dx, dz) lies inside the cone of ±`coneSteps` AIM steps around
 * `aim`, edges included. Integers only: the cone's edges are AIM_VECTORS entries, and the test
 * is two cross products (steps increase clockwise in (x, z), so a later step crosses negative)
 * plus a dot product that drops the opposite cone. A rival straight above or below (0, 0)
 * counts as inside. The cone is at most ±63 steps (under a quarter turn); wider is clamped.
 */
export function inAimCone(aim: number, coneSteps: number, dx: number, dz: number): boolean {
  if (dx === 0 && dz === 0) return true;
  const cone = Math.max(0, Math.min(coneSteps, AIM_STEPS / 4 - 1));
  const [ax, az] = AIM_VECTORS[aim]!;
  if (ax * dx + az * dz <= 0) return false;
  const [lx, lz] = AIM_VECTORS[(aim - cone + AIM_STEPS) % AIM_STEPS]!;
  const [rx, rz] = AIM_VECTORS[(aim + cone) % AIM_STEPS]!;
  // cross(left edge, d) ≤ 0: d is at or past the left edge; cross(d, right edge) ≤ 0: at or before the right one.
  return lx * dz - lz * dx <= 0 && dx * rz - dz * rx <= 0;
}

/** Whether an aimed pulse may land on `other`: a rival that isn't spawn-protected or knocked down. */
function aimable(shooter: AgentState, other: AgentState): boolean {
  return other.team !== shooter.team && other.protectionTicks <= 0 && other.recoveryTicks <= 0;
}

/**
 * The rival an aimed pulse from `shooter` along `aim` lands on: the nearest one (ground
 * distance; lowest slot on a tie) within pulseRangeMilli, with its feet within
 * AIM_MAX_DY_MILLI of the shooter's and its direction inside the cone (inAimCone). Rivals
 * that are spawn-protected or knocked down are passed over. Null for a miss.
 */
export function aimedTarget(agents: readonly AgentState[], shooter: AgentState, aim: number, rules: ManualRules): AgentState | null {
  const range2 = rules.pulseRangeMilli * rules.pulseRangeMilli;
  let best: AgentState | null = null;
  let bestDistance = 0;
  for (const other of agents) {
    if (!aimable(shooter, other)) continue;
    const dy = other.y - shooter.y;
    if (dy > AIM_MAX_DY_MILLI || dy < -AIM_MAX_DY_MILLI) continue;
    const dx = other.x - shooter.x;
    const dz = other.z - shooter.z;
    const distance = dx * dx + dz * dz;
    if (distance > range2 || !inAimCone(aim, rules.pulseConeSteps, dx, dz)) continue;
    if (!best || distance < bestDistance || (distance === bestDistance && other.slot < best.slot)) {
      best = other;
      bestDistance = distance;
    }
  }
  return best;
}

/** Where a missed shot's tracer ends: `range` mm from (x, y, z) along `aim`, level. */
export function aimEndMilli(from: { x: number; y: number; z: number }, aim: number, range: number): { x: number; y: number; z: number } {
  const [ax, az] = AIM_VECTORS[aim]!;
  return { x: from.x + roundDiv(ax * range, AIM_SCALE) + 0, y: from.y, z: from.z + roundDiv(az * range, AIM_SCALE) + 0 };
}

/* ---------------------------------------------------------------- presentation */

/**
 * What is under a free-moving agent at (x, y, z) mm and how high above it its feet are, for
 * pose.ts: "ramp" on a ramp's slope, else "upper" from halfway up, else "ground". `heightMilli`
 * is the drop from its feet to the surface below (0 standing; over the void, measured to its
 * level's floor, so it goes negative while it falls into the gap).
 */
export function surfaceUnderMilli(x: number, y: number, z: number): { surface: "ground" | "ramp" | "upper"; heightMilli: number } {
  const support = supportHeightMilli(x, z, y + STEP_UP_MILLI);
  const floor = y >= LEVEL_SPLIT_MILLI ? ARENA_SURFACES_MILLI.upperY : ARENA_SURFACES_MILLI.groundY;
  const under = support ?? floor;
  const slope = support !== null && support > ARENA_SURFACES_MILLI.groundY && support < ARENA_SURFACES_MILLI.upperY;
  const surface = slope ? "ramp" : under >= LEVEL_SPLIT_MILLI ? "upper" : "ground";
  return { surface, heightMilli: y - under };
}

/* ---------------------------------------------------------------- nodes */

/** The node nearest (x, y, z) on its own level (upper from halfway up), first in node order on a tie. */
export function zoneNode(x: number, y: number, z: number): NodeId {
  const upper = y >= LEVEL_SPLIT_MILLI;
  let best: NodeId | null = null;
  let bestDistance = 0;
  for (const id of NODE_IDS) {
    if (NODES[id].upper !== upper) continue;
    const distance = dist2({ x, y, z }, NODE_MILLI[id]);
    if (best === null || distance < bestDistance) {
      best = id;
      bestDistance = distance;
    }
  }
  return best!;
}

/** Where an agent that fell into the void at (x, z) lands: the knockdown landing of the nearest upper node. */
export function fallLanding(x: number, z: number): NodeId {
  let best: NodeId = FALL_ORIGINS[0]!;
  let bestDistance = -1;
  for (const id of FALL_ORIGINS) {
    const p = NODE_MILLI[id];
    const distance = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
    if (bestDistance < 0 || distance < bestDistance) {
      best = id;
      bestDistance = distance;
    }
  }
  return FALL_LANDING[best]!;
}

/**
 * Whether the straight walk from a to b (mm) stays on a surface the whole way, as the AI walks
 * it (a 3D line): every REJOIN_SAMPLE_MILLI the surface nearest the line's height must be
 * within REJOIN_TOLERANCE_MILLI of it. False across the void or between levels.
 */
export function walkableSegmentMilli(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const count = Math.max(1, Math.ceil(isqrtCeil(dx * dx + dz * dz) / REJOIN_SAMPLE_MILLI));
  for (let i = 0; i <= count; i += 1) {
    const x = a.x + roundDiv(dx * i, count);
    const y = a.y + roundDiv(dy * i, count);
    const z = a.z + roundDiv(dz * i, count);
    const h = walkableHeightMilli(x, z, y);
    if (h === null || Math.abs(h - y) > REJOIN_TOLERANCE_MILLI) return false;
  }
  return true;
}

/**
 * The node the AI walks an agent at (x, y, z) to before it plans again: the nearest node it
 * can walk straight to without crossing the void (walkableSegmentMilli), first in node order
 * on a tie; the zone node if none qualifies. Null when the agent stands exactly on a node.
 */
export function rejoinNode(x: number, y: number, z: number): NodeId | null {
  const here = { x, y, z };
  const ranked = NODE_IDS.map((id) => ({ id, distance: dist2(here, NODE_MILLI[id]) }));
  if (ranked.some((entry) => entry.distance === 0)) return null;
  // Array.prototype.sort is stable, so ties keep node order.
  ranked.sort((a, b) => a.distance - b.distance);
  for (const { id } of ranked) if (walkableSegmentMilli(here, NODE_MILLI[id])) return id;
  return zoneNode(x, y, z);
}

/* ---------------------------------------------------------------- scripted bot */

/** The aim step pointing along (dx, dz), the AIM_VECTORS entry with the largest dot product (lowest step on a tie). */
export function aimStepToward(dx: number, dz: number): number {
  let best = 0;
  let bestDot = Number.NEGATIVE_INFINITY;
  for (let step = 0; step < AIM_STEPS; step += 1) {
    const [ax, az] = AIM_VECTORS[step]!;
    const dot = ax * dx + az * dz;
    if (dot > bestDot) {
      best = step;
      bestDot = dot;
    }
  }
  return best;
}

/** A full-length stick (|move| ≈ 127) pointing along (dx, dz), or a centred one for (0, 0). */
export function stickToward(dx: number, dz: number): [number, number] {
  const length = isqrtCeil(dx * dx + dz * dz);
  if (length === 0) return [0, 0];
  return [roundDiv(dx * MOVE_MAX, length) + 0, roundDiv(dz * MOVE_MAX, length) + 0];
}

/** Bot steering: how close counts as at a node, how far off a segment it may stray, and how far ahead it looks, mm. */
const BOT_ARRIVE_MILLI = 400;
const BOT_LATERAL_MILLI = 600;
const BOT_LOOKAHEAD_MILLI = 1000;
/** The bot stops this close to its base node (well inside depositRadiusMilli) so the deposit runs. */
const BOT_HOME_STOP_MILLI = 700;

export interface ScriptedInputOptions {
  /** Hold sprint while moving. */
  sprint?: boolean;
  /** The route it plans on (default "fast"; cells on the deck need the ramps either way). */
  route?: Route;
  /**
   * Aim at the nearest rival in pulse reach (carriers first) and fire whenever the pulse is
   * ready, while it keeps running its errand (twin-stick: aim and move are independent).
   */
  shoot?: boolean;
}

/**
 * A scripted player for `team` (a manual team): with empty hands it runs to the nearest loose
 * cell, and with a cell it runs home and stands on the pad until it is banked. It plans on the
 * node graph from its zone node and follows each edge with a look-ahead point (so it climbs the
 * ramps instead of walking into the gap) and aims where it runs. Deterministic: a pure function
 * of the state. For tests and self-play; a real player sends their own inputs.
 */
export function scriptedManualInput(state: MatchState, team: TeamId, options: ScriptedInputOptions = {}): ManualInput {
  const body = state.manual?.teams[team];
  const agent = controlledAgent(state, team);
  if (!body || !agent) throw new Error(`team ${team} is not a manual team`);
  const home = baseOf(team);
  let target: NodeId = home;
  if (agent.carried === 0) {
    let bestDistance = -1;
    let bestId = 0;
    for (const cell of state.fuel) {
      if (cell.state !== "loose") continue;
      const distance = dist2(agent, NODE_MILLI[cell.node]);
      if (bestDistance < 0 || distance < bestDistance || (distance === bestDistance && cell.id < bestId)) {
        target = cell.node;
        bestDistance = distance;
        bestId = cell.id;
      }
    }
  }
  const goal = NODE_MILLI[target];
  const gx = goal.x - agent.x;
  const gz = goal.z - agent.z;
  let input: ManualInput = { moveX: 0, moveZ: 0, aim: body.aim, buttons: 0 };
  if (target !== home || gx * gx + gz * gz > BOT_HOME_STOP_MILLI * BOT_HOME_STOP_MILLI) {
    const [px, pz] = steerPoint(agent, shortestPathFor(team, agent.node, target, options.route ?? "fast"));
    const [moveX, moveZ] = stickToward(px - agent.x, pz - agent.z);
    if (moveX !== 0 || moveZ !== 0) input = { moveX, moveZ, aim: aimStepToward(moveX, moveZ), buttons: options.sprint ? BUTTON.sprint : 0 };
  }
  if (!options.shoot) return input;
  const rival = botTarget(state, agent, state.rules.manual);
  if (!rival) return input;
  const aim = aimStepToward(rival.x - agent.x, rival.z - agent.z);
  // The cooldown counts down at the start of the step, so 1 now is ready when the pulse resolves.
  const fire = agent.abilityCooldown <= 1 ? BUTTON.fire : 0;
  return { ...input, aim, buttons: input.buttons | fire };
}

/** The scripted shooter's target: the nearest carrying rival in pulse reach, else the nearest rival in reach. */
function botTarget(state: MatchState, agent: AgentState, rules: ManualRules): AgentState | null {
  const range2 = rules.pulseRangeMilli * rules.pulseRangeMilli;
  let best: AgentState | null = null;
  let bestKey = 0;
  for (const other of state.agents) {
    if (!aimable(agent, other)) continue;
    const dy = other.y - agent.y;
    if (dy > AIM_MAX_DY_MILLI || dy < -AIM_MAX_DY_MILLI) continue;
    const dx = other.x - agent.x;
    const dz = other.z - agent.z;
    const distance = dx * dx + dz * dz;
    if (distance > range2) continue;
    // Carriers rank ahead of everyone else, then the nearest, then the lowest slot.
    const key = distance + (other.carried > 0 ? 0 : 2 * range2 + 1);
    if (!best || key < bestKey || (key === bestKey && other.slot < best.slot)) {
      best = other;
      bestKey = key;
    }
  }
  return best;
}

/**
 * The point to run at to follow `path` (from the zone node): its first node until the agent is
 * at it or alongside the first edge, then a point BOT_LOOKAHEAD_MILLI further along that edge.
 */
export function steerPoint(agent: AgentState, path: readonly NodeId[]): [number, number] {
  const a = NODE_MILLI[path[0]!];
  if (path.length === 1) return [a.x, a.z];
  const b = NODE_MILLI[path[1]!];
  const sx = b.x - a.x;
  const sz = b.z - a.z;
  const length = isqrtCeil(sx * sx + sz * sz);
  const rx = agent.x - a.x;
  const rz = agent.z - a.z;
  const along = roundDiv(rx * sx + rz * sz, length);
  const lateral = roundDiv(rx * sz - rz * sx, length);
  const atStart = rx * rx + rz * rz <= BOT_ARRIVE_MILLI * BOT_ARRIVE_MILLI;
  if (!atStart && (along < 0 || Math.abs(lateral) > BOT_LATERAL_MILLI)) return [a.x, a.z];
  const ahead = Math.max(0, along) + BOT_LOOKAHEAD_MILLI;
  if (ahead >= length) return [b.x, b.z];
  return [a.x + roundDiv(sx * ahead, length), a.z + roundDiv(sz * ahead, length)];
}
