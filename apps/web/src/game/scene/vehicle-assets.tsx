"use client";

/**
 * The cars' models (vehicle-models.ts) loaded and made ready to instance:
 *
 *   VehicleAssetGate   suspends until every car GLB is in, outside the Canvas, one useGLTF
 *                      call per URL
 *   preloadCarModels   starts those downloads at once, so they load beside the island's
 *   useCarModels       each kind's near and far geometry, fitted to the sim's size and baked
 *                      into the car's frame (float positions in metres, so instance matrices
 *                      are just where the car is), and one material per kind cloned from its
 *                      model: on the low tier without its normal map; for the closed models
 *                      (windows painted on), double-sided with the window glass cut out and the
 *                      hull's inside darkened, so the driver shows through the windows
 *
 * The meshopt-compressed GLBs keep quantized positions and normals; the copies made here are
 * small (about 9k triangles a near model, 1.5k a far one).
 */
import { useGLTF } from "@react-three/drei";
import { useMemo } from "react";
import { BufferAttribute, BufferGeometry, DoubleSide, Matrix3, Matrix4, Vector3, Vector4, type Material, type Mesh, type MeshStandardMaterial, type Object3D } from "three";
import { openWorld } from "@lofi/game-core";
import type { QualityTier } from "@/game/contracts";
import { paintMap } from "./painted";
import { CAR_MODEL_URLS, VEHICLE_KINDS, carLayout, type CarLayout, type VehicleKind } from "./vehicle-models";

/** One kind ready to instance. */
export interface CarModel {
  layout: CarLayout;
  near: BufferGeometry;
  far: BufferGeometry;
  material: Material;
}

export type CarModels = Readonly<Record<VehicleKind, CarModel>>;

/** Every kind's fitted geometry and material (the caller owns them: disposeCarModels). */
export function useCarModels(tier: QualityTier): CarModels {
  const scenes = {
    sports: [useGLTF(CAR_MODEL_URLS.sports.near, false, true).scene, useGLTF(CAR_MODEL_URLS.sports.far, false, true).scene],
    muscle: [useGLTF(CAR_MODEL_URLS.muscle.near, false, true).scene, useGLTF(CAR_MODEL_URLS.muscle.far, false, true).scene],
    suv: [useGLTF(CAR_MODEL_URLS.suv.near, false, true).scene, useGLTF(CAR_MODEL_URLS.suv.far, false, true).scene],
    pickup: [useGLTF(CAR_MODEL_URLS.pickup.near, false, true).scene, useGLTF(CAR_MODEL_URLS.pickup.far, false, true).scene],
    truck: [useGLTF(CAR_MODEL_URLS.truck.near, false, true).scene, useGLTF(CAR_MODEL_URLS.truck.far, false, true).scene],
  } as const;
  const key = VEHICLE_KINDS.map((kind) => scenes[kind].map((scene) => scene.uuid).join(",")).join(";");
  // Keyed on the loaded scenes' identities (the object round them is new each render).
  return useMemo(() => buildCarModels(scenes, tier), [key, tier]);
}

/** Builds every kind from its loaded scenes (near, far). */
function buildCarModels(scenes: Readonly<Record<VehicleKind, readonly [Object3D, Object3D]>>, tier: QualityTier): CarModels {
  const rules = openWorld.OPEN_WORLD_VEHICLE_RULES_V1;
  const out = {} as Record<VehicleKind, CarModel>;
  for (const kind of VEHICLE_KINDS) {
    const layout = carLayout(rules, kind);
    const [nearScene, farScene] = scenes[kind];
    const nearMesh = firstMesh(nearScene);
    out[kind] = {
      layout,
      near: fittedGeometry(nearMesh, layout),
      far: fittedGeometry(firstMesh(farScene), layout),
      material: carMaterial(nearMesh.material as MeshStandardMaterial, layout, tier),
    };
  }
  return out;
}

export function disposeCarModels(models: CarModels): void {
  for (const kind of VEHICLE_KINDS) {
    models[kind].near.dispose();
    models[kind].far.dispose();
    models[kind].material.dispose();
  }
}

function firstMesh(scene: Object3D): Mesh {
  let found: Mesh | null = null;
  scene.traverse((object) => {
    if (!found && (object as Mesh).isMesh) found = object as Mesh;
  });
  if (!found) throw new Error("car model has no mesh");
  return found;
}

