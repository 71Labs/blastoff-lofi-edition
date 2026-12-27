/**
 * Where the rockets, pads and spawners are in world metres, plus how far each rocket has
 * climbed: the props, the glows and the camera read them.
 *
 * No three.js or React here, so any layer can import it cheaply. Static anchors never
 * change during a battle; the climb is written by <Arena/> every frame.
 */
import { ARENA_LAYOUT, type NodeId, type TeamId } from "@lofi/game-core";
import type { WorldVec3 } from "../contracts";
import { nodeToWorld, simMetresToWorld } from "../world/coords";
import { ARENA_PLACEMENTS, MODEL_HEIGHT, type PropPlacement } from "./placements";

export interface RocketAnchor {
  /** Bottom centre of the rocket at rest (on its launch plinth). */
  base: WorldVec3;
  /** World rotation.y of the rocket model. */
  yaw: number;
}

export interface DepositPadAnchor {
  centre: WorldVec3;
  /** Height of the pad's top surface. */
  topY: number;
}

export interface SpawnerAnchor {
  node: NodeId;
  centre: WorldVec3;
  /** Height of the spawner's top (flush with the floor, within 0.1 m). */
  topY: number;
}

export interface ArenaAnchors {
  rockets: readonly [RocketAnchor, RocketAnchor];
  /** Deposit pads at the base nodes (agents stand on these to score). */
  pads: readonly [DepositPadAnchor, DepositPadAnchor];
  spawners: readonly SpawnerAnchor[];
  groundY: number;
}

function find(predicate: (p: PropPlacement) => boolean, what: string): PropPlacement {
  const found = ARENA_PLACEMENTS.find(predicate);
  if (!found) throw new Error(`Arena placement missing: ${what}`);
  return found;
}

function buildAnchors(): ArenaAnchors {
  const rocketFor = (team: TeamId): RocketAnchor => {
    const p = find((q) => q.role === "rocket" && q.team === team, `rocket ${team}`);
    return { base: { ...p.position }, yaw: p.yaw };
  };
  const padFor = (team: TeamId): DepositPadAnchor => {
    const { pad } = ARENA_LAYOUT.bases[team];
    const p = find((q) => q.role === "deposit-pad" && q.team === team, `pad ${team}`);
    return { centre: simMetresToWorld(pad.x, pad.y, pad.z), topY: p.position.y + MODEL_HEIGHT.pad_deposit * p.scale[1] };
  };
  const spawners = ARENA_PLACEMENTS.filter((p) => p.role === "spawner" && p.node !== null).map(
    (p): SpawnerAnchor => ({ node: p.node!, centre: nodeToWorld(p.node!), topY: p.position.y + MODEL_HEIGHT.fuel_spawner * p.scale[1] }),
  );
  return { rockets: [rocketFor(0), rocketFor(1)], pads: [padFor(0), padFor(1)], spawners, groundY: ARENA_LAYOUT.groundY };
}

export const ARENA_ANCHORS: ArenaAnchors = buildAnchors();

/* -------------------------------------------------------------- live state */

const lift: [number, number] = [0, 0];

/** How far this team's rocket has climbed off its plinth now (m). */
export function getRocketLift(team: TeamId): number {
  return lift[team];
}

/** Arena-internal: this frame's climb. */
export function setRocketLift(team: TeamId, metres: number): void {
  lift[team] = metres;
}
