/**
 * Which buildings' full models are wanted first. The island opens once those round you are in, and
 * those round every beacon you've lit, since you can travel there at once (OpenStructures); the
 * rest stand as their far copies until their turn (building-detail.ts).
 *
 * No React and no DOM.
 */
import type { campaign } from "@lofi/game-core";
import type { CullRange } from "@/game/scene/culled-instances";
import { PROPS } from "@/game/scene/structure-atlas";
import { placeStructureModel, type ModelPlacement, type StructureModelId } from "@/game/scene/structure-models";
import type { OpenSettings } from "./settings";

/** A structure this tall (mm) or taller is a landmark: it draws across the island. */
const LANDMARK_MILLI = 12_000;

/** The island opens with every full model you'd see within this far (m) of those places. */
export const HEAD_START = 60;

/** A campaign structure of an island kind as campaign.Structure (null for a greybox block). */
export function islandStructure(s: campaign.CampaignStructure): campaign.Structure | null {
  if (s.kind === "block") return null;
  return { id: s.id, kind: s.kind, shape: s.shape, x: s.x, z: s.z, y: s.y, w: s.w, d: s.d, h: s.h, facing: s.facing, solid: s.solid, variant: s.variant };
}

export interface Placed {
  placement: ModelPlacement;
  range: CullRange;
}
export type Placements = ReadonlyMap<StructureModelId, readonly Placed[]>;

export function placementsByModel(ch: Pick<campaign.ChapterWorld, "structures" | "climbs">, cull: OpenSettings["cull"]): Placements {
  const climbs = new Map(ch.climbs.map((climb) => [climb.structureIndex, climb]));
  const byModel = new Map<StructureModelId, Placed[]>();
  ch.structures.forEach((s, index) => {
    const structure = islandStructure(s);
    if (!structure) return;
    const placement = placeStructureModel(structure, climbs.get(index));
    if (!placement) return;
    const range = s.h >= LANDMARK_MILLI ? cull.landmark : PROPS.has(placement.id) ? cull.prop : cull.structure;
    const list = byModel.get(placement.id) ?? [];
    list.push({ placement, range });
    byModel.set(placement.id, list);
  });
  return byModel;
}

/** How far (m) from (x, z) the nearest of these begins to show its full model: 0 or less, it does now. */
export function metresToFull(placed: readonly Placed[], x: number, z: number): number {
  let least = Number.POSITIVE_INFINITY;
  for (const { placement, range } of placed) {
    const at = placement.matrix.elements;
    least = Math.min(least, Math.hypot(at[12] - x, at[14] - z) - range.lodDistance);
  }
  return least;
}

/** The models, the ones you'd see in full soonest from (x, z) first. */
export function soonest(placements: Placements, x: number, z: number): StructureModelId[] {
  return [...placements]
    .map(([id, placed]) => ({ id, metres: metresToFull(placed, x, z) }))
    .sort((a, b) => a.metres - b.metres)
    .map((m) => m.id);
}

/** A place you can be the moment the island opens (m). */
export interface Place {
  readonly x: number;
  readonly z: number;
}

/** The models the island opens with: the ones you'd see in full round any of `places`. */
export function openingModels(placements: Placements, places: readonly Place[]): StructureModelId[] {
  return [...placements].filter(([, placed]) => places.some(({ x, z }) => metresToFull(placed, x, z) < HEAD_START)).map(([id]) => id);
}
