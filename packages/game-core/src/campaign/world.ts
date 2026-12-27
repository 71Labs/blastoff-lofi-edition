/**
 * Campaign: chapter worlds. buildChapter1() puts chapter 1 ("The Silent Beacon") together from
 * its control data: the terrain (terrain-gen.ts over chapters/ch1/terrain.ts), the structures
 * placed on it (structures.ts over chapters/ch1/structures.ts), the pier, and an open-world
 * OpenWorld (open-world/) to move and look in at the campaign's 60 Hz. Built once, then the
 * same object is handed back.
 *
 * `hash` pins the whole world (heights, ground, every collider): change it only on purpose,
 * with CH1_WORLD_VERSION.
 *
 * The world objects (objects.ts over chapters/ch1/interactables.ts: doors, crates and barrels) are
 * resolved on the world without them, then their solids (each on its own dynamic slot) are
 * appended after the structures' and the colliders indexed again: every collider before them is
 * exactly as it was, and the traversal and trials are resolved on the world without them.
 *
 * The bosses' furniture (bosses.ts over chapters/ch1/bosses.ts: the Rocket Dock's seals and the
 * Container Yard's drop sites, each a solid on its own dynamic slot, all off in a fresh state) is
 * resolved on the world with the objects and appended after their solids, the same way.
 *
 * The story (story.ts over chapters/ch1/story.ts: the crew and talk points, the dialogue, the
 * quests) is resolved on the finished world; it adds no colliders (the crew's bodies are the
 * sim's, not the world's), so the world's hash doesn't see it. Nor do the trials (Nima's course
 * and Juniper's driving courses on the roads) and the fishing shoals (fishing.ts over
 * chapters/ch1/fishing.ts), resolved on the finished world.
 */
import { type DeckDef, buildColliders } from "../open-world/colliders";
import { heightAt } from "../open-world/field";
import { standY } from "../open-world/footing";
import { OPEN_WORLD_RULES_V1, type OpenWorldRules, withTickHz } from "../open-world/rules";
import { type NavGrid, createNavGrid } from "../open-world/nav";
import { type OpenWorld, createOpenWorld } from "../open-world/world";
import { type ChapterBosses, resolveBosses, syncBosses } from "./bosses";
import { ch1BossDefs } from "./chapters/ch1/bosses";
import { ch1EncounterDefs } from "./chapters/ch1/encounters";
import { FOE_RULES_V1 } from "./combat";
import { type ChapterEncounters, resolveEncounters } from "./encounters";
import { CH1_DISTRICTS, CH1_LANDMARKS, type District, type Landmark } from "./chapters/ch1/districts";
import { CH1_BEACONS, CH1_START, CH1_VEHICLE_SPOTS, type Beacon, type Spawn, type VehicleSpot } from "./chapters/ch1/spawns";
import { CH1_PIERS, ch1StructureDefs } from "./chapters/ch1/structures";
import { CH1_TERRAIN } from "./chapters/ch1/terrain";
import { ch1TraversalDefs } from "./chapters/ch1/traversal";
import { CH1_FLAGS, ch1ObjectDefs } from "./chapters/ch1/interactables";
import { ch1TrialDefs } from "./chapters/ch1/trials";
import { FNV_SEED, fnvInts, hex8 } from "./imath";
import type { Road } from "./roads";
import { type ChapterObjects, resolveObjects, syncObjects } from "./objects";
import { type ChapterStory, resolveStory } from "./story";
import { ch1StoryDefs } from "./chapters/ch1/story";
import { ch1FishingDefs } from "./chapters/ch1/fishing";
import { type ChapterFishing, resolveFishing } from "./fishing";
import { type CampaignStructure, type Climb, type Skipped, placeStructures, structureColliders } from "./structures";
import { buildTerrain } from "./terrain-gen";
import { type Traversal, buildTraversal, traversalPlatforms } from "./traversal";
import type { TrialCourse } from "./trials";

/** Goes up with any change to the world's hash. */
export const CH1_WORLD_VERSION = "campaign-ch1-world-v5";

/** The campaign's tick rate. */
export const CAMPAIGN_TICK_HZ = 60;
export const CAMPAIGN_RULES: Readonly<OpenWorldRules> = Object.freeze(withTickHz(OPEN_WORLD_RULES_V1, CAMPAIGN_TICK_HZ));

