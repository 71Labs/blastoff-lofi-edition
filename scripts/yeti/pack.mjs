// The last step of build.py: packs yeti.glb's meshes, about half the file. Triangles and vertices
// are put in the order the codec and the graphics card's cache like best, then every attribute goes
// through the same compression as the rig's clips. No value changes: only the order does, and each
// piece keeps its faces first and its outline shell after them (yeti.ts draws them apart).
//
//     node scripts/yeti/pack.mjs <yeti.glb>
import { readFileSync, writeFileSync } from "node:fs";

// It comes with three's types, so it isn't in our own package.json.
const { MeshoptEncoder: codec } = await import(new URL("../../node_modules/.pnpm/node_modules/meshoptimizer/meshopt_encoder.js", import.meta.url));
await codec.ready;

const NUMBERS = { VEC2: 2, VEC3: 3, VEC4: 4 };
const BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5126: 4 };
const NONE = 0xffffffff;

const file = process.argv[2];
const glb = readFileSync(file);
const jsonLength = glb.readUInt32LE(12);
const doc = JSON.parse(glb.subarray(20, 20 + jsonLength));
const bin = glb.subarray(28 + jsonLength);
if (doc.bufferViews[doc.accessors[doc.meshes[0].primitives[0].indices].bufferView].extensions) {
  console.log("already packed");
  process.exit();
}

const views = [];
const chunks = [];
let length = 0;
let unpacked = 0; // what the compressed views add up to once open (glTF asks for it; nobody downloads it)

function store(bytes) {
  const gap = -length & 3;
  if (gap) chunks.push(Buffer.alloc(gap));
  const at = length + gap;
  chunks.push(bytes);
  length = at + bytes.length;
  return { buffer: 0, byteOffset: at, byteLength: bytes.length };
}

function reserve(size) {
  const at = unpacked;
  unpacked += (size + 3) & ~3;
  return at;
}

function compress(bytes, count, stride, mode, target) {
  const held = store(codec.encodeGltfBuffer(bytes, count, stride, mode, 0));
  const view = { buffer: 1, byteOffset: reserve(count * stride), byteLength: count * stride, target };
  if (mode === "ATTRIBUTES") view.byteStride = stride;
  view.extensions = { EXT_meshopt_compression: { ...held, byteStride: stride, mode, count } };
  return views.push(view) - 1;
}

const done = new Set();
for (const mesh of doc.meshes) {
  for (const part of mesh.primitives) {
    const list = doc.accessors[part.indices];
    const from = doc.bufferViews[list.bufferView].byteOffset + (list.byteOffset ?? 0);
    const index = Uint32Array.from({ length: list.count }, (_, i) => bin.readUInt16LE(from + i * 2));
    const vertices = doc.accessors[part.attributes.POSITION].count;

    // Faces and shell are each put in order on their own.
    const faces = (doc.nodes.find((n) => doc.meshes[n.mesh] === mesh)?.extras?.faces ?? mesh.extras?.faces ?? list.count / 3) * 3;
    for (const [start, end] of [[0, faces], [faces, list.count]]) {
      if (start === end) continue;
      const run = index.slice(start, end);
      const [renamed] = codec.reorderMesh(run, true, true);
      const original = new Uint32Array(vertices);
      renamed.forEach((to, was) => to !== NONE && (original[to] = was));
      run.forEach((v, i) => (index[start + i] = original[v]));
    }
    // Then the vertices, in the order the triangles meet them.
    const place = new Uint32Array(vertices).fill(NONE);
    let used = 0;
    index.forEach((v, i) => {
      if (place[v] === NONE) place[v] = used++;
      index[i] = place[v];
    });

    list.bufferView = compress(new Uint8Array(Uint16Array.from(index).buffer), index.length, 2, "TRIANGLES", 34963);
    delete list.byteOffset;
    done.add(list);
    for (const id of Object.values(part.attributes)) {
      const values = doc.accessors[id];
      const view = doc.bufferViews[values.bufferView];
      const size = NUMBERS[values.type] * BYTES[values.componentType];
      const stride = view.byteStride ?? size;
      const at = view.byteOffset + (values.byteOffset ?? 0);
      const sorted = new Uint8Array(used * stride);
      for (let v = 0; v < vertices; v += 1) if (place[v] !== NONE) sorted.set(bin.subarray(at + v * stride, at + v * stride + size), place[v] * stride);
      values.bufferView = compress(sorted, used, stride, "ATTRIBUTES", 34962);
      values.count = used;
      delete values.byteOffset;
      done.add(values);
    }
  }
}

// Everything else (clips, bind matrices, textures) is carried over as it is.
const moved = new Map();
function carry(id) {
  if (!moved.has(id)) {
    const view = structuredClone(doc.bufferViews[id]);
    const packed = view.extensions?.EXT_meshopt_compression;
    const { byteOffset = 0, byteLength } = packed ?? view;
    Object.assign(packed ?? view, store(bin.subarray(byteOffset, byteOffset + byteLength)));
    if (packed) view.byteOffset = reserve(view.byteLength);
    moved.set(id, views.push(view) - 1);
  }
  return moved.get(id);
}
for (const values of doc.accessors) if (!done.has(values)) values.bufferView = carry(values.bufferView);
for (const image of doc.images) image.bufferView = carry(image.bufferView);
if (length & 3) store(Buffer.alloc(-length & 3));

doc.bufferViews = views;
doc.buffers = [{ byteLength: length }, { byteLength: unpacked, extensions: { EXT_meshopt_compression: { fallback: true } } }];
let head = Buffer.from(JSON.stringify(doc));
head = Buffer.concat([head, Buffer.alloc(-head.length & 3, " ")]);
const words = (...values) => Buffer.from(Uint32Array.from(values).buffer);
const [GLTF, JSON_CHUNK, BIN_CHUNK] = [0x46546c67, 0x4e4f534a, 0x004e4942];
const size = 28 + head.length + length;
writeFileSync(file, Buffer.concat([words(GLTF, 2, size, head.length, JSON_CHUNK), head, words(length, BIN_CHUNK), ...chunks]));
console.log(`packed: ${(glb.length / 1024).toFixed(0)} KB to ${(size / 1024).toFixed(0)} KB`);
