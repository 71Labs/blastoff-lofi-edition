import styles from "./sheet-dialog.module.css";

/**
 * The shared pieces for a sheet's content (sheet-dialog.module.css): `group` (a section),
 * `card` (an inner kit panel), `rows` (a card's children divided by hairlines) and `tag`.
 */
export const sheetClasses = {
  group: styles.group,
  card: styles.card,
  rows: styles.rows,
  tag: styles.tag,
} as const;
