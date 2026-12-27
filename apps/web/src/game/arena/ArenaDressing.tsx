"use client";

/**
 * The arena's dressing and life: snow-heaped boxes of pines and ice, poles strung with prayer
 * flags, timber gantries, waving team flags, string lights, circling birds, falling snow and
 * steam off the rockets. Layout in dressing.ts, geometry and shaders in dressing-meshes.ts.
 *
 * Draw calls: low 2 (the static dressing: timber + foliage), medium and high 7 (+ bulbs, their
 * glow, birds, snow, steam). Everything is merged per material and animated in vertex shaders, so
 * the only per-frame work is advancing three time uniforms (none on low).
 *
 * Reduced motion: cloth, boughs and twinkle stop; birds glide slowly without flapping; steam and
 * snow drift slowly.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { Mesh, Points, type Material } from "three";
import { QUALITY_PRESETS } from "../session";
import type { ArenaSettings } from "./config";
import { ARENA_DRESSING, dressingTier, steamPuffs } from "./dressing";
import {
  buildFoliageGeometryMerged,
  buildGullsGeometry,
  buildHaloGeometry,
  buildLightsGeometry,
  buildTimberGeometry,
  buildSnowGeometry,
  buildSteamGeometry,
  makeDressingUniforms,
  makeFoliageMaterial,
  makeGullMaterial,
  makeHaloMaterial,
  makeLightsMaterial,
  makeTimberMaterial,
  makeSnowMaterial,
  makeSteamMaterial,
} from "./dressing-meshes";
import { piece } from "./pieces";

/** With reduced motion, gulls and steam move at this fraction of their speed. */
const CALM = 0.35;
/** Longest step the clocks take (a long frame or a tab coming back never jumps them far). */
const MAX_STEP = 0.1;

/**
 * The static dressing is the same on every tier and every battle: build it once per page
 * (tens of milliseconds of merging), like the kit's buffers. Unmounting disposes only its
 * GPU copy; three uploads it again on the next battle.
 */
const timber = () => piece("timber", () => buildTimberGeometry(ARENA_DRESSING));
const foliage = () => piece("foliage", () => buildFoliageGeometryMerged(ARENA_DRESSING));

/** Everything here that takes a while to make, one at a time (prepare.ts). */
export const DRESSING_STEPS: readonly (() => unknown)[] = [timber, foliage];

export function ArenaDressing({ settings, reducedMotion }: { settings: ArenaSettings; reducedMotion: boolean }) {
  const tier = useMemo(() => dressingTier(settings.tier, QUALITY_PRESETS[settings.tier].maxParticles), [settings.tier]);
  const uniforms = useMemo(() => makeDressingUniforms(), []);

  const meshes = useMemo(() => {
    const out: (Mesh | Points)[] = [];
    // Nothing casts shadows (each caster is another draw call in the shadow pass on high);
    // the timber and leaves still receive them.
    const add = (name: string, mesh: Mesh | Points, receiveShadow: boolean, culled = true): void => {
      mesh.name = name;
      mesh.castShadow = false;
      mesh.receiveShadow = receiveShadow;
      mesh.frustumCulled = culled;
      out.push(mesh);
    };
    add("dressing-timber", new Mesh(timber(), makeTimberMaterial(uniforms)), settings.shadows);
    add("dressing-foliage", new Mesh(foliage(), makeFoliageMaterial(uniforms)), settings.shadows);
    if (tier.lights) {
      add("dressing-lights", new Mesh(buildLightsGeometry(ARENA_DRESSING), makeLightsMaterial(uniforms)), false);
      const halos = new Mesh(buildHaloGeometry(ARENA_DRESSING), makeHaloMaterial(uniforms));
      halos.renderOrder = 3;
      add("dressing-halos", halos, false);
    }
    // Gulls and steam are placed by their vertex shaders: their buffers say nothing about where they draw.
    if (tier.gulls > 0) add("dressing-gulls", new Mesh(buildGullsGeometry(ARENA_DRESSING.gulls.slice(0, tier.gulls)), makeGullMaterial(uniforms)), false, false);
    if (tier.snow > 0) {
      const snow = new Points(buildSnowGeometry(tier.snow), makeSnowMaterial(uniforms));
      snow.renderOrder = 4;
      add("dressing-snow", snow, false, false);
    }
    if (tier.steam > 0) {
      const steam = new Mesh(buildSteamGeometry(steamPuffs(ARENA_DRESSING.steam, tier.steam)), makeSteamMaterial(uniforms));
      steam.renderOrder = 2;
      add("dressing-steam", steam, false, false);
    }
    return out;
  }, [tier, uniforms, settings.shadows]);

  useEffect(
    () => () => {
      // For the cached static geometry this frees only the GPU buffers (see staticDressingGeometry).
      for (const mesh of meshes) {
        mesh.geometry.dispose();
        (mesh.material as Material).dispose();
      }
    },
    [meshes],
  );

  useFrame((_, delta) => {
    if (!tier.animate) return;
    const dt = Math.min(delta, MAX_STEP);
    if (!reducedMotion) uniforms.uTime.value += dt;
    const pace = reducedMotion ? CALM : 1;
    uniforms.uGullTime.value += dt * pace;
    uniforms.uSteamTime.value += dt * pace;
    uniforms.uFlap.value = reducedMotion ? 0 : 1;
  });

  return (
    <group name="arena-dressing">
      {meshes.map((mesh) => (
        <primitive key={mesh.uuid} object={mesh} />
      ))}
    </group>
  );
}
