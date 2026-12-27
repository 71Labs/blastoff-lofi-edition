/**
 * Icons from /ui/icons.
 * - tone "duo" (default): an <img>, drawn in the files' own colours. Use it on dark surfaces.
 * - tone "mono": the SVG as a CSS mask painted with currentColor. Use it on light or accent fills,
 *   or anywhere the icon should follow the text colour.
 * Plus a few tiny inline glyphs the icon set doesn't have (pause, close, back, plus, minus, check).
 */
import type { CSSProperties } from "react";
import type { TeamId } from "../../contracts";
import { cx } from "../cx";
import styles from "../ui.module.css";
import { asset } from "@/game/asset";

export type IconName =
  | "boost-flame"
  | "cmd-defend"
  | "cmd-regroup"
  | "cmd-rush"
  | "cooldown"
  | "deposit"
  | "flask"
  | "fuel-cell"
  | "heart"
  | "jump"
  | "music"
  | "pickup"
  | "rocket"
  | "role-collector"
  | "role-defender"
  | "role-disruptor"
  | "role-engineer"
  | "role-runner"
  | "role-support"
  | "settings"
  | "shield"
  | "sound"
  | "stun"
  | "trophy"
  | "vest-hourglass";

function iconUrl(name: IconName): string {
  return asset(`/ui/icons/${name}.svg`);
}

/** 20 px unless the caller sets a size, so two size utilities never compete. */
function sized(className: string | undefined): string {
  return className && /(^|\s)size-/.test(className) ? className : cx("size-5", className);
}

export function Icon({ name, tone = "duo", className }: { name: IconName; tone?: "duo" | "mono"; className?: string }) {
  if (tone === "duo") {
    return (
      <img
        src={iconUrl(name)}
        alt=""
        aria-hidden="true"
        width={24}
        height={24}
        draggable={false}
        // Never the target of a long press: no image menu or callout on a held button.
        className={cx("pointer-events-none shrink-0 select-none [-webkit-touch-callout:none]", sized(className))}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cx(styles.maskIcon, "shrink-0", sized(className))}
      style={{ "--icon-url": `url("${iconUrl(name)}")` } as CSSProperties}
    />
  );
}

export type GlyphName = "pause" | "close" | "back" | "plus" | "minus" | "check" | "lock" | "people";

const GLYPH_PATHS: Record<GlyphName, string> = {
  pause: "M8 5.5v13M16 5.5v13",
  close: "M6.5 6.5l11 11M17.5 6.5l-11 11",
  back: "M14.5 5.5L8 12l6.5 6.5",
  plus: "M12 5.5v13M5.5 12h13",
  minus: "M5.5 12h13",
  check: "M5.5 12.5l4.2 4.2L18.5 7.5",
  lock: "M8 10.5V8a4 4 0 0 1 8 0v2.5M6.5 10.5h11v9h-11zM12 14.25v2",
  people: "M9 11.25a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5zM3.5 19.25a5.5 5.5 0 0 1 11 0M15.5 5a3 3 0 0 1 0 6M17.25 13.75a5.25 5.25 0 0 1 3.25 5.5",
};

/** A stroked 24x24 glyph in currentColor. `back` flips in right-to-left layouts. */
export function Glyph({ name, className }: { name: GlyphName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={cx("shrink-0", name === "back" && "rtl:-scale-x-100", sized(className))}
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "pause" ? 3 : 2.25}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={GLYPH_PATHS[name]} />
    </svg>
  );
}

/**
 * Team marker that doesn't rely on colour: a circle for your crew, a diamond for the rival.
 * Always pair it with the words "You"/"Your" or "Rival".
 */
export function TeamMark({ team, playerTeam = 0, className }: { team: TeamId; playerTeam?: TeamId; className?: string }) {
  const home = team === playerTeam;
  return (
    <span
      aria-hidden="true"
      className={cx(
        "inline-block shrink-0",
        home ? "size-2.5 rounded-full bg-team-home" : "size-2 rotate-45 rounded-[1px] bg-team-away",
        className,
      )}
    />
  );
}
