"use client";
/** The open world HUD's small parts: the health and stamina bars, the pressure pips, the touch ability chip and its glyphs. */
import { type CSSProperties, type ReactNode } from "react";
import type { PadAction } from "@/game/input";
import { Icon } from "@/game/ui/components/Icon";
import { PadGlyph, usePadHints } from "@/game/ui/components/PadGlyph";
import { cx } from "@/game/ui/cx";
import manual from "@/game/ui/hud/manual.module.css";
import { RechargeRing } from "@/game/ui/hud/Reticle";
import ui from "../ui/ui.module.css";
import styles from "./open-world.module.css";

const LOW_HEALTH = 30;
const span = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

export function Meter({ label, value, max, tone, icon = false }: { label: string; value: number; max: number; tone: "health" | "stamina"; icon?: boolean }) {
  const share = max > 0 ? span(value / max, 0, 1) : 0;
  const low = tone === "health" && value <= LOW_HEALTH;
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.ceil(value)} className="grid gap-1">
      <span className="flex items-baseline justify-between gap-3">
        <span className="flex items-baseline gap-2">
          {icon ? <Icon name="heart" className="size-5 self-center" /> : null}
          <span className="eyebrow text-text-secondary">{label}</span>
          {/* Low health says so in words, not only in the bar's colour. */}
          {low ? <span className="text-xs font-bold text-status-danger">Low</span> : null}
        </span>
        <span className="text-[0.9375rem] leading-none font-medium text-text-primary tabular-nums">{Math.ceil(value)}</span>
      </span>
      <span className={styles.bar} data-tone={tone} data-low={low || undefined}>
        <span className={styles.barFill} style={{ "--bar-value": share } as CSSProperties} />
      </span>
    </div>
  );
}

/** Pressure, three pips filled by perfect dodges and hits; full, Attack held is a plasma strike. */
export function Pressure({ value }: { value: number }) {
  const full = Math.floor(value);
  return (
    <div
      role="meter"
      aria-label="Pressure"
      aria-valuemin={0}
      aria-valuemax={3}
      aria-valuenow={full}
      aria-valuetext={full >= 3 ? "Full" : `${full} of 3`}
      className="grid gap-1.5"
    >
      <span className="eyebrow text-text-secondary">Pressure</span>
      <span aria-hidden="true" className="flex gap-1">
        {[1, 2, 3].map((n) => (
          <span key={n} className={styles.pip} data-level={value >= n ? "full" : value >= n - 0.5 ? "half" : undefined} />
        ))}
      </span>
    </div>
  );
}

/** An ability chip: the battles' (AbilityButton), its uses as a badge or its recharge as a ring. */
export function AbilityChip({
  label,
  keycap,
  pad,
  size,
  ready,
  desktop,
  uses,
  progress,
  onPress,
  style,
  children,
}: {
  label: string;
  keycap: string;
  /** Its pad button, drawn in the keycap's place while a pad is played. */
  pad?: PadAction;
  size: number;
  ready: boolean;
  desktop: boolean;
  uses?: number;
  /** 0..1 while recharging. */
  progress?: number;
  onPress: () => void;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const family = usePadHints();
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={!ready}
      aria-keyshortcuts={desktop ? keycap : undefined}
      title={desktop ? `${label} (${keycap})` : undefined}
      data-dim={!ready}
      onPointerDown={(event) => {
        // Touch: act on the press, like the other overlay buttons (no click delay).
        if (desktop) return;
        event.preventDefault();
        if (ready) onPress();
      }}
      onClick={desktop ? () => ready && onPress() : undefined}
      className={cx(ui.chunky, ui.btnSecondary, manual.touchButton, manual.abilityButton, "pointer-events-auto relative grid shrink-0 touch-manipulation place-items-center rounded-full")}
      style={{ width: size, height: size, ...style }}
    >
      {progress !== undefined && progress < 1 ? <RechargeRing progress={progress} size={size + 8} stroke={3} /> : null}
      {children}
      {uses !== undefined ? (
        <span aria-hidden="true" className={cx(manual.abilityUses, "tabular-nums")} data-spent={uses <= 0 || undefined}>
          {uses}
        </span>
      ) : null}
      {desktop && family && pad ? (
        <PadGlyph input={pad} family={family} aria-hidden className={manual.abilityKey} style={{ padding: 0, height: "1.25rem" }} />
      ) : desktop ? (
        <kbd aria-hidden="true" className={cx(manual.keycap, manual.abilityKey, "font-sans")}>
          {keycap}
        </kbd>
      ) : null}
    </button>
  );
}

/** The staff's plasma bolt (decorative: the button says Attack). */
export function BoltGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="size-9" fill="currentColor">
      <path d="M13.2 2.5 5.4 13.1a.6.6 0 0 0 .5 1h4.6l-1.6 7.1c-.1.6.6.9 1 .4l7.8-10.6a.6.6 0 0 0-.5-1h-4.6l1.6-7.1c.1-.6-.6-.9-1-.4Z" />
    </svg>
  );
}

/** The target lock: a crosshair, its centre filled while locked on (the label says it too). */
export function CrosshairGlyph({ locked }: { locked: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="size-5" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round">
      <circle cx="12" cy="12" r="6.5" />
      <path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" />
      {locked ? <circle cx="12" cy="12" r="2.25" fill="currentColor" stroke="none" /> : null}
    </svg>
  );
}
