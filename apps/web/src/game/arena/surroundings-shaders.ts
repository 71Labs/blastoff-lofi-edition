/**
 * Shaders for the arena's surroundings: the frozen lake and the far bank. Both fade into the
 * painted backdrop with distance from the arena by mixing toward the exact colour the sky quad
 * draws at the same pixel (backdrop.BACKDROP_PARS), so there's no seam.
 *
 * The lake is still: clear ice under frost, white cracks with a darker one sunk beneath them, and
 * snow drifted against whatever stands in it. Its pattern is one small tiling texture, drawn once.
 * Where it's clear it mirrors what stands on it (`mirror`) or the sky, more the lower you look, and
 * the water under it throws its net of light on the bed (`caustics`).
 *
 * No React. The caller owns (and disposes) every material made here.
 */
import {
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGFormat,
  RedFormat,
  RepeatWrapping,
  ShaderMaterial,
  UnsignedByteType,
  Vector3,
  Vector4,
  type IUniform,
  type Texture,
} from "three";
import { BACKDROP_PARS } from "./backdrop";
import { BANK_FADE, CONTACT_RANGE, LAKE_FADE, SURROUNDINGS_COLORS, type ContactField, type Fade, type LakeLayout } from "./surroundings";
import { CAUSTIC_GLSL } from "../scene/caustics";
import { glow } from "../scene/glow";
import { LAMP_GAIN } from "../scene/light";
import { MIRROR_GLSL, type MirrorUniforms } from "../scene/mirror";
import { ARENA_HAZE } from "./look";

/**
 * The uniforms ArenaSky owns and shares (see BACKDROP_PARS): the painting, the camera, the
 * viewport and the sun. Materials spread them into their own
 * uniforms, so one update reaches every material.
 */
export type BackdropUniforms = Record<string, IUniform>;

const BOX_GLSL = /* glsl */ `
float sdBox(vec2 p, vec2 b) {
  vec2 d = abs(p) - b;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
`;

/** Fade into the painted mountains by distance beyond the arena's footprint (see surroundings.Fade). */
const FADE_GLSL = /* glsl */ `
uniform vec4 uFootprint;
uniform vec4 uFade;
float fadeAt(vec2 p) {
  float far = max(sdBox(p - uFootprint.xy, uFootprint.zw), 0.0);
  float x = clamp((far - uFade.x) / (uFade.y - uFade.x), 0.0, 1.0);
  return mix(uFade.w, 1.0, 1.0 - pow(1.0 - x, uFade.z));
}
`;

function fadeVector(fade: Fade): Vector4 {
  return new Vector4(fade.start, fade.end, fade.power, fade.floor);
}

/* -------------------------------------------------------------------- lake */

/** Metres one repeat of the ice pattern covers. */
const ICE_TILE = 18;

/**
 * The ice pattern, tiling: red is the distance to the nearest crack (Voronoi cell edges), green a
 * soft noise for the frost and the drifts. Drawn once, 256 x 256.
 */
export function makeIceTexture(size = 256): DataTexture {
  const cells = 7;
  const hash = (x: number, y: number, k: number): number => {
    const h = Math.imul((((x % cells) + cells) % cells) + 1, 0x27d4eb2d) ^ Math.imul((((y % cells) + cells) % cells) + 1, 0x165667b1) ^ Math.imul(k, 0x9e3779b1);
    const g = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    return ((g ^ (g >>> 13)) >>> 0) / 4294967296;
  };
  const noise = (u: number, v: number, n: number, k: number): number => {
    const x = u * n;
    const y = v * n;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const f = (t: number) => t * t * (3 - 2 * t);
    const at = (a: number, b: number): number => {
      const h = Math.imul(((a % n) + n) % n, 0x27d4eb2d) ^ Math.imul(((b % n) + n) % n, 0x165667b1) ^ Math.imul(k, 0x9e3779b1);
      const g = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
      return ((g ^ (g >>> 13)) >>> 0) / 4294967296;
    };
    const fx = f(x - ix);
    const fy = f(y - iy);
    return (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy;
  };
  const data = new Uint8Array(size * size * 2);
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      const u = i / size;
      const v = j / size;
      // Bent a little, so the cracks wander.
      const x = (u + 0.03 * (noise(u, v, 11, 5) - 0.5)) * cells;
      const y = (v + 0.03 * (noise(u, v, 11, 6) - 0.5)) * cells;
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      let near = 9;
      let nx = 0;
      let ny = 0;
      for (let b = -1; b <= 1; b += 1) {
        for (let a = -1; a <= 1; a += 1) {
          const px = cx + a + 0.1 + 0.8 * hash(cx + a, cy + b, 1) - x;
          const py = cy + b + 0.1 + 0.8 * hash(cx + a, cy + b, 2) - y;
          const d = px * px + py * py;
          if (d < near) [near, nx, ny] = [d, px, py];
        }
      }
      let edge = 9;
      for (let b = -2; b <= 2; b += 1) {
        for (let a = -2; a <= 2; a += 1) {
          const px = cx + a + 0.1 + 0.8 * hash(cx + a, cy + b, 1) - x;
          const py = cy + b + 0.1 + 0.8 * hash(cx + a, cy + b, 2) - y;
          const dx = px - nx;
          const dy = py - ny;
          const l = Math.hypot(dx, dy);
          if (l > 1e-4) edge = Math.min(edge, ((nx + px) * 0.5 * dx + (ny + py) * 0.5 * dy) / l);
        }
      }
      const o = (j * size + i) * 2;
      data[o] = Math.round(Math.min(1, edge * 2.5) * 255);
      data[o + 1] = Math.round((noise(u, v, 5, 1) * 0.6 + noise(u, v, 13, 2) * 0.28 + noise(u, v, 37, 3) * 0.12) * 255);
    }
  }
  const texture = new DataTexture(data, size, size, RGFormat, UnsignedByteType);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

