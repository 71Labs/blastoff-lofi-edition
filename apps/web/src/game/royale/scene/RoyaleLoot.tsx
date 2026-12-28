"use client";

/**
 * Floor loot (docs/ROYALE.md, "Loot and fight"): every item in the match's `loot` near
 * enough to matter, drawn as a pickup floating over a glowing ring, spinning and bobbing (still
 * under reduced motion). You pick things up by walking over them; the sim decides (only what
 * you want).
 *
 *   weapon        the gun itself (gun-kit.ts), painted for its rarity
 *   ammo          a crate per kind (light, medium, shells, heavy), its rounds on top
 *   shield cell   a banded cyan energy cell
 *   fizz          an ivory medical hard case with readable orange crosses
 *   ability       a turbine canister: Fly amber, Magnet mint, Freeze ice
 *
 * Items out of view or too far to matter aren't drawn; one instanced draw per shape in view.
 *
 */
import type { royale } from "@lofi/game-core";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import {
  AdditiveBlending,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  RingGeometry,
  Vector3,
  type BufferGeometry,
} from "three";
import type { QualityTier } from "../../contracts";
import { pickupGeometry } from "./pickup-meshes";
import { AMMO_BOX_COLORS, AMMO_BOX_KINDS, buildAmmoBox } from "./gun-models";
import { GUN_CLASSES, GUNS_URL, gunKit } from "./gun-kit";
import { useModel } from "../../actors/use-model";
import { CullView } from "../../scene/culled-instances";
import type { RoyaleLoop } from "../session/royale-loop";

/** Loot colours by role (sRGB). Weapon rarities climb ice → blue → green → gold (the rings; the guns wear the same: gun-kit.ts). */
export const LOOT_COLORS = {
  tiers: ["#eaf4ff", "#4fa8ff", "#2fe0b4", "#ffc93c"],
  shield: "#63fffc",
  fizz: "#ff8a6b",
  fly: "#ffb04a",
  magnet: "#4fecc1",
  freeze: "#9be8ff",
} as const;

/** Items further than this (m) aren't drawn. */
const LOOT_VIEW: Record<QualityTier, number> = { low: 60, medium: 85, high: 120 };

/** Most items drawn at once: every spawn plus what knocked-out bodies drop. */
const CAPACITY = 360;
/** Float height over the ground and the bob (m), spin (radians a second). */
const HOVER = 0.5;
const BOB = 0.1;
const SPIN = 0.65;
/** A pickup's bounding radius for the view test (m), with its ring. */
const ITEM_RADIUS = 0.8;

/** A gun of a class and a rarity is `gun-<class>-<tier>`. */
type GunShape = `gun-${0 | 1 | 2 | 3 | 4}-${0 | 1 | 2 | 3}`;
type Shape = GunShape | "light" | "medium" | "shells" | "heavy" | "shield" | "fizz" | "orb";
/** One set for each gun and rarity (each has its own paint). */
const GUN_SHAPES: readonly GunShape[] = GUN_CLASSES.flatMap((_, gun) => LOOT_COLORS.tiers.map((__, tier) => `gun-${gun}-${tier}` as GunShape));
const SHAPES: readonly Shape[] = [...GUN_SHAPES, "light", "medium", "shells", "heavy", "shield", "fizz", "orb"];
/** Floor guns are drawn a bit over their held size, so they read on the ground. */
const LOOT_GUN_SCALE = 1.25;

/** Parsed once: setting a Color from a string every frame would allocate. */
const TIER_COLORS = LOOT_COLORS.tiers.map((hex) => new Color(hex));
const AMMO_COLORS = AMMO_BOX_KINDS.map((kind) => new Color(AMMO_BOX_COLORS[kind]));
const KIND_COLORS = {
  shield: new Color(LOOT_COLORS.shield),
  fizz: new Color(LOOT_COLORS.fizz),
  fly: new Color(LOOT_COLORS.fly),
  magnet: new Color(LOOT_COLORS.magnet),
  freeze: new Color(LOOT_COLORS.freeze),
} as const;
/** The common rifle keeps its own paint; the upgraded tiers take their colour. */
const UNTINTED = new Color("#ffffff");

/** An item's ring colour: a weapon's rarity, an ammo kind's crate, the rest their own. */
function colorOf(item: royale.RoyaleLoot): Color {
  if (item.kind === "weapon") return TIER_COLORS[Math.max(0, Math.min(3, item.tier))]!;
  if (item.kind === "ammo") return AMMO_COLORS[Math.max(0, Math.min(3, item.tier))]!;
  return KIND_COLORS[item.kind];
}

function shapeOf(item: royale.RoyaleLoot): Shape {
  switch (item.kind) {
    case "weapon":
      return `gun-${Math.max(0, item.gun)}-${Math.max(0, Math.min(3, item.tier))}` as GunShape;
    case "ammo":
      return AMMO_BOX_KINDS[Math.max(0, Math.min(3, item.tier))]!;
    case "shield":
    case "fizz":
      return item.kind;
    default:
      return "orb";
  }
}

/** Marks the first `count` instances for upload (only those). */
function markUsed(mesh: InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
  if (count === 0) return;
  mesh.instanceMatrix.clearUpdateRanges();
  mesh.instanceMatrix.addUpdateRange(0, count * 16);
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) {
    mesh.instanceColor.clearUpdateRanges();
    mesh.instanceColor.addUpdateRange(0, count * 3);
    mesh.instanceColor.needsUpdate = true;
  }
}

