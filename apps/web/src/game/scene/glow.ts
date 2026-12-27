import { AddEquation, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, type Material } from "three";
import { lamp } from "./light";

/**
 * Makes a material glow so it shows on snow too. Plain additive light turns anything over a bright
 * scene white; here the light also covers what's behind it, by as much as it's bright, so a coral
 * spark stays coral. Black adds nothing, as before. `burn` is how much it shines (see lamp): 0 for smoke and foam.
 */
export function glow<T extends Material>(material: T, burn = 1): T {
  material.blending = CustomBlending;
  material.blendEquation = AddEquation;
  material.blendSrc = OneFactor;
  material.blendDst = OneMinusSrcAlphaFactor;
  material.transparent = true;
  material.defines = { ...material.defines, GLOWS: "" };
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    const end = shader.fragmentShader.lastIndexOf("}");
    shader.fragmentShader = `${shader.fragmentShader.slice(0, end)}
      gl_FragColor.rgb *= gl_FragColor.a;
      gl_FragColor.a = min( 1.0, max( gl_FragColor.r, max( gl_FragColor.g, gl_FragColor.b ) ) );
    }`;
  };
  material.customProgramCacheKey = () => `${key}|glow`;
  return lamp(material, burn);
}
