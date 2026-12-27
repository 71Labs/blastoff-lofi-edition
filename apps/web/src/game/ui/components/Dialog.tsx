"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useReducedMotion } from "../../session";
import { cx } from "../cx";
import styles from "./sheet-dialog.module.css";

const FIRST_CONTROL =
  "button:not([disabled]),a[href],input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled])";

/**
 * A native modal <dialog>: focus trap, Escape and the top layer come from the browser.
 * The kit's sheet (sheet-dialog.module.css): a bottom sheet on upright phones, a
 * centred dialog in landscape at any height (the Pause menus over a landscape battle).
 * Clicking the backdrop closes it (and Escape does); `dismissible={false}` keeps it open for a
 * choice that must be made with its buttons. Start the content with a <SheetHeader titleId={titleId} />.
 * It sets pointer-events back on, because the battle HUD root turns them off.
 */
export function Dialog({
  open,
  onClose,
  titleId,
  children,
  className,
  dismissible = true,
  size = "regular",
}: {
  open: boolean;
  onClose: () => void;
  titleId: string;
  children: ReactNode;
  className?: string;
  dismissible?: boolean;
  /** "wide": room for two columns on a laptop. */
  size?: "regular" | "wide";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // showModal() focuses the first focusable element, and once the content has to scroll
      // (short landscape phones) that is the scroll area. Start on the first control instead.
      const first =
        dialog.querySelector<HTMLElement>("[autofocus],[data-autofocus]") ??
        dialog.querySelector<HTMLElement>(FIRST_CONTROL);
      first?.focus({ preventScroll: true });
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      data-motion={reduced ? "reduce" : "full"}
      data-size={size}
      onClose={onClose}
      onCancel={(event) => {
        if (!dismissible) event.preventDefault();
      }}
      onClick={(event) => {
        if (dismissible && event.target === event.currentTarget) event.currentTarget.close();
      }}
      className={cx(styles.sheet, className)}
    >
      <div className={styles.body}>{children}</div>
    </dialog>
  );
}
