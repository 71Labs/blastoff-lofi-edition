"use client";
/**
 * You, bottom left (top left on phones): health and shield, and at the wheel your car's health over
 * them, since the car takes the hits meant for you.
 */
import type { CSSProperties, ReactNode } from "react";
import { Icon } from "../../ui/components/Icon";
import { cx } from "../../ui/cx";
import ui from "../../ui/ui.module.css";
import { VEHICLE_KIND_LABEL, type RoyaleHudSnapshot } from "../session/royale-logic";
import { CarGlyph, ShieldGlyph } from "./glyphs";
import styles from "./royale-hud.module.css";

/** Health at or under this is low: its number says so, and the screen's edge warms. */
export const LOW_HEALTH = 30;
/** Under this share of its health a car smokes. */
const CAR_LOW = 0.4;

function Meter({ kind, label, value, max, low = false, icon }: { kind: "health" | "shield" | "car"; label: string; value: number; max: number; low?: boolean; icon: ReactNode }) {
  const share = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={Math.max(1, max)} aria-valuenow={value} aria-valuetext={`${value}${low ? ", low" : ""}`} className={styles.meter} data-kind={kind} data-low={low || undefined}>
      {icon}
      <span className={styles.bar}>
        <span className={styles.barFill} style={{ "--share": share } as CSSProperties} />
      </span>
      <span className={styles.meterValue}>{value}</span>
    </div>
  );
}

export function Vitals({ hud, className }: { hud: RoyaleHudSnapshot; className?: string }) {
  return (
    <section aria-label="You" className={cx(ui.panelOverlay, styles.vitals, className)}>
      {hud.vehicle >= 0 ? (
        <Meter
          kind="car"
          label={`${hud.carKind ? VEHICLE_KIND_LABEL[hud.carKind] : "Car"} health`}
          value={hud.carHealth}
          max={hud.carMaxHealth}
          low={hud.carHealth < hud.carMaxHealth * CAR_LOW}
          icon={<CarGlyph className="h-4 w-5" />}
        />
      ) : null}
      <Meter kind="health" label="Health" value={hud.health} max={hud.maxHealth} low={hud.health <= LOW_HEALTH} icon={<Icon name="heart" />} />
      <Meter kind="shield" label="Shield" value={hud.shield} max={hud.maxShield} icon={<ShieldGlyph className="size-5 text-royale-shield" />} />
    </section>
  );
}
