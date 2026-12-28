"use client";
/**
 * The Royale's island, drawn by the open world's kit (terrain, sea, buildings, plants) from the
 * match's own data (island.ts), with its boulders and its frozen falls. One part per child, so
 * Stages can mount them a turn at a time.
 */
import { useFrame } from "@react-three/fiber";
import { royale } from "@lofi/game-core";
import { useMemo } from "react";
import { Mesh, MeshLambertMaterial, MeshStandardMaterial } from "three";
import { useOwned } from "@/game/open-world/use-owned";
import type { OpenSettings } from "@/game/open-world/settings";
import { castStill } from "@/game/open-world/sun-shadow";
import { CullView, CulledInstances, type CullRegistry } from "@/game/scene/culled-instances";
import { patchFoliageMaterial, type SharedUniforms } from "@/game/scene/foliage-material";
import { drapedRunway } from "@/game/open-world/outpost-art";
import { boulder, frozenFalls, placeRocks } from "./ice-rocks";
import type { IslandData } from "./island";

/** Boulders and ledges: they're cover, so every tier draws them all, as far as its trees. */
export function RoyaleRocks({ data, settings, shared, sets }: { data: IslandData; settings: OpenSettings; shared: SharedUniforms; sets: CullRegistry }) {
  const rocks = useMemo(() => {
    const geometry = boulder();
    geometry.computeBoundingSphere();
    const { center, radius } = geometry.boundingSphere!;
    const placed = placeRocks(data.world, { cy: center.y, radius: radius + Math.hypot(center.x, center.z) });
    // The plants' material: rock between you and the camera dissolves as leaves do.
    const material = patchFoliageMaterial(new MeshLambertMaterial({ name: "royale-rock", vertexColors: true, flatShading: true }), shared);
    const range = { ...settings.cull.tree, lodDistance: 0, drawDistance: Math.max(260, settings.cull.tree.drawDistance) };
    const set = new CulledInstances("royale-rock", placed.matrices, placed.spheres, null, [[{ geometry, material }]], { cast: false, receive: settings.shadows }, range);
    if (settings.shadows) for (const mesh of set.meshes) castStill(mesh);
    return { geometry, material, set };
  }, [data, settings, shared]);
  useOwned(
    rocks,
    (r) => sets.add(r.set),
    (r) => {
      sets.delete(r.set);
      r.set.dispose();
      r.geometry.dispose();
      r.material.dispose();
    },
  );
  return (
    <group name="royale-rocks">
      {rocks.set.meshes.map((mesh) => (
        <primitive key={mesh.uuid} object={mesh} />
      ))}
    </group>
  );
}

export function FrozenFalls({ data, settings }: { data: IslandData; settings: OpenSettings }) {
  const mesh = useMemo(() => {
    const material = new MeshStandardMaterial({ name: "royale-frozen-falls", vertexColors: true, flatShading: true, roughness: 0.18, metalness: 0, envMapIntensity: settings.envIntensity * 1.6 });
    const m = new Mesh(frozenFalls(data.world.falls), material);
    m.name = "royale-frozen-falls";
    m.receiveShadow = settings.shadows;
    if (settings.shadows) castStill(m);
    return m;
  }, [data, settings]);
  useOwned(
    mesh,
    () => {},
    (m) => {
      m.geometry.dispose();
      (m.material as MeshStandardMaterial).dispose();
    },
  );
  return <primitive object={mesh} />;
}

/** The airstrip, laid over the ground. */
export function Runway({ data, settings }: { data: IslandData; settings: OpenSettings }) {
  const mesh = useMemo(() => {
    const strip = data.chapter.structures.find((s) => s.kind === "runway");
    if (!strip) return null;
    const ground = (x: number, z: number): number => royale.heightAtMilli(Math.round(x * 1000), Math.round(z * 1000)) / 1000;
    const m = new Mesh(drapedRunway(strip, ground), new MeshStandardMaterial({ name: "royale-runway", vertexColors: true, roughness: 0.92, envMapIntensity: settings.envIntensity, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    m.name = "royale-runway";
    m.receiveShadow = settings.shadows;
    return m;
  }, [data, settings]);
  useOwned(
    mesh,
    () => {},
    (m) => {
      m?.geometry.dispose();
      (m?.material as MeshStandardMaterial | undefined)?.dispose();
    },
  );
  return mesh ? <primitive object={mesh} /> : null;
}

/** Picks what each instanced set draws, from this frame's view (after the camera, before the render), and runs the wind. */
export function IslandCull({ sets, shared, moving }: { sets: CullRegistry; shared: SharedUniforms; moving: boolean }) {
  const view = useMemo(() => new CullView(), []);
  useFrame((state) => {
    if (moving) shared.uTime.value = state.clock.elapsedTime;
    view.update(state.camera);
    sets.update(view);
  });
  return null;
}
