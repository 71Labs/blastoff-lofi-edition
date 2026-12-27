/**
 * What each quality tier draws in the open world (chapter 1's ~1 x 1 km island). Pure data.
 *
 * Budgets (worst case on the flythrough, ?bench=flythrough): low 70 draw calls / 350k
 * triangles, medium 110 / 800k, high 160 / 1.5M. The terrain, the structures and the greybox
 * cost a fixed handful of calls; what the tiers trade is how far each level of detail reaches,
 * how many plants grow and how far they draw, and the sun's shadows.
 *
 * Low is the phone tier (device.ts openTier: "auto" on a phone): blob shadows, a thicker haze
 * (about half of what's 450 m away is hidden, the plan's 450 m fog; buildings stop there), the
 * drawing buffer capped at 0.8 M pixels, the foes past 30 m posed every other frame, half the
 * sparks and half the sound voices.
 */
import type { QualityPreset, QualityTier } from "@/game/contracts";
import { GAMEPLAY_PIXEL_BUDGET, HIGH_PIXEL_BUDGET, graphicsEase } from "@/game/session/graphics-budget";
import type { CullRange } from "@/game/scene/culled-instances";
import type { FinishExtras, FinishSettings } from "@/game/scene/finish";
import type { PlantKind } from "./foliage-scatter";

export interface OpenSettings {
  tier: QualityTier;
  /** Terrain: where each level gives way to the next (m from the camera to a chunk's box), and the hysteresis. */
  terrainLod: readonly [number, number, number];
  terrainHysteresis: number;
  /** Plants kept, per kind (permille of the scatter). */
  plantKeep: Record<PlantKind, number>;
  cull: {
    /** Pines and firs (full model, then the far copy), bushes (one level). */
    tree: CullRange;
    bush: CullRange;
    /** Buildings, small props, and the landmarks seen across the island (the rocket, gantry, towers, tanks). */
    structure: CullRange;
    prop: CullRange;
    landmark: CullRange;
  };
  /**
   * The dressing (dressing.ts): how far its small things (cones, flowers, stains), its mid-sized
   * ones (parasols, tables, racks) and its tall ones (lamps, towers, string lights) draw, and the
   * share of the small ones kept (permille).
   */
  dressing: { small: CullRange; mid: CullRange; tall: CullRange; keepSmall: number };
  /** The structure models' atlas (px for the biggest tile) and whether it keeps normal maps. */
  modelTexture: 256 | 512 | 1024;
  modelNormals: boolean;
  shadows: boolean;
  shadowMapSize: number;
  /** The picture's finish (scene/finish.ts), or null: drawn straight to the screen. */
  finish: FinishSettings | null;
  /** The sea's mirror (scene/mirror.ts): its size as a share of the screen's, 0 for just the sky in it. */
  mirror: number;
  /** Wind in the plants and the sea's drift. */
  ambientMotion: boolean;
  envIntensity: number;
  /** Whether surfaces reflect the sky (image-based light, several texture reads a pixel); without it the open sky's fill light stands in. */
  reflections: boolean;
  /** The painted mountains' width (px). */
  panorama: number;
  /** The haze (FogExp2 density, 1/m). */
  fogDensity: number;
  /** The drawing buffer: at most this many pixels (the frame budget lowers it further when frames run slow) and this pixel ratio. */
  pixelBudget: number;
  maxDpr: number;
  /** Foes past this far (m) are posed every other frame (0: every frame). */
  animLodDistance: number;
  /** The share of each burst of sparks kept (and of the effect pools in use). */
  particles: number;
  /** The share of each sound group's voice cap. */
  voices: number;
}

/** Medium and high: thin enough that the rocket on the headland reads from across the island (~900 m). */
const FOG = 0.0011;
/** Low: half of what's 450 m away is hidden (exp(-(450 d)^2) = 0.5). */
export const LOW_FOG = Math.sqrt(Math.LN2) / 450;

const r = (lodDistance: number, drawDistance: number, margin = 1): CullRange => ({ lodDistance, drawDistance, margin });

