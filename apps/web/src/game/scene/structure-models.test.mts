/**
 * The building and prop models against the sim: every model kind has a model on disk, every
 * instance faces and stands where its structure does, and (decoding the real GLBs) the prepared
 * models' walls meet their footprints, their decks and roofs land on the climbable tops, and the
 * railing gaps sit where the ladders come up.
 */
import { readFileSync } from "node:fs";
import { campaign } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { BufferGeometry, Group, InterleavedBuffer, InterleavedBufferAttribute, BufferAttribute, Mesh, Vector3 } from "three";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { bakeModelGeometry } from "@/game/scene/model-parts";
import {
  MODEL_KINDS,
  STRUCTURE_MODEL_IDS,
  ladderMeetsGap,
  mapKnots,
  modelIdFor,
  modelSpec,
  placeStructureModel,
  prepareModelGeometry,
  worldModel,
  type StructureModelId,
} from "@/game/scene/structure-models";

const MM = 0.001;
// The real chapter, its greybox blocks (drawn by greybox.ts) aside.
const chapter = campaign.buildChapter1();
const world = { structures: chapter.structures.map((s) => ({ ...s, kind: s.kind as campaign.StructureKind, block: s.kind === "block" })) };
const climbs = new Map(chapter.climbs.map((climb) => [climb.structureIndex, climb]));
const publicFile = (url: string) => new URL(`../../../public${url}`, import.meta.url);

/* ------------------------------------------------------- reading the GLBs */

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const ARRAYS: Record<number, Int8ArrayConstructor | Uint8ArrayConstructor | Int16ArrayConstructor | Uint16ArrayConstructor | Uint32ArrayConstructor | Float32ArrayConstructor> = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
};

/** A model GLB as a three scene (one mesh, its node transform), meshopt and quantization decoded as GLTFLoader would. */
function readModel(url: string): Group {
  const raw = readFileSync(publicFile(url));
  expect(raw.readUInt32LE(0), `${url} is a GLB (is Git LFS checked out?)`).toBe(0x46546c67);
  const jsonLength = raw.readUInt32LE(12);
  const json = JSON.parse(raw.subarray(20, 20 + jsonLength).toString());
  const binStart = 20 + jsonLength + 8;
  const bin = raw.subarray(binStart, binStart + raw.readUInt32LE(20 + jsonLength));
  const view = (index: number): { bytes: Uint8Array; stride: number | undefined } => {
    const v = json.bufferViews[index];
    const ext = v.extensions?.EXT_meshopt_compression;
    if (!ext) return { bytes: new Uint8Array(bin.buffer, bin.byteOffset + (v.byteOffset ?? 0), v.byteLength), stride: v.byteStride };
    const target = new Uint8Array(ext.count * ext.byteStride);
    MeshoptDecoder.decodeGltfBuffer(target, ext.count, ext.byteStride, new Uint8Array(bin.buffer, bin.byteOffset + (ext.byteOffset ?? 0), ext.byteLength), ext.mode, ext.filter);
    return { bytes: target, stride: v.byteStride };
  };
  const attribute = (index: number) => {
    const a = json.accessors[index];
    const { bytes, stride } = view(a.bufferView);
    const Array = ARRAYS[a.componentType]!;
    const size = COMPONENTS[a.type]!;
    const copy = bytes.slice().buffer;
    if (stride && stride !== size * Array.BYTES_PER_ELEMENT) {
      const items = new Array(copy, 0, (a.count * stride) / Array.BYTES_PER_ELEMENT);
      return new InterleavedBufferAttribute(new InterleavedBuffer(items, stride / Array.BYTES_PER_ELEMENT), size, (a.byteOffset ?? 0) / Array.BYTES_PER_ELEMENT, a.normalized ?? false);
    }
    return new BufferAttribute(new Array(copy, a.byteOffset ?? 0, a.count * size), size, a.normalized ?? false);
  };
  const prim = json.meshes[0].primitives[0];
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", attribute(prim.attributes.POSITION));
  geometry.setAttribute("normal", attribute(prim.attributes.NORMAL));
  geometry.setAttribute("uv", attribute(prim.attributes.TEXCOORD_0));
  geometry.setIndex(attribute(prim.indices) as BufferAttribute);
  const node = json.nodes.find((n: { mesh?: number }) => n.mesh === 0);
  const mesh = new Mesh(geometry);
  if (node.translation) mesh.position.fromArray(node.translation);
  if (node.scale) mesh.scale.fromArray(node.scale);
  if (node.rotation) mesh.quaternion.fromArray(node.rotation);
  const group = new Group();
  group.add(mesh);
  return group;
}

