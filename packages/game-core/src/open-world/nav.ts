/**
 * Open world: navigation.
 *
 *   the grid      square nav cells (4 m by default) over the world's field, sized from it. Each
 *                 cell gets a waypoint a body can stand on (groundFooting: land, shallow water or
 *                 a deck; the cell's centre, else the nearest of 24 sub-points 0.8 m apart), and
 *                 8-way links to its neighbours when the straight walk between the two waypoints
 *                 is clear (clearWalk: footing every walkStepMilli, no rise or drop over a step).
 *   findPath      A* over the links (10 a straight step, 14 a diagonal, doubled into or out of
 *                 shallow water; the octile heuristic; ties broken on the cell index, so a search
 *                 is deterministic), with an expansion cap and an optional leash circle (cells
 *                 whose waypoint lies outside it are never entered).
 *
 * Built LAZILY, cell by cell: a waypoint is found the first time anything asks for it, and a
 * cell's links the first time A* expands it (a 1 km world's full grid takes ~0.65 s to build;
 * a camp's 50 m leash circle a few ms, once). Every value is a pure function of the world, and
 * each link is computed from one canonical end (the cell for which the direction is east,
 * south, south-east or south-west), so the grid is the same whatever
 * order it is asked in.
 *
 * Dynamic slots (doors, crates, lift cars): the grid sees the slots as they were when it was
 * created (createNavGrid snapshots them) and swaps that snapshot in while it builds, so a sim
 * that moves its slots between queries still gets the same grid. A body that follows a path
 * still moves by moveBody, which sees the slots as they are.
 *
 * The A* scratch (scores, parents, stamps, the heap) is allocated per grid, not per module.
 */
import { clearWalk, FOOTING, groundFooting, standY } from "./footing";
import { floorDiv } from "./imath";
import type { OpenWorld } from "./world";

/** The 8 nav directions (dx, dz in cells), straight first, and their costs (10 straight, 14 diagonal). */
export const NAV_DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];
const DIR_COST = [10, 10, 10, 10, 14, 14, 14, 14];
/** The opposite direction of each. */
const DIR_BACK = [1, 0, 3, 2, 7, 6, 5, 4];
/** Directions whose link is computed from this end (east, south, south-east, south-west). */
const CANONICAL = [true, false, true, false, true, true, false, false];

export const NAV_CELL_MILLI = 4000;
/** A* gives up after this many expansions by default (a 400 m detour on a 4 m grid). */
export const NAV_MAX_EXPAND = 6000;

/** Sub-points a cell's waypoint may sit on when its centre has no footing, nearest the centre first (for a 4 m cell; scaled for others). */
function waypointOffsets(cell: number): (readonly [number, number])[] {
  const step = floorDiv(cell, 5);
  const reach = 2 * step;
  const out: [number, number][] = [];
  for (let oz = -reach; oz <= reach; oz += step) for (let ox = -reach; ox <= reach; ox += step) out.push([ox, oz]);
  // Nearest first; equal distances keep raster order (a stable sort).
  return out.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]));
}

export interface NavGrid {
  world: OpenWorld;
  cellMilli: number;
  cellsX: number;
  cellsZ: number;
  originX: number;
  originZ: number;
  /** Per cell: 0 not looked at yet, 1 it has a waypoint, 2 it has none. */
  wpState: Uint8Array;
  /** Per cell with a waypoint: where it is (mm) and its stand height. */
  wpX: Int32Array;
  wpY: Int32Array;
  wpZ: Int32Array;
  /** Per cell: 1 when its waypoint stands in shallow water (a slow cell). */
  wade: Uint8Array;
  /** Per cell: bit d set when the walk to its NAV_DIRS[d] neighbour is clear (valid where `known` has bit d). */
  links: Uint8Array;
  known: Uint8Array;
  /** The dynamic slots as the grid sees them (a snapshot taken when it was created). */
  slotEnabled: Uint8Array;
  slotOffsetY: Int32Array;
  offsets: (readonly [number, number])[];
  /** Cells looked at, links worked out, and the time spent building (ms, wall clock: not part of the grid). */
  stats: { waypoints: number; links: number; buildMs: number; searches: number; expanded: number };
  /* A* scratch, per grid. */
  gScore: Int32Array;
  parent: Int32Array;
  stamp: Int32Array;
  closed: Int32Array;
  generation: number;
  heapKey: number[];
  heapCell: number[];
}

const now = (): number => (typeof performance !== "undefined" ? performance.now() : 0);

