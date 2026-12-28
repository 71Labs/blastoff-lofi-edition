/**
 * The Royale island's own pieces, made in code: boulders with snow on them (the match's rocks, so
 * they're cover on every tier), ledges on the sheer faces, and the falls, frozen where they fell.
 * No React.
 */
import type { royale } from "@lofi/game-core";
import { BufferGeometry, Color, IcosahedronGeometry, Matrix4, Quaternion, Vector3 } from "three";
import { MeshBuilder, color, cylinder, mixHex, sphere, xf } from "@/game/scene/builder";

const MM = 0.001;
const ROCK = ["#3f4e7a", "#7583ab"] as const;
const SNOW = "#f7fbff";

/** A boulder: facets of blue-grey stone, snow on whatever faces up. Base about y = 0, about 1 m across each way. */
export function boulder(): BufferGeometry {
  const source = new IcosahedronGeometry(1, 1);
  const pos = source.getAttribute("position");
  const v = new Vector3();
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    const key = Math.round(v.x * 100) * 73856093 + Math.round(v.y * 100) * 19349663 + Math.round(v.z * 100) * 83492791;
    v.multiplyScalar(1 + (((key >>> 0) % 1000) / 1000 - 0.5) * 0.34);
    pos.setXYZ(i, v.x * 1.15, Math.max(-0.35, v.y) * 0.72 + 0.22, v.z);
  }
  source.computeVertexNormals();
  const b = new MeshBuilder();
  const white = color(SNOW);
  b.add(source, new Matrix4(), (p, n) => {
    if (n.y > 0.55) return new Color().copy(white);
    return mixHex(ROCK[0], ROCK[1], Math.max(0, Math.min(1, 0.25 + p.y * 0.5 + n.x * 0.25)));
  });
  source.dispose();
  return b.build(() => 0);
}

export interface Placed {
  matrices: Float32Array;
  spheres: Float32Array;
}

/** Heightfield cells steeper than this drop (mm over one cell) get ledges. */
const CLIFF_DROP_MILLI = 2600;

/** Every boulder: the match's own, then ledges on faces too steep to stand on. */
export function placeRocks(world: royale.World, bounds: { cy: number; radius: number }): Placed {
  const all: Matrix4[] = [];
  const up = new Vector3(0, 1, 0);
  const at = new Vector3();
  const q = new Quaternion();
  const s = new Vector3();
  const put = (x: number, y: number, z: number, turn: number, w: number, h: number, d: number): void => {
    all.push(new Matrix4().compose(at.set(x, y, z), q.setFromAxisAngle(up, turn), s.set(w, h, d)));
  };
  for (const f of world.foliage) {
    if (f.kind !== "rock") continue;
    const k = f.scale / 1000;
    // Sea stacks stand tall out of the water; land rocks sit low.
    const tall = f.y < world.waterLevelMilli ? 2.4 : 1;
    put(f.x * MM, f.y * MM - 0.35 * k, f.z * MM, (f.turn * Math.PI) / 180, k * (0.9 + (f.variant % 2) * 0.25), k * (0.75 + (f.variant >> 1) * 0.2) * tall, k);
  }
  const { size, cellMilli: cell, falls } = world;
  const fx = falls.bottom.x - falls.top.x;
  const fz = falls.bottom.z - falls.top.z;
  const nearFalls = (x: number, z: number): boolean => {
    const t = Math.max(-0.5, Math.min(1.5, ((x - falls.top.x) * fx + (z - falls.top.z) * fz) / (fx * fx + fz * fz || 1)));
    return Math.hypot(x - (falls.top.x + fx * t), z - (falls.top.z + fz * t)) < falls.width / 2 + 2500;
  };
  for (let iz = 0; iz < size - 1; iz += 1) {
    for (let ix = 0; ix < size - 1; ix += 1) {
      if ((ix + iz) % 2 === 1) continue;
      const corners = [0, 1, size, size + 1].map((o) => world.heights[iz * size + ix + o]!);
      const lo = Math.min(...corners);
      const hi = Math.max(...corners);
      if (hi - lo < CLIFF_DROP_MILLI || hi < world.waterLevelMilli + 500) continue;
      const x = world.originMilli + ix * cell + cell / 2;
      const z = world.originMilli + iz * cell + cell / 2;
      if (nearFalls(x, z)) continue;
      const layers = Math.max(1, Math.round((hi - lo) / 3500));
      for (let k = 0; k < layers; k += 1) {
        const r = ((Math.imul(ix * 92821 + iz * 68917 + k * 1013, 0x9e3779b1) >>> 0) % 1000) / 1000;
        const y = lo + ((hi - lo) * (k + 0.5)) / layers;
        put(x * MM, y * MM - 0.6, z * MM, r * Math.PI * 2, 2 + r * 0.9, Math.max(1.4, ((hi - lo) / layers) * MM * 1.25), 2.7 - r * 0.9);
      }
    }
  }
  const matrices = new Float32Array(all.length * 16);
  const spheres = new Float32Array(all.length * 4);
  all.forEach((m, i) => {
    m.toArray(matrices, i * 16);
    m.decompose(at, q, s);
    spheres.set([at.x, at.y + bounds.cy * s.y, at.z, bounds.radius * Math.max(s.x, s.y, s.z)], i * 4);
  });
  return { matrices, spheres };
}