function prepared(id: StructureModelId, far = false): BufferGeometry {
  const model = worldModel(id);
  const [baked] = bakeModelGeometry(readModel(far ? model.farUrl : model.url));
  return prepareModelGeometry(id, baked!);
}

/** The height of the biggest up-facing area between y0 and y1 (m, 2 cm bins). */
function deckHeight(geometry: BufferGeometry, y0: number, y1: number): number {
  const position = geometry.getAttribute("position");
  const index = geometry.getIndex()!;
  const bins = new Map<number, number>();
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  for (let t = 0; t < index.count; t += 3) {
    a.fromBufferAttribute(position, index.getX(t));
    b.fromBufferAttribute(position, index.getX(t + 1));
    c.fromBufferAttribute(position, index.getX(t + 2));
    const normal = b.clone().sub(a).cross(c.clone().sub(a));
    const area = normal.length() / 2;
    if (area === 0 || normal.y / (2 * area) < 0.95) continue;
    const y = (a.y + b.y + c.y) / 3;
    if (y < y0 || y > y1) continue;
    const bin = Math.round(y / 0.02);
    bins.set(bin, (bins.get(bin) ?? 0) + area);
  }
  let best = 0;
  let bestArea = 0;
  for (const [bin, area] of bins) if (area > bestArea) [best, bestArea] = [bin, area];
  return best * 0.02;
}

/** The x and z extents of the vertices between heights y0 and y1 (m). */
function extents(geometry: BufferGeometry, y0: number, y1: number) {
  const position = geometry.getAttribute("position");
  const e = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < position.count; i += 1) {
    const y = position.getY(i);
    if (y < y0 || y > y1) continue;
    e.minX = Math.min(e.minX, position.getX(i));
    e.maxX = Math.max(e.maxX, position.getX(i));
    e.minZ = Math.min(e.minZ, position.getZ(i));
    e.maxZ = Math.max(e.maxZ, position.getZ(i));
  }
  return e;
}

/* -------------------------------------------------------------------- tests */

