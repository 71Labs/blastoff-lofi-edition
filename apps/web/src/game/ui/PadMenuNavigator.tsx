"use client";
/**
 * Menus with a pad, app-wide (mounted once, in the root layout). While a pad is what the player
 * uses and the game isn't reading it (no mode claims it: input/pad-gameplay.ts; or a modal
 * dialog is open over the game: the pause menu, a sheet, the beacon), the pad drives the page:
 *
 *   d-pad / left stick   focus moves to the nearest control that way (input/pad-nav.ts
 *                        pickInDirection), once, then again after 400 ms held, then every 120 ms;
 *                        a range slider steps left and right instead; nothing that way scrolls
 *   Cross (0)            presses the focused control (a text field just takes focus)
 *   Circle (1)           closes the top dialog (as Escape does: it may refuse), else Escape to
 *                        an overlay, else Back on a page that isn't a root (input/pad-nav backStep)
 *   L1 / R1 (4, 5)       the tab before or after in the tab row in play ([role=tablist] or
 *                        [data-pad-tabs])
 *   right stick          scrolls what the focus sits in
 *
 * Focus stays inside the top modal dialog. With nothing focused (a screen just changed), the
 * primary action takes it: [data-pad-default], else [data-autofocus], else the first control in
 * reading order. While it drives, <html data-pad-nav> gives the focus a strong ring
 * (globals.css). A frame or a web component holding focus is left alone.
 */
import { useEffect } from "react";
import {
  RepeatClock,
  backStep,
  getInputDevice,
  onPadChange,
  padClaimedByGame,
  padCount,
  padDirection,
  pickInDirection,
  pollPads,
  readingFirst,
  stepTab,
  watchInputDevice,
  watchPads,
  type NavDirection,
} from "../input";

const FOCUSABLE = 'button, a[href], [role="tab"], [role="option"], input:not([type="hidden"]), select, textarea, summary, [tabindex="0"]';
/** Focus gone this long (ms, a screen changing) puts it on the primary action. */
const REFOCUS_MS = 150;
/** The right stick at full tilt scrolls this many px a frame. */
const SCROLL_SPEED = 22;

const BUTTON_CROSS = 0;
const BUTTON_CIRCLE = 1;
const BUTTON_L1 = 4;
const BUTTON_R1 = 5;

function isScrollable(el: Element, horizontal: boolean): boolean {
  const style = getComputedStyle(el);
  const overflow = horizontal ? style.overflowX : style.overflowY;
  if (overflow !== "auto" && overflow !== "scroll") return false;
  return horizontal ? el.scrollWidth > el.clientWidth + 1 : el.scrollHeight > el.clientHeight + 1;
}

function scrollParent(el: Element | null, horizontal: boolean): Element | null {
  for (let at = el?.parentElement ?? null; at; at = at.parentElement) {
    if (at === document.body || at === document.documentElement) break;
    if (isScrollable(at, horizontal)) return at;
  }
  const page = document.scrollingElement;
  if (page && (horizontal ? page.scrollWidth > page.clientWidth + 1 : page.scrollHeight > page.clientHeight + 1)) return page;
  return null;
}

/** A checkbox or radio is often hidden (1 px, or see-through) and drawn by its label: the label is what shows. */
function visualOf(el: HTMLElement): HTMLElement {
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) return el.labels?.[0] ?? el.closest("label") ?? el;
  return el;
}

/** Where a control is on screen: its own box, or for a visually hidden input its label's. */
function navRect(el: HTMLElement): DOMRect {
  const own = el.getBoundingClientRect();
  const visual = visualOf(el);
  if (visual === el || (own.width >= 8 && own.height >= 8 && getComputedStyle(el).opacity !== "0")) return own;
  return visual.getBoundingClientRect();
}

/** A control the pad can land on: shown, enabled, not behind inert or aria-hidden, on screen or scrollable to. */
function navigable(el: Element): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  if (el.tabIndex < 0 && !el.matches('[role="tab"], [role="option"]')) return false;
  if (el.closest("[inert], [aria-hidden='true'], [hidden]")) return false;
  const visual = visualOf(el);
  if (typeof el.checkVisibility === "function" && (!el.checkVisibility() || !visual.checkVisibility({ visibilityProperty: true, opacityProperty: true }))) return false;
  const rect = navRect(el);
  if (rect.width < 2 || rect.height < 2) return false;
  if (getComputedStyle(visual).pointerEvents === "none") return false;
  const onScreen = rect.right > 0 && rect.bottom > 0 && rect.left < window.innerWidth && rect.top < window.innerHeight;
  return onScreen || scrollParent(el, rect.right <= 0 || rect.left >= window.innerWidth) !== null;
}

