"use client";
/**
 * Chapter 1's world objects in the open world (open-objects.ts: doors, levers, valves, crates,
 * barrels, caches, consoles, beacons, lights, fragments, scrap, and the blasts and splinters),
 * drawn from the walker's state every frame after the sim and the hero, before the camera.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { OpenObjectsRuntime } from "./open-objects";
import type { OpenSettings } from "./settings";
import { useOwned } from "./use-owned";
import type { OpenWalker } from "./walker";

/** After the sim (-2) and the hero (-0.5), before the camera (-0.25). */
const OBJECTS_FRAME_PRIORITY = -0.35;

export function OpenObjects({
  walker,
  settings,
  reducedMotion,
  runtimeRef,
}: {
  walker: OpenWalker;
  settings: OpenSettings;
  reducedMotion: boolean;
  /** The objects as drawn (their draw calls for the stats). */
  runtimeRef: { current: OpenObjectsRuntime | null };
}) {
  const runtime = useMemo(() => new OpenObjectsRuntime(walker.chapter, settings), [walker.chapter, settings]);
  useOwned(
    runtime,
    (r) => {
      runtimeRef.current = r;
    },
    (r) => {
      if (runtimeRef.current === r) runtimeRef.current = null;
      r.dispose();
    },
  );
  useEffect(() => {
    runtime.reducedMotion = reducedMotion;
  }, [runtime, reducedMotion]);
  useFrame((state, delta) => runtime.update(walker, state.camera.position, delta), OBJECTS_FRAME_PRIORITY);
  return <primitive object={runtime.root} />;
}
