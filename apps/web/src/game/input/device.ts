/**
 * The device the player used last (keyboard, mouse, touch or a gamepad) and the active pad's
 * family, app-wide, for the HUDs' button glyphs and menu navigation (read it with
 * useInputDevice, use-input-device.ts). A tiny external store: the controller, the pad hub
 * (gamepads.ts) and the window listeners watchInputDevice installs write it. DOM-free apart
 * from watchInputDevice.
 */
import type { PadFamily } from "./pads";

export type InputDeviceKind = "keyboard" | "mouse" | "touch" | "gamepad";

export interface InputDeviceState {
  /** What the player touched last. */
  device: InputDeviceKind;
  /** The active pad's family (PlayStation shapes, Xbox letters, …), or null with no pad connected. */
  family: PadFamily | null;
  /** The active pad's name ("DualSense"), or null. */
  label: string | null;
}

const SERVER_STATE: InputDeviceState = Object.freeze({ device: "keyboard", family: null, label: null }) as InputDeviceState;

function initialDevice(): InputDeviceKind {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "keyboard";
  return window.matchMedia("(pointer: coarse)").matches ? "touch" : "keyboard";
}

let state: InputDeviceState | null = null;
const listeners = new Set<() => void>();

/** The current state (a new object only when something changed: safe for useSyncExternalStore). */
export function getInputDevice(): InputDeviceState {
  if (!state) state = { device: initialDevice(), family: null, label: null };
  return state;
}

/** The server render's state (no window). */
export function getServerInputDevice(): InputDeviceState {
  return SERVER_STATE;
}

function set(next: Partial<InputDeviceState>): void {
  const current = getInputDevice();
  if ((next.device ?? current.device) === current.device && (next.family === undefined || next.family === current.family) && (next.label === undefined || next.label === current.label)) return;
  state = { ...current, ...next };
  for (const listener of [...listeners]) listener();
}

/** The player just used `device`. */
export function noteInputDevice(device: InputDeviceKind): void {
  set({ device });
}

/** The active pad is now this family (null: no pad). */
export function notePadFamily(family: PadFamily | null, label: string | null): void {
  set({ family, label });
}

export function subscribeInputDevice(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let watching = 0;
let unwatch: (() => void) | null = null;

/**
 * Keys and pointer presses outside the game's own controller (the menus) count too:
 * installs the window listeners while anyone watches. Returns the release.
 */
export function watchInputDevice(): () => void {
  watching += 1;
  if (watching === 1 && typeof window !== "undefined") {
    const onKey = () => noteInputDevice("keyboard");
    const onPointer = (event: PointerEvent) => noteInputDevice(event.pointerType === "touch" || event.pointerType === "pen" ? "touch" : "mouse");
    const onWheel = () => noteInputDevice("mouse");
    window.addEventListener("keydown", onKey, { capture: true, passive: true });
    window.addEventListener("pointerdown", onPointer, { capture: true, passive: true });
    window.addEventListener("wheel", onWheel, { capture: true, passive: true });
    unwatch = () => {
      window.removeEventListener("keydown", onKey, { capture: true });
      window.removeEventListener("pointerdown", onPointer, { capture: true });
      window.removeEventListener("wheel", onWheel, { capture: true });
    };
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    watching -= 1;
    if (watching === 0) {
      unwatch?.();
      unwatch = null;
    }
  };
}
