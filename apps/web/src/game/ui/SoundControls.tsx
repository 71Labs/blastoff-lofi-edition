"use client";
/**
 * The sound settings: effects and music, then how loud the island's ambience is. Used by the
 * island's pause menu. Changes save on this device at once.
 */
import { useId } from "react";
import { useGameStore } from "../session";
import { SegmentedControl, type SegmentOption } from "./components/Segmented";
import { sheetClasses } from "./components/SheetDialog";
import { Switch } from "./components/Switch";
import { cx } from "./cx";

type AmbienceLevel = "0" | "0.5" | "1";

const AMBIENCE_OPTIONS: readonly SegmentOption<AmbienceLevel>[] = [
  { value: "0", label: "Off" },
  { value: "0.5", label: "Low" },
  { value: "1", label: "Full" },
];

/** The stored level (any number) as the nearest option. */
function ambienceOption(level: number | undefined): AmbienceLevel {
  const v = level ?? 1;
  return v <= 0.2 ? "0" : v < 0.8 ? "0.5" : "1";
}

export function SoundControls() {
  const hintId = useId();
  const settings = useGameStore((s) => s.settings);
  const update = useGameStore((s) => s.updateSettings);
  return (
    <div className="grid gap-4">
      <div className={cx(sheetClasses.card, sheetClasses.rows, "py-1")}>
        <Switch label="Play sound effects" checked={settings.sound} onChange={(sound) => update({ sound })} />
        <Switch label="Play music" checked={settings.music} onChange={(music) => update({ music })} />
      </div>
      <SegmentedControl
        name="ambience"
        legend="Ambience"
        options={AMBIENCE_OPTIONS}
        value={ambienceOption(settings.ambience)}
        onChange={(value) => update({ ambience: Number(value) })}
        describedBy={hintId}
      />
      <p id={hintId} className="sub -mt-2 text-pretty text-text-secondary">
        {settings.sound ? "Waves, wind, machinery and gulls around the island." : "Ambience plays with sound effects on."}
      </p>
    </div>
  );
}
