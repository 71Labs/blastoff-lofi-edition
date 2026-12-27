/**
 * The open world's terrain as chunks with levels of detail (no React, no three).
 *
 * The campaign field (open-world/field.ts: a grid of heights in mm) is cut into square chunks of
 * CHUNK_CELLS cells (64 m on chapter 1's 2 m grid). A chunk is only its box and its skirts' depths:
 * the shape is one of LOD_COUNT flat patches every chunk shares (buildPatch), sampling every 1, 2,
 * 4 or 8 cells (2, 4, 8, 16 m), which OpenTerrain.tsx's vertex shader lifts to the field's heights
 * from a texture. Nothing is built or kept per chunk per level, so the ground costs a few KB and
 * no loading time. Each patch hangs a skirt from its four edges: a strip straight down, deep enough
 * to hide the crack where a neighbour at another level meets it (its depth is the most either level
 * strays from the true heights along the edge, plus a margin). A chunk wholly under the water by
 * more than DROP_UNDER_MILLI is left out: the sea covers it.
 *
 * TerrainLods picks each chunk's level from the camera's distance to its box, with hysteresis so
 * a chunk at a threshold doesn't flicker between two levels.
 */

/** Cells per chunk side. */
export const CHUNK_CELLS = 32;
/** Levels of detail: every 1, 2, 4, 8 cells. */
export const LOD_COUNT = 4;
/** A chunk whose highest point is this far under the water is left out (mm). */
const DROP_UNDER_MILLI = 1000;
/** Added to every skirt's depth (m). */
const SKIRT_MARGIN = 0.5;

/** The parts of a campaign field the chunks read (open-world/field.ts Field). */
export interface FieldGrid {
  cellMilli: number;
  cellsX: number;
  cellsZ: number;
  originXMilli: number;
  originZMilli: number;
  heights: Int32Array;
}

/** A level's flat grid, shared by every chunk: OpenTerrain.tsx lifts it to the heights. */
export interface Patch {
  lod: number;
  /** Per vertex: its cell across the chunk, 1 on the skirt's hem (0 on the ground), its cell down the chunk. */
  positions: Float32Array;
  indices: Uint16Array;
  /** Vertices on one side of the grid (n + 1). */
  side: number;
}

export interface TerrainChunk {
  /** Chunk column and row. */
  cx: number;
  cz: number;
  /** Its box (world metres). */
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  /** How far each level's skirt hangs below the edge (m). */
  skirts: readonly number[];
}

/** Cells between samples at a level. */
const lodStep = (lod: number): number => 1 << lod;

/** Vertices on one side of a chunk's grid at a level. */
export const lodSide = (lod: number): number => CHUNK_CELLS / lodStep(lod) + 1;

/** A chunk level's vertex count: its grid plus its skirt. */
export function lodVertexCount(lod: number): number {
  const side = lodSide(lod);
  return side * side + 4 * side;
}

/** A chunk level's triangles: two per grid cell, two per skirt segment. */
export function lodTriangleCount(lod: number): number {
  const n = lodSide(lod) - 1;
  return 2 * n * n + 8 * n;
}

export function chunkCounts(f: Pick<FieldGrid, "cellsX" | "cellsZ">): { x: number; z: number } {
  return { x: Math.ceil(f.cellsX / CHUNK_CELLS), z: Math.ceil(f.cellsZ / CHUNK_CELLS) };
}

const clampI = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function heightOf(f: FieldGrid, ix: number, iz: number): number {
  return f.heights[clampI(iz, 0, f.cellsZ) * (f.cellsX + 1) + clampI(ix, 0, f.cellsX)]!;
}

/**
 * The most the level strays from the true heights along the chunk's four edges (m): between two
 * of its samples the edge is a straight line, and the field's vertices in between sit off it.
 */
