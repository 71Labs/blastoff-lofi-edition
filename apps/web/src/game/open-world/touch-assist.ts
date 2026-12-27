/**
 * Playing the open world by touch: the phone's own buzz (navigator.vibrate, where it exists:
 * Android browsers; iOS Safari has none) for the moments a pad would rumble hardest, and the
 * lock assist's reach.
 *
 * - Only the big moments buzz (a hit taken, a heavy landing, a perfect dodge, a guard break,
 *   a blast near you, a crash, a hard landing, a boss's slam, a fall): a phone's motor is coarse,
 *   and buzzing every light hit numbs it. Light hits, blocks and pickups don't.
 * - One buzz per BUZZ_GAP_MS at most; the "Vibration" setting (haptics, on by default) turns it
 *   off, and a hidden page never buzzes.
 *
 * Pure but for touchBuzz's navigator and store reads; buzzPattern is what the tests check.
 */
import type { RumblePreset } from "@/game/input";
import { useGameStore } from "@/game/session";

/** Touch's lock assist takes a foe this close (mm), the sim's units. */
export const TOUCH_LOCK_RANGE = 10_000;
/** At most one buzz this often (ms). */
export const BUZZ_GAP_MS = 90;

/**
 * The buzz (ms, or an on/off pattern) for a rumble preset at `amount` (rumble-view.ts: 0..1, or
 * metres away for a blast); null: no buzz.
 */
export function buzzPattern(preset: RumblePreset, amount: number): number | number[] | null {
  switch (preset) {
    case "hurt":
      return Math.round(22 + 30 * Math.max(0, Math.min(1, amount)));
    case "heavy-hit-dealt":
      return 16;
    case "perfect-dodge":
      return [12, 40, 12];
    case "guard-break":
      return 38;
    case "explosion":
      // Metres away: near ones only.
      return amount <= 18 ? Math.round(45 - amount * 1.5) : null;
    case "car-crash":
      return amount >= 0.25 ? Math.round(20 + 40 * Math.min(1, amount)) : null;
    case "landing-hard":
      return Math.round(18 + 20 * Math.max(0, Math.min(1, amount)));
    case "boss-slam":
      return amount >= 0.3 ? 40 : null;
    case "boss-phase":
      return [30, 60, 30];
    case "death":
      return [60, 50, 120];
    default:
      return null;
  }
}

let lastBuzz = Number.NEGATIVE_INFINITY;

/** Buzzes the phone for `preset` (see buzzPattern) unless one just did, it's off or the page is hidden. */
export function touchBuzz(preset: RumblePreset, amount: number, now: number): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  if (now - lastBuzz < BUZZ_GAP_MS || document.visibilityState !== "visible") return;
  if (!useGameStore.getState().settings.haptics) return;
  const pattern = buzzPattern(preset, amount);
  if (pattern === null) return;
  lastBuzz = now;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Blocked (no user gesture yet): nothing to do.
  }
}
