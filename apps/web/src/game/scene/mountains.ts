/**
 * The mountains round both modes: a panorama painted once on a canvas (nothing to download),
 * looked up by view direction, with a burning sun drawn over it.
 */
import { ClampToEdgeWrapping, LinearFilter, RepeatWrapping, SRGBColorSpace, type Texture } from "three";
import { PAINT_2D, paintedTexture } from "../canvas-2d";

/** The painting's colours (sRGB hex): a clear morning, the ranges paler with distance. */
export const MOUNTAIN_COLORS = {
  /** The sky from overhead to the horizon, and the icy sea below it. */
  top: "#2f7de0",
  upper: "#7cc0fb",
  horizon: "#dcf1ff",
  below: "#7fbdea",
  sun: "#fff3c4",
  cloud: "#ffffff",
  cloudShade: "#c5e1fb",
  far: { rock: "#a4ccf6", shade: "#8fbcee", snow: "#eff8ff", snowShade: "#cfe5fc" },
  mid: { rock: "#5f97e0", shade: "#4a80cf", snow: "#ffffff", snowShade: "#bcdbfa" },
  pines: "#2f5fae",
  shore: "#f4faff",
} as const;

/**
 * The strip repeats this often round the circle, and covers this range of height over
 * distance (the tangent of the elevation). Above and below it the edge colour carries on.
 */
const PANORAMA = { repeats: 2, low: -0.12, high: 0.8 } as const;

/** `painted(c)`: a flat painted colour as light. The film curve pales everything a little; this gives it its depth back first. */
const PAINTED_GLSL = /* glsl */ `
#ifndef PAINTED
#define PAINTED
vec3 painted(vec3 c) { return pow(max(c, 0.0), vec3(1.4, 1.22, 1.1)) * vec3(1.12, 1.16, 1.24); }
#endif`;

/** vec3 mountainView(sampler2D map, vec3 dir, vec3 sunToward, vec3 sunColor): linear colour toward `dir` (normalised). */
export const MOUNTAIN_VIEW_GLSL = /* glsl */ `
${PAINTED_GLSL}
vec3 mountainView(sampler2D map, vec3 d, vec3 sunToward, vec3 sunColor) {
  float rise = d.y / max(0.001, length(d.xz));
  vec3 color = texture2D(map, vec2(atan(d.x, -d.z) * ${(PANORAMA.repeats / (Math.PI * 2)).toFixed(6)}, (rise - (${PANORAMA.low.toFixed(3)})) / ${(PANORAMA.high - PANORAMA.low).toFixed(3)})).rgb;
  color = painted(color);
  // The sun: a small hot disc, and the glow of the air round it.
  float sun = max(dot(d, sunToward), 0.0);
  color += sunColor * (pow(sun, 14.0) * 0.12 + pow(sun, 180.0) * 0.5);
  return mix(color, sunColor * 9.0, smoothstep(0.9982, 0.9986, sun));
}
`;

interface Range {
  /** Peaks round the strip, their height range (tangent) and how far each spreads per unit of height. */
  peaks: number;
  height: readonly [number, number];
  spread: number;
  rock: string;
  shade: string;
  snow: string;
  snowShade: string;
}

const RANGES: readonly Range[] = [
  { peaks: 13, height: [0.13, 0.25], spread: 1.05, ...MOUNTAIN_COLORS.far },
  { peaks: 9, height: [0.12, 0.31], spread: 0.95, ...MOUNTAIN_COLORS.mid },
];

