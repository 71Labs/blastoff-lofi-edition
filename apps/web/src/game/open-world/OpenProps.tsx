"use client";
/**
 * Chapter 1's dressing (dressing.ts: where; open-props.ts: what) in two draw calls: every lit
 * part in one BatchedMesh (vertex colours, a surface per part: matte, metal or wet) and every
 * lamp, bulb and status light in another, unlit. Each frame PropLods shows the instances within
 * their kind's range for the tier (settings.ts dressing: small things near, lamps and towers
 * far) and the batch culls the rest to the view. The low tier keeps a share of the small ones.
 *
 * Visual only: none of it is a collider (dressing.ts keeps it off the sim's ground).
 */
import { lamp } from "@/game/scene/light";
import { useMemo } from "react";
import { BatchedMesh, Matrix4, MeshBasicMaterial, MeshStandardMaterial, Quaternion, Sphere, Vector3, type BufferGeometry } from "three";
import type { CullRange, CullRegistry, CullSet, CullView } from "@/game/scene/culled-instances";
import { patchSurface } from "@/game/scene/structure-batch";
import { dressChapter, type Dressing } from "./dressing";
import { OpenAir } from "./OpenAir";
import type { Surface } from "./terrain-surface";
import type { campaign } from "@lofi/game-core";
import { newKit, type PropRange } from "@/game/scene/camp";
import { buildKit, buildProp, propRange, type BuiltParts, type PropKind } from "./open-props";
import type { OpenSettings } from "./settings";
import { useOwned } from "./use-owned";

interface Item {
  x: number;
  y: number;
  z: number;
  radius: number;
  range: CullRange;
  solid: number;
  glow: number;
}

/** Moving less than this (m) shows and hides nothing. */
const STILL = 0.5;

/** Shows each instance while it's within its range of the eye (plus its own size). */
class PropLods implements CullSet {
  private readonly shown: Int8Array;
  /** Where they were last picked from: that holds until the camera has moved a little. */
  private x = Number.POSITIVE_INFINITY;
  private y = 0;
  private z = 0;

  constructor(
    private readonly solid: BatchedMesh | null,
    private readonly glow: BatchedMesh | null,
    private readonly items: readonly Item[],
  ) {
    this.shown = new Int8Array(items.length).fill(-1);
  }

  update(view: CullView): void {
    const { eye } = view;
    if (Math.abs(eye.x - this.x) < STILL && Math.abs(eye.y - this.y) < STILL && Math.abs(eye.z - this.z) < STILL) return;
    this.x = eye.x;
    this.y = eye.y;
    this.z = eye.z;
    const items = this.items;
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i]!;
      const dx = it.x - eye.x;
      const dy = it.y - eye.y;
      const dz = it.z - eye.z;
      const reach = it.range.drawDistance + it.radius;
      const on = dx * dx + dy * dy + dz * dz < reach * reach ? 1 : 0;
      if (on === this.shown[i]) continue;
      this.shown[i] = on;
      if (it.solid >= 0) this.solid!.setVisibleAt(it.solid, on === 1);
      if (it.glow >= 0) this.glow!.setVisibleAt(it.glow, on === 1);
    }
  }
}

function rangeOf(settings: OpenSettings, range: PropRange): CullRange {
  return settings.dressing[range];
}

function batch(name: string, parts: readonly (BufferGeometry | null)[], instances: number, material: MeshStandardMaterial | MeshBasicMaterial): { mesh: BatchedMesh; ids: Int32Array } | null {
  let vertices = 0;
  let indices = 0;
  for (const g of parts) {
    if (!g) continue;
    vertices += g.getAttribute("position").count;
    indices += g.getIndex()!.count;
  }
  if (instances === 0 || vertices === 0) return null;
  const mesh = new BatchedMesh(instances, vertices, indices, material);
  mesh.name = name;
  mesh.perObjectFrustumCulled = true;
  mesh.sortObjects = false;
  mesh.frustumCulled = false;
  const ids = new Int32Array(parts.length).fill(-1);
  parts.forEach((g, i) => {
    if (g) ids[i] = mesh.addGeometry(g);
  });
  return { mesh, ids };
}

