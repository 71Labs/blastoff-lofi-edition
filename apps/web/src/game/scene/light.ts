/**
 * The light both modes share. It goes into three's own shader chunks, so every material gets it for
 * a few instructions and no textures:
 *
 *   air       haze that thickens with distance, mist that lies in low ground, and the sun's glow in
 *             both when you look toward it. Added to the light, before tone mapping (three's own fog
 *             comes after it, and would skip the film curve).
 *   edges     a rim of sky light where a surface turns away from you (Fresnel)
 *   through   light coming through snow, ice and cloth from behind (subsurface scattering), and the
 *             soft line where the sun's light gives out on them
 *
 * A material opts out of the edges with the define NO_EDGE (big flat ground), and into cloth with
 * CLOTH (0..1, how thin it is) or FUR. A shader of its own can `#include <sunward>` for SUNWARD, toward the sun. Call `setLight` before a scene's first frame: the numbers are written into
 * the shaders as constants. One mode is on screen at a time.
 */
import { Color, ShaderChunk, type IUniform, type Material } from "three";

export interface SceneLight {
  /** Toward the sun (unit). */
  toward: readonly [number, number, number];
  /** The haze's colour, and what it turns looking into the sun (sRGB hex). */
  haze: string;
  glow: string;
  /** The mist: its colour, the height its density is given at (m), that density (1/m), and how fast it thins going up (1/m). */
  mist: { color: string; base: number; density: number; falloff: number };
  /** The rim of light on edges. */
  edge: { color: string; strength: number };
}

const chunks = ShaderChunk as Record<string, string>;
chunks.sunward ??= "const vec3 SUNWARD = vec3(0.0, 1.0, 0.0);";
const OPAQUE = chunks.opaque_fragment!;

const f = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : n.toPrecision(6));
const vec = (hex: string, gain = 1): string => {
  const c = new Color(hex);
  return `vec3(${f(c.r * gain)}, ${f(c.g * gain)}, ${f(c.b * gain)})`;
};

/** Declares `vec3 airOver(vec3 color, vec3 ray)`: `color` seen through `ray` (camera to surface, m) of air, and `float airClear`. */
export function airGlsl(light: SceneLight): string {
  const { mist } = light;
  return /* glsl */ `
#ifndef AIR
#define AIR
float airThick(vec3 ray, float haze) {
  float far = length(ray);
  float h = haze * far;
  // The mist's thickness along the ray: it thins exponentially with height.
  float climb = ${f(mist.falloff)} * ray.y;
  float lie = ${f(mist.density)} * exp(-${f(mist.falloff)} * (cameraPosition.y - ${f(mist.base)})) * far;
  lie *= abs(climb) > 0.001 ? (1.0 - exp(-climb)) / climb : 1.0;
  vec3 end = cameraPosition + ray;
  lie *= 1.0 + 0.45 * sin(end.x * 0.031 + end.z * 0.017) * sin(end.z * 0.037 - end.x * 0.011);
  return 1.0 - exp(-h * h - max(lie, 0.0));
}
vec3 airColor(vec3 ray) {
  float sun = max(dot(normalize(ray), vec3(${light.toward.map(f).join(", ")})), 0.0);
  float sun4 = sun * sun * sun * sun;
  return mix(mix(${vec(light.haze)}, ${vec(mist.color)}, 0.5), ${vec(light.glow)}, sun4 * 0.22 + sun4 * sun4 * sun4 * 0.4);
}
#endif`;
}

