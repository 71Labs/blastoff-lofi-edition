"use client";
/**
 * Chapter 1's structures in the open world.
 *
 * Models: every structure of an island kind with a model (houses, huts, hangars, tanks, towers,
 * lamps... and the rocket and its gantry at the story's 75 m) is fitted and placed by the island's
 * structure-models.ts (through `islandStructure`, a campaign structure as campaign.Structure) and
 * drawn in one BatchedMesh with one atlas: each frame
 * StructureLods gives each instance the full model near, the far copy further out, or nothing
 * past its draw distance. The island opens with the full models round you; the others come in as
 * you play (building-detail.ts), and till then a building is its far copy, its colours off one
 * small sheet of them all. Ranges by size: the small props stop soonest, buildings later, and the
 * landmarks (anything 12 m or taller: the rocket, gantry, towers, stacks) draw across the island.
 *
 * Greybox: the rest (greybox.ts) in three merged meshes: matte, metal and the glow (the
 * lighthouse's lamp room, the crane's cab). Windows: warm light in the
 * houses' street-side windows (one merged unlit mesh).
 */
import { lamp } from "@/game/scene/light";
import type { campaign } from "@lofi/game-core";
import { useGLTF } from "@react-three/drei";
import { useLoader, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import { BatchedMesh, DoubleSide, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, TextureLoader, Vector2, Vector3, type BufferGeometry, type Object3D } from "three";
import { asset } from "@/game/asset";
import { PAINT_2D } from "@/game/canvas-2d";
import { MeshBuilder } from "@/game/scene/builder";
import type { CullRegistry } from "@/game/scene/culled-instances";
import { FLAT_NORMAL, SURFACES, atlasTexture, drawAtlas, firstMaterial, type Drawable } from "@/game/scene/structure-atlas";
import { StructureLods, packTiles, patchSurface, type LodInstance } from "@/game/scene/structure-batch";
import { STRUCTURE_MODEL_IDS, placeStructureModel, worldModel, type StructureModelId } from "@/game/scene/structure-models";
import { batchGeometry, bringInDetail, putTile } from "./building-detail";
import { HEAD_START, islandStructure, metresToFull, openingModels, placementsByModel, type Place } from "./building-order";
import { buildGreybox } from "./greybox";
import { hash2 } from "./terrain-surface";
import type { OpenSettings } from "./settings";
import { castStill, stillChanged } from "./sun-shadow";
import { addSnow } from "@/game/scene/snow-cover";
import { useOwned } from "./use-owned";
import { glow } from "../scene/glow";

type Chapter = Pick<campaign.ChapterWorld, "structures" | "climbs" | "piers" | "traversal">;

/** The normal maps' tiles, to the colours'. */
const NORMAL_SCALE = 0.5;

/** A model's tile (px): its picture's size, at the tier's scale. */
function tileSize(id: StructureModelId, settings: OpenSettings): number {
  return 2 ** Math.round(Math.log2(Math.max(64, (worldModel(id).texture * settings.modelTexture) / 1024)));
}

/** A loaded model's colour and normal pictures. */
function pictures(scene: Object3D | null): { map: Drawable | null; normal: Drawable | null } {
  const material = scene && firstMaterial(scene);
  return { map: (material?.map?.image ?? null) as Drawable | null, normal: (material?.normalMap?.image ?? null) as Drawable | null };
}

/** Where a placed model's middle is (its level goes by the distance to it). */
function middle(geometry: BufferGeometry, matrix: Matrix4): { x: number; y: number; z: number } {
  const { x, y, z } = geometry.boundingSphere!.center.clone().applyMatrix4(matrix);
  return { x, y, z };
}

/** Every model's colours at 128 px, in STRUCTURE_MODEL_IDS order, six a row (scripts/world/standins.py). */
export const STANDINS_URL = asset("/textures/world/standins.webp");
const STANDIN = { size: 128, columns: 6 };

/** The full models that came in during play, kept for when the batch is built again (another quality, a GPU reset). */
const arrived = new Map<StructureModelId, Object3D>();

/** One model's square of the stand-ins' sheet. */
function standin(sheet: Drawable, id: StructureModelId): HTMLCanvasElement {
  const { size, columns } = STANDIN;
  const at = STRUCTURE_MODEL_IDS.indexOf(id);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  canvas.getContext("2d", PAINT_2D)!.drawImage(sheet, (at % columns) * size, Math.floor(at / columns) * size, size, size, 0, 0, size, size);
  return canvas;
}

/** `places`: where you can be as it opens. `focus`: where you are (it moves). `later`: the island is up, so the other full models can come. */
export function OpenStructures({ chapter, settings, sets, places, focus, later }: { chapter: Chapter; settings: OpenSettings; sets: CullRegistry; places: readonly Place[]; focus: Place; later: boolean }) {
  const gl = useThree((state) => state.gl);
  const placements = useMemo(() => placementsByModel(chapter, settings.cull), [chapter, settings]);
  // The full models it opens with: chosen as it mounts, so the hooks are the same on every render.
  const [first] = useState(() => openingModels(placements, [focus, ...places]));
  const fars = STRUCTURE_MODEL_IDS.map((id) => useGLTF(worldModel(id).farUrl, false, true).scene);
  const nears = first.map((id) => useGLTF(worldModel(id).url, false, true).scene);
  const sheet = useLoader(TextureLoader, STANDINS_URL).image as Drawable;
  const sceneKey = [...fars, ...nears].map((scene) => scene.uuid).join();

  const resources = useMemo(() => {
    const used = STRUCTURE_MODEL_IDS.flatMap((id, i) => (placements.has(id) ? [{ id, far: fars[i]!, near: nears[first.indexOf(id)] ?? arrived.get(id) ?? null }] : []));
    const atlas = packTiles(used.map((m) => tileSize(m.id, settings)));
    const tiles = used.map((m, i) => ({ ...pictures(m.near), rect: atlas.rects[i]!, grade: SURFACES[m.id].grade }));
    const anisotropy = Math.min(gl.capabilities.getMaxAnisotropy(), settings.tier === "low" ? 2 : 4);
    const map = atlasTexture(drawAtlas(atlas.width, atlas.height, tiles.map((t, i) => ({ image: t.map ?? standin(sheet, used[i]!.id), rect: t.rect, grade: t.grade })), 1, "#808080"), true, anisotropy);
    const normalMap = settings.modelNormals ? atlasTexture(drawAtlas(atlas.width, atlas.height, tiles.map((t) => ({ image: t.normal, rect: t.rect })), NORMAL_SCALE, FLAT_NORMAL), false, anisotropy) : null;

    const material = patchSurface(
      new MeshStandardMaterial({
        name: "open-structure-models",
        map,
        normalMap,
        // As glTF's normals are read (y down).
        normalScale: new Vector2(1, -1),
        envMapIntensity: settings.envIntensity,
      }),
    );
    const prepared = used.map((m, i) => ({ id: m.id, near: m.near ? batchGeometry(m.id, m.near, atlas.rects[i]!, atlas) : null, far: batchGeometry(m.id, m.far, atlas.rects[i]!, atlas) }));
    const instanceCount = prepared.reduce((sum, p) => sum + placements.get(p.id)!.length, 0);
    // Room for every full model, here or to come.
    const vertexCount = prepared.reduce((sum, p) => sum + (p.near?.getAttribute("position").count ?? worldModel(p.id).vertices) + p.far.getAttribute("position").count, 0);
    const indexCount = prepared.reduce((sum, p) => sum + (p.near?.getIndex()!.count ?? worldModel(p.id).triangles * 3) + p.far.getIndex()!.count, 0);
    const mesh = new BatchedMesh(instanceCount, vertexCount, indexCount, material);
    mesh.name = "open-structure-models";
    if (settings.shadows) castStill(mesh);
    mesh.receiveShadow = settings.shadows;
    mesh.perObjectFrustumCulled = true;
    mesh.sortObjects = true;
    mesh.frustumCulled = false;

    const instances = new Map<StructureModelId, LodInstance[]>();
    for (const p of prepared) {
      const far = mesh.addGeometry(p.far);
      const near = p.near ? mesh.addGeometry(p.near) : far;
      instances.set(
        p.id,
        placements.get(p.id)!.map(({ placement, range }) => {
          const instance = mesh.addInstance(near);
          mesh.setMatrixAt(instance, placement.matrix);
          return { instance, near, far, ...middle(p.near ?? p.far, placement.matrix), range };
        }),
      );
      p.near?.dispose();
      p.far.dispose();
    }
    const missing = new Set(prepared.filter((p) => !p.near).map((p) => p.id));
    return { mesh, material, map, normalMap, atlas, rects: new Map(used.map((m, i) => [m.id, atlas.rects[i]!])), instances, missing, lods: new StructureLods(mesh, [...instances.values()].flat()) };
    // `sceneKey` stands for `fars` and `nears` (the same cached scenes, in new arrays each render).
  }, [sceneKey, placements, settings, gl, sheet]);

  useOwned(
    resources,
    (r) => {
      sets.add(r.lods);
      // Upload now (behind the loading screen), not on the first frame they're seen.
      gl.initTexture(r.map);
      if (r.normalMap) gl.initTexture(r.normalMap);
    },
    (r) => {
      sets.delete(r.lods);
      r.mesh.dispose();
      r.material.dispose();
      r.map.dispose();
      r.normalMap?.dispose();
    },
  );

  useEffect(() => {
    if (!later || resources.missing.size === 0) return undefined;
    const r = resources;
    /** One full model into the batch, a step a frame. */
    function* arrive(id: StructureModelId, scene: Object3D) {
      const rect = r.rects.get(id)!;
      const geometry = batchGeometry(id, scene, rect, r.atlas);
      yield;
      const near = r.mesh.addGeometry(geometry);
      yield;
      const { map, normal } = pictures(scene);
      for (const [atlas, image, scale] of [[r.map, map, 1], [r.normalMap, normal, NORMAL_SCALE]] as const) {
        if (!atlas || !image) continue;
        const tile = atlasTexture(drawAtlas(rect.size, rect.size, [{ image, rect: { x: 0, y: 0, size: rect.size }, grade: atlas === r.map ? SURFACES[id].grade : undefined }], scale, null), atlas === r.map, 1);
        yield;
        putTile(gl, atlas, tile, rect.x * scale, rect.y * scale);
        tile.dispose();
        yield;
      }
      const placed = placements.get(id)!;
      r.instances.get(id)!.forEach((item, i) => Object.assign(item, { near }, middle(geometry, placed[i]!.placement.matrix)));
      geometry.dispose();
      arrived.set(id, scene);
      r.missing.delete(id);
      // New levels: these hold theirs until you've moved.
      sets.delete(r.lods);
      r.lods = new StructureLods(r.mesh, [...r.instances.values()].flat());
      sets.add(r.lods);
      // You got there first: its shadow is the far copy's.
      if (metresToFull(placed, focus.x, focus.z) < HEAD_START) stillChanged();
    }
    return bringInDetail({ placements, missing: r.missing, you: focus, arrive });
  }, [later, resources, placements, focus, sets, gl]);

  return (
    <>
      <primitive object={resources.mesh} />
      <OpenGreybox chapter={chapter} settings={settings} />
      <OpenWindows chapter={chapter} settings={settings} />
    </>
  );
}

/**
 * Warm light in the houses' street-side windows (model metres: across, up, the window's width
 * and height), measured off each model's front: lamps lit in most, a few dark.
 */
const WINDOWS: Partial<Record<StructureModelId, readonly [number, number, number, number][]>> = {
  "house-a": [
    [-2.2, 4.6, 0.9, 1.1],
    [0, 4.6, 0.9, 1.1],
    [2.2, 4.6, 0.9, 1.1],
    [-2.2, 1.85, 0.9, 1.1],
    [2.2, 1.85, 0.9, 1.1],
  ],
  "house-b": [
    [-2.2, 4.5, 0.75, 1.15],
    [2.2, 4.5, 0.75, 1.15],
    [-2.2, 1.85, 0.75, 1.15],
    [2.2, 1.85, 0.75, 1.15],
  ],
  "house-c": [
    [-1.5, 4.6, 1.0, 0.8],
    [1.5, 4.6, 1.0, 0.8],
  ],
  "house-d": [
    [-1.65, 1.95, 0.75, 1.1],
    [1.65, 1.95, 0.75, 1.1],
  ],
};

const WINDOW_LIGHTS = ["#ffb45e", "#ffc77a", "#f2a052", "#ffd391"] as const;

function OpenWindows({ chapter, settings }: { chapter: Chapter; settings: OpenSettings }) {
  const mesh = useMemo(() => {
    const b = new MeshBuilder();
    const quad = new PlaneGeometry(1, 1);
    const local = new Matrix4();
    const climbs = new Map(chapter.climbs.map((climb) => [climb.structureIndex, climb]));
    chapter.structures.forEach((s, index) => {
      const structure = islandStructure(s);
      if (!structure) return;
      const placement = placeStructureModel(structure, climbs.get(index));
      const windows = placement ? WINDOWS[placement.id] : undefined;
      if (!placement || !windows) return;
      const front = worldModel(placement.id).size.d / 2 + 0.045;
      windows.forEach(([x, y, w, h], k) => {
        const roll = hash2(s.x, s.z + k * 13, 91);
        // A few rooms are dark.
        if (roll < 0.22) return;
        local.makeTranslation(x, y, front).scale(new Vector3(w, h, 1));
        b.add(quad, new Matrix4().multiplyMatrices(placement.matrix, local), WINDOW_LIGHTS[Math.floor(roll * 97) % WINDOW_LIGHTS.length]!);
      });
    });
    quad.dispose();
    if (b.vertexCount === 0) return null;
    // Additive, and only from a little way off: close up the model's own window shows; from
    // down the street or across the island the houses read as lit.
    const material = new MeshBasicMaterial({ name: "open-windows", vertexColors: true, toneMapped: false, side: DoubleSide, forceSinglePass: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying float vOwFar;").replace("#include <project_vertex>", "#include <project_vertex>\nvOwFar = smoothstep(22.0, 55.0, -mvPosition.z);");
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vOwFar;").replace("#include <opaque_fragment>", "outgoingLight *= vOwFar * 0.85;\n#include <opaque_fragment>");
    };
    material.customProgramCacheKey = () => "open-windows";
    const m = new Mesh(b.build(), glow(material, 0.5));
    m.name = "open-windows";
    m.matrixAutoUpdate = false;
    return m;
  }, [chapter]);
  useOwned(
    mesh,
    () => {},
    (m) => {
      if (!m) return;
      m.geometry.dispose();
      (m.material as MeshBasicMaterial).dispose();
    },
  );
  void settings;
  return mesh ? <primitive object={mesh} /> : null;
}

function OpenGreybox({ chapter, settings }: { chapter: Chapter; settings: OpenSettings }) {
  const meshes = useMemo(() => {
    const geometry = buildGreybox(chapter);
    const matte = new MeshStandardMaterial({ name: "open-greybox-matte", vertexColors: true, roughness: 0.86, metalness: 0, envMapIntensity: settings.envIntensity });
    const metal = new MeshStandardMaterial({ name: "open-greybox-metal", vertexColors: true, roughness: 0.48, metalness: 0.35, envMapIntensity: settings.envIntensity });
    for (const material of [matte, metal]) {
      material.onBeforeCompile = (shader) => addSnow(shader, 0.8);
      material.customProgramCacheKey = () => "open-greybox-snow-v1";
    }
    const glow = lamp(new MeshBasicMaterial({ name: "open-greybox-glow", vertexColors: true, toneMapped: false }), 0.8);
    const make = (g: BufferGeometry, m: MeshStandardMaterial | MeshBasicMaterial, name: string, shadows: boolean) => {
      const mesh = new Mesh(g, m);
      mesh.name = name;
      if (shadows && settings.shadows) castStill(mesh);
      mesh.receiveShadow = shadows && settings.shadows;
      mesh.matrixAutoUpdate = false;
      return mesh;
    };
    return [
      make(geometry.matte, matte, "open-greybox-matte", true),
      make(geometry.metal, metal, "open-greybox-metal", true),
      make(geometry.glow, glow, "open-greybox-glow", false),
    ];
  }, [chapter, settings]);
  useOwned(
    meshes,
    () => {},
    (list) => {
      for (const mesh of list) {
        mesh.geometry.dispose();
        (mesh.material as MeshStandardMaterial).dispose();
      }
    },
  );
  return (
    <>
      {meshes.map((mesh) => (
        <primitive key={mesh.uuid} object={mesh} />
      ))}
    </>
  );
}
