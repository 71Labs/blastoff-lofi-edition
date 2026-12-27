/**
 * The arena's small props, built in code: supply crates, ice blocks, crystals, the campfire, snow
 * walls, prayer-flag cairns, snowballs, lanterns and the team flags. Each stands on y = 0 at the
 * size placements.ts gives its id. Vertex colours, and aGlow (0..1) for what shines: one mesh and
 * one material draw them all, each lantern and fire with a brightness of its own.
 */
import { LAMP_GAIN } from "../scene/light";
import { BufferGeometry, Color, Float32BufferAttribute, Matrix4, MeshLambertMaterial, Shape, ShapeGeometry, Vector2 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { box, color, cylinder, mixHex, xf, type Paint } from "../scene/builder";
import { CAMP, SNOW, bar, blob, bx, cairn, col, ink, newKit, tube, type Kit } from "../scene/camp";
import { FOOT } from "../scene/foot";
import { TEAM_COLORS } from "../world/palette";
import type { BuiltModelId } from "./config";

const I = new Matrix4();
const WOOD = "#b06a3a";
const WOOD_DARK = "#714425";
const INK = "#0b1230";

/** Clear ice, by how a face meets the light. */
const ice: Paint = (_, n) => color(n.y > 0.6 ? "#e9f6ff" : n.x * 0.5 + n.z > 0.2 ? "#b4dcfd" : n.x * 0.5 + n.z > -0.5 ? "#7fbdf5" : "#5a9ae6");
const snow: Paint = (_, n) => mixHex("#b9d3f6", SNOW, 0.7 + n.y * 0.4);

function crate({ matte }: Kit): void {
  bx(matte, 0, 0.38, 0, 0.7, 0.72, 0.7, WOOD);
  for (const x of [-0.35, 0.35]) for (const z of [-0.35, 0.35]) bx(matte, x, 0.38, z, 0.1, 0.76, 0.1, WOOD_DARK);
  for (const y of [0.05, 0.72]) {
    for (const s of [-0.36, 0.36]) {
      bx(matte, 0, y, s, 0.7, 0.1, 0.07, WOOD_DARK);
      bx(matte, s, y, 0, 0.07, 0.1, 0.7, WOOD_DARK);
    }
  }
  for (const s of [-0.365, 0.365]) bar(matte, [-0.3, 0.1, s], [0.3, 0.66, s], 0.07, WOOD_DARK);
  blob(matte, 0, 0.76, 0, 0.42, 0.09, 0.42, snow, 1);
  ink(matte, box(), xf(I, { p: [0, 0.38, 0], s: [0.86, 0.82, 0.86] }), INK);
}

function iceBlock({ matte }: Kit): void {
  bx(matte, 0, 0.37, 0, 0.74, 0.74, 0.74, ice);
  // Streaks caught in it.
  for (const [x, y, h] of [[-0.18, 0.44, 0.34], [-0.08, 0.36, 0.2], [0.2, 0.3, 0.26]] as const) {
    bx(matte, x, y, 0.372, 0.035, h, 0.004, "#eef8ff", [0, 0, -0.5]);
    bx(matte, x, y, -0.372, 0.035, h, 0.004, "#cfe6fc", [0, 0, 0.5]);
    bx(matte, 0.372, y, x, 0.004, h, 0.035, "#eef8ff", [0.5, 0, 0]);
    bx(matte, -0.372, y, x, 0.004, h, 0.035, "#cfe6fc", [-0.5, 0, 0]);
  }
  blob(matte, 0.02, 0.75, 0, 0.4, 0.08, 0.38, snow, 1);
  ink(matte, box(), xf(I, { p: [0, 0.37, 0], s: [0.81, 0.81, 0.81] }), INK);
}

/** Blocks of cut snow, two high, chest-high to nobody: something to jump. */
function snowWall({ matte }: Kit): void {
  const block = (x: number, y: number, w: number, t: number): void => {
    bx(matte, x, y, 0, w, 0.29, 0.38, (_, n) => mixHex("#a9c8f3", SNOW, 0.62 + n.y * 0.4 + n.z * 0.25), [0, t, 0]);
    ink(matte, box(), xf(I, { p: [x, y, 0], r: [0, t, 0], s: [w + 0.06, 0.35, 0.44] }), INK);
  };
  for (let k = 0; k < 4; k += 1) block(-0.69 + k * 0.46, 0.15, 0.43, (k % 2 ? 1 : -1) * 0.04);
  for (let k = 0; k < 3; k += 1) block(-0.46 + k * 0.46, 0.45, 0.42, (k % 2 ? -1 : 1) * 0.05);
  blob(matte, 0, 0.62, 0, 0.62, 0.07, 0.17, snow, 1);
}

/** A lantern on a short post: a fall lands beside one, and it flares for whoever's down. */
function lantern({ matte, glow }: Kit): void {
  for (let k = 0; k < 6; k += 1) {
    const q = (k / 6) * Math.PI * 2;
    blob(matte, Math.cos(q) * 0.24, 0.07, Math.sin(q) * 0.24, 0.15, 0.12, 0.15, k % 2 ? "#76809f" : "#8b96b8", 0, [k, q, 0]);
  }
  col(matte, 0, 0, 0, 0.5, 0.075, 0.065, 6, WOOD);
  bx(matte, 0, 0.52, 0, 0.36, 0.06, 0.36, WOOD_DARK);
  for (const x of [-0.14, 0.14]) for (const z of [-0.14, 0.14]) bx(matte, x, 0.68, z, 0.04, 0.28, 0.04, WOOD_DARK);
  bx(glow, 0, 0.67, 0, 0.22, 0.25, 0.22, "#ffc648");
  matte.add(cylinder(4, 0.2), xf(I, { p: [0, 0.89, 0], r: [0, Math.PI / 4, 0], s: [0.31, 0.16, 0.31] }), WOOD_DARK);
  blob(matte, 0, 0.93, 0, 0.21, 0.08, 0.21, snow, 1);
  ink(matte, box(), xf(I, { p: [0, 0.69, 0], s: [0.44, 0.44, 0.44] }), INK);
}

/** A team's flag: a timber pole in a heap of snow, the cloth caught mid-wave, a yeti's foot on it. */
function flag({ matte }: Kit, cloth: string): void {
  blob(matte, -0.36, 0.02, 0, 0.32, 0.17, 0.3, snow, 1);
  tube(matte, [-0.36, 0, 0], [-0.36, 2, 0], 0.045, WOOD, 7);
  blob(matte, -0.36, 2.02, 0, 0.075, 0.075, 0.075, "#ffd23f", 1);
  const at = (u: number): [number, number] => [-0.33 + u * 0.86, Math.sin(u * 5.2) * 0.07 * (0.3 + u)];
  const dark = `#${color(cloth).clone().multiplyScalar(0.7).getHexString()}`;
  // One rippling ribbon, and the same again a little bigger and inside out for its ink line.
  const n = 14;
  const ribbon = (grow: number, half: number, paint: (rising: boolean) => string, flip: boolean): void => {
    const point = (k: number, y: number, side: number): [number, number, number] => {
      const [x, z] = at(k / n);
      return [x + (k === 0 ? -grow : k === n ? grow : 0), 1.58 + y * (0.36 + grow), z + side * half];
    };
    const face = (q: [number, number, number][], normal: [number, number, number], tone: string): void => {
      const c = color(tone);
      const order = flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
      matte.addRaw(q.flat(), q.flatMap(() => normal), q.flatMap(() => [c.r, c.g, c.b]), order);
    };
    for (let k = 0; k < n; k += 1) {
      const tone = paint(at((k + 1) / n)[1] > at(k / n)[1]);
      for (const s of [1, -1]) {
        const q = [point(k, -1, s), point(k + 1, -1, s), point(k + 1, 1, s), point(k, 1, s)];
        face(s > 0 ? q : q.reverse(), [0, 0, s], tone);
      }
      face([point(k, 1, 1), point(k + 1, 1, 1), point(k + 1, 1, -1), point(k, 1, -1)], [0, 1, 0], tone);
      face([point(k, -1, -1), point(k + 1, -1, -1), point(k + 1, -1, 1), point(k, -1, 1)], [0, -1, 0], tone);
    }
    face([point(n, -1, 1), point(n, -1, -1), point(n, 1, -1), point(n, 1, 1)], [1, 0, 0], paint(false));
  };
  ribbon(0, 0.015, (rising) => (rising ? cloth : dark), false);
  ribbon(0.035, 0.04, () => INK, true);
  // The foot on both faces, in pieces small enough to follow the cloth.
  for (const side of [1, -1]) {
    for (const poly of FOOT) {
      const shape = new ShapeGeometry(new Shape(poly.map(([x, y]) => new Vector2(x, y))));
      const pos = shape.getAttribute("position");
      const s = 0.52;
      const positions: number[] = [];
      for (let i = 0; i < pos.count; i += 1) {
        const x = pos.getX(i) * s * side;
        const u = (0.1 + x + 0.33) / 0.86;
        positions.push(0.1 + x, 1.58 + pos.getY(i) * s, at(u)[1] + side * 0.019);
      }
      const c = color("#f7fbff");
      matte.addRaw(positions, positions.map((_, i) => (i % 3 === 2 ? side : 0)), positions.map((_, i) => [c.r, c.g, c.b][i % 3]!), [...shape.getIndex()!.array]);
      shape.dispose();
    }
  }
}

const RECIPES: Record<BuiltModelId, (k: Kit) => void> = {
  crate_navy: crate,
  crate_snow: iceBlock,
  vent_fan: (k) => scaled(k, 1.18, (n) => CAMP["crystals-c"].build(n)),
  console: (k) => scaled(k, 0.72, (n) => CAMP.campfire.build(n)),
  barrier_low: snowWall,
  antenna: ({ matte }) => cairn(matte, xf(I, { s: 0.8 }), 3.1, 0.9),
  snowballs: (k) => scaled(k, 1.1, (n) => CAMP.snowballs.build(n)),
  recovery_beacon: lantern,
  flag_home: (k) => flag(k, TEAM_COLORS[0]),
  flag_away: (k) => flag(k, TEAM_COLORS[1]),
};

/** Builds into a kit of its own, then lays that into `k` at a scale. */
function scaled(k: Kit, size: number, build: (n: Kit) => void): void {
  const own = newKit();
  build(own);
  for (const key of ["matte", "metal", "wet", "glow"] as const) {
    if (own[key].vertexCount === 0) continue;
    const g = own[key].build();
    g.scale(size, size, size);
    k[key].addRaw([...g.getAttribute("position").array], [...g.getAttribute("normal").array], [...g.getAttribute("color").array], [...g.getIndex()!.array]);
    g.dispose();
  }
}

const cache = new Map<BuiltModelId, BufferGeometry>();

/** A prop's geometry (kept for the page: the caller doesn't dispose it). */
export const BUILT_MODELS = Object.keys(RECIPES) as BuiltModelId[];

export function propGeometry(id: BuiltModelId): BufferGeometry {
  const kept = cache.get(id);
  if (kept) return kept;
  const kit = newKit();
  RECIPES[id](kit);
  const parts = (["matte", "metal", "wet", "glow"] as const).flatMap((key) => {
    if (kit[key].vertexCount === 0) return [];
    const g = kit[key].build();
    g.setAttribute("aGlow", new Float32BufferAttribute(new Float32Array(g.getAttribute("position").count).fill(key === "glow" ? 1 : 0), 1));
    return [g];
  });
  const merged = parts.length === 1 ? parts[0]! : mergeGeometries(parts, false);
  if (!merged) throw new Error(`arena prop ${id} did not merge`);
  merged.computeBoundingSphere();
  cache.set(id, merged);
  return merged;
}

/** Where a prop stands, and which of the material's lights its glow follows. */
export interface StandingProp {
  id: BuiltModelId;
  matrix: Matrix4;
  light: number;
}

/** Props that stay where they stand, as one geometry (the caller's to dispose). */
export function standingProps(props: readonly StandingProp[]): BufferGeometry | null {
  const parts = props.map(({ id, matrix, light }) => {
    const g = propGeometry(id).clone().applyMatrix4(matrix);
    g.setAttribute("aLight", new Float32BufferAttribute(new Float32Array(g.getAttribute("position").count).fill(light), 1));
    return g;
  });
  const merged = parts.length > 0 ? mergeGeometries(parts, false) : null;
  merged?.computeBoundingSphere();
  return merged;
}

/** The props' material: flat paint, and aGlow lit by its place in `lights` (one number each). */
export function makePropMaterial(lights: Float32Array): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ name: "arena-props", vertexColors: true, emissive: new Color("#ffffff") });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLampGain = LAMP_GAIN;
    shader.uniforms.uLights = { value: lights };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nattribute float aGlow;\nattribute float aLight;\nuniform float uLights[${lights.length}];\nvarying float vPropGlow;\nvarying float vPropLight;`)
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPropGlow = aGlow;\nvPropLight = uLights[int(aLight + 0.5)];");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uLampGain;\nvarying float vPropGlow;\nvarying float vPropLight;")
      .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance *= vColor.rgb * vPropGlow * vPropLight * uLampGain;\ndiffuseColor.rgb *= 1.0 - 0.6 * vPropGlow;");
  };
  material.customProgramCacheKey = () => `arena-props-v2-${lights.length}`;
  return material;
}
