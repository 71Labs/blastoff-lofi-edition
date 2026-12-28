/**
 * The Royale's small props built from primitives: the ammo crates on the floor and a spent case.
 * (The guns themselves are modelled in Blender: scripts/guns, scene/gun-kit.ts.)
 */
import { BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry } from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export type AmmoBoxKind = "light" | "medium" | "shells" | "heavy";
export const AMMO_BOX_KINDS: readonly AmmoBoxKind[] = ["light", "medium", "shells", "heavy"];

/* ----------------------------------------------------------------- palette */

/** Light neutral tones, dark bands and an ice-blue accent. */
const GUN_PALETTE = {
  shell: "#f3eee6",
  panel: "#cdd5de",
  dark: "#3b404c",
  metal: "#8f97a2",
  accent: "#8fd6ff",
  lens: "#2f6f96",
  brass: "#d9a441",
} as const;
type Tone = keyof typeof GUN_PALETTE;

const toneCache = new Map<Tone, Color>();
function tone(name: Tone): Color {
  let color = toneCache.get(name);
  if (!color) {
    color = new Color(GUN_PALETTE[name]);
    toneCache.set(name, color);
  }
  return color;
}

/* ------------------------------------------------------------------ pieces */

type Axis = "x" | "y" | "z";

/** Keeps only position and normal, adds a flat vertex colour, so every piece merges with every other. */
function paint(geometry: BufferGeometry, color: Color | string): BufferGeometry {
  const c = typeof color === "string" ? new Color(color) : color;
  for (const name of Object.keys(geometry.attributes)) if (name !== "position" && name !== "normal") geometry.deleteAttribute(name);
  const count = geometry.getAttribute("position").count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  return geometry;
}

interface Place {
  /** Rotation about x (radians), applied about the piece's own centre before it's moved. */
  tilt?: number;
  /** Rotation about y (radians). */
  turn?: number;
}

/** A rounded box (toy bevel) of size w × h × d centred at (x, y, z). */
function box(w: number, h: number, d: number, x: number, y: number, z: number, color: Tone | Color, place: Place = {}): BufferGeometry {
  const geometry = new RoundedBoxGeometry(w, h, d, 1, Math.min(w, h, d) * 0.28);
  return finish(geometry, x, y, z, color, place);
}

/** A sharp box (far copies and small details). */
function block(w: number, h: number, d: number, x: number, y: number, z: number, color: Tone | Color, place: Place = {}): BufferGeometry {
  return finish(new BoxGeometry(w, h, d), x, y, z, color, place);
}

/** A cylinder along `axis`, radius `rFront` at its +axis end and `rBack` at its -axis end, centred at (x, y, z). */
function tube(rFront: number, rBack: number, length: number, x: number, y: number, z: number, color: Tone | Color, axis: Axis = "z", sides = 10, place: Place = {}): BufferGeometry {
  const geometry = new CylinderGeometry(rFront, rBack, length, sides, 1);
  if (axis === "z") geometry.rotateX(Math.PI / 2);
  else if (axis === "x") geometry.rotateZ(-Math.PI / 2);
  return finish(geometry, x, y, z, color, place);
}

function finish(source: BufferGeometry, x: number, y: number, z: number, color: Tone | Color, place: Place): BufferGeometry {
  // Rounded boxes come unindexed, boxes and cylinders indexed: every piece goes unindexed so
  // they all merge (merge() indexes the result again).
  const geometry = source.index ? source.toNonIndexed() : source;
  if (geometry !== source) source.dispose();
  if (place.tilt) geometry.rotateX(place.tilt);
  if (place.turn) geometry.rotateY(place.turn);
  geometry.translate(x, y, z);
  return paint(geometry, typeof color === "string" ? tone(color) : color);
}

/** Merges pieces into one geometry (normals kept, bounds computed), disposing the pieces. */
function merge(pieces: BufferGeometry[]): BufferGeometry {
  const joined = mergeGeometries(pieces, false);
  if (!joined) throw new Error("gun-models: pieces don't merge");
  for (const piece of pieces) piece.dispose();
  // Shared corners welded (normals and colours kept apart where they differ): indexed again.
  const merged = mergeVertices(joined);
  joined.dispose();
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/* --------------------------------------------------------------- floor loot */

/** Each ammo kind's crate colour: yellow light rounds, teal rifle rounds, red shells, slate sniper rounds. */
export const AMMO_BOX_COLORS: Readonly<Record<AmmoBoxKind, string>> = {
  light: "#ffd36b",
  medium: "#7fd8c4",
  shells: "#ff7a68",
  heavy: "#8e9bb2",
};

/**
 * Floor loot: an ammo crate (about 0.3 m wide, its base at y = 0), banded and latched, with a few
 * of its rounds standing on the lid (sized by kind: short light rounds, long sniper rounds, fat
 * shells).
 */
export function buildAmmoBox(kind: AmmoBoxKind): BufferGeometry {
  const crate = new Color(AMMO_BOX_COLORS[kind]);
  const pieces: BufferGeometry[] = [];
  pieces.push(box(0.28, 0.13, 0.18, 0, 0.065, 0, crate));
  pieces.push(block(0.286, 0.022, 0.186, 0, 0.118, 0, "dark"));
  pieces.push(block(0.04, 0.05, 0.012, 0, 0.09, 0.092, "metal"));
  pieces.push(block(0.12, 0.016, 0.03, 0, 0.138, 0, "dark"));
  const round = { light: [0.008, 0.03], medium: [0.008, 0.045], shells: [0.013, 0.04], heavy: [0.01, 0.065] }[kind];
  const [r, h] = round as [number, number];
  for (let i = 0; i < 3; i += 1) {
    const x = -0.075 + i * 0.075;
    const casing = kind === "shells" ? "accent" : "brass";
    pieces.push(tube(r, r, h, x, 0.13 + h / 2, -0.045, casing, "y", 8));
    if (kind !== "shells") pieces.push(tube(r * 0.25, r, h * 0.35, x, 0.13 + h + h * 0.175, -0.045, "metal", "y", 8));
    else pieces.push(tube(r * 1.05, r * 1.05, h * 0.22, x, 0.13 + h * 0.11, -0.045, "brass", "y", 8));
  }
  return merge(pieces);
}

/** A spent casing, about 3 cm long along y, brass. */
export function buildCasing(): BufferGeometry {
  return merge([tube(0.006, 0.0062, 0.03, 0, 0, 0, "brass", "y", 6)]);
}
