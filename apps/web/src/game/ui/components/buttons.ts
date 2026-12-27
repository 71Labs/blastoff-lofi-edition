/**
 * Button class recipes: a tone (its colours) plus a shape (size, layout). Every recipe goes on a
 * real <button> or <a> and gets the global :focus-visible ring from globals.css.
 *
 * - primary: sun yellow. One per screen.
 * - secondary: navy on its ink shadow.
 * - quiet (alias ghost): text only until hovered.
 * - overlay: small controls over the 3D scene.
 *
 * Every shape is at least 44 px tall. Prefer the <Button> and <IconButton> components.
 */
import { cx } from "../cx";
import styles from "../ui.module.css";

const TONES = {
  primary: cx(styles.chunky, styles.btnPrimary),
  secondary: cx(styles.chunky, styles.btnSecondary),
  quiet: cx(styles.press, styles.btnGhost),
  ghost: cx(styles.press, styles.btnGhost),
  overlay: cx(styles.press, styles.btnOverlay),
} as const;

const SHAPES = {
  /** 44 px on phones (48 px from 64rem), for most actions. */
  pill: "min-h-11 gap-2 rounded-xl px-4 whitespace-nowrap lg:min-h-12 lg:rounded-[14px] lg:px-5",
  /** 44 px with tight side padding (48 px from 64rem), for quiet inline actions. */
  compact: "min-h-11 gap-1.5 rounded-xl px-3 whitespace-nowrap lg:min-h-12 lg:rounded-[14px] lg:px-3.5",
  /** 48 px on phones (56 px from 64rem), for the main action on a screen. */
  pillLarge: "min-h-12 gap-2 rounded-[14px] px-5 whitespace-nowrap lg:min-h-14 lg:rounded-2xl lg:px-6",
  /** Two-line tile: a label and a caption. 56 px on phones, 64 px from 64rem. */
  tile: "min-h-14 flex-col gap-0.5 rounded-[14px] px-3 py-2 lg:min-h-16 lg:rounded-2xl lg:py-2.5",
  /** The menu's Play button: a big label and a caption. 64 px on phones, 80 px from 64rem. */
  hero: "min-h-16 flex-col gap-0.5 rounded-[18px] px-5 py-2.5 lg:min-h-20 lg:gap-1 lg:rounded-2xl lg:px-6 lg:py-3",
  /** 44 px square icon-only button on phones (48 px from 64rem); give it an aria-label. */
  icon: "size-11 shrink-0 rounded-xl lg:size-12 lg:rounded-[14px]",
  /**
   * Battle command: 56 px (64 px from 64rem), icon over label on portrait and landscape
   * phones; side by side in landscape from 56rem wide, where each button gets at least
   * 150 px ("Regroup" needs about 80 px beside the 28 px ring and the key hint).
   */
  command:
    "min-h-14 min-w-0 flex-col gap-0.5 rounded-xl px-2 py-1.5 lg:min-h-16 lg:gap-1 lg:rounded-[14px] lg:py-2 [@media(orientation:landscape)_and_(min-width:56rem)]:min-h-12 [@media(orientation:landscape)_and_(min-width:56rem)]:flex-row [@media(orientation:landscape)_and_(min-width:56rem)]:gap-1.5",
} as const;

export type ButtonTone = keyof typeof TONES;
export type ButtonShape = keyof typeof SHAPES;

/** Hand-drawn lettering, on primary buttons and the battle's orders. */
const DISPLAY_TYPE: Record<ButtonShape, string> = {
  pill: "text-base lg:text-lg",
  compact: "text-base lg:text-lg",
  pillLarge: "text-lg lg:text-xl",
  tile: "text-lg lg:text-xl",
  hero: "text-[1.625rem] lg:text-3xl",
  icon: "",
  command: "text-[0.9375rem] lg:text-base",
};

const UI_TYPE: Record<ButtonShape, string> = {
  pill: "text-sm lg:text-[0.9375rem]",
  compact: "text-sm lg:text-[0.9375rem]",
  pillLarge: "text-[0.9375rem] lg:text-base",
  tile: "text-[0.9375rem] lg:text-base",
  hero: "text-base lg:text-lg",
  icon: "",
  command: "text-sm lg:text-[0.9375rem]",
};

/** `face` picks the label's lettering: "display" (the default on primary) or "ui". */
export function button(tone: ButtonTone, shape: ButtonShape = "pill", extra?: string, face: "display" | "ui" = tone === "primary" ? "display" : "ui"): string {
  const type = face === "display" ? cx("font-display leading-none font-black", DISPLAY_TYPE[shape]) : cx("leading-tight font-bold", UI_TYPE[shape]);
  return cx("inline-flex items-center justify-center text-center select-none", TONES[tone], SHAPES[shape], type, extra);
}

export const buttonPrimary = button("primary", "pillLarge");
export const buttonSecondary = button("secondary");