/** A nav grid over a world (nothing is built until asked); it sees the world's dynamic slots as they are now. */
export function createNavGrid(world: OpenWorld, cellMilli = NAV_CELL_MILLI): NavGrid {
  if (!Number.isInteger(cellMilli) || cellMilli < 1000) throw new RangeError("open-world nav: the cell must be whole millimetres, 1 m or more");
  const f = world.field;
  const cellsX = Math.max(1, Math.ceil((f.cellsX * f.cellMilli) / cellMilli));
  const cellsZ = Math.max(1, Math.ceil((f.cellsZ * f.cellMilli) / cellMilli));
  const n = cellsX * cellsZ;
  return {
    world,
    cellMilli,
    cellsX,
    cellsZ,
    originX: f.originXMilli,
    originZ: f.originZMilli,
    wpState: new Uint8Array(n),
    wpX: new Int32Array(n),
    wpY: new Int32Array(n),
    wpZ: new Int32Array(n),
    wade: new Uint8Array(n),
    links: new Uint8Array(n),
    known: new Uint8Array(n),
    slotEnabled: Uint8Array.from(world.colliders.slotEnabled),
    slotOffsetY: Int32Array.from(world.colliders.slotOffsetY),
    offsets: waypointOffsets(cellMilli),
    stats: { waypoints: 0, links: 0, buildMs: 0, searches: 0, expanded: 0 },
    gScore: new Int32Array(n),
    parent: new Int32Array(n),
    stamp: new Int32Array(n),
    closed: new Int32Array(n),
    generation: 0,
    heapKey: [],
    heapCell: [],
  };
}

/* ------------------------------------------------------------------ the grid's slots */

/** Swaps the grid's slot snapshot into the world's colliders (and back: call it twice). */
function swapSlots(nav: NavGrid): void {
  const cs = nav.world.colliders;
  const en = cs.slotEnabled;
  const off = cs.slotOffsetY;
  for (let i = 0; i < en.length; i += 1) {
    const e = en[i]!;
    en[i] = nav.slotEnabled[i]!;
    nav.slotEnabled[i] = e;
    const o = off[i]!;
    off[i] = nav.slotOffsetY[i]!;
    nav.slotOffsetY[i] = o;
  }
}

/** Runs `fn` with the grid's slots in the world (for anything that may build). */
function building<T>(nav: NavGrid, fn: () => T): T {
  const t0 = now();
  swapSlots(nav);
  try {
    return fn();
  } finally {
    swapSlots(nav);
    nav.stats.buildMs += now() - t0;
  }
}

/* ------------------------------------------------------------------ cells */

/** The cell holding (x, z) (clamped to the grid). */
export function navCellAt(nav: NavGrid, x: number, z: number): number {
  const ix = Math.max(0, Math.min(nav.cellsX - 1, floorDiv(x - nav.originX, nav.cellMilli)));
  const iz = Math.max(0, Math.min(nav.cellsZ - 1, floorDiv(z - nav.originZ, nav.cellMilli)));
  return iz * nav.cellsX + ix;
}

/** The neighbour of `cell` in direction d, or -1 off the grid. */
export function navStep(nav: NavGrid, cell: number, d: number): number {
  const ix = (cell % nav.cellsX) + NAV_DIRS[d]![0];
  const iz = floorDiv(cell, nav.cellsX) + NAV_DIRS[d]![1];
  if (ix < 0 || iz < 0 || ix >= nav.cellsX || iz >= nav.cellsZ) return -1;
  return iz * nav.cellsX + ix;
}

/** Finds a cell's waypoint (the world's slots must be the grid's: inside `building`). */
function buildWaypoint(nav: NavGrid, cell: number): void {
  const half = floorDiv(nav.cellMilli, 2);
  const cx = nav.originX + (cell % nav.cellsX) * nav.cellMilli + half;
  const cz = nav.originZ + floorDiv(cell, nav.cellsX) * nav.cellMilli + half;
  nav.stats.waypoints += 1;
  nav.wpState[cell] = 2;
  for (const [ox, oz] of nav.offsets) {
    const kind = groundFooting(nav.world, cx + ox, cz + oz);
    if (kind === FOOTING.none) continue;
    nav.wpState[cell] = 1;
    nav.wpX[cell] = cx + ox;
    nav.wpZ[cell] = cz + oz;
    nav.wpY[cell] = standY(nav.world, cx + ox, cz + oz);
    nav.wade[cell] = kind === FOOTING.wade ? 1 : 0;
    return;
  }
}

