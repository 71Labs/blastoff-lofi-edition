"use client";
/**
 * How you aim and shoot in the Royale, remembered on this device: change it from the pause menu or
 * before the drop, and the next frame uses it (RoyaleControls, the camera rig).
 */
import { useSyncExternalStore } from "react";

export type AimHelp = "off" | "light" | "strong";

export interface AimSettings {
  /** How fast the view turns: 1 is the standard speed. */
  look: number;
  /** How fast it turns while aimed in, as a share of `look`. */
  aimedLook: number;
  /** Draws your aim toward the rival nearest the crosshair and leads them as they run. */
  help: AimHelp;
  /** The aim button switches aiming on and off (otherwise you hold it). */
  toggleAim: boolean;
  /** Pull down to look up. */
  invertY: boolean;
}

export const AIM_DEFAULTS: AimSettings = { look: 1, aimedLook: 0.7, help: "light", toggleAim: false, invertY: false };
export const LOOK_RANGE = { min: 0.3, max: 2.5, step: 0.1 } as const;
export const AIMED_LOOK_RANGE = { min: 0.2, max: 1.2, step: 0.1 } as const;

const KEY = "lofi.royale.aim";
const within = (value: unknown, { min, max }: { min: number; max: number }, or: number): number => (typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : or);

export function readAimSettings(raw: string | null): AimSettings {
  let saved: Partial<Record<keyof AimSettings, unknown>> = {};
  try {
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (value && typeof value === "object") saved = value;
  } catch {
    // Not ours, or cut short: the standard ones.
  }
  return {
    look: within(saved.look, LOOK_RANGE, AIM_DEFAULTS.look),
    aimedLook: within(saved.aimedLook, AIMED_LOOK_RANGE, AIM_DEFAULTS.aimedLook),
    help: saved.help === "off" || saved.help === "light" || saved.help === "strong" ? saved.help : AIM_DEFAULTS.help,
    toggleAim: saved.toggleAim === true,
    invertY: saved.invertY === true,
  };
}

let current: AimSettings | null = null;
const listeners = new Set<() => void>();

export function getAimSettings(): AimSettings {
  if (!current) {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(KEY);
    } catch {
      // No storage: the standard ones.
    }
    current = readAimSettings(raw);
  }
  return current;
}

export function setAimSettings(change: Partial<AimSettings>): void {
  current = { ...getAimSettings(), ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Kept for this visit only.
  }
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useAimSettings = (): AimSettings => useSyncExternalStore(subscribe, getAimSettings, () => AIM_DEFAULTS);
