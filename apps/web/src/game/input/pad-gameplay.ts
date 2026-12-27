"use client";
/**
 * Who the pad belongs to: the game while it plays, the menus otherwise. A mode claims the pad
 * while its play takes input (usePadGameplay(live)); while no one claims it, or a modal dialog
 * is open over the game (the pause menu, a sheet), PadMenuNavigator moves focus with the d-pad
 * and presses with Cross.
 */
import { useEffect } from "react";

let claims = 0;

/** The game takes the pad until the returned release is called (safe to call twice). */
function claimPadForGame(): () => void {
  claims += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    claims -= 1;
  };
}

/** A mode's play is reading the pad. */
export function padClaimedByGame(): boolean {
  return claims > 0;
}

/** Claims the pad for the game while `playing`. */
export function usePadGameplay(playing: boolean): void {
  useEffect(() => (playing ? claimPadForGame() : undefined), [playing]);
}
