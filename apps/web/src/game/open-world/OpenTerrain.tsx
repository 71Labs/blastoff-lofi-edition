"use client";
/**
 * The open world's ground and sea.
 *
 * Ground: four small flat patches (terrain-chunks.ts buildPatch), one a level of detail, each drawn
 * once for all the chunks at that level: at most four draw calls. The vertex shader reads the
 * field's heights from a texture, so no chunk has geometry of its own. Each frame TerrainLods gives
 * each chunk the level for its distance from the camera, with hysteresis, and the ones in view go
 * in their level's instance list, nearest level first (what's behind it is then never shaded). Its colour, normal, road lines and AO come from three DataTextures with a
 * texel per field vertex (terrain-surface.ts), so a 16 m chunk far off shades with the same 2 m
 * detail as the one under your feet; up close a little value noise breaks up the texels, concrete
 * gets its joints, asphalt its sharp edge and lines, dirt tracks their edge and ruts, and the
 * shore a surf line.
 *
 * Sea: a big plane at the water's height over a drifting ripple map (OpenSea).
 */
import { useTexture } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useMemo } from "react";
import {
  BufferAttribute,
  ClampToEdgeWrapping,
  DataTexture,
  DynamicDrawUsage,
  FloatType,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshDepthMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  NearestFilter,
  NoColorSpace,
  PlaneGeometry,
  RGBAFormat,
  RGFormat,
  RedFormat,
  RepeatWrapping,
  SRGBColorSpace,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  Color,
  type Camera,
  type Material,
  type Plane,
  type PerspectiveCamera,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { CAUSTIC_GLSL, causticTexture } from "@/game/scene/caustics";
import { MIRROR_GLSL, Mirror } from "@/game/scene/mirror";
import { MOUNTAIN_COLORS } from "@/game/scene/mountains";
import { reliefTexture } from "@/game/scene/relief";
import { Seen } from "@/game/scene/seen";
import { ISLAND_LOOK, sunDirection } from "./look";
import type { CullRegistry, CullSet, CullView } from "@/game/scene/culled-instances";
import { noiseGlsl, noiseTexture } from "./noise-texture";
import { easedNow, type OpenSettings } from "./settings";
import { CHUNK_CELLS, LOD_COUNT, TerrainLods, buildPatch, type TerrainChunk } from "./terrain-chunks";
import { castStill } from "./sun-shadow";
import { ROAD_STEP, type Surface } from "./terrain-surface";
import { useOwned } from "./use-owned";
import { asset } from "@/game/asset";


function dataTexture(pixels: Uint8Array, width: number, height: number, srgb: boolean, anisotropy: number): DataTexture {
  const texture = new DataTexture(pixels, width, height, RGBAFormat, UnsignedByteType);
  texture.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/** Lifts a patch to its chunk's ground: aChunk is the chunk's first cell (x, z) and its skirt (m). */
const COMMON_VERTEX = /* glsl */ `#include <common>
uniform highp sampler2D uOwHeight;
uniform vec4 uOwGrid;
attribute vec3 aChunk;
varying vec3 vOwWorld;`;

const BEGIN_VERTEX = /* glsl */ `vec2 owCell = aChunk.xy + position.xz;
ivec2 owTexel = min(ivec2(owCell + 0.5), textureSize(uOwHeight, 0) - 1);
vec3 transformed = vec3(uOwGrid.x + owCell.x / uOwGrid.z, texelFetch(uOwHeight, owTexel, 0).r - aChunk.z * position.y, uOwGrid.y + owCell.y / uOwGrid.z);
vOwWorld = transformed;`;

const COMMON_FRAGMENT = /* glsl */ `#include <common>
uniform sampler2D uOwAlbedo;
uniform sampler2D uOwInfo;
uniform sampler2D uOwMask;
uniform vec4 uOwGrid;
uniform float uOwTime;
varying vec3 vOwWorld;
#ifndef OW_LITE
uniform sampler2D uOwRelief;
#endif
${noiseGlsl("owNoise")}`;

const MAP_FRAGMENT = /* glsl */ `
vec2 owUv = ((vOwWorld.xz - uOwGrid.xy) * uOwGrid.z + 0.5) * uOwGrid.w;
vec4 owAlb = texture2D(uOwAlbedo, owUv);
vec4 owInf = texture2D(uOwInfo, owUv);
vec4 owMsk = texture2D(uOwMask, owUv);
float owPix = max(length(fwidth(vOwWorld.xz)), 1e-4);
float owN1 = owNoise(vOwWorld.xz * 1.3);
float owN2 = owNoise(vOwWorld.xz * 0.21 + 17.0);
float owNear = 1.0 - smoothstep(0.15, 0.6, owPix);
vec3 owCol = owAlb.rgb * mix(1.0, 0.88 + 0.16 * owN1 + 0.08 * owN2, owNear);
// Close-up detail by the ground's class (the albedo's alpha): drifted snow, rock cracks.
float owSand = max(0.0, 1.0 - abs(owAlb.a - 0.333) * 5.0);
float owGrassW = max(0.0, 1.0 - abs(owAlb.a - 0.667) * 5.0);
float owRockW = smoothstep(0.82, 0.97, owAlb.a);
float owFine = 1.0 - smoothstep(0.04, 0.25, owPix);
// Snow: long drifts laid by the wind, each with a crisp edge at its crest and a blue lee side that
// fades out, and glints up close.
float owSnow = clamp(owSand + owGrassW, 0.0, 1.0);
vec2 owWind = vec2(dot(vOwWorld.xz, vec2(0.83, 0.55)), dot(vOwWorld.xz, vec2(-0.55, 0.83)));
owCol *= mix(vec3(1.0), vec3(1.16, 1.12, 1.06), owSnow);
// (Each of these is worked out only where it shows: far off, or on other ground, its share is nothing.)
float owFar = (1.0 - smoothstep(0.35, 1.4, owPix)) * owSnow;
if (owFar > 0.0) {
  float owDrift = owNoise(vec2(owWind.x * 0.075 + owN2 * 0.5, owWind.y * 0.3 + owN1 * 0.12));
  float owCrest = fwidth(owDrift) + 0.008;
  float owLee = smoothstep(0.55 - owCrest, 0.55 + owCrest, owDrift) * (1.0 - smoothstep(0.55, 0.85, owDrift));
  owCol = mix(owCol, owCol * vec3(0.76, 0.86, 0.98), owLee * owFar);
}
if (owRockW * owNear > 0.0) {
#ifdef OW_LITE
  owCol *= 1.0 + (owRockW * owNear * 0.2) * (owNoise(vOwWorld.xz * 4.7) - 0.5);
#else
  float owCrack = 1.0 - smoothstep(0.0, 0.06, abs(owNoise(vOwWorld.xz * 1.9 + vOwWorld.y * 0.7) - 0.5));
  owCol *= 1.0 - owRockW * owNear * (0.28 * owCrack + 0.1 * (owNoise(vOwWorld.xz * 6.0 + vOwWorld.yy) - 0.5));
#endif
}
// Concrete: joints every 6 m.
vec2 owJf = fract(vOwWorld.xz / 6.0);
vec2 owJd = min(owJf, 1.0 - owJf) * 6.0;
float owJoint = (1.0 - smoothstep(0.03, 0.08, min(owJd.x, owJd.y))) * (1.0 - smoothstep(0.05, 0.2, owPix));
owCol *= 1.0 - 0.16 * owJoint * owMsk.g;
// Dirt roads: a sharp, slightly ragged edge and two tyre ruts (the ruts from the signed distance,
// not where it changes too steeply: there it flips between roads, it isn't a centreline).
float owDa = owMsk.r * 255.0 * ${ROAD_STEP.toFixed(3)};
float owDd = (owMsk.a * 255.0 - 128.0) * ${ROAD_STEP.toFixed(3)};
float owTrack = 1.0 - smoothstep(3.55, 4.0, owDa + (owN2 - 0.5) * 0.6);
float owRuts = (1.0 - smoothstep(0.18, 0.5, abs(abs(owDd) - 1.25))) * (1.0 - smoothstep(0.15, 0.6, owPix)) * (1.0 - smoothstep(1.6, 2.4, fwidth(owDd) / owPix));
owCol = mix(owCol, vec3(0.44, 0.56, 0.76) * (0.86 + 0.28 * owN1) * (1.0 - 0.22 * owRuts), owTrack);
// Asphalt: sharp edges from the distance to the centreline, then its lines.
float owAd = owInf.b * 255.0 * ${ROAD_STEP.toFixed(3)};
float owSd = (owMsk.b * 255.0 - 128.0) * ${ROAD_STEP.toFixed(3)};
float owAsph = 1.0 - smoothstep(4.35, 4.7, owAd);
owCol = mix(owCol, vec3(0.055, 0.075, 0.135) * (0.82 + 0.36 * owN1), owAsph);
// The sign flips between two roads at a junction (and where a road's reach ends): too steep a gradient there.
float owGrad = fwidth(owSd) / owPix;
float owLines = (1.0 - smoothstep(0.1, 0.45, owPix)) * (1.0 - smoothstep(1.6, 2.4, owGrad));
float owCentre = (1.0 - smoothstep(0.06, 0.1, abs(owSd))) * owLines;
float owEdgeLines = 1.0 - smoothstep(0.1, 0.45, owPix);
owCol = mix(owCol, vec3(0.95, 0.62, 0.06), owCentre * owAsph);
float owEdge = (1.0 - smoothstep(0.05, 0.09, abs(owAd - 3.9))) * owEdgeLines;
owCol = mix(owCol, vec3(0.85, 0.9, 0.98), owEdge * owAsph * 0.85);
// Meltwater frozen hard on the paving (a little on open snow): darker, smooth and shiny in all that rough white.
float owGlaze = max(owMsk.g * (1.0 - owAsph), 0.35 * owAsph) * (1.0 - smoothstep(0.25, 0.9, owPix) * 0.5);
if (owGlaze > 0.0) owGlaze *= smoothstep(0.585, 0.625, owNoise(vOwWorld.xz * 0.17 + 41.0) * 0.7 + owN1 * 0.12 + owN2 * 0.18);
owCol = mix(owCol, owCol * vec3(0.4, 0.58, 0.74) + vec3(0.01, 0.035, 0.06), owGlaze);
// The swash: the wet band the waves run up, its edge a thin line of foam that comes and goes.
float owY = vOwWorld.y;
float owWet = (1.0 - smoothstep(0.15, 0.75 + 0.3 * owN2, owY)) * step(-0.5, owY);
owCol *= 1.0 - 0.28 * owWet;
float owFoam = 0.0;
if (owY < 0.45) {
  float owRun = 0.14 + 0.13 * sin(uOwTime * 0.55 + owN2 * 5.0 + vOwWorld.x * 0.02);
  float owLip = 1.0 - smoothstep(0.0, 0.05 + 0.04 * owN1, abs(owY - owRun));
  owFoam = smoothstep(-0.4, -0.05, owY) * (1.0 - smoothstep(0.0, 0.22 + 0.2 * owN2, owY));
  owFoam = max(owFoam * (0.3 + 0.4 * owN1), owLip * (0.55 + 0.4 * owNoise(vOwWorld.xz * 2.3 + uOwTime * 0.2)));
  owFoam *= 1.0 - smoothstep(0.4, 1.5, owPix);
  owCol = mix(owCol, vec3(0.96, 0.98, 1.0), owFoam);
}
owCol *= owInf.a;
diffuseColor.rgb *= owCol;`;

const NORMAL_FRAGMENT = /* glsl */ `#include <normal_fragment_maps>
vec2 owNxz = (owInf.rg * 255.0 - 127.5) / 127.5;
vec3 owWn = vec3(owNxz.x, sqrt(max(0.02, 1.0 - dot(owNxz, owNxz))), owNxz.y);
#ifndef OW_LITE
// The bumps (scene/relief.ts): ripples laid by the wind at two sizes on snow, broken plates on rock.
vec2 owRip = (texture2D(uOwRelief, owWind / 4.6).rg - 0.5) * 1.3 + (texture2D(uOwRelief, owWind / 19.0 + 0.31).rg - 0.5) * 1.5;
owRip *= owSnow * (1.0 - owAsph) * (1.0 - 0.6 * owTrack) * (1.0 - owWet);
vec3 owTilt = vec3(0.83 * owRip.x - 0.55 * owRip.y, 0.0, 0.55 * owRip.x + 0.83 * owRip.y);
vec3 owSide = abs(owWn.x) > abs(owWn.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
bool owSteep = owWn.y < 0.72;
vec2 owPlate = texture2D(uOwRelief, (owSteep ? vec2(dot(vOwWorld, owSide), vOwWorld.y) : vOwWorld.xz) / 7.5).ba - 0.5;
owTilt += (owSide * owPlate.x + (owSteep ? vec3(0.0, 1.0, 0.0) : vec3(1.0) - owSide - vec3(0.0, 1.0, 0.0)) * owPlate.y) * 2.2 * owRockW;
// A grain on whatever's paved, none on the ice.
float owGrain = 0.22 * owFine * (1.0 - owSnow) * (1.0 - owGlaze);
if (owGrain > 0.0) owTilt.xz += (vec2(owNoise(vOwWorld.xz * 9.0), owNoise(vOwWorld.xz * 9.0 + 31.0)) - 0.5) * owGrain;
owWn = normalize(owWn + owTilt);
#endif
normal = normalize((viewMatrix * vec4(owWn, 0.0)).xyz);`;

/** Snow glitters: a few grains in it face just right to throw the sun at you, others as you move. */
const GROUND_GLINT = /* glsl */ `#if !defined(OW_LITE) && NUM_DIR_LIGHTS > 0
float owGlint = owSnow * (1.0 - owAsph) * (1.0 - owTrack) * (1.0 - smoothstep(0.02, 0.09, owPix)) * smoothstep(0.1, 0.5, reflectedLight.directDiffuse.g);
if (owGlint > 0.0) {
  vec2 grain = vOwWorld.xz * 24.0;
  vec2 cell = (floor(grain) + 0.5) / 256.0;
  vec3 roll = vec3(textureLod(uNoise, cell, 0.0).r, textureLod(uNoise, cell + 0.37, 0.0).r, textureLod(uNoise, cell + 0.71, 0.0).r) - 0.5;
  vec3 halfway = normalize(normalize(vViewPosition) + directionalLights[0].direction);
  float flash = pow(max(dot(normalize(normal + roll * 1.5), halfway), 0.0), 220.0) * (1.0 - smoothstep(0.1, 0.4, length(fract(grain) - 0.5)));
  outgoingLight += directionalLights[0].color * flash * 1.6 * owGlint;
}
#endif
#include <opaque_fragment>`;

interface GroundUniforms {
  height: Texture;
  albedo: Texture;
  info: Texture;
  mask: Texture;
  noise: Texture;
  /** The bumps; none on the low tier. */
  relief: Texture | null;
  grid: Vector4;
  time: { value: number };
}

function liftPatch(shader: WebGLProgramParametersWithUniforms, u: GroundUniforms): void {
  shader.uniforms.uOwHeight = { value: u.height };
  shader.uniforms.uOwGrid = { value: u.grid };
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", COMMON_VERTEX)
    .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0.0, 1.0, 0.0);")
    .replace("#include <begin_vertex>", BEGIN_VERTEX);
}

/** The ground's look. `lite` (the low tier): plain diffuse light, no reflections, the finest noise left out. */
function terrainMaterial(u: GroundUniforms, envIntensity: number, lite: boolean): Material {
  const material = lite ? new MeshLambertMaterial({ name: "open-terrain" }) : new MeshStandardMaterial({ name: "open-terrain", roughness: 0.94, metalness: 0, envMapIntensity: envIntensity });
  material.defines = { ...material.defines, NO_EDGE: "", ...(lite ? { OW_LITE: "" } : {}) };
  material.onBeforeCompile = (shader) => {
    liftPatch(shader, u);
    shader.uniforms.uOwAlbedo = { value: u.albedo };
    shader.uniforms.uOwInfo = { value: u.info };
    shader.uniforms.uOwMask = { value: u.mask };
    shader.uniforms.uNoise = { value: u.noise };
    shader.uniforms.uOwRelief = { value: u.relief };
    shader.uniforms.uOwTime = u.time;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", COMMON_FRAGMENT)
      .replace("#include <map_fragment>", MAP_FRAGMENT)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = roughness * mix(1.0, 0.72 + 0.2 * owN1, max(owAsph, owMsk.g)) * (1.0 - 0.6 * owWet * (1.0 - owFoam));\nroughnessFactor = mix(roughnessFactor, 0.09 + 0.1 * owN1, owGlaze);")
      .replace("#include <normal_fragment_maps>", NORMAL_FRAGMENT)
      .replace("#include <opaque_fragment>", GROUND_GLINT);
  };
  material.customProgramCacheKey = () => (lite ? "open-terrain-lite" : "open-terrain");
  return material;
}

/** Each frame: every chunk's level, and the ones in view in their level's instance list. */
class TerrainPatches implements CullSet {
  readonly group = new Group();
  private readonly meshes: Mesh<InstancedBufferGeometry, Material>[] = [];
  private readonly lists: InstancedBufferAttribute[] = [];
  private readonly counts = new Int32Array(LOD_COUNT);
  /** Per chunk: its box's middle, half its sizes, and its middle upside down in the water. */
  private readonly boxes: Float32Array;

  constructor(
    private readonly chunks: readonly TerrainChunk[],
    private readonly lods: TerrainLods,
    material: Material,
    depth: Material | null,
    /** The height (m) of the water that shows the land upside down in it, or null for none. */
    mirror: number | null,
  ) {
    this.group.name = "open-terrain";
    this.boxes = new Float32Array(chunks.length * 7);
    chunks.forEach((c, i) => {
      const y = (c.minY + c.maxY) / 2;
      this.boxes.set([(c.minX + c.maxX) / 2, y, (c.minZ + c.maxZ) / 2, (c.maxX - c.minX) / 2, (c.maxY - c.minY) / 2, (c.maxZ - c.minZ) / 2, mirror === null ? y : 2 * mirror - y], i * 7);
    });
    for (let lod = 0; lod < LOD_COUNT; lod += 1) {
      const patch = buildPatch(lod);
      const geometry = new InstancedBufferGeometry();
      const list = new InstancedBufferAttribute(new Float32Array(chunks.length * 3), 3).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
      geometry.setAttribute("position", new BufferAttribute(patch.positions, 3));
      geometry.setAttribute("aChunk", list);
      geometry.setIndex(new BufferAttribute(patch.indices, 1));
      geometry.instanceCount = 0;
      const mesh = new Mesh(geometry, material);
      mesh.name = `open-terrain-${lod}`;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.receiveShadow = depth !== null;
      if (depth) {
        mesh.customDepthMaterial = depth;
        castStill(mesh);
      }
      // After what stands on it, and the near ground first: what's hidden fails the depth test unshaded.
      mesh.renderOrder = 10 + lod;
      this.meshes.push(mesh);
      this.lists.push(list);
      this.group.add(mesh);
    }
  }

  /** Whether the chunk is in view, or would be upside down in the water. */
  private inView(planes: readonly Plane[], i: number): boolean {
    const b = this.boxes;
    const o = i * 7;
    const x = b[o]!;
    const z = b[o + 2]!;
    const flip = b[o + 6]!;
    let upright = true;
    let mirrored = flip !== b[o + 1];
    for (let p = 0; p < 6; p += 1) {
      const { normal: n, constant } = planes[p]!;
      const side = n.x * x + n.z * z + constant + Math.abs(n.x) * b[o + 3]! + Math.abs(n.y) * b[o + 4]! + Math.abs(n.z) * b[o + 5]!;
      if (side + n.y * b[o + 1]! < 0) upright = false;
      if (side + n.y * flip < 0) mirrored = false;
      if (!upright && !mirrored) return false;
    }
    return true;
  }

  update(view: CullView): void {
    const { eye, frustum } = view;
    this.lods.update(eye.x, eye.y, eye.z, () => {});
    this.counts.fill(0);
    for (let i = 0; i < this.chunks.length; i += 1) {
      const chunk = this.chunks[i]!;
      if (!this.inView(frustum.planes, i)) continue;
      const lod = this.lods.levels[i]!;
      const list = this.lists[lod]!;
      const at = this.counts[lod]!;
      const x = chunk.cx * CHUNK_CELLS;
      const z = chunk.cz * CHUNK_CELLS;
      const o = at * 3;
      const array = list.array;
      if (array[o] !== x || array[o + 1] !== z || array[o + 2] !== chunk.skirts[lod]) {
        array[o] = x;
        array[o + 1] = z;
        array[o + 2] = chunk.skirts[lod]!;
        list.needsUpdate = true;
      }
      this.counts[lod] = at + 1;
    }
    for (let lod = 0; lod < LOD_COUNT; lod += 1) {
      const count = this.counts[lod]!;
      this.meshes[lod]!.geometry.instanceCount = count;
      this.meshes[lod]!.visible = count > 0;
    }
  }

  dispose(): void {
    for (const mesh of this.meshes) mesh.geometry.dispose();
  }
}

/** The field's heights (m), a texel a vertex, for the vertex shader. */
function heightTexture(heights: ArrayLike<number>, width: number, height: number): DataTexture {
  const metres = new Float32Array(width * height);
  for (let v = 0; v < metres.length; v += 1) metres[v] = heights[v]! / 1000;
  const texture = new DataTexture(metres, width, height, RedFormat, FloatType);
  texture.colorSpace = NoColorSpace;
  texture.magFilter = texture.minFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

type FieldInfo = { originXMilli: number; originZMilli: number; cellMilli: number };

export function OpenTerrain({ chunks, surface, field, level, settings, sets }: { chunks: readonly TerrainChunk[]; surface: Surface; field: SeaField; level: number; settings: OpenSettings; sets: CullRegistry }) {
  const resources = useMemo(() => {
    const lite = settings.tier === "low";
    const anisotropy = lite ? 2 : 8;
    const uniforms: GroundUniforms = {
      height: heightTexture(field.heights, surface.width, surface.height),
      albedo: dataTexture(surface.albedo, surface.width, surface.height, true, anisotropy),
      info: dataTexture(surface.info, surface.width, surface.height, false, anisotropy),
      mask: dataTexture(surface.mask, surface.width, surface.height, false, anisotropy),
      noise: noiseTexture(),
      relief: lite ? null : reliefTexture(),
      grid: new Vector4(field.originXMilli / 1000, field.originZMilli / 1000, 1000 / field.cellMilli, 1 / surface.width),
      time: { value: 0 },
    };
    const material = terrainMaterial(uniforms, settings.envIntensity, lite);
    let depth: MeshDepthMaterial | null = null;
    if (settings.shadows) {
      depth = new MeshDepthMaterial({ name: "open-terrain-depth" });
      depth.onBeforeCompile = (shader) => liftPatch(shader, uniforms);
      depth.customProgramCacheKey = () => "open-terrain-depth-v1";
    }
    const patches = new TerrainPatches(chunks, new TerrainLods(chunks, settings.terrainLod, settings.terrainHysteresis), material, depth, settings.mirror > 0 ? level : null);
    return { patches, material, depth, uniforms };
  }, [chunks, surface, field, level, settings]);
  useFrame((state) => {
    if (settings.ambientMotion) resources.uniforms.time.value = state.clock.elapsedTime;
  });

  useOwned(
    resources,
    (r) => sets.add(r.patches),
    (r) => {
      sets.delete(r.patches);
      r.patches.dispose();
      r.material.dispose();
      r.depth?.dispose();
      const { height, albedo, info, mask, noise, relief } = r.uniforms;
      for (const texture of [height, albedo, info, mask, noise, relief]) texture?.dispose();
    },
  );

  return <primitive object={resources.patches.group} />;
}

/** The heights as water depth (R: 0 at the surface, 255 at 12.75 m down; G: the same above it, to 5 m), for the sea's shallows. */
function depthTexture(field: SeaField, level: number): DataTexture {
  const width = field.cellsX + 1;
  const height = field.cellsZ + 1;
  const pixels = new Uint8ClampedArray(width * height * 2);
  for (let v = 0; v < width * height; v += 1) {
    const depth = level - field.heights[v]! / 1000;
    pixels[v * 2] = depth * 20;
    pixels[v * 2 + 1] = -depth * 51;
  }
  const texture = new DataTexture(new Uint8Array(pixels.buffer), width, height, RGFormat, UnsignedByteType);
  texture.unpackAlignment = 1;
  texture.colorSpace = NoColorSpace;
  texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

type SeaField = FieldInfo & { cellsX: number; cellsZ: number; heights: ArrayLike<number> };

const SEA_COMMON = /* glsl */ `#include <common>
uniform sampler2D uSeaDepth;
uniform vec4 uSeaGrid;
uniform float uSeaTime;
uniform vec3 uSeaSun;
uniform vec3 uSeaSunColor;
uniform vec3 uSeaShallow;
uniform vec3 uSeaSkyLow;
uniform vec3 uSeaSkyHigh;
varying vec3 vSeaWorld;
#ifdef SEA_MIRROR
${MIRROR_GLSL}
#endif
#ifndef SEA_LITE
${CAUSTIC_GLSL}
#endif
float seaHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 19.19);
  return fract(p.x * p.y);
}
${noiseGlsl("seaNoise")}`;

const SEA_MAP = /* glsl */ `#include <map_fragment>
vec2 seaUv = ((vSeaWorld.xz - uSeaGrid.xy) * uSeaGrid.z + 0.5) * uSeaGrid.w;
float seaIn = step(0.0, seaUv.x) * step(seaUv.x, 1.0) * step(0.0, seaUv.y) * step(seaUv.y, 1.0);
vec4 seaD = texture2D(uSeaDepth, clamp(seaUv, 0.0, 1.0));
float seaDepth = mix(30.0, seaD.r * 12.75 - seaD.g * 5.0, seaIn);
float seaPix = max(length(fwidth(vSeaWorld.xz)), 1e-4);
float seaN = seaNoise(vSeaWorld.xz * 0.12 + uSeaTime * 0.03);
vec3 seaEye = normalize(cameraPosition - vSeaWorld);
// Shallows: pale over the bed, deepening to the sea's own colour by about 7 m.
float seaShallow = 1.0 - smoothstep(0.2, 7.0 + 2.0 * seaN, seaDepth);
// The bed, seen where the light bends to under the water: drowned rocks on pale silt.
vec2 seaBed = vSeaWorld.xz - seaEye.xz / max(seaEye.y, 0.35) * 0.66 * clamp(seaDepth, 0.0, 6.0);
float seaRock = 0.0;
if (seaShallow > 0.0 && seaDepth < 5.0) seaRock = smoothstep(0.52, 0.66, seaNoise(seaBed * 0.55) * 0.7 + seaNoise(seaBed * 2.1) * 0.3);
diffuseColor.rgb = mix(diffuseColor.rgb, uSeaShallow * mix(vec3(1.0), vec3(0.34, 0.5, 0.62), seaRock * (1.0 - smoothstep(0.5, 5.0, seaDepth))), seaShallow * 0.85);
// Foam: lines rolling in toward the shore, and a band where the water meets it.
float seaFoam = 0.0;
if (seaDepth < 0.65) {
  float seaBands = sin(seaDepth * 9.0 - uSeaTime * 1.4 + seaN * 4.0);
  float seaLines = smoothstep(0.86, 0.98, seaBands) * (1.0 - smoothstep(0.12, 0.65, seaDepth)) * smoothstep(0.3, 0.7, seaNoise(vSeaWorld.xz * 0.45 + uSeaTime * 0.08)) * 0.75;
  float seaEdge = 1.0 - smoothstep(0.0, 0.18 + 0.12 * seaN, seaDepth);
  seaFoam = clamp(max(seaLines, seaEdge * (0.55 + 0.35 * seaNoise(vSeaWorld.xz * 1.6 - uSeaTime * 0.2))), 0.0, 1.0) * (1.0 - smoothstep(0.6, 3.0, seaPix));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.96, 0.98, 1.0), seaFoam);
}`;

const SEA_FINISH = /* glsl */ `// The water over its own colour: the light net on the bed, what it mirrors, the sun's glitter.
outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
vec3 seaUp = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
#ifndef SEA_LITE
float seaNet = caustic(seaBed, uSeaTime) * seaShallow * exp(-max(seaDepth, 0.0) * 0.32) * smoothstep(0.05, 0.5, seaDepth) * (1.0 - smoothstep(0.12, 0.5, seaPix));
outgoingLight += uSeaSunColor * vec3(0.55, 0.95, 0.9) * seaNet * 1.5;
#endif
vec3 seaR = reflect(-seaEye, seaUp);
seaR.y = abs(seaR.y);
vec3 seaSky = mix(uSeaSkyLow, uSeaSkyHigh, smoothstep(0.0, 0.75, seaR.y));
#ifdef SEA_MIRROR
seaSky = mix(seaSky, mirrorAt(vSeaWorld, seaUp.xz * vec2(0.09, 0.16) / (1.0 + seaPix)), uMirrorOn);
#endif
float seaGlance = 0.03 + 0.97 * pow(1.0 - clamp(dot(seaUp, seaEye), 0.0, 1.0), 4.0);
outgoingLight = mix(outgoingLight, seaSky, seaGlance * (1.0 - 0.85 * seaFoam));
float seaLobe = max(dot(seaR, uSeaSun), 0.0);
float seaCell = seaHash(floor(vSeaWorld.xz * 1.6) + floor(uSeaTime * 5.0 + seaHash(floor(vSeaWorld.xz * 1.6)) * 7.0));
float seaSpark = step(0.965, seaCell) * pow(seaLobe, 24.0);
outgoingLight += uSeaSunColor * (pow(seaLobe, 160.0) * 3.0 + seaSpark * 6.0) * (1.0 - seaFoam);
#include <opaque_fragment>`;

/** Metres (about) from each 16 m square of the field to the nearest water, for when the mirror is worth drawing. */
function shoreDistances(field: SeaField, level: number): (x: number, z: number) => number {
  const block = 8;
  const cell = (field.cellMilli / 1000) * block;
  const w = Math.ceil((field.cellsX + 1) / block);
  const h = Math.ceil((field.cellsZ + 1) / block);
  const far = new Float32Array(w * h).fill(1e6);
  for (let v = 0; v < (field.cellsX + 1) * (field.cellsZ + 1); v += 1) {
    if (field.heights[v]! / 1000 < level) far[Math.floor(Math.floor(v / (field.cellsX + 1)) / block) * w + Math.floor((v % (field.cellsX + 1)) / block)] = 0;
  }
  // Two sweeps carry each square's distance to its neighbours.
  const at = (x: number, z: number) => (x < 0 || z < 0 || x >= w || z >= h ? 0 : far[z * w + x]!);
  for (let z = 0; z < h; z += 1) for (let x = 0; x < w; x += 1) far[z * w + x] = Math.min(at(x, z), at(x - 1, z) + cell, at(x, z - 1) + cell, at(x - 1, z - 1) + cell * 1.4, at(x + 1, z - 1) + cell * 1.4);
  for (let z = h - 1; z >= 0; z -= 1) for (let x = w - 1; x >= 0; x -= 1) far[z * w + x] = Math.min(at(x, z), at(x + 1, z) + cell, at(x, z + 1) + cell, at(x + 1, z + 1) + cell * 1.4, at(x - 1, z + 1) + cell * 1.4);
  return (x, z) => at(Math.floor((x - field.originXMilli / 1000) / cell), Math.floor((z - field.originZMilli / 1000) / cell));
}

/** The mirror is drawn within this many metres of the water, and fades to plain sky over the last stretch. */
const MIRROR_REACH = [70, 120] as const;
/** The mirror comes in over this long (s) as water comes into view. */
const MIRROR_IN = 0.15;

/**
 * The sea: a drifting ripple map over water that shows its bed in the shallows, with the light net
 * playing on it, foam rolling in, the sun's glitter, and the land upside down in it (`mirror`, the
 * picture's size; 0 for just the sky).
 */
export function OpenSea({ level, color, settings, field }: { level: number; color: string; settings: Pick<OpenSettings, "tier" | "mirror" | "ambientMotion">; field: SeaField }) {
  const normal = useTexture(asset("/textures/world/water-normal.webp")) as Texture;
  const gl = useThree((s) => s.gl);
  const lite = settings.tier === "low";
  const sea = useMemo(() => {
    const map = normal.clone();
    map.wrapS = map.wrapT = RepeatWrapping;
    // About 40 m a repeat: finer tiles band into a grid at a low angle.
    map.repeat.set(120, 120);
    map.needsUpdate = true;
    const look = { name: "open-sea", color, normalMap: map, normalScale: new Vector2(0.3, 0.3) };
    const material = lite ? new MeshLambertMaterial(look) : new MeshStandardMaterial({ ...look, roughness: 1, metalness: 0 });
    const mirror = settings.mirror > 0 ? new Mirror(level, settings.mirror, -0.05) : null;
    material.defines = { ...material.defines, NO_EDGE: "", ...(lite ? { SEA_LITE: "" } : {}), ...(mirror ? { SEA_MIRROR: "" } : {}) };
    const time = { value: 0 };
    const depth = depthTexture(field, level);
    const noise = noiseTexture();
    const net = lite ? null : causticTexture();
    const sky = (hex: string) => new Color(hex).multiplyScalar(1.18);
    const uniforms = {
      uSeaDepth: { value: depth },
      uNoise: { value: noise },
      uSeaGrid: { value: new Vector4(field.originXMilli / 1000, field.originZMilli / 1000, 1000 / field.cellMilli, 1 / (field.cellsX + 1)) },
      uSeaTime: time,
      uSeaSun: { value: new Vector3(...sunDirection(ISLAND_LOOK)) },
      uSeaSunColor: { value: new Color(ISLAND_LOOK.sunColor) },
      uSeaShallow: { value: new Color(ISLAND_LOOK.water.shallow) },
      uSeaSkyLow: { value: sky(MOUNTAIN_COLORS.horizon) },
      uSeaSkyHigh: { value: sky(MOUNTAIN_COLORS.top) },
      uCaustic: { value: net },
      ...mirror?.uniforms,
    };
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vSeaWorld;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSeaWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", SEA_COMMON)
        .replace("#include <map_fragment>", SEA_MAP)
        .replace("#include <opaque_fragment>", SEA_FINISH);
    };
    material.customProgramCacheKey = () => "open-sea";
    const mesh = new Mesh(new PlaneGeometry(4800, 4800), material);
    mesh.name = "open-sea";
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = level;
    // After everything solid but the sky: only water nothing hides is shaded (or counts as seen).
    mesh.renderOrder = 900;
    const eye: { current: Camera | null } = { current: null };
    return { mesh, map, time, depth, noise, net, mirror, seen: mirror ? new Seen(mesh, () => eye.current!) : null, eye, hidden: [mesh], age: 0, fresh: 0, shore: shoreDistances(field, level) };
  }, [normal, level, color, field, lite, settings.mirror]);
  useOwned(
    sea,
    () => {},
    (s) => {
      s.mesh.geometry.dispose();
      (s.mesh.material as Material).dispose();
      s.mirror?.dispose();
      s.seen?.dispose(gl);
      for (const texture of [s.map, s.depth, s.noise, s.net]) texture?.dispose();
    },
  );
  useFrame(({ clock, gl, scene, camera }, delta) => {
    if (settings.ambientMotion) {
      sea.time.value = clock.elapsedTime;
      sea.map.offset.x += delta * 0.0016;
      sea.map.offset.y += delta * 0.0011;
    }
    if (!sea.mirror || !sea.seen) return;
    sea.eye.current = camera;
    const [near, far] = MIRROR_REACH;
    const on = 1 - Math.min(1, Math.max(0, (sea.shore(camera.position.x, camera.position.z) - near) / (far - near)));
    if (on === 0 || !sea.seen.read(gl)) {
      sea.fresh = sea.age = sea.mirror.uniforms.uMirrorOn.value = 0;
      return;
    }
    sea.fresh = Math.min(1, sea.fresh + delta / MIRROR_IN);
    sea.mirror.uniforms.uMirrorOn.value = on * sea.fresh;
    // Rippled water doesn't show that its picture is a frame old: it's laid down where it was taken from.
    if (sea.age <= 0) {
      sea.age = easedNow().mirror;
      sea.mirror.update(gl, scene, camera as PerspectiveCamera, sea.hidden);
    }
    sea.age -= 1;
  });
  return <primitive object={sea.mesh} />;
}
