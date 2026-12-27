"use client";

/**
 * The world round the arena: the frozen lake its floor and pillars stand in, and the far bank (ice
 * cliffs, a frozen waterfall, pines, the yetis' camp). Both fade into the painted mountains by
 * distance. The ice's mirror is drawn on medium and high, every other frame (its picture carries its
 * own view, so between two of them it still lies right on the ice), and the water under it moves on.
 *
 * Draw calls: 2 (lake, bank), on high a third for the glow on fires and lamps, and the mirror's own.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { Mesh, PerspectiveCamera, PlaneGeometry, Quaternion, Vector3, type Material, type Object3D, type Texture } from "three";
import { causticTexture } from "../scene/caustics";
import { Mirror } from "../scene/mirror";
import { arenaKit } from "./ArenaKit";
import { SUN_DIRECTION, aimBackdrop } from "./ArenaSky";
import { UNMIRRORED_GROUP, easeNow, standStill, type ArenaSettings } from "./config";
import type { QualityTier } from "../contracts";
import { letGo, piece } from "./pieces";
import { LAKE_MARGIN, bankFor, contactField, lakeLayout, surroundingsTier } from "./surroundings";
import { buildBank, buildGlowGeometry } from "./surroundings-meshes";
import { makeBankMaterial, makeContactTexture, makeGlowMaterial, makeIceTexture, makeLakeMaterial, type BackdropUniforms } from "./surroundings-shaders";

/** The mirror's picture is this much wider and taller than the view, so a turn before the next one still finds something at its edge. */
const MIRROR_SPARE = 1.06;
/** A turn (radians) or a jump (m) the spare can't cover: draw it now. */
const MIRROR_TURN = 0.022;
const MIRROR_JUMP = 0.6;

const icePiece = () => piece("ice", () => makeIceTexture());
const causticPiece = () => piece("caustics", () => causticTexture());
const lakeHere = () => lakeLayout(arenaKit().slabs, arenaKit().columns);
const bankPiece = (tier: QualityTier) => piece(`bank-${tier}`, () => buildBank(bankFor(surroundingsTier(tier)), lakeHere()));
const contactPiece = (tier: QualityTier) =>
  piece(`contact-${tier}`, () => {
    const field = contactField(bankFor(surroundingsTier(tier)), lakeHere().footprint);
    return { field, texture: makeContactTexture(field) };
  });

/** Everything here that takes a while to make, one at a time (prepare.ts). */
export function surroundingsSteps(settings: ArenaSettings): (() => unknown)[] {
  const steps: (() => unknown)[] = [icePiece, () => bankPiece(settings.tier)];
  if (surroundingsTier(settings.tier).banks) steps.push(() => contactPiece(settings.tier));
  if (settings.ambientMotion) steps.push(causticPiece);
  return steps;
}

export function ArenaSurroundings({ settings, backdrop, still }: { settings: ArenaSettings; backdrop: BackdropUniforms; still: boolean }) {
  const built = useMemo(() => {
    const tier = surroundingsTier(settings.tier);
    const lake = lakeHere();
    const { cx, cz, hx, hz } = lake.footprint;
    const meshes: Mesh[] = [];
    const textures: Texture[] = [];

    const plane = new PlaneGeometry((hx + LAKE_MARGIN) * 2, (hz + LAKE_MARGIN) * 2);
    plane.rotateX(-Math.PI / 2);
    const ice = icePiece();
    textures.push(ice);
    let contact: Parameters<typeof makeLakeMaterial>[3] = null;
    if (tier.banks) {
      contact = contactPiece(settings.tier);
      textures.push(contact.texture);
    }
    const mirror = settings.mirror > 0 ? new Mirror(lake.level, settings.mirror * MIRROR_SPARE, 0.02) : null;
    const time = { value: 0 };
    const net = settings.ambientMotion ? causticPiece() : null;
    if (net) textures.push(net);
    const surface = new Mesh(plane, makeLakeMaterial(lake, backdrop, ice, contact, { mirror: mirror?.uniforms, caustics: net ? { texture: net, time } : undefined }));
    surface.name = "arena-lake";
    surface.position.set(cx, lake.level, cz);
    // Last of the solid things but the sky: most of it is under the floor, and it's the dearest to paint.
    surface.renderOrder = 890;
    meshes.push(surface);

    const bank = bankPiece(settings.tier);
    const land = new Mesh(bank.geometry, makeBankMaterial(lake, backdrop, SUN_DIRECTION));
    land.name = "arena-bank";
    meshes.push(land);
    if (tier.extras && bank.spots.length > 0) {
      const glow = new Mesh(buildGlowGeometry(bank.spots), makeGlowMaterial(lake));
      glow.name = "arena-bank-glow";
      // Billboards move in the shader; the spots are few and always near the arena.
      glow.frustumCulled = false;
      glow.renderOrder = 1;
      meshes.push(glow);
    }
    for (const mesh of meshes) standStill(mesh);
    return { meshes, textures, bank, contact, surface, mirror, time };
  }, [settings.tier, settings.mirror, settings.ambientMotion, backdrop]);

  useEffect(
    () => () => {
      for (const mesh of built.meshes) {
        mesh.geometry.dispose();
        (mesh.material as Material).dispose();
      }
      for (const texture of built.textures) texture.dispose();
      for (const used of [built.bank, built.contact, ...built.textures]) letGo(used);
      built.mirror?.dispose();
    },
    [built],
  );
  const hidden = useMemo<Object3D[]>(() => [built.surface], [built]);
  const last = useMemo(() => ({ frame: 0, eye: new PerspectiveCamera(), from: new Vector3(Infinity), facing: new Quaternion() }), []);
  useFrame(({ gl, scene, camera }, delta) => {
    if (!still) built.time.value += Math.min(delta, 0.1);
    if (!built.mirror || !(camera instanceof PerspectiveCamera)) return;
    last.frame += 1;
    const first = built.mirror.uniforms.uMirrorOn.value === 0;
    const due = first || last.frame % easeNow().mirrorEvery === 0;
    if (!due && last.facing.angleTo(camera.quaternion) < MIRROR_TURN && last.from.distanceToSquared(camera.position) < MIRROR_JUMP * MIRROR_JUMP) return;
    last.from.copy(camera.position);
    last.facing.copy(camera.quaternion);
    if (hidden.length === 1) {
      const moving = scene.getObjectByName(UNMIRRORED_GROUP);
      if (moving) hidden.push(moving);
    }
    built.mirror.uniforms.uMirrorOn.value = 1;
    const { eye } = last;
    eye.position.copy(camera.position);
    eye.quaternion.copy(camera.quaternion);
    eye.near = camera.near;
    eye.far = camera.far;
    eye.projectionMatrix.copy(camera.projectionMatrix);
    eye.projectionMatrix.elements[0]! /= MIRROR_SPARE;
    eye.projectionMatrix.elements[5]! /= MIRROR_SPARE;
    // Everything it shows stands still, so where things are needn't be worked out twice a frame.
    const auto = scene.matrixWorldAutoUpdate;
    if (!first) scene.matrixWorldAutoUpdate = false;
    built.mirror.update(gl, scene, eye, hidden, (from, w, h) => aimBackdrop(backdrop, from === eye ? camera : from, w, h));
    scene.matrixWorldAutoUpdate = auto;
  });

  return (
    <group name="arena-surroundings">
      {built.meshes.map((mesh) => (
        <primitive key={mesh.uuid} object={mesh} />
      ))}
    </group>
  );
}
