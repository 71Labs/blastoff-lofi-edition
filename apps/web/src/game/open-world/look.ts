import type { FinishLook } from "@/game/scene/finish";
import type { SceneLight } from "@/game/scene/light";

/** How the island is lit: the sun, the haze, the exposure and the sea's colours, all for the painted mountain morning. */

export interface WorldLook {
  /** Where the sun sits, radians: 0 straight down -z, positive toward -x; and how high. */
  sunAzimuth: number;
  sunElevation: number;
  sunColor: string;
  sunIntensity: number;
  /** Image-based light from the sky (scene.environmentIntensity), on tiers with reflections. */
  envIntensity: number;
  /** Exponential haze: the horizon's colour, and its density per metre (the tier sets it). */
  fogColor: string;
  fogDensity: number;
  exposure: number;
  water: { deep: string; shallow: string };
}

export const ISLAND_LOOK: Omit<WorldLook, "fogDensity"> = {
  sunAzimuth: 1.25,
  sunElevation: 0.4,
  sunColor: "#ffd49a",
  sunIntensity: 4.9,
  envIntensity: 0.6,
  fogColor: "#b9d6f7",
  exposure: 0.88,
  water: { deep: "#0f4c86", shallow: "#5fc3dc" },
};

/** The sun's direction (unit, pointing toward the sun). */
export function sunDirection(look: Pick<WorldLook, "sunAzimuth" | "sunElevation">): [number, number, number] {
  const e = look.sunElevation;
  return [-Math.sin(look.sunAzimuth) * Math.cos(e), Math.sin(e), -Math.cos(look.sunAzimuth) * Math.cos(e)];
}

/** The island's air and edges (scene/light.ts): haze over the hills, mist in the hollows, gold toward the sun. */
export const ISLAND_LIGHT: SceneLight = {
  toward: sunDirection(ISLAND_LOOK),
  haze: ISLAND_LOOK.fogColor,
  glow: "#ffdcae",
  mist: { color: "#d3e4f8", base: 2, density: 0.0042, falloff: 0.16 },
  edge: { color: "#cfe6ff", strength: 0.75 },
};

/** The picture's finish (scene/finish.ts). */
export const ISLAND_FINISH: FinishLook = {
  toward: ISLAND_LIGHT.toward,
  shafts: { color: "#ffc988", strength: 0.32 },
  bloom: { threshold: 1.7, strength: 0.17 },
  occlusion: { reach: 0.9, strength: 0.85 },
};
