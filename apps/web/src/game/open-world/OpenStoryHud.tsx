"use client";
/**
 * The open world's story on the HUD (OpenHud's slots; story.module.css):
 *
 *   QuestTracker  top left under the vitals (OpenHud's `tracker` slot): the tracked quest's name
 *                 (main or side), its current objective with a count ("3/8"), and the optional
 *                 ones still open; it flashes its edge when the objective changes. Read every
 *                 frame (campaign.trackedQuest, story-view trackerView), a re-render only on a change.
 *   Compass       top centre under the chapter pill: the headings, the objective's diamond (or a
 *                 caret at the strip's end, pointing on round) and the lit beacons' pale blue dots;
 *                 OpenCrew moves the marks every frame.
 *   StoryLayer    over the view: the crew's name tags with their yellow talk chevrons, and the
 *                 world marker (a yellow diamond with its distance, an arrow at the screen's edge
 *                 when it's off it); OpenCrew moves them every frame after the camera.
 */
import { campaign } from "@lofi/game-core";
import { useEffect, useMemo, useState } from "react";
import { cx } from "@/game/ui/cx";
import type { PlayRuntime } from "./OpenPlay";
import { COMPASS_TICKS, sameTracker, trackerView, type TrackerView } from "./story-view";
import styles from "./story.module.css";

/** The tracked quest, followed every frame (a re-render only when what it shows changes). */
function useTracker(runtime: PlayRuntime): TrackerView | null {
  const sc = useMemo(() => campaign.storyCtxOf(runtime.walker.chapter), [runtime]);
  const [view, setView] = useState<TrackerView | null>(() => (sc ? trackerView(campaign.trackedQuest(sc, runtime.walker.state)) : null));
  useEffect(() => {
    if (!sc) return undefined;
    let frame = 0;
    let at = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      // Five times a second is plenty for a line of text.
      if (now - at < 200) return;
      at = now;
      const next = trackerView(campaign.trackedQuest(sc, runtime.walker.state));
      setView((old) => (sameTracker(old, next) ? old : next));
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [runtime, sc]);
  return view;
}

export function QuestTracker({ runtime }: { runtime: PlayRuntime }) {
  const view = useTracker(runtime);
  // A new objective flashes the card's edge once.
  const [changed, setChanged] = useState(false);
  const key = view ? `${view.quest}:${view.text}` : "";
  useEffect(() => {
    if (!key) return undefined;
    setChanged(true);
    const t = window.setTimeout(() => setChanged(false), 800);
    return () => window.clearTimeout(t);
  }, [key]);
  if (!view) return null;
  return (
    <section aria-label="Quest" data-changed={changed} className={cx(styles.tracker, "w-full")}>
      <p className="m-0 flex min-w-0 items-center gap-1.5">
        <span aria-hidden="true" className={styles.trackerDiamond} />
        <span className="lobby-label truncate text-sm leading-tight text-text-secondary" title={view.title}>
          {view.title}
        </span>
        <span className="sr-only">{view.main ? ", main quest" : ", side quest"}</span>
      </p>
      <p role="status" className="m-0 flex items-baseline justify-between gap-2 text-sm leading-snug font-semibold text-pretty text-text-primary">
        <span className="min-w-0">{view.text}</span>
        {view.count ? <span className="shrink-0 text-sm font-semibold tabular-nums">{view.count}</span> : null}
      </p>
      {view.optional.map((text) => (
        <p key={text} className="m-0 text-xs leading-snug text-pretty text-text-secondary [@media(max-height:26rem)]:hidden">
          <span className="lobby-label me-1 text-xs">Optional</span>
          {text}
        </p>
      ))}
    </section>
  );
}

export function Compass({ runtime }: { runtime: PlayRuntime }) {
  const beacons = runtime.walker.chapter.objects.beacons;
  return (
    <div
      ref={(node) => {
        runtime.story.compass.current = node;
      }}
      aria-hidden="true"
      className={styles.compass}
    >
      {COMPASS_TICKS.map((t) => (
        <span key={t.degrees} data-tick={t.degrees} data-on="false" className={styles.compassMark}>
          {t.label ? (
            <span className={styles.heading} data-cardinal={t.label.length === 1}>
              {t.label}
            </span>
          ) : (
            <span className={styles.tick} />
          )}
        </span>
      ))}
      {beacons.map((b, k) => (
        <span key={b.id} data-beacon={k} data-on="false" className={styles.compassMark}>
          <span className={styles.compassBeacon} />
        </span>
      ))}
      <span data-objective="" data-on="false" data-past="0" className={styles.compassMark}>
        <span className={styles.compassObjective} />
      </span>
    </div>
  );
}

/** The crew's tags and the world marker, over the view (OpenCrew moves them). */
export function StoryLayer({ runtime, touch }: { runtime: PlayRuntime; touch: boolean }) {
  const npcs = runtime.walker.chapter.story?.npcs ?? [];
  const tags = runtime.story.tags;
  useEffect(() => {
    runtime.story.touch = touch;
  }, [runtime, touch]);
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {npcs.map((npc, i) => (
        <div
          key={npc.id}
          ref={(node) => {
            if (node) tags.set(i, node);
            else tags.delete(i);
          }}
          data-on="false"
          data-near="false"
          data-new="false"
          className={styles.tag}
        >
          <div className={styles.tagInner}>
            <span className={styles.chevron} />
            <span className={styles.tagName}>{npc.name}</span>
          </div>
        </div>
      ))}
      <div
        ref={(node) => {
          runtime.story.marker.current = node;
        }}
        data-on="false"
        data-edge="false"
        className={styles.marker}
      >
        <span className={styles.arrow} />
        <span className={styles.markerBody}>
          <span className={styles.diamond} />
          <span data-distance="" className={styles.distance} />
        </span>
      </div>
    </div>
  );
}
