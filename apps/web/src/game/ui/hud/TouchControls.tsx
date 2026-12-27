"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { getManualController, type TouchButton } from "../../input";
import { useGameStore } from "../../session";
import { Icon } from "../components/Icon";
import { cx } from "../cx";
import ui from "../ui.module.css";
import styles from "./manual.module.css";
import { ARC_GAP, FIRE_SIZE, TOUCH_ARC, knobOffset, rechargeProgress, thumbArc } from "./manual-model";
import { DashGlyph } from "./ManualPanel";
import { RechargeRing } from "./Reticle";

const ARC = thumbArc(FIRE_SIZE, ARC_GAP, TOUCH_ARC);
const KNOB_SIZE = 52;

/**
 * The phone twin-stick overlay (touch only). Left: the floating stick, drawn where the
 * thumb landed (the canvas takes the finger: game/input's controller), its knob following
 * the thumb; pulled past the rim it lights up and sprints. Before a thumb lands, a faint
 * stick shows where it goes. Right: Fire (hold to keep firing as it recharges; dragging on
 * it also aims), with Jump, Dash and Switch on an arc around it. The empty rest of the
 * right side is the look drag. Only the buttons take touches: everything else passes
 * through to the canvas.
 *
 * Stick, useHoldButton and OverlayButton are shared with the island's overlay
 * (hud/TouchControls.tsx).
 */
export function TouchControls() {
  return (
    <div className="pointer-events-none absolute inset-0">
      <Stick />
      <div
        className="absolute right-[max(1.5rem,env(safe-area-inset-right))] bottom-[max(1.25rem,env(safe-area-inset-bottom))]"
        style={{ width: FIRE_SIZE, height: FIRE_SIZE }}
      >
        <FireButton />
        {ARC.map((spec) => (
          <ArcButton key={spec.name} name={spec.name} x={spec.x} y={spec.y} size={spec.size} />
        ))}
      </div>
    </div>
  );
}

/** The floating stick: read from the controller every animation frame, never through React state. */
export function Stick() {
  const live = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let frame = 0;
    let wasActive: boolean | null = null;
    let wasSprinting: boolean | null = null;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const stick = getManualController()?.touch.stick;
      const active = Boolean(stick?.active);
      if (active !== wasActive) {
        wasActive = active;
        if (live.current) live.current.style.display = active ? "block" : "none";
        if (ghost.current) ghost.current.style.display = active ? "none" : "block";
      }
      if (!stick || !active || !live.current || !knob.current) return;
      const radius = stick.radius;
      live.current.style.transform = `translate3d(${stick.originX - radius}px, ${stick.originY - radius}px, 0)`;
      const offset = knobOffset(stick.originX, stick.originY, stick.x, stick.y, radius);
      knob.current.style.transform = `translate3d(${offset.x}px, ${offset.y}px, 0)`;
      if (stick.sprinting !== wasSprinting) {
        wasSprinting = stick.sprinting;
        const value = String(stick.sprinting);
        live.current.dataset.sprint = value;
        knob.current.dataset.sprint = value;
        if (label.current) label.current.style.opacity = stick.sprinting ? "1" : "0";
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  const radius = getManualController()?.touch.stick.radius ?? 56;
  const size = radius * 2;
  const base = { width: size, height: size } as CSSProperties;
  // Centred in the base's padding box (inside its border).
  const knobStyle = { width: KNOB_SIZE, height: KNOB_SIZE, left: "50%", top: "50%", marginLeft: -KNOB_SIZE / 2, marginTop: -KNOB_SIZE / 2 } as CSSProperties;

  return (
    <div aria-hidden="true">
      {/* Where the thumb goes, before it lands. */}
      <div
        ref={ghost}
        className={cx(styles.stickBase, "absolute left-[max(2.5rem,calc(env(safe-area-inset-left)+1.5rem))] bottom-[max(2.5rem,calc(env(safe-area-inset-bottom)+1.5rem))] rounded-full opacity-60")}
        style={base}
      >
        <div className={cx(styles.stickKnob, "absolute grid place-items-center rounded-full text-[0.6875rem] font-bold text-text-secondary")} style={knobStyle}>
          Move
        </div>
      </div>
      <div ref={live} data-sprint="false" className={cx(styles.stickBase, "absolute top-0 left-0 rounded-full will-change-transform")} style={{ ...base, display: "none" }}>
        <span
          ref={label}
          className={cx(ui.panelOverlay, "absolute -top-8 left-1/2 -translate-x-1/2 rounded-full px-2 py-0.5 text-xs font-bold whitespace-nowrap text-accent-text")}
          style={{ opacity: 0 }}
        >
          Sprint
        </span>
        <div ref={knob} data-sprint="false" className={cx(styles.stickKnob, "absolute rounded-full will-change-transform")} style={knobStyle} />
      </div>
    </div>
  );
}

/** Hold-to-press handlers for one overlay button. Fire also aims with the same thumb (a look drag). */
export function useHoldButton(name: TouchButton, aims = false) {
  const [pressed, setPressed] = useState(false);
  const pointer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (pointer.current !== null) getManualController()?.releaseButton(name);
    },
    [name],
  );

  const release = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (pointer.current !== event.pointerId) return;
    pointer.current = null;
    const controller = getManualController();
    controller?.releaseButton(name);
    if (aims) controller?.touchEnd(event.pointerId);
    setPressed(false);
  };

  return {
    pressed,
    handlers: {
      onPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        event.preventDefault();
        if (pointer.current !== null) return;
        const controller = getManualController();
        if (!controller) return;
        pointer.current = event.pointerId;
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // A pointer that's already gone: its up event ends it.
        }
        controller.pressButton(name);
        if (aims) controller.touchStart(event.pointerId, event.clientX, event.clientY, window.innerWidth);
        setPressed(true);
      },
      onPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
        if (aims && pointer.current === event.pointerId) getManualController()?.touchMove(event.pointerId, event.clientX, event.clientY);
      },
      onPointerUp: release,
      onPointerCancel: release,
      onLostPointerCapture: release,
    },
  };
}

