/** Paper squares coming down over a win. Nothing without motion. */
import type { CSSProperties } from "react";
import styles from "./results.module.css";

const PIECES = Array.from({ length: 28 }, (_, i) => ({
  "--x": `${(i * 61.8) % 100}%`,
  "--wait": `${-((i * 0.37) % 4.6)}s`,
  "--last": `${3.6 + ((i * 7) % 10) / 5}s`,
  "--drift": `${((i * 29) % 90) - 45}px`,
}));

export function Confetti() {
  return (
    <div aria-hidden="true" className={styles.confetti}>
      {PIECES.map((style, i) => (
        <span key={i} style={style as CSSProperties} />
      ))}
    </div>
  );
}
