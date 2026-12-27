"use client";
/**
 * A phone held upright: the island plays in landscape (a stick under the left thumb, the
 * combat cluster under the right), so it asks you to turn the phone, as the battles do
 * (ui/hud/PlayPrompts RotatePrompt). Nothing moves meanwhile
 * (OpenWorldView suspends the sim). Where the browser can go fullscreen it also offers that,
 * and fullscreen asks to hold landscape (Android Chrome honours it; iOS keeps the phone's own
 * rotation).
 *
 * usePortraitPhone: the same query as the prompt (a coarse pointer, portrait, under 48rem
 * wide), live: a tablet held upright still plays.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { Action } from "@/game/ui/components/Kit";
import { DISPLAY_HEADING } from "@/game/ui/components/type";
import { cx } from "@/game/ui/cx";
import styles from "@/game/ui/hud/manual.module.css";
import ui from "@/game/ui/ui.module.css";

const PORTRAIT_PHONE = "(orientation: portrait) and (pointer: coarse) and (max-width: 47.99rem)";

function subscribePortrait(listener: () => void): () => void {
  const query = window.matchMedia?.(PORTRAIT_PHONE);
  query?.addEventListener("change", listener);
  return () => query?.removeEventListener("change", listener);
}

export function usePortraitPhone(): boolean {
  return useSyncExternalStore(
    subscribePortrait,
    () => window.matchMedia?.(PORTRAIT_PHONE).matches ?? false,
    () => false,
  );
}

/** Fullscreen, then landscape held where the browser allows it. */
async function playFullscreen(): Promise<boolean> {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: "hide" });
    const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    await orientation.lock?.("landscape").catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export function OpenRotate() {
  const portrait = usePortraitPhone();
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => setCanFullscreen(Boolean(document.fullscreenEnabled) && !document.fullscreenElement), [portrait]);
  if (!portrait) return null;
  return (
    <div role="status" className="pointer-events-auto absolute inset-0 z-20 grid place-items-center bg-surface-overlay px-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] text-center">
      <div className="grid justify-items-center gap-5">
        <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false" className={cx(styles.phoneTilt, "size-20 text-text-primary")} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinejoin="round">
          <rect x="15" y="5" width="18" height="38" rx="4" />
          <path d="M21.5 38.5h5" strokeLinecap="round" />
        </svg>
        <p className={cx(DISPLAY_HEADING, ui.bannerType, "max-w-[16ch] text-4xl font-extrabold text-balance")}>Turn your phone sideways to play</p>
        <p className="max-w-[30ch] text-base font-semibold text-pretty text-text-secondary">You move with your left thumb and fight with your right, so the island plays in landscape. It waits for you.</p>
        {canFullscreen ? (
          <Action
            tone="secondary"
            onClick={() => {
              void playFullscreen().then((ok) => setFailed(!ok));
            }}
          >
            Play fullscreen
          </Action>
        ) : null}
        {failed ? <p className="m-0 text-sm text-text-secondary">Fullscreen isn’t available here. Turn the phone and play on.</p> : null}
      </div>
    </div>
  );
}
