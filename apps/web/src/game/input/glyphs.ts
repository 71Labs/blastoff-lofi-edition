/**
 * What a pad's button looks like on screen, per family: glyphFor(action or standard button,
 * family) gives the mark to draw (PadGlyph in ui/components draws it) and its accessible name.
 * Pure: no DOM, no React.
 *
 *   PlayStation  ✕ ○ □ △ drawn as shapes; L1 R1 L2 R2, L3 R3 (the stick pressed in), Create,
 *                Options, the touchpad, the PS button; the d-pad and both sticks
 *   Xbox         A B X Y; LB RB LT RT; View, Menu; LS RS pressed in; the Xbox button
 *   Switch       by position (Chrome maps a Switch pad by position, so the bottom button,
 *                standard 0, is B on it, the right one A, the left Y, the top X); L R ZL ZR, − +
 *   Generic      by position: a diamond of four with the one to press filled; L1 R1 L2 R2,
 *                Select, Start
 *
 * The actions resolve through PAD_ACTION_BUTTON, the one table of which standard button does
 * what (mapping.ts readPad reads the same: keep the two in step), plus the menus' own (Cross
 * confirms, Circle goes back, L1 and R1 page tabs) and the vehicles' (R2 throttle, L2 brake).
 */
import type { ControlAction } from "./mapping";
import type { PadFamily } from "./pads";

/* -------------------------------------------------------------------- inputs */

/** A stick moved (not pressed in). */
export type PadStick = "left-stick" | "right-stick";

/** Any d-pad direction (a legend's "d-pad: orders"). */
export type PadDpad = "dpad";

/** A standard button index (0-17), a stick, or the whole d-pad. */
export type PadInput = number | PadStick | PadDpad;

/** What the menus, the vehicles and the island's guns mean by a button; ControlAction covers the rest. */
export type PadUiAction =
  | "confirm"
  | "go-back"
  | "pause"
  | "map"
  | "tab-prev"
  | "tab-next"
  | "move"
  | "look"
  | "aim-stick"
  | "steer"
  | "throttle"
  | "brake"
  | "boost"
  | "handbrake"
  | "get-out"
  | "use"
  | "reload"
  | "aim"
  | "orders"
  | "travel";

export type PadAction = ControlAction | PadUiAction;

/**
 * The standard button (or stick) for each action. The battles and the open world read pads
 * through mapping.ts readPad: where it binds two (fire: RT or RB; sprint: LT or L3; dash: B
 * or X), the first here is the one the legends show.
 */
export const PAD_ACTION_BUTTON: Readonly<Record<PadAction, PadInput>> = {
  forward: "left-stick",
  back: "left-stick",
  left: "left-stick",
  right: "left-stick",
  move: "left-stick",
  look: "right-stick",
  "aim-stick": "right-stick",
  fire: 7,
  sprint: 6,
  jump: 0,
  dash: 1,
  switch: 3,
  rush: 12,
  regroup: 14,
  defend: 15,
  fly: 13,
  freeze: 4,
  magnet: 11,
  interact: 2,
  drop: 1,
  attack: 5,
  flask: 3,
  heavy: 7,
  dodge: 1,
  lock: 11,
  rally: 4,
  // At the wheel (the open world): R3 the horn (L3 boosts), the d-pad's sides the radio.
  horn: 11,
  "station-next": 15,
  "station-prev": 14,
  // Menus.
  confirm: 0,
  "go-back": 1,
  pause: 9,
  map: 17,
  "tab-prev": 4,
  "tab-next": 5,
  orders: "dpad",
  travel: "dpad",
  // At the wheel (the open world: OpenPlay's driveThrottle reads RT and LT; sprint boosts with LT let go).
  steer: "left-stick",
  throttle: 7,
  brake: 6,
  boost: 10,
  handbrake: 0,
  "get-out": 2,
  // the island: the use button is the battle's switch (Y), reload its dash on X, aim the left trigger.
  use: 3,
  reload: 2,
  aim: 6,
};

/** The standard button (or stick) for an action; a number or a stick passes through. */
export function padInputFor(target: PadAction | PadInput): PadInput {
  if (typeof target === "number") return target;
  if (target === "left-stick" || target === "right-stick" || target === "dpad") return target;
  return PAD_ACTION_BUTTON[target];
}

/** What a legend's glyph list may hold: one action or button, or several shown together. */
export type PadHint = PadAction | PadInput | readonly (PadAction | PadInput)[];

/**
 * One line of a key legend: the keys and what they do, and on a pad its buttons (null: not on a
 * pad; left out: the line's `keys` are mouse-only words, shown as they are) and, where the words
 * differ, the pad's ("Look" for "Look with the mouse").
 */
export interface LegendEntry {
  keys: string;
  action: string;
  pad?: PadHint | null;
  padAction?: string;
}

/* -------------------------------------------------------------------- glyphs */

export type GlyphKind =
  /** PlayStation's face shapes: mark cross | circle | square | triangle. */
  | "shape"
  /** A lettered face button (Xbox, Switch): text A, B, X, Y. */
  | "letter"
  /** A generic pad's face button by place: mark bottom | right | left | top. */
  | "position"
  /** A shoulder button or trigger: text L1, RB, ZL… (mark bumper | trigger). */
  | "shoulder"
  /** The d-pad: mark up | down | left | right | all. */
  | "dpad"
  /** A stick: mark left | right; press: pressed in (L3, R3). */
  | "stick"
  /** The small middle buttons: mark options | create | menu | view | touchpad | home | plus | minus | select | start | capture. */
  | "system";