function hasWaypoint(nav: NavGrid, cell: number): boolean {
  if (nav.wpState[cell] === 0) buildWaypoint(nav, cell);
  return nav.wpState[cell] === 1;
}

/** Works out every link of `cell` not known yet (inside `building`). */
function buildLinks(nav: NavGrid, cell: number): void {
  if (nav.known[cell] === 0xff) return;
  const own = hasWaypoint(nav, cell);
  for (let d = 0; d < 8; d += 1) {
    if ((nav.known[cell]! & (1 << d)) !== 0) continue;
    const n = navStep(nav, cell, d);
    let clear = false;
    if (n >= 0 && own && hasWaypoint(nav, n)) {
      // From the canonical end, so the answer is the same whichever cell asks first.
      const [a, b] = CANONICAL[d] ? [cell, n] : [n, cell];
      clear = clearWalk(nav.world, nav.wpX[a]!, nav.wpZ[a]!, nav.wpX[b]!, nav.wpZ[b]!);
      nav.stats.links += 1;
    }
    nav.known[cell]! |= 1 << d;
    if (clear) nav.links[cell]! |= 1 << d;
    if (n >= 0) {
      const back = DIR_BACK[d]!;
      nav.known[n]! |= 1 << back;
      if (clear) nav.links[n]! |= 1 << back;
    }
  }
}

/** Whether `cell` has a waypoint (building it if need be). */
export function navUsable(nav: NavGrid, cell: number): boolean {
  if (cell < 0 || cell >= nav.wpState.length) return false;
  if (nav.wpState[cell] !== 0) return nav.wpState[cell] === 1;
  return building(nav, () => hasWaypoint(nav, cell));
}

/**
 * The usable cell nearest (x, z) within `maxRing` rings of its own (its own first when usable,
 * else ring by ring the waypoint nearest the point, the lowest index on a tie), or -1. With `y`,
 * waypoints more than `rise` above or below it are passed over.
 */
