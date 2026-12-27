"use client";

import { COMMANDS, type CommandKind } from "@lofi/game-core";
import { useEffect, useId, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { SlotIndex } from "../../contracts";
import { getCharacter } from "../../data/roster";
import { useGameStore } from "../../session";
import { button } from "../components/buttons";
import { Icon } from "../components/Icon";
import { KeyOrPad, usePadHints } from "../components/PadGlyph";
import type { PadAction } from "../../input";
import { Portrait } from "../components/Portrait";
import { DISPLAY_NUMBER } from "../components/type";
import { cx } from "../cx";
import { COMMAND_ICONS, COMMAND_LABELS } from "../format";
import { cooldownFraction } from "../hud-model";
import ui from "../ui.module.css";
import styles from "./manual.module.css";
import { cooldownLabel, rechargeProgress } from "./manual-model";
import { ORDER_LINES } from "./orders";
import { RechargeRing } from "./Reticle";
import { useSwitchTo, type InputMode } from "./use-manual";

/**
 * Your character: who you drive (portrait and name), the fuel it carries
 * and its dash recharge, beside your two teammates as buttons that take control of them
 * (the switch button cycles, so the HUD presses it as many times as it takes). The hint
 * under it names the switch for the input in use: Tab on desktop, a tap on a phone.
 */
export function ManualPanel({ mode }: { mode: InputMode }) {
  const family = usePadHints();
  const view = useGameStore(
    useShallow((state) => {
      const hud = state.hud;
      const manual = hud?.manual;
      if (!hud || !manual) return null;
      return {
        team: hud.playerTeam,
        slot: manual.slot,
        id: manual.characterId,
        carried: manual.carried,
        stamina: manual.stamina,
        dash: Math.round(rechargeProgress(manual.dashCooldown, manual.dashCooldownTotal) * 100) / 100,
        dashLabel: cooldownLabel(manual.dashCooldown),
      };
    }),
  );
  const switchTo = useSwitchTo();
  // On a phone the hint goes once the battle is under way: the Switch button stays.
  const [hint, setHint] = useState(true);
  useEffect(() => {
    if (mode !== "touch") {
      setHint(true);
      return undefined;
    }
    const timer = window.setTimeout(() => setHint(false), TOUCH_HINT_MS);
    return () => window.clearTimeout(timer);
  }, [mode]);
  if (!view) return null;
  const name = getCharacter(view.id).name;
  const teammates = ([1, 2] as const).map((offset) => ((view.slot + offset) % 3) as SlotIndex);
  const compact = mode === "touch";

  return (
    <section aria-label="Your character" className="grid justify-items-start gap-1.5">
      <div className={cx(ui.panelOverlay, styles.panelCard, "flex items-center rounded-2xl p-1.5 pe-2", compact ? "gap-2" : "gap-3")}>
        <div className="flex items-center gap-2">
          {/* 16 px panel radius - 6 px padding - 1 px border = 9 px, concentric. */}
          <Portrait id={view.id} sizes="48px" className={cx("rounded-[9px] ring-2 ring-team-home", compact ? "size-9" : "size-11")} />
          <p className="grid min-w-0 gap-0.5">
            <span className="text-[0.6875rem] leading-none font-bold tracking-wide text-text-secondary uppercase">You</span>
            <span
              className={cx("truncate font-display leading-none font-extrabold tracking-display italic", compact ? "max-w-24 text-base" : "max-w-28 text-lg")}
              title={name}
            >
              {name}
            </span>
            <span className={styles.stamina} data-low={view.stamina <= 0.25 || undefined}>
              <span aria-hidden="true" className={styles.staminaFill} style={{ transform: `scaleX(${view.stamina})` }} />
              <span className="sr-only">Sprint {Math.round(view.stamina * 100)}%</span>
            </span>
          </p>
        </div>
        <p className={cx(DISPLAY_NUMBER, "flex items-center gap-0.5", compact ? "text-lg" : "text-[1.375rem]", view.carried > 0 ? "text-text-primary" : "text-text-muted")}>
          <Icon name="fuel-cell" className={compact ? "size-4" : "size-5"} />
          {view.carried}
          <span className="sr-only"> fuel carried</span>
        </p>
        <p className={cx("relative grid place-items-center", compact ? "size-8" : "size-10")} title={view.dashLabel ? `Dash in ${view.dashLabel} s` : "Dash ready"}>
          <RechargeRing progress={view.dash} size={compact ? 32 : 40} stroke={2.5} />
          <DashGlyph className={cx(compact ? "size-4" : "size-5", view.dashLabel ? "text-text-muted" : "text-text-primary")} />
          <span className="sr-only">{view.dashLabel ? `Dash in ${view.dashLabel} seconds` : "Dash ready"}</span>
        </p>
        <span aria-hidden="true" className="h-8 w-px bg-border-subtle" />
        <ul aria-label="Switch to" className="flex items-center gap-1.5">
          {teammates.map((slot) => (
            <TeammateButton key={slot} index={view.team * 3 + slot} slot={slot} onSwitch={switchTo} />
          ))}
        </ul>
      </div>
      {hint ? (
        <p className={cx(ui.panelOverlay, styles.panelHint, "flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[0.8125rem] leading-5 font-bold text-text-secondary")}>
          {mode === "desktop" ? (
            <>
              <KeyOrPad keys="Tab" pad="switch" family={family} keyClassName={cx(styles.keycap, "rounded px-1 font-sans text-xs leading-4 text-text-primary")} glyphClassName="h-5 text-text-primary" />
              to switch character
            </>
          ) : (
            "Tap a face to switch"
          )}
        </p>
      ) : null}
    </section>
  );
}

/** How long the phone's "Tap a face to switch" hint stays up, ms (the intro's 3 s included). */
const TOUCH_HINT_MS = 12000;

function TeammateButton({ index, slot, onSwitch }: { index: number; slot: SlotIndex; onSwitch: (slot: SlotIndex) => void }) {
  const agent = useGameStore(
    useShallow((state) => {
      const entry = state.hud?.agents[index];
      return entry ? { id: entry.characterId, carrying: entry.carrying, down: entry.status === "knocked" || entry.status === "recovering" } : null;
    }),
  );
  if (!agent) return null;
  const name = getCharacter(agent.id).name;
  return (
    <li>
      <button
        type="button"
        aria-disabled={agent.down}
        aria-label={agent.down ? `${name} is down` : `Switch to ${name}`}
        title={agent.down ? `${name} is down` : `Switch to ${name}`}
        onClick={() => {
          if (!agent.down) onSwitch(slot);
        }}
        className={cx(
          ui.press,
          styles.mate,
          "pointer-events-auto relative grid size-11 touch-manipulation place-items-center rounded-xl pointer-coarse:size-12",
          agent.down && "cursor-not-allowed",
        )}
      >
        <Portrait id={agent.id} sizes="48px" className="size-full rounded-xl" dimmed={agent.down} />
        {agent.carrying > 0 ? (
          <span
            className={cx(
              DISPLAY_NUMBER,
              "absolute -end-1 -bottom-1 flex h-5 min-w-5 items-center justify-center gap-px rounded-full bg-surface-page px-1 text-xs ring-1 ring-border-subtle",
            )}
          >
            <Icon name="fuel-cell" className="size-3" />
            {agent.carrying}
          </span>
        ) : null}
      </button>
    </li>
  );
}

/** A dash: three speed lines behind a chevron, in currentColor. */
export function DashGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" className={cx("shrink-0", className)}>
      <path d="M13 6l6 6-6 6M3.5 8h6M2.5 12h9M3.5 16h6" />
    </svg>
  );
}

