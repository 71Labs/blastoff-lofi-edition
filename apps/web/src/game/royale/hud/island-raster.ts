/**
 * The island picture under the drop map, the full map and the minimap, baked by scripts/map/bake.mjs.
 *
 * Two sides, 2048 and 1024 px, as one srcset. Every map gives the same `sizes` (the screen's short
 * side), so all three pick the same side: one download and one decode, made while you pick your
 * landing spot, and the minimap is ready when you land.
 */
import { ISLAND_MAP } from "./island-map-manifest";

/** The full-size picture (the img's src, for browsers without srcset). */
export const ISLAND_MAP_SRC: string = ISLAND_MAP.files["2048"];

/** Both baked sides. */
export const ISLAND_MAP_SRCSET = `${ISLAND_MAP.files["1024"]} 1024w, ${ISLAND_MAP.files["2048"]} 2048w`;

/** How wide the whole-island maps draw it: they fit the screen's short side. */
export const ISLAND_MAP_SIZES = "100vmin";

/** The open sea at the picture's edge: the maps show it round the island and past the edge. */
export const ISLAND_OPEN_SEA: string = ISLAND_MAP.ocean;
