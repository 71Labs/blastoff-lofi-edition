"use client";

/**
 * Hooks for the battle HUD: which input the player uses (touch or mouse and keys),
 * whether the canvas holds the pointer lock, and tapping a crew card to switch to it.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { SlotIndex } from "../../contracts";
import { getManualController, useInputDevice } from "../../input";
import { useGameStore } from "../../session";
import { switchPresses } from "./manual-model";

export type InputMode = "touch" | "desktop";

function initialMode(): InputMode {
  if (typeof window === "undefined" || !window.matchMedia) return "desktop";
  return window.matchMedia("(pointer: coarse)").matches ? "touch" : "desktop";
}

/**
 * "touch" on a phone or tablet (a coarse pointer), "desktop" with a mouse; a touch or a
 * mouse press switches it, so a touchscreen laptop gets the overlay once it's touched. While a
 * pad is what the player uses, "desktop" (no touch buttons; the hints show its glyphs), until
 * the screen is touched again.
 */
export function useInputMode(): InputMode {
  const pad = useInputDevice().device === "gamepad";
  // The HUD renders only on the client (once a battle exists), so reading the media query
  // up front can't mismatch the server's HTML, and a phone never flashes "Click to play".
  const [mode, setMode] = useState<InputMode>(initialMode);
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "touch" || event.pointerType === "pen") setMode("touch");
      else if (event.pointerType === "mouse") setMode("desktop");
    };
    window.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    return () => window.removeEventListener("pointerdown", onPointerDown, { capture: true });
  }, []);
  return pad ? "desktop" : mode;
}

/** True while an element (the battle canvas) holds the pointer lock. */
export function usePointerLocked(): boolean {
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    const update = () => setLocked(document.pointerLockElement !== null);
    update();
    document.addEventListener("pointerlockchange", update);
    return () => document.removeEventListener("pointerlockchange", update);
  }, []);
  return locked;
}

/** A one-shot press of an overlay button: latched by the controller until its next read. */
function tapSwitch(): void {
  const controller = getManualController();
  if (!controller) return;
  controller.pressButton("switch");
  controller.releaseButton("switch");
}

/** How long a two-press switch keeps waiting for the cooldown between presses, ms. */
const PENDING_MS = 2500;

/**
 * Returns `switchTo(slot)`: tapping a teammate's card takes control of it. The switch
 * button cycles (next slot, then the one after), so a card two along takes a second press
 * once the switch cooldown is over; it gives up if that teammate goes down meanwhile.
 */
export function useSwitchTo(): (slot: SlotIndex) => void {
  const pending = useRef<{ slot: SlotIndex; until: number } | null>(null);

  useEffect(
    () =>
      useGameStore.subscribe((state) => {
        const goal = pending.current;
        const hud = state.hud;
        if (!goal) return;
        const manual = hud?.manual;
        if (!hud || !manual || hud.status !== "live" || performance.now() > goal.until) {
          pending.current = null;
          return;
        }
        const presses = switchPresses(manual.slot, goal.slot, downFlags(hud.agents, hud.playerTeam));
        if (presses === 0 || presses === null) {
          pending.current = null;
          return;
        }
        if (manual.switchCooldown > 0 || manual.airborne) return;
        tapSwitch();
        // One press per HUD publish: the next snapshot shows where it landed.
        if (presses === 1) pending.current = null;
      }),
    [],
  );

  return useCallback((slot: SlotIndex) => {
    const hud = useGameStore.getState().hud;
    const manual = hud?.manual;
    if (!hud || !manual) return;
    const presses = switchPresses(manual.slot, slot, downFlags(hud.agents, hud.playerTeam));
    if (presses === 0 || presses === null) return;
    if (manual.switchCooldown > 0 || manual.airborne) {
      // Not now: switch as soon as the cooldown or the jump is over.
      pending.current = { slot, until: performance.now() + PENDING_MS };
      return;
    }
    tapSwitch();
    pending.current = presses === 2 ? { slot, until: performance.now() + PENDING_MS } : null;
  }, []);
}

/** Your three agents' "down" flags (knocked down or getting up: they can't take control). */
function downFlags(agents: readonly { status: string }[], team: number): [boolean, boolean, boolean] {
  const down = (slot: number) => {
    const status = agents[team * 3 + slot]?.status;
    return status === "knocked" || status === "recovering";
  };
  return [down(0), down(1), down(2)];
}
