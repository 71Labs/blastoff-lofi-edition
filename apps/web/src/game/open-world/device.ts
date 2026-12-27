/**
 * Phones in the open world: which devices count as one, the quality tier "auto" gives the
 * island on them, and the battery saver (a 30 fps cap) with the player's stored choice.
 *
 * - A phone is a coarse pointer on a phone or tablet browser (Android, iPhone, "Mobile" in the
 *   user agent) or a coarse pointer on a small screen (short side 600 px or under).
 * - Tier: `?tier=` wins; then the graphics safety a GPU reset turned on (the lighter preset);
 *   then the player's own pick (Settings, or the pause menu's Graphics); on "auto" a phone gets
 *   low (the island is the heaviest scene in the game, and phones run warm) and anything else
 *   gets the GPU's tier (session/quality.ts detectQualityTier).
 * - Battery saver: on by default on phones, off elsewhere; the pause menu switches it, and the
 *   choice is kept on this device (localStorage, in a try: a blocked storage keeps the default).
 */
import { useCallback, useSyncExternalStore } from "react";
import type { QualitySetting, QualityTier } from "@/game/contracts";

const PHONE_UA = /Android|iPhone|iPod|Mobile/i;
const SMALL_SCREEN = 600;

/** Whether this device plays as a phone (see above). */
export function isPhone(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  if (!coarse) return false;
  if (PHONE_UA.test(navigator.userAgent)) return true;
  const short = Math.min(window.screen?.width ?? 0, window.screen?.height ?? 0);
  return short > 0 && short <= SMALL_SCREEN;
}

const TIERS: readonly QualityTier[] = ["low", "medium", "high"];

/**
 * The island's tier: the `?tier=` parameter, the recovery preset after a GPU reset (null here:
 * the caller uses RECOVERY_QUALITY), the player's setting, and on "auto" low for a phone or the
 * detected tier otherwise.
 */
export function openTier(param: string | null, setting: QualitySetting, detected: QualityTier, phone: boolean): QualityTier {
  if (param && (TIERS as readonly string[]).includes(param)) return param as QualityTier;
  if (setting !== "auto") return setting;
  return phone ? "low" : detected;
}

/* ------------------------------------------------------------------ battery saver */

const CAP_KEY = "lofi.open.frameCap.v1";
const capListeners = new Set<() => void>();

function readCap(): "on" | "off" | null {
  try {
    const v = window.localStorage.getItem(CAP_KEY);
    return v === "on" || v === "off" ? v : null;
  } catch {
    return null;
  }
}

/** Whether the 30 fps cap is on: the player's choice, else on for phones. */
function frameCapOn(phone: boolean): boolean {
  if (typeof window === "undefined") return false;
  const v = readCap();
  return v === null ? phone : v === "on";
}

function setFrameCap(on: boolean): void {
  try {
    window.localStorage.setItem(CAP_KEY, on ? "on" : "off");
  } catch {
    // Storage blocked: the choice lasts for this page only.
    memoryCap = on;
  }
  for (const listener of capListeners) listener();
}

let memoryCap: boolean | null = null;

function subscribeCap(listener: () => void): () => void {
  capListeners.add(listener);
  return () => capListeners.delete(listener);
}

/** The battery saver as React state: [on, set]. */
export function useFrameCap(phone: boolean): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(
    subscribeCap,
    () => memoryCap ?? frameCapOn(phone),
    () => false,
  );
  const set = useCallback((value: boolean) => setFrameCap(value), []);
  return [on, set];
}

/** The battery saver's pace: a frame at most every this long (ms), less a little for the display's jitter. */
export const CAP_FRAME_MS = 1000 / 30;
const CAP_SLACK_MS = 2.5;
/** While a menu or a card is up the view is still: a frame at most every this long (ms). */
export const IDLE_FRAME_MS = 1000 / 15;

/** Whether a frame is due now (`now`, `last` in ms) at `interval` ms (0: every display frame). */
export function frameDue(now: number, last: number, interval: number): boolean {
  return interval <= 0 || now - last >= interval - CAP_SLACK_MS;
}
