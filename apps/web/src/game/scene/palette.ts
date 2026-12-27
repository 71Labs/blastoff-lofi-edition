/** Plant colours (sRGB hex; three converts them to linear), base to tip. */
export const FOLIAGE_COLORS = {
  trunk: "#8a5a3c",
  needles: ["#17555f", "#3a9a8c"],
  /** Under the boughs, and the line round them. */
  shade: "#0f2f4a",
  ink: "#070b1c",
  snow: "#fbfdff",
  snowShade: "#b9d3f6",
  bush: ["#1d6268", "#3f9c8c"],
} as const;
