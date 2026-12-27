"use client";
/**
 * Chapter 1's vehicles (open-vehicles.ts does the per-frame work): the island's car models
 * (scene/vehicle-assets.tsx useCarModels) and its boat, made into the runtime here and
 * updated once a frame after the sim, before the hero (who sits in the car as it's drawn).
 * `runtimeRef` hands the runtime to the hero and the camera.
 */
import { useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { campaign, type openWorld } from "@lofi/game-core";
import { useEffect, useLayoutEffect, useMemo } from "react";
import { BufferAttribute, BufferGeometry, Matrix3, Matrix4, Vector3, type Mesh, type MeshStandardMaterial, type Object3D } from "three";
import type { QualityTier } from "@/game/contracts";
import { paintMap } from "@/game/scene/painted";
import { useCarModels } from "@/game/scene/vehicle-assets";
import { OPEN_VEHICLES_FRAME_PRIORITY, OpenVehiclesRuntime, type BoatModel } from "./open-vehicles";
import { useOwned } from "./use-owned";
import type { OpenWalker } from "./walker";
import { asset } from "@/game/asset";

const BOAT_URL = asset("/models/world/boat.glb");
/** The boat model as built (m: across, tall, long; world-models.json): its bow points +z, the motor hangs off -z. */
const BOAT_SIZE = { w: 2.13, h: 1.596, d: 5.5 };
const NOOP = (): void => {};

function firstMesh(scene: Object3D): Mesh {
  let found: Mesh | null = null;
  scene.traverse((object) => {
    if (!found && (object as Mesh).isMesh) found = object as Mesh;
  });
  if (!found) throw new Error("boat model has no mesh");
  return found;
}

/** The boat fitted to the sim's boat (its length, width and height), standing on y = 0, bow toward +z. */
function boatModel(scene: Object3D, spec: openWorld.VehicleKindRules, tier: QualityTier): BoatModel {
  const mesh = firstMesh(scene);
  mesh.updateWorldMatrix(true, false);
  const fit = new Matrix4().makeScale((spec.widthMilli / 1000) / BOAT_SIZE.w, (spec.heightMilli / 1000) / BOAT_SIZE.h, (spec.lengthMilli / 1000) / BOAT_SIZE.d);
  const transform = fit.multiply(mesh.matrixWorld);
  const normalMatrix = new Matrix3().getNormalMatrix(transform);
  const source = mesh.geometry;
  const geometry = new BufferGeometry();
  const position = source.getAttribute("position");
  const positions = new Float32Array(position.count * 3);
  const v = new Vector3();
  let minY = Number.POSITIVE_INFINITY;
  for (let i = 0; i < position.count; i += 1) {
    v.fromBufferAttribute(position, i).applyMatrix4(transform);
    positions.set([v.x, v.y, v.z], i * 3);
    minY = Math.min(minY, v.y);
  }
  // Its keel on y = 0.
  for (let i = 1; i < positions.length; i += 3) positions[i] = positions[i]! - minY;
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  const normal = source.getAttribute("normal");
  if (normal) {
    const normals = new Float32Array(normal.count * 3);
    for (let i = 0; i < normal.count; i += 1) {
      v.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize();
      normals.set([v.x, v.y, v.z], i * 3);
    }
    geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  }
  const uv = source.getAttribute("uv");
  if (uv) geometry.setAttribute("uv", uv.clone());
  const index = source.getIndex();
  if (index) geometry.setIndex(index.clone());
  geometry.computeBoundingSphere();
  const material = (mesh.material as MeshStandardMaterial).clone();
  material.name = "open-boat";
  material.onBeforeCompile = paintMap;
  material.customProgramCacheKey = () => "open-boat-painted";
  if (tier === "low") material.normalMap = null;
  return { geometry, material };
}

export function OpenVehicles({
  walker,
  tier,
  shadows,
  reducedMotion,
  runtimeRef,
}: {
  walker: OpenWalker;
  tier: QualityTier;
  /** The sun casts shadows (high): the vehicles cast them too, and need no blob. */
  shadows: boolean;
  reducedMotion: boolean;
  runtimeRef: { current: OpenVehiclesRuntime | null };
}) {
  const models = useCarModels(tier);
  const boatScene = useGLTF(BOAT_URL, false, true).scene;
  const runtime = useMemo(() => {
    const boat = boatModel(boatScene, campaign.CAMPAIGN_VEHICLE_RULES.kinds.boat, tier);
    return new OpenVehiclesRuntime(models, boat, walker.chapter, campaign.CAMPAIGN_VEHICLE_RULES);
  }, [models, boatScene, walker, tier]);
  useLayoutEffect(() => {
    runtimeRef.current = runtime;
    return () => {
      if (runtimeRef.current === runtime) runtimeRef.current = null;
    };
  }, [runtime, runtimeRef]);
  // Disposed when let go for good (not on StrictMode's mount, clean up, mount: use-owned.ts).
  useOwned(runtime, NOOP, (r) => r.dispose());
  useEffect(() => {
    runtime.reducedMotion = reducedMotion;
    runtime.tier = tier;
    runtime.castShadows = shadows;
  }, [runtime, reducedMotion, tier, shadows]);

  useFrame(({ camera }, delta) => runtime.update(walker, camera, delta, !shadows), OPEN_VEHICLES_FRAME_PRIORITY);

  return <primitive object={runtime.root} />;
}

useGLTF.preload(BOAT_URL, false, true);
