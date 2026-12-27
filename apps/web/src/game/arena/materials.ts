/**
 * three.js helpers for the arena: kit buffers -> BufferGeometry, per-tier texture
 * limits, prop material conversion (Lambert on low/medium, Standard on high), the floor
 * decal atlas (drawn on a canvas) and three small shader patches that give the kit, its
 * glowing paint and the team pads a baked glow.
 *
 * No React. Everything created here is returned to the caller, which disposes it.
 */
import {
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  Float32BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshLambertMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  type Material,
} from "three";
import { FOOT } from "../scene/foot";
import { LAMP_GAIN } from "../scene/light";
import { ARENA_COLORS, type ArenaSettings, type KitTextureId } from "./config";
import { DECAL_ATLAS, KIT, type KitBucket, type MeshBuffers } from "./kit";
import { piece } from "./pieces";
import { PAINT_2D, paintedTexture } from "@/game/canvas-2d";

/* ---------------------------------------------------------------- geometry */

export function toBufferGeometry(b: MeshBuffers): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(b.positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(b.normals, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(b.uvs, 2));
  geometry.setAttribute("color", new Float32BufferAttribute(b.colors, 3));
  geometry.setIndex(b.indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/* ---------------------------------------------------------------- textures */

type SizedImage = CanvasImageSource & { width: number; height: number };

function imageOf(texture: Texture): SizedImage | null {
  const image = texture.image as Partial<SizedImage> | null | undefined;
  if (!image || typeof image.width !== "number" || typeof image.height !== "number") return null;
  // Pixel data (a painted or data texture) can't be drawn through a canvas; it's small anyway.
  if ("data" in image) return null;
  return image as SizedImage;
}

/**
 * Returns `texture` if it already fits in `maxSize`, otherwise a downscaled copy drawn
 * through a canvas (same wrap, filter, flip and colour space). The copy is new: the
 * caller must dispose it. The source (often a shared loader cache entry) is untouched.
 */
function limitTexture(texture: Texture, maxSize: number): Texture {
  const image = imageOf(texture);
  if (!image || typeof document === "undefined") return texture;
  const longest = Math.max(image.width, image.height);
  if (longest <= maxSize) return texture;
  const ratio = maxSize / longest;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * ratio));
  canvas.height = Math.max(1, Math.round(image.height * ratio));
  const context = canvas.getContext("2d", PAINT_2D);
  if (!context) return texture;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const copy = paintedTexture(canvas, { flipY: texture.flipY });
  copy.colorSpace = texture.colorSpace;
  copy.wrapS = texture.wrapS;
  copy.wrapT = texture.wrapT;
  copy.magFilter = texture.magFilter;
  copy.minFilter = texture.minFilter;
  copy.generateMipmaps = texture.generateMipmaps;
  copy.anisotropy = texture.anisotropy;
  copy.channel = texture.channel;
  copy.needsUpdate = true;
  return copy;
}

/** Wrap and filter settings for a kit texture (all tile in both directions except the U-only trim strip). */
function configureKitTexture(texture: Texture, id: KitTextureId, settings: ArenaSettings): void {
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = id === "edge_trim" ? ClampToEdgeWrapping : RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = settings.anisotropy;
  texture.needsUpdate = true;
}

/* --------------------------------------------------------- shader patches */

const EMISSIVE_CHUNK = "#include <emissivemap_fragment>";

/**
 * Ice patch for the kit: clear blue texels emit a little of their own colour, so ice looks lit
 * from within, at the cost of a few ALU ops.
 */
function patchLightGlow(material: MeshLambertMaterial | MeshStandardMaterial, strength: number): void {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      EMISSIVE_CHUNK,
      `${EMISSIVE_CHUNK}
      {
        float lightGlow = clamp( ( min( diffuseColor.g, diffuseColor.b ) - diffuseColor.r * 1.2 - 0.25 ) * 3.0, 0.0, 1.0 );
        totalEmissiveRadiance += diffuseColor.rgb * lightGlow * ${strength.toFixed(3)};
      }`,
    );
  };
  material.customProgramCacheKey = () => `arena-light-glow-${strength.toFixed(3)}`;
}

/** How far past white a vertex colour goes to glow fully (kit.ts paints the fall lip at KIT.lipGlow). */
const VERTEX_GLOW_RANGE = KIT.lipGlow - 1;

/**
 * Glow patch for the vertex-painted kit: paint pushed past white (its brightest channel
 * above 1, like the lip on the deck's open front) becomes a lamp: its hue, a little
 * darker as a surface, emits as its own light, so it stays saturated and bright in shade
 * and on every tier. Ordinary paint (every channel at or under 1) is untouched.
 */
