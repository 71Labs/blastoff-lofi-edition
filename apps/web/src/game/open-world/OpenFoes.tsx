"use client";
/**
 * Chapter 1's foes in the open world (open-foes.ts: the sentries and drones posed between the
 * sim's ticks, their telegraphs, hp pips and alert glyphs, sparks, bolts and the hitstop), drawn
 * from the walker's state every frame after the sim and the hero, before the camera.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { OpenFoesRuntime } from "./open-foes";
import type { OpenSettings } from "./settings";
import { useOwned } from "./use-owned";
import type { OpenWalker } from "./walker";

/** After the sim (-2) and the hero (-0.5), before the objects (-0.35) and the camera (-0.25). */
const FOES_FRAME_PRIORITY = -0.4;

export function OpenFoes({
  walker,
  settings,
  reducedMotion,
  runtimeRef,
}: {
  walker: OpenWalker;
  settings: OpenSettings;
  reducedMotion: boolean;
  /** The foes as drawn (their draw calls for the stats). */
  runtimeRef: { current: OpenFoesRuntime | null };
}) {
  const runtime = useMemo(() => new OpenFoesRuntime(walker.chapter, settings), [walker.chapter, settings]);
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
  // A fall's slow motion (walker.timeScale) slows the foes' own clocks too.
  useFrame((state, delta) => runtime.update(walker, state.camera.position, delta * walker.timeScale), FOES_FRAME_PRIORITY);
  return <primitive object={runtime.root} />;
}
