"use client";

/**
 * Battle effects driven by the derived MatchEvent stream: pickup sparkles, the deposit
 * stream into the rocket, hit flashes, knockdown flashes with a respawn beam, dust and
 * dizzy stars, command pulse rings (Rush / Regroup / Defend colours), fuel spawn pops,
 * the overtime pulse and the rocket launch (exhaust, smoke trail, confetti).
 *
 * Everything is pooled and instanced (vfx-system.ts), capped by quality.maxParticles, and
 * reduced-motion aware.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useState } from "react";
import type { VfxProps } from "../contracts";
import { useBattleEvents, useRenderFrameRef } from "../session";
import { VfxSystem } from "./vfx-system";

export function Vfx({ quality, reducedMotion }: VfxProps) {
  const scene = useThree((state) => state.scene);
  const frameRef = useRenderFrameRef();
  const [system, setSystem] = useState<VfxSystem | null>(null);

  // Created in an effect (not during render) so a strict-mode remount never reuses a
  // disposed system. One system per particle budget.
  useEffect(() => {
    const next = new VfxSystem(quality.maxParticles);
    setSystem(next);
    return () => {
      next.dispose();
      setSystem((current) => (current === next ? null : current));
    };
  }, [quality.maxParticles]);

  useEffect(() => {
    system?.setReducedMotion(reducedMotion);
  }, [system, reducedMotion]);

  useBattleEvents((event) => system?.onEvent(event, frameRef.current));
  useFrame(() => system?.update(frameRef.current, scene));

  return system ? <primitive object={system.root} /> : null;
}
