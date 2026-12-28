/** Plants' sway in the wind, and their dissolve where they would hide you from the camera. */
import { Vector3, type IUniform, type Material } from "three";

export interface SharedUniforms {
  uTime: IUniform<number>;
}

export function makeSharedUniforms(): SharedUniforms {
  return { uTime: { value: 0 } };
}

/**
 * Where the chase camera looks (your character's chest, world metres). Foliage and rock between
 * the camera and that point, or right at the lens, dissolve in a screen-door dither so plants
 * never hide you (third-person convention). `uFocusOn` 0 turns it off (the island lab).
 * One object for every foliage material: the match's camera writes it each frame.
 */
export const FOLIAGE_FOCUS = {
  uFocus: { value: new Vector3() } as IUniform<Vector3>,
  uFocusOn: { value: 0 } as IUniform<number>,
};

/** Adds the sway (each vertex's aSway) and the camera dissolve to a lit material. */
export function patchFoliageMaterial<M extends Material>(material: M, shared: SharedUniforms): M {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uFocus = FOLIAGE_FOCUS.uFocus;
    shader.uniforms.uFocusOn = FOLIAGE_FOCUS.uFocusOn;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aSway;\nuniform float uTime;\nvarying vec3 vFolWorld;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec2 swayBase = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
#else
  vec2 swayBase = vec2(0.0);
#endif
  float swayPhase = uTime * 1.45 + swayBase.x * 0.37 + swayBase.y * 0.29;
  float gust = 0.75 + 0.25 * sin(uTime * 0.31 + swayBase.x * 0.05);
  transformed.x += sin(swayPhase) * 0.16 * aSway * gust;
  transformed.z += cos(swayPhase * 0.83) * 0.11 * aSway * gust;
  transformed.y += sin(swayPhase * 1.7) * 0.03 * aSway;`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
#ifdef USE_INSTANCING
  vFolWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
  vFolWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uFocus;\nuniform float uFocusOn;\nvarying vec3 vFolWorld;")
      .replace(
        "#include <clipping_planes_fragment>",
        `#include <clipping_planes_fragment>
  if (uFocusOn > 0.5) {
    // The segment from the lens to your chest; leaves near it (wider toward you) dissolve.
    vec3 seg = uFocus - cameraPosition;
    float t = clamp(dot(vFolWorld - cameraPosition, seg) / max(dot(seg, seg), 1e-4), 0.0, 1.0);
    float gap = distance(vFolWorld, cameraPosition + seg * t);
    float radius = mix(1.1, 2.4, t);
    float cut = (1.0 - smoothstep(radius * 0.55, radius, gap)) * step(t, 0.999);
    // Anything right at the lens goes too (the camera inside a crown).
    cut = max(cut, 1.0 - smoothstep(1.2, 2.2, distance(vFolWorld, cameraPosition)));
    // Screen-door fade (interleaved gradient noise): soft, and no sorting needed.
    float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (cut > dither * 0.94 + 0.03) discard;
  }`,
      );
  };
  material.customProgramCacheKey = () => "foliage-sway-focus";
  return material;
}
