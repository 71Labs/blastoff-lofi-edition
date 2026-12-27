import type { CSSProperties } from "react";
import { cx } from "@/game/ui/cx";
import styles from "./open-world.module.css";

/** Your pointer: an arrow pointing up (north), turned by the caller. */
export function YouGlyph({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={cx(styles.youPointer, className)} style={style}>
      <path d="M12 2.5 19.5 20 12 15.8 4.5 20Z" fill="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}
