import { useId } from "react";
import { Glyph } from "./Icon";
import styles from "./kit.module.css";

/** A menu's quiet way out: a card to press, with what it does under its name. */
export function QuietAction({ label, note, onClick }: { label: string; note: string; onClick: () => void }) {
  const id = useId();
  return (
    <button type="button" onClick={onClick} aria-labelledby={id} aria-describedby={`${id}note`} className={styles.quiet}>
      <span id={id} className={styles.quietLabel}>
        {label}
      </span>
      <span id={`${id}note`} className={styles.quietNote}>
        {note}
      </span>
      <Glyph name="back" className={styles.quietMark} />
    </button>
  );
}