/** A pier's top stands this far over the ground where it starts (or the water, whichever is higher), mm. */
const PIER_OVER_MILLI = 150;
const PIER_MIN_OVER_WATER_MILLI = 1000;

export interface Pier {
  id: string;
  a: { x: number; y: number; z: number };
  b: { x: number; y: number; z: number };
  halfWidth: number;
}

export interface ChapterWorld {
  /** The chapter ("ch1"): saves name it. */
  id: string;
  version: string;
  /** The world to move and look in (field, colliders, water, 60 Hz rules). */
  world: OpenWorld;
  districts: readonly District[];
  landmarks: readonly Landmark[];
  spawns: { start: Spawn; beacons: readonly Beacon[]; vehicles: readonly VehicleSpot[] };
  structures: CampaignStructure[];
  climbs: Climb[];
  /** Ladders (the climbs' and more), ledges, ziplines, jump pads, lifts and the decks they reach (traversal.ts; the sim in sim.ts). */
  traversal: Traversal;
  /** Timed courses of checkpoint rings (trials.ts; chapters/ch1/trials.ts): not part of the world's hash. */
  trials: TrialCourse[];
  /** Doors, levers, valves, crates, barrels, caches, fragments, audio logs and the beacons (objects.ts): their solids are the colliders' last, from objects.solidBase. */
  objects: ChapterObjects;
  /** The foes' camps and road patrols, and the bosses' fights (encounters.ts; chapters/ch1/encounters.ts): not part of the world's hash. */
  encounters: ChapterEncounters;
  /** The bosses' arenas: seals, drop sites, vents (bosses.ts): their solids are the colliders' last, from bosses.solidBase. */
  bosses: ChapterBosses;
  /** The nav grid the foes find their way on (open-world/nav.ts), built lazily on the world as a fresh state has its slots. */
  nav: NavGrid;
  /** The crew and talk points, the dialogue, the quests, the workbench's upgrades and the cosmetics (story.ts; chapters/ch1/npcs.ts, dialogue.ts, quests.ts): not part of the world's hash. */
  story?: ChapterStory;
  /** The fishing shoals and species (fishing.ts; chapters/ch1/fishing.ts): not part of the world's hash. */
  fishing?: ChapterFishing;
  piers: Pier[];
  roads: Road[];
  /** Signed distance to the coast per field vertex (mm, positive inland). */
  coast: Int32Array;
  /** Structures the layout left out (the chapter's test expects none). */
  skipped: Skipped[];
  /** FNV-1a of the heights, ground classes and every collider. */
  hash: string;
  /** How long the build took (ms) and each stage's share; not part of the world. */
  buildMs: number;
  timings: Record<string, number>;
}

const now = (): number => (typeof performance !== "undefined" ? performance.now() : 0);

/** The world's hash: heights, ground, then each solid, platform and deck (their shapes, spans, flags and tags). */
export function openWorldHash(w: OpenWorld): string {
  let h = fnvInts(FNV_SEED, w.field.heights);
  h = fnvInts(h, w.field.ground);
  const cs = w.colliders;
  for (const s of cs.solids) h = fnvInts(h, [s.round, s.minX, s.maxX, s.minZ, s.maxZ, s.x, s.z, s.radius, s.yMin, s.yMax, s.flags, s.slot, s.tag]);
  for (const p of cs.platforms) h = fnvInts(h, [p.round, p.minX, p.maxX, p.minZ, p.maxZ, p.x, p.z, p.radius, p.y, p.slot, p.tag]);
  for (const d of cs.decks) h = fnvInts(h, [d.ax, d.ay, d.az, d.bx, d.by, d.bz, d.halfWidth, d.tag]);
  return hex8(h);
}

