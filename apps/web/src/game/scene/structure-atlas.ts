/** The building and prop models' finish, and the one atlas their textures are drawn into. */
import { NoColorSpace, SRGBColorSpace, type Mesh, type MeshStandardMaterial, type DataTexture, type Object3D } from "three";
import { PAINT_2D, paintedTexture } from "../canvas-2d";
import type { TileRect } from "./structure-batch";
import type { StructureModelId } from "./structure-models";

/**
 * Roughness and metalness per model: plaster, timber, thatch and cloth matte; painted and bare
 * steel a little glossy. `grade` is a canvas filter on the model's tile as the atlas is drawn (the
 * hangar's grey-green cladding came out near black in the low sun).
 */
export const SURFACES: Record<StructureModelId, { roughness: number; metalness: number; grade?: string }> = {
  "house-a": { roughness: 0.9, metalness: 0 },
  "house-b": { roughness: 0.9, metalness: 0 },
  "house-c": { roughness: 0.9, metalness: 0 },
  "house-d": { roughness: 0.9, metalness: 0 },
  "stall-fruit": { roughness: 0.85, metalness: 0 },
  "stall-cloth": { roughness: 0.88, metalness: 0 },
  fountain: { roughness: 0.82, metalness: 0 },
  lamp: { roughness: 0.55, metalness: 0.3 },
  rocket: { roughness: 0.45, metalness: 0.1 },
  gantry: { roughness: 0.62, metalness: 0.2 },
  hut: { roughness: 0.95, metalness: 0 },
  lookout: { roughness: 0.9, metalness: 0 },
  lifeguard: { roughness: 0.78, metalness: 0 },
  boat: { roughness: 0.7, metalness: 0 },
  hangar: { roughness: 0.62, metalness: 0.12, grade: "brightness(1.45)" },
  tower: { roughness: 0.85, metalness: 0 },
  windsock: { roughness: 0.75, metalness: 0.1 },
  tank: { roughness: 0.55, metalness: 0.15 },
  stack: { roughness: 0.6, metalness: 0.15 },
  shed: { roughness: 0.65, metalness: 0.15 },
  barrels: { roughness: 0.6, metalness: 0.2 },
};

/** The small props: a shorter draw distance (settings.cull.prop). */
export const PROPS: ReadonlySet<StructureModelId> = new Set<StructureModelId>(["lamp", "windsock", "barrels", "boat"]);

/** A flat tangent-space normal, for the tiles of models without a normal map. */
export const FLAT_NORMAL = "rgb(128, 128, 255)";

export function firstMaterial(scene: Object3D): MeshStandardMaterial {
  let found: MeshStandardMaterial | null = null;
  scene.traverse((object) => {
    const mesh = object as Mesh;
    if (!found && mesh.isMesh) found = mesh.material as MeshStandardMaterial;
  });
  if (!found) throw new Error("Structure model has no mesh");
  return found;
}

export type Drawable = CanvasImageSource & { width: number; height: number };

/** One atlas canvas: every image drawn into its tile (and `fill` behind them, for tiles left empty). */
export function drawAtlas(width: number, height: number, tiles: readonly { image: Drawable | null; rect: TileRect; grade?: string }[], scale: number, fill: string | null): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext("2d", PAINT_2D);
  if (!context) throw new Error("Structure atlas: no 2D canvas");
  context.imageSmoothingQuality = "high";
  if (fill) {
    context.fillStyle = fill;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  for (const { image, rect, grade } of tiles) {
    if (!image) continue;
    context.filter = grade ?? "none";
    context.drawImage(image, rect.x * scale, rect.y * scale, rect.size * scale, rect.size * scale);
  }
  context.filter = "none";
  return canvas;
}

export function atlasTexture(canvas: HTMLCanvasElement, color: boolean, anisotropy: number): DataTexture {
  const texture = paintedTexture(canvas, { flipY: false });
  texture.name = color ? "structure-atlas" : "structure-normals";
  texture.colorSpace = color ? SRGBColorSpace : NoColorSpace;
  // glTF images are top-down with v = 0 at the top, and the tiles keep that (flipY: false above).
  texture.anisotropy = anisotropy;
  return texture;
}
