"use client";

/**
 * All twenty yetis (EntrantsRuntime does the per-frame work). They share one file: each is its own
 * clone with its own mixer. Until it's in, or if it never comes, they're tinted capsules.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo } from "react";
import type { CharacterId, QualityTier } from "../../contracts";
import { characterTemplate } from "../../actors/character-clips";
import { useModel } from "../../actors/use-model";
import { YETI_URL } from "../../actors/yeti";
import { useLookStore } from "../../look/look-store";
import type { RoyaleLoop } from "../session/royale-loop";
import { EntrantsRuntime } from "./entrants-runtime";
import { GUNS_URL, gunKit } from "./gun-kit";
import type { VehiclesRuntime } from "./vehicles-runtime";

/** After the loop ticker (-1) and the input (-2), before the camera (-0.25) and the effects (0). */
const ENTRANTS_FRAME_PRIORITY = -0.5;

export function RoyaleEntrants({
  loop,
  tier,
  shadows,
  reducedMotion,
  runtimeRef,
  vehiclesRef,
  playerAim,
}: {
  loop: RoyaleLoop;
  tier: QualityTier;
  /** They cast shadows from the sun; off, a soft round one lies under each. */
  shadows: boolean;
  reducedMotion: boolean;
  runtimeRef: { current: EntrantsRuntime | null };
  /** The cars as drawn this frame (RoyaleVehicles, which runs first): drivers sit in them. */
  vehiclesRef: { current: VehiclesRuntime | null };
  /** Your aim this frame, or null. */
  playerAim: () => { yaw: number; pitch: number } | null;
}) {
  const { scene, animations } = useModel(YETI_URL);
  const kit = gunKit(useModel(GUNS_URL).scene);
  const template = useMemo(() => characterTemplate(scene, animations), [scene, animations]);
  // One runtime per cast; Play again keeps the same cast, so the bodies stay.
  const key = loop.characters.join("|");
  const runtime = useMemo(() => new EntrantsRuntime(key.split("|") as CharacterId[]), [key]);
  useLayoutEffect(() => {
    runtimeRef.current = runtime;
    return () => {
      if (runtimeRef.current === runtime) runtimeRef.current = null;
    };
  }, [runtime, runtimeRef]);
  useEffect(() => () => runtime.dispose(), [runtime]);
  const dress = useLookStore((s) => s.dress);
  useLayoutEffect(() => runtime.attach(scene, template, kit, shadows, dress), [runtime, scene, template, kit, shadows, dress]);
  useEffect(() => {
    runtime.reducedMotion = reducedMotion;
    runtime.tier = tier;
  }, [runtime, reducedMotion, tier]);

  useFrame(({ camera }) => {
    runtime.playerAim = playerAim();
    runtime.vehicles = vehiclesRef.current;
    runtime.update(loop, camera);
  }, ENTRANTS_FRAME_PRIORITY);

  return <primitive object={runtime.root} />;
}
