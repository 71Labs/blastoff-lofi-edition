/**
 * Open world: a world is its heightfield, what stands on it, its water level and its rules,
 * passed to every query (no module-level sizes, no singletons). Build one with
 * createOpenWorld({ field, colliders: buildColliders(field, defs), waterMilli, rules }).
 */
import { type ColliderDefs, type Colliders, buildColliders } from "./colliders";
import { type Field, createField } from "./field";
import { OPEN_WORLD_RULES_V1, type OpenWorldRules } from "./rules";

export { buildColliders } from "./colliders";

export interface OpenWorld {
  field: Field;
  colliders: Colliders;
  /** The water surface (mm): the sea, rivers and pools share it. Terrain under it is water. */
  waterMilli: number;
  rules: Readonly<OpenWorldRules>;
}

export interface OpenWorldSpec {
  field: Field;
  /** Indexed colliders, or their definitions (indexed on the field's 8 m buckets). */
  colliders?: Colliders | ColliderDefs;
  waterMilli?: number;
  rules?: Readonly<OpenWorldRules>;
}

function isIndexed(c: Colliders | ColliderDefs): c is Colliders {
  return "solidBuckets" in c;
}

/** A world from its parts: the field checked, colliders indexed when given as definitions. */
export function createOpenWorld(spec: OpenWorldSpec): OpenWorld {
  const field = createField(spec.field);
  const colliders = spec.colliders === undefined ? buildColliders(field, {}) : isIndexed(spec.colliders) ? spec.colliders : buildColliders(field, spec.colliders);
  const waterMilli = spec.waterMilli ?? 0;
  if (!Number.isInteger(waterMilli)) throw new RangeError("open world: the water level must be whole millimetres");
  return { field, colliders, waterMilli, rules: spec.rules ?? OPEN_WORLD_RULES_V1 };
}
