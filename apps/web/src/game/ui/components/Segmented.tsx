import { cx } from "../cx";
import styles from "../ui.module.css";
import { Icon, type IconName } from "./Icon";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
}

export interface SegmentedControlProps<T extends string> {
  /** The radio group name; unique on the page. */
  name: string;
  /** The group's label ("Graphics quality"). Always present for screen readers. */
  legend: string;
  /** Hide the legend visually when a nearby heading already says it. */
  hideLegend?: boolean;
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** The id of a visible hint that explains the current choice. */
  describedBy?: string;
  className?: string;
}

/**
 * A segmented control built from native radio buttons, so Tab and the arrow keys work
 * without extra code. A recessed track with the selected segment raised in ivory.
 * Each segment is 48 px tall. Radii are concentric: 18 px track, 4 px padding, 14 px segments.
 */
export function SegmentedControl<T extends string>({
  name,
  legend,
  hideLegend = false,
  options,
  value,
  onChange,
  describedBy,
  className,
}: SegmentedControlProps<T>) {
  return (
    <fieldset className={cx("min-w-0", className)} aria-describedby={describedBy}>
      <legend className={hideLegend ? "sr-only" : "mb-2 text-sm font-bold text-text-secondary"}>{legend}</legend>
      <div className={cx(styles.segmentTrack, "grid auto-cols-fr grid-flow-col gap-1 rounded-2xl p-1 lg:rounded-[18px]")}>
        {options.map((option) => (
          <label
            key={option.value}
            className={cx(
              styles.segment,
              "flex min-h-11 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-2 text-[0.9375rem] font-bold whitespace-nowrap text-text-secondary select-none lg:min-h-12 lg:rounded-[14px]",
              "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus-ring",
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {option.icon ? <Icon name={option.icon} tone="mono" className="size-4" /> : null}
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
