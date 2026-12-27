/**
 * The buildings' full models that weren't needed at the start: downloaded once the island is up,
 * the ones nearest you first, and put into the batch OpenStructures already draws. The room for
 * them, in its buffers and its atlas, is there from the start. Each goes in over several frames, a
 * short step in each one's idle time; until its last step the building stands as its far copy.
 * What you bump into is the engine's, so none of this changes where you can walk.
 */
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { BufferGeometry, DataTexture, Object3D, WebGLRenderer } from "three";
import { bakeModelGeometry } from "@/game/scene/model-parts";
import { SURFACES } from "@/game/scene/structure-atlas";
import { atlasUvs, withSurface, type TileRect } from "@/game/scene/structure-batch";
import { prepareModelGeometry, worldModel, type StructureModelId } from "@/game/scene/structure-models";
import { soonest, type Place, type Placements } from "./building-order";

/** How many download at once. */
const TOGETHER = 3;
/** The wait before asking again for one that failed (ms): it doubles each time, up to the longest. */
const RETRY_MS = 1000;
const RETRY_LONGEST_MS = 30_000;
/** A step waits this long for a frame with time to spare (ms), then goes anyway. */
const IDLE_WAIT_MS = 250;

/** A structure model's one mesh, fitted to its structure, as a geometry of the batch's. */
export function batchGeometry(id: StructureModelId, scene: Object3D, rect: TileRect, atlas: { width: number; height: number }): BufferGeometry {
  const baked = bakeModelGeometry(scene);
  if (baked.length !== 1) throw new Error(`open world ${id}: a structure model must be one mesh`);
  const geometry = prepareModelGeometry(id, baked[0]!);
  baked[0]!.dispose();
  atlasUvs(geometry, rect, atlas.width, atlas.height);
  return withSurface(geometry, SURFACES[id].roughness, SURFACES[id].metalness);
}

/**
 * Puts a tile in an atlas that's in use, at (x, y) px, with its smaller copies, and sends nothing
 * else. (three's copyTextureToTexture misplaces the smaller copies: it gives blitFramebuffer a
 * width where that takes a corner.)
 */
export function putTile(gl: WebGLRenderer, atlas: DataTexture, tile: DataTexture, x: number, y: number): void {
  const size = tile.image.width;
  const pixels = tile.image.data as Uint8Array;
  // In memory too: after a GPU reset three sends the whole atlas again from there.
  const kept = atlas.image.data as Uint8Array;
  for (let row = 0; row < size; row += 1) kept.set(pixels.subarray(row * size * 4, (row + 1) * size * 4), ((y + row) * atlas.image.width + x) * 4);
  gl.initTexture(tile);
  const handle = (texture: DataTexture) => (gl.properties.get(texture) as { __webglTexture?: WebGLTexture }).__webglTexture;
  const from = handle(tile);
  const to = handle(atlas);
  if (!from || !to) {
    atlas.needsUpdate = true;
    return;
  }
  const g = gl.getContext() as WebGL2RenderingContext;
  const frame = g.createFramebuffer();
  gl.state.activeTexture(g.TEXTURE0);
  gl.state.bindTexture(g.TEXTURE_2D, to);
  gl.state.bindFramebuffer(g.READ_FRAMEBUFFER, frame);
  for (let level = 0; size >> level > 0; level += 1) {
    g.framebufferTexture2D(g.READ_FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, from, level);
    g.copyTexSubImage2D(g.TEXTURE_2D, level, x >> level, y >> level, 0, 0, size >> level, size >> level);
  }
  gl.state.bindFramebuffer(g.READ_FRAMEBUFFER, null);
  g.deleteFramebuffer(frame);
}

let loader: GLTFLoader | null = null;

/** A building's full model. `again`: past the browser's own copy, in case that's the broken one. */
async function loadFull(id: StructureModelId, again: boolean): Promise<Object3D> {
  const { url } = worldModel(id);
  if (again) await (await fetch(url, { cache: "reload" })).arrayBuffer();
  loader ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return (await loader.loadAsync(url)).scene;
}

/** The next frame's idle time (Safari has no requestIdleCallback: just after the frame, then). */
function idleFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: IDLE_WAIT_MS });
      else setTimeout(resolve, 0);
    });
  });
}

export interface DetailWork {
  placements: Placements;
  /** The models still to come. */
  missing: Iterable<StructureModelId>;
  /** Where you are now (it moves). */
  you: Place;
  /** Puts one in, a step at a time. */
  arrive: (id: StructureModelId, scene: Object3D) => Iterable<unknown>;
  load?: (id: StructureModelId, again: boolean) => Promise<Object3D>;
  pause?: () => Promise<void>;
}

/** Brings in the missing models, always the soonest you could see next. Returns how to stop. */
export function bringInDetail({ placements, missing, you, arrive, load = loadFull, pause = idleFrame }: DetailWork): () => void {
  const left = new Set(missing);
  const loading = new Set<StructureModelId>();
  const resting = new Map<StructureModelId, ReturnType<typeof setTimeout>>();
  const failures = new Map<StructureModelId, number>();
  const here = new Map<StructureModelId, Object3D>();
  let placing = false;
  let stopped = false;
  const inOrder = () => soonest(placements, you.x, you.z).filter((id) => left.has(id));

  const ask = () => {
    if (stopped) return;
    for (const id of inOrder()) {
      if (loading.size >= TOGETHER) return;
      if (!loading.has(id) && !resting.has(id) && !here.has(id)) void fetchOne(id);
    }
  };
  const fetchOne = async (id: StructureModelId) => {
    loading.add(id);
    const failed = failures.get(id) ?? 0;
    try {
      here.set(id, await load(id, failed > 0));
    } catch {
      failures.set(id, failed + 1);
      if (!stopped) {
        const rest = Math.min(RETRY_LONGEST_MS, RETRY_MS * 2 ** failed);
        resting.set(id, setTimeout(() => {
          resting.delete(id);
          ask();
        }, rest));
      }
    }
    loading.delete(id);
    ask();
    void place();
  };
  const place = async () => {
    if (placing) return;
    placing = true;
    for (let id = inOrder().find((one) => here.has(one)); id && !stopped; id = inOrder().find((one) => here.has(one))) {
      await pause();
      try {
        for (const _step of arrive(id, here.get(id)!)) {
          await pause();
          if (stopped) break;
        }
      } catch (error) {
        console.warn(`${id} stays as its far copy`, error);
      }
      left.delete(id);
      here.delete(id);
    }
    placing = false;
  };

  ask();
  return () => {
    stopped = true;
    for (const timer of resting.values()) clearTimeout(timer);
  };
}
