/**
 * The guns' controls the manual controller (game/input) doesn't have, for Royale (match v6):
 *
 *   aim in    desktop: hold the right mouse button (while the pointer is locked), or press it (aim-settings.ts); touch: the
 *             Aim button toggles it; a pad: hold the left trigger
 *   switch    desktop: the mouse wheel cycles your guns (keys 1, 2, 3 pick one: manual control's
 *             orders, royaleFrameInput); touch: the Switch button (landscape) or the vitals
 *             card's gun row cycles them
 *   reload    touch: the Reload button (desktop R and a pad's X or B are manual control's dash)
 *
 * RoyaleControls reads it once a frame (take) into your RoyaleInput (royale-logic
 * withGunControls); the touch overlay and the hotbar press it through getGunInput(). Presses
 * latch until the next take, so a tap shorter than a frame still counts. DOM-free apart from
 * attach(), which wires a canvas; tested in __tests__/gun-input.test.mts.
 *
 * Owner: Royale client.
 */
import type { royale } from "@lofi/game-core";
import { getAimSettings } from "./aim-settings";
import { cycleSlot, type GunControls } from "./royale-logic";

/** The standard pad's left trigger (manual control reads it as sprint; aimed in, the sim walks you anyway). */
const PAD_AIM_BUTTON = 6;

export class GunInput {
  /** The touch Aim toggle (the overlay draws it pressed). */
  aimToggled = false;
  /** Metres to the rival under the crosshair (the scope's range readout), or null. */
  rangeMetres: number | null = null;
  /** Where your gun points (a world facing yaw, up from level: radians), once RoyaleControls has said. */
  readonly point = { yaw: 0, pitch: 0, valid: false };
  /** A rival is under the crosshair, or aim help has it. */
  onTarget = false;
  private mouseAim = false;
  private padAim = false;
  private reload = false;
  private cycle = 0;
  private slot = 0;
  private readonly listeners = new Set<() => void>();

  /** Aimed in by any device. */
  get aiming(): boolean {
    return this.mouseAim || this.padAim || this.aimToggled;
  }

  setMouseAim(down: boolean): void {
    this.mouseAim = down;
  }

  toggleAim(): void {
    this.aimToggled = !this.aimToggled;
    this.notify();
  }

  pressReload(): void {
    this.reload = true;
  }

  /** The next gun (1) or the one before (-1). */
  cycleSlot(step: 1 | -1 = 1): void {
    this.cycle = step;
  }

  /** Take slot 1..3 in hand. */
  pickSlot(slot: number): void {
    if (slot >= 1 && slot <= 3) this.slot = slot;
  }

  /** Reads the active pad's left trigger (the controller's pad: gamepads.ts pollPads, standard layout, with the triggers' hysteresis). */
  pollPad(pad: { buttons: readonly { pressed: boolean; value?: number }[] } | null): void {
    const trigger = pad?.buttons[PAD_AIM_BUTTON];
    this.padAim = !!trigger && trigger.pressed;
  }

  /**
   * This frame's gun controls for your guns (`weapons`, `slot` in hand), and the `rise` toward the
   * rival under the crosshair; the presses clear.
   */
  take(weapons: readonly (royale.RoyaleWeapon | null)[], slot: number, rise: number | null): GunControls {
    const pick = this.slot || (this.cycle !== 0 ? cycleSlot(weapons, slot, this.cycle) : 0);
    const out: GunControls = { aim: this.aiming, reload: this.reload, slot: pick, rise };
    this.reload = false;
    this.cycle = 0;
    this.slot = 0;
    return out;
  }

  /** Lets go of everything (a menu opened, the match ended): aimed out, nothing latched. */
  releaseAll(): void {
    const toggled = this.aimToggled;
    this.mouseAim = false;
    this.padAim = false;
    this.aimToggled = false;
    this.reload = false;
    this.cycle = 0;
    this.slot = 0;
    this.rangeMetres = null;
    this.onTarget = false;
    if (toggled) this.notify();
  }

  /** The touch overlay redraws when the Aim toggle changes. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getAimToggled = (): boolean => this.aimToggled;

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  /**
   * Desktop: the right mouse button aims in and the wheel cycles your guns, while the pointer is
   * locked to `canvas` and `enabled()` says the match takes input. Returns the cleanup.
   */
  attach(canvas: HTMLElement, enabled: () => boolean): () => void {
    const locked = () => document.pointerLockElement === canvas;
    const onDown = (event: MouseEvent) => {
      if (event.button !== 2 || !locked() || !enabled()) return;
      event.preventDefault();
      if (getAimSettings().toggleAim) this.toggleAim();
      else this.mouseAim = true;
    };
    const onUp = (event: MouseEvent) => {
      if (event.button === 2) this.mouseAim = false;
    };
    const onWheel = (event: WheelEvent) => {
      if (!locked() || !enabled() || Math.abs(event.deltaY) < 1) return;
      event.preventDefault();
      this.cycleSlot(event.deltaY > 0 ? 1 : -1);
    };
    const onMenu = (event: Event) => event.preventDefault();
    const onLock = () => {
      if (!locked()) this.mouseAim = false;
    };
    canvas.addEventListener("mousedown", onDown);
    window.addEventListener("mouseup", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onMenu);
    document.addEventListener("pointerlockchange", onLock);
    return () => {
      canvas.removeEventListener("mousedown", onDown);
      window.removeEventListener("mouseup", onUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onMenu);
      document.removeEventListener("pointerlockchange", onLock);
      this.mouseAim = false;
    };
  }
}

let active: GunInput | null = null;

/** The gun input the match registered (RoyaleControls), for the HUD's buttons. */
export function getGunInput(): GunInput | null {
  return active;
}

export function setGunInput(input: GunInput | null): void {
  active = input;
}
