/**
 * Menu navigation with a pad, the pure half (PadMenuNavigator in ui/ is the DOM half):
 *
 * - pickInDirection(): which on-screen control the d-pad or the left stick moves focus to, from
 *   their rectangles: the nearest one whose centre lies that way, a control in line with the
 *   focused one (overlapping it across the move) before one off to the side.
 * - padDirection(): the d-pad, else the left stick past half tilt (its larger axis).
 * - RepeatClock: a held direction steps at once, again after 400 ms, then every 120 ms.
 * - backStep(): what Circle does: close the top dialog, else Back on a page that isn't a root.
 * - stepTab(): L1 / R1 through a row of tabs (wrapping).
 *
 * No DOM: rectangles and plain values in, decisions out.
 */

export type NavDirection = "up" | "down" | "left" | "right";

export interface NavRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A centre this close (px) counts as level: neither way. */
const LEVEL = 1;
/** How much a sideways offset costs against distance along the move. */
const OFF_AXIS_WEIGHT = 2;

/** The gap between two intervals (0 when they overlap). */
function intervalGap(a0: number, a1: number, b0: number, b1: number): number {
  if (b1 < a0) return a0 - b1;
  if (b0 > a1) return b0 - a1;
  return 0;
}

/**
 * The candidate focus moves to going `direction` from `from` (index into `candidates`), or −1
 * when none lies that way. A candidate counts when its centre is past the focused one's edge
 * that way (so a tall button beside a row isn't "above" it). Its cost is the gap along the move
 * (edge to edge, 0 when they overlap) plus twice the gap across it (0 when they overlap across:
 * in the same row or column), then a little for the distance between centres across, so the
 * one most in line wins a tie.
 */
export function pickInDirection(from: NavRect, candidates: readonly NavRect[], direction: NavDirection): number {
  const fcx = (from.left + from.right) / 2;
  const fcy = (from.top + from.bottom) / 2;
  const horizontal = direction === "left" || direction === "right";
  const sign = direction === "right" || direction === "down" ? 1 : -1;
  let best = -1;
  let bestCost = Number.POSITIVE_INFINITY;
  for (let i = 0; i < candidates.length; i += 1) {
    const c = candidates[i]!;
    if (c.right - c.left <= 0 && c.bottom - c.top <= 0) continue;
    const ccx = (c.left + c.right) / 2;
    const ccy = (c.top + c.bottom) / 2;
    const along = horizontal ? (ccx - fcx) * sign : (ccy - fcy) * sign;
    const edge = horizontal ? (sign > 0 ? from.right : from.left) : sign > 0 ? from.bottom : from.top;
    const past = ((horizontal ? ccx : ccy) - edge) * sign;
    if (along <= LEVEL || past < -LEVEL) continue;
    const gapAlong = horizontal ? intervalGap(from.left, from.right, c.left, c.right) : intervalGap(from.top, from.bottom, c.top, c.bottom);
    const gapAcross = horizontal ? intervalGap(from.top, from.bottom, c.top, c.bottom) : intervalGap(from.left, from.right, c.left, c.right);
    const centreAcross = Math.abs(horizontal ? ccy - fcy : ccx - fcx);
    const cost = gapAlong + gapAcross * OFF_AXIS_WEIGHT + centreAcross * 0.05 + along * 0.001;
    if (cost < bestCost) {
      bestCost = cost;
      best = i;
    }
  }
  return best;
}

/** The first rectangle in reading order (top to bottom, then left to right; rows within 8 px). */
export function readingFirst(rects: readonly NavRect[]): number {
  let best = -1;
  for (let i = 0; i < rects.length; i += 1) {
    const r = rects[i]!;
    if (best < 0) {
      best = i;
      continue;
    }
    const b = rects[best]!;
    if (r.top < b.top - 8 || (Math.abs(r.top - b.top) <= 8 && r.left < b.left)) best = i;
  }
  return best;
}

/** The stick past this (after the dead zone) is a direction. */
const NAV_STICK = 0.5;

/** The direction a pad points this frame: the d-pad (standard 12-15), else the left stick (+y down). */
export function padDirection(buttons: readonly { pressed: boolean }[], left: { x: number; y: number }): NavDirection | null {
  if (buttons[12]?.pressed) return "up";
  if (buttons[13]?.pressed) return "down";
  if (buttons[14]?.pressed) return "left";
  if (buttons[15]?.pressed) return "right";
  const ax = Math.abs(left.x);
  const ay = Math.abs(left.y);
  if (Math.max(ax, ay) < NAV_STICK) return null;
  if (ax > ay) return left.x > 0 ? "right" : "left";
  return left.y > 0 ? "down" : "up";
}

const REPEAT_FIRST_MS = 400;
const REPEAT_EVERY_MS = 120;

/** A held direction: a step at once, again after REPEAT_FIRST_MS, then every REPEAT_EVERY_MS. */
export class RepeatClock {
  private held: NavDirection | null = null;
  private next = 0;

  constructor(
    private readonly first = REPEAT_FIRST_MS,
    private readonly every = REPEAT_EVERY_MS,
  ) {}

  /** The direction to step this frame (null: none), given what's held at `now` (ms). */
  update(direction: NavDirection | null, now: number): NavDirection | null {
    if (direction === null) {
      this.held = null;
      return null;
    }
    if (direction !== this.held) {
      this.held = direction;
      this.next = now + this.first;
      return direction;
    }
    if (now >= this.next) {
      // Catch up from a stalled frame without firing a burst.
      this.next = Math.max(this.next + this.every, now + this.every / 2);
      return direction;
    }
    return null;
  }

  reset(): void {
    this.held = null;
  }
}

export type BackStep = "close-dialog" | "escape" | "history" | "none";

/**
 * What Circle does: close the top modal dialog (a sheet, the pause menu); else send Escape to
 * an overlay that isn't a native dialog; else Back, on a page that isn't a root ("/", or
 * "/play" with nothing in its query).
 */
export function backStep(state: { modalDialog: boolean; overlay: boolean; pathname: string; search: string }): BackStep {
  if (state.modalDialog) return "close-dialog";
  if (state.overlay) return "escape";
  const path = state.pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return "none";
  if (path === "/play" && (state.search === "" || state.search === "?")) return "none";
  return "history";
}

/** L1 (−1) / R1 (+1) from tab `current` of `count`, wrapping (current −1: the first or last). */
export function stepTab(count: number, current: number, step: -1 | 1): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return step > 0 ? 0 : count - 1;
  return (current + step + count) % count;
}
