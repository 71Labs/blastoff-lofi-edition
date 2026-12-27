/**
 * Value noise for the ground's and the sea's shaders, from a small texture instead of arithmetic:
 * the lattice's random values are texels, and the GPU's own bilinear filter blends them (over
 * smoothstepped coordinates, so it's the same smooth value noise). One texture read replaces four
 * hashes, on every pixel of the ground, up to eight times over. It repeats every NOISE_SIZE steps.
 */
import { DataTexture, LinearFilter, NoColorSpace, RedFormat, RepeatWrapping, UnsignedByteType } from "three";
import { hash2 } from "./terrain-surface";

const NOISE_SIZE = 256;

export function noiseTexture(): DataTexture {
  const pixels = new Uint8Array(NOISE_SIZE * NOISE_SIZE);
  for (let i = 0; i < pixels.length; i += 1) pixels[i] = Math.floor(hash2(i % NOISE_SIZE, Math.floor(i / NOISE_SIZE), 7) * 256);
  const texture = new DataTexture(pixels, NOISE_SIZE, NOISE_SIZE, RedFormat, UnsignedByteType);
  texture.colorSpace = NoColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/** `float <name>(vec2 p)`: smooth value noise, 0..1, one cell a unit. */
export const noiseGlsl = (name: string): string => /* glsl */ `
uniform sampler2D uNoise;
float ${name}(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  return textureLod(uNoise, (i + f * f * (3.0 - 2.0 * f) + 0.5) / ${NOISE_SIZE.toFixed(1)}, 0.0).r;
}`;
