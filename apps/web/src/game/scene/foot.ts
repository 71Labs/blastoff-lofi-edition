/** A yeti's footprint, the game's mark: on the flags, and pressed into the arena's snow. Polygons in a 1 m tall box about the origin, toes up. */
type Point = readonly [number, number];

const SOLE: readonly Point[] = [
  [0, -0.5], [0.14, -0.47], [0.2, -0.36], [0.19, -0.2], [0.2, -0.05], [0.27, 0.08], [0.28, 0.2], [0.18, 0.27],
  [0, 0.29], [-0.18, 0.27], [-0.28, 0.2], [-0.27, 0.08], [-0.2, -0.05], [-0.19, -0.2], [-0.2, -0.36], [-0.14, -0.47],
];
const TOES: readonly (readonly [x: number, y: number, r: number])[] = [
  [-0.28, 0.35, 0.09],
  [-0.1, 0.42, 0.1],
  [0.1, 0.42, 0.095],
  [0.27, 0.34, 0.08],
];

export const FOOT: readonly (readonly Point[])[] = [
  SOLE,
  ...TOES.map(([x, y, r]) => Array.from({ length: 9 }, (_, i): Point => [x + Math.cos((i / 9) * Math.PI * 2) * r, y + Math.sin((i / 9) * Math.PI * 2) * r])),
];
