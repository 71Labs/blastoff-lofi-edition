"use client";

import { useEffect, useRef } from "react";
import { Icon } from "../components/Icon";
import { cx } from "../cx";
import styles from "./feel.module.css";
import { FUEL_MARKERS, setMarkerSink, type MarkerSlot } from "./edge-markers";

/** Moves under this many CSS px (or this many radians of turn) skip the style write. */
const MOVE_EPSILON = 0.5;
const TURN_EPSILON = 0.02;
/** The distance label's near edge sits this far from the disc's centre, CSS px (the disc's radius plus a gap). */
const LABEL_GAP = 24;

interface MarkerElements {
  root: HTMLElement | null;
  arrow: HTMLElement | null;
  label: HTMLElement | null;
}

/**
 * The screen-edge markers: a rocket disc pointing to your pad while you
 * carry fuel (sitting over the pad when it's in view), the distance beside it, and small
 * mint discs pointing to loose fuel near you that's out of view. The 3D scene projects them
 * every frame (battle/FeelLayer.tsx) and calls the sink registered here, which writes
 * transforms straight to these elements: no React render per frame, and no write when
 * nothing moved. Decorative: the character panel already says what you carry.
 */
export function EdgeMarkers() {
  const home = useRef<MarkerElements>({ root: null, arrow: null, label: null });
  const fuel = useRef<MarkerElements[]>(Array.from({ length: FUEL_MARKERS }, () => ({ root: null, arrow: null, label: null })));

  useEffect(() => {
    // Per marker, as last written: visible (0/1), x, y, angle, on screen (0/1). NaN forces the first write.
    const last = new Float64Array((1 + FUEL_MARKERS) * 5).fill(Number.NaN);
    let shownMetres = -1;
    const apply = (index: number, slot: MarkerSlot, parts: MarkerElements): void => {
      const { root, arrow, label } = parts;
      if (!root) return;
      const o = index * 5;
      const visible = slot.visible ? 1 : 0;
      if (last[o] !== visible) {
        last[o] = visible;
        root.style.display = visible ? "block" : "none";
      }
      if (!visible) return;
      if (!(Math.abs(slot.x - last[o + 1]!) < MOVE_EPSILON && Math.abs(slot.y - last[o + 2]!) < MOVE_EPSILON)) {
        last[o + 1] = slot.x;
        last[o + 2] = slot.y;
        root.style.transform = `translate3d(${slot.x.toFixed(1)}px, ${slot.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      }
      const onScreen = slot.onScreen ? 1 : 0;
      const turned = !(Math.abs(slot.angle - last[o + 3]!) < TURN_EPSILON);
      if (!turned && last[o + 4] === onScreen) return;
      last[o + 3] = slot.angle;
      last[o + 4] = onScreen;
      // Over a target in view the disc marks it, so no arrow; off screen the arrow points the way.
      if (arrow) {
        arrow.style.display = onScreen ? "none" : "block";
        arrow.style.transform = `rotate(${slot.angle.toFixed(3)}rad)`;
      }
      if (label) {
        // Beside the disc, never above or below it (the reticle and the callouts live there):
        // inward from a side edge, else to the right.
        const cos = Math.cos(slot.angle);
        const right = onScreen || Math.abs(cos) < 0.3 || cos < 0;
        label.style.transform = right ? `translate(${LABEL_GAP}px, -50%)` : `translate(calc(-100% - ${LABEL_GAP}px), -50%)`;
      }
    };
    return setMarkerSink((frame) => {
      apply(0, frame.home, home.current);
      const label = home.current.label;
      if (frame.home.visible && label) {
        const metres = Math.max(1, Math.round(frame.home.distance));
        if (metres !== shownMetres) {
          shownMetres = metres;
          label.textContent = `${metres} m`;
        }
      }
      for (let i = 0; i < FUEL_MARKERS; i += 1) apply(1 + i, frame.fuel[i]!, fuel.current[i]!);
    });
  }, []);

  return (
    <div aria-hidden="true" className={cx(styles.markers, "pointer-events-none absolute inset-0 overflow-hidden")}>
      {Array.from({ length: FUEL_MARKERS }, (_, i) => (
        <div
          key={i}
          ref={(element) => {
            fuel.current[i]!.root = element;
          }}
          className={cx(styles.marker, styles.fuel)}
        >
          <span className={styles.markerDisc}>
            <span
              ref={(element) => {
                fuel.current[i]!.arrow = element;
              }}
              className={styles.markerArrow}
            />
            <Icon name="fuel-cell" className="size-4" />
          </span>
        </div>
      ))}
      <div
        ref={(element) => {
          home.current.root = element;
        }}
        className={cx(styles.marker, styles.home)}
      >
        <span className={styles.markerDisc}>
          <span
            ref={(element) => {
              home.current.arrow = element;
            }}
            className={styles.markerArrow}
          />
          <Icon name="rocket" className="size-5" />
          <span
            ref={(element) => {
              home.current.label = element;
            }}
            className={styles.markerLabel}
          />
        </span>
      </div>
    </div>
  );
}
