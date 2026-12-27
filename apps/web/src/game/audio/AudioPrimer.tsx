"use client";

/**
 * Unlocks game audio inside the tap that enters the game (any link to /play, or a control
 * marked data-enter-game), so the music starts as soon as the game mounts after the
 * client-side navigation. Safari only lets audio start inside a gesture, and Chrome needs one
 * on the site before it plays sound. The engine is a module singleton, so the unlocked context
 * carries over to the game. Mounted once in the root layout; renders nothing.
 */
import { useEffect } from "react";
import { getAudioEngine } from "./engine";

const ENTER_SELECTOR = 'a[href^="/play"], [data-enter-game]';
/** The events browsers count as a user gesture; unlock() ignores repeats once running. */
const GESTURES = ["pointerdown", "pointerup", "touchend", "keydown", "click"] as const;

export function AudioPrimer(): null {
  useEffect(() => {
    const onGesture = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(ENTER_SELECTOR)) getAudioEngine()?.unlock();
    };
    for (const type of GESTURES) document.addEventListener(type, onGesture, { capture: true, passive: true });
    return () => {
      for (const type of GESTURES) document.removeEventListener(type, onGesture, { capture: true });
    };
  }, []);
  return null;
}
