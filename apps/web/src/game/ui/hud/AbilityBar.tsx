"use client";

/**
 * Your abilities in battle: one button each (Fly, Magnet, Freeze), with the uses left as a badge, a recharge ring while
 * it cools down and a glow while it runs. A tap (or F, E, Q on a keyboard) latches the press
 * for the next sim step through the manual controller. Fly pressed in flight lands.
 *
 * Phones: round buttons in a row left of the fire cluster, clear of both thumbs' zones.
 * Desktop: compact chips beside the order chips, each with its key.
 */
import type { AbilityKind } from "@lofi/game-core";
import { useShallow } from "zustand/react/shallow";
import { getManualController } from "../../input";
import { useGameStore } from "../../session";
import { PadGlyph, usePadHints } from "../components/PadGlyph";
import { AbilityGlyph } from "./AbilityGlyph";
import { cx } from "../cx";
import ui from "../ui.module.css";
import styles from "./manual.module.css";
import { rechargeProgress } from "./manual-model";
import { RechargeRing } from "./Reticle";
import type { InputMode } from "./use-manual";

const ABILITY_LABEL: Record<AbilityKind, string> = { fly: "Fly", magnet: "Magnet", freeze: "Freeze" };
const ABILITY_KEY: Record<AbilityKind, string> = { fly: "F", magnet: "E", freeze: "Q" };
const ABILITY_LINE: Record<AbilityKind, string> = {
  fly: "Jetpack for 3 s: over gaps, railings and up to the deck",
  magnet: "Pull in loose fuel within 4.5 m for 6 s",
  freeze: "Freeze the rival in your aim for 3 s",
};

const TOUCH_SIZE = 54;

export function AbilityBar({ mode }: { mode: InputMode }) {
  const kinds = useGameStore(useShallow((state) => state.hud?.manual?.abilities.map((ability) => ability.kind) ?? []));
  if (kinds.length === 0) return null;
  if (mode === "touch") {
    return (
      <div
        role="group"
        aria-label="Abilities"
        className="pointer-events-none absolute flex gap-3 bottom-[max(1.25rem,env(safe-area-inset-bottom))] right-[calc(max(1.5rem,env(safe-area-inset-right))+12rem)]"
      >
        {kinds.map((kind) => (
          <AbilityButton key={kind} kind={kind} touch />
        ))}
      </div>
    );
  }
  return (
    <section aria-label="Abilities" className="flex gap-1.5">
      {kinds.map((kind) => (
        <AbilityButton key={kind} kind={kind} touch={false} />
      ))}
    </section>
  );
}

/** A glyph in the keycap's place on the chip's top edge (the keycap's padding off: it would squeeze the drawing). */
const GLYPH_ON_EDGE = { padding: 0, height: "1.25rem" } as const;

function AbilityButton({ kind, touch }: { kind: AbilityKind; touch: boolean }) {
  const family = usePadHints();
  const view = useGameStore(
    useShallow((state) => {
      const ability = state.hud?.manual?.abilities.find((entry) => entry.kind === kind);
      if (!ability) return null;
      return {
        uses: ability.uses,
        ready: ability.ready,
        running: ability.active > 0,
        progress: Math.round(rechargeProgress(ability.cooldown, ability.cooldownTotal) * 100) / 100,
      };
    }),
  );
  if (!view) return null;
  const label = ABILITY_LABEL[kind];
  const spent = view.uses <= 0 && !view.running;
  const name = view.running && kind === "fly" ? "Land" : `${label}${spent ? ", used up" : `, ${view.uses} left`}`;
  const press = () => {
    if (view.ready) getManualController()?.ability(kind);
  };
  const size = touch ? TOUCH_SIZE : 44;
  return (
    <button
      type="button"
      aria-label={name}
      aria-disabled={!view.ready}
      aria-keyshortcuts={ABILITY_KEY[kind]}
      title={`${label} (${ABILITY_KEY[kind]}): ${ABILITY_LINE[kind]}`}
      data-ability={kind}
      data-running={view.running || undefined}
      data-dim={!view.ready}
      onPointerDown={(event) => {
        // Touch: act on the press, like the other overlay buttons (no click delay).
        if (!touch) return;
        event.preventDefault();
        press();
      }}
      onClick={touch ? undefined : press}
      className={cx(
        ui.chunky,
        view.running ? ui.btnPrimary : ui.btnSecondary,
        styles.touchButton,
        styles.abilityButton,
        "pointer-events-auto relative grid shrink-0 touch-manipulation place-items-center rounded-full",
      )}
      style={{ width: size, height: size }}
    >
      {view.progress < 1 && !view.running ? <RechargeRing progress={view.progress} size={size + 8} stroke={3} /> : null}
      <AbilityGlyph kind={kind} className={touch ? "size-7" : "size-6"} />
      <span aria-hidden="true" className={cx(styles.abilityUses, "tabular-nums")} data-spent={spent || undefined}>
        {view.uses}
      </span>
      {!touch && family ? (
        <PadGlyph input={kind} family={family} aria-hidden className={styles.abilityKey} style={GLYPH_ON_EDGE} />
      ) : !touch ? (
        <kbd aria-hidden="true" className={cx(styles.keycap, styles.abilityKey, "font-sans")}>
          {ABILITY_KEY[kind]}
        </kbd>
      ) : null}
    </button>
  );
}
