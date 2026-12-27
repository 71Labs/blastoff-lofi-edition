import type { ReactNode } from "react";
import { cx } from "../cx";
import { Glyph } from "./Icon";
import { RoundButton } from "./Kit";
import styles from "./sheet-dialog.module.css";

export interface SheetHeaderProps {
  /** Put this id on the Dialog's titleId (or the section's aria-labelledby). */
  titleId: string;
  /** The sheet's title, in natural case (shown in condensed caps). */
  title: ReactNode;
  /** A short line under the title. */
  description?: ReactNode;
  /** An optional id for the description, to point aria-describedby at it. */
  descriptionId?: string;
  /** Something small before the title: an <Icon/>, a <Portrait/> or a <RoleChip/>. */
  leading?: ReactNode;
  /** Shows a close button when set. */
  onClose?: () => void;
  /** The close button's accessible name, naming what closes: "Close settings". */
  closeLabel?: string;
  /** Draw the bottom-sheet drag handle (portrait only). Default true. */
  grabber?: boolean;
  className?: string;
}

/**
 * The top of a sheet or dialog: a drag handle on portrait phones, the title (an h2), an
 * optional description and a 44 px close button.
 */
export function SheetHeader({
  titleId,
  title,
  description,
  descriptionId,
  leading,
  onClose,
  closeLabel = "Close",
  grabber = true,
  className,
}: SheetHeaderProps) {
  return (
    <header className={cx(styles.header, className)}>
      {grabber ? <span aria-hidden="true" className={styles.grabber} /> : null}
      <div className={styles.headerRow}>
        <div className={styles.headerMain}>
          {leading ? <span className={styles.leading}>{leading}</span> : null}
          <div className="grid min-w-0 gap-1.5">
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className={styles.description}>
                {description}
              </p>
            ) : null}
          </div>
        </div>
        {onClose ? (
          <RoundButton label={closeLabel} onClick={onClose} className={styles.close}>
            <Glyph name="close" className="size-5" />
          </RoundButton>
        ) : null}
      </div>
    </header>
  );
}
