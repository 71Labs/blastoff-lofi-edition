"use client";

import { useEffect, useRef, useState } from "react";
import { requestBattlePointerLock } from "../../input";
import { useReducedMotion } from "../../session";
import { LegendItem, usePadHints } from "../components/PadGlyph";
import { DISPLAY_HEADING } from "../components/type";
import { cx } from "../cx";
import ui from "../ui.module.css";
import styles from "./manual.module.css";
import { KEY_LEGEND, LEGEND_MS } from "./manual-model";

/**
 * Desktop: the battle needs the pointer lock for mouse aim. Shown at the
 * start of play and whenever the lock is let go (Escape in a battle that can't pause), the
 * whole screen is one button that takes the lock; the key legend sits under its title.
 * Placed below the centre so the intro countdown stays readable, and clear of the HUD's
 * footer: the pause button, the mates, the abilities and the orders sit over it (BattleHud
 * lifts them above z-10), so they still take the mouse while it's up.
 */
export function ClickToPlay() {
  return (
    <button
      type="button"
      onClick={() => requestBattlePointerLock()}
      className={cx(
        styles.playScrim,
        "pointer-events-auto absolute inset-0 z-10 grid cursor-pointer place-items-center content-end pb-[max(12vh,8rem)] focus-visible:outline-none",
        "[&:focus-visible_.play-card]:outline-2 [&:focus-visible_.play-card]:outline-offset-4 [&:focus-visible_.play-card]:outline-focus-ring",
      )}
    >
      <span className={cx(ui.panelOverlay, "play-card grid justify-items-center gap-3 rounded-[28px] px-7 pt-5 pb-4")}>
        <span className={cx(DISPLAY_HEADING, ui.bannerType, "text-4xl font-extrabold lg:text-5xl")}>Click to play</span>
        <KeyList />
        <span className="text-[0.8125rem] font-semibold text-text-secondary">
          <kbd className={cx(styles.keycap, "rounded px-1 font-sans text-xs leading-4 font-bold text-text-primary")}>Esc</kbd> frees the mouse
        </span>
      </span>
    </button>
  );
}

function KeyList() {
  // With a pad, its buttons (the legend switches back the moment a key is pressed).
  const family = usePadHints();
  return (
    <span className="flex max-w-[min(52rem,90vw)] flex-wrap justify-center gap-x-3 gap-y-1.5 text-sm font-semibold text-text-secondary">
      {KEY_LEGEND.map((entry) => (
        <LegendItem key={entry.action} entry={entry} family={family} keyClassName={cx(styles.keycap, "rounded-md px-1.5 py-px font-sans text-xs leading-4 font-bold text-text-primary")} glyphClassName="h-5 text-text-primary" />
      ))}
    </span>
  );
}

/**
 * The key legend once play starts: a slim strip at the bottom for a few seconds after the
 * pointer lock first lands (with a pad: once play goes live), then it fades away (reduced
 * motion: it just goes). A pad shows it on a phone too.
 */
export function KeyLegend({ locked }: { locked: boolean }) {
  const reduced = useReducedMotion();
  const pad = usePadHints() !== null;
  const [phase, setPhase] = useState<"waiting" | "shown" | "fading" | "gone">("waiting");
  const started = useRef(false);

  useEffect(() => {
    if (!locked || started.current) return;
    started.current = true;
    setPhase("shown");
  }, [locked]);

  useEffect(() => {
    if (phase === "shown") {
      const timer = window.setTimeout(() => setPhase(reduced ? "gone" : "fading"), LEGEND_MS);
      return () => window.clearTimeout(timer);
    }
    if (phase === "fading") {
      const timer = window.setTimeout(() => setPhase("gone"), 650);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [phase, reduced]);

  if (phase !== "shown" && phase !== "fading") return null;
  return (
    <div
      aria-hidden="true"
      className={cx(
        ui.panelOverlay,
        phase === "fading" && styles.legendFading,
        "pointer-events-none absolute bottom-[calc(max(1rem,env(safe-area-inset-bottom))+4.5rem)] left-1/2 -translate-x-1/2 rounded-full px-4 py-2",
        pad ? "block" : "hidden pointer-fine:block",
      )}
    >
      <KeyList />
    </div>
  );
}

/**
 * The battle plays in landscape: a phone held upright gets this over the battle
 * (CSS only, so it tracks the rotation with no JavaScript). Tablets keep portrait play.
 * The battle menu's button stays over it (BattleHud, z-30), so a phone with its rotation
 * locked can still pause, change settings or forfeit.
 */
export function RotatePrompt() {
  return (
    <div
      role="status"
      className={cx(
        "pointer-events-auto absolute inset-0 z-20 hidden place-items-center bg-surface-overlay px-6 text-center",
        "[@media(orientation:portrait)_and_(pointer:coarse)_and_(max-width:47.99rem)]:grid",
      )}
    >
      <div className="grid justify-items-center gap-5">
        <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false" className={cx(styles.phoneTilt, "size-20 text-text-primary")} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinejoin="round">
          <rect x="15" y="5" width="18" height="38" rx="4" />
          <path d="M21.5 38.5h5" strokeLinecap="round" />
        </svg>
        <p className={cx(DISPLAY_HEADING, ui.bannerType, "max-w-[16ch] text-4xl font-extrabold")}>Turn your phone sideways to play</p>
        <p className="max-w-[28ch] text-base font-semibold text-pretty text-text-secondary">You steer and shoot with both thumbs, so the battle plays in landscape.</p>
      </div>
    </div>
  );
}
