"use client";
/**
 * A pad's button on screen (input/glyphs.ts glyphFor says which): PlayStation's ✕ ○ □ △ as
 * shapes, Xbox's and Switch's letters, a generic pad's face buttons by place, the shoulders
 * (L1, RT, ZL), the d-pad, the sticks and the small middle buttons. Monochrome, like the PS5's
 * own prompts: the button in the text colour (currentColor), its mark cut in glyph-ink.
 *
 *   <PadGlyph input="interact" family={family} />                  role=img, "Square button"
 *   <PadGlyph input={0} family={family} aria-hidden className="h-5" /> next to words that say it
 *
 * usePadHints(): the active pad's family while a pad is what the player uses (show glyphs),
 * else null (show keys). A key press or the mouse switches back at once.
 *
 * KeyOrPad: one hint, a <kbd> or the glyph, whichever the player uses now.
 */
import type { CSSProperties, ReactNode } from "react";
import { glyphFor, useInputDevice, type LegendEntry, type PadAction, type PadFamily, type PadGlyphSpec, type PadHint, type PadInput } from "../../input";
import { cx } from "../cx";

const INK: CSSProperties = { fill: "var(--color-ink)" };
const INK_STROKE: CSSProperties = { stroke: "var(--color-ink)", fill: "none" };
const TEXT_CLASS = "font-sans font-extrabold";

/** The pad's family while the player plays with it (show its glyphs), else null (show keys). */
export function usePadHints(): PadFamily | null {
  const { device, family } = useInputDevice();
  return device === "gamepad" && family ? family : null;
}

function Disc() {
  return <circle cx={12} cy={12} r={11.25} fill="currentColor" />;
}

function Label({ x = 12, text, size = 12 }: { x?: number; text: string; size?: number }) {
  return (
    <text x={x} y={12.6} textAnchor="middle" dominantBaseline="middle" fontSize={size} className={TEXT_CLASS} style={INK}>
      {text}
    </text>
  );
}

