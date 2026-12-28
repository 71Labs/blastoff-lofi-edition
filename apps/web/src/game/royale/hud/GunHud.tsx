"use client";
/**
 * Your guns, bottom right: the snow left in the one in your hands, big, and the three you can
 * carry (1, 2, 3 or the wheel). On phones the gun in hand is a button: a tap takes the next one.
 * Also the Icicle's scope.
 */
import { royale } from "@lofi/game-core";
import { useEffect, useRef, type CSSProperties } from "react";
import type { PadAction } from "../../input";
import { PadGlyph, usePadHints } from "../../ui/components/PadGlyph";
import { cx } from "../../ui/cx";
import manual from "../../ui/hud/manual.module.css";
import ui from "../../ui/ui.module.css";
import { getGunInput } from "../session/gun-input";
import type { RoyaleLoop } from "../session/royale-loop";
import { ROYALE_RELOAD_KEYCAP, TIER_LABELS, WEAPON_LABELS, type RoyaleHudSnapshot } from "../session/royale-logic";
import { GunGlyph } from "./glyphs";
import styles from "./royale-hud.module.css";

/** "Epic Icicle" (the Popper everyone lands with has no rarity). */
export function gunName(gun: number, tier: number): string {
  const name = WEAPON_LABELS[gun] ?? "Gun";
  return gun === royale.PISTOL ? name : `${TIER_LABELS[tier] ?? ""} ${name}`.trim();
}

type Mag = Pick<RoyaleHudSnapshot, "mag" | "magazine" | "reserve">;

/** A quarter of the magazine or less. */
export const lowMag = ({ mag, magazine }: Mag): boolean => magazine > 0 && mag * 4 <= magazine;

/** What to say about it, if anything. */
export function ammoNote(hud: Mag & Pick<RoyaleHudSnapshot, "reload">): "Reloading" | "Reload" | "No snow left" | null {
  if (hud.reload !== null) return "Reloading";
  if (hud.mag === 0 && hud.reserve === 0) return "No snow left";
  return lowMag(hud) && hud.reserve > 0 ? "Reload" : null;
}

function Ammo({ hud }: { hud: RoyaleHudSnapshot }) {
  return (
    <span className={styles.ammo} data-low={lowMag(hud) || undefined}>
      <span className={styles.mag}>{hud.mag}</span>
      <span className={styles.reserve}>{hud.reserve}</span>
    </span>
  );
}

/** A pad's slot buttons are its d-pad: up, left, right. */
const SLOT_PAD: readonly PadAction[] = ["rush", "regroup", "defend"];

export function GunPanel({ hud }: { hud: RoyaleHudSnapshot }) {
  const family = usePadHints();
  if (hud.gun < 0) return null;
  const note = ammoNote(hud);
  return (
    <section aria-label="Guns" className={styles.guns}>
      <div className={cx(ui.panelOverlay, styles.inHand)}>
        <p className={styles.gunName}>
          {gunName(hud.gun, hud.gunTier)}
          {note ? (
            <span className={styles.ammoNote}>
              {note}
              {note === "Reload" ? (
                family ? (
                  <PadGlyph input="reload" family={family} aria-hidden className="h-5" />
                ) : (
                  <kbd aria-hidden="true" className={cx(manual.keycap, styles.key)}>
                    {ROYALE_RELOAD_KEYCAP}
                  </kbd>
                )
              ) : null}
            </span>
          ) : null}
        </p>
        <p className="m-0">
          <Ammo hud={hud} />
          <span className="sr-only"> in the gun, then what you’re carrying for it</span>
        </p>
      </div>
      <div role="group" aria-label="Switch gun" className={styles.slots}>
        {hud.weapons.map((weapon, slot) => (
          <button
            key={slot}
            type="button"
            aria-label={weapon ? `Take ${gunName(weapon.gun, weapon.tier)} in hand` : `Slot ${slot + 1} is empty`}
            aria-pressed={slot === hud.slot}
            aria-keyshortcuts={String(slot + 1)}
            disabled={!weapon}
            onClick={() => getGunInput()?.pickSlot(slot + 1)}
            className={styles.slot}
          >
            {family ? <PadGlyph input={SLOT_PAD[slot]!} family={family} aria-hidden className="h-4" /> : <span aria-hidden="true">{slot + 1}</span>}
            {weapon ? <GunGlyph gun={weapon.gun} className="h-5 w-10" /> : <span aria-hidden="true" className={styles.noGun} />}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Phones: the gun in hand and its snow. A tap takes the next gun. */
export function TouchGun({ hud, style }: { hud: RoyaleHudSnapshot; style: CSSProperties }) {
  if (hud.gun < 0) return null;
  const others = hud.weapons.some((weapon, slot) => weapon !== null && slot !== hud.slot);
  return (
    <button
      type="button"
      aria-label={`Switch gun. ${gunName(hud.gun, hud.gunTier)} in hand, ${hud.mag} left in it`}
      aria-disabled={!others || undefined}
      onPointerDown={(event) => {
        event.preventDefault();
        if (others) getGunInput()?.cycleSlot(1);
      }}
      className={cx(ui.panelOverlay, manual.touchButton, styles.touchGun)}
      style={style}
    >
      <GunGlyph gun={hud.gun} className="h-6 w-10 shrink-0" />
      <Ammo hud={hud} />
    </button>
  );
}

/* --------------------------------------------------------------- scope */

/** How far the lens sways as you bring it up (px), gone once your aim settles. */
const SWAY_PX = 26;

export function ScopeOverlay({ loop, hud, motion }: { loop: RoyaleLoop; hud: RoyaleHudSnapshot; motion: "full" | "reduce" }) {
  const lens = useRef<HTMLDivElement>(null);
  const on = hud.aiming && hud.gun === royale.SNIPER;
  useEffect(() => {
    if (!on || motion !== "full") return undefined;
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const settled = Math.min(1, loop.player.aimTicks / Math.max(1, loop.state.rules.weapons.sniper.aimSettleTicks));
      const amount = (1 - settled) ** 2 * SWAY_PX;
      if (lens.current) lens.current.style.translate = `${(Math.sin(loop.time * 2.3) * amount).toFixed(1)}px ${(Math.sin(loop.time * 3.1 + 0.7) * amount * 0.8).toFixed(1)}px`;
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [on, loop, motion]);
  if (!on) return null;
  return (
    <div aria-hidden="true" className={styles.scope}>
      <div ref={lens} className={styles.lens}>
        <svg viewBox="-100 -100 200 200" focusable="false">
          <path d="M-100 0H-7M7 0H100M0 -100V-7M0 7V100M-4 20H4M-4 40H4M-4 60H4" />
          <circle r="1.8" />
        </svg>
      </div>
    </div>
  );
}
