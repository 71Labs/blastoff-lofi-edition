"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion } from "../session";

/**
 * Value for a screen root's data-motion attribute. ui.module.css only animates under
 * [data-motion="full"] (and prefers-reduced-motion: no-preference).
 */
export function useMotionAttr(): "full" | "reduce" {
  return useReducedMotion() ? "reduce" : "full";
}

/** Moves focus to a screen's heading when it mounts, so screen readers announce the new screen. */
export function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return ref;
}
