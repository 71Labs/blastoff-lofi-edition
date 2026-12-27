/**
 * Public API of the input layer. Import from "@/game/input" (or "../input"), not from its
 * files.
 *
 * Each scene creates one ManualController and registers it here, so its camera can read
 * `yaw`/`pitch` and the touch overlay can read `touch` and call
 * `pressButton`/`releaseButton`, without React state in between.
 */
import type { ManualController } from "./controller";

export { ManualController } from "./controller";
export type { TouchButton } from "./controller";
export { attachController, releasePointerLock, requestBattlePointerLock } from "./dom";
export { KEY_BINDINGS, MOUSE_SENSITIVITY, turnLook } from "./mapping";
export type { ControlAction } from "./mapping";
export type { PadChange, PadFamily } from "./pads";
export { onPadChange, onPadMenu, padCount, pollPads, watchPads } from "./gamepads";
export { getInputDevice, watchInputDevice } from "./device";
export { useInputDevice } from "./use-input-device";
export { playRumble, setRumbleEnabled, stopRumble } from "./haptics";
export { glyphFor, glyphLabel } from "./glyphs";
export type { LegendEntry, PadAction, PadGlyphSpec, PadHint, PadInput } from "./glyphs";
export { RepeatClock, backStep, padDirection, pickInDirection, readingFirst, stepTab } from "./pad-nav";
export type { NavDirection } from "./pad-nav";
export { padClaimedByGame, usePadGameplay } from "./pad-gameplay";
export type { RumblePreset } from "./haptics";

let active: ManualController | null = null;

/** The controller of the scene that is up, or null (no scene). Read it per frame. */
export function getManualController(): ManualController | null {
  return active;
}

/** A scene registers its controller (null on unmount). */
export function setManualController(controller: ManualController | null): void {
  active = controller;
}
