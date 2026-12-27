/**
 * The first battle's tips: move, pick up, bank, fire, abilities, once per device. Each tip
 * ends when you do the thing (or after a while, so nobody gets stuck), and the whole set can
 * be skipped. Pure apart from the guarded localStorage helpers.
 */
import type { BattleEvent, SlotIndex, TeamId } from "../../contracts";
import type { PadAction } from "../../input";

export type TipId = "move" | "pickup" | "bank" | "fire" | "abilities";

/** A tip's words with a pad: text and the buttons drawn inline ({ pad: "fire" }: the R2 glyph). */
export type PadText = readonly (string | { pad: PadAction })[];

export interface Tip {
  id: TipId;
  /** What to do, for a phone (touch) and for mouse and keys. */
  title: { touch: string; desktop: string };
  line: { touch: string; desktop: string };
  /** With a pad (desktop's words where it has none). */
  pad?: { title: PadText; line: PadText };
  /** The tip moves on by itself after this long, ms, if you haven't done it. */
  timeoutMs: number;
}

export const TIPS: readonly Tip[] = [
  {
    id: "move",
    title: { touch: "Drag on the left to move", desktop: "Move with W A S D" },
    line: { touch: "Pull past the ring to sprint", desktop: "Hold Shift to sprint" },
    pad: { title: ["Move with ", { pad: "move" }], line: ["Hold ", { pad: "sprint" }, " to sprint"] },
    timeoutMs: 9000,
  },
  {
    id: "pickup",
    title: { touch: "Grab the glowing fuel", desktop: "Grab the glowing fuel" },
    line: { touch: "Run over a cell to pick it up", desktop: "Run over a cell to pick it up" },
    timeoutMs: 15000,
  },
  {
    id: "bank",
    title: { touch: "Bank it at your rocket", desktop: "Bank it at your rocket" },
    line: { touch: "Follow the blue arrow home", desktop: "Follow the blue arrow home" },
    timeoutMs: 18000,
  },
  {
    id: "fire",
    title: { touch: "Tap Fire to pulse rivals", desktop: "Click to pulse rivals" },
    pad: { title: ["Press ", { pad: "fire" }, " to pulse rivals"], line: ["A hit knocks their fuel loose"] },
    line: { touch: "A hit knocks their fuel loose", desktop: "A hit knocks their fuel loose" },
    timeoutMs: 12000,
  },
  {
    id: "abilities",
    title: { touch: "Try an ability", desktop: "Try an ability: F, E or Q" },
    line: { touch: "Fly, Magnet or Freeze", desktop: "Fly, Magnet or Freeze, a few uses each" },
    pad: { title: ["Try an ability: ", { pad: "fly" }, " ", { pad: "magnet" }, " or ", { pad: "freeze" }], line: ["Fly, Magnet or Freeze, a few uses each"] },
    timeoutMs: 10000,
  },
];

/** Metres you need to move from where the move tip appeared for it to count. */
export const MOVE_TIP_METRES = 4;
/** The tips start this long after Go, ms, once the banner has cleared. */
export const TIPS_START_MS = 1200;
/** A short beat between one tip and the next, ms. */
export const TIP_GAP_MS = 450;

/** True when `event` is you doing what `tip` asks (the move tip is judged by distance instead). */
export function tipDone(tip: TipId, event: BattleEvent, you: { team: TeamId; slot: SlotIndex }): boolean {
  const mine = (team: TeamId, slot: SlotIndex) => team === you.team && slot === you.slot;
  switch (tip) {
    case "pickup":
      return (event.kind === "pickup" || event.kind === "steal") && mine(event.team, event.slot);
    case "bank":
      return event.kind === "deposit" && mine(event.team, event.slot);
    case "fire":
      return event.kind === "shot" && mine(event.team, event.slot);
    case "abilities":
      return event.kind === "ability" && mine(event.team, event.slot);
    default:
      return false;
  }
}

/* ------------------------------------------------------------------ storage */

/** localStorage key: set once the first battle's tips have run (or were skipped). */
export const TIPS_SEEN_KEY = "lofi.tips.v1";

type TipStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): TipStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Set when the tips ran in this page load, for a device whose storage is blocked. */
let seenThisSession = false;

/**
 * Whether this device has had the tips. With storage blocked (private mode) they still run
 * once per page load: a new player matters more than a repeat.
 */
export function tipsSeen(storage: TipStorage | null = defaultStorage()): boolean {
  if (seenThisSession) return true;
  try {
    return storage?.getItem(TIPS_SEEN_KEY) != null;
  } catch {
    return false;
  }
}

export function markTipsSeen(storage: TipStorage | null = defaultStorage()): void {
  seenThisSession = true;
  try {
    storage?.setItem(TIPS_SEEN_KEY, new Date().toISOString());
  } catch {
    // Private mode or a full quota: this page load remembers instead.
  }
}

/** Tests only: forget the in-memory flag. */
export function resetTipsSessionForTests(): void {
  seenThisSession = false;
}
