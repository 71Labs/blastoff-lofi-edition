"use client";
/**
 * The open world's plants (foliage-scatter.ts), built in code (scene/foliage-meshes.ts) as solid
 * vertex-coloured shapes: nothing to download, no textures and no see-through leaves, which are
 * what a phone's GPU pays most for. Drawn through CulledInstances: each frame only the plants in
 * view and within the tier's draw distance go to the GPU, the far ones as a coarse copy. The tier
 * keeps a share of each kind (settings.plantKeep, by each plant's roll).
 */
import { useMemo } from "react";
import { Matrix4, MeshLambertMaterial, Quaternion, Sphere, Vector3 } from "three";
import { CulledInstances, type CullRegistry, type CulledPart } from "@/game/scene/culled-instances";
import { patchFoliageMaterial, type SharedUniforms } from "@/game/scene/foliage-material";
import { buildFoliageGeometry } from "@/game/scene/foliage-meshes";
import type { Plant, PlantKind } from "./foliage-scatter";
import type { OpenSettings } from "./settings";
import { Stages } from "./Stages";
import { castStill } from "./sun-shadow";
import { useOwned } from "./use-owned";

type Props = { plants: readonly Plant[]; settings: OpenSettings; shared: SharedUniforms; sets: CullRegistry };

/** Which shape each kind draws, how wide and tall against it, and how deep its foot sits (m). */
const SHAPES: Record<PlantKind, { shape: "pine" | "fir" | "bush"; far: "pineFar" | "firFar" | null; wide: number; tall: number; sink: number }> = {
  pine: { shape: "pine", far: "pineFar", wide: 0.92, tall: 1, sink: 0.1 },
  fir: { shape: "fir", far: "firFar", wide: 1.2, tall: 1.3, sink: 0.1 },
  bush: { shape: "bush", far: null, wide: 0.8, tall: 0.8, sink: 0.05 },
};

export function OpenFoliage(props: Props) {
  return (
    <Stages>
      <Kind {...props} kind="pine" />
      <Kind {...props} kind="fir" />
      <Kind {...props} kind="bush" />
    </Stages>
  );
}

function Kind({ plants, settings, shared, sets, kind }: Props & { kind: PlantKind }) {
  const resources = useMemo(() => {
    const { shape, far, wide, tall, sink } = SHAPES[kind];
    const material = patchFoliageMaterial(new MeshLambertMaterial({ name: `open-${kind}`, vertexColors: true }), shared);
    const parts: CulledPart[] = [shape, far].flatMap((id) => (id ? [{ geometry: buildFoliageGeometry(id), material }] : []));
    parts[0]!.geometry.computeBoundingBox();
    const local = parts[0]!.geometry.boundingBox!.getBoundingSphere(new Sphere());

    const mine = plants.filter((p) => p.kind === kind && p.keep < settings.plantKeep[kind]);
    const matrices = new Float32Array(mine.length * 16);
    const spheres = new Float32Array(mine.length * 4);
    const matrix = new Matrix4();
    const position = new Vector3();
    const scale = new Vector3();
    const rotation = new Quaternion();
    const up = new Vector3(0, 1, 0);
    const offset = new Vector3();
    mine.forEach((plant, i) => {
      position.set(plant.x, plant.y - sink, plant.z);
      rotation.setFromAxisAngle(up, plant.turn);
      scale.set(plant.scale * wide, plant.scale * tall, plant.scale * wide);
      matrix.compose(position, rotation, scale).toArray(matrices, i * 16);
      offset.copy(local.center).multiply(scale).applyQuaternion(rotation).add(position).toArray(spheres, i * 4);
      spheres[i * 4 + 3] = local.radius * plant.scale * Math.max(wide, tall);
    });
    const set = new CulledInstances(`open-${kind}`, matrices, spheres, null, parts.map((part) => [part]), { cast: false, receive: settings.shadows }, kind === "bush" ? settings.cull.bush : settings.cull.tree);
    if (settings.shadows) for (const mesh of set.meshes) castStill(mesh);
    return { parts, material, set };
  }, [settings, plants, shared, kind]);

  useOwned(
    resources,
    (r) => sets.add(r.set),
    (r) => {
      sets.delete(r.set);
      r.set.dispose();
      for (const { geometry } of r.parts) geometry.dispose();
      r.material.dispose();
    },
  );

  return (
    <group name={`open-${kind}`}>
      {resources.set.meshes.map((mesh) => (
        <primitive key={mesh.uuid} object={mesh} />
      ))}
    </group>
  );
}