export function edgeDeviation(f: FieldGrid, cx: number, cz: number, lod: number): number {
  const step = lodStep(lod);
  if (step === 1) return 0;
  const x0 = cx * CHUNK_CELLS;
  const z0 = cz * CHUNK_CELLS;
  let worst = 0;
  const along = (fixed: number, horizontal: boolean): void => {
    for (let a = 0; a < CHUNK_CELLS; a += step) {
      const at = (k: number): number => (horizontal ? heightOf(f, x0 + k, fixed) : heightOf(f, fixed, z0 + k));
      const ha = at(a);
      const hb = at(a + step);
      for (let k = 1; k < step; k += 1) {
        const line = ha + ((hb - ha) * k) / step;
        worst = Math.max(worst, Math.abs(at(a + k) - line));
      }
    }
  };
  along(z0, true);
  along(z0 + CHUNK_CELLS, true);
  along(x0, false);
  along(x0 + CHUNK_CELLS, false);
  return worst / 1000;
}

/** The chunk's highest and lowest field heights (mm). */
function chunkRange(f: FieldGrid, cx: number, cz: number): { lo: number; hi: number } {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (let iz = cz * CHUNK_CELLS; iz <= (cz + 1) * CHUNK_CELLS; iz += 1) {
    for (let ix = cx * CHUNK_CELLS; ix <= (cx + 1) * CHUNK_CELLS; ix += 1) {
      const h = heightOf(f, ix, iz);
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
  }
  return { lo, hi };
}

/** One level's patch: the grid's (n + 1)² vertices, then the skirt's 4(n + 1). */
export function buildPatch(lod: number): Patch {
  const step = lodStep(lod);
  const side = lodSide(lod);
  const n = side - 1;
  const positions = new Float32Array(lodVertexCount(lod) * 3);
  const indices = new Uint16Array(lodTriangleCount(lod) * 3);
  let at = 0;
  const face = (a: number, b: number, c: number): void => {
    indices[at] = a;
    indices[at + 1] = b;
    indices[at + 2] = c;
    at += 3;
  };
  for (let j = 0; j < side; j += 1) {
    for (let i = 0; i < side; i += 1) {
      const v = (j * side + i) * 3;
      positions[v] = i * step;
      positions[v + 2] = j * step;
    }
  }
  // Grid: (a, b, c) with b one row south of a and c one column east turns up (+y) to the camera.
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const a = j * side + i;
      face(a, a + side, a + 1);
      face(a + 1, a + side, a + side + 1);
    }
  }
  // Skirts: each edge's vertices again, on the hem, the strip between facing outward.
  const edges: { at: (k: number) => number; out: [number, number] }[] = [
    { at: (k) => k, out: [0, -1] },
    { at: (k) => n * side + k, out: [0, 1] },
    { at: (k) => k * side, out: [-1, 0] },
    { at: (k) => k * side + n, out: [1, 0] },
  ];
  let next = side * side;
  for (const edge of edges) {
    const first = next;
    for (let k = 0; k < side; k += 1) {
      const v = edge.at(k) * 3;
      positions[next * 3] = positions[v]!;
      positions[next * 3 + 1] = 1;
      positions[next * 3 + 2] = positions[v + 2]!;
      next += 1;
    }
    for (let k = 0; k < n; k += 1) {
      const p = edge.at(k);
      const q = edge.at(k + 1);
      const pb = first + k;
      const qb = first + k + 1;
      // (p, pb, q) faces (-ez, 0, ex) for the edge direction e = q - p; flip it if that's inward.
      const ex = positions[q * 3]! - positions[p * 3]!;
      const ez = positions[q * 3 + 2]! - positions[p * 3 + 2]!;
      if (-ez * edge.out[0] + ex * edge.out[1] > 0) {
        face(p, pb, q);
        face(q, pb, qb);
      } else {
        face(p, q, pb);
        face(q, qb, pb);
      }
    }
  }
  return { lod, positions, indices, side };
}

