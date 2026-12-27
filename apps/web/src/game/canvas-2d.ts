/**
 * Textures the game paints itself (matcaps, decals, rings, badges, portraits, flashes,
 * downscaled copies), kept as pixels in memory rather than as canvases.
 *
 * A GPU reset (what a WebGL context loss is) wipes every 2D canvas in the page, CPU-backed
 * or not. three.js re-uploads each texture from its source once the context is restored,
 * so a texture whose source is a canvas came back transparent black: every character
 * turned black after the arena recovered (their matcap is painted), and in the low tier the
 * deck did too (its maps are downscaled through a canvas). A DataTexture's source is a
 * plain byte array, which a GPU reset can't touch, so the re-upload is exact.
 *
 * Paint on a canvas as before, then hand it to `paintedTexture` (painted once) or
 * `livePaintedTexture` (painted again later: call `capture()` after each repaint).
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, UnsignedByteType } from "three";

/** Settings for every 2D canvas the game paints: read back often (into the pixel copy). */
export const PAINT_2D: CanvasRenderingContext2DSettings = { willReadFrequently: true };

interface PaintOptions {
  /**
   * Row order, as CanvasTexture's `flipY` (default true: the canvas's top row is the
   * texture's top, v = 1). False for glTF-style atlases whose v = 0 is the top row.
   */
  flipY?: boolean;
}

/** Copies the canvas's pixels into `target` (flipped when `flipY`). False when the canvas can't be read. */
function readPixels(canvas: HTMLCanvasElement, target: Uint8Array, flipY: boolean): boolean {
  const context = canvas.getContext("2d", PAINT_2D);
  if (!context || (context as { isContextLost?: () => boolean }).isContextLost?.()) return false;
  const { width, height } = canvas;
  const source = context.getImageData(0, 0, width, height).data;
  if (!flipY) {
    target.set(source);
    return true;
  }
  const row = width * 4;
  for (let y = 0; y < height; y += 1) target.set(source.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  return true;
}

/** A DataTexture sampled like a CanvasTexture (linear, mipmapped), holding `canvas`'s current pixels. */
function textureFor(canvas: HTMLCanvasElement, flipY: boolean): DataTexture {
  const width = Math.max(1, canvas.width);
  const height = Math.max(1, canvas.height);
  const pixels = new Uint8Array(width * height * 4);
  readPixels(canvas, pixels, flipY);
  const texture = new DataTexture(pixels, width, height, RGBAFormat, UnsignedByteType);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.unpackAlignment = 4;
  texture.needsUpdate = true;
  return texture;
}

/** A texture of a canvas painted once: its pixels are copied now and the canvas can go. */
export function paintedTexture(canvas: HTMLCanvasElement, options: PaintOptions = {}): DataTexture {
  return textureFor(canvas, options.flipY ?? true);
}

export interface LivePaintedTexture {
  texture: DataTexture;
  /** Copies the canvas into the texture after a repaint (its clones need `needsUpdate` too). */
  capture(): void;
}

/**
 * A texture of a canvas painted again later. Call `capture()` after each repaint. If a GPU
 * reset wipes the canvas, the last captured pixels are put back on it, so later repaints
 * (drawn over part of it) build on the whole picture.
 */
export function livePaintedTexture(canvas: HTMLCanvasElement, options: PaintOptions = {}): LivePaintedTexture {
  const flipY = options.flipY ?? true;
  const texture = textureFor(canvas, flipY);
  const pixels = texture.image.data as Uint8Array;
  canvas.addEventListener("contextrestored", () => {
    const context = canvas.getContext("2d", PAINT_2D);
    if (!context) return;
    const { width, height } = texture.image;
    const image = context.createImageData(width, height);
    const row = width * 4;
    if (flipY) for (let y = 0; y < height; y += 1) image.data.set(pixels.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
    else image.data.set(pixels);
    context.putImageData(image, 0, 0);
  });
  return {
    texture,
    capture() {
      if (readPixels(canvas, pixels, flipY)) texture.needsUpdate = true;
    },
  };
}
