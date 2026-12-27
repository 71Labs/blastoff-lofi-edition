"use client";
import { useLayoutEffect } from "react";
import { useThree } from "@react-three/fiber";
import type { BufferGeometry, IUniform, Material, Mesh, Texture } from "three";

/**
 * Frees this renderer's GPU copies of everything in the scene when the battle closes. Some
 * of it outlives the battle (the loader caches' models and kit textures, three's DFG
 * lookup table), and each such texture or geometry keeps a dispose listener
 * from every renderer that drew it, which keeps that renderer, its canvas and the whole
 * battle screen from being garbage-collected. Disposing detaches those listeners and keeps
 * the CPU data, so the next battle uploads it again (StageCanvas does the same on close).
 * As the Canvas's first child, its layout cleanup runs before anything else unmounts.
 */
export function ReleaseSharedGpu() {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  useLayoutEffect(
    () => () => {
      const geometries = new Set<BufferGeometry>();
      const materials = new Set<Material>();
      const textures = new Set<Texture>();
      const addTexture = (value: unknown) => {
        if ((value as Texture | null)?.isTexture) textures.add(value as Texture);
      };
      scene.traverse((object) => {
        // Meshes, sprites (one geometry shared by all of them), points and lines.
        const { geometry, material } = object as Partial<Mesh>;
        if (geometry?.isBufferGeometry) geometries.add(geometry);
        if (!material) return;
        for (const item of Array.isArray(material) ? material : [material]) {
          materials.add(item);
          for (const value of Object.values(item)) addTexture(value);
          // The renderer's uniforms hold shader textures and three's shared DFG LUT.
          const uniforms = (gl.properties.get(item) as { uniforms?: Record<string, IUniform> }).uniforms;
          for (const uniform of Object.values(uniforms ?? {})) addTexture(uniform?.value);
        }
      });
      for (const geometry of geometries) geometry.dispose();
      for (const texture of textures) texture.dispose();
      for (const material of materials) material.dispose();
    },
    [gl, scene],
  );
  return null;
}

