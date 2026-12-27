/**
 * Effect colours. Team and fuel colours come from world/palette (they mirror the CSS team
 * tokens); the rest are effect-only roles.
 */
import type { CommandKind } from "../contracts";
import { FUEL_COLOR, TEAM_COLORS } from "../world/palette";

export const COMMAND_COLORS: Record<CommandKind, string> = {
  rush: "#ff6b5b",
  regroup: "#63e2ad",
  defend: "#7cc4ff",
};

export const VFX_COLORS = {
  fuel: FUEL_COLOR,
  spark: "#eaf5ff",
  flash: "#ffffff",
  star: "#ffd23f",
  dust: "#dbe8fa",
  smoke: "#d3deef",
  flame: "#ff9a3d",
  flameCore: "#fff4ea",
  /** Matches --color-status-warning: overtime. */
  warning: "#ffc552",
  /** Abilities: Freeze's ice, Magnet's field, Fly's jet. */
  ice: "#9be8ff",
  iceCore: "#f0fcff",
  magnet: "#63fffc",
  jet: "#ffb04a",
} as const;

export const CONFETTI_COLORS: readonly string[] = [TEAM_COLORS[0], TEAM_COLORS[1], FUEL_COLOR, "#ffffff", "#ffd23f", "#a9d4ff"];