/**
 * What the view gives up, step by step, while frames run slow, and takes back when they don't:
 * what the eye misses least first, the picture's sharpness only after all of it (FrameBudget).
 * `mirror`: the sea's mirror is drawn every so many frames. `shadow`: the same for the shadows of
 * what moves. `occlusion` and `samples`: whether the finish draws them (scene/finish.ts
 * FinishExtras; the light shafts always stay, they colour the whole picture).
 */
export const EASED: readonly ({ mirror: number; shadow: number } & FinishExtras)[] = [
  { mirror: 2, shadow: 1, occlusion: true, samples: true },
  { mirror: 4, shadow: 2, occlusion: true, samples: true },
  { mirror: 6, shadow: 2, occlusion: true, samples: false },
  { mirror: 8, shadow: 3, occlusion: false, samples: false },
];

const TIERS: Record<QualityTier, Omit<OpenSettings, "tier">> = {
  low: {
    terrainLod: [50, 120, 260],
    terrainHysteresis: 0.1,
    plantKeep: { pine: 550, fir: 450, bush: 200 },
    cull: { tree: r(22, 200), bush: r(0, 40), structure: r(28, 450), prop: r(12, 80), landmark: r(140, 1600) },
    dressing: { small: r(0, 32), mid: r(0, 80), tall: r(0, 220), keepSmall: 550 },
    modelTexture: 256,
    modelNormals: false,
    shadows: false,
    shadowMapSize: 0,
    finish: null,
    mirror: 0,
    ambientMotion: false,
    envIntensity: 0.5,
    reflections: false,
    panorama: 1024,
    fogDensity: LOW_FOG,
    pixelBudget: 800_000,
    maxDpr: 1.5,
    animLodDistance: 30,
    particles: 0.5,
    voices: 0.5,
  },
  medium: {
    terrainLod: [90, 200, 420],
    terrainHysteresis: 0.1,
    plantKeep: { pine: 1000, fir: 900, bush: 600 },
    cull: { tree: r(36, 360), bush: r(0, 70), structure: r(45, 700), prop: r(18, 140), landmark: r(180, 1600) },
    dressing: { small: r(0, 55), mid: r(0, 140), tall: r(0, 420), keepSmall: 1000 },
    modelTexture: 1024,
    modelNormals: true,
    shadows: true,
    shadowMapSize: 1024,
    finish: { samples: 0, occlusion: true },
    mirror: 0.3,
    ambientMotion: true,
    envIntensity: 0.6,
    reflections: true,
    panorama: 2048,
    fogDensity: FOG,
    pixelBudget: GAMEPLAY_PIXEL_BUDGET,
    maxDpr: 1.5,
    animLodDistance: 0,
    particles: 1,
    voices: 1,
  },
  high: {
    terrainLod: [130, 280, 560],
    terrainHysteresis: 0.1,
    plantKeep: { pine: 1000, fir: 1000, bush: 1000 },
    // The margin keeps shadow casters just off-screen.
    cull: { tree: r(60, 520, 20), bush: r(0, 110, 4), structure: r(80, 1000, 20), prop: r(35, 230, 4), landmark: r(260, 1600, 20) },
    dressing: { small: r(0, 80), mid: r(0, 200), tall: r(0, 600), keepSmall: 1000 },
    modelTexture: 1024,
    modelNormals: true,
    shadows: true,
    shadowMapSize: 2048,
    finish: { samples: 4, occlusion: true },
    mirror: 0.5,
    ambientMotion: true,
    envIntensity: 0.7,
    reflections: true,
    panorama: 4096,
    fogDensity: FOG,
    pixelBudget: HIGH_PIXEL_BUDGET,
    maxDpr: 2,
    animLodDistance: 0,
    particles: 1,
    voices: 1,
  },
};

/** What this frame gives up (graphicsEase says how far). */
export const easedNow = (): (typeof EASED)[number] => EASED[Math.min(graphicsEase.level, EASED.length - 1)]!;

export function openSettings(preset: QualityPreset): OpenSettings {
  const tier = TIERS[preset.tier];
  return { tier: preset.tier, ...tier, shadows: preset.shadows && tier.shadows, maxDpr: Math.min(tier.maxDpr, preset.maxDpr) };
}
