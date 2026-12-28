"use client";
/**
 * The phone's controls. Left thumb: the stick (pull past its rim to sprint; at the wheel it drives).
 * Right thumb: Fire (hold it, and drag on it to aim), Jump, Aim and Reload, the gun in hand (tap for
 * the next one) and whatever abilities you hold; dragging anywhere else on the right looks round.
 * "Get in" and "Take" only appear beside a car or a gun, and at the wheel Fire becomes "Get out".
 * Where each one sits: gun-layout.ts.
 */
import { royale } from "@lofi/game-core";
import { useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { Icon } from "../../ui/components/Icon";
import { cx } from "../../ui/cx";
import { OverlayButton, Stick, useHoldButton } from "../../ui/hud/TouchControls";
import { FIRE_SIZE } from "../../ui/hud/manual-model";
import manual from "../../ui/hud/manual.module.css";
import { RechargeRing } from "../../ui/hud/Reticle";
import ui from "../../ui/ui.module.css";
import type { GunInput } from "../session/gun-input";
import type { RoyaleHudSnapshot } from "../session/royale-logic";
import { AbilityButton, heldAbilities } from "./Abilities";
import { TouchGun } from "./GunHud";
import { TOUCH_LAYOUT, type Box } from "./gun-layout";
import { AimGlyph, CarGlyph, FireGlyph, GunGlyph, ReloadGlyph } from "./glyphs";
import styles from "./royale-hud.module.css";

const place = (box: Box): CSSProperties => ({ position: "absolute", width: box.width, height: box.height, left: FIRE_SIZE / 2 + box.x - box.width / 2, top: FIRE_SIZE / 2 + box.y - box.height / 2 });

export function RoyaleTouchControls({ hud, gun }: { hud: RoyaleHudSnapshot; gun: GunInput }) {
  const layout = TOUCH_LAYOUT[usePortrait() ? "portrait" : "landscape"];
  const ground = hud.stage === "ground";
  const driving = hud.vehicle >= 0;
  const armed = ground && !driving && !hud.swimming && !hud.climbing && hud.gun >= 0;
  // They'd cover the scope.
  const scoped = hud.aiming && hud.gun === royale.SNIPER;
  const reloading = hud.reload !== null;
  return (
    <div className="pointer-events-none absolute inset-0">
      <Stick />
      <div className={styles.thumb} style={{ width: FIRE_SIZE, height: FIRE_SIZE }}>
        {driving ? (
          <UseButton label="Get out" box={{ x: 0, y: 0, width: FIRE_SIZE, height: FIRE_SIZE }} primary>
            <CarGlyph className="h-6 w-9" />
          </UseButton>
        ) : (
          <>
            <FireButton ready={armed && !hud.frozen && !reloading && hud.mag > 0} progress={hud.reload ?? hud.fireReady} />
            <JumpButton box={layout.jump} dim={!ground || hud.frozen || hud.swimming} />
            <AimButton gun={gun} box={layout.aim} dim={!armed} />
            <PressButton label="Reload" box={layout.reload} dim={!armed || reloading || hud.mag >= hud.magazine || hud.reserve === 0} onPress={() => gun.pressReload()}>
              <ReloadGlyph className="size-6" />
            </PressButton>
            {ground ? <TouchGun hud={hud} style={place(layout.gun)} /> : null}
            {ground && hud.canEnter >= 0 ? (
              <UseButton label="Get in" box={layout.use}>
                <CarGlyph className="h-5 w-7" />
              </UseButton>
            ) : ground && hud.swap ? (
              <UseButton label="Take" box={layout.use}>
                <GunGlyph gun={hud.swap.gun} className="h-5 w-9" />
              </UseButton>
            ) : null}
            {ground && !scoped ? heldAbilities(hud).map((kind, i) => <AbilityButton key={kind} kind={kind} hud={hud} touch style={place(layout.abilities[i]!)} />) : null}
          </>
        )}
      </div>
    </div>
  );
}

function FireButton({ ready, progress }: { ready: boolean; progress: number }) {
  const { pressed, handlers } = useHoldButton("fire", true);
  return (
    <OverlayButton label="Fire" size={FIRE_SIZE} x={0} y={0} pressed={pressed} dim={!ready} primary handlers={handlers}>
      {progress < 1 ? <RechargeRing progress={progress} size={FIRE_SIZE + 10} stroke={4} /> : null}
      <FireGlyph className="size-10" />
    </OverlayButton>
  );
}

function JumpButton({ box, dim }: { box: Box; dim: boolean }) {
  const { pressed, handlers } = useHoldButton("jump");
  return (
    <OverlayButton label="Jump" size={box.width} x={box.x} y={box.y} pressed={pressed} dim={dim} handlers={handlers}>
      <Icon name="jump" className="size-7" />
    </OverlayButton>
  );
}

/** Get in, get out, take. A press counts once. */
function UseButton({ label, box, primary = false, children }: { label: string; box: Box; primary?: boolean; children: ReactNode }) {
  const { pressed, handlers } = useHoldButton("switch");
  return (
    <OverlayButton label={label} size={box.width} x={box.x} y={box.y} pressed={pressed} dim={false} primary={primary} handlers={handlers}>
      <span aria-hidden="true" className={styles.useLabel}>
        {children}
        {label}
      </span>
    </OverlayButton>
  );
}

/** Acts as the finger lands, not when it lifts. */
function PressButton({ label, box, dim, on, onPress, children }: { label: string; box: Box; dim: boolean; on?: boolean; onPress(): void; children: ReactNode }) {
  const [down, setDown] = useState(false);
  const up = () => setDown(false);
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      aria-disabled={dim || undefined}
      data-pressed={down}
      data-dim={dim}
      onPointerDown={(event) => {
        event.preventDefault();
        setDown(true);
        if (!dim) onPress();
      }}
      onPointerUp={up}
      onPointerCancel={up}
      onPointerLeave={up}
      className={cx(ui.chunky, ui.btnSecondary, manual.touchButton, "pointer-events-auto grid place-items-center rounded-full")}
      style={place(box)}
    >
      {children}
    </button>
  );
}

/** On until you tap it again: that thumb is busy firing. */
function AimButton({ gun, box, dim }: { gun: GunInput; box: Box; dim: boolean }) {
  const on = useSyncExternalStore(gun.subscribe, gun.getAimToggled, () => false);
  return (
    <PressButton label="Aim" box={box} dim={dim} on={on} onPress={() => gun.toggleAim()}>
      <AimGlyph className="size-8" />
    </PressButton>
  );
}

function usePortrait(): boolean {
  const [portrait, setPortrait] = useState(() => window.matchMedia("(orientation: portrait)").matches);
  useEffect(() => {
    const query = window.matchMedia("(orientation: portrait)");
    const update = () => setPortrait(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return portrait;
}