export interface PadGlyphSpec {
  kind: GlyphKind;
  mark: string;
  /** The text drawn in it ("L1", "A", "Options"); "" for drawn marks. */
  text: string;
  /** Its accessible name: "Cross button", "R1 button", "Left stick". */
  label: string;
  /** A stick pressed in (L3, R3). */
  press: boolean;
  family: PadFamily;
}

const FACE_POSITIONS = ["bottom", "right", "left", "top"] as const;
const PS_SHAPES = ["cross", "circle", "square", "triangle"] as const;
const PS_SHAPE_NAMES = ["Cross", "Circle", "Square", "Triangle"] as const;
/** Xbox letters by standard position. */
const XBOX_LETTERS = ["A", "B", "X", "Y"] as const;
/** A Switch pad's letters by position: bottom B, right A, left Y, top X. */
const SWITCH_LETTERS = ["B", "A", "Y", "X"] as const;
const DPAD = ["up", "down", "left", "right"] as const;

const SHOULDERS: Readonly<Record<PadFamily, readonly [string, string, string, string]>> = {
  playstation: ["L1", "R1", "L2", "R2"],
  xbox: ["LB", "RB", "LT", "RT"],
  switch: ["L", "R", "ZL", "ZR"],
  generic: ["L1", "R1", "L2", "R2"],
};

/** Standard 8, 9, 16, 17 per family: [mark, text, label]. */
const SYSTEM: Readonly<Record<PadFamily, Readonly<Record<8 | 9 | 16 | 17, readonly [string, string, string]>>>> = {
  playstation: {
    8: ["create", "Create", "Create button"],
    9: ["options", "Options", "Options button"],
    16: ["home", "PS", "PS button"],
    17: ["touchpad", "Touchpad", "Touchpad button"],
  },
  xbox: {
    8: ["view", "View", "View button"],
    9: ["menu", "Menu", "Menu button"],
    16: ["home", "Xbox", "Xbox button"],
    17: ["capture", "Share", "Share button"],
  },
  switch: {
    8: ["minus", "−", "Minus button"],
    9: ["plus", "+", "Plus button"],
    16: ["home", "Home", "Home button"],
    17: ["capture", "Capture", "Capture button"],
  },
  generic: {
    8: ["select", "Select", "Select button"],
    9: ["start", "Start", "Start button"],
    16: ["home", "Home", "Home button"],
    17: ["touchpad", "Touchpad", "Touchpad button"],
  },
};

/** The stick pressed in: L3/R3 on PlayStation and generic pads, LS/RS on Xbox, the stick on a Switch. */
function stickPress(family: PadFamily, right: boolean): readonly [string, string] {
  if (family === "xbox") return right ? ["RS", "Right stick button"] : ["LS", "Left stick button"];
  if (family === "switch") return right ? ["R", "Right stick button"] : ["L", "Left stick button"];
  return right ? ["R3", "R3 button"] : ["L3", "L3 button"];
}

/**
 * The glyph for an action or a standard button on a pad of `family` (null: no pad; drawn as a
 * generic one). An index outside the standard layout gets "Button n".
 */
export function glyphFor(target: PadAction | PadInput, family: PadFamily | null): PadGlyphSpec {
  const fam: PadFamily = family ?? "generic";
  const input = padInputFor(target);
  const base = { press: false, family: fam } as const;
  if (input === "left-stick" || input === "right-stick") {
    const right = input === "right-stick";
    return { ...base, kind: "stick", mark: right ? "right" : "left", text: right ? "R" : "L", label: right ? "Right stick" : "Left stick" };
  }
  if (input === "dpad") return { ...base, kind: "dpad", mark: "all", text: "", label: "D-pad" };
  const i = input;
  if (i >= 0 && i <= 3) {
    if (fam === "playstation") return { ...base, kind: "shape", mark: PS_SHAPES[i]!, text: "", label: `${PS_SHAPE_NAMES[i]!} button` };
    if (fam === "xbox") return { ...base, kind: "letter", mark: FACE_POSITIONS[i]!, text: XBOX_LETTERS[i]!, label: `${XBOX_LETTERS[i]!} button` };
    if (fam === "switch") return { ...base, kind: "letter", mark: FACE_POSITIONS[i]!, text: SWITCH_LETTERS[i]!, label: `${SWITCH_LETTERS[i]!} button` };
    const place = FACE_POSITIONS[i]!;
    return { ...base, kind: "position", mark: place, text: "", label: `${place[0]!.toUpperCase()}${place.slice(1)} face button` };
  }
  if (i >= 4 && i <= 7) {
    const text = SHOULDERS[fam][i - 4]!;
    return { ...base, kind: "shoulder", mark: i <= 5 ? "bumper" : "trigger", text, label: `${text} button` };
  }
  if (i === 10 || i === 11) {
    const [text, label] = stickPress(fam, i === 11);
    return { ...base, kind: "stick", mark: i === 11 ? "right" : "left", text, label, press: true };
  }
  if (i >= 12 && i <= 15) {
    const dir = DPAD[i - 12]!;
    return { ...base, kind: "dpad", mark: dir, text: "", label: `D-pad ${dir}` };
  }
  if (i === 8 || i === 9 || i === 16 || i === 17) {
    const [mark, text, label] = SYSTEM[fam][i];
    return { ...base, kind: "system", mark, text, label };
  }
  return { ...base, kind: "letter", mark: "bottom", text: String(i + 1), label: `Button ${i + 1}` };
}

/** The words for a glyph in running text ("Press Cross button"): its label. */
export function glyphLabel(target: PadAction | PadInput, family: PadFamily | null): string {
  return glyphFor(target, family).label;
}
