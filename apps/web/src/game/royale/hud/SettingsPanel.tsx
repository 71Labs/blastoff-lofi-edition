"use client";
/**
 * How aiming feels, and the sound: in the pause menu and before the drop. Each change is kept on
 * this device and felt at once (session/aim-settings.ts).
 */
import { useId, type CSSProperties } from "react";
import { useGameStore } from "../../session";
import { Dialog } from "../../ui/components/Dialog";
import { Action } from "../../ui/components/Kit";
import { SegmentedControl, type SegmentOption } from "../../ui/components/Segmented";
import { sheetClasses } from "../../ui/components/SheetDialog";
import { SheetHeader } from "../../ui/components/SheetHeader";
import { Switch } from "../../ui/components/Switch";
import { cx } from "../../ui/cx";
import { AIMED_LOOK_RANGE, AIM_DEFAULTS, LOOK_RANGE, setAimSettings, useAimSettings, type AimHelp } from "../session/aim-settings";
import styles from "./royale-hud.module.css";

const HELP: readonly SegmentOption<AimHelp>[] = [
  { value: "off", label: "Off" },
  { value: "light", label: "Light" },
  { value: "strong", label: "Strong" },
];
const HELP_NOTE: Record<AimHelp, string> = {
  off: "Every shot is all you.",
  light: "Nudges your aim towards a rival you’re nearly on.",
  strong: "Pulls your aim onto rivals and follows them as they run.",
};

function Slider({ label, value, range, onChange }: { label: string; value: number; range: { min: number; max: number; step: number }; onChange(value: number): void }) {
  const id = useId();
  const percent = `${Math.round(value * 100)}%`;
  return (
    <div className={styles.slider}>
      <label htmlFor={id}>{label}</label>
      <output htmlFor={id}>{percent}</output>
      <input
        id={id}
        type="range"
        {...range}
        value={value}
        aria-valuetext={percent}
        onChange={(event) => onChange(Number(event.target.value))}
        style={{ "--share": (value - range.min) / (range.max - range.min) } as CSSProperties}
      />
    </div>
  );
}

export function SettingsPanel({ touch }: { touch: boolean }) {
  const aim = useAimSettings();
  const helpNote = useId();
  const settings = useGameStore((state) => state.settings);
  const update = useGameStore((state) => state.updateSettings);
  const card = cx(sheetClasses.card, sheetClasses.rows, "py-1");
  return (
    <div className={styles.settings}>
      <div className="grid gap-3">
        <div className={card}>
          <Slider label="Look speed" value={aim.look} range={LOOK_RANGE} onChange={(look) => setAimSettings({ look })} />
          <Slider label="Look speed when aiming" value={aim.aimedLook} range={AIMED_LOOK_RANGE} onChange={(aimedLook) => setAimSettings({ aimedLook })} />
        </div>
        <div>
          <SegmentedControl name="aim-help" legend="Aim help" options={HELP} value={aim.help} onChange={(help) => setAimSettings({ help })} describedBy={helpNote} />
          <p id={helpNote} className="sub mt-2 mb-0 text-text-secondary">
            {HELP_NOTE[aim.help]}
          </p>
        </div>
      </div>
      <div className="grid content-start gap-3">
        <div className={card}>
          {touch ? null : <Switch label="Click once to aim, again to stop" checked={aim.toggleAim} onChange={(toggleAim) => setAimSettings({ toggleAim })} />}
          <Switch label="Flip up and down" checked={aim.invertY} onChange={(invertY) => setAimSettings({ invertY })} />
          <Switch label="Play sound effects" checked={settings.sound} onChange={(sound) => update({ sound })} />
          <Switch label="Play music" checked={settings.music} onChange={(music) => update({ music })} />
        </div>
        <button type="button" onClick={() => setAimSettings(AIM_DEFAULTS)} className={styles.textButton}>
          Reset aiming
        </button>
      </div>
    </div>
  );
}

/** The same panel before the drop. */
export function SettingsDialog({ open, onClose, touch }: { open: boolean; onClose(): void; touch: boolean }) {
  const titleId = useId();
  return (
    <Dialog open={open} onClose={onClose} titleId={titleId} size="wide">
      <div className="grid gap-5">
        <SheetHeader titleId={titleId} title="Aiming" onClose={onClose} closeLabel="Close aiming" />
        <SettingsPanel touch={touch} />
        <Action onClick={onClose} block>
          Done
        </Action>
      </div>
    </Dialog>
  );
}
