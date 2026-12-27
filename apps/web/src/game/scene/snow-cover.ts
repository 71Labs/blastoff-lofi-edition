/** Snow lying on whatever faces the sky: a few instructions in a lit material's fragment shader, no texture. */
import type { WebGLProgramParametersWithUniforms } from "three";

/** Call from onBeforeCompile. `amount` 0..1 is how white the settled snow is. */
export function addSnow(shader: Pick<WebGLProgramParametersWithUniforms, "fragmentShader">, amount = 0.92): void {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <normal_fragment_maps>",
    `#include <normal_fragment_maps>
  // The face's own slope (no normal map), so a bumpy roof still whitens evenly.
  float snowUp = dot(normalize(vNormal), normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.92, 1.0), smoothstep(0.62, 0.78, snowUp) * ${amount.toFixed(2)});`,
  );
}
