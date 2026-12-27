/**
 * A walker's way about the island, for the tests that walk it: every road's samples as a graph,
 * linked along each road and to the nearest sample of each other road a body can walk straight to,
 * and the shortest route over it from a point to a point.
 */
import { campaign as C, openWorld as OW } from "../src";
import { lengthMilli } from "../src/open-world/imath";

export interface RoadGraph {
  xs: Int32Array;
  zs: Int32Array;
  /** Per node: [neighbour, length (mm)] pairs. */
  links: number[][];
  /** Each node's road (index into the roads it was built from). */
  road: Int32Array;
}

/** Links between two roads' samples reach this far (mm); from a road's end (a road that stops at a pad, short of the road it meets), END_LINK_MILLI. */
const ROAD_LINK_MILLI = 24_000;
const END_LINK_MILLI = 60_000;
/** A route joins and leaves the graph from points this far away or nearer (mm). */
const JOIN_MILLI = 80_000;
/** It joins at up to this many of the nearest nodes it can walk straight to. */
const JOIN_MAX = 6;

/** The graph over the roads (ROAD_LINK_MILLI between roads). */
export function buildRoadGraph(world: OW.OpenWorld, roads: readonly C.Road[], linkMilli = ROAD_LINK_MILLI): RoadGraph {
  const xs: number[] = [];
  const zs: number[] = [];
  const road: number[] = [];
  const links: number[][] = [];
  const add = (a: number, b: number): void => {
    const d = lengthMilli(xs[b]! - xs[a]!, zs[b]! - zs[a]!);
    links[a]!.push(b, d);
    links[b]!.push(a, d);
  };
  roads.forEach((r, ri) => {
    for (let i = 0; i < r.xs.length; i += 1) {
      const n = xs.length;
      xs.push(r.xs[i]!);
      zs.push(r.zs[i]!);
      road.push(ri);
      links.push([]);
      if (i > 0) add(n - 1, n);
    }
  });
  // Between roads: each node to the nearest node of every other road within reach, where a body walks straight there.
  const n = xs.length;
  const isEnd = (i: number): boolean => i === 0 || i === n - 1 || road[i - 1] !== road[i] || road[i + 1] !== road[i];
  for (let a = 0; a < n; a += 1) {
    const best = new Map<number, { node: number; d: number }>();
    for (let b = 0; b < n; b += 1) {
      if (road[b] === road[a]) continue;
      const d = lengthMilli(xs[b]! - xs[a]!, zs[b]! - zs[a]!);
      if (d > (isEnd(a) || isEnd(b) ? Math.max(linkMilli, END_LINK_MILLI) : linkMilli)) continue;
      const prior = best.get(road[b]!);
      if (!prior || d < prior.d) best.set(road[b]!, { node: b, d });
    }
    for (const { node } of best.values()) {
      if (node < a) continue;
      if (OW.clearWalk(world, xs[a]!, zs[a]!, xs[node]!, zs[node]!)) add(a, node);
    }
  }
  return { xs: Int32Array.from(xs), zs: Int32Array.from(zs), links, road: Int32Array.from(road) };
}

/** Graph nodes within JOIN_MILLI a body at p can walk straight to, nearest first (at most JOIN_MAX). */
function joins(world: OW.OpenWorld, g: RoadGraph, p: C.Point): number[] {
  const order: { node: number; d: number }[] = [];
  for (let i = 0; i < g.xs.length; i += 1) {
    const d = lengthMilli(g.xs[i]! - p.x, g.zs[i]! - p.z);
    if (d <= JOIN_MILLI) order.push({ node: i, d });
  }
  order.sort((a, b) => a.d - b.d || a.node - b.node);
  const out: number[] = [];
  for (const { node } of order) {
    if (OW.clearWalk(world, p.x, p.z, g.xs[node]!, g.zs[node]!)) out.push(node);
    if (out.length >= JOIN_MAX) break;
  }
  return out;
}

/**
 * A route from `from` to `to` (both points included): straight there when it's near (JOIN_MILLI)
 * and a body can walk it, else onto the roads, along them and off. Null when either end can't
 * reach the roads.
 */
export function roadRoute(world: OW.OpenWorld, g: RoadGraph, from: C.Point, to: C.Point): C.Point[] | null {
  if (lengthMilli(to.x - from.x, to.z - from.z) <= JOIN_MILLI && OW.clearWalk(world, from.x, from.z, to.x, to.z)) return [from, to];
  const starts = joins(world, g, from);
  const ends = joins(world, g, to);
  if (starts.length === 0 || ends.length === 0) return null;
  const n = g.xs.length;
  const dist = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  for (const s of starts) dist[s] = Math.min(dist[s]!, lengthMilli(g.xs[s]! - from.x, g.zs[s]! - from.z));
  const endCost = new Map(ends.map((e) => [e, lengthMilli(g.xs[e]! - to.x, g.zs[e]! - to.z)]));
  // A plain O(n²) Dijkstra: about a thousand nodes.
  let bestEnd = -1;
  let bestTotal = Number.POSITIVE_INFINITY;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i += 1) if (!done[i] && dist[i]! < Number.POSITIVE_INFINITY && (u < 0 || dist[i]! < dist[u]!)) u = i;
    if (u < 0 || dist[u]! >= bestTotal) break;
    done[u] = 1;
    const off = endCost.get(u);
    if (off !== undefined && dist[u]! + off < bestTotal) {
      bestTotal = dist[u]! + off;
      bestEnd = u;
    }
    const l = g.links[u]!;
    for (let k = 0; k < l.length; k += 2) {
      const v = l[k]!;
      const d = dist[u]! + l[k + 1]!;
      if (d < dist[v]!) {
        dist[v] = d;
        prev[v] = u;
      }
    }
  }
  if (bestEnd < 0) return null;
  const nodes: number[] = [];
  for (let v = bestEnd; v >= 0; v = prev[v]!) nodes.push(v);
  nodes.reverse();
  return [from, ...nodes.map((v) => ({ x: g.xs[v]!, z: g.zs[v]! })), to];
}

/** The stick that walks a body at (x, z) straight toward `to` at full tilt (stickMax), or a centred one there. */
export function steerStick(x: number, z: number, to: C.Point, stickMax: number): { dx: number; dz: number } {
  const dx = to.x - x;
  const dz = to.z - z;
  const d = Math.hypot(dx, dz);
  if (d < 1) return { dx: 0, dz: 0 };
  return { dx: Math.round((dx / d) * stickMax) + 0, dz: Math.round((dz / d) * stickMax) + 0 };
}
