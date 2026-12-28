// Puts build.py's five guns into the one file the site loads: every piece compressed, every picture a WebP.
//
//     node scripts/guns/pack.mjs <build.py's folder> [apps/web/public/models/guns.glb]
//
// Each gun is five meshes (assault-body, -mag, -bolt, and the whole gun as -mid and -far) on one
// material: colour, whose alpha says how much of the rarity's colour shows; occlusion, roughness and
// metalness in one; and normals. Where its parts sit goes in the body node's extras.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const deps = new URL("../../node_modules/.pnpm/node_modules/", import.meta.url);
const { MeshoptEncoder: codec } = await import(new URL("meshoptimizer/meshopt_encoder.js", deps));
await codec.ready;
const sharp = createRequire(new URL("x.js", deps))("sharp");

const [from, to = new URL("../../apps/web/public/models/guns.glb", import.meta.url).pathname] = process.argv.slice(2);
const GUNS = ["pistol", "smg", "assault", "shotgun", "sniper"];
const EXT = "EXT_meshopt_compression";

const doc = { asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], textures: [], images: [], samplers: [{ magFilter: 9729, minFilter: 9987 }], accessors: [], bufferViews: [], buffers: [], extensionsUsed: [EXT, "KHR_mesh_quantization", "EXT_texture_webp"], extensionsRequired: [EXT, "KHR_mesh_quantization", "EXT_texture_webp"] };
const chunks = [];
let length = 0;
let open = 0;
function store(bytes) {
  const gap = -length & 3;
  if (gap) chunks.push(Buffer.alloc(gap));
  const at = length + gap;
  chunks.push(Buffer.from(bytes));
  length = at + bytes.length;
  return { buffer: 0, byteOffset: at, byteLength: bytes.length };
}
function packed(bytes, count, stride, mode, filter, target) {
  const held = store(codec.encodeGltfBuffer(bytes, count, stride, mode));
  const view = { buffer: 1, byteOffset: open, byteLength: count * stride, target, ...(mode === "ATTRIBUTES" ? { byteStride: stride } : {}), extensions: { [EXT]: { ...held, byteStride: stride, mode, count, ...(filter ? { filter } : {}) } } };
  open += (count * stride + 3) & ~3;
  return doc.bufferViews.push(view) - 1;
}

async function picture(name, image, quality, options = {}) {
  const bytes = await image.webp({ quality, effort: 6, ...options }).toBuffer();
  console.log(`  ${name}: ${(bytes.length / 1024).toFixed(0)} KB`);
  doc.images.push({ name, mimeType: "image/webp", bufferView: doc.bufferViews.push(store(bytes)) - 1 });
  return doc.textures.push({ sampler: 0, extensions: { EXT_texture_webp: { source: doc.images.length - 1 } } }) - 1;
}

