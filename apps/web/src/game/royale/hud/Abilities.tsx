"use client";
/** The abilities you're carrying. One you've none of isn't shown: find its charge on the ground. */
import type { AbilityKind } from "@lofi/game-core";
import type { CSSProperties } from "react";
import { getManualController } from "../../input";
import { PadGlyph, usePadHints } from "../../ui/components/PadGlyph";
import { cx } from "../../ui/cx";
import { AbilityGlyph } from "../../ui/hud/AbilityGlyph";
import manual from "../../ui/hud/manual.module.css";
import ui from "../../ui/ui.module.css";
import { ROYALE_ABILITY_KEYCAPS, type RoyaleHudSnapshot } from "../session/royale-logic";

const KINDS: readonly AbilityKind[] = ["fly", "magnet", "freeze"];
const NAME: Record<AbilityKind, string> = { fly: "Fly", magnet: "Magnet", freeze: "Freeze" };

/** What you hold (and Fly while it runs on its last charge). */
export const heldAbilities = (hud: Pick<RoyaleHudSnapshot, "charges" | "flying">): AbilityKind[] => KINDS.filter((kind) => hud.charges[kind] > 0 || (kind === "fly" && hud.flying));

/** One ability and how many you have. `touch`: it acts on the press; otherwise it wears its key. */
export function AbilityButton({ kind, hud, touch, style }: { kind: AbilityKind; hud: RoyaleHudSnapshot; touch: boolean; style?: CSSProperties }) {
  const family = usePadHints();
  const running = kind === "fly" && hud.flying;
  const ready = hud.charges[kind] > 0 && hud.abilityCooldown <= 0 && hud.stage === "ground" && hud.vehicle < 0 && !hud.frozen && !hud.swimming && !running;
  const key = ROYALE_ABILITY_KEYCAPS[kind];
  const press = () => {
    if (ready) getManualController()?.ability(kind);
  };
  return (
    <button
      type="button"
      aria-label={`${NAME[kind]}, ${hud.charges[kind]} left`}
      aria-disabled={!ready}
      aria-keyshortcuts={touch ? undefined : key}
      data-running={running || undefined}
      data-dim={!ready && !running}
      onPointerDown={(event) => {
        if (!touch) return;
        event.preventDefault();
        press();
      }}
      onClick={touch ? undefined : press}
      className={cx(ui.chunky, running ? ui.btnPrimary : ui.btnSecondary, manual.touchButton, manual.abilityButton, "pointer-events-auto grid shrink-0 place-items-center rounded-full")}
      style={{ inlineSize: 52, blockSize: 52, ...style }}
    >
      <AbilityGlyph kind={kind} className="size-7" />
      <span aria-hidden="true" className={cx(manual.abilityUses, "tabular-nums")}>
        {hud.charges[kind]}
      </span>
      {touch ? null : family ? (
        <PadGlyph input={kind} family={family} aria-hidden className={manual.abilityKey} style={{ padding: 0, height: "1.25rem" }} />
      ) : (
        <kbd aria-hidden="true" className={cx(manual.keycap, manual.abilityKey, "font-sans")}>
          {key}
        </kbd>
      )}
    </button>
  );
}
