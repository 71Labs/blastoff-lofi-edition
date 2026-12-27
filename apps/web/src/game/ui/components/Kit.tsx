/**
 * The kit every screen is built from: flat faces, ink outlines, one hard shadow (kit.module.css).
 *
 * - Action: a screen's button. "primary" (sun yellow, one per screen), "secondary" (snow) or
 *   "danger" (coral). `actionClass` is the same look for a link.
 * - RoundButton: a 44 px icon button with a name. `chipClass` is the same look for a link.
 * - Panel, Eyebrow, Bar: a surface, a section's label, a progress bar.
 */
import type { ButtonHTMLAttributes, CSSProperties, HTMLAttributes, ReactNode, Ref } from "react";
import { cx } from "../cx";
import styles from "./kit.module.css";

export type ActionTone = "primary" | "secondary" | "danger";
export type ActionSize = "md" | "lg";

export function actionClass(tone: ActionTone = "primary", size: ActionSize = "md", extra?: string | false | null): string {
  return cx(styles.action, styles[tone], size === "lg" && styles.lg, extra);
}

export interface ActionProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>;
  tone?: ActionTone;
  size?: ActionSize;
  /** Decorative, before the label. */
  icon?: ReactNode;
  /** A line under the label. */
  caption?: ReactNode;
  /** Fill the row. */
  block?: boolean;
  children: ReactNode;
}

export function Action({ tone, size, icon, caption, block = false, className, children, type = "button", ...rest }: ActionProps) {
  return (
    <button type={type} className={actionClass(tone, size, cx(block && styles.block, className))} {...rest}>
      {icon ? (
        <span aria-hidden="true" className={styles.icon}>
          {icon}
        </span>
      ) : null}
      <span className={styles.text}>
        <span className={styles.label}>{children}</span>
        {caption ? <span className={styles.caption}>{caption}</span> : null}
      </span>
    </button>
  );
}

export function chipClass(extra?: string | false | null): string {
  return cx(styles.chip, extra);
}

export interface RoundButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children"> {
  /** What it does: "Close settings". */
  label: string;
  children: ReactNode;
}

export function RoundButton({ label, className, children, type = "button", ...rest }: RoundButtonProps) {
  return (
    <button type={type} aria-label={label} className={chipClass(className)} {...rest}>
      {children}
    </button>
  );
}

export function Panel({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx(styles.panel, className)} {...rest} />;
}

export function Eyebrow({ as: Tag = "p", id, className, children }: { as?: "p" | "h2" | "h3" | "span"; id?: string; className?: string; children: ReactNode }) {
  return (
    <Tag id={id} className={cx(styles.eyebrow, className)}>
      {children}
    </Tag>
  );
}

/** `value` 0-1. Decorative: say the number in text beside it. */
export function Bar({ value, className }: { value: number; className?: string }) {
  const share = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  return (
    <span aria-hidden="true" className={cx(styles.bar, className)}>
      <span className={styles.barFill} style={{ "--share": share } as CSSProperties} />
    </span>
  );
}
