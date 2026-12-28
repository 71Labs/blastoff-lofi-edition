"use client";
/**
 * The Royale's island for the open world's renderer: game-core's royale world (its heights, ground,
 * buildings, ladders, decks and plants, exactly where the match has them) in the shapes the snowy
 * terrain, buildings and plants draw from, so both islands are the same place to look at. Only the
 * look is decided here; nothing goes back to the match.
 *
 * Built a step at a time (the loading screen keeps moving) and kept for the page.
 */
import { royale } from "@lofi/game-core";
import { useGLTF } from "@react-three/drei";
import { useLoader } from "@react-three/fiber";
import { useEffect, useState } from "react";
import { TextureLoader } from "three";
import { STRUCTURE_MODEL_IDS, worldModel } from "@/game/scene/structure-models";
import { reportLoad } from "@/game/ui/load-progress";
import type { Plant } from "@/game/open-world/foliage-scatter";
import { breathe } from "@/game/open-world/island";
import { STANDINS_URL } from "@/game/open-world/OpenStructures";
import { islandChapter, islandField, islandPlants, islandRoads, type IslandChapter, type IslandField } from "./island-data";
import { buildTerrainChunks, type TerrainChunk } from "@/game/open-world/terrain-chunks";
import { buildSurface, splatCanopy, type Surface } from "@/game/open-world/terrain-surface";

export type { IslandChapter, IslandField } from "./island-data";

export interface IslandData {
  world: royale.World;
  chapter: IslandChapter;
  field: IslandField;
  chunks: TerrainChunk[];
  surface: Surface;
  plants: Plant[];
}

let built: Promise<IslandData> | null = null;

async function build(): Promise<IslandData> {
  for (const id of STRUCTURE_MODEL_IDS) useGLTF.preload(worldModel(id).farUrl, false, true);
  useLoader.preload(TextureLoader, STANDINS_URL);
  await breathe();
  const world = royale.world();
  reportLoad("royale", 0.24);
  await breathe();
  const field = islandField(world);
  const chunks = buildTerrainChunks(field, world.waterLevelMilli);
  reportLoad("royale", 0.3);
  await breathe();
  const surface = buildSurface(field, islandRoads(world));
  const plants = islandPlants(world);
  splatCanopy(
    surface,
    field,
    plants.filter((p) => p.kind !== "bush").map((p) => ({ x: p.x, z: p.z, radius: (p.kind === "fir" ? 4 : 3) * p.scale, weight: p.kind === "fir" ? 0.4 : 0.25 })),
  );
  reportLoad("royale", 0.42);
  await breathe();
  return { world, chapter: islandChapter(world), field, chunks, surface, plants };
}

/** The island once it's built, null until then. */
export function useRoyaleIsland(): IslandData | null {
  const [data, setData] = useState<IslandData | null>(null);
  useEffect(() => {
    let live = true;
    built ??= build();
    void built.then((d) => {
      if (live) setData(d);
    });
    return () => {
      live = false;
    };
  }, []);
  return data;
}
