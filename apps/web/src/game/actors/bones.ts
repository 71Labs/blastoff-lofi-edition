/**
 * A skinned mesh's bones as plain numbers that go with its draw call. three hands them over as a
 * texture, which changes every frame and so has to reach the GPU again in the middle of the
 * picture; that costs more than drawing the body does.
 */
import type { Material, Skeleton } from "three";

/**
 * The skeleton's matrices, brought up to date whenever three updates the skeleton. A pose gone wrong
 * (not a number) leaves the last good one: three can't send an array that starts with NaN, and stops
 * drawing altogether.
 */
export function boneNumbers(skeleton: Skeleton): Float32Array {
  // Making the texture is when three settles which array it writes to.
  if (!skeleton.boneTexture) skeleton.computeBoneTexture();
  const latest = (skeleton.boneMatrices as Float32Array).subarray(0, skeleton.bones.length * 16);
  const good = latest.slice();
  const update = skeleton.update.bind(skeleton);
  skeleton.update = () => {
    update();
    if (Number.isFinite(latest[0])) good.set(latest);
  };
  return good;
}

/** Has a material read its bones from `bones`: it can draw that one body only. */
export function readBones(material: Material, bones: Float32Array): void {
  const count = bones.length / 16;
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.uBones = { value: bones };
    shader.vertexShader = shader.vertexShader.replace(
      "#include <skinning_pars_vertex>",
      `#ifdef USE_SKINNING
  uniform mat4 bindMatrix;
  uniform mat4 bindMatrixInverse;
  uniform mat4 uBones[${count}];
  mat4 getBoneMatrix( const in float i ) { return uBones[int( i )]; }
#endif`,
    );
  };
  material.customProgramCacheKey = () => `${key}|bones-${count}`;
}