function OpenProps({ dressing, settings, sets }: { dressing: Dressing; settings: OpenSettings; sets: CullRegistry }) {
  const resources = useMemo(() => {
    const keepSmall = settings.dressing.keepSmall;
    const props = dressing.props.filter((p) => propRange(p.kind) !== "small" || p.keep < keepSmall);
    // Each kind used, then each piece: one geometry pair apiece.
    const kinds = [...new Set(props.map((p) => p.kind))];
    const kindIndex = new Map<PropKind, number>(kinds.map((k, i) => [k, i]));
    const built: BuiltParts[] = kinds.map(buildProp);
    const pieces = dressing.pieces.map((piece) => {
      const kit = newKit();
      piece.build(kit);
      return buildKit(kit);
    });
    const all = [...built, ...pieces];

    const solidMaterial = patchSurface(new MeshStandardMaterial({ name: "open-props", vertexColors: true, envMapIntensity: settings.envIntensity }));
    const glowMaterial = lamp(new MeshBasicMaterial({ name: "open-props-glow", vertexColors: true, toneMapped: false }), 0.8);
    const solidCount = props.filter((p) => built[kindIndex.get(p.kind)!]!.solid).length + pieces.filter((p) => p.solid).length;
    const glowCount = props.filter((p) => built[kindIndex.get(p.kind)!]!.glow).length + pieces.filter((p) => p.glow).length;
    const solid = batch("open-props", all.map((b) => b.solid), solidCount, solidMaterial);
    const glow = batch("open-props-glow", all.map((b) => b.glow), glowCount, glowMaterial);
    if (solid) solid.mesh.receiveShadow = settings.shadows;

    const items: Item[] = [];
    const matrix = new Matrix4();
    const position = new Vector3();
    const rotation = new Quaternion();
    const scale = new Vector3();
    const up = new Vector3(0, 1, 0);
    const sphere = new Sphere();
    const bounds = (parts: BuiltParts): Sphere => {
      const g = (parts.solid ?? parts.glow)!;
      if (!g.boundingSphere) g.computeBoundingSphere();
      return g.boundingSphere!;
    };
    for (const p of props) {
      const k = kindIndex.get(p.kind)!;
      const parts = built[k]!;
      position.set(p.x, p.y, p.z);
      rotation.setFromAxisAngle(up, p.yaw);
      scale.setScalar(p.scale);
      matrix.compose(position, rotation, scale);
      sphere.copy(bounds(parts)).applyMatrix4(matrix);
      const item: Item = { x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, radius: sphere.radius, range: rangeOf(settings, propRange(p.kind)), solid: -1, glow: -1 };
      if (parts.solid && solid) {
        item.solid = solid.mesh.addInstance(solid.ids[k]!);
        solid.mesh.setMatrixAt(item.solid, matrix);
      }
      if (parts.glow && glow) {
        item.glow = glow.mesh.addInstance(glow.ids[k]!);
        glow.mesh.setMatrixAt(item.glow, matrix);
      }
      items.push(item);
    }
    matrix.identity();
    dressing.pieces.forEach((piece, i) => {
      const k = built.length + i;
      const parts = pieces[i]!;
      if (!parts.solid && !parts.glow) return;
      sphere.copy(bounds(parts));
      const item: Item = { x: sphere.center.x, y: sphere.center.y, z: sphere.center.z, radius: sphere.radius, range: rangeOf(settings, piece.range), solid: -1, glow: -1 };
      if (parts.solid && solid) {
        item.solid = solid.mesh.addInstance(solid.ids[k]!);
        solid.mesh.setMatrixAt(item.solid, matrix);
      }
      if (parts.glow && glow) {
        item.glow = glow.mesh.addInstance(glow.ids[k]!);
        glow.mesh.setMatrixAt(item.glow, matrix);
      }
      items.push(item);
    });
    for (const parts of all) {
      parts.solid?.dispose();
      parts.glow?.dispose();
    }
    return { solid, glow, solidMaterial, glowMaterial, lods: new PropLods(solid?.mesh ?? null, glow?.mesh ?? null, items), count: items.length };
  }, [dressing, settings]);

  useOwned(
    resources,
    (r) => sets.add(r.lods),
    (r) => {
      sets.delete(r.lods);
      r.solid?.mesh.dispose();
      r.glow?.mesh.dispose();
      r.solidMaterial.dispose();
      r.glowMaterial.dispose();
    },
  );

  return (
    <>
      {resources.solid ? <primitive object={resources.solid.mesh} /> : null}
      {resources.glow ? <primitive object={resources.glow.mesh} /> : null}
    </>
  );
}

/** The chapter's dressing, worked out once (dressing.ts), drawn by OpenProps, its smoke, steam, mist and gulls by OpenAir. */
export function OpenDressing({ chapter, surface, settings, sets }: { chapter: campaign.ChapterWorld; surface: Surface; settings: OpenSettings; sets: CullRegistry }) {
  const dressing = useMemo(() => dressChapter(chapter, surface), [chapter, surface]);
  return (
    <>
      <OpenProps dressing={dressing} settings={settings} sets={sets} />
      <OpenAir dressing={dressing} settings={settings} />
    </>
  );
}
