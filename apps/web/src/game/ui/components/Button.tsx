import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "../cx";
import { button, type ButtonShape } from "./buttons";
import { Icon, type IconName } from "./Icon";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "overlay";
export type ButtonSize = "md" | "compact" | "lg" | "tile" | "hero";

const SHAPE_FOR_SIZE: Record<ButtonSize, ButtonShape> = {
  md: "pill",
  compact: "compact",
  lg: "pillLarge",
  tile: "tile",
  hero: "hero",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** primary: the one sun-yellow call to action per screen. Default secondary. */
  variant?: ButtonVariant;
  /** md 48 px (default), compact 48 px tight, lg 56 px, tile 64 px two-line, hero 80 px two-line. */
  size?: ButtonSize;
  /** A leading icon from /ui/icons. Painted in the label colour (mono). */
  icon?: IconName;
  /** A second line under the label, in the thin mono. Use with size "tile" or "hero". */
  caption?: ReactNode;
  children: ReactNode;
}

/**
 * A chunky game button: a real <button> (type="button" unless you say otherwise). Start
 * the label with a verb. To make it unavailable but still focusable, pass
 * aria-disabled and explain why in visible text; `disabled` works too.
 */
export function Button({
  variant = "secondary",
  size = "md",
  icon,
  caption,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  const tone = variant === "ghost" ? "quiet" : variant;
  const stacked = caption !== undefined && caption !== null;
  return (
    <button type={type} className={button(tone, SHAPE_FOR_SIZE[size], className)} {...rest}>
      {stacked ? (
        <>
          {/* A hero label too long for a narrow card wraps, balanced, rather than overflow it. */}
          <span className={cx("inline-flex items-center gap-2", size === "hero" ? "text-balance" : "whitespace-nowrap")}>
            {icon ? <Icon name={icon} tone="mono" className={size === "hero" ? "size-7" : "size-5"} /> : null}
            {children}
          </span>
          <span
            className={cx(
              "sub normal-case",
              size === "hero" && "text-balance",
              variant === "primary" ? "text-text-on-accent/90" : "text-text-muted",
            )}
          >
            {caption}
          </span>
        </>
      ) : (
        <>
          {icon ? <Icon name={icon} tone="mono" className="size-5" /> : null}
          {children}
        </>
      )}
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children"> {
  /** What the button does, read by screen readers: "Open settings", "Pause battle". */
  label: string;
  /** secondary (default) on panels, overlay over the 3D scene, ghost for low emphasis. */
  variant?: Exclude<ButtonVariant, "primary">;
  /** The icon: a <Glyph/> or an <Icon/>. It's decorative; `label` names the button. */
  children: ReactNode;
}

/** A 48 px square icon-only button with an accessible name. */
export function IconButton({ label, variant = "secondary", className, children, type = "button", ...rest }: IconButtonProps) {
  const tone = variant === "ghost" ? "quiet" : variant;
  return (
    <button type={type} aria-label={label} className={button(tone, "icon", className)} {...rest}>
      {children}
    </button>
  );
}