const LAKE_VERTEX = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

function lakeFragment(hulls: number, columns: number, shades: number, banks: boolean, mirror: boolean, caustics: boolean): string {
  return /* glsl */ `
#define HULLS ${hulls}
#define COLUMNS ${columns}
#define SHADES ${shades}
${banks ? "#define BANKS" : ""}
${mirror ? MIRROR_GLSL : ""}
${caustics ? `${CAUSTIC_GLSL}\nuniform float uLakeTime;` : ""}
uniform sampler2D uIceMap;
uniform vec3 uDeep;
uniform vec3 uIce;
uniform vec3 uFrost;
uniform vec3 uCrack;
uniform vec3 uSnow;
uniform vec3 uSnowShade;
uniform vec4 uHulls[HULLS];
uniform vec3 uColumns[COLUMNS];
/** Where the slabs shade the ice: centre x, z and half extents. */
uniform vec4 uShades[SHADES];
#ifdef BANKS
uniform sampler2D uContact;
/** Field centre (x, z), half size and the distance a texel value of 1 stands for. */
uniform vec4 uContactBox;
#endif
varying vec3 vWorld;
${BACKDROP_PARS}
${BOX_GLSL}
${FADE_GLSL}

void main() {
  vec2 p = vWorld.xz;
  vec2 screen = gl_FragCoord.xy * uViewportInv;
  float fade = fadeAt(p);
  if (fade > 0.999) {
    gl_FragColor = vec4(arenaBackdrop(screen), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
  // Distance to whatever stands in the ice.
  float solid = 1e4;
  for (int i = 0; i < HULLS; i++) solid = min(solid, sdBox(p - uHulls[i].xy, uHulls[i].zw));
  for (int i = 0; i < COLUMNS; i++) solid = min(solid, sdBox(p - uColumns[i].xy, vec2(uColumns[i].z)) + 0.35);
#ifdef BANKS
  vec2 cuv = (p - uContactBox.xy) / (2.0 * uContactBox.z) + 0.5;
  if (cuv.x > 0.0 && cuv.x < 1.0 && cuv.y > 0.0 && cuv.y < 1.0) solid = min(solid, texture2D(uContact, cuv).r * uContactBox.w);
#endif

  // The cracks, and the ones deeper down (the same pattern, shifted by the way you look at it).
  vec3 V = normalize(cameraPosition - vWorld);
  vec2 uv = p / ${ICE_TILE.toFixed(1)};
  vec2 here = texture2D(uIceMap, uv).rg;
  float under = texture2D(uIceMap, uv - V.xz / max(V.y, 0.25) * 0.025 + 0.004).r;
  float wide = texture2D(uIceMap, uv * 0.31 + 0.37).g;
  float px = fwidth(here.r) + 0.012;

  // Three flat tones of ice, by the frost on it.
  float frost = here.g * 0.55 + wide * 0.6;
  vec3 col = mix(uDeep, uIce, smoothstep(0.47, 0.5, frost));
  col = mix(col, uFrost, smoothstep(0.61, 0.64, frost));
  col = mix(col, col * vec3(0.72, 0.84, 0.97), (1.0 - smoothstep(0.05, 0.07 + px, under)) * 0.7);
  float crack = 1.0 - smoothstep(0.035, 0.035 + px, here.r);
  col = mix(col, uCrack, crack);
  // How clear the ice is here: 1 a window, 0 frost.
  float clear = (1.0 - smoothstep(0.44, 0.66, frost) * 0.6) * (1.0 - crack * 0.8);

  // Snow drifted against things, and lying in long patches further out.
  float bank = solid + (here.g - 0.5) * 3.2;
  float open = smoothstep(6.0, 22.0, max(sdBox(p - uFootprint.xy, uFootprint.zw), 0.0));
  float lying = min(bank - 0.9, (0.66 - open * 0.16 - wide * 0.7 - here.g * 0.3) * 9.0);
  float aa = fwidth(lying) + 0.02;
  col = mix(col, uSnowShade, 1.0 - smoothstep(0.32, 0.32 + aa, lying));
  col = mix(col, uSnow, 1.0 - smoothstep(-0.05, aa - 0.05, lying));
  clear *= smoothstep(0.32, 0.32 + aa, lying);
  col = painted(col) * 1.12;

  // The slabs' shadows.
  float shade = 0.0;
  for (int i = 0; i < SHADES; i++) shade = max(shade, 1.0 - smoothstep(-0.1, 0.25, sdBox(p - uShades[i].xy, uShades[i].zw)));
  col *= mix(vec3(1.0), vec3(0.5, 0.64, 0.9), shade * 0.85);

${caustics ? `  // The water moving under the ice, seen through it.
  float net = caustic(p - V.xz / max(V.y, 0.3) * 0.8, uLakeTime);
  col += uSunColor * vec3(0.5, 0.95, 1.0) * net * clear * (1.0 - shade * 0.7) * (1.0 - smoothstep(0.1, 0.45, px)) * 0.8;
` : ""}
  // What the ice mirrors: more the lower you look (Fresnel), bent a little by the frost.
  vec2 bend = (vec2(here.g, wide) - 0.5) * 0.05;
  vec3 R = reflect(-V, normalize(vec3(bend.x, 1.0, bend.y)));
  vec3 seen = arenaSky(R);
${mirror ? "  seen = mix(seen, mirrorAt(vWorld, bend * 0.35), uMirrorOn);" : ""}
  float glance = 0.16 + 0.84 * pow(1.0 - clamp(V.y, 0.0, 1.0), 2.6);
  col = mix(col, seen, glance * clear);
  // And the sun on it.
  float lobe = max(dot(R, uSunToward), 0.0);
  col += uSunColor * (pow(lobe, 260.0) * 4.0 + pow(lobe, 24.0) * 0.22) * clear * (1.0 - shade);

  vec3 ray = vWorld - cameraPosition;
  col = mix(col, airColor(ray), airThick(ray, ${ARENA_HAZE}));
  gl_FragColor = vec4(mix(col, arenaBackdrop(screen), fade), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
}

/** The contact field as a texture (the caller disposes it). */
export function makeContactTexture(field: ContactField): DataTexture {
  const texture = new DataTexture(field.data, field.size, field.size, RedFormat, UnsignedByteType);
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export function makeLakeMaterial(lake: LakeLayout, backdrop: BackdropUniforms, ice: Texture, contact: { field: ContactField; texture: Texture } | null, extras: { mirror?: MirrorUniforms; caustics?: { texture: Texture; time: IUniform<number> } } = {}): ShaderMaterial {
  const c = SURROUNDINGS_COLORS.lake;
  const hulls = lake.hulls.map((r) => new Vector4(r.cx, r.cz, r.hx, r.hz));
  const columns = lake.columns.map(([x, z, half]) => new Vector3(x, z, half));
  if (columns.length === 0) columns.push(new Vector3(1e4, 1e4, 0));
  const shades = lake.shades.map((r) => new Vector4(r.cx, r.cz, r.hx, r.hz));
  if (shades.length === 0) shades.push(new Vector4(1e4, 1e4, 0, 0));
  return new ShaderMaterial({
    name: contact ? "arena-lake" : "arena-lake-plain",
    vertexShader: LAKE_VERTEX,
    fragmentShader: lakeFragment(hulls.length, columns.length, shades.length, contact !== null, !!extras.mirror, !!extras.caustics),
    uniforms: {
      ...backdrop,
      ...(contact ? { uContact: { value: contact.texture }, uContactBox: { value: new Vector4(contact.field.cx, contact.field.cz, contact.field.half, CONTACT_RANGE) } } : {}),
      ...extras.mirror,
      ...(extras.caustics ? { uCaustic: { value: extras.caustics.texture }, uLakeTime: extras.caustics.time } : {}),
      uIceMap: { value: ice },
      uDeep: { value: new Color(c.deep) },
      uIce: { value: new Color(c.ice) },
      uFrost: { value: new Color(c.frost) },
      uCrack: { value: new Color(c.crack) },
      uSnow: { value: new Color(c.snow) },
      uSnowShade: { value: new Color(c.snowShade) },
      uHulls: { value: hulls },
      uColumns: { value: columns },
      uShades: { value: shades },
      uFootprint: { value: new Vector4(lake.footprint.cx, lake.footprint.cz, lake.footprint.hx, lake.footprint.hz) },
      uFade: { value: fadeVector(LAKE_FADE) },
    },
  });
}

/* -------------------------------------------------------------------- bank */

const BANK_VERTEX = /* glsl */ `
attribute vec3 color;
attribute float aGlow;
varying vec3 vWorld;
varying vec3 vNormalW;
varying vec3 vColor;
varying float vGlow;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vColor = color;
  vGlow = aGlow;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const BANK_FRAGMENT = /* glsl */ `
uniform vec3 uKeyDir;
uniform float uLevel;
uniform float uLampGain;
varying vec3 vWorld;
varying vec3 vNormalW;
varying vec3 vColor;
varying float vGlow;
${BACKDROP_PARS}
${BOX_GLSL}
${FADE_GLSL}

void main() {
  vec3 N = normalize(vNormalW);
  vec3 ray = vWorld - cameraPosition;
  vec3 V = -normalize(ray);
  // Painted already, face by face: the sun steps it between two tones, gold and blue.
  float sun = smoothstep(-0.05, 0.25, dot(N, uKeyDir));
  vec3 paint = painted(vColor);
  vec3 lit = paint * mix(vec3(0.56, 0.72, 1.02), vec3(1.42, 1.28, 1.08), sun);
  // Light comes through the ice from behind, and catches its edges.
  float pale = smoothstep(0.3, 0.75, min(vColor.g, vColor.b));
  lit += paint * uSunColor * pow(max(dot(V, -normalize(uKeyDir + N * 0.45)), 0.0), 3.0) * pale * vec3(0.7, 0.95, 1.1);
  lit += vec3(0.62, 0.8, 1.0) * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0) * 0.35 * smoothstep(0.05, 0.2, vColor.b);
  lit = mix(lit, vColor * 1.35 * uLampGain, vGlow);
  lit = mix(lit, airColor(ray), airThick(ray, ${ARENA_HAZE}));
  float fade = fadeAt(vWorld.xz);
  // Things haze from the foot up.
  fade = clamp(fade + (1.0 - smoothstep(uLevel, uLevel + 6.0, vWorld.y)) * 0.25 * smoothstep(0.0, 0.3, fade), 0.0, 1.0);
  gl_FragColor = vec4(mix(lit, arenaBackdrop(gl_FragCoord.xy * uViewportInv), fade * (1.0 - vGlow * 0.35)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function makeBankMaterial(lake: LakeLayout, backdrop: BackdropUniforms, sun: Vector3): ShaderMaterial {
  return new ShaderMaterial({
    name: "arena-bank",
    vertexShader: BANK_VERTEX,
    fragmentShader: BANK_FRAGMENT,
    uniforms: {
      ...backdrop,
      uKeyDir: { value: sun },
      uLampGain: LAMP_GAIN,
      uLevel: { value: lake.level },
      uFootprint: { value: new Vector4(lake.footprint.cx, lake.footprint.cz, lake.footprint.hx, lake.footprint.hz) },
      uFade: { value: fadeVector(BANK_FADE) },
    },
  });
}

const GLOW_VERTEX = /* glsl */ `
attribute vec4 aGlowSpot;
varying vec2 vUv;
varying float vFade;
uniform vec4 uFootprint;
uniform vec4 uFade;
${BOX_GLSL}
float fadeAtV(vec2 p) {
  float far = max(sdBox(p - uFootprint.xy, uFootprint.zw), 0.0);
  float x = clamp((far - uFade.x) / (uFade.y - uFade.x), 0.0, 1.0);
  return mix(uFade.w, 1.0, 1.0 - pow(1.0 - x, uFade.z));
}
void main() {
  vUv = uv;
  vec4 centre = modelMatrix * vec4(aGlowSpot.xyz, 1.0);
  vFade = fadeAtV(centre.xz);
  vec4 mv = viewMatrix * centre;
  mv.xy += position.xy * aGlowSpot.w;
  gl_Position = projectionMatrix * mv;
}
`;

const GLOW_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
varying vec2 vUv;
varying float vFade;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  float a = pow(max(1.0 - r, 0.0), 2.4) * (1.0 - vFade * 0.7);
  gl_FragColor = vec4(uColor * a * 0.42, 1.0);
  #include <colorspace_fragment>
}
`;

/** A soft additive halo for fires and lamps (the high tier's cheap stand-in for bloom). */
export function makeGlowMaterial(lake: LakeLayout): ShaderMaterial {
  return glow(new ShaderMaterial({
    name: "arena-bank-glow",
    vertexShader: GLOW_VERTEX,
    fragmentShader: GLOW_FRAGMENT,
    uniforms: {
      uColor: { value: new Color("#ffc46b") },
      uFootprint: { value: new Vector4(lake.footprint.cx, lake.footprint.cz, lake.footprint.hx, lake.footprint.hz) },
      uFade: { value: fadeVector(BANK_FADE) },
    },
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  }));
}
