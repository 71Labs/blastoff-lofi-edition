import { BufferGeometry, Float32BufferAttribute, type BufferAttribute, type InterleavedBufferAttribute, type Mesh, type Object3D } from "three";

/**
 * A plain float copy of a mesh's geometry. Quantized models (KHR_mesh_quantization: normalized
 * int16 positions and normals, often interleaved) can't take a node transform in place, since
 * the result would be written back into the int16 array; this reads every attribute through
 * getX/getY/getZ (which undo the normalization) into its own Float32Array.
 */
function floatCopy(source: BufferGeometry): BufferGeometry {
  const geometry = new BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes) as [string, BufferAttribute | InterleavedBufferAttribute][]) {
    const size = attribute.itemSize;
    const values = new Float32Array(attribute.count * size);
    for (let i = 0; i < attribute.count; i += 1) {
      values[i * size] = attribute.getX(i);
      if (size > 1) values[i * size + 1] = attribute.getY(i);
      if (size > 2) values[i * size + 2] = attribute.getZ(i);
      if (size > 3) values[i * size + 3] = attribute.getW(i);
    }
    geometry.setAttribute(name, new Float32BufferAttribute(values, size));
  }
  const index = source.getIndex();
  if (index) geometry.setIndex(index.clone());
  for (const group of source.groups) geometry.addGroup(group.start, group.count, group.materialIndex);
  return geometry;
}

/**
 * Bake model node transforms into owned geometry, one per mesh in scene order; the shared GLTF
 * cache stays untouched. `foliage` adds the aSway wind weight (0 below the crown, 1 at its top).
 */
export function bakeModelGeometry(scene: Object3D, foliage = false): BufferGeometry[] {
  scene.updateMatrixWorld(true);
  const geometries: BufferGeometry[] = [];
  scene.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    const geometry = floatCopy(mesh.geometry).applyMatrix4(mesh.matrixWorld);
    if (foliage) {
      const position = geometry.getAttribute("position");
      const sway = new Float32Array(position.count);
      for (let i = 0; i < sway.length; i += 1) sway[i] = Math.max(0, Math.min(1, (position.getY(i) - 6.3) / 4.7));
      geometry.setAttribute("aSway", new Float32BufferAttribute(sway, 1));
    }
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    geometries.push(geometry);
  });
  return geometries;
}