/**
 * Orders as compact chips (Rush 1 / Regroup 2 / Defend 3) out of the shooter controls'
 * way: each keeps its recharge ring, the active one lights up, and a tap or 1/2/3 issues it.
 */
export function OrderChips({ mode, onCommand }: { mode: InputMode; onCommand: (kind: CommandKind) => void }) {
  return (
    <section aria-label="Orders" className="flex gap-1.5">
      {COMMANDS.map((kind, index) => (
        <OrderChip key={kind} kind={kind} index={index} desktop={mode === "desktop"} onCommand={onCommand} />
      ))}
    </section>
  );
}

const CHIP_RING = 13;
const CHIP_RING_LENGTH = 2 * Math.PI * CHIP_RING;

/** A pad's orders: the d-pad (mapping.ts readPad: up Rush, left Regroup, right Defend). */
const ORDER_PAD: Readonly<Record<CommandKind, PadAction>> = { rush: "rush", regroup: "regroup", defend: "defend" };

function OrderChip({ kind, index, desktop, onCommand }: { kind: CommandKind; index: number; desktop: boolean; onCommand: (kind: CommandKind) => void }) {
  const family = usePadHints();
  const hintId = useId();
  const view = useGameStore(
    useShallow((state) => {
      const hud = state.hud;
      if (!hud) return null;
      const order = hud.orders[kind];
      return {
        usable: hud.status === "live" && !hud.paused && !hud.loading && order.ready,
        active: order.active,
        fraction: Math.round(cooldownFraction(order.cooldownSeconds, order.cooldownTotal) * 100) / 100,
      };
    }),
  );
  if (!view) return null;
  const hint = ORDER_LINES[kind];

  return (
    <button
      type="button"
      aria-disabled={!view.usable}
      aria-pressed={view.active}
      aria-keyshortcuts={String(index + 1)}
      aria-describedby={hintId}
      title={hint}
      onClick={() => {
        if (view.usable) onCommand(kind);
      }}
      className={button(
        view.active ? "primary" : "secondary",
        "compact",
        cx("pointer-events-auto touch-manipulation lg:!min-h-11 lg:!rounded-xl", desktop ? "gap-1.5 !px-2.5" : "gap-1 !px-2", !view.usable && !view.active && "cursor-not-allowed"),
        "display",
      )}
    >
      <span className="relative grid size-7 shrink-0 place-items-center">
        {view.fraction > 0 ? (
          <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false" className="absolute inset-0 size-full -rotate-90">
            <circle cx="16" cy="16" r={CHIP_RING} strokeWidth="2.5" className={cx("fill-none", view.active ? "stroke-text-on-accent/25" : "stroke-meter-empty")} />
            <circle
              cx="16"
              cy="16"
              r={CHIP_RING}
              strokeWidth="2.5"
              strokeDasharray={CHIP_RING_LENGTH}
              strokeDashoffset={CHIP_RING_LENGTH * (1 - view.fraction)}
              className={cx(ui.ringProgress, view.active ? "stroke-text-on-accent" : "stroke-accent-text")}
            />
          </svg>
        ) : null}
        <Icon name={COMMAND_ICONS[kind]} tone={view.active ? "mono" : "duo"} className={cx("size-[1.125rem]", !view.active && !view.usable && "opacity-70")} />
      </span>
      <span className={desktop ? "text-[0.875rem]" : "text-[0.8125rem]"}>{COMMAND_LABELS[kind]}</span>
      {desktop ? (
        <KeyOrPad
          keys={index + 1}
          pad={ORDER_PAD[kind]}
          family={family}
          hidden
          keyClassName="rounded bg-surface-sunken px-1 font-sans text-xs leading-4 font-bold tracking-normal text-text-secondary not-italic"
          glyphClassName="h-6 text-text-primary"
        />
      ) : null}
      <span id={hintId} className="sr-only">
        {hint}
      </span>
    </button>
  );
}
