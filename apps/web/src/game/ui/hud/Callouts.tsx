"use client";

import { useEffect, useRef, useState } from "react";
import { playCue } from "../../audio/AudioDirector";
import { getActiveLoop, useBattleEvents, useGameStore } from "../../session";
import { DISPLAY_HEADING } from "../components/type";
import { cx } from "../cx";
import ui from "../ui.module.css";
import styles from "./feel.module.css";
import { CALLOUT_MS, CalloutTracker, replacesCallout, type Callout } from "./feel-model";

/** The callout's sting waits this long, s, so it lands after the deposit chime that caused it. */
const STING_DELAY = 0.22;

/**
 * The competitive calls of a battle, one at a time, by the reticle: "You took the lead",
 * "Rival took the lead", "Rival needs 3" then "Rival needs 1", "One more to win", and your
 * pickup streaks ("Double grab", "Triple grab"). Each stays up for CALLOUT_MS; a more
 * important one replaces it at once. A soft sting plays with the lead and the warnings.
 * Events only: React renders when a call arrives or goes, never per frame.
 */
export function Callouts() {
  const battle = useGameStore((state) => state.battle);
  const fuelToWin = useGameStore((state) => state.hud?.fuelToWin ?? 20);
  const [shown, setShown] = useState<{ id: number; callout: Callout } | null>(null);
  const tracker = useRef<CalloutTracker | null>(null);
  /** Mirrors `shown` for the event listener, which runs outside render. */
  const shownRef = useRef<Callout | null>(null);
  const shownAt = useRef(0);
  const nextId = useRef(0);
  const timer = useRef<number | null>(null);

  // A new tracker per battle (a rematch starts level again).
  useEffect(() => {
    tracker.current = battle ? new CalloutTracker({ playerTeam: battle.playerTeam, controlledSlot: battle.manual.slot }, fuelToWin) : null;
    shownRef.current = null;
    setShown(null);
  }, [battle, fuelToWin]);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  useBattleEvents((event) => {
    const current = tracker.current;
    if (!current) return;
    // Streaks follow whoever you drive now (a switch moves control mid-battle).
    const loop = getActiveLoop();
    if (loop) current.setControlledSlot(loop.controlledSlot);
    const callout = current.push(event);
    if (!callout) return;
    const now = performance.now();
    if (!replacesCallout(shownRef.current, now - shownAt.current, callout)) return;
    shownAt.current = now;
    nextId.current += 1;
    const next = { id: nextId.current, callout };
    shownRef.current = callout;
    setShown(next);
    if (callout.kind !== "streak") {
      playCue(callout.tone === "good" ? "ui.confirm" : callout.kind === "lostLead" ? "ui.back" : "timer.warning", {
        volume: 0.6,
        delay: STING_DELAY,
        key: `callout:${callout.kind}`,
      });
    }
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      shownRef.current = null;
      setShown(null);
    }, CALLOUT_MS);
  });

  return (
    <div
      role="status"
      // Above the reticle where there's room; on a short landscape phone the panels, the feed
      // and the tips fill that band, so the call goes just under the reticle instead.
      className="pointer-events-none absolute inset-x-0 top-[32%] flex justify-center px-4 landscape:top-[26%] [@media(orientation:landscape)_and_(max-height:30rem)]:top-[calc(50%+2.25rem)]"
    >
      {shown ? (
        <p key={shown.id} className={cx(styles.callout, styles.calloutAnim)}>
          <span
            data-tone={shown.callout.tone === "bad" ? "loss" : undefined}
            className={cx(DISPLAY_HEADING, ui.bannerType, "text-3xl font-extrabold whitespace-nowrap lg:text-4xl")}
          >
            {shown.callout.title}
          </span>
          {shown.callout.detail ? (
            // A short landscape phone keeps just the call (its detail would reach the thumbs' buttons); screen readers still hear it.
            <span
              className={cx(
                ui.panelOverlay,
                "rounded-full px-3 py-1 text-sm font-bold whitespace-nowrap tabular-nums [@media(orientation:landscape)_and_(max-height:26.25rem)]:sr-only",
              )}
            >
              {shown.callout.detail}
            </span>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
