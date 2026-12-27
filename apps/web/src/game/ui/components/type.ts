/**
 * Type recipes. Pair a recipe with a text size (e.g. `cx(DISPLAY_HEADING, "text-4xl")`),
 * so a recipe never sets the same property as the caller.
 */

/**
 * A title: the display face, heavy italic in natural case, balanced
 * wrapping. Add the weight yourself: font-bold (700) or font-extrabold (800).
 */
export const DISPLAY_HEADING = "font-display leading-none tracking-display text-balance italic";

/** Numbers in the display face: scores, timers, stat values. Fixed-width digits so nothing jitters. */
export const DISPLAY_NUMBER = "font-display leading-none font-bold tabular-nums";
