/** How the frozen lake is lit: a low morning sun over your shoulder, thin haze, and mist lying on the ice. */
import type { FinishLook } from "../scene/finish";
import type { SceneLight } from "../scene/light";
import { KEY_LIGHT_TOWARD } from "./surroundings";

const unit = (x: number, y: number, z: number): [number, number, number] => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
};

/** The key light (unit, toward it). Higher than the sun you see, so nobody's shadow runs the width of the floor. */
export const KEY_TOWARD = unit(KEY_LIGHT_TOWARD.x, KEY_LIGHT_TOWARD.y, KEY_LIGHT_TOWARD.z);

/** Where the sun hangs in the sky: the key light's side, low enough to see over the peaks. */
const across = Math.hypot(KEY_LIGHT_TOWARD.x, KEY_LIGHT_TOWARD.z);
export const SUN_TOWARD = unit((KEY_LIGHT_TOWARD.x / across) * 0.9, 0.4, (KEY_LIGHT_TOWARD.z / across) * 0.9);

/** The haze's density per metre (three's scene fog carries it to the materials). */
export const ARENA_HAZE = 0.0032;

export const ARENA_LIGHT: SceneLight = {
  toward: SUN_TOWARD,
  haze: "#8fc0f5",
  glow: "#ffdcae",
  mist: { color: "#c3defb", base: -4, density: 0.0045, falloff: 0.42 },
  edge: { color: "#cfe6ff", strength: 0.8 },
};

/** The film's exposure. (Low has no finish to add snap or glow, so it's exposed a little brighter.) */
export const ARENA_EXPOSURE = { low: 1.3, full: 1.08 } as const;

/** The picture's finish (scene/finish.ts). */
export const ARENA_FINISH: FinishLook = {
  toward: SUN_TOWARD,
  shafts: { color: "#ffd09a", strength: 0.26 },
  bloom: { threshold: 1.6, strength: 0.18 },
  occlusion: { reach: 0.7, strength: 0.85 },
};

/** The lights. Low has no shadows or occlusion to give things shape, so its sky does more of the work and its sun less. */
export const LIGHT_RIG = {
  low: { hemisphere: 1.35, sun: 3.6, fill: 0.4, rim: 0.6 },
  full: { hemisphere: 1.05, sun: 4.6, fill: 0.3, rim: 0.45 },
} as const;
