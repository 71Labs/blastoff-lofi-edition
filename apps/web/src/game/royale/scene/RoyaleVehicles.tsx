"use client";

/**
 * The match's cars: VehiclesRuntime does the per-frame work. It's handed to the scene through
 * `runtimeRef` (the entrants seat their drivers from it, the camera follows the car you drive) and
 * updated once a frame, after the loop's ticks and before the entrants.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo } from "react";
import type { QualityTier } from "../../contracts";
import type { RoyaleLoop } from "../session/royale-loop";
import { useCarModels } from "../../scene/vehicle-assets";
import { VehiclesRuntime } from "./vehicles-runtime";

/** After the loop ticker (-1), before the entrants (-0.5): a driver sits in the car as drawn this frame. */
const VEHICLES_FRAME_PRIORITY = -0.75;

export function RoyaleVehicles({
  loop,
  tier,
  shadows,
  reducedMotion,
  runtimeRef,
}: {
  loop: RoyaleLoop;
  tier: QualityTier;
  shadows: boolean;
  reducedMotion: boolean;
  runtimeRef: { current: VehiclesRuntime | null };
}) {
  const models = useCarModels(tier);
  // The runtime owns the models it's given (and disposes them with itself).
  const runtime = useMemo(() => new VehiclesRuntime(models), [models]);
  useLayoutEffect(() => {
    runtimeRef.current = runtime;
    return () => {
      if (runtimeRef.current === runtime) runtimeRef.current = null;
    };
  }, [runtime, runtimeRef]);
  useEffect(() => () => runtime.dispose(), [runtime]);
  useEffect(() => {
    runtime.reducedMotion = reducedMotion;
    runtime.tier = tier;
    runtime.castShadows = shadows;
  }, [runtime, reducedMotion, tier, shadows]);

  useFrame(({ camera }) => runtime.update(loop, camera), VEHICLES_FRAME_PRIORITY);

  return <primitive object={runtime.root} />;
}
