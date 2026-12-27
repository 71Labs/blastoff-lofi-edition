/**
 * Wires a ManualController to the battle canvas and the window: keys, pointer-lock mouse
 * look and buttons, touch fingers (pointer events), focus loss. The only DOM code in
 * game/input.
 *
 * - A click on the canvas asks for the pointer lock; the click that locks never fires.
 * - Escape releases the lock (the browser does it); the HUD opens the pause menu where a
 *   pause is allowed (BattleHud listens for pointerlockchange).
 * - Keys are ignored while a dialog is open or a text field has focus. Handled keys don't
 *   scroll the page (Space, arrows) or move focus (Tab). With Ctrl or ⌘ held, the browser
 *   keeps its own shortcuts, so only the held state is tracked.
 */
import type { ManualController } from "./controller";

export interface AttachOptions {
  /** Called when the canvas gains or loses the pointer lock. */
  onPointerLock?(locked: boolean): void;
  /** Read at event time: false ignores input (a menu is open, the battle is over). Default: always on. */
  enabled?(): boolean;
}

function typingOrDialog(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (element?.closest?.("input, select, textarea, [contenteditable='true']")) return true;
  return typeof document !== "undefined" && document.querySelector("dialog[open]") !== null;
}

/** The canvas the active controller is attached to: the HUD's "Click to play" locks it. */
let lockTarget: HTMLElement | null = null;

/** Attaches the listeners; returns the detach function (which also releases the pointer lock). */
export function attachController(controller: ManualController, element: HTMLElement, options: AttachOptions = {}): () => void {
  const enabled = () => options.enabled?.() ?? true;
  lockTarget = element;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || !enabled() || typingOrDialog(event.target)) return;
    const shortcut = event.metaKey || (event.ctrlKey && !event.code.startsWith("Control"));
    const handled = controller.keyDown(event.code, event.repeat);
    if (handled && !shortcut) event.preventDefault();
  };
  const onKeyUp = (event: KeyboardEvent) => {
    // Always let go, even when disabled, so no key stays stuck down.
    if (controller.keyUp(event.code) && !event.metaKey && !event.ctrlKey && enabled() && !typingOrDialog(event.target)) event.preventDefault();
  };

  const onMouseDown = (event: MouseEvent) => {
    if (!enabled()) return;
    if (!controller.pointerLocked) {
      if (event.button === 0) requestLock(element);
      return;
    }
    if (controller.mouseButton(event.button, true)) event.preventDefault();
  };
  const onMouseUp = (event: MouseEvent) => {
    controller.mouseButton(event.button, false);
  };
  const onMouseMove = (event: MouseEvent) => {
    if (controller.pointerLocked && enabled()) controller.mouseMove(event.movementX, event.movementY);
  };

  const local = (event: PointerEvent) => {
    const rect = element.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top, width: rect.width };
  };
  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse" || !enabled()) return;
    const { x, y, width } = local(event);
    controller.touchStart(event.pointerId, x, y, width);
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      // A pointer that's already gone: its up event ends it.
    }
    event.preventDefault();
  };
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "mouse") return;
    const { x, y } = local(event);
    controller.touchMove(event.pointerId, x, y);
  };
  const onPointerUp = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") controller.touchEnd(event.pointerId);
  };

  const onLockChange = () => {
    const locked = document.pointerLockElement === element;
    if (locked === controller.pointerLocked) return;
    controller.pointerLocked = locked;
    if (!locked) controller.releaseAll();
    options.onPointerLock?.(locked);
  };
  const onBlur = () => controller.releaseAll();
  const onContextMenu = (event: Event) => event.preventDefault();

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  element.addEventListener("mousedown", onMouseDown);
  window.addEventListener("mouseup", onMouseUp);
  document.addEventListener("mousemove", onMouseMove);
  element.addEventListener("pointerdown", onPointerDown);
  element.addEventListener("pointermove", onPointerMove);
  element.addEventListener("pointerup", onPointerUp);
  element.addEventListener("pointercancel", onPointerUp);
  element.addEventListener("contextmenu", onContextMenu);
  document.addEventListener("pointerlockchange", onLockChange);

  return () => {
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
    element.removeEventListener("mousedown", onMouseDown);
    window.removeEventListener("mouseup", onMouseUp);
    document.removeEventListener("mousemove", onMouseMove);
    element.removeEventListener("pointerdown", onPointerDown);
    element.removeEventListener("pointermove", onPointerMove);
    element.removeEventListener("pointerup", onPointerUp);
    element.removeEventListener("pointercancel", onPointerUp);
    element.removeEventListener("contextmenu", onContextMenu);
    document.removeEventListener("pointerlockchange", onLockChange);
    if (document.pointerLockElement === element) document.exitPointerLock?.();
    if (lockTarget === element) lockTarget = null;
    controller.pointerLocked = false;
    controller.releaseAll();
  };
}

/**
 * Asks for the pointer lock on the attached battle canvas, from a click elsewhere (the
 * HUD's "Click to play"). Call it inside the click: browsers lock only on a user gesture.
 * False when no controller is attached.
 */
export function requestBattlePointerLock(): boolean {
  if (!lockTarget) return false;
  requestLock(lockTarget);
  return true;
}

/** Asks for the pointer lock (raw mouse movement where the browser offers it). */
function requestLock(element: HTMLElement): void {
  try {
    const request = element.requestPointerLock as (options?: { unadjustedMovement?: boolean }) => Promise<void> | void;
    const result = request.call(element, { unadjustedMovement: true });
    // Some browsers refuse unadjusted movement: lock without it. A refusal of that too (a
    // hidden or unfocused page) isn't worth an error: the next click asks again.
    if (result && typeof result.catch === "function") {
      result.catch(() => {
        const retry = (element.requestPointerLock as () => Promise<void> | void).call(element);
        if (retry && typeof retry.catch === "function") retry.catch(() => {});
      });
    }
  } catch {
    // No pointer lock (an embedded frame, an old browser): the keys still move and the view stays put.
  }
}

/** Releases the pointer lock if any element holds it (the pause menu needs the cursor). */
export function releasePointerLock(): void {
  if (typeof document !== "undefined" && document.pointerLockElement) document.exitPointerLock?.();
}
