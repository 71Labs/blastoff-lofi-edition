/**
 * Full screen on every device, as far as each one allows.
 *
 * - "api": the browser has the Fullscreen API (Android Chrome, desktop, iPad): the page goes
 *   full screen and, on phones, tries to hold landscape.
 * - "ios": an iPhone (Safari, or Chrome/any browser, which all run on WebKit there) has no
 *   Fullscreen API for pages; the way to play without the browser bars is to add the game to
 *   the home screen (the manifest's display is "fullscreen"), so the button explains that.
 * - "installed": already opened from the home screen (no browser bars): no button.
 * - "none": anything else: no button.
 *
 * Pure apart from the reads of `navigator`, `document` and `matchMedia` passed in, so the web
 * unit tests cover the choice.
 */

export type FullscreenMode = "api" | "ios" | "installed" | "none";

export interface FullscreenEnv {
  userAgent: string;
  maxTouchPoints: number;
  /** document.fullscreenEnabled, or the prefixed webkitFullscreenEnabled. */
  fullscreenEnabled: boolean;
  /** Opened from the home screen: display-mode fullscreen/standalone, or iOS navigator.standalone. */
  installed: boolean;
}

/** An iPhone or iPod, or an iPad (which reports itself as a Mac with touch). */
export function isAppleTouch(userAgent: string, maxTouchPoints: number): boolean {
  if (/iPhone|iPod|iPad/i.test(userAgent)) return true;
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
}

export function fullscreenMode(env: FullscreenEnv): FullscreenMode {
  if (env.installed) return "installed";
  if (env.fullscreenEnabled) return "api";
  if (isAppleTouch(env.userAgent, env.maxTouchPoints)) return "ios";
  return "none";
}

type WebkitDocument = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void };
type WebkitElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
type LockableOrientation = ScreenOrientation & { lock?: (orientation: "landscape") => Promise<void> };

/** This browser's situation (call in the browser only). */
export function readFullscreenEnv(): FullscreenEnv {
  const doc = document as WebkitDocument;
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const displayMode = ["fullscreen", "standalone"].some((mode) => window.matchMedia?.(`(display-mode: ${mode})`).matches);
  return {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    fullscreenEnabled: Boolean(doc.fullscreenEnabled || doc.webkitFullscreenEnabled),
    installed: standalone || displayMode,
  };
}

export function isFullscreen(): boolean {
  const doc = document as WebkitDocument;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

/** Goes full screen and, where the browser allows it (Android Chrome), holds landscape for the game. */
export async function enterFullscreen(): Promise<void> {
  const root = document.documentElement as WebkitElement;
  if (root.requestFullscreen) await root.requestFullscreen({ navigationUI: "hide" });
  else if (root.webkitRequestFullscreen) await root.webkitRequestFullscreen();
  else throw new Error("no fullscreen");
  try {
    await (screen.orientation as LockableOrientation | undefined)?.lock?.("landscape");
  } catch {
    // Desktops and some phones refuse the lock; full screen alone is fine.
  }
}

export async function exitFullscreen(): Promise<void> {
  const doc = document as WebkitDocument;
  if (doc.exitFullscreen) await doc.exitFullscreen();
  else await doc.webkitExitFullscreen?.();
}