/** The falls, frozen: columns of ice down the face, icicles at the lip, a ruffle of ice where they meet the pool. */
export function frozenFalls(falls: royale.Waterfall): BufferGeometry {
  const b = new MeshBuilder();
  const top = new Vector3(falls.top.x, falls.top.y, falls.top.z).multiplyScalar(MM);
  const foot = new Vector3(falls.bottom.x, falls.bottom.y, falls.bottom.z).multiplyScalar(MM);
  const out = new Vector3(foot.x - top.x, 0, foot.z - top.z).normalize();
  const along = new Vector3(-out.z, 0, out.x);
  const width = falls.width * MM;
  const world = new Matrix4();
  const roll = (i: number, k: number): number => {
    const h = Math.imul(i * 7919 + k * 104729 + 17, 0x9e3779b1) >>> 0;
    return ((h ^ (h >>> 13)) % 1000) / 1000;
  };
  const ice = (p: Vector3, n: Vector3): Color => {
    if (n.y > 0.7) return new Color().copy(color(SNOW));
    const t = Math.max(0, Math.min(1, (p.y - foot.y) / (top.y - foot.y)));
    return mixHex("#3f8fd6", "#d9f2ff", 0.25 + 0.5 * t + 0.25 * Math.abs(n.x));
  };
  const from = new Vector3();
  const to = new Vector3();
  const middle = new Vector3();
  const lean = new Quaternion();
  const upright = new Vector3(0, 1, 0);
  const strand = (a: Vector3, c: Vector3, thick: number, taper: number): void => {
    const dir = c.clone().sub(a);
    const length = dir.length();
    lean.setFromUnitVectors(upright, dir.normalize());
    middle.copy(a).add(c).multiplyScalar(0.5);
    b.add(cylinder(7, 1, taper), new Matrix4().compose(middle, lean, new Vector3(thick, length, thick)), ice);
  };
  const columns = 11;
  for (let i = 0; i < columns; i += 1) {
    const u = (i + 0.5) / columns - 0.5;
    const r = roll(i, 1);
    // From the lip it swells out and down the face to the pool.
    from.copy(top).addScaledVector(along, u * width).addScaledVector(out, 0.2);
    from.y += 0.15;
    to.copy(foot).addScaledVector(along, u * width * 1.12).addScaledVector(out, 0.5 + r * 0.9);
    to.y -= 0.8;
    const knee = from.clone().lerp(to, 0.35).addScaledVector(out, 0.9 + r * 0.6);
    // (Down, so the thick end is the foot.)
    strand(knee, from, 0.42 + r * 0.2, 1.25);
    strand(knee, to, 0.55 + r * 0.25, 0.85);
    // Icicles off the lip and the knee.
    for (let k = 0; k < 3; k += 1) {
      const root = (k === 0 ? from : knee).clone().addScaledVector(along, (roll(i, k + 5) - 0.5) * 0.9).addScaledVector(out, 0.35 + roll(i, k + 9) * 0.3);
      const length = 1.2 + roll(i, k + 13) * 2.4;
      b.add(cylinder(5, 1, 0.05), xf(world, { p: [root.x, root.y - length / 2, root.z], s: [0.16, length, 0.16] }), ice);
    }
    b.add(sphere(1), xf(world, { p: [to.x + out.x * 0.4, foot.y - 0.05, to.z + out.z * 0.4], r: [0, r * 6, 0], s: [0.9 + r * 0.5, 0.45 + r * 0.35, 0.9 + r * 0.4] }), ice);
  }
  return b.build(() => 0);
}
