"use client";
/**
 * useInputDevice(): the device the player used last ("keyboard" | "mouse" | "touch" |
 * "gamepad") and the active pad's family ("playstation" | "xbox" | "switch" | "generic", null
 * with no pad) and name ("DualSense"); re-renders when any of them changes. While mounted it
 * watches the window's keys and pointer presses and the gamepads (device.ts, gamepads.ts).
 *
 *   const { device, family } = useInputDevice();
 *   const glyphs = device === "gamepad" && family === "playstation" ? "shapes" : …;
 */
import { useEffect, useSyncExternalStore } from "react";
import { getInputDevice, getServerInputDevice, subscribeInputDevice, watchInputDevice, type InputDeviceState } from "./device";
import { watchPads } from "./gamepads";

export function useInputDevice(): InputDeviceState {
  useEffect(() => {
    const offDevice = watchInputDevice();
    const offPads = watchPads();
    return () => {
      offDevice();
      offPads();
    };
  }, []);
  return useSyncExternalStore(subscribeInputDevice, getInputDevice, getServerInputDevice);
}
