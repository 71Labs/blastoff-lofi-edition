"use client";

import { useId } from "react";
import { useGameStore } from "../../session";
import { Dialog } from "../components/Dialog";
import { Action } from "../components/Kit";
import { QuietAction } from "../components/QuietAction";
import { sheetClasses } from "../components/SheetDialog";
import { SheetHeader } from "../components/SheetHeader";
import { Switch } from "../components/Switch";
import { cx } from "../cx";

/**
 * Pause menu: one primary action, Resume (also Escape or a tap outside), the sound switches, then
 * Forfeit with its consequence under it.
 */
export function PauseDialog({
  open,
  onResume,
  onForfeit,
}: {
  open: boolean;
  onResume: () => void;
  onForfeit: () => void;
}) {
  const titleId = useId();
  const settings = useGameStore((state) => state.settings);
  const update = useGameStore((state) => state.updateSettings);
  const rivalName = useGameStore((state) => state.battle?.squads[1].name ?? "the rival");

  return (
    <Dialog open={open} onClose={onResume} titleId={titleId}>
      <div className="grid gap-6 [@media(orientation:landscape)_and_(max-height:32rem)]:gap-4">
        <SheetHeader
          titleId={titleId}
          title="Paused"
          description={`The clock is stopped. Your battle against ${rivalName} waits for you.`}
        />
        <Action tone="primary" icon={<ResumeMark />} onClick={onResume} size="lg" block>
          Resume battle
        </Action>
        <div className={cx(sheetClasses.card, sheetClasses.rows, "py-1")}>
          <Switch label="Play sound effects" checked={settings.sound} onChange={(sound) => update({ sound })} />
          <Switch label="Play music" checked={settings.music} onChange={(music) => update({ music })} />
        </div>
        <QuietAction label="Forfeit battle" note="Ends this battle without a result and takes you back to your crew." onClick={onForfeit} />
      </div>
    </Dialog>
  );
}

/** The play triangle on the bright action (decorative: the label says it). */
export function ResumeMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="size-full">
      <path d="M7 4.6v14.8a1 1 0 0 0 1.53.85l11.6-7.4a1 1 0 0 0 0-1.7L8.53 3.75A1 1 0 0 0 7 4.6Z" fill="currentColor" />
    </svg>
  );
}