function ShapeMark({ mark }: { mark: string }) {
  const line = { ...INK_STROKE, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  switch (mark) {
    case "cross":
      return <path d="M8.1 8.1l7.8 7.8M15.9 8.1l-7.8 7.8" style={line} />;
    case "circle":
      return <circle cx={12} cy={12} r={4.6} style={line} />;
    case "square":
      return <rect x={7.7} y={7.7} width={8.6} height={8.6} rx={0.6} style={line} />;
    default:
      return <path d="M12 6.7l5.1 8.9H6.9z" style={line} />;
  }
}

/** A generic pad's four face buttons in a diamond, the one to press filled. */
function PositionMark({ mark }: { mark: string }) {
  const spots: Record<string, [number, number]> = { top: [12, 5], right: [19, 12], bottom: [12, 19], left: [5, 12] };
  return (
    <>
      {Object.entries(spots).map(([place, [x, y]]) => (
        <circle key={place} cx={x} cy={y} r={place === mark ? 4.2 : 3.4} fill={place === mark ? "currentColor" : "none"} stroke="currentColor" strokeWidth={1.5} />
      ))}
    </>
  );
}

function DpadMark({ mark }: { mark: string }) {
  const arms: Record<string, { x: number; y: number; w: number; h: number; arrow: string }> = {
    up: { x: 8.6, y: 1, w: 6.8, h: 8.4, arrow: "M12 3.6l2 2.6h-4z" },
    down: { x: 8.6, y: 14.6, w: 6.8, h: 8.4, arrow: "M12 20.4l2-2.6h-4z" },
    left: { x: 1, y: 8.6, w: 8.4, h: 6.8, arrow: "M3.6 12l2.6-2v4z" },
    right: { x: 14.6, y: 8.6, w: 8.4, h: 6.8, arrow: "M20.4 12l-2.6-2v4z" },
  };
  return (
    <>
      <rect x={8.6} y={8.6} width={6.8} height={6.8} fill="currentColor" opacity={mark === "all" ? 1 : 0.4} />
      {Object.entries(arms).map(([dir, a]) => {
        const lit = mark === "all" || mark === dir;
        return (
          <g key={dir}>
            <rect x={a.x} y={a.y} width={a.w} height={a.h} rx={1.6} fill="currentColor" opacity={lit ? 1 : 0.4} />
            {lit ? <path d={a.arrow} style={INK} /> : null}
          </g>
        );
      })}
    </>
  );
}

function StickMark({ spec }: { spec: PadGlyphSpec }) {
  if (spec.press) {
    // Pressed in: the cap filled, its name (L3, RS) in the button's colour.
    return (
      <>
        <Disc />
        <circle cx={12} cy={12} r={7.4} style={INK} />
        <text x={12} y={12.6} textAnchor="middle" dominantBaseline="middle" fontSize={spec.text.length > 1 ? 8 : 9.5} className={TEXT_CLASS} fill="currentColor">
          {spec.text}
        </text>
      </>
    );
  }
  // Moved: the cap's ring, its side's letter, a notch each way.
  return (
    <>
      <Disc />
      <circle cx={12} cy={12} r={6.6} style={{ ...INK_STROKE, strokeWidth: 1.5 }} />
      <path d="M12 1.9l1.6 2h-3.2zM12 22.1l1.6-2h-3.2zM1.9 12l2-1.6v3.2zM22.1 12l-2-1.6v3.2z" style={INK} />
      <Label text={spec.text} size={9} />
    </>
  );
}

/** The small middle buttons: a pill (PlayStation's Options, Create; generic Select, Start) or a disc. */
function SystemMark({ spec }: { spec: PadGlyphSpec }) {
  const line = { ...INK_STROKE, strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  const pill = <rect x={0.75} y={5} width={22.5} height={14} rx={7} fill="currentColor" />;
  switch (spec.mark) {
    case "options":
      return (
        <>
          {pill}
          <path d="M8 9.5h8M8 12h8M8 14.5h8" style={line} />
        </>
      );
    case "create":
      return (
        <>
          {pill}
          <path d="M12 15.5V8.6M12 15.5L8.4 10.2M12 15.5l3.6-5.3" style={line} />
        </>
      );
    case "select":
      return (
        <>
          {pill}
          <rect x={9.2} y={9.2} width={5.6} height={5.6} rx={0.6} style={INK} />
        </>
      );
    case "start":
      return (
        <>
          {pill}
          <path d="M10 8.8v6.4l5.2-3.2z" style={INK} />
        </>
      );
    case "touchpad":
      return (
        <>
          <rect x={0.75} y={3} width={28.5} height={18} rx={4} fill="currentColor" />
          <path d="M8 16.5h14" style={line} />
        </>
      );
    case "menu":
      return (
        <>
          <Disc />
          <path d="M7.8 9h8.4M7.8 12h8.4M7.8 15h8.4" style={line} />
        </>
      );
    case "view":
      return (
        <>
          <Disc />
          <rect x={7} y={7.4} width={6.6} height={6.6} rx={1} style={line} />
          <path d="M10.4 16.6h5.6a1 1 0 0 0 1-1V10" style={line} />
        </>
      );
    case "plus":
      return (
        <>
          <Disc />
          <path d="M12 7.5v9M7.5 12h9" style={{ ...line, strokeWidth: 2 }} />
        </>
      );
    case "minus":
      return (
        <>
          <Disc />
          <path d="M7.5 12h9" style={{ ...line, strokeWidth: 2 }} />
        </>
      );
    case "capture":
      return (
        <>
          <Disc />
          <circle cx={12} cy={12} r={3.4} style={INK} />
        </>
      );
    default:
      // The home button: PlayStation's says PS, the others a house.
      return spec.family === "playstation" ? (
        <>
          <Disc />
          <Label text="PS" size={9} />
        </>
      ) : (
        <>
          <Disc />
          <path d="M7.4 12.4L12 8.2l4.6 4.2v4.4H7.4z" style={INK} />
        </>
      );
  }
}

function ShoulderMark({ spec, width }: { spec: PadGlyphSpec; width: number }) {
  const w = width - 1.5;
  // A bumper is a flat bar, a trigger rounded over the top like the trigger itself.
  const shape =
    spec.mark === "trigger" ? (
      <path d={`M0.75 20.5V11a8 8 0 0 1 8-8h${w - 16}a8 8 0 0 1 8 8v9.5a1 1 0 0 1-1 1h${-(w - 2)}a1 1 0 0 1-1-1z`} fill="currentColor" />
    ) : (
      <rect x={0.75} y={4} width={w} height={16.5} rx={4.5} fill="currentColor" />
    );
  return (
    <>
      {shape}
      <Label x={width / 2} text={spec.text} size={spec.text.length > 1 ? 11 : 12.5} />
    </>
  );
}

/** The glyph's width in the 24-high view box. */
function widthOf(spec: PadGlyphSpec): number {
  if (spec.kind === "shoulder") return spec.text.length > 1 ? 31 : 24;
  if (spec.kind === "system" && spec.mark === "touchpad") return 30;
  return 24;
}

export interface PadGlyphProps {
  /** An action (input/glyphs.ts PAD_ACTION_BUTTON), a standard button, a stick or "dpad". */
  input: PadAction | PadInput;
  family: PadFamily | null;
  /** Size it by height (h-5, h-6, h-[1.4em]); the width follows. Default h-6. */
  className?: string;
  /** Next to words that already say it (no name of its own). */
  "aria-hidden"?: boolean;
  style?: CSSProperties;
}

export function PadGlyph({ input, family, className, style, "aria-hidden": hidden }: PadGlyphProps) {
  const spec = glyphFor(input, family);
  const width = widthOf(spec);
  let mark: ReactNode;
  switch (spec.kind) {
    case "shape":
      mark = (
        <>
          <Disc />
          <ShapeMark mark={spec.mark} />
        </>
      );
      break;
    case "letter":
      mark = (
        <>
          <Disc />
          <Label text={spec.text} size={spec.text.length > 1 ? 10 : 13} />
        </>
      );
      break;
    case "position":
      mark = <PositionMark mark={spec.mark} />;
      break;
    case "shoulder":
      mark = <ShoulderMark spec={spec} width={width} />;
      break;
    case "dpad":
      mark = <DpadMark mark={spec.mark} />;
      break;
    case "stick":
      mark = <StickMark spec={spec} />;
      break;
    default:
      mark = <SystemMark spec={spec} />;
  }
  return (
    <svg
      viewBox={`0 0 ${width} 24`}
      {...(hidden ? { "aria-hidden": true } : { role: "img", "aria-label": spec.label })}
      focusable="false"
      data-pad-glyph={spec.label}
      className={cx("inline-block h-6 w-auto shrink-0 align-middle", className)}
      style={{ aspectRatio: `${width} / 24`, ...style }}
    >
      {mark}
    </svg>
  );
}

/**
 * One hint: the key (`keys`, in a <kbd> with `keyClassName`) on a keyboard, mouse or touch;
 * the pad's glyph for `pad` while a pad is played (several glyphs for a list). With `pad`
 * null, nothing on a pad.
 */
export function KeyOrPad({
  keys,
  pad,
  family,
  keyClassName,
  glyphClassName,
  hidden,
}: {
  keys: ReactNode;
  pad: PadHint | null;
  /** usePadHints()'s family (null: keys). */
  family: PadFamily | null;
  keyClassName?: string;
  glyphClassName?: string;
  /** Next to words that say it: aria-hidden. */
  hidden?: boolean;
}) {
  if (family) {
    if (pad === null) return null;
    return <PadGlyphs pad={pad} family={family} hidden={hidden} className={glyphClassName} />;
  }
  return (
    <kbd aria-hidden={hidden || undefined} className={keyClassName}>
      {keys}
    </kbd>
  );
}

/** One glyph, or several side by side (R2 / L2), for a hint. */
function PadGlyphs({ pad, family, hidden, className }: { pad: PadHint; family: PadFamily; hidden?: boolean; className?: string }) {
  const list: readonly (PadAction | PadInput)[] = Array.isArray(pad) ? pad : [pad as PadAction | PadInput];
  if (list.length === 1) return <PadGlyph input={list[0]!} family={family} aria-hidden={hidden} className={className} />;
  return (
    <span className="inline-flex items-center gap-1">
      {list.map((input, i) => (
        <PadGlyph key={`${String(input)}-${i}`} input={input} family={family} aria-hidden={hidden} className={className} />
      ))}
    </span>
  );
}

/**
 * A key legend's line (input/glyphs.ts LegendEntry): its <kbd> and words, or with a pad its
 * glyphs and the pad's words (nothing for a line a pad has no button for).
 */
export function LegendItem({ entry, family, keyClassName, glyphClassName = "h-6", className = "flex items-center gap-1.5 whitespace-nowrap" }: { entry: LegendEntry; family: PadFamily | null; keyClassName: string; glyphClassName?: string; className?: string }) {
  if (family) {
    if (!entry.pad) return null;
    return (
      <span className={className}>
        <PadGlyphs pad={entry.pad} family={family} className={glyphClassName} />
        {entry.padAction ?? entry.action}
      </span>
    );
  }
  return (
    <span className={className}>
      <kbd className={keyClassName}>{entry.keys}</kbd>
      {entry.action}
    </span>
  );
}

/**
 * A menu's pad prompts along its foot, as the PS5 lays them out ("✕ Select  ○ Resume"), only
 * while a pad is played. `back` null: Circle does nothing here (a card only its button closes).
 */
export function PadMenuHints({ select = "Select", back = "Back", className }: { select?: string; back?: string | null; className?: string }) {
  const family = usePadHints();
  if (!family) return null;
  return (
    <p className={cx("m-0 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-sm font-semibold text-text-secondary", className)}>
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <PadGlyph input="confirm" family={family} className="h-5 text-text-primary" />
        {select}
      </span>
      {back ? (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <PadGlyph input="go-back" family={family} className="h-5 text-text-primary" />
          {back}
        </span>
      ) : null}
    </p>
  );
}
