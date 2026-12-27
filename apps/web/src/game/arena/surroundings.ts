/**
 * The world round the arena, as data: a frozen lake its floor and pillars stand in, and on the far
 * bank ice cliffs, a frozen waterfall, pines and the yetis' camp. Everything fades into the painted
 * mountains with distance (the shaders mix toward the backdrop's own colour at each pixel).
 *
 * Pure: no three.js, no React. Positions are world metres (see world/coords): the deck is on +X,
 * team 0's base on +Z. Portrait looks from +Z (so -Z shows above the arena) and landscape from -X
 * (so +X shows above the deck): the cliffs stand on those two far sides, and only low things on the
 * other two, where the wide cameras sit.
 */
import type { QualityTier } from "../contracts";
import type { ColumnSpec, WorldSlab } from "./kit";

/* ------------------------------------------------------------------- tiers */

export interface SurroundingsTier {
  /** Snow banked against what stands on the ice (a baked field, one more texture read). */
  banks: boolean;
  /** The pieces marked `extra`, and the soft glow on fires and lamps. */
  extras: boolean;
}

/** Every tier has the lake and its bank; the snow banks come in from medium, the extras on high. */
export function surroundingsTier(tier: QualityTier): SurroundingsTier {
  return { banks: tier !== "low", extras: tier === "high" };
}

/** Draw calls the surroundings add: the lake, the merged bank, the glow halos. */
export function surroundingsDrawCalls(tier: QualityTier): number {
  return surroundingsTier(tier).extras ? 3 : 2;
}

/* -------------------------------------------------------------------- lake */

/**
 * How the 3D world fades into the painting with distance beyond the arena footprint (m):
 * from `start` to `end`, on an ease-out curve of `power`, never below `floor` (a touch of
 * aerial haze even up close). The lake dissolves into the painting well inside the screen; the
 * bank stands out of the haze a good deal longer.
 */
export interface Fade {
  start: number;
  end: number;
  power: number;
  floor: number;
}

export const LAKE_FADE: Fade = { start: 8, end: 36, power: 1.5, floor: 0 };
export const BANK_FADE: Fade = { start: 6, end: 64, power: 1.2, floor: 0 };

/**
 * The lake reaches this far beyond the footprint: just past where it has become the
 * painting, so the pixels further out are drawn once (by the sky) instead of twice.
 */
export const LAKE_MARGIN = LAKE_FADE.end + 2;

/** The yard's foot is this far down in the ice. */
const HULL_DRAFT = 0.25;

export interface Rect2 {
  /** Centre and half extents on the ground plane (x, z). */
  cx: number;
  cz: number;
  hx: number;
  hz: number;
}

/**
 * Toward the key light (the low sun), unnormalised. ArenaLights points the sun along it, and the
 * lake lays the slabs' shadows on the ice along it.
 */
export const KEY_LIGHT_TOWARD = { x: -10, y: 12.5, z: 14 } as const;

export interface LakeLayout {
  /** The ice's height. */
  level: number;
  /** The whole arena footprint (the fade measures from its edge). */
  footprint: Rect2;
  /** Ground slabs that stand in the ice (snow banks against them). */
  hulls: Rect2[];
  /** Square columns standing in the ice: x, z, half size. */
  columns: [number, number, number][];
  /** Where each slab's shadow falls on the ice (a cheap stand-in for real shadows, every tier). */
  shades: Rect2[];
}

function rectOf(minX: number, maxX: number, minZ: number, maxZ: number): Rect2 {
  return { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, hx: (maxX - minX) / 2, hz: (maxZ - minZ) / 2 };
}