for (const gun of GUNS) {
  console.log(gun);
  const png = (what) => sharp(`${from}/${gun}-${what}.png`).removeAlpha();
  const grey = async (what, size) => png(what).resize(size).extractChannel(0).raw().toBuffer();
  const raw = { width: 2048, height: 2048, channels: 1 };
  // The alpha runs from full (none of the rarity's colour) to half (all of it): no browser touches the colour under it.
  const rarity = (await grey("rarity", 2048)).map((v) => 255 - (v >> 1));
  const colour = await picture(`${gun}-colour`, png("colour").joinChannel(rarity, { raw }), 86, { alphaQuality: 90, exact: true });
  const [ao, rough, metal] = await Promise.all(["ao", "roughness", "metal"].map((what) => grey(what, 1024)));
  const orm = Buffer.alloc(1024 * 1024 * 3);
  for (let i = 0; i < ao.length; i += 1) orm.set([ao[i], rough[i], metal[i]], i * 3);
  const surface = await picture(`${gun}-surface`, sharp(orm, { raw: { width: 1024, height: 1024, channels: 3 } }), 82);
  const normal = await picture(`${gun}-normal`, png("normal").resize(1536), 88);
  const material = doc.materials.push({ name: gun, pbrMetallicRoughness: { baseColorTexture: { index: colour }, metallicRoughnessTexture: { index: surface } }, occlusionTexture: { index: surface }, normalTexture: { index: normal } }) - 1;

  const glb = readFileSync(`${from}/${gun}.glb`);
  const size = glb.readUInt32LE(12);
  const src = JSON.parse(glb.subarray(20, 20 + size));
  const bin = glb.subarray(28 + size);
  const read = (id, Type, width) => {
    const a = src.accessors[id];
    const at = (src.bufferViews[a.bufferView].byteOffset ?? 0) + (a.byteOffset ?? 0);
    return new Type(Uint8Array.from(bin.subarray(at, at + a.count * width * Type.BYTES_PER_ELEMENT)).buffer);
  };
  for (const part of ["body", "mag", "bolt", "mid", "far"]) {
    const node = src.nodes.find((n) => n.name === part);
    const { attributes, indices } = src.meshes[node.mesh].primitives[0];
    const vertices = src.accessors[attributes.POSITION].count;
    const list = src.accessors[indices].componentType === 5125 ? read(indices, Uint32Array, 1) : Uint32Array.from(read(indices, Uint16Array, 1));
    const position = read(attributes.POSITION, Float32Array, 3);
    const normals = read(attributes.NORMAL, Float32Array, 3);
    const uv = read(attributes.TEXCOORD_0, Float32Array, 2);
    const [renamed, used] = codec.reorderMesh(list, true, true);
    const sort = (values, width, wide = width) => {
      const out = new Float32Array(used * wide);
      for (let v = 0; v < vertices; v += 1) if (renamed[v] !== 0xffffffff) for (let k = 0; k < width; k += 1) out[renamed[v] * wide + k] = values[v * width + k];
      return out;
    };
    const p = sort(position, 3);
    const min = [0, 1, 2].map((k) => p.reduce((m, value, i) => (i % 3 === k ? Math.min(m, value) : m), Infinity));
    const max = [0, 1, 2].map((k) => p.reduce((m, value, i) => (i % 3 === k ? Math.max(m, value) : m), -Infinity));
    const accessor = (value) => doc.accessors.push(value) - 1;
    const wide = used > 65535;
    const primitive = {
      material,
      indices: accessor({ bufferView: packed(new Uint8Array((wide ? list : Uint16Array.from(list)).buffer), list.length, wide ? 4 : 2, "TRIANGLES", null, 34963), componentType: wide ? 5125 : 5123, count: list.length, type: "SCALAR" }),
      attributes: {
        POSITION: accessor({ bufferView: packed(codec.encodeFilterExp(p, used, 12, 14), used, 12, "ATTRIBUTES", "EXPONENTIAL", 34962), componentType: 5126, count: used, type: "VEC3", min, max }),
        NORMAL: accessor({ bufferView: packed(codec.encodeFilterOct(sort(normals, 3, 4), used, 4, 8), used, 4, "ATTRIBUTES", "OCTAHEDRAL", 34962), componentType: 5120, normalized: true, count: used, type: "VEC3" }),
        TEXCOORD_0: accessor({ bufferView: packed(codec.encodeFilterExp(sort(uv, 2), used, 8, 13), used, 8, "ATTRIBUTES", "EXPONENTIAL", 34962), componentType: 5126, count: used, type: "VEC2" }),
      },
    };
    const name = `${gun}-${part}`;
    const mesh = doc.meshes.push({ name, primitives: [primitive] }) - 1;
    doc.scenes[0].nodes.push(doc.nodes.push({ name, mesh, ...(part === "body" ? { extras: JSON.parse(readFileSync(`${from}/${gun}.json`, "utf8")) } : {}) }) - 1);
    console.log(`  ${part}: ${list.length / 3} triangles`);
  }
}

if (length & 3) store(Buffer.alloc(0)), chunks.push(Buffer.alloc(-length & 3)), (length += -length & 3);
doc.buffers = [{ byteLength: length }, { byteLength: open, extensions: { [EXT]: { fallback: true } } }];
let head = Buffer.from(JSON.stringify(doc));
head = Buffer.concat([head, Buffer.alloc(-head.length & 3, " ")]);
const words = (...values) => Buffer.from(Uint32Array.from(values).buffer);
const size = 28 + head.length + length;
writeFileSync(to, Buffer.concat([words(0x46546c67, 2, size, head.length, 0x4e4f534a), head, words(length, 0x004e4942), ...chunks]));
console.log(`${to}: ${(size / 1024 / 1024).toFixed(2)} MB`);
