/** Snow falling over a picture: three sheets of flakes, the near ones bigger and faster. Only transforms move, so it keeps falling while a page is busy. */
import { cx } from "../cx";
import styles from "./snow.module.css";

export function Snow({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cx(styles.snow, className)}>
      <span />
      <span />
      <span />
    </span>
  );
}