export function nearestNavCell(nav: NavGrid, x: number, z: number, maxRing = 3, y: number | null = null, rise = 3000): number {
  const home = navCellAt(nav, x, z);
  const hx = home % nav.cellsX;
  const hz = floorDiv(home, nav.cellsX);
  const fits = (i: number): boolean => hasWaypoint(nav, i) && (y === null || Math.abs(nav.wpY[i]! - y) <= rise);
  return building(nav, () => {
    if (fits(home)) return home;
    for (let ring = 1; ring <= maxRing; ring += 1) {
      let best = -1;
      let bestD = 0;
      for (let iz = hz - ring; iz <= hz + ring; iz += 1) {
        for (let ix = hx - ring; ix <= hx + ring; ix += 1) {
          if (ix < 0 || iz < 0 || ix >= nav.cellsX || iz >= nav.cellsZ) continue;
          if (Math.max(Math.abs(ix - hx), Math.abs(iz - hz)) !== ring) continue;
          const i = iz * nav.cellsX + ix;
          if (!fits(i)) continue;
          const dx = nav.wpX[i]! - x;
          const dz = nav.wpZ[i]! - z;
          const d = dx * dx + dz * dz;
          if (best < 0 || d < bestD || (d === bestD && i < best)) {
            best = i;
            bestD = d;
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  });
}

/* ------------------------------------------------------------------ A* */

function heapPush(nav: NavGrid, key: number, cell: number): void {
  const hk = nav.heapKey;
  const hc = nav.heapCell;
  let i = hk.length;
  hk.push(key);
  hc.push(cell);
  while (i > 0) {
    const up = (i - 1) >> 1;
    if (hk[up]! <= key) break;
    hk[i] = hk[up]!;
    hc[i] = hc[up]!;
    i = up;
  }
  hk[i] = key;
  hc[i] = cell;
}

function heapPop(nav: NavGrid): number {
  const hk = nav.heapKey;
  const hc = nav.heapCell;
  const top = hc[0]!;
  const lastKey = hk.pop()!;
  const lastCell = hc.pop()!;
  const size = hk.length;
  if (size > 0) {
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= size) break;
      const r = l + 1;
      const c = r < size && hk[r]! < hk[l]! ? r : l;
      if (hk[c]! >= lastKey) break;
      hk[i] = hk[c]!;
      hc[i] = hc[c]!;
      i = c;
    }
    hk[i] = lastKey;
    hc[i] = lastCell;
  }
  return top;
}

function octile(nav: NavGrid, a: number, b: number): number {
  const dx = Math.abs((a % nav.cellsX) - (b % nav.cellsX));
  const dz = Math.abs(floorDiv(a, nav.cellsX) - floorDiv(b, nav.cellsX));
  return dx > dz ? 10 * dx + 4 * dz : 10 * dz + 4 * dx;
}

export interface FindPathOptions {
  /** Expansions before giving up (NAV_MAX_EXPAND). */
  maxExpand?: number;
  /** Only cells whose waypoint lies within `r` of (x, z) are entered (a leash). */
  leash?: { x: number; z: number; r: number } | null;
}

/**
 * A* over the grid from cell `from` to cell `to` (both usable): the cells to walk through, `from`
 * excluded and `to` included ([] when they are the same cell), or null when `to` can't be
 * reached within the cap (or the leash).
 */
export function findPath(nav: NavGrid, from: number, to: number, opts: FindPathOptions = {}): number[] | null {
  if (!navUsable(nav, from) || !navUsable(nav, to)) return null;
  if (from === to) return [];
  const leash = opts.leash ?? null;
  const r2 = leash ? leash.r * leash.r : 0;
  const inLeash = (c: number): boolean => {
    if (!leash) return true;
    const dx = nav.wpX[c]! - leash.x;
    const dz = nav.wpZ[c]! - leash.z;
    return dx * dx + dz * dz <= r2;
  };
  if (!inLeash(to)) return null;
  const maxExpand = opts.maxExpand ?? NAV_MAX_EXPAND;
  nav.generation += 1;
  if (nav.generation > 0x3fffffff) {
    nav.generation = 1;
    nav.stamp.fill(0);
    nav.closed.fill(0);
  }
  const gen = nav.generation;
  nav.heapKey.length = 0;
  nav.heapCell.length = 0;
  nav.stamp[from] = gen;
  nav.gScore[from] = 0;
  nav.parent[from] = -1;
  nav.stats.searches += 1;
  // Heap keys: f * cells + cell (ties go to the lower cell).
  const n0 = nav.wpState.length;
  const found = building(nav, (): boolean => {
    heapPush(nav, octile(nav, from, to) * n0 + from, from);
    let expanded = 0;
    while (nav.heapKey.length > 0) {
      const at = heapPop(nav);
      if (nav.closed[at] === gen) continue;
      nav.closed[at] = gen;
      if (at === to) break;
      expanded += 1;
      nav.stats.expanded += 1;
      if (expanded > maxExpand) return false;
      buildLinks(nav, at);
      const links = nav.links[at]!;
      const slowHere = nav.wade[at]!;
      for (let d = 0; d < 8; d += 1) {
        if ((links & (1 << d)) === 0) continue;
        const n = navStep(nav, at, d);
        if (nav.closed[n] === gen || !inLeash(n)) continue;
        const cost = DIR_COST[d]! * (slowHere || nav.wade[n] ? 2 : 1);
        const g = nav.gScore[at]! + cost;
        if (nav.stamp[n] === gen && nav.gScore[n]! <= g) continue;
        nav.stamp[n] = gen;
        nav.gScore[n] = g;
        nav.parent[n] = at;
        heapPush(nav, (g + octile(nav, n, to)) * n0 + n, n);
      }
    }
    return nav.closed[to] === gen;
  });
  if (!found) return null;
  const path: number[] = [];
  for (let at = to; at !== from; at = nav.parent[at]!) path.push(at);
  path.reverse();
  return path;
}

/**
 * A path's cells with the corners cut: from (x, z), each waypoint is skipped while the straight
 * walk to the one after it is clear (looking at most `lookahead` ahead). The last cell is kept.
 */
export function smoothPath(nav: NavGrid, x: number, z: number, path: readonly number[], lookahead = 4): number[] {
  const out: number[] = [];
  let ax = x;
  let az = z;
  let i = 0;
  building(nav, () => {
    while (i < path.length) {
      let far = i;
      for (let k = i + 1; k < path.length && k <= i + lookahead; k += 1) {
        if (clearWalk(nav.world, ax, az, nav.wpX[path[k]!]!, nav.wpZ[path[k]!]!)) far = k;
        else break;
      }
      out.push(path[far]!);
      ax = nav.wpX[path[far]!]!;
      az = nav.wpZ[path[far]!]!;
      i = far + 1;
    }
  });
  return out;
}