describe("island structure models", () => {
  it("draws every model kind's structures with a model listed in world-models.json", () => {
    for (const s of world.structures) {
      const id = modelIdFor(s);
      expect(id !== null, s.id).toBe(MODEL_KINDS.has(s.kind));
      if (id) expect(STRUCTURE_MODEL_IDS).toContain(id);
    }
    for (const id of STRUCTURE_MODEL_IDS) {
      const model = worldModel(id);
      expect(model.url).toBe(`/models/world/${id}.glb`);
      expect(model.farUrl).toBe(`/models/world/${id}-far.glb`);
    }
    // Houses and stalls by variant.
    expect(modelIdFor({ kind: "house", variant: 5 })).toBe("house-b");
    expect(modelIdFor({ kind: "stall", variant: 3 })).toBe("stall-cloth");
    expect(modelIdFor({ kind: "crate", variant: 0 })).toBeNull();
  });

  it("places each model on its structure's base, turned to its facing", () => {
    const front = new Vector3();
    const origin = new Vector3();
    world.structures.forEach((s, index) => {
      const climb = climbs.get(index);
      const placement = placeStructureModel(s, climb);
      if (!placement) return;
      const spec = modelSpec(placement.id);
      origin.set(0, 0, 0).applyMatrix4(placement.matrix);
      expect(origin.x, s.id).toBeCloseTo(s.x * MM, 5);
      expect(origin.z, s.id).toBeCloseTo(s.z * MM, 5);
      expect(origin.y, s.id).toBeCloseTo(s.y * MM - (spec.sink ?? 0) * placement.matrix.getMaxScaleOnAxis(), 3);
      // The model's front (+z) faces the way the structure does, unless it turns to its ladder or its footprint.
      front.set(0, 0, 1).applyMatrix4(placement.matrix).sub(origin).normalize();
      const [fx, fz] = campaign.FACE_DIRS[placement.turn]!;
      expect(front.x, s.id).toBeCloseTo(fx, 5);
      expect(front.z, s.id).toBeCloseTo(fz, 5);
      if (!spec.turnsToLadder && !spec.turnsToFit) expect(placement.turn, s.id).toBe(s.facing);
      // Its ladder comes up where the railing is open.
      if (climb) expect(ladderMeetsGap(placement.id, placement.turn, climb), s.id).toBe(true);
    });
    // The hangar lies along its footprint's long side, its door down the apron (+z).
    const hangar = world.structures.find((s) => s.kind === "hangar")!;
    expect(placeStructureModel(hangar)!.turn).toBe(0);
  });

  it("puts every climbable's model deck on the sim's top", () => {
    world.structures.forEach((s, index) => {
      const climb = climbs.get(index);
      const placement = placeStructureModel(s, climb);
      if (!placement || !climb) return;
      const deck = modelSpec(placement.id).deck!;
      const top = new Vector3(0, deck, 0).applyMatrix4(placement.matrix);
      expect(top.y, s.id).toBeCloseTo(climb.top.y * MM, 4);
    });
  });

  it("maps through piecewise knots and carries on past the ends", () => {
    const knots = [[0, 0], [2, 1], [4, 5]] as const;
    expect(mapKnots(knots, 1)).toEqual({ value: 0.5, slope: 0.5 });
    expect(mapKnots(knots, 3)).toEqual({ value: 3, slope: 2 });
    expect(mapKnots(knots, -2).value).toBe(-1);
    expect(mapKnots(knots, 6).value).toBe(9);
  });

  it("fits the real models: walls on the footprint, decks on the tops, gaps at the ladders", () => {
    // Walls between 1 and 3 m up meet the footprint's edges (3 cm in).
    for (const id of ["house-a", "house-b", "house-c", "house-d", "shed"] as const) {
      const spec = modelSpec(id);
      const e = extents(prepared(id), 1, 3);
      expect(e.minX, id).toBeCloseTo(-spec.w / 2 + 0.03, 1);
      expect(e.maxX, id).toBeCloseTo(spec.w / 2 - 0.03, 1);
      expect(e.minZ, id).toBeCloseTo(-spec.d / 2 + 0.03, 1);
    }
    // Decks, porches and roofs where the sim stands you.
    const decks: [StructureModelId, number, number][] = [["hut", 1.2, 1.8], ["lookout", 3.1, 3.7], ["lifeguard", 2.2, 2.8], ["tower", 15.5, 16.5], ["gantry", 19.5, 20.5], ["tank", 8.8, 9.6]];
    for (const [id, y0, y1] of decks) {
      for (const far of [false, true]) expect(deckHeight(prepared(id, far), y0, y1), `${id}${far ? " far" : ""}`).toBeCloseTo(modelSpec(id).deck!, 1);
    }
    // The tank's cone roof is pressed flat inside its railing: nothing over 25 cm above the deck there.
    const tank = prepared("tank").getAttribute("position");
    for (let i = 0; i < tank.count; i += 1) if (Math.hypot(tank.getX(i), tank.getZ(i)) < 3.6) expect(tank.getY(i)).toBeLessThan(9.25);
    // The lookout's roof is high enough to stand under: 2.4 m over its deck inside the corner posts.
    const roof = prepared("lookout").getAttribute("position");
    let lowestRoof = Infinity;
    for (let i = 0; i < roof.count; i += 1) if (Math.abs(roof.getX(i)) < 1 && Math.abs(roof.getZ(i)) < 1 && roof.getY(i) > 4.2) lowestRoof = Math.min(lowestRoof, roof.getY(i));
    expect(lowestRoof - 3.4).toBeGreaterThan(2.4);
    // The railing gaps: no triangle left where the ladder comes up.
    for (const id of ["lookout", "lifeguard", "gantry", "tank"] as const) {
      const gap = modelSpec(id).gap!;
      const geometry = prepared(id);
      const position = geometry.getAttribute("position");
      const index = geometry.getIndex()!;
      for (let t = 0; t < index.count; t += 3) {
        const c = new Vector3();
        for (let k = 0; k < 3; k += 1) c.add(new Vector3().fromBufferAttribute(position, index.getX(t + k)));
        c.divideScalar(3);
        const out = [c.z, c.x, -c.z, -c.x][gap.side]!;
        const across = gap.side % 2 === 0 ? c.x : c.z;
        expect(out >= gap.from && Math.abs(across) <= gap.half && c.y >= gap.y[0] && c.y <= gap.y[1], id).toBe(false);
      }
    }
  }, 30_000); // parses every GLB in the pack: slow when the whole suite runs in parallel
});