function patchVertexGlow(material: MeshLambertMaterial, strength: number): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLampGain = LAMP_GAIN;
    shader.fragmentShader = `uniform float uLampGain;\n${shader.fragmentShader}`.replace(
      EMISSIVE_CHUNK,
      `${EMISSIVE_CHUNK}
      #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
      {
        float paintPeak = max( vColor.r, max( vColor.g, vColor.b ) );
        float paintGlow = clamp( ( paintPeak - 1.0 ) / ${VERTEX_GLOW_RANGE.toFixed(3)}, 0.0, 1.0 );
        vec3 paintHue = vColor.rgb / max( paintPeak, 1e-4 );
        diffuseColor.rgb = mix( diffuseColor.rgb, paintHue * 0.28, paintGlow );
        totalEmissiveRadiance += paintHue * paintGlow * uLampGain * ${strength.toFixed(3)};
      }
      #endif`,
    );
  };
  material.customProgramCacheKey = () => `arena-vertex-glow-${strength.toFixed(3)}`;
}

/**
 * The floor's marks, drawn once on a canvas (positions from kit.ts DECAL_ATLAS): a yeti's
 * footprint in full colour, and a white chevron the lanes tint with their team colour. Every
 * transparent texel keeps its shape's colour at alpha 1/255, so filtering and mipmaps never
 * fringe the edges dark. Returns null without a DOM (the marks then stay hidden).
 */
function makeDecalAtlas(): Texture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = DECAL_ATLAS.width;
  canvas.height = DECAL_ATLAS.height;
  const ctx = canvas.getContext("2d", PAINT_2D);
  if (!ctx) return null;
  drawFoot(ctx, DECAL_ATLAS.foot);
  drawChevron(ctx, DECAL_ATLAS.chevron);
  const texture = paintedTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

type Rect = { x: number; y: number; w: number; h: number };

/** Fills a rect with `color` at alpha 1/255: invisible, but it carries the colour into the edge texels. */
function bleed(ctx: CanvasRenderingContext2D, r: Rect, color: string): void {
  ctx.save();
  ctx.globalAlpha = 1 / 255;
  ctx.fillStyle = color;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.restore();
}

/** A footprint pressed into the snow, toes toward the rect's +x: a raised white lip, blue inside, darker where its wall is in shade. */
function drawFoot(ctx: CanvasRenderingContext2D, r: Rect): void {
  const { decal } = ARENA_COLORS;
  const metre = r.w / KIT.footLength;
  bleed(ctx, r, decal.foot);
  const trace = (): void => {
    ctx.beginPath();
    for (const poly of FOOT) {
      poly.forEach(([x, y], i) => {
        const cx = r.x + (y / KIT.footLength + 0.5) * r.w;
        const cy = r.y + (0.5 - x / KIT.footWidth) * r.h;
        if (i === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      });
      ctx.closePath();
    }
  };
  ctx.save();
  ctx.lineJoin = "round";
  ctx.strokeStyle = decal.footLip;
  ctx.lineWidth = 0.08 * metre;
  trace();
  ctx.stroke();
  ctx.fillStyle = decal.foot;
  ctx.fill();
  ctx.clip();
  ctx.strokeStyle = decal.footEdge;
  ctx.lineWidth = 0.09 * metre;
  ctx.translate(0.025 * metre, 0.02 * metre);
  trace();
  ctx.stroke();
  ctx.restore();
}

/** One chevron pointing along the rect's x (the direction of travel), white for a vertex tint. */
function drawChevron(ctx: CanvasRenderingContext2D, r: Rect): void {
  const metre = r.w / KIT.chevronLength;
  const px = (along: number, across: number): [number, number] => [r.x + (along / KIT.chevronLength + 0.5) * r.w, r.y + (0.5 - across / KIT.chevronWidth) * r.h];
  bleed(ctx, r, "#ffffff");
  ctx.save();
  ctx.strokeStyle = "#ffffff";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.lineWidth = 0.2 * metre;
  ctx.globalAlpha = 0.8;
  ctx.beginPath();
  const [ax, ay] = px(-0.2, -0.42);
  const [bx, by] = px(0.2, 0);
  const [cx, cy] = px(-0.2, 0.42);
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.lineTo(cx, cy);
  ctx.stroke();
  ctx.restore();
}

/**
 * Team-tint patch for the pads: the emissive map becomes a mask (its brightest channel),
 * so `material.emissive` alone sets the glow colour. The albedo under the mask is dimmed
 * so the pad's own paint doesn't fight the team colour.
 */
export function patchMaskedEmissive(material: MeshLambertMaterial | MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      EMISSIVE_CHUNK,
      `#ifdef USE_EMISSIVEMAP
        vec4 emissiveTexel = texture2D( emissiveMap, vEmissiveMapUv );
        float emissiveMask = max( emissiveTexel.r, max( emissiveTexel.g, emissiveTexel.b ) );
        diffuseColor.rgb *= 1.0 - 0.75 * emissiveMask;
        totalEmissiveRadiance *= emissiveMask;
      #endif`,
    );
  };
  material.customProgramCacheKey = () => "arena-masked-emissive";
}

/**
 * A light of its own for each instance of a prop: `lights[instance]` takes the place of the
 * material's emissive, so pads and spawners flare one by one and still draw together. Apply after
 * the other patches.
 */