function FireButton() {
  const view = useGameStore(
    useShallow((state) => {
      const manual = state.hud?.manual;
      if (!manual) return null;
      return {
        progress: Math.round(rechargeProgress(manual.pulseCooldown, manual.pulseCooldownTotal) * 100) / 100,
        ready: !(manual.pulseCooldown > 0),
      };
    }),
  );
  const { pressed, handlers } = useHoldButton("fire", true);
  const progress = view?.progress ?? 1;
  return (
    <OverlayButton label="Fire" size={FIRE_SIZE} x={0} y={0} pressed={pressed} dim={!view?.ready} primary handlers={handlers}>
      <RechargeRing progress={progress} size={FIRE_SIZE + 10} stroke={3.5} />
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="size-9" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round">
        <circle cx="12" cy="12" r="6.5" />
        <path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" />
      </svg>
    </OverlayButton>
  );
}

function ArcButton({ name, x, y, size }: { name: "jump" | "dash" | "switch"; x: number; y: number; size: number }) {
  const view = useGameStore(
    useShallow((state) => {
      const manual = state.hud?.manual;
      if (!manual) return null;
      return {
        airborne: manual.airborne,
        dash: Math.round(rechargeProgress(manual.dashCooldown, manual.dashCooldownTotal) * 100) / 100,
        switchReady: !(manual.switchCooldown > 0) && !manual.airborne,
      };
    }),
  );
  const { pressed, handlers } = useHoldButton(name);
  if (!view) return null;
  const label = name === "jump" ? "Jump" : name === "dash" ? "Dash" : "Switch character";
  const dim = name === "jump" ? view.airborne : name === "dash" ? view.dash < 1 : !view.switchReady;
  return (
    <OverlayButton label={label} size={size} x={x} y={y} pressed={pressed} dim={dim} handlers={handlers}>
      {name === "dash" ? <RechargeRing progress={view.dash} size={size + 8} stroke={3} /> : null}
      {name === "jump" ? <Icon name="jump" className="size-7" /> : name === "dash" ? <DashGlyph className="size-7" /> : <SwitchGlyph />}
    </OverlayButton>
  );
}

export function OverlayButton({
  label,
  size,
  x,
  y,
  pressed,
  dim,
  primary = false,
  handlers,
  children,
}: {
  label: string;
  size: number;
  x: number;
  y: number;
  pressed: boolean;
  dim: boolean;
  primary?: boolean;
  handlers: ReturnType<typeof useHoldButton>["handlers"];
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      data-pressed={pressed}
      data-dim={dim}
      {...handlers}
      className={cx(
        ui.chunky,
        primary ? ui.btnPrimary : ui.btnSecondary,
        styles.touchButton,
        "pointer-events-auto grid place-items-center rounded-full",
      )}
      // Inline, because .chunky sets position: relative for its own layers.
      style={{ position: "absolute", width: size, height: size, left: FIRE_SIZE / 2 + x - size / 2, top: FIRE_SIZE / 2 + y - size / 2 }}
    >
      {children}
    </button>
  );
}

/** Two arrows chasing each other: switch to the next character. */
function SwitchGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="size-6" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 9.5a7.5 7.5 0 0 1 13.2-3.2M19 14.5a7.5 7.5 0 0 1-13.2 3.2" />
      <path d="M18.5 2.5v4h-4M5.5 21.5v-4h4" />
    </svg>
  );
}
