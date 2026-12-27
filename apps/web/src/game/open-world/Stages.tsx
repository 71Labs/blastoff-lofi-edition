"use client";
/**
 * Loading without freezing.
 *
 * Stages mounts its children one at a time, giving the page a turn between them: each part of the
 * island builds its meshes when it mounts, and all of them at once is seconds of one block of work
 * on a phone. A child that's still downloading holds up only the ones after it.
 *
 * Reveal keeps the island hidden while that goes on, then compiles its shaders off to the side
 * (KHR_parallel_shader_compile) and uploads its textures a few milliseconds' worth a frame, and
 * only then shows it.
 */
import { useThree } from "@react-three/fiber";
import { Children, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Group, Material, Mesh } from "three";
import { Texture } from "three";
import { breathe } from "./island";
import { readyShaders } from "../scene/FinishView";
import type { FinishSettings } from "../scene/finish";

function Mounted({ then }: { then: () => void }) {
  const callback = useRef(then);
  callback.current = then;
  useEffect(() => callback.current(), []);
  return null;
}

/** `onShare`: how much of it is up (0 to 1). */
export function Stages({ children, onDone, onShare }: { children: ReactNode; onDone?: () => void; onShare?: (share: number) => void }) {
  const stages = Children.toArray(children);
  const [shown, setShown] = useState(1);
  const done = shown > stages.length;
  const callback = useRef(onDone);
  callback.current = onDone;
  useEffect(() => {
    if (done) callback.current?.();
  }, [done]);
  useEffect(() => onShare?.((shown - 1) / stages.length), [onShare, shown, stages.length]);
  const next = useCallback((stage: number) => {
    void breathe().then(() => setShown((now) => Math.max(now, stage + 2)));
  }, []);
  return stages.slice(0, shown).map((stage, i) => (
    <Suspense key={i} fallback={null}>
      {stage}
      <Mounted then={() => next(i)} />
    </Suspense>
  ));
}

/** How long one turn of texture uploads may run (ms). */
const UPLOAD_MS = 6;

function texturesOf(root: Group): Set<Texture> {
  const found = new Set<Texture>();
  root.traverse((object) => {
    const material = (object as Mesh).material as Material | Material[] | undefined;
    if (!material) return;
    for (const m of Array.isArray(material) ? material : [material]) {
      for (const value of Object.values(m)) if (value instanceof Texture && value.image && !value.isRenderTargetTexture) found.add(value);
    }
  });
  return found;
}

/** `finish`: how the scene will be drawn (FinishView). `onShare`: how much is ready to draw (0 to 1). */
export function Reveal({ built, finish, onShown, onShare, children }: { built: boolean; finish: FinishSettings | null; onShown: () => void; onShare?: (share: number) => void; children: ReactNode }) {
  const group = useRef<Group>(null);
  const { gl, scene, camera } = useThree();
  const callback = useRef(onShown);
  callback.current = onShown;
  useEffect(() => {
    if (!built) return undefined;
    let live = true;
    const reveal = async () => {
      const root = group.current;
      if (!root) return;
      await readyShaders(gl, scene, camera, finish);
      if (!live) return;
      onShare?.(0.4);
      let start = performance.now();
      const textures = [...texturesOf(root)];
      for (const [i, texture] of textures.entries()) {
        if (!live) return;
        gl.initTexture(texture);
        if (performance.now() - start < UPLOAD_MS) continue;
        onShare?.(0.4 + (0.6 * (i + 1)) / textures.length);
        await breathe();
        start = performance.now();
      }
      if (!live) return;
      root.visible = true;
      callback.current();
    };
    void reveal();
    return () => {
      live = false;
    };
  }, [built, finish, gl, scene, camera, onShare]);
  return (
    <group ref={group} visible={false}>
      {children}
    </group>
  );
}
