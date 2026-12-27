"use client";
/**
 * The chapter's end, after its closing shot (OpenWorldView: the camera out to the rocket, the
 * beacon sweeping gold, a line of Tashi's message): the victory card (the kit's centred dialog,
 * a SheetHeader, one bright action): the time played and the chapter's completion (game-core
 * completion), then "Keep exploring" (free roam goes on: the island, its side quests and its
 * collectables stay) and, quietly, "Leave the island". Only its buttons close it (a pad's Cross
 * presses the focused one).
 */
import { useId } from "react";
import { Dialog } from "@/game/ui/components/Dialog";
import { Action } from "@/game/ui/components/Kit";
import { PadMenuHints } from "@/game/ui/components/PadGlyph";
import { sheetClasses } from "@/game/ui/components/SheetDialog";
import { SheetHeader } from "@/game/ui/components/SheetHeader";
import { cx } from "@/game/ui/cx";
import { ResumeMark } from "@/game/ui/hud/PauseDialog";
import { QuietAction } from "@/game/ui/components/QuietAction";
import { playTime } from "./story-view";

export function OpenChapterEnd({
  open,
  seconds,
  completion,
  onKeepExploring,
  onLeave,
}: {
  open: boolean;
  /** Time played on the island (s). */
  seconds: number;
  /** The chapter's 100% (game-core completion), null before the card shows. */
  completion: number | null;
  onKeepExploring: () => void;
  onLeave: () => void;
}) {
  const titleId = useId();
  return (
    <Dialog open={open} onClose={onKeepExploring} titleId={titleId} dismissible={false}>
      <div className="grid gap-6 [@media(orientation:landscape)_and_(max-height:32rem)]:gap-4">
        <SheetHeader
          titleId={titleId}
          title="The beacon is lit"
          description="Chapter 1 complete. The beacon sweeps gold over the island again, and Tashi’s message points the crew to Lantern Market."
        />
        <dl className={cx(sheetClasses.card, sheetClasses.rows, "m-0")}>
          <div className="flex min-h-11 items-center justify-between gap-4 py-2">
            <dt className="text-text-secondary">Time played</dt>
            <dd className="m-0 font-medium tabular-nums">{playTime(seconds)}</dd>
          </div>
          {completion !== null ? (
            <div className="flex min-h-11 items-center justify-between gap-4 py-2">
              <dt className="text-text-secondary">Completion</dt>
              <dd className="m-0 font-medium tabular-nums">{completion}%</dd>
            </div>
          ) : null}
        </dl>
        <Action tone="primary" icon={<ResumeMark />} onClick={onKeepExploring} size="lg" block data-autofocus>
          Keep exploring
        </Action>
        <QuietAction label="Leave the island" note="Your island is saved: come back any time for the side quests and what’s still hidden." onClick={onLeave} />
        <PadMenuHints back={null} />
      </div>
    </Dialog>
  );
}