/** Builds chapter 1's world from its control data (uncached: buildChapter1 caches it). */
export function buildChapter1World(): ChapterWorld {
  const t0 = now();
  const terrain = buildTerrain(CH1_TERRAIN);
  const field = terrain.field;
  const water = CH1_TERRAIN.waterMilli;
  let t = now();
  const reserved = [CH1_START, ...CH1_BEACONS, ...CH1_VEHICLE_SPOTS].map((p) => ({ id: p.id, x: p.x, z: p.z }));
  const placed = placeStructures(field, water, ch1StructureDefs(), terrain.roads, reserved);
  const timings: Record<string, number> = { ...terrain.timings, structures: now() - t };
  t = now();
  const piers: Pier[] = CH1_PIERS.map((p) => {
    const y = Math.max(heightAt(field, p.a.x, p.a.z), water + PIER_MIN_OVER_WATER_MILLI) + PIER_OVER_MILLI;
    return { id: p.id, a: { x: p.a.x, y, z: p.a.z }, b: { x: p.b.x, y, z: p.b.z }, halfWidth: p.halfWidth };
  });
  const decks: DeckDef[] = piers.map((p, i) => ({ a: p.a, b: p.b, halfWidth: p.halfWidth, tag: i }));
  const { solids, platforms } = structureColliders(placed.structures, placed.climbs);
  const traversalDefs = ch1TraversalDefs({ structures: placed.structures, heightAt: (x, z) => heightAt(field, x, z) });
  const extra = traversalPlatforms(traversalDefs, { field });
  const allPlatforms = [...platforms, ...extra.platforms];
  const bare = createOpenWorld({ field, colliders: buildColliders(field, { solids, platforms: allPlatforms, decks, slots: extra.slots }), waterMilli: water, rules: CAMPAIGN_RULES });
  const traversal = buildTraversal(traversalDefs, bare, placed.climbs, platforms.length);
  const trials = ch1TrialDefs({ traversal, standY: (x, z) => standY(bare, x, z), roads: terrain.roads });
  const objectDefs = ch1ObjectDefs({ structures: placed.structures, climbs: placed.climbs, traversal, piers, standY: (x, z) => standY(bare, x, z) });
  const objects = resolveObjects(objectDefs, { world: bare, beacons: CH1_BEACONS, lifts: traversal.lifts, solidBase: solids.length, slotBase: extra.slots });
  const withObjects = createOpenWorld({ field, colliders: buildColliders(field, { solids: [...solids, ...objects.solids], platforms: allPlatforms, decks, slots: extra.slots + objects.solids.length }), waterMilli: water, rules: CAMPAIGN_RULES });
  syncObjects(objects, withObjects, null);
  const bosses = resolveBosses(ch1BossDefs(CH1_FLAGS.vented), { world: withObjects, solidBase: solids.length + objects.solids.length, slotBase: extra.slots + objects.solids.length });
  const colliders = buildColliders(field, { solids: [...solids, ...objects.solids, ...bosses.solids], platforms: allPlatforms, decks, slots: extra.slots + objects.solids.length + bosses.solids.length });
  const world = createOpenWorld({ field, colliders, waterMilli: water, rules: CAMPAIGN_RULES });
  // The objects' and the bosses' slots as a fresh state has them (open doors' solids off, no seal, no container): the nav grid sees them so.
  syncObjects(objects, world, null);
  syncBosses(bosses, undefined, world, null);
  const nav = createNavGrid(world);
  const encounters = resolveEncounters(ch1EncounterDefs({ roads: terrain.roads, standY: (x, z) => standY(world, x, z) }), world, FOE_RULES_V1);
  timings.colliders = now() - t;
  t = now();
  const story = resolveStory(ch1StoryDefs({ traversal, piers, roads: terrain.roads }), world);
  const fishing = resolveFishing(ch1FishingDefs({ piers }), world);
  timings.story = now() - t;
  t = now();
  const hash = openWorldHash(world);
  timings.hash = now() - t;
  return {
    id: "ch1",
    version: CH1_WORLD_VERSION,
    world,
    districts: CH1_DISTRICTS,
    landmarks: CH1_LANDMARKS,
    spawns: { start: CH1_START, beacons: CH1_BEACONS, vehicles: CH1_VEHICLE_SPOTS },
    structures: placed.structures,
    climbs: placed.climbs,
    traversal,
    trials,
    objects,
    encounters,
    bosses,
    nav,
    story,
    fishing,
    piers,
    roads: terrain.roads,
    coast: terrain.coast,
    skipped: placed.skipped,
    hash,
    buildMs: now() - t0,
    timings,
  };
}

let cached: ChapterWorld | null = null;

/** Chapter 1's world, built on first use and then shared (treat it as read-only). */
export function buildChapter1(): ChapterWorld {
  cached ??= buildChapter1World();
  return cached;
}
