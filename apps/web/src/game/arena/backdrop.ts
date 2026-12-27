/**
 * The arena's sky shader: the painted mountains (scene/mountains.ts) by view direction, so they
 * turn with the camera. The sky quad and everything in the 3D surroundings that fades into the
 * distance share `arenaBackdrop`, so the sea and the harbour dissolve into exactly what is drawn
 * behind them.
 */
import { airGlsl } from "../scene/light";
import { MOUNTAIN_VIEW_GLSL } from "../scene/mountains";
import { ARENA_LIGHT } from "./look";

export const SKY_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  // A full-screen triangle pair pinned to the far plane; no camera transform.
  gl_Position = vec4(position.xy, 0.9999, 1.0);
}
`;

/** `arenaSky(dir)`: the sky's light toward `dir`; `arenaBackdrop(uv)`: at a point on the screen. Linear, before the film curve. */
export const BACKDROP_PARS = /* glsl */ `
uniform sampler2D uMap;
/** The camera's rotation, and the tangents of half its field of view (across, up). */
uniform mat3 uLook;
uniform vec2 uLens;
uniform vec3 uSunColor;
uniform vec3 uSunToward;
uniform vec2 uViewportInv;
/** The sun on screen (0..1 from the bottom left; far off when it's behind you) and the aspect (w / h). */
uniform vec2 uSun;
uniform float uAspect;
${airGlsl(ARENA_LIGHT)}
${MOUNTAIN_VIEW_GLSL}
vec3 arenaSky(vec3 dir) {
  vec3 sky = mountainView(uMap, dir, uSunToward, uSunColor);
  // The film curve pales a bright sky: a little more colour going in holds it blue.
  float lit = dot(sky, vec3(0.2126, 0.7152, 0.0722));
  sky = max(mix(vec3(lit), sky, 1.0 + 0.18 * smoothstep(0.08, 0.35, lit)), 0.0);
  // The feet of the mountains sink into the haze the far ice fades to.
  return mix(sky, airColor(dir), 1.0 - smoothstep(-0.012, 0.03, dir.y));
}
vec3 arenaBackdrop(vec2 screenUv) {
  return arenaSky(normalize(uLook * vec3((screenUv * 2.0 - 1.0) * uLens, -1.0)));
}
`;

export const SKY_FRAGMENT = /* glsl */ `
${BACKDROP_PARS}
varying vec2 vUv;

void main() {
  gl_FragColor = vec4(arenaBackdrop(vUv), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