/** The modal dialog on top (holding focus, else the last opened in the page), or null. */
function topModal(): HTMLDialogElement | null {
  const open = [...document.querySelectorAll("dialog[open]")].filter((d): d is HTMLDialogElement => d instanceof HTMLDialogElement && d.matches(":modal"));
  if (open.length === 0) return null;
  const active = document.activeElement;
  return open.find((d) => active !== null && d.contains(active)) ?? open[open.length - 1]!;
}

/** Focus sits in a frame or a web component's shadow tree: hands off. */
function foreignFocus(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLIFrameElement || (active instanceof HTMLElement && active.shadowRoot !== null);
}

function candidates(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll(FOCUSABLE)].filter(navigable);
}

function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

function focusOn(el: HTMLElement): void {
  el.focus({ preventScroll: true });
  // A visually hidden input scrolls its label into view.
  visualOf(el).scrollIntoView({ block: "nearest", inline: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
}

/** The primary action in `root`: [data-pad-default], else [data-autofocus], else the first control. */
function focusDefault(root: ParentNode): HTMLElement | null {
  for (const selector of ["[data-pad-default]", "[data-autofocus], [autofocus]"]) {
    const found = [...root.querySelectorAll(selector)].find(navigable);
    if (found) {
      focusOn(found);
      return found;
    }
  }
  const all = candidates(root);
  const first = all[readingFirst(all.map(navRect))];
  if (first) focusOn(first);
  return first ?? null;
}

function move(from: HTMLElement, direction: NavDirection, root: ParentNode): void {
  if (from instanceof HTMLInputElement && from.type === "range" && (direction === "left" || direction === "right")) {
    if (direction === "right") from.stepUp();
    else from.stepDown();
    from.dispatchEvent(new Event("input", { bubbles: true }));
    from.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }
  const others = candidates(root).filter((el) => el !== from && !from.contains(el));
  const pick = pickInDirection(navRect(from), others.map(navRect), direction);
  if (pick >= 0) {
    focusOn(others[pick]!);
    return;
  }
  // Nothing that way: scroll what the focus sits in, so long text still reads.
  const horizontal = direction === "left" || direction === "right";
  const scroller = scrollParent(from, horizontal);
  if (!scroller) return;
  const amount = (horizontal ? scroller.clientWidth : scroller.clientHeight) * 0.4 * (direction === "down" || direction === "right" ? 1 : -1);
  scroller.scrollBy({ [horizontal ? "left" : "top"]: amount, behavior: reducedMotion() ? "auto" : "smooth" });
}

function activate(el: HTMLElement): void {
  if (el instanceof HTMLInputElement) {
    if (["checkbox", "radio", "button", "submit", "reset", "color", "file"].includes(el.type)) el.click();
    else el.focus();
    return;
  }
  if (el instanceof HTMLSelectElement) {
    try {
      el.showPicker();
    } catch {
      // No picker from a script here: the focus stays on it.
    }
    return;
  }
  if (el instanceof HTMLTextAreaElement) return;
  el.click();
}

/** Asks a dialog to close as Escape does (its cancel may refuse: a card only its button closes). */
function requestClose(dialog: HTMLDialogElement): void {
  const cancel = new Event("cancel", { cancelable: true });
  dialog.dispatchEvent(cancel);
  if (!cancel.defaultPrevented && dialog.open) dialog.close();
}

function sendEscape(): void {
  const target = document.activeElement ?? document.body;
  for (const type of ["keydown", "keyup"] as const) target.dispatchEvent(new KeyboardEvent(type, { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
}

function goBack(root: HTMLDialogElement | null): void {
  const step = backStep({
    modalDialog: root !== null,
    overlay: document.querySelector('[role="dialog"][aria-modal="true"]:not(dialog)') !== null,
    pathname: window.location.pathname,
    search: window.location.search,
  });
  if (step === "close-dialog" && root) requestClose(root);
  else if (step === "escape") sendEscape();
  else if (step === "history") {
    if (window.history.length > 1) window.history.back();
    else window.location.assign("/play");
  }
}

const isOn = (el: Element) => ["aria-selected", "aria-current", "aria-pressed", "aria-checked"].some((attr) => {
  const value = el.getAttribute(attr);
  return value !== null && value !== "false";
});

function pageTabs(focused: HTMLElement | null, root: ParentNode, step: -1 | 1): void {
  const visibleIn = (selector: string) => [...root.querySelectorAll(selector)].find((list) => list instanceof HTMLElement && list.checkVisibility?.() !== false && !list.closest("[inert]"));
  const list = focused?.closest('[role="tablist"], [data-pad-tabs]') ?? visibleIn('[role="tablist"]') ?? visibleIn("[data-pad-tabs]");
  if (!list) return;
  const tabs = [...list.querySelectorAll(list.matches('[role="tablist"]') ? '[role="tab"]' : 'button, a[href], [role="tab"]')].filter(navigable);
  if (tabs.length === 0) return;
  let current = tabs.findIndex(isOn);
  if (current < 0 && focused) current = tabs.indexOf(focused);
  const next = tabs[stepTab(tabs.length, current, step)];
  if (!next) return;
  focusOn(next);
  next.click();
}

function scrollBy(focused: HTMLElement | null, x: number, y: number): void {
  if (Math.abs(y) > 0.2) scrollParent(focused, false)?.scrollBy({ top: y * SCROLL_SPEED });
  if (Math.abs(x) > 0.2) scrollParent(focused, true)?.scrollBy({ left: x * SCROLL_SPEED });
}

export function PadMenuNavigator() {
  useEffect(() => {
    const offPads = watchPads();
    const offDevice = watchInputDevice();
    const html = document.documentElement;
    const held: boolean[] = [];
    const clock = new RepeatClock();
    let frame = 0;
    let lostSince = -1;
    let driving = false;
    const setDriving = (on: boolean) => {
      if (on === driving) return;
      driving = on;
      html.toggleAttribute("data-pad-nav", on);
    };
    const tick = (now: number) => {
      frame = 0;
      const pad = pollPads(now);
      const presses: number[] = [];
      if (pad) {
        pad.buttons.forEach((button, i) => {
          if (button.pressed && !held[i]) presses.push(i);
          held[i] = button.pressed;
        });
      } else held.length = 0;
      const modal = topModal();
      const menu = pad !== null && getInputDevice().device === "gamepad" && (!padClaimedByGame() || modal !== null) && !foreignFocus();
      if (!menu) {
        setDriving(false);
        clock.reset();
        lostSince = -1;
      } else {
        setDriving(true);
        step(pad, presses, modal, now);
      }
      // (A pad connecting during the read may have scheduled the next frame already.)
      if (frame === 0 && padCount() > 0) frame = requestAnimationFrame(tick);
    };
    const step = (pad: NonNullable<ReturnType<typeof pollPads>>, presses: readonly number[], modal: HTMLDialogElement | null, now: number) => {
      const root: ParentNode = modal ?? document.body;
      const active = document.activeElement;
      const direction = clock.update(padDirection(pad.buttons, pad.left), now);
      let focused = active instanceof HTMLElement && active !== document.body && root.contains(active) && active.matches(FOCUSABLE) && navigable(active) ? active : null;
      if (!focused) {
        if (lostSince < 0) lostSince = now;
        // A press or a push with nothing focused shows where you are first; so does a pause.
        if (presses.length > 0 || direction !== null || now - lostSince >= REFOCUS_MS) {
          lostSince = -1;
          focusDefault(root);
        }
        return;
      }
      lostSince = -1;
      if (direction) move(focused, direction, root);
      for (const button of presses) {
        if (button === BUTTON_CROSS) activate(focused);
        else if (button === BUTTON_CIRCLE) goBack(modal);
        else if (button === BUTTON_L1 || button === BUTTON_R1) pageTabs(focused, root, button === BUTTON_L1 ? -1 : 1);
        // A press may have moved the focus (a tab, a dialog closing): read it again.
        const now2 = document.activeElement;
        focused = now2 instanceof HTMLElement && navigable(now2) ? now2 : focused;
      }
      scrollBy(focused, pad.right.x, pad.right.y);
    };
    const start = () => {
      if (frame === 0 && padCount() > 0) frame = requestAnimationFrame(tick);
    };
    const offChange = onPadChange(start);
    start();
    return () => {
      offChange();
      offPads();
      offDevice();
      if (frame !== 0) cancelAnimationFrame(frame);
      html.removeAttribute("data-pad-nav");
    };
  }, []);
  return null;
}