/** The lake for the kit's slabs and columns. */
export function lakeLayout(slabs: readonly WorldSlab[], columns: readonly ColumnSpec[]): LakeLayout {
  const ground = slabs.filter((s) => !s.upper);
  const hullBottom = Math.min(...ground.map((s) => s.hullBottom));
  const level = hullBottom + HULL_DRAFT;
  const footprint = rectOf(
    Math.min(...slabs.map((s) => s.minX)),
    Math.max(...slabs.map((s) => s.maxX)),
    Math.min(...slabs.map((s) => s.minZ)),
    Math.max(...slabs.map((s) => s.maxZ)),
  );
  // A point h above the ice throws its shadow h * (-L.xz / L.y) away along the ground.
  const k = { x: -KEY_LIGHT_TOWARD.x / KEY_LIGHT_TOWARD.y, z: -KEY_LIGHT_TOWARD.z / KEY_LIGHT_TOWARD.y };
  const shades = slabs.map((s) => {
    const low = Math.max(0, s.hullBottom - level);
    const high = Math.max(0, s.top - level);
    const xs = [s.minX + k.x * low, s.minX + k.x * high, s.maxX + k.x * low, s.maxX + k.x * high];
    const zs = [s.minZ + k.z * low, s.minZ + k.z * high, s.maxZ + k.z * low, s.maxZ + k.z * high];
    return rectOf(Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs));
  });
  return {
    level,
    footprint,
    hulls: ground.map((s) => rectOf(s.minX, s.maxX, s.minZ, s.maxZ)),
    columns: columns.filter((c) => c.bottom < level && c.top > level).map((c): [number, number, number] => [c.x, c.z, c.size / 2]),
    shades,
  };
}

/* ---------------------------------------------------------------- colours */

/** Clear blue ice under frost and drifted snow, and the bank's rock and ice (sRGB hex). */
export const SURROUNDINGS_COLORS = {
  lake: { deep: "#4c9be6", ice: "#8fcbf6", frost: "#c3e4fb", crack: "#f0f9ff", snow: "#f7fbff", snowShade: "#c4d8f7" },
  bank: {
    /** Rock faces by how they meet the light: lit, side, shade. */
    rock: ["#8fb4ea", "#5f87cf", "#3a57a6"],
    ice: ["#d9efff", "#9fd2fb", "#5fa4ec"],
    snow: "#fbfdff",
    snowShade: "#b9d3f6",
    ink: "#0b1230",
  },
} as const;

/* -------------------------------------------------------------------- bank */

export type BankKind = "cliff" | "fall" | "berg" | "pines" | "camp";

export interface BankItem {
  kind: BankKind;
  x: number;
  z: number;
  /** Turn about +Y, radians, on top of facing the arena. */
  yaw: number;
  /** Footprint width (across, as the arena sees it) and depth, and height above the ice, metres. */
  w: number;
  d: number;
  h: number;
  /** Picks shapes and small details. For a camp: which piece (scene/camp.ts), in CAMP_PIECES. */
  variant: number;
  /** Only on the high tier. */
  extra?: boolean;
}

/** What a "camp" item can be, by its variant. */
export const CAMP_PIECES = ["igloo", "tent-coral", "tent-blue", "campfire", "flag-cairn", "snow-yeti", "sledge-yellow", "log-seat", "tea-stall"] as const;
const PIECE_SIZE: Record<(typeof CAMP_PIECES)[number], number> = {
  igloo: 4.2,
  "tent-coral": 2.8,
  "tent-blue": 2.8,
  campfire: 1.5,
  "flag-cairn": 1.4,
  "snow-yeti": 1.2,
  "sledge-yellow": 2,
  "log-seat": 1.5,
  "tea-stall": 4,
};

const item = (kind: BankKind, x: number, z: number, w: number, d: number, h: number, variant: number, yaw = 0, extra = false): BankItem => ({ kind, x, z, yaw, w, d, h, variant, extra });
const camp = (piece: (typeof CAMP_PIECES)[number], x: number, z: number, yaw = 0, extra = false): BankItem => item("camp", x, z, PIECE_SIZE[piece], PIECE_SIZE[piece], 3, CAMP_PIECES.indexOf(piece), yaw, extra);