/**
 * The mesh's geometry in the car's frame: its node transform (the GLB's dequantizing scale and
 * lift) and the fit to the sim's size baked in, positions and normals as floats.
 */
function fittedGeometry(mesh: Mesh, layout: CarLayout): BufferGeometry {
  mesh.updateWorldMatrix(true, false);
  const transform = new Matrix4().makeScale(layout.fit.x, layout.fit.y, layout.fit.z).multiply(mesh.matrixWorld);
  const normalMatrix = new Matrix3().getNormalMatrix(transform);
  const source = mesh.geometry;
  const geometry = new BufferGeometry();
  const position = source.getAttribute("position");
  const positions = new Float32Array(position.count * 3);
  const v = new Vector3();
  for (let i = 0; i < position.count; i += 1) {
    v.fromBufferAttribute(position, i).applyMatrix4(transform);
    positions[i * 3] = v.x;
    positions[i * 3 + 1] = v.y;
    positions[i * 3 + 2] = v.z;
  }
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  const normal = source.getAttribute("normal");
  if (normal) {
    const normals = new Float32Array(normal.count * 3);
    for (let i = 0; i < normal.count; i += 1) {
      v.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize();
      normals[i * 3] = v.x;
      normals[i * 3 + 1] = v.y;
      normals[i * 3 + 2] = v.z;
    }
    geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  }
  const uv = source.getAttribute("uv");
  if (uv) geometry.setAttribute("uv", uv.clone());
  const index = source.getIndex();
  if (index) geometry.setIndex(index.clone());
  geometry.computeBoundingSphere();
  return geometry;
}

/** The glass cut and the darkened inside (see the header), after the colour map is sampled. */
const GLASS_FRAGMENT = /* glsl */ `
#include <map_fragment>
{
  vec3 glassAt = vCarLocal;
  if (all(greaterThan(glassAt, uGlassMin)) && all(lessThan(glassAt, uGlassMax))) {
    // Judged on a blurred read of the map, so a pane's grain doesn't speckle the cut.
    vec3 tone = pow(max(texture2D(map, vMapUv, 2.5).rgb, vec3(0.0)), vec3(1.0 / 2.2));
    float hi = max(tone.r, max(tone.g, tone.b));
    float lo = min(tone.r, min(tone.g, tone.b));
    if (tone.g - tone.r > uGlassKey.x && tone.b - tone.r > uGlassKey.y && hi > uGlassKey.z && hi < uGlassKey.w && hi - lo < uGlassSaturation) discard;
  }
  if (!gl_FrontFacing) diffuseColor.rgb *= 0.12;
}
`;

function carMaterial(source: MeshStandardMaterial, layout: CarLayout, tier: QualityTier): MeshStandardMaterial {
  const material = source.clone();
  material.name = `island-car-${layout.kind}`;
  // Phones on the low tier: the colour and its roughness, no normal map (one texture less to upload and sample).
  if (tier === "low") material.normalMap = null;
  const glass = layout.glass;
  if (glass) {
    material.side = DoubleSide;
    material.defines = { ...material.defines, CAR_GLASS: "" };
    const uniforms = {
      uGlassMin: { value: new Vector3(glass.box.minX, glass.box.minY, glass.box.minZ) },
      uGlassMax: { value: new Vector3(glass.box.maxX, glass.box.maxY, glass.box.maxZ) },
      uGlassKey: { value: new Vector4(glass.green, glass.blue, glass.minValue, glass.maxValue) },
      uGlassSaturation: { value: glass.saturation },
    };
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uGlassMin = uniforms.uGlassMin;
      shader.uniforms.uGlassMax = uniforms.uGlassMax;
      shader.uniforms.uGlassKey = uniforms.uGlassKey;
      shader.uniforms.uGlassSaturation = uniforms.uGlassSaturation;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vCarLocal;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvCarLocal = transformed;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vCarLocal;\nuniform vec3 uGlassMin;\nuniform vec3 uGlassMax;\nuniform vec4 uGlassKey;\nuniform float uGlassSaturation;")
        .replace("#include <map_fragment>", GLASS_FRAGMENT);
      paintMap(shader);
    };
    // One program for every closed model: the key and box are uniforms.
    material.customProgramCacheKey = () => "island-car-glass-painted";
  } else {
    material.onBeforeCompile = paintMap;
    material.customProgramCacheKey = () => "island-car-painted";
  }
  return material;
}