/** Every chunk that shows over the water: its box and each level's skirt. */
export function buildTerrainChunks(f: FieldGrid, waterMilli: number): TerrainChunk[] {
  const counts = chunkCounts(f);
  const chunks: TerrainChunk[] = [];
  const cell = f.cellMilli / 1000;
  for (let cz = 0; cz < counts.z; cz += 1) {
    for (let cx = 0; cx < counts.x; cx += 1) {
      const { lo, hi } = chunkRange(f, cx, cz);
      if (hi < waterMilli - DROP_UNDER_MILLI) continue;
      const deviations = Array.from({ length: LOD_COUNT }, (_, lod) => edgeDeviation(f, cx, cz, lod));
      const worst = Math.max(...deviations);
      const skirts = deviations.map((dev) => dev + worst + SKIRT_MARGIN);
      const minX = f.originXMilli / 1000 + cx * CHUNK_CELLS * cell;
      const minZ = f.originZMilli / 1000 + cz * CHUNK_CELLS * cell;
      chunks.push({
        cx,
        cz,
        minX,
        maxX: minX + CHUNK_CELLS * cell,
        minY: lo / 1000 - Math.max(...skirts),
        maxY: hi / 1000,
        minZ,
        maxZ: minZ + CHUNK_CELLS * cell,
        skirts,
      });
    }
  }
  return chunks;
}

/* ------------------------------------------------------------------ level picking */

/**
 * The level for a distance (m), starting from the level shown now (-1 for none): `thresholds[k]`
 * is where level k gives way to k + 1. A chunk moves to a coarser level only once it's
 * `hysteresis` (a fraction) past the threshold, and back only once it's that far inside it.
 */
export function pickLod(current: number, distance: number, thresholds: readonly number[], hysteresis: number): number {
  if (current < 0) {
    let level = 0;
    while (level < thresholds.length && distance >= thresholds[level]!) level += 1;
    return level;
  }
  let level = current;
  while (level < thresholds.length && distance >= thresholds[level]! * (1 + hysteresis)) level += 1;
  while (level > 0 && distance < thresholds[level - 1]! * (1 - hysteresis)) level -= 1;
  return level;
}

/** Distance (m) from a point to an axis-aligned box (0 inside it). */
export function boxDistance(x: number, y: number, z: number, b: Pick<TerrainChunk, "minX" | "maxX" | "minY" | "maxY" | "minZ" | "maxZ">): number {
  const dx = Math.max(b.minX - x, 0, x - b.maxX);
  const dy = Math.max(b.minY - y, 0, y - b.maxY);
  const dz = Math.max(b.minZ - z, 0, z - b.maxZ);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Moving less than this (m) changes no level. */
const LOD_STILL = 0.5;

/** Each chunk's level, kept from frame to frame; `update` reports only the ones that change. */
export class TerrainLods {
  readonly levels: Int8Array;
  /** Where the levels were last picked from: they hold until you've moved a little. */
  private x = Number.POSITIVE_INFINITY;
  private y = 0;
  private z = 0;

  constructor(
    private readonly boxes: readonly Pick<TerrainChunk, "minX" | "maxX" | "minY" | "maxY" | "minZ" | "maxZ">[],
    public thresholds: readonly number[],
    public hysteresis: number,
  ) {
    this.levels = new Int8Array(boxes.length).fill(-1);
  }

  update(x: number, y: number, z: number, changed: (chunk: number, lod: number) => void): void {
    if (Math.abs(x - this.x) < LOD_STILL && Math.abs(y - this.y) < LOD_STILL && Math.abs(z - this.z) < LOD_STILL) return;
    this.x = x;
    this.y = y;
    this.z = z;
    for (let i = 0; i < this.boxes.length; i += 1) {
      const level = pickLod(this.levels[i]!, boxDistance(x, y, z, this.boxes[i]!), this.thresholds, this.hysteresis);
      if (level === this.levels[i]) continue;
      this.levels[i] = level;
      changed(i, level);
    }
  }
}
