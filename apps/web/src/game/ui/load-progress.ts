"use client";
/**
 * How far each mode has got with loading, 0 to 1, for its loading screen. Whatever does the loading
 * reports the share it has reached; a share only goes up until the mode is left (resetLoad).
 */
import { useSyncExternalStore } from "react";

export type LoadMode = "world" | "battle" | "royale";

const shares: Record<LoadMode, number> = { world: 0, battle: 0, royale: 0 };
const listeners = new Set<() => void>();
const tell = (): void => listeners.forEach((listener) => listener());

export function reportLoad(mode: LoadMode, share: number): void {
  if (share <= shares[mode]) return;
  shares[mode] = Math.min(1, share);
  tell();
}

export function resetLoad(mode: LoadMode): void {
  shares[mode] = 0;
  tell();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useLoadShare = (mode: LoadMode): number => useSyncExternalStore(subscribe, () => shares[mode], () => 0);
