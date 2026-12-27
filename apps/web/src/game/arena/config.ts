/**
 * Arena constants: asset URLs, scene colours by role, and what each quality tier turns
 * on. Data, a resolver and small helpers; no React.
 */
import type { QualityPreset, QualityTier } from "../contracts";
import type { Object3D } from "three";
import type { FinishSettings } from "../scene/finish";
import { graphicsEase } from "../session/graphics-budget";
import { SCENE_BACKGROUND } from "../world/palette";
import { asset } from "@/game/asset";

/* ------------------------------------------------------------------ assets */

/** Downloaded models (fuel_cell belongs to the Actors layer). */
export type LoadedModelId = "rocket_home" | "rocket_away" | "pad_deposit" | "fuel_spawner";

/** Built in code (props-art.ts). The ids are the layout's own hints (game-core), so some name what stood there first. */
export type BuiltModelId =
  /** A lantern where a fall lands. */
  | "recovery_beacon"
  | "flag_away"
  | "flag_home"
  /** A timber supply crate, a block of ice. */
  | "crate_navy"
  | "crate_snow"
  /** Ice crystals. */
  | "vent_fan"
  /** A campfire with a kettle on. */
  | "console"
  /** A low wall of snow blocks. */
  | "barrier_low"
  /** A cairn of prayer flags. */
  | "antenna"
  | "snowballs";

export type EnvModelId = LoadedModelId | BuiltModelId;

export const LOADED_MODELS = ["rocket_home", "rocket_away", "pad_deposit", "fuel_spawner"] as const satisfies readonly LoadedModelId[];

export function modelUrl(id: LoadedModelId): string {
  return asset(`/models/arena/${id}.glb`);
}

export type KitTextureId = "floor_panel" | "wall_panel" | "ramp_grip" | "hazard_stripe" | "edge_trim";

export const KIT_TEXTURES = [
  "floor_panel",
  "wall_panel",
  "ramp_grip",
  "hazard_stripe",
  "edge_trim",
] as const satisfies readonly KitTextureId[];

export function kitTextureUrl(id: KitTextureId): string {
  return asset(`/textures/arena/${id}.webp`);
}

/* ----------------------------------------------------------------- colours */

/**
 * Scene colours (sRGB hex; three converts them to linear), named by role: a clear morning in
 * the mountains. Snow floors, navy ironwork, sun-yellow warnings. Team colours come from
 * world/palette, so the scene and the DOM agree.
 */
export const ARENA_COLORS = {
  /** Clear colour behind everything, before the sky draws (the DOM's scene surface). */
  clear: SCENE_BACKGROUND,
  /** A warm low sun from the camera side, a blue sky over snow bounce, a cool fill and back light. */
  light: { sky: "#c9e0ff", ground: "#93b4ee", sun: "#ffd5a0", fill: "#9dc0ff", rim: "#d6ecff" },
  /** Vertex paint: timber railings with snow along the top, snow on the pillars' heads, icicles. */
  paint: { post: "#8a5230", rail: "#b06a3a", railLow: "#714425", snow: "#fbfdff", collar: "#f4f9ff", collarDark: "#cfe6fc", icicle: "#d9efff", icicleTip: "#8fcbf6" },
  /** Vertex tint the kit fades to far below the floor. */
  depthTint: "#8fb6ea",
  /**
   * Floor read (baked into the floor's vertex colours): each team's half leans toward its
   * team colour (world/palette TEAM_COLORS), and contact shade under railings, ramp walls and
   * props is blue, never grey.
   */
  floor: { occlusion: "#86a6da" },
  /** Pressed into the snow: a yeti's footprints along the halfway line (neither team's). Lane chevrons take their half's colour as a vertex tint. */
  decal: { foot: "#8fbcf2", footEdge: "#5f93dc", footLip: "#ffffff" },
  /** The glowing lip on the deck's open front, the one edge an agent can fall from. */
  lip: "#ffd23f",
  /** Spawner beams and halos: the fuel cells' mint, a touch greener so it never reads as ice. */
  fuelGlow: "#3ef0a0",
} as const;

/** What moves (the crews, the effects) goes in a group of this name: it stands on the floor, over the ice, so the mirror skips it, and its shadows are drawn afresh each frame. */
export const UNMIRRORED_GROUP = "arena-unmirrored";

/** Takes an object that never moves out of the every-frame work on where things are. */
export function standStill<T extends Object3D>(object: T): T {
  object.updateMatrix();
  object.matrixAutoUpdate = false;
  return object;
}

/* ------------------------------------------------------------------- tiers */

export interface ArenaSettings {
  tier: QualityTier;
  /** Largest kit/prop texture kept (the preset's textureSize). */
  maxTexture: number;
  /** Width of the painted mountain panorama (backdrop.ts). */
  panorama: number;
  anisotropy: number;
  /** Props use MeshLambertMaterial (cheap, baked look) instead of their MeshStandardMaterial. */
  lambertProps: boolean;
  shadows: boolean;
  shadowMapSize: number;
  decor: QualityPreset["decorDensity"];
  /** Idle glow pulses. Off on low to save uniforms work (and for reduced motion). */
  ambientMotion: boolean;
  /** Bumps and shine on the snow, ice and planks. */
  relief: boolean;
  /** The picture's finish (scene/finish.ts), or null: straight to the screen. */
  finish: FinishSettings | null;
  /** The ice mirrors the arena in a picture this share of the screen's size (0: just the sky). */
  mirror: number;
}

const TIER_EXTRAS: Record<
  QualityTier,
  Pick<ArenaSettings, "panorama" | "anisotropy" | "lambertProps" | "shadowMapSize" | "ambientMotion" | "relief" | "finish" | "mirror">
> = {
  low: { panorama: 1024, anisotropy: 1, lambertProps: true, shadowMapSize: 0, ambientMotion: false, relief: false, finish: null, mirror: 0 },
  medium: { panorama: 2048, anisotropy: 4, lambertProps: true, shadowMapSize: 1024, ambientMotion: true, relief: true, finish: { samples: 0, occlusion: true }, mirror: 0.3 },
  high: { panorama: 4096, anisotropy: 8, lambertProps: false, shadowMapSize: 2048, ambientMotion: true, relief: true, finish: { samples: 4, occlusion: true }, mirror: 0.5 },
};

/** Everything the arena needs to know about the quality preset, resolved once. */
export function arenaSettings(preset: QualityPreset): ArenaSettings {
  const extras = TIER_EXTRAS[preset.tier];
  return {
    tier: preset.tier,
    maxTexture: preset.textureSize,
    decor: preset.decorDensity,
    shadows: preset.shadows,
    ...extras,
    shadowMapSize: preset.shadows ? Math.max(1024, extras.shadowMapSize) : 0,
  };
}

/**
 * While frames run slow a battle gives these up a step at a time, what the eye misses least first,
 * and only then its resolution (session/graphics-budget.ts). A picture every so many frames.
 */
const EASE = [
  { mirrorEvery: 2, shadowEvery: 1 },
  { mirrorEvery: 4, shadowEvery: 1 },
  { mirrorEvery: 4, shadowEvery: 2 },
] as const;
export const EASE_STEPS = EASE.length - 1;
export const easeNow = (): (typeof EASE)[number] => EASE[Math.min(graphicsEase.level, EASE_STEPS)]!;
