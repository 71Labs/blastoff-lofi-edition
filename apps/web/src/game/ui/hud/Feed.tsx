"use client";

import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { FeedItem } from "../../contracts";
import { getCharacter } from "../../data/roster";
import { useGameStore } from "../../session";
import { Icon, TeamMark } from "../components/Icon";
import { DISPLAY_HEADING } from "../components/type";
import { cx } from "../cx";
import { appendFeedLines, visibleFeedLines, type FeedContext, type FeedLine } from "../feed";
import { centerMessage, type ObjectiveStep } from "../hud-model";
import styles from "../ui.module.css";
import feel from "./feel.module.css";

/**
 * Collects feed lines for the current battle. The store only keeps the last few raw
 * events (spawns and pickups included), so lines are accumulated here as new feed items
 * arrive, which keeps a deposit on screen for its full display time.
 */
function useFeedLines(): readonly FeedLine[] {
  const battle = useGameStore((state) => state.battle);
  const [lines, setLines] = useState<readonly FeedLine[]>([]);

  useEffect(() => {
    if (!battle) return;
    const ctx: FeedContext = {
      playerTeam: battle.playerTeam,
      name: (team, slot) => getCharacter(battle.squads[team].lineup[slot]).name,
    };
    let lastSeen = 0;
    let nextKey = 0;
    const ingest = (feed: readonly FeedItem[]) => {
      const fresh = feed.filter((item) => item.id > lastSeen);
      const last = fresh[fresh.length - 1];
      if (!last) return;
      lastSeen = last.id;
      setLines((previous) =>
        appendFeedLines(
          previous,
          fresh.map((item) => item.event),
          ctx,
          () => (nextKey += 1),
        ),
      );
    };
    setLines([]);
    ingest(useGameStore.getState().feed);
    return useGameStore.subscribe((state, previous) => {
      if (state.feed !== previous.feed) ingest(state.feed);
    });
  }, [battle]);

  return lines;
}

/**
 * Up to three recent events ("Your Pema deposited 2 fuel"), each shown for about 4 s of
 * battle time. A short landscape screen shows only the newest: three toasts there cover
 * the rival's base end of the arena.
 */
export function FeedToasts() {
  const lines = useFeedLines();
  // A third of a second is fine enough for expiry and keeps renders rare.
  const tick = useGameStore((state) => Math.floor((state.hud?.tick ?? 0) / 10) * 10);
  const visible = visibleFeedLines(lines, tick, 3);

  return (
    <ol
      role="log"
      aria-label="Battle feed"
      className="grid max-w-full justify-items-center gap-1.5 landscape:justify-items-start"
    >
      {visible.map((line) => (
        <li
          key={line.id}
          className={cx(
            styles.rise,
            styles.panelOverlay,
            "flex max-w-[min(100%,24rem)] items-center gap-2 rounded-xl py-1.5 ps-2.5 pe-3 text-sm leading-5 font-semibold [@media(orientation:landscape)_and_(max-height:30rem)]:not-last:hidden",
          )}
        >
          {line.team !== null ? <TeamMark team={line.team} /> : null}
          <Icon name={line.icon} className="size-5" />
          <span className="min-w-0 text-pretty tabular-nums">{line.text}</span>
        </li>
      ))}
    </ol>
  );
}

/**
 * Countdown, "Go", the overtime call and the final result, over the middle of the arena.
 * Before the battle starts (loading, then 3, 2, 1) the goal sits under it as three chips:
 * a phone has no key legend, so this is where a first battle learns what to do.
 */
export function CenterBanner() {
  const message = useGameStore(
    useShallow((state) => {
      const hud = state.hud;
      // (Loading has a screen of its own, over all this.)
      if (!hud || hud.loading) return null;
      return centerMessage({
        status: hud.status,
        loading: hud.loading,
        countdown: hud.countdown,
        tick: hud.tick,
        phase: hud.phase,
        secondsLeft: hud.secondsLeft,
        outcome: hud.outcome,
        playerTeam: hud.playerTeam,
        fuelToWin: hud.fuelToWin,
      });
    }),
  );
  const objective = message?.kind === "countdown" || message?.kind === "loading" ? message.objective : null;
  // The countdown's line is the goal itself: the chips show it, and say it to a screen reader.
  const pill = message?.detail && message.kind !== "countdown" ? message.detail : null;

  return (
    <div role="status" className="pointer-events-none absolute inset-0 grid place-items-center px-4">
      {message ? (
        <div className="grid justify-items-center gap-3 text-center">
          <div key={`${message.kind}-${message.title}`} className={cx(styles.pop, "grid justify-items-center gap-3")}>
            <p
              // Loading is a sentence on a panel; the rest are big game letters straight over the arena.
              data-tone={message.kind === "result" ? message.tone : message.kind === "overtime" ? "overtime" : undefined}
              className={cx(
                message.kind === "loading" ? "font-display leading-[1.05] font-black tracking-[-0.02em] text-balance italic" : cx(DISPLAY_HEADING, "font-extrabold"),
                "flex items-center gap-3 tabular-nums",
                message.kind === "loading" ? cx(styles.panelOverlay, "rounded-[28px] px-8 pt-4 pb-4 text-3xl") : styles.bannerType,
                message.kind === "countdown"
                  ? "text-8xl lg:text-9xl [@media(orientation:landscape)_and_(max-height:30rem)]:text-7xl"
                  : message.kind === "loading"
                    ? null
                    : "text-6xl lg:text-7xl",
              )}
            >
              {message.kind === "result" && message.tone === "win" ? <Icon name="trophy" className="size-12" /> : null}
              {message.title}
            </p>
            {pill ? <p className={cx(styles.panelOverlay, "rounded-full px-4 py-1.5 text-base font-bold")}>{pill}</p> : null}
          </div>
          {/* Outside the keyed block: it stays put (no re-entrance) from loading through 3, 2, 1. */}
          {objective ? <ObjectiveChips steps={objective} sentence={message.kind === "countdown" ? message.detail : null} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Grab fuel › Bring it to your rocket › First to 20, as chips that rise in one after another. */
function ObjectiveChips({ steps, sentence }: { steps: readonly ObjectiveStep[]; sentence: string | null }) {
  return (
    <>
      {sentence ? <p className="sr-only">{sentence}</p> : null}
      <ol aria-hidden="true" className={cx(styles.stagger, "flex max-w-[34rem] flex-wrap items-center justify-center gap-x-1.5 gap-y-2")}>
        {steps.map((step, index) => (
          <li key={step.text} className="flex items-center gap-1.5">
            {index > 0 ? (
              <svg viewBox="0 0 24 24" className={cx(feel.objectiveChevron, "size-4 rtl:-scale-x-100")} fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
                <path d="M9.5 6l6 6-6 6" />
              </svg>
            ) : null}
            <span className={cx(styles.panelOverlay, "flex items-center gap-1.5 rounded-full py-1 ps-1.5 pe-3 text-sm leading-6 font-bold whitespace-nowrap tabular-nums")}>
              <Icon name={step.icon} className="size-6" />
              {step.text}
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}