export function RoyaleLoot({ loop, reducedMotion, tier }: { loop: RoyaleLoop; reducedMotion: boolean; tier: QualityTier }) {
  const kit = gunKit(useModel(GUNS_URL).scene);
  const parts = useMemo(() => {
    const material = new MeshStandardMaterial({ name: "royale-field-equipment", vertexColors: true, roughness: 0.55, metalness: 0.22 });
    const geometries = {
      light: buildAmmoBox("light").scale(1.4, 1.4, 1.4).translate(0, -0.1, 0),
      medium: buildAmmoBox("medium").scale(1.4, 1.4, 1.4).translate(0, -0.1, 0),
      shells: buildAmmoBox("shells").scale(1.4, 1.4, 1.4).translate(0, -0.1, 0),
      heavy: buildAmmoBox("heavy").scale(1.4, 1.4, 1.4).translate(0, -0.1, 0),
      shield: pickupGeometry("shield"),
      fizz: pickupGeometry("health"),
      orb: pickupGeometry("boost"),
    } as Record<Shape, BufferGeometry>;
    const paint = {} as Record<Shape, MeshStandardMaterial>;
    kit.models.forEach((model, gun) => {
      // Lying on its side a little, turning about its middle.
      const geometry = model.mid.clone().scale(LOOT_GUN_SCALE, LOOT_GUN_SCALE, LOOT_GUN_SCALE);
      geometry.center().rotateX(-0.18);
      kit.materials[gun]!.forEach((material_, tier) => {
        const shape = `gun-${gun}-${tier}` as GunShape;
        geometries[shape] = geometry;
        paint[shape] = material_;
      });
    });
    const meshes = {} as Record<Shape, InstancedMesh>;
    for (const shape of SHAPES) {
      const mesh = new InstancedMesh(geometries[shape], paint[shape] ?? material, CAPACITY);
      mesh.name = `royale-loot-${shape}`;
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.visible = false;
      meshes[shape] = mesh;
    }
    const ringGeometry = new RingGeometry(0.38, 0.56, 28);
    ringGeometry.rotateX(-Math.PI / 2);
    const ringMaterial = new MeshBasicMaterial({
      name: "royale-loot-ring",
      transparent: true,
      opacity: 0.85,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
      // Additive and flat on the ground: one pass for both faces (no back-then-front split).
      forceSinglePass: true,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const rings = new InstancedMesh(ringGeometry, ringMaterial, CAPACITY);
    rings.name = "royale-loot-rings";
    rings.instanceMatrix.setUsage(DynamicDrawUsage);
    rings.frustumCulled = false;
    rings.renderOrder = 3;
    rings.count = 0;
    rings.visible = false;
    return { material, geometries, meshes, ringGeometry, ringMaterial, rings };
  }, [kit]);

  useEffect(
    () => () => {
      parts.material.dispose();
      for (const shape of SHAPES) {
        parts.geometries[shape].dispose();
        parts.meshes[shape].dispose();
      }
      parts.ringGeometry.dispose();
      parts.ringMaterial.dispose();
      parts.rings.dispose();
    },
    [parts],
  );

  const scratch = useMemo(
    () => ({
      matrix: new Matrix4(),
      quaternion: new Quaternion(),
      flat: new Quaternion(),
      position: new Vector3(),
      scale: new Vector3(1, 1, 1),
      up: new Vector3(0, 1, 0),
      view: new CullView(),
      counts: Object.fromEntries(SHAPES.map((shape) => [shape, 0])) as Record<Shape, number>,
    }),
    [],
  );

  useFrame(({ camera }) => {
    const { matrix, quaternion, flat, position, scale, up, view, counts } = scratch;
    for (const shape of SHAPES) counts[shape] = 0;
    const time = reducedMotion ? 0 : loop.time;
    const draw2 = LOOT_VIEW[tier] ** 2;
    view.update(camera);
    let rings = 0;
    for (const item of loop.state.loot) {
      const x = item.x * 0.001;
      const y = item.y * 0.001;
      const z = item.z * 0.001;
      const dx = x - view.eye.x;
      const dy = y + HOVER - view.eye.y;
      const dz = z - view.eye.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > draw2 || !view.sees(x, y + HOVER, z, ITEM_RADIUS)) continue;
      const shape = shapeOf(item);
      const slot = counts[shape];
      if (slot >= CAPACITY || rings >= CAPACITY) continue;
      counts[shape] = slot + 1;
      const phase = item.id * 1.618;
      position.set(x, y + HOVER + Math.sin(time * 2.2 + phase) * BOB, z);
      quaternion.setFromAxisAngle(up, time * SPIN + phase);
      const big = item.kind === "weapon" && item.tier >= 3 ? 1.2 : 1;
      scale.setScalar(big);
      matrix.compose(position, quaternion, scale);
      const mesh = parts.meshes[shape];
      mesh.setMatrixAt(slot, matrix);
      const color = colorOf(item);
      mesh.setColorAt(slot, item.kind === "magnet" || item.kind === "freeze" ? color : UNTINTED);

      position.set(x, y + 0.04, z);
      scale.setScalar(item.kind === "weapon" ? 1.15 + item.tier * 0.12 : 0.9);
      matrix.compose(position, flat, scale);
      parts.rings.setMatrixAt(rings, matrix);
      parts.rings.setColorAt(rings, color);
      rings += 1;
    }
    for (const shape of SHAPES) markUsed(parts.meshes[shape], counts[shape]);
    markUsed(parts.rings, rings);
  });

  return (
    <group name="royale-loot">
      {SHAPES.map((shape) => (
        <primitive key={shape} object={parts.meshes[shape]} />
      ))}
      <primitive object={parts.rings} />
    </group>
  );
}
