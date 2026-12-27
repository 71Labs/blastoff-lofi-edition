export type NodeId =
  | "aBase"
  | "aPocket"
  | "aLower"
  | "aUpper"
  | "mid"
  | "midLow"
  | "midHigh"
  | "bLower"
  | "bUpper"
  | "bPocket"
  | "bBase";

export interface ArenaNode {
  id: NodeId;
  x: number;
  y: number;
  z: number;
  fuelSpawn: boolean;
  upper: boolean;
}

/** Gameplay units. Rendering divides stored milli-units by 1000. */
export const NODES: Record<NodeId, ArenaNode> = {
  aBase: { id: "aBase", x: 4, y: 0, z: 14, fuelSpawn: false, upper: false },
  aPocket: { id: "aPocket", x: 10, y: 0, z: 14, fuelSpawn: false, upper: false },
  aLower: { id: "aLower", x: 14, y: 0, z: 6, fuelSpawn: false, upper: false },
  aUpper: { id: "aUpper", x: 14, y: 3.2, z: 22, fuelSpawn: false, upper: true },
  mid: { id: "mid", x: 20, y: 0, z: 14, fuelSpawn: true, upper: false },
  midLow: { id: "midLow", x: 20, y: 0, z: 6, fuelSpawn: true, upper: false },
  midHigh: { id: "midHigh", x: 20, y: 3.2, z: 22, fuelSpawn: true, upper: true },
  bLower: { id: "bLower", x: 26, y: 0, z: 6, fuelSpawn: false, upper: false },
  bUpper: { id: "bUpper", x: 26, y: 3.2, z: 22, fuelSpawn: false, upper: true },
  bPocket: { id: "bPocket", x: 30, y: 0, z: 14, fuelSpawn: false, upper: false },
  bBase: { id: "bBase", x: 36, y: 0, z: 14, fuelSpawn: false, upper: false },
};

const LINKS: [NodeId, NodeId][] = [
  ["aBase", "aPocket"],
  ["aPocket", "mid"],
  ["mid", "bPocket"],
  ["bPocket", "bBase"],
  ["aPocket", "aLower"],
  ["aLower", "midLow"],
  ["midLow", "bLower"],
  ["bLower", "bPocket"],
  ["aPocket", "aUpper"],
  ["aUpper", "midHigh"],
  ["midHigh", "bUpper"],
  ["bUpper", "bPocket"],
];

export const EDGES: Record<NodeId, NodeId[]> = Object.fromEntries(
  (Object.keys(NODES) as NodeId[]).map((id) => [id, [] as NodeId[]]),
) as Record<NodeId, NodeId[]>;

for (const [a, b] of LINKS) {
  EDGES[a].push(b);
  EDGES[b].push(a);
}

export const FUEL_SPAWNS: NodeId[] = ["mid", "midLow", "midHigh"];

export const FALL_LANDING: Partial<Record<NodeId, NodeId>> = {
  aUpper: "aLower",
  midHigh: "midLow",
  bUpper: "bLower",
};

export function baseOf(team: 0 | 1): NodeId {
  return team === 0 ? "aBase" : "bBase";
}

export function pocketOf(team: 0 | 1): NodeId {
  return team === 0 ? "aPocket" : "bPocket";
}

export function milli(node: ArenaNode): { x: number; y: number; z: number } {
  return {
    x: Math.round(node.x * 1000),
    y: Math.round(node.y * 1000),
    z: Math.round(node.z * 1000),
  };
}

const PATH_CACHE = new Map<string, readonly NodeId[]>();

/**
 * Weighted shortest path. Safe routes penalize upper edges; fast routes penalize lower edges.
 * The graph is constant, so results are memoised; every call returns a fresh array.
 */
export function shortestPath(from: NodeId, to: NodeId, route: "safe" | "fast"): NodeId[] {
  const key = `${from}|${to}|${route}`;
  let path = PATH_CACHE.get(key);
  if (!path) {
    path = computeShortestPath(from, to, route);
    PATH_CACHE.set(key, path);
  }
  return [...path];
}

function computeShortestPath(from: NodeId, to: NodeId, route: "safe" | "fast"): NodeId[] {
  if (from === to) return [from];
  const upper = new Set<string>([
    "aPocket|aUpper",
    "aUpper|aPocket",
    "aUpper|midHigh",
    "midHigh|aUpper",
    "midHigh|bUpper",
    "bUpper|midHigh",
    "bUpper|bPocket",
    "bPocket|bUpper",
  ]);
  const lower = new Set<string>([
    "aPocket|aLower",
    "aLower|aPocket",
    "aLower|midLow",
    "midLow|aLower",
    "midLow|bLower",
    "bLower|midLow",
    "bLower|bPocket",
    "bPocket|bLower",
  ]);

  const dist = new Map<NodeId, number>();
  const prev = new Map<NodeId, NodeId | null>();
  const queue: NodeId[] = [];
  for (const id of Object.keys(NODES) as NodeId[]) {
    dist.set(id, Number.POSITIVE_INFINITY);
    prev.set(id, null);
    queue.push(id);
  }
  dist.set(from, 0);

  while (queue.length > 0) {
    queue.sort((a, b) => (dist.get(a) ?? 0) - (dist.get(b) ?? 0) || (a < b ? -1 : a > b ? 1 : 0));
    const current = queue.shift();
    if (!current) break;
    if (current === to) break;
    for (const next of EDGES[current]) {
      const key = `${current}|${next}`;
      let weight = 10;
      if (route === "safe" && upper.has(key)) weight = 40;
      if (route === "fast" && lower.has(key)) weight = 40;
      if (route === "fast" && upper.has(key)) weight = 6;
      const alt = (dist.get(current) ?? 0) + weight;
      if (alt < (dist.get(next) ?? Number.POSITIVE_INFINITY)) {
        dist.set(next, alt);
        prev.set(next, current);
      }
    }
  }

  const path: NodeId[] = [];
  let cursor: NodeId | null = to;
  if ((dist.get(to) ?? Number.POSITIVE_INFINITY) === Number.POSITIVE_INFINITY) return [from];
  while (cursor) {
    path.push(cursor);
    cursor = prev.get(cursor) ?? null;
  }
  path.reverse();
  return path;
}

const MIRROR: Record<NodeId, NodeId> = {
  aBase: "bBase",
  aPocket: "bPocket",
  aLower: "bLower",
  aUpper: "bUpper",
  mid: "mid",
  midLow: "midLow",
  midHigh: "midHigh",
  bLower: "aLower",
  bUpper: "aUpper",
  bPocket: "aPocket",
  bBase: "aBase",
};

/** The node in the same place on the other team's half (the arena is mirror-symmetric in x). */
export function mirrorNode(id: NodeId): NodeId {
  return MIRROR[id];
}

/**
 * shortestPath with ties broken toward `team`'s own half. Plain shortestPath breaks ties
 * alphabetically, which sends both teams' cross-spawn trips (mid <-> midLow, mid <->
 * midHigh...) through team 0's pocket. Team 1 plans on the mirrored graph instead, so
 * the two teams' choices are exact mirror images. Kitted matches use this.
 */
export function shortestPathFor(team: 0 | 1, from: NodeId, to: NodeId, route: "safe" | "fast"): NodeId[] {
  if (team === 0) return shortestPath(from, to, route);
  return shortestPath(MIRROR[from], MIRROR[to], route).map((id) => MIRROR[id]);
}

export function reachable(from: NodeId): NodeId[] {
  const seen = new Set<NodeId>([from]);
  const queue = [from];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) break;
    for (const next of EDGES[current]) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return [...seen];
}
