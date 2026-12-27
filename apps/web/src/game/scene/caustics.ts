/**
 * The net of light that rippling water throws on whatever is under it (caustics): one small tile,
 * worked out once, read twice as it slides over itself. Where both show a bright line the light is.
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RedFormat, RepeatWrapping, UnsignedByteType } from "three";

export function causticTexture(size = 128): DataTexture {
  const pixels = new Uint8Array(size * size);
  const turn = Math.PI * 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = (x / size) * turn - 250;
      const py = (y / size) * turn - 250;
      let [ix, iy, light] = [px, py, 1];
      for (let n = 0; n < 5; n += 1) {
        const t = 23 * (1 - 3.5 / (n + 1));
        [ix, iy] = [px + Math.cos(t - ix) + Math.sin(t + iy), py + Math.sin(t - iy) + Math.cos(t + ix)];
        light += 1 / Math.hypot(px / (Math.sin(ix + t) / 0.005), py / (Math.cos(iy + t) / 0.005));
      }
      pixels[y * size + x] = Math.min(255, Math.abs(1.17 - (light / 5) ** 1.4) ** 8 * 255);
    }
  }
  const texture = new DataTexture(pixels, size, size, RedFormat, UnsignedByteType);
  texture.colorSpace = NoColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** `float caustic(vec2 p, float time)`: the light at a point on the bottom (m), 0..1. */
export const CAUSTIC_GLSL = /* glsl */ `
uniform sampler2D uCaustic;
float caustic(vec2 p, float time) {
  float a = texture2D(uCaustic, p * 0.19 + vec2(0.031, 0.017) * time).r;
  float b = texture2D(uCaustic, vec2(p.y, -p.x) * 0.15 - vec2(0.023, 0.029) * time).r;
  return min(a, b) * 1.6 + a * b;
}`;
