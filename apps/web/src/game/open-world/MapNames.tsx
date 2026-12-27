import { CAMPAIGN_MAP } from "./campaign-map-manifest";
import styles from "./map-names.module.css";

/** The districts' names over the island's picture (its parent is positioned and exactly as big). Decorative: list the places in text too. */
export function MapNames() {
  const { bounds, names } = CAMPAIGN_MAP;
  return (
    <div aria-hidden="true" className={styles.names}>
      {names.map((n) => (
        <span key={n.name} className={styles.name} style={{ left: `${(((n.x - bounds.minX) / bounds.size) * 100).toFixed(2)}%`, top: `${(((n.z - bounds.minZ) / bounds.size) * 100).toFixed(2)}%` }}>
          {n.name}
        </span>
      ))}
    </div>
  );
}
