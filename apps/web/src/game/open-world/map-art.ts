/**
 * What the island's baked map covers (no React, no three). The picture itself is painted by
 * scripts/map/paint.ts and written by scripts/map/bake.mjs; nothing paints at play time.
 */
import type { campaign } from "@lofi/game-core";

type Chapter = campaign.ChapterWorld;

export interface MapBounds {
  /** The picture's top left (m: west, north) and its side (m). */
  minX: number;
  minZ: number;
  size: number;
}

/** What the picture covers: the chapter's field. */
export function mapBounds(chapter: Pick<Chapter, "world">): MapBounds {
  const f = chapter.world.field;
  return { minX: f.originXMilli / 1000, minZ: f.originZMilli / 1000, size: (Math.max(f.cellsX, f.cellsZ) * f.cellMilli) / 1000 };
}