export function patchInstanceLights(material: MeshLambertMaterial | MeshStandardMaterial, lights: readonly Color[]): void {
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.emissive.set("#ffffff");
  material.emissiveIntensity = 1;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.uInstanceLight = { value: lights };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nuniform vec3 uInstanceLight[${lights.length}];\nvarying vec3 vInstanceLight;`)
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvInstanceLight = uInstanceLight[gl_InstanceID];");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vInstanceLight;")
      .replace("vec3 totalEmissiveRadiance = emissive;", "vec3 totalEmissiveRadiance = emissive * vInstanceLight;");
  };
  material.customProgramCacheKey = () => `${key}|instance-lights-${lights.length}`;
}

/* ---------------------------------------------------------------- materials */

export interface KitMaterialSet {
  materials: Record<KitBucket, MeshLambertMaterial | MeshStandardMaterial>;
  /** Textures created here (downscaled copies) that the caller must dispose. */
  created: Texture[];
}

/**
 * Albedo multiplier for the textured kit: snow under the scene's lights and ACES tone mapping
 * otherwise settles at a dull grey. Free (a uniform), unlike more light.
 */
const KIT_ALBEDO_LIFT = 1.16;

/** A kit texture at the tier's size. */
export function kitTexture(texture: Texture, id: KitTextureId, settings: ArenaSettings): Texture {
  configureKitTexture(texture, id, settings);
  return piece(`kit-${id}-${settings.maxTexture}-${settings.anisotropy}`, () => limitTexture(texture, settings.maxTexture));
}

/** The painted decals. */
export const decalAtlas = () => piece("decals", makeDecalAtlas);

/**
 * One material per kit bucket. Kit textures arrive loaded; this limits and configures them. With
 * relief each texture does three jobs: its paint, its bumps (grooves are painted darker than what
 * stands proud of them) and its shine (snow is pale and dull, ice deeper and slick).
 */
export function makeKitMaterials(textures: Record<KitTextureId, Texture>, settings: ArenaSettings): KitMaterialSet {
  const created: Texture[] = [];
  const tex = (id: KitTextureId): Texture => {
    const limited = kitTexture(textures[id], id, settings);
    if (limited !== textures[id]) created.push(limited);
    return limited;
  };
  const lift = (): Color => new Color().setScalar(KIT_ALBEDO_LIFT);
  /** `depth`: how deep its grooves are (m). */
  const surface = (id: KitTextureId, depth: number, offset = 0): MeshLambertMaterial | MeshStandardMaterial => {
    const map = tex(id);
    const look = { map, color: lift(), vertexColors: true, ...(offset ? { polygonOffset: true, polygonOffsetFactor: -offset, polygonOffsetUnits: -2 * offset } : {}) };
    return settings.relief ? new MeshStandardMaterial({ ...look, bumpMap: map, bumpScale: depth, roughnessMap: map, roughness: 1, metalness: 0 }) : new MeshLambertMaterial(look);
  };
  const floor = surface("floor_panel", 0.05);
  // Big and flat: a rim of light along the far end of it would only wash it out.
  floor.defines = { ...floor.defines, NO_EDGE: "" };
  const ramp = surface("ramp_grip", 0.05, 1);
  const hazard = surface("hazard_stripe", 0.03, 2);
  const trim = surface("edge_trim", 0.05);
  const wall = surface("wall_panel", 0.09);
  const paint = new MeshLambertMaterial({ vertexColors: true });
  // Painted decals over the floor: drawn after it, never writing depth, lit like the floor.
  const atlas = decalAtlas();
  if (atlas) {
    atlas.anisotropy = settings.anisotropy;
    created.push(atlas);
  }
  const decal = new MeshLambertMaterial({
    map: atlas,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });
  decal.visible = atlas !== null;
  decal.defines = { ...decal.defines, NO_EDGE: "" };
  patchLightGlow(trim, 0.3);
  patchLightGlow(wall, 0.3);
  patchVertexGlow(paint, 0.7);
  return { materials: { floor, ramp, hazard, trim, wall, paint, decal }, created };
}

export interface PropMaterial {
  material: MeshLambertMaterial | MeshStandardMaterial;
  created: Texture[];
}

/**
 * A per-arena copy of a GLB prop material. Lambert on low/medium (baked look, cheaper),
 * a Standard clone on high. Maps are limited to the tier's texture size. The loader's
 * cached material is never modified.
 */
export function convertPropMaterial(source: Material, settings: ArenaSettings): PropMaterial {
  const created: Texture[] = [];
  const limit = (t: Texture | null): Texture | null => {
    if (!t) return null;
    const limited = limitTexture(t, settings.maxTexture);
    if (limited !== t) created.push(limited);
    return limited;
  };
  const std = source instanceof MeshStandardMaterial ? source : null;
  if (settings.lambertProps || !std) {
    const material = new MeshLambertMaterial({
      map: limit(std?.map ?? null),
      emissiveMap: limit(std?.emissiveMap ?? null),
      emissive: std ? std.emissive.clone() : new Color(0x000000),
      emissiveIntensity: std?.emissiveIntensity ?? 1,
      color: std ? std.color.clone() : new Color(0xffffff),
      side: source.side,
      transparent: source.transparent,
      alphaTest: source.alphaTest,
    });
    return { material, created };
  }
  const material = std.clone();
  material.map = limit(std.map);
  material.emissiveMap = limit(std.emissiveMap);
  return { material, created };
}
