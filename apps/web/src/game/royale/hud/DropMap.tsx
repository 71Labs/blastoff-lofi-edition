"use client";
/**
 * Before the drop: tap the island where you want to land, pick your yeti, drop in. Without a pin you
 * land where the crowd does. RoyaleGame rebuilds the waiting match with each pick.
 */
import { royale } from "@lofi/game-core";
import Link from "next/link";
import { useId, useState } from "react";
import type { CharacterId } from "../../contracts";
import { ROSTER, getCharacter } from "../../data/roster";
import type { LegendEntry } from "../../input";
import { Action } from "../../ui/components/Kit";
import { LegendItem, usePadHints } from "../../ui/components/PadGlyph";
import { Portrait } from "../../ui/components/Portrait";
import { cx } from "../../ui/cx";
import manual from "../../ui/hud/manual.module.css";
import type { InputMode } from "../../ui/hud/use-manual";
import ui from "../../ui/ui.module.css";
import { ROYALE_ABILITY_KEYCAPS, ROYALE_USE_KEYCAP } from "../session/royale-logic";
import { IslandMap } from "./IslandMap";
import { SettingsDialog } from "./SettingsPanel";
import { landingLabel, type LandingPoint } from "./map-model";
import styles from "./royale-hud.module.css";

const { fly, magnet, freeze } = ROYALE_ABILITY_KEYCAPS;
const KEYS: readonly LegendEntry[] = [
  { keys: "WASD", action: "Move", pad: "move" },
  { keys: "Mouse", action: "Look", pad: "aim-stick" },
  { keys: "Left click", action: "Shoot", pad: "fire" },
  { keys: "Hold right click", action: "Aim", pad: "aim" },
  { keys: ROYALE_USE_KEYCAP, action: "Use", pad: "use" },
  { keys: `${fly} ${magnet} ${freeze}`, action: "Abilities", pad: ["fly", "magnet", "freeze"] },
];

/** "at Icicle Cove", "near Airstrip", "on open ground". */
function landingWords(landing: LandingPoint): string {
  const label = landingLabel(royale.world(), landing);
  if (label === "Open ground") return "on open ground";
  return landing.place ? `at ${label}` : label.replace("Near", "near");
}

export interface DropMapProps {
  mode: InputMode;
  /** The island is drawn: the drop can start. */
  ready: boolean;
  /** Where you land, or null with everyone else. */
  landing: LandingPoint | null;
  onPick(point: LandingPoint | null): void;
  character: CharacterId;
  onCharacter(id: CharacterId): void;
  onStart(): void;
}

export function DropMap({ mode, ready, landing, onPick, character, onCharacter, onStart }: DropMapProps) {
  const family = usePadHints();
  const id = useId();
  const [settings, setSettings] = useState(false);
  return (
    <div className={styles.drop}>
      <section aria-labelledby={`${id}title`} className={styles.dropBody}>
        <IslandMap label="The island: pick where you land" describedBy={`${id}help`} landing={landing} onPick={onPick} className={styles.dropMap} />
        <div className={styles.dropPanel}>
          <header className="grid gap-1">
            <h1 id={`${id}title`} className={cx(ui.bannerType, styles.dropTitle)}>
              Royale
            </h1>
            <p id={`${id}help`} role="status" className={styles.dropHelp}>
              {landing ? `You’ll land ${landingWords(landing)}.` : "Tap the map to choose where you land."}
            </p>
          </header>

          <fieldset className={styles.crew}>
            <legend>
              Play as <strong>{getCharacter(character).name}</strong>
            </legend>
            {ROSTER.map((yeti) => (
              <label key={yeti.id} title={yeti.name} className={styles.face}>
                <input type="radio" name={`${id}yeti`} value={yeti.id} checked={yeti.id === character} onChange={() => onCharacter(yeti.id)} className="sr-only" />
                <Portrait id={yeti.id} sizes="72px" eager className="size-full" />
                <span className="sr-only">{yeti.name}</span>
              </label>
            ))}
          </fieldset>

          <Action size="lg" block disabled={!ready} onClick={onStart} data-pad-default="">
            Drop in
          </Action>

          {mode === "desktop" ? (
            <ul aria-label="Controls" className={styles.keys}>
              {KEYS.map((entry) => (
                <li key={entry.action}>
                  <LegendItem entry={entry} family={family} keyClassName={cx(manual.keycap, styles.key)} glyphClassName="h-5 text-text-primary" />
                </li>
              ))}
            </ul>
          ) : null}
          <div className={styles.dropLinks}>
            <button type="button" onClick={() => setSettings(true)} className={styles.textButton}>
              Adjust aiming
            </button>
            <Link href="/hub" className={styles.textButton}>
              Back to the hub
            </Link>
          </div>
        </div>
      </section>
      <SettingsDialog open={settings} onClose={() => setSettings(false)} touch={mode === "touch"} />
    </div>
  );
}
