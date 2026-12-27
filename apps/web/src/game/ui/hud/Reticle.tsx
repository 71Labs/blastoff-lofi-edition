"use client";

import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useBattleEvents, useGameStore } from "../../session";
import { cx } from "../cx";
import styles from "./manual.module.css";
import { isReady, rechargeProgress, ringOffset } from "./manual-model";

const RING_RADIUS = 21;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
/** How long a hit marker stays (its pop and fade play inside this when motion is on), ms; a knockdown's pop is bigger and longer. */
const MARKER_MS = 260;
const KNOCKDOWN_MARKER_MS = 340;

type MarkerKind = "hit" | "knockdown" | "blocked";

/**
 * The aim at the centre of the screen: a crosshair along the camera's aim ray, ringed by the
 * aimed pulse's recharge (fills clockwise; full and bright when ready, the lines dim while
 * it recharges), and a hit marker that pops in when your shot lands (brighter and bigger for a
 * knockdown, grey when a shield or a Deflector blocks it). Decorative: the character panel
 * says it in words.
 */
export function Reticle() {
  const view = useGameStore(
    useShallow((state) => {
      const hud = state.hud;
      const manual = hud?.manual;
      if (!hud || !manual) return null;
      return {
        visible: (hud.status === "intro" || hud.status === "live") && !hud.loading,
        // Hundredths keep the selector stable between publishes that change nothing visible.
        progress: Math.round(rechargeProgress(manual.pulseCooldown, manual.pulseCooldownTotal) * 100) / 100,
        ready: isReady(manual.pulseCooldown),
      };
    }),
  );
  const marker = useHitMarker();
  if (!view?.visible) return null;

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center">
      <svg viewBox="-32 -32 64 64" width={64} height={64} data-ready={view.ready} className={styles.reticle}>
        <circle r={RING_RADIUS} strokeWidth="2.5" className={styles.reticleTrack} />
        <circle
          r={RING_RADIUS}
          strokeWidth="2.5"
          strokeDasharray={RING_LENGTH}
          strokeDashoffset={ringOffset(view.progress, RING_LENGTH)}
          transform="rotate(-90)"
          className={styles.reticleFill}
        />
        <g strokeWidth="2" strokeLinecap="round" className={styles.reticleLines}>
          <path d="M0 -12V-6M0 6V12M-12 0H-6M6 0H12" />
          <circle r="1.25" strokeWidth="0" className="fill-current" style={{ color: "var(--reticle-line)" }} />
        </g>
        {marker ? (
          <g key={marker.id} data-kind={marker.kind} strokeWidth={marker.kind === "knockdown" ? 3 : 2.5} strokeLinecap="round" className={cx(styles.hitMarker, styles.hitPop)}>
            <path d={marker.kind === "knockdown" ? "M-15 -15L-8 -8M15 -15L8 -8M-15 15L-8 8M15 15L8 8" : "M-13 -13L-8 -8M13 -13L8 -8M-13 13L-8 8M13 13L8 8"} />
          </g>
        ) : null}
      </svg>
    </div>
  );
}

/** The latest hit by the character you drive, for MARKER_MS. */
function useHitMarker(): { id: number; kind: MarkerKind } | null {
  const [marker, setMarker] = useState<{ id: number; kind: MarkerKind } | null>(null);
  const timer = useRef<number | null>(null);
  const nextId = useRef(0);

  useBattleEvents((event) => {
    if (event.kind !== "hit" && event.kind !== "knockdown" && event.kind !== "shield") return;
    const hud = useGameStore.getState().hud;
    const manual = hud?.manual;
    const by = event.by;
    if (!hud || !manual || !by || by.team !== hud.playerTeam || by.slot !== manual.slot) return;
    const kind: MarkerKind = event.kind === "hit" ? "hit" : event.kind === "knockdown" ? "knockdown" : "blocked";
    nextId.current += 1;
    setMarker({ id: nextId.current, kind });
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMarker(null), kind === "knockdown" ? KNOCKDOWN_MARKER_MS : MARKER_MS);
  });

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  return marker;
}

/** A small recharge ring for the HUD's buttons and panel (dash, the Fire button). Decorative. */
export function RechargeRing({ progress, size, stroke = 3, className }: { progress: number; size: number; stroke?: number; className?: string }) {
  const radius = size / 2 - stroke / 2 - 1;
  const length = 2 * Math.PI * radius;
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className={cx("pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-90", className)}
    >
      {progress < 1 ? (
        <>
          <circle cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} className={styles.ringTrack} />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            strokeWidth={stroke}
            strokeDasharray={length}
            strokeDashoffset={ringOffset(progress, length)}
            className={styles.ringFill}
          />
        </>
      ) : null}
    </svg>
  );
}
