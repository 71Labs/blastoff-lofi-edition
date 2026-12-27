"use client";
/**
 * The island's pause menu: Resume, then where to travel (the lit beacons when you're on foot, and
 * the districts, the 1-8 keys' places) beside the graphics and the sound, then the ways out: leave,
 * or restart the chapter (asked twice: it clears the island's save). One column on a phone.
 *
 * Two tabs under the header (a pad's L1 and R1 step them): Menu and Journal (OpenJournal: the
 * quests, the lore, the crew and how much you've found). It opens on Menu.
 */
import { useEffect, useId, useState } from "react";
import type { QualitySetting, QualityTier } from "@/game/contracts";
import { SegmentedControl, type SegmentOption } from "@/game/ui/components/Segmented";
import { Switch } from "@/game/ui/components/Switch";
import { Button } from "@/game/ui/components/Button";
import { Dialog } from "@/game/ui/components/Dialog";
import { Action, Eyebrow } from "@/game/ui/components/Kit";
import { PadMenuHints, usePadHints } from "@/game/ui/components/PadGlyph";
import { sheetClasses } from "@/game/ui/components/SheetDialog";
import { SheetHeader } from "@/game/ui/components/SheetHeader";
import { cx } from "@/game/ui/cx";
import ui from "@/game/ui/ui.module.css";
import story from "./story.module.css";
import { SoundControls } from "@/game/ui/SoundControls";
import { ResumeMark } from "@/game/ui/hud/PauseDialog";
import { QuietAction } from "@/game/ui/components/QuietAction";
import { FastTravelList } from "./OpenBeacon";
import { JournalPanel, type JournalData } from "./OpenJournal";
import type { TravelBeacon } from "./objects-view";
import type { TravelSpot } from "./walker";

