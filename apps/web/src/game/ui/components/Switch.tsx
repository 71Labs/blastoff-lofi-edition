import { useId } from "react";
import { cx } from "../cx";
import styles from "../ui.module.css";

/**
 * An on/off setting: a native checkbox with role="switch". Label it with the state it
 * turns on ("Play music"), never the inverse.
 */
export function Switch({
  label,
  description,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  /** Keep the reason visible in `description`: a disabled switch can't show a tooltip. */
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const descriptionId = useId();
  return (
    <label
      className={cx(
        "flex min-h-14 items-center justify-between gap-4 py-2 select-none",
        disabled ? "cursor-not-allowed" : "cursor-pointer",
      )}
    >
      <span className="grid min-w-0 gap-0.5">
        <span className="text-[0.9375rem] leading-snug font-bold">{label}</span>
        {description ? (
          <span id={descriptionId} className="text-sm leading-snug text-pretty text-text-secondary">
            {description}
          </span>
        ) : null}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        aria-describedby={description ? descriptionId : undefined}
        className="sr-only"
      />
      <span aria-hidden="true" className={styles.switchTrack} />
    </label>
  );
}
