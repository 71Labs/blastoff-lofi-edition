"use client";

/**
 * Who's just gone out (the last three, a few seconds each), and the big words when you do something
 * worth shouting about. The rules are in royale-feed.ts; this listens to the match and draws them.
 */
import { useEffect, useState, type CSSProperties } from "react";
import { getCharacter } from "../../data/roster";
import { Icon } from "../../ui/components/Icon";
import { cx } from "../../ui/cx";
import ui from "../../ui/ui.module.css";
import type { RoyaleLoop } from "../session/royale-loop";
import {
  BADGE_MS,
  BADGE_STACK,
  BADGE_TEXT,
  FEED_LINE_SECONDS,
  appendFeed,
  badgesForTick,
  createBadgeTracker,
  entrantNames,
  feedText,
  liveFeed,
  type BadgeKind,
  type FeedLine,
} from "./royale-feed";
import { AbilityGlyph } from "../../ui/hud/AbilityGlyph";
import { CarGlyph } from "./glyphs";
import styles from "./royale-hud.module.css";

interface ShownBadge {
  id: number;
  kind: BadgeKind;
}

/** The match's feed lines and the badges showing now, from its events. A new match starts both afresh. */
export function useRoyaleCallouts(loop: RoyaleLoop): { feed: readonly FeedLine[]; badges: readonly ShownBadge[] } {
  const [feed, setFeed] = useState<readonly FeedLine[]>([]);
  const [badges, setBadges] = useState<readonly ShownBadge[]>([]);
  useEffect(() => {
    setFeed([]);
    setBadges([]);
    const names = entrantNames(loop.characters.map((id) => getCharacter(id).name));
    names[loop.playerIndex] = "You";
    const tracker = createBadgeTracker();
    const timers = new Set<number>();
    let lineId = 0;
    let badgeId = 0;
    // This tick's rams so far (victim → the driver), so a knockout they caused reads as one.
    const rams = new Map<number, number>();
    let ramTick = -1;
    const off = loop.onEvent((event) => {
      const state = loop.state;
      const simHz = state.rules.simHz;
      if (state.tick !== ramTick) {
        rams.clear();
        ramTick = state.tick;
      }
      if (event.kind === "hit" && event.ram !== undefined) rams.set(event.target, event.who);
      if (event.kind === "knockout" || (event.kind === "vehicle" && event.action === "wreck")) {
        // Read the wrecked car's driver now: their "exit" is the next event.
        const driver = event.kind === "vehicle" ? loop.vehicleDriver[event.vehicle] ?? -1 : -1;
        const ctx = { names, you: loop.playerIndex, seconds: state.tick / simHz, driverOf: () => (driver >= 0 ? driver : null), rammedBy: (victim: number) => rams.get(victim) ?? null };
        setFeed((lines) => appendFeed(lines, [event], ctx, () => (lineId += 1)));
      }
      const earned = badgesForTick(tracker, [event], { tick: state.tick, simHz, you: loop.playerIndex, bodies: state.bodies, alive: state.alive });
      if (earned.length === 0) return;
      const fresh = earned.map((kind) => ({ id: (badgeId += 1), kind }));
      setBadges((shown) => [...shown, ...fresh].slice(-BADGE_STACK));
      const ids = new Set(fresh.map((badge) => badge.id));
      const timer = window.setTimeout(() => {
        timers.delete(timer);
        setBadges((shown) => shown.filter((badge) => !ids.has(badge.id)));
      }, BADGE_MS);
      timers.add(timer);
    });
    return () => {
      off();
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [loop]);
  return { feed, badges };
}

/** The last few, newest at the bottom. `seconds` is the match clock. */
export function KnockoutFeed({ lines, seconds }: { lines: readonly FeedLine[]; seconds: number }) {
  return (
    <ol role="log" aria-label="Knockouts" className={styles.feed}>
      {liveFeed(lines, seconds).map((line) => (
        <li key={line.id} data-you={line.you ?? undefined} className={cx(ui.panelOverlay, styles.feedLine)} style={{ "--life": `${FEED_LINE_SECONDS}s` } as CSSProperties} title={feedText(line)}>
          {line.kind === "wreck" || line.ram ? <CarGlyph className="h-4 w-5 shrink-0" /> : line.by === null ? <AbilityGlyph kind="freeze" className="size-4 shrink-0" /> : null}
          <span className="truncate">{feedText(line)}</span>
        </li>
      ))}
    </ol>
  );
}

const BADGE_ICON: Partial<Record<BadgeKind, "trophy">> = { top10: "trophy", top5: "trophy" };

/** What you just did, in big letters. */
export function BadgeStack({ badges }: { badges: readonly { id: number; kind: BadgeKind }[] }) {
  return (
    <div role="status" className={styles.badges}>
      {badges.map((badge) => {
        const icon = BADGE_ICON[badge.kind];
        return (
          <p key={badge.id} className={cx(ui.bannerType, styles.badge)} style={{ "--life": `${BADGE_MS}ms` } as CSSProperties}>
            {icon ? <Icon name={icon} className="size-8" /> : null}
            {BADGE_TEXT[badge.kind]}
          </p>
        );
      })}
    </div>
  );
}