const QUALITY_OPTIONS: readonly SegmentOption<QualitySetting>[] = [
  { value: "auto", label: "Auto" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];
const TIER_LABELS: Record<QualityTier, string> = { low: "Low", medium: "Medium", high: "High" };
const TIER_HINTS: Record<QualityTier, string> = {
  low: "The smoothest, for phones and older laptops.",
  medium: "Sun shadows, reflections and more trees.",
  high: "The sharpest picture and the longest view. For a good graphics card.",
};

export function OpenPause({
  open,
  spots,
  current,
  beacons,
  canTravel,
  onResume,
  onTravel,
  onFastTravel,
  onLeave,
  onRestart,
  quality,
  tier,
  onQuality,
  capped,
  onCapped,
  journal = null,
}: {
  open: boolean;
  spots: readonly TravelSpot[];
  /** The district you're in, by name (or null). */
  current: string | null;
  /** The lit beacons, and whether fast travel can go now. */
  beacons: readonly TravelBeacon[];
  canTravel: boolean;
  onResume: () => void;
  onTravel: (index: number) => void;
  onFastTravel: (beacon: number) => void;
  onLeave: () => void;
  onRestart: () => void;
  /** The quality setting (shared with Settings), the tier it draws at here, and the battery saver. */
  quality: QualitySetting;
  tier: QualityTier;
  onQuality: (quality: QualitySetting) => void;
  capped: boolean;
  onCapped: (on: boolean) => void;
  /** The journal (read when the menu opens), null for a chapter without a story. */
  journal?: JournalData | null;
}) {
  const titleId = useId();
  const travelId = useId();
  const confirmId = useId();
  const soundId = useId();
  const graphicsId = useId();
  const qualityHintId = useId();
  const [confirming, setConfirming] = useState(false);
  const [tab, setTab] = useState<"menu" | "journal">("menu");
  const menuTabId = useId();
  const journalTabId = useId();
  const panelId = useId();
  // With a pad the number keys mean nothing: the districts are buttons like the rest.
  const pad = usePadHints() !== null;
  useEffect(() => {
    if (!open) {
      setConfirming(false);
      setTab("menu");
    }
  }, [open]);
  return (
    <Dialog open={open} onClose={onResume} titleId={titleId} size="wide">
      <div className="grid gap-6 [@media(orientation:landscape)_and_(max-height:32rem)]:gap-4">
        <SheetHeader titleId={titleId} title="Paused" description="Everything you’ve found and lit so far is saved." />
        <div className={cx(story.pauseTop, "grid gap-4")}>
          {journal ? (
            <div role="tablist" aria-label="Pause menu" className={cx(ui.segmentTrack, "grid grid-cols-2 gap-1 rounded-2xl p-1")}>
              {(
                [
                  ["menu", "Menu", menuTabId],
                  ["journal", "Journal", journalTabId],
                ] as const
              ).map(([value, label, id]) => (
                <button
                  key={value}
                  id={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === value}
                  aria-controls={panelId}
                  tabIndex={tab === value ? 0 : -1}
                  onClick={() => setTab(value)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                      e.preventDefault();
                      setTab(tab === "menu" ? "journal" : "menu");
                      (e.currentTarget.parentElement?.querySelector<HTMLElement>(`[role="tab"]:not([aria-selected="true"])`) ?? null)?.focus();
                    }
                  }}
                  className={cx(story.tab, "flex items-center justify-center px-2 whitespace-nowrap")}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
          <Action tone="primary" icon={<ResumeMark />} onClick={onResume} size="lg" block data-autofocus>
            Resume
          </Action>
        </div>
        {journal && tab === "journal" ? (
          <div id={panelId} role="tabpanel" aria-labelledby={journalTabId}>
            <JournalPanel data={journal} />
          </div>
        ) : (
          <div id={panelId} role={journal ? "tabpanel" : undefined} aria-labelledby={journal ? menuTabId : undefined} className={story.pause}>
            <div className={story.pausePart}>
              {beacons.length > 0 ? (
                <FastTravelList beacons={beacons} current={null} onTravel={onFastTravel} note={canTravel ? undefined : "Fast travel works on foot, outside a course."} />
              ) : null}
              <section aria-labelledby={travelId} className="grid gap-3">
                <Eyebrow as="h3" id={travelId}>
                  Travel
                </Eyebrow>
                <ul className={cx(sheetClasses.card, "m-0 grid list-none grid-cols-2 gap-1 p-2")}>
                  {spots.map((spot, i) => (
                    <li key={spot.id} className="grid">
                      <Button
                        variant={spot.name === current ? "secondary" : "ghost"}
                        size="compact"
                        aria-keyshortcuts={String(i + 1)}
                        aria-current={spot.name === current ? "location" : undefined}
                        onClick={() => onTravel(i)}
                        className="w-full justify-start"
                      >
                        <span className="flex items-center gap-2">
                          {pad ? null : <kbd className="font-sans text-xs font-bold text-text-secondary tabular-nums [@media(pointer:coarse)]:hidden">{i + 1}</kbd>}
                          {spot.name}
                        </span>
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
            <div className={cx(story.pausePart, story.pauseSettings)}>
              <section aria-labelledby={graphicsId} className="grid gap-3">
                <Eyebrow as="h3" id={graphicsId}>
                  Graphics
                </Eyebrow>
                <SegmentedControl name="open-quality" legend="Graphics quality" hideLegend options={QUALITY_OPTIONS} value={quality} onChange={onQuality} describedBy={qualityHintId} />
                <p id={qualityHintId} className="sub -mt-1 text-pretty text-text-secondary">
                  {quality === "auto" ? `${TIER_LABELS[tier]} on this device. ${TIER_HINTS[tier]}` : TIER_HINTS[tier]}
                </p>
                <div className={cx(sheetClasses.card, sheetClasses.rows)}>
                  <Switch label="Cap at 30 fps" description="Saves battery and keeps a phone cooler." checked={capped} onChange={onCapped} />
                </div>
              </section>
              <section aria-labelledby={soundId} className="grid gap-3">
                <Eyebrow as="h3" id={soundId}>
                  Sound
                </Eyebrow>
                <SoundControls />
              </section>
            </div>
            {confirming ? (
              <section aria-labelledby={confirmId} className={cx(sheetClasses.card, "grid gap-3 p-4")}>
                <h3 id={confirmId} className="m-0 text-base font-bold text-text-primary">
                  Restart chapter 1?
                </h3>
                <p className="m-0 text-sm text-pretty text-text-secondary">The island goes back to how you found it: loot, doors, levers, beacons and scrap.</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="compact" onClick={onRestart}>
                    Restart chapter
                  </Button>
                  <Button variant="ghost" size="compact" onClick={() => setConfirming(false)}>
                    Keep playing
                  </Button>
                </div>
              </section>
            ) : (
              <div className="grid gap-2">
                <QuietAction label="Leave the island" note="Back to the start page. You can pick up from here any time." onClick={onLeave} />
                <QuietAction label="Restart chapter" note="Start the island over. You’ll be asked first." onClick={() => setConfirming(true)} />
              </div>
            )}
          </div>
        )}
        <PadMenuHints back="Resume" />
      </div>
    </Dialog>
  );
}
