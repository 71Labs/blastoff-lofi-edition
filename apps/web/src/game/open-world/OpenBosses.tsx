"use client";
/**
 * Chapter 1's bosses in the open world (open-bosses.ts: the Frostwarden and the Frosttusk posed
 * between the sim's ticks, the containers, the Rocket Dock's vents and seals, their steam, fire,
 * dust and sparks), drawn from the walker's state every frame after the foes, before the camera.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { OpenBossesRuntime } from "./open-bosses";
import type { OpenSettings } from "./settings";
import { useOwned } from "./use-owned";
import type { OpenWalker } from "./walker";

/** After the foes (-0.4), before the objects (-0.35) and the camera (-0.25). */
const BOSSES_FRAME_PRIORITY = -0.38;

export function OpenBosses({
  walker,
  settings,
  reducedMotion,
  runtimeRef,
}: {
  walker: OpenWalker;
  settings: OpenSettings;
  reducedMotion: boolean;
  /** The bosses as drawn (their draw calls for the stats). */
  runtimeRef: { current: OpenBossesRuntime | null };
}) {
  const runtime = useMemo(() => new OpenBossesRuntime(walker.chapter, settings), [walker.chapter, settings]);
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
  // A fall's (and a victory's) slow motion slows the bosses' clocks too.
  useFrame((state, delta) => runtime.update(walker, state.camera.position, delta * walker.timeScale), BOSSES_FRAME_PRIORITY);
  return <primitive object={runtime.root} />;
}
