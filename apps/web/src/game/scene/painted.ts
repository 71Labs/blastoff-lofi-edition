/** A photographed texture made to look painted: read a couple of mip levels soft, its light in flat steps, greys turned cool and colours a little stronger. */
import type { WebGLProgramParametersWithUniforms } from "three";

/** Call from onBeforeCompile on a material that has (or may have) a colour map. */
export function paintMap(shader: Pick<WebGLProgramParametersWithUniforms, "fragmentShader">): void {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <map_fragment>",
    /* glsl */ `#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv, 1.75 );
  vec3 pmC = sampledDiffuseColor.rgb;
  float pmL = max( 0.02, dot( pmC, vec3( 0.299, 0.587, 0.114 ) ) );
  float pmS = sqrt( pmL ) * 6.0;
  float pmStep = floor( pmS ) + smoothstep( 0.35, 0.65, fract( pmS ) );
  pmC *= pow( pmStep / 6.0, 2.0 ) / pmL;
  float pmHue = smoothstep( 0.06, 0.3, ( max( pmC.r, max( pmC.g, pmC.b ) ) - min( pmC.r, min( pmC.g, pmC.b ) ) ) / max( pmL, 0.05 ) );
  pmC = mix( pmC * vec3( 0.86, 0.97, 1.22 ), mix( vec3( pmL ), pmC, 1.3 ), pmHue );
  diffuseColor *= vec4( max( pmC, 0.0 ), sampledDiffuseColor.a );
#endif`,
  );
}
