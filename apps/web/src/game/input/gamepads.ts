/**
 * The page's gamepads: one PadTracker (pads.ts) fed from navigator.getGamepads(), shared by
 * every reader so they all see the same active pad (the controller, the island's gun input, the
 * fall card's confirm, the haptics), plus the hot-plug events.
 *
 * - pollPads(): the active pad in the standard layout this frame (null: none). Callers in the
 *   same frame share one read.
 * - onPadChange(): a pad connected or disconnected (the toast; a disconnect mid-game pauses).
 * - onPadMenu(): the active pad pressed Options ("pause") or the touchpad ("map"). The PS
 *   button is left to the system.
 * - watchPads(): the gamepadconnected / gamepaddisconnected listeners, and while any pad is
 *   connected a light requestAnimationFrame poll, so presses and unplugs are seen in menus too
 *   (the game loops poll as well; the shared read keeps that cheap).
 */
import { noteInputDevice, notePadFamily } from "./device";
import { BUTTON_OPTIONS, BUTTON_TOUCHPAD, PadTracker, type PadChange, type PadSnapshot, type RawPad } from "./pads";

export type PadMenuPress = "pause" | "map";

/** Reads closer together than this (ms) share one (every reader in a frame). */
const SHARED_READ_MS = 4;

const tracker = new PadTracker();
let lastPoll = Number.NEGATIVE_INFINITY;
const changeListeners = new Set<(change: PadChange) => void>();
const menuListeners = new Set<(press: PadMenuPress) => void>();

type BrowserPad = RawPad & { index: number; id: string };

function browserPads(): readonly (BrowserPad | null)[] {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return [];
  try {
    return (navigator.getGamepads() ?? []) as readonly (BrowserPad | null)[];
  } catch {
    // A frame without the gamepad permission.
    return [];
  }
}

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

/** Feeds the shared tracker one read of the pads (exported for the tests' fake pads). */
function ingestPads(list: readonly (RawPad | null | undefined)[], at: number): PadSnapshot | null {
  const update = tracker.update(list, at);
  const active = tracker.active;
  if (update.switched || update.changes.length > 0) notePadFamily(active?.family ?? null, active?.label ?? null);
  if (update.input) noteInputDevice("gamepad");
  for (const change of update.changes) for (const listener of [...changeListeners]) listener(change);
  for (const button of update.presses) {
    const press: PadMenuPress | null = button === BUTTON_OPTIONS ? "pause" : button === BUTTON_TOUCHPAD ? "map" : null;
    if (press) for (const listener of [...menuListeners]) listener(press);
  }
  if (tracker.count > 0) ensureLoop();
  return active;
}

/** The active pad this frame, in the standard layout (null: none connected). */
export function pollPads(at = now()): PadSnapshot | null {
  if (at >= lastPoll && at - lastPoll < SHARED_READ_MS) return tracker.active;
  lastPoll = at;
  return ingestPads(browserPads(), at);
}

/** How many pads are connected (as of the last read). */
export function padCount(): number {
  return tracker.count;
}

/** The browser's Gamepad object for the active pad (for its vibration actuator), or null. */
export function activeGamepad(): Gamepad | null {
  const active = tracker.active;
  if (!active) return null;
  const pad = browserPads().find((p) => p?.index === active.index && p.id === active.id);
  return (pad as unknown as Gamepad | undefined) ?? null;
}

export function onPadChange(listener: (change: PadChange) => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

export function onPadMenu(listener: (press: PadMenuPress) => void): () => void {
  menuListeners.add(listener);
  return () => menuListeners.delete(listener);
}

/* -------------------------------------------------------------------- watch */

let watchers = 0;
let frame = 0;
let detach: (() => void) | null = null;

function ensureLoop(): void {
  if (frame !== 0 || watchers === 0 || typeof requestAnimationFrame !== "function") return;
  const tick = (at: number) => {
    frame = 0;
    pollPads(at);
    if (tracker.count > 0 && watchers > 0) frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
}

/** Listens for pads coming and going while anyone watches; returns the release. */
export function watchPads(): () => void {
  watchers += 1;
  if (watchers === 1 && typeof window !== "undefined") {
    const read = () => {
      lastPoll = Number.NEGATIVE_INFINITY;
      pollPads();
    };
    window.addEventListener("gamepadconnected", read);
    window.addEventListener("gamepaddisconnected", read);
    detach = () => {
      window.removeEventListener("gamepadconnected", read);
      window.removeEventListener("gamepaddisconnected", read);
    };
    // A pad the page can already see (connected before it loaded, and pressed).
    pollPads();
  }
  ensureLoop();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    watchers -= 1;
    if (watchers > 0) return;
    detach?.();
    detach = null;
    if (frame !== 0 && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
    frame = 0;
  };
}
