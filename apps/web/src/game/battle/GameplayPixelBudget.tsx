"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import type { QualityTier } from "../contracts";
import { FrameBudget, gameplayDpr, graphicsEase, pixelBudgetFor } from "../session/graphics-budget";

/** The pixel ratio never drops below this for frame rate (only the pixel budget goes lower). */
const MIN_FRAME_DPR = 0.75;

/**
 * The drawing buffer's pixel ratio: the pixel budget for the screen (recomputed on
 * fullscreen, rotation and resize), times the frame budget's scale, which lowers the
 * resolution while the GPU can't keep the display's pace and raises it back once it can.
 * Neither replaces the renderer or the match.
 *
 * Optional: `budget` replaces the tier's pixel budget (the open world's low tier is lower),
 * `targetFps` is the pace the frame budget aims for (30 under a frame cap), `measuring`
 * false stops it judging frames (a view slowed on purpose while a menu is up), and `easing` is how
 * many steps the view can ease off (graphicsEase) before its resolution goes.
 */
export function GameplayPixelBudget({
  maxDpr,
  tier,
  recovering = false,
  budget: pixelBudget,
  targetFps = 60,
  measuring = true,
  easing = 0,
}: {
  maxDpr: number;
  tier: QualityTier;
  recovering?: boolean;
  budget?: number;
  targetFps?: number;
  measuring?: boolean;
  easing?: number;
}) {
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);
  const setDpr = useThree((s) => s.setDpr);
  const currentDpr = useThree((s) => s.viewport.dpr);
  const get = useThree((s) => s.get);
  /** Something has been drawn: a change of size from here on would show as a blank. */
  const drawn = useRef(false);
  const budget = useMemo(() => new FrameBudget(1 / targetFps, easing), [targetFps, easing]);
  const [scale, setScale] = useState(1);
  // A new pace (the cap switched): the new budget starts from full resolution.
  useEffect(() => {
    setScale(budget.scale);
    graphicsEase.level = budget.ease;
    return () => {
      graphicsEase.level = 0;
    };
  }, [budget]);
  useFrame((_, delta) => {
    drawn.current = true;
    if (!measuring) return;
    const next = budget.push(delta);
    if (next !== null) setScale(next);
    graphicsEase.level = budget.ease;
  });
  useLayoutEffect(() => {
    const full = gameplayDpr(width, height, window.devicePixelRatio, maxDpr, recovering, pixelBudget ?? pixelBudgetFor(tier));
    const next = Math.max(Math.min(full, MIN_FRAME_DPR), full * scale);
    if (Math.abs(currentDpr - next) <= 0.001) return;
    setDpr(next);
    // Resizing clears the canvas, and this can run after the frame was drawn: draw it again at the
    // new size now, or the world blinks out for a frame.
    if (!drawn.current) return;
    const { gl, scene, camera } = get();
    gl.render(scene, camera);
  }, [width, height, maxDpr, tier, recovering, setDpr, currentDpr, scale, pixelBudget, get]);
  return null;
}