/** The bank, placed by hand for the two wide shots and the view from the floor. */
export const BANK: readonly BankItem[] = [
  // Landscape's far side (+X, above the deck on screen): a wall of cliffs with the fall in it.
  item("cliff", 27, -25, 11, 8, 12, 0),
  item("cliff", 27.5, -14.5, 9, 7, 15, 1),
  item("fall", 25.2, -6.6, 6.5, 4, 12.5, 0),
  item("cliff", 27.5, 1.6, 9.5, 7, 14, 2),
  item("cliff", 27, 12, 10.5, 8, 10.5, 3),
  item("cliff", 27, 23.5, 11, 8, 13.5, 4),
  item("pines", 19.5, -17, 4.6, 4, 7, 0),
  item("pines", 20, 5, 4, 3.4, 6, 1),
  item("pines", 19.5, 21, 5, 4.2, 7, 2),
  camp("igloo", 18.6, 12.6),
  camp("campfire", 16, 9.4),
  camp("log-seat", 16.6, 7.6, 0.6),
  camp("tent-coral", 19.4, 8.6, 0.2),
  camp("snow-yeti", 16.4, 15.8, 0.2),
  camp("flag-cairn", 17, -9.6),
  item("berg", 16.8, -13.2, 2.6, 2.2, 2.4, 1),
  // Portrait's far side (-Z, above the arena on screen; the left edge in landscape).
  item("cliff", -17, -35, 11, 8, 12, 5),
  item("cliff", -6.8, -36, 10, 7.5, 15.5, 6),
  item("fall", 1.4, -34.4, 6, 4, 12, 1),
  item("cliff", 9.4, -36, 10, 7.5, 13.5, 7),
  item("cliff", 19.5, -35, 11, 8, 11, 8),
  item("pines", -13, -27, 4.6, 4, 7, 3),
  item("pines", 11.6, -27.6, 4.4, 3.8, 6.5, 4),
  camp("tent-blue", -6.4, -27.4, -0.2),
  camp("campfire", -3.6, -25.4),
  camp("tea-stall", 5.6, -28),
  item("berg", -9.6, -24.6, 2.4, 2, 2, 2),
  // The near sides stay low: ice breaking through, pines and cairns.
  item("berg", -17, -13, 3.4, 2.6, 2.6, 3),
  item("berg", -18, 9.5, 2.8, 2.4, 2.1, 4),
  item("berg", 4, 25.6, 3, 2.4, 2, 5),
  item("pines", -21, -2, 4.4, 3.8, 5, 5),
  item("pines", -9, 27, 4, 3.6, 5, 6),
  camp("igloo", -20.5, 17, 0.2),
  camp("flag-cairn", -15.8, 13.8),
  camp("sledge-yellow", -15.6, -7, 1.2),
  item("cliff", -46, -24, 14, 9, 13, 9, 0, true),
  item("cliff", -47, 6, 13, 9, 15, 10, 0, true),
  item("cliff", -18, 48, 14, 9, 13, 11, 0, true),
  item("cliff", 8, 49, 13, 9, 14.5, 12, 0, true),
];

export function bankFor(tier: SurroundingsTier): BankItem[] {
  return BANK.filter((m) => tier.extras || !m.extra);
}

/* -------------------------------------------------------------- snow banks */

/** Distances in the contact field are stored up to this many metres (then it's open ice). */
export const CONTACT_RANGE = 8;

export interface ContactField {
  /** Texels per side; the field covers a square of 2 * half metres centred on (cx, cz). */
  size: number;
  half: number;
  cx: number;
  cz: number;
  /** One byte per texel: distance to the nearest piece of the bank / CONTACT_RANGE. */
  data: Uint8Array;
}

/** The distance from each bit of ice to the nearest piece of the bank, baked once: snow drifts up against them. */
export function contactField(items: readonly BankItem[], footprint: Rect2, size = 128, half = 56): ContactField {
  const data = new Uint8Array(size * size);
  for (let j = 0; j < size; j += 1) {
    const pz = footprint.cz - half + ((j + 0.5) * 2 * half) / size;
    for (let i = 0; i < size; i += 1) {
      const px = footprint.cx - half + ((i + 0.5) * 2 * half) / size;
      let d = CONTACT_RANGE;
      for (const it of items) d = Math.min(d, Math.hypot(px - it.x, pz - it.z) - (it.w + it.d) * 0.25);
      data[j * size + i] = Math.round(Math.min(1, Math.max(0, d / CONTACT_RANGE)) * 255);
    }
  }
  return { size, half, cx: footprint.cx, cz: footprint.cz, data };
}
