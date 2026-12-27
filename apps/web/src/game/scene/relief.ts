/**
 * The bumps in the ground, worked out from noise once at the start and kept as normals (a normal
 * map): the ripples the wind leaves in snow in the red and green, cracked rock in the blue and alpha.
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RGBAFormat, RepeatWrapping, UnsignedByteType } from "three";

const mix32 = (x: number, y: number, k: number): number => {
  const h = Math.imul(x + 1, 0x27d4eb2d) ^ Math.imul(y + 1, 0x165667b1) ^ Math.imul(k, 0x9e3779b1);
  const g = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return ((g ^ (g >>> 13)) >>> 0) / 4294967296;
};

/** Smooth noise over the tile, `nx` by `ny` cells, that meets itself at the edges. */
function noise(u: number, v: number, nx: number, ny: number, k: number): number {
  const x = u * nx;
  const y = v * ny;
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - ix, y - iy].map((t) => t * t * t * (t * (t * 6 - 15) + 10)) as [number, number];
  const at = (a: number, b: number) => mix32(((a % nx) + nx) % nx, ((b % ny) + ny) % ny, k);
  return (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy;
}

const heights = (size: number, height: (u: number, v: number) => number): Float32Array => {
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) out[y * size + x] = height(x / size, y / size);
  return out;
};

/** Wind-blown snow: long low ripples across the wind, steeper on their lee side, with a little grain. */
const snow = (u: number, v: number): number => {
  const bend = noise(u, v, 3, 5, 1) * 0.5 + noise(u, v, 7, 11, 2) * 0.16;
  const wave = (v * 9 + bend * 1.6) % 1;
  const ripple = wave < 0.7 ? wave / 0.7 : (1 - wave) / 0.3;
  return ripple * ripple * (0.35 + 0.65 * noise(u, v, 5, 6, 3)) * 0.9 + noise(u, v, 22, 30, 4) * 0.28 + noise(u, v, 70, 70, 5) * 0.12;
};

/** Rock: broken plates with cracks between them, and pits. */
const rock = (u: number, v: number): number => {
  const cells = 5;
  const x = (u + 0.05 * (noise(u, v, 9, 9, 11) - 0.5)) * cells;
  const y = (v + 0.05 * (noise(u, v, 9, 9, 12) - 0.5)) * cells;
  let [near, next, id] = [9, 9, 0];
  for (let b = -1; b <= 1; b += 1) {
    for (let a = -1; a <= 1; a += 1) {
      const [cx, cy] = [Math.floor(x) + a, Math.floor(y) + b];
      const [wx, wy] = [((cx % cells) + cells) % cells, ((cy % cells) + cells) % cells];
      const d = Math.hypot(cx + mix32(wx, wy, 13) - x, cy + mix32(wx, wy, 14) - y);
      if (d < near) [next, near, id] = [near, d, mix32(wx, wy, 15)];
      else if (d < next) next = d;
    }
  }
  return Math.min(1, (next - near) * 5) * 1.1 + id * 0.8 + noise(u, v, 13, 13, 16) * 0.8 + noise(u, v, 41, 41, 17) * 0.3;
};

export function reliefTexture(size = 256): DataTexture {
  const pixels = new Uint8Array(size * size * 4);
  [snow, rock].forEach((height, k) => {
    const h = heights(size, height);
    const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)]!;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const [dx, dy] = [(at(x + 1, y) - at(x - 1, y)) * 3.2, (at(x, y + 1) - at(x, y - 1)) * 3.2];
        const n = 1 / Math.hypot(dx, dy, 1);
        const o = (y * size + x) * 4 + k * 2;
        pixels[o] = Math.round((0.5 - dx * n * 0.5) * 255);
        pixels[o + 1] = Math.round((0.5 - dy * n * 0.5) * 255);
      }
    }
  });
  const texture = new DataTexture(pixels, size, size, RGBAFormat, UnsignedByteType);
  texture.colorSpace = NoColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
