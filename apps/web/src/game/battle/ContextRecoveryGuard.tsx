"use client";
import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { watchContextRecovery } from "./context-recovery";

/** Restore the existing renderer first. Verify frames even when the game is paused. */
export function ContextRecoveryGuard(props: {
  onLost(): void;
  onStalled(): void;
  onDrawn(): void;
}) {
  const gl = useThree(s => s.gl);
  const invalidate = useThree(s => s.invalidate);
  const frames = useRef(-1);
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => watchContextRecovery({
    canvas: gl.domElement, visibility: document,
    onLost() { frames.current = -1; latest.current.onLost(); },
    onRestored() { frames.current = 0; invalidate(); },
    onStalled() { latest.current.onStalled(); },
  }), [gl, invalidate]);
  useFrame(() => {
    if (gl.getContext().isContextLost() || frames.current < 0 || frames.current >= 2) return;
    if (++frames.current === 2) latest.current.onDrawn();
    else invalidate();
  });
  return null;
}