/** Writes the light into three's shader chunks. */
export function setLight(light: SceneLight): void {
  // `#include <sunward>` for a shader of its own.
  chunks.sunward = `const vec3 SUNWARD = vec3(${light.toward.map(f).join(", ")});`;
  chunks.fog_pars_vertex = "#ifdef USE_FOG\nvarying vec3 vAirRay;\n#endif";
  // The camera's turn undone: from view space to a world-space ray.
  chunks.fog_vertex = "#ifdef USE_FOG\nvAirRay = mvPosition.xyz * mat3(viewMatrix);\n#endif";
  chunks.fog_pars_fragment = `#ifdef USE_FOG
uniform vec3 fogColor;
uniform float fogDensity;
varying vec3 vAirRay;
${airGlsl(light)}
#endif`;
  const air = /* glsl */ `
#ifdef USE_FOG
  #ifdef GLOWS
    // A light only dims with distance; the air in front of it is already drawn behind it.
    gl_FragColor.rgb *= 1.0 - airThick(vAirRay, fogDensity);
  #else
    gl_FragColor.rgb = mix(gl_FragColor.rgb, airColor(vAirRay), airThick(vAirRay, fogDensity));
  #endif
#endif`;
  chunks.opaque_fragment = /* glsl */ `
#if (defined(LAMBERT) || defined(STANDARD)) && NUM_DIR_LIGHTS > 0
{
  vec3 eye = normalize(vViewPosition);
  vec3 sunward = directionalLights[0].direction;
  vec3 sunlight = directionalLights[0].color * ${f(1 / Math.PI)};
  float facing = dot(normal, sunward);
  // How much snow or ice this is: pale, and never redder than it is blue.
  float pale = smoothstep(0.3, 0.75, min(diffuseColor.g, diffuseColor.b)) * smoothstep(-0.12, 0.02, diffuseColor.b - diffuseColor.r);
  // Light from behind comes out the near side, and bleeds past the line where the sun gives out.
  float behind = max(dot(eye, -normalize(sunward + normal * 0.45)), 0.0);
  float bleed = clamp(facing * 0.5 + 0.5, 0.0, 1.0);
  outgoingLight += diffuseColor.rgb * sunlight * pale * (behind * behind * behind * vec3(0.75, 0.95, 1.1) + bleed * (1.0 - bleed) * bleed * vec3(0.24, 0.4, 0.62));
  #ifdef CLOTH
    outgoingLight += diffuseColor.rgb * sunlight * max(-facing, 0.0) * 0.8 * (CLOTH);
  #endif
  #ifdef FUR
    // Fur is soft: light wraps past its edge, and its tips catch it all round.
    float wrap = clamp((facing + 0.55) / 1.55, 0.0, 1.0);
    outgoingLight += diffuseColor.rgb * sunlight * max(wrap * wrap - max(facing, 0.0), 0.0) * 0.7;
  #endif
  #ifndef NO_EDGE
    float edge = 1.0 - clamp(dot(normal, eye), 0.0, 1.0);
    float skyward = 0.5 + 0.5 * dot(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    edge *= edge;
    // (Never on ink.)
    edge *= edge * smoothstep(0.03, 0.09, max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)));
    outgoingLight += ${vec(light.edge.color, light.edge.strength)} * (0.25 + 0.75 * diffuseColor.rgb) * edge * skyward * (0.5 + 0.9 * pow(max(dot(-eye, sunward), 0.0), 2.0));
  #endif
}
#endif
${OPAQUE}
${air}
#define AIR_DONE`;
  chunks.fog_fragment = `#ifndef AIR_DONE\n${air}\n#endif`;
}

/**
 * How bright lamps, flames and fuel burn: over 1 when the picture goes through the film curve and
 * bloom (Finish sets it), 1 when it's drawn straight to the screen.
 */
export const LAMP_GAIN: IUniform<number> = { value: 1 };

/**
 * Makes an unlit material a lamp, so the bloom picks it up. `burn` is how much of LAMP_GAIN it takes:
 * 0 none (smoke, foam), 1 all of it.
 */
export function lamp<T extends Material>(material: T, burn = 1): T {
  if (burn === 0) return material;
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.uLampGain = LAMP_GAIN;
    const end = shader.fragmentShader.lastIndexOf("}");
    shader.fragmentShader = `uniform float uLampGain;\n${shader.fragmentShader.slice(0, end)}  gl_FragColor.rgb *= mix(1.0, uLampGain, ${f(burn)});\n}`;
  };
  material.customProgramCacheKey = () => `${key}|lamp-${burn}`;
  return material;
}