/** Repeatable noise in 0..1. */
const noise = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** The panorama as a texture `width` wide (a quarter as tall); null without a DOM. The caller disposes it. */
export function paintPanorama(width: number): Texture | null {
  if (typeof document === "undefined") return null;
  const height = width / 4;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", PAINT_2D);
  if (!ctx) return null;
  const c = MOUNTAIN_COLORS;
  const unit = height / (PANORAMA.high - PANORAMA.low);
  const Y = (rise: number) => (PANORAMA.high - rise) * unit;
  const horizon = Y(0);

  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, c.top);
  sky.addColorStop(0.55, c.upper);
  sky.addColorStop(1, c.horizon);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, horizon);

  /** Fills a shape at x and once either side, so the strip's ends meet. */
  const wrapped = (x: number, draw: () => void) => {
    for (const shift of [-width, 0, width]) {
      ctx.save();
      ctx.translate(x + shift, 0);
      draw();
      ctx.restore();
    }
  };
  const shape = (color: string, points: readonly (readonly [number, number])[]) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.fill();
  };

  // Clouds: flat-bottomed puffs, a pale underside showing beneath each.
  for (let i = 0; i < 7; i += 1) {
    const s = unit * (0.05 + 0.045 * noise(i + 40));
    const y = Y(0.36 + 0.27 * noise(i + 50));
    wrapped(((i + noise(i + 60) * 0.7) / 7) * width, () => {
      for (const [color, drop] of [[c.cloudShade, s * 0.22], [c.cloud, 0]] as const) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(-s * 2, y - s * 0.55 + drop, s * 4, s * 0.75, s * 0.375);
        ctx.arc(-s * 0.6, y - s * 0.45 + drop, s * 0.72, 0, Math.PI * 2);
        ctx.arc(s * 0.55, y - s * 0.35 + drop, s * 0.52, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  RANGES.forEach((range, r) => {
    // Tall peaks first, so the lower ones stand in front of them.
    const peaks = Array.from({ length: range.peaks }, (_, i) => {
      const seed = r * 100 + i;
      return { seed, x: ((i + 0.75 * noise(seed)) / range.peaks) * width, h: range.height[0] + (range.height[1] - range.height[0]) * noise(seed + 17) };
    }).sort((a, b) => b.h - a.h);
    for (const { seed, x, h } of peaks) {
      const tall = h * unit;
      const half = tall * range.spread;
      const lean = (noise(seed + 29) - 0.5) * half * 0.3;
      const top = horizon - tall;
      /** The ridge from the peak down toward the viewer, where the lit face meets the shaded one. */
      const ridge = (t: number) => lean + half * (0.16 * Math.sin(t * 7 + seed) * t + 0.12 * t);
      wrapped(x, () => {
        shape(range.rock, [[lean, top], [half, horizon + 2], [-half, horizon + 2]]);
        shape(range.shade, [[lean, top], [half, horizon + 2], [ridge(1), horizon + 2], [ridge(0.66), top + tall * 0.66], [ridge(0.33), top + tall * 0.33]]);
        // The snow cap: down each side to a zigzag edge.
        const edge = (t: number, k: number) => (t + (k % 2 ? 0.1 : -0.04) + 0.05 * noise(seed + k)) * tall;
        const cap = 0.42 + 0.14 * noise(seed + 7);
        const leftAt = (t: number) => lean + (-half - lean) * t;
        const rightAt = (t: number) => lean + (half - lean) * t;
        const l = leftAt(cap);
        const m = ridge(cap);
        const e = rightAt(cap);
        shape(range.snow, [[lean, top], [l, top + cap * tall], [l + (m - l) * 0.3, top + edge(cap, 1)], [l + (m - l) * 0.55, top + edge(cap, 2)], [l + (m - l) * 0.8, top + edge(cap, 3)], [m, top + edge(cap, 4)], [ridge(0.33), top + tall * 0.33]]);
        shape(range.snowShade, [[lean, top], [ridge(0.33), top + tall * 0.33], [m, top + edge(cap, 4)], [m + (e - m) * 0.35, top + edge(cap, 5)], [m + (e - m) * 0.65, top + edge(cap, 6)], [e, top + cap * tall]]);
      });
    }
  });

  // The far shore: a line of pines on a snowbank, then the icy sea below the horizon.
  for (let i = 0; i < 150; i += 1) {
    const s = unit * (0.02 + 0.026 * noise(i + 300) * (0.5 + noise(Math.floor(i / 9) + 500)));
    wrapped(((i + noise(i + 400)) / 150) * width, () => {
      shape(c.pines, [[0, horizon - s * 2.1], [s * 0.62, horizon], [-s * 0.62, horizon]]);
    });
  }
  ctx.fillStyle = c.shore;
  ctx.fillRect(0, horizon - unit * 0.008, width, unit * 0.014);
  const sea = ctx.createLinearGradient(0, horizon, 0, height);
  sea.addColorStop(0, c.horizon);
  sea.addColorStop(1, c.below);
  ctx.fillStyle = sea;
  ctx.fillRect(0, horizon + unit * 0.006, width, height);

  const texture = paintedTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}
