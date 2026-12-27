"use client";
/**
 * Builds the island's data a step at a time, giving the page a turn between steps, so the loading
 * screen keeps moving and a slow phone never freezes on one long block of work: the chapter's
 * world (game-core), the terrain's chunks, the ground's textures, the plants. Built once per page
 * and kept: React's development double-mount, a rebuilt canvas or coming back reuses it.
 */
import { campaign } from "@lofi/game-core";
import { useGLTF } from "@react-three/drei";
import { useLoader } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import { TextureLoader } from "three";
import { reportLoad } from "@/game/ui/load-progress";
import { STRUCTURE_MODEL_IDS, worldModel } from "@/game/scene/structure-models";
import { openingModels, placementsByModel, type Place } from "./building-order";
import { scatterPlants, type Plant } from "./foliage-scatter";
import { STANDINS_URL } from "./OpenStructures";
import type { OpenSettings } from "./settings";
import { buildTerrainChunks, type TerrainChunk } from "./terrain-chunks";
import { buildSurface, splatCanopy, type Surface } from "./terrain-surface";

export interface WorldData {
  chapter: campaign.ChapterWorld;
  chunks: TerrainChunk[];
  surface: Surface;
  plants: Plant[];
  /** Where you can be as it opens: its buildings are in full there. */
  places: readonly Place[];
}

/** Lets the page paint and take input before more work. */
export function breathe(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  return new Promise((resolve) => {
    requestAnimationFrame(() => (scheduler?.yield ? void scheduler.yield().then(resolve) : setTimeout(resolve, 0)));
  });
}

let built: Promise<WorldData> | null = null;

/** Where you can be as the island opens, and how far off its buildings show their full models. */
export type Start = (chapter: campaign.ChapterWorld) => { places: readonly Place[]; cull: OpenSettings["cull"] };

async function build(start: Start): Promise<WorldData> {
  // The models download while the ground is built: every building's far copy...
  for (const id of STRUCTURE_MODEL_IDS) useGLTF.preload(worldModel(id).farUrl, false, true);
  useLoader.preload(TextureLoader, STANDINS_URL);
  await breathe();
  const chapter = campaign.buildChapter1();
  // ...and the full ones round where you can be first (OpenStructures brings in the rest once you're playing).
  const { places, cull } = start(chapter);
  for (const id of openingModels(placementsByModel(chapter, cull), places)) useGLTF.preload(worldModel(id).url, false, true);
  const field = chapter.world.field;
  reportLoad("world", 0.24);
  await breathe();
  const chunks = buildTerrainChunks(field, chapter.world.waterMilli);
  reportLoad("world", 0.32);
  await breathe();
  const surface = buildSurface(field, chapter.roads);
  reportLoad("world", 0.42);
  await breathe();
  const plants = scatterPlants(chapter, surface);
  splatCanopy(
    surface,
    field,
    plants.filter((p) => p.kind !== "bush").map((p) => ({ x: p.x, z: p.z, radius: p.kind === "fir" ? 4.5 * p.scale : 3 * p.scale, weight: p.kind === "fir" ? 0.55 : 0.3 })),
  );
  reportLoad("world", 0.5);
  await breathe();
  return { chapter, chunks, surface, plants, places };
}

/** The island's data once it's built, null until then. */
export function useIsland(start: Start): WorldData | null {
  const from = useRef(start);
  const [data, setData] = useState<WorldData | null>(null);
  useEffect(() => {
    let live = true;
    built ??= build(from.current);
    built.then((d) => {
      if (live) setData(d);
    });
    return () => {
      live = false;
    };
  }, []);
  return data;
}
