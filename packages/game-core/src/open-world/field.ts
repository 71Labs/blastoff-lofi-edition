/**
 * Open world: the heightfield. Integer millimetres; x runs
 * west -> east, z north -> south, y up. A field is `cellsX` x `cellsZ` square cells of
 * `cellMilli`, its corner vertex at (originXMilli, originZMilli). Heights and ground classes are
 * per vertex, row-major: index = iz * (cellsX + 1) + ix.
 *
 * heightAt is bilinear on the grid (floored), clamped to the edge outside it; slopeAt is the
 * cell's rise per run in permille.
 */
import { clampInt, floorDiv, lengthMilli } from "./imath";

export interface Field {
  cellMilli: number;
  cellsX: number;
  cellsZ: number;
  originXMilli: number;
  originZMilli: number;
  /** Terrain height per vertex (mm), (cellsX + 1) * (cellsZ + 1) of them. */
  heights: Int32Array;
  /** A ground class per vertex (the world's own codes: sand, grass, road...). */
  ground: Uint8Array;
}

/** A field, checked: whole positive sizes and arrays of the right length. */
export function createField(field: Field): Field {
  const { cellMilli, cellsX, cellsZ } = field;
  for (const [name, value] of [
    ["cellMilli", cellMilli],
    ["cellsX", cellsX],
    ["cellsZ", cellsZ],
  ] as const) {
    if (!Number.isInteger(value) || value <= 0) throw new RangeError(`open-world field: ${name} must be a positive integer`);
  }
  if (!Number.isInteger(field.originXMilli) || !Number.isInteger(field.originZMilli)) throw new RangeError("open-world field: the origin must be whole millimetres");
  const vertices = (cellsX + 1) * (cellsZ + 1);
  if (field.heights.length !== vertices) throw new RangeError(`open-world field: ${vertices} heights expected, got ${field.heights.length}`);
  if (field.ground.length !== vertices) throw new RangeError(`open-world field: ${vertices} ground codes expected, got ${field.ground.length}`);
  return field;
}

/** The field's extent on x and z (mm). */
export function fieldWidthMilli(f: Field): number {
  return f.cellsX * f.cellMilli;
}

export function fieldDepthMilli(f: Field): number {
  return f.cellsZ * f.cellMilli;
}

/** The vertex index of (ix, iz), clamped to the grid. */
export function vertexIndex(f: Field, ix: number, iz: number): number {
  return clampInt(iz, 0, f.cellsZ) * (f.cellsX + 1) + clampInt(ix, 0, f.cellsX);
}

/** The cell of a coordinate on one axis (clamped to the grid) and the offset inside it (0..cellMilli). */
function axisCell(v: number, origin: number, cells: number, cell: number): number {
  const local = clampInt(v - origin, 0, cells * cell);
  return Math.min(floorDiv(local, cell), cells - 1);
}

/** Terrain height (mm) at (x, z): bilinear on the grid, integer (floored). Clamped to the grid's edge outside it. */
export function heightAt(f: Field, x: number, z: number): number {
  const cell = f.cellMilli;
  const ix = axisCell(x, f.originXMilli, f.cellsX, cell);
  const iz = axisCell(z, f.originZMilli, f.cellsZ, cell);
  const fx = clampInt(x - f.originXMilli, 0, f.cellsX * cell) - ix * cell;
  const fz = clampInt(z - f.originZMilli, 0, f.cellsZ * cell) - iz * cell;
  const row = f.cellsX + 1;
  const i00 = iz * row + ix;
  const h00 = f.heights[i00]!;
  const h10 = f.heights[i00 + 1]!;
  const h01 = f.heights[i00 + row]!;
  const h11 = f.heights[i00 + row + 1]!;
  const top = h00 * (cell - fx) + h10 * fx;
  const bottom = h01 * (cell - fx) + h11 * fx;
  return floorDiv(top * (cell - fz) + bottom * fz, cell * cell);
}

/** Steepness of the cell under (x, z), as rise per run in permille (700 is about 35 degrees). */
export function slopeAt(f: Field, x: number, z: number): number {
  const cell = f.cellMilli;
  const ix = axisCell(x, f.originXMilli, f.cellsX, cell);
  const iz = axisCell(z, f.originZMilli, f.cellsZ, cell);
  const row = f.cellsX + 1;
  const i00 = iz * row + ix;
  const h00 = f.heights[i00]!;
  const h10 = f.heights[i00 + 1]!;
  const h01 = f.heights[i00 + row]!;
  const h11 = f.heights[i00 + row + 1]!;
  const sx = h10 - h00 + (h11 - h01);
  const sz = h01 - h00 + (h11 - h10);
  return floorDiv(lengthMilli(sx, sz) * 1000, 2 * cell);
}

/** Whether (x, z) is on the field (its edges included). */
export function inside(f: Field, x: number, z: number): boolean {
  return x >= f.originXMilli && x <= f.originXMilli + f.cellsX * f.cellMilli && z >= f.originZMilli && z <= f.originZMilli + f.cellsZ * f.cellMilli;
}

/** The ground class of the vertex nearest (x, z) (clamped to the grid). */
export function groundAt(f: Field, x: number, z: number): number {
  const half = floorDiv(f.cellMilli, 2);
  const ix = floorDiv(x - f.originXMilli + half, f.cellMilli);
  const iz = floorDiv(z - f.originZMilli + half, f.cellMilli);
  return f.ground[vertexIndex(f, ix, iz)]!;
}
