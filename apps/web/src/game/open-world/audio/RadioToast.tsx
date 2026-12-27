"use client";
/**
 * The car radio's station, for a moment (getting into a car, switching): an eyebrow
 * ("Radio") over the station's name ("Thaw FM", "Radio off") on the HUD's overlay panel, top
 * right under Pause, read out as a status. It fades after STATION_MS (at once under reduced
 * motion).
 */
import { useEffect, useState } from "react";
import { Eyebrow } from "@/game/ui/components/Kit";
import { cx } from "@/game/ui/cx";
import ui from "@/game/ui/ui.module.css";
import type { OpenSoundscape } from "./soundscape";

const STATION_MS = 2600;

export function RadioToast({ audio }: { audio: OpenSoundscape }) {
  const [shown, setShown] = useState<{ name: string; visible: boolean }>({ name: "", visible: false });
  useEffect(() => {
    let timer = 0;
    const off = audio.onStation(() => {
      setShown({ name: audio.station.name, visible: true });
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setShown((old) => ({ ...old, visible: false })), STATION_MS);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [audio]);
  return (
    <div role="status" className="grid justify-items-end">
      <div
        aria-hidden={!shown.visible}
        data-station={shown.visible ? shown.name : undefined}
        className={cx(
          ui.panelOverlay,
          "grid justify-items-end gap-0.5 rounded-lg px-3 py-2 motion-safe:transition-opacity motion-safe:duration-500",
          shown.visible ? "opacity-100" : "opacity-0",
          !shown.name && "hidden",
        )}
      >
        <Eyebrow as="span" className="text-xs">
          Radio
        </Eyebrow>
        <span className="lobby-label text-lg leading-tight whitespace-nowrap text-text-primary">{shown.name}</span>
      </div>
    </div>
  );
}
