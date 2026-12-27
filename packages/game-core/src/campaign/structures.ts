/**
 * Campaign: structures. A chapter authors its buildings and props as StructureDefs (metres
 * turned to mm, a kind, a facing); this places them on the terrain, checks the layout and
 * turns them into open-world colliders.
 *
 * Kinds (buildings.ts StructureKind) stand at fixed footprints, which the models are fitted to
 * (house variants 0-3 are house-a..d, stall variants 0-1 fruit and cloth), plus "block"s, drawn
 * from their size alone (containers, the crane, the relay mast, the lighthouse, sea stacks, pump
 * sheds, walls...).
 *
 * Placing: a structure stands at the lowest ground under its footprint (a boat floats at the
 * water). The layout is checked as it's placed, in order; a structure that breaks a rule is
 * left out and reported in `skipped` (the chapter's test expects none):
 *   - it keeps ROAD_CLEAR_SOLID_MILLI (solid) or ROAD_CLEAR_PROP_MILLI (a prop) past a road's corridor
 *   - a solid keeps SOLID_GAP_MILLI from every other solid it shares heights with, and
 *     PROP_GAP_MILLI from props; a solid keeps RESERVED_CLEAR_MILLI from reserved points
 *     (spawns, beacons, vehicle spots)
 *   - it stands on dry ground no more uneven than MAX_UNEVEN_MILLI (a boat: on water; natural
 *     rock, `rock`: on whatever is under it, the sea floor or a slope, however uneven)
 * Ground decals (the plaza disc, launch pads, aprons) and overhead dressing (pipes, a
 * lifted beam or boom) are never checked against anything.
 *
 * Climbable kinds (hut, lifeguard, lookout, tower, tank, gantry) get a ladder and a
 * standable top (topOf): solid up to the top, what stands on it
 * (a hut's walls) up to full height, and the top a platform.
 */
import { type Area, type ColliderDefs, FLAG_ALL, GROUND_ANCHOR_MILLI, type PlatformDef, type SolidDef, boxArea, circleArea, rectArea } from "../open-world/colliders";
import { type Field, heightAt } from "../open-world/field";
import {
  type Climb,
  type ClimbTop,
  FACE_DIRS,
  HUT_DECK_MILLI,
  HUT_PORCH_MILLI,
  LADDER_HALF_WIDTH_MILLI,
  LADDER_STANDOFF_MILLI,
  LIFEGUARD_CABIN_FRONT_MILLI,
  LIFEGUARD_DECK_MILLI,
  LOOKOUT_DECK_MILLI,
  type RectMilli,
  type StructureKind as IslandKind,
  insideClimbTop,
} from "./buildings";
import { floorDiv, lengthMilli } from "./imath";
import type { Road } from "./roads";

export type { Climb, ClimbTop } from "./buildings";

export type Facing = 0 | 1 | 2 | 3;

/** Blocks: shapes drawn from their size, with no model of their own. */
export type BlockKind =
  | "containers"
  | "crane"
  | "crane-boom"
  | "relay-mast"
  | "antenna"
  | "lighthouse"
  | "sea-stack"
  | "pump-shed"
  | "fuel-pump"
  | "gate-pillar"
  | "gate-beam"
  | "wall"
  | "barrier"
  | "wreck"
  | "debris"
  | "rock";

export type CampaignStructureKind = IslandKind | "block";

/** A structure as a chapter authors it (mm). */
export interface StructureDef {
  kind: CampaignStructureKind;
  /** A block's kind (blocks only). */
  block?: BlockKind;
  district: string | null;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  facing: Facing;
  variant: number;
  shape: "box" | "cylinder";
  solid: boolean;
  /** For a climbable kind: the world face its ladder is on (it gets a ladder and a standable top). */
  ladder?: Facing;
  /** How far over the ground its base is (an overhead boom or beam), mm. */
  lift?: number;
  /**
   * Natural rock (a basalt column, a rock wall): it stands on the lowest ground under it, the sea
   * floor or a slope, however uneven (no dry or even check); every other check still holds.
   */
  rock?: boolean;
  /** Its top's height (mm), whatever ground it stands on: its height is what's left over its base (natural rock with a level top). */
  top?: number;
}

/** A placed structure: island.Structure's fields (so the renderer can fit the same models) plus the campaign's. */
export interface CampaignStructure {
  id: string;
  kind: CampaignStructureKind;
  block: BlockKind | null;
  district: string | null;
  shape: "box" | "cylinder";
  x: number;
  z: number;
  /** Base height (mm): the lowest ground under the footprint (the water for a boat), plus its lift. */
  y: number;
  w: number;
  d: number;
  h: number;
  facing: Facing;
  solid: boolean;
  variant: number;
  lift: number;
}

export interface Archetype {
  w: number;
  d: number;
  h: number;
  shape: "box" | "cylinder";
  solid: boolean;
  climbable: boolean;
}

const a = (w: number, d: number, h: number, shape: "box" | "cylinder", solid: boolean, climbable = false): Archetype => ({ w: w * 1000, d: d * 1000, h: h * 1000, shape, solid, climbable });

/**
 * Each kind's footprint and height (the models are fitted to them), and whether it is solid,
 * round and climbable.
 */
export const ARCHETYPES: Readonly<Record<IslandKind, Archetype>> = {
  rocket: a(6.4, 6.4, 24, "cylinder", true),
  gantry: a(2.4, 2.4, 20, "box", true, true),
  plaza: a(42, 42, 0.3, "cylinder", false),
  "launch-pad": a(5, 5, 0.25, "cylinder", false),
  lamp: a(0.5, 0.5, 4.8, "cylinder", false),
  flag: a(0.4, 0.4, 7, "cylinder", false),
  house: a(7, 6, 6.5, "box", true),
  stall: a(3.2, 2.4, 3.2, "box", true),
  fountain: a(4, 4, 1.4, "cylinder", true),
  crate: a(2.4, 2.4, 2.4, "box", true),
  hut: a(5, 5, 5, "box", true, true),
  cairn: a(3, 3, 3, "cylinder", false),
  boat: a(2.2, 5.5, 1.2, "box", false),
  lifeguard: a(2.4, 2.4, 5.4, "box", true, true),
  hangar: a(14, 20, 9, "box", true),
  tower: a(5, 5, 16, "box", true, true),
  plane: a(12, 10, 3, "box", true),
  runway: a(12, 86, 0.08, "box", false),
  helipad: a(12, 12, 0.12, "cylinder", false),
  windsock: a(0.4, 0.4, 6, "cylinder", false),
  tank: a(9, 9, 9, "cylinder", true, true),
  stack: a(2.4, 2.4, 14, "cylinder", true),
  pipe: a(17, 1, 5, "box", false),
  shed: a(8, 6, 5, "box", true),
  lookout: a(3, 3, 7.2, "box", true, true),
  apron: a(16, 74, 0.06, "box", false),
  barrels: a(2.4, 2.4, 1.2, "cylinder", true),
};

/** Flat ground markings: never checked against anything. */
export const DECALS: ReadonlySet<CampaignStructureKind> = new Set<CampaignStructureKind>(["plaza", "launch-pad", "runway", "helipad", "apron"]);

/** A prop lifted at least this far is overhead dressing (a beam, a boom): never checked either. */
export const OVERHEAD_LIFT_MILLI = 4500;

/** Whether a structure is left out of the layout checks: decals, overhead pipes, lifted props. */
export function unchecked(def: Pick<StructureDef, "kind" | "solid" | "lift">): boolean {
  return DECALS.has(def.kind) || def.kind === "pipe" || (!def.solid && (def.lift ?? 0) >= OVERHEAD_LIFT_MILLI);
}

/** A solid keeps this far from other solids (mm), and this far from props. */
export const SOLID_GAP_MILLI = 1000;
export const PROP_GAP_MILLI = 300;
/** Past a road's corridor (its half width), a solid keeps this much clear, a prop this much (mm). */
export const ROAD_CLEAR_SOLID_MILLI = 1500;
export const ROAD_CLEAR_PROP_MILLI = 500;
/** A solid keeps this far from a reserved point (a spawn, a beacon, a vehicle spot), mm. */
export const RESERVED_CLEAR_MILLI = 5000;
/** The ground under a footprint may rise this much over its lowest point (mm). */
export const MAX_UNEVEN_MILLI = 2500;
/** A structure's ground must be this far over the water (mm); a boat's this far under it. */
export const DRY_MILLI = 200;
export const BOAT_DEPTH_MILLI = 400;

/** A top's rim keeps a body's centre this far in, mm. */
const TOP_RIM_MILLI = 300;
/** The control tower's roof disc, mm. */
const TOWER_TOP_MILLI = 4200;
/** A body's radius (the open-world rules' bodyRadiusMilli), mm. */
const BODY_RADIUS_MILLI = 350;

/** A structure's footprint on the ground. */
export function footprintOf(s: { shape: "box" | "cylinder"; x: number; z: number; w: number; d: number; facing: Facing }): Area {
  if (s.shape === "cylinder") return circleArea(s.x, s.z, floorDiv(s.w, 2));
  return boxArea(s.x, s.z, s.w, s.d, s.facing);
}

function boxOf(area: Area): { minX: number; maxX: number; minZ: number; maxZ: number } {
  if (area.shape === "cylinder") return { minX: area.x - area.radius, maxX: area.x + area.radius, minZ: area.z - area.radius, maxZ: area.z + area.radius };
  return area;
}

/** How far (x, z) is from an area (0 inside it), mm. */
export function distanceToArea(area: Area, x: number, z: number): number {
  if (area.shape === "cylinder") return Math.max(0, lengthMilli(x - area.x, z - area.z) - area.radius);
  return lengthMilli(Math.max(area.minX - x, 0, x - area.maxX), Math.max(area.minZ - z, 0, z - area.maxZ));
}

/** Whether two areas come within `gap` of each other (touching counts). */
export function areasMeet(p: Area, q: Area, gap: number): boolean {
  if (p.shape === "cylinder" && q.shape === "cylinder") return lengthMilli(p.x - q.x, p.z - q.z) <= p.radius + q.radius + gap;
  if (p.shape === "cylinder") return distanceToArea(q, p.x, p.z) <= p.radius + gap;
  if (q.shape === "cylinder") return distanceToArea(p, q.x, q.z) <= q.radius + gap;
  return p.minX <= q.maxX + gap && q.minX <= p.maxX + gap && p.minZ <= q.maxZ + gap && q.minZ <= p.maxZ + gap;
}

/** The points the ground is sampled at under a footprint: the centre and its corners (a cylinder: four points on its rim). */
function groundSamples(area: Area): [number, number][] {
  if (area.shape === "cylinder") {
    const r = area.radius;
    return [
      [area.x, area.z],
      [area.x - r, area.z],
      [area.x + r, area.z],
      [area.x, area.z - r],
      [area.x, area.z + r],
    ];
  }
  return [
    [floorDiv(area.minX + area.maxX, 2), floorDiv(area.minZ + area.maxZ, 2)],
    [area.minX, area.minZ],
    [area.maxX, area.minZ],
    [area.minX, area.maxZ],
    [area.maxX, area.maxZ],
  ];
}

/* ------------------------------------------------------------------ climbs */

/** Local (x, z) offsets (front = +z) turned to the world by a facing (quarter turns). */
function turnLocal(facing: Facing, x: number, z: number): [number, number] {
  switch (facing) {
    case 1:
      return [z, -x];
    case 2:
      return [-x, -z];
    case 3:
      return [-z, x];
    default:
      return [x, z];
  }
}

function localRect(st: CampaignStructure, minX: number, maxX: number, minZ: number, maxZ: number): RectMilli {
  const [ax, az] = turnLocal(st.facing, minX, minZ);
  const [bx, bz] = turnLocal(st.facing, maxX, maxZ);
  return { minX: st.x + Math.min(ax, bx), maxX: st.x + Math.max(ax, bx), minZ: st.z + Math.min(az, bz), maxZ: st.z + Math.max(az, bz) };
}

function topOf(st: CampaignStructure): { top: ClimbTop; blocks: RectMilli[] } {
  const box = (w: number, y: number): ClimbTop => ({ shape: "box", x: st.x, z: st.z, w, d: w, y });
  switch (st.kind) {
    case "tank":
      return { top: { shape: "cylinder", x: st.x, z: st.z, w: st.w - 1000, d: st.w - 1000, y: st.y + st.h }, blocks: [] };
    case "tower":
      return { top: { shape: "cylinder", x: st.x, z: st.z, w: TOWER_TOP_MILLI, d: TOWER_TOP_MILLI, y: st.y + st.h }, blocks: [] };
    case "gantry":
      return { top: box(st.w - 2 * 100, st.y + st.h), blocks: [] };
    case "lookout":
      return { top: box(2800, st.y + LOOKOUT_DECK_MILLI), blocks: [] };
    case "lifeguard": {
      const hw = floorDiv(st.w, 2);
      const hd = floorDiv(st.d, 2);
      const deck = localRect(st, -(hw - TOP_RIM_MILLI), hw - TOP_RIM_MILLI, LIFEGUARD_CABIN_FRONT_MILLI + BODY_RADIUS_MILLI, hd - TOP_RIM_MILLI);
      const top: ClimbTop = {
        shape: "box",
        x: floorDiv(deck.minX + deck.maxX, 2),
        z: floorDiv(deck.minZ + deck.maxZ, 2),
        w: deck.maxX - deck.minX,
        d: deck.maxZ - deck.minZ,
        y: st.y + LIFEGUARD_DECK_MILLI,
      };
      return { top, blocks: [localRect(st, -hw, hw, -hd, LIFEGUARD_CABIN_FRONT_MILLI)] };
    }
    case "hut": {
      const hw = floorDiv(st.w, 2);
      const hd = floorDiv(st.d, 2);
      const back = hd - HUT_PORCH_MILLI;
      const porch = localRect(st, -(hw - TOP_RIM_MILLI), hw - TOP_RIM_MILLI, back + BODY_RADIUS_MILLI, hd - TOP_RIM_MILLI);
      const top: ClimbTop = {
        shape: "box",
        x: floorDiv(porch.minX + porch.maxX, 2),
        z: floorDiv(porch.minZ + porch.maxZ, 2),
        w: porch.maxX - porch.minX,
        d: porch.maxZ - porch.minZ,
        y: st.y + HUT_DECK_MILLI,
      };
      return { top, blocks: [localRect(st, -hw, hw, -hd, back)] };
    }
    default:
      throw new Error(`campaign: a ${st.kind} has no top to climb to`);
  }
}

function climbFor(field: Field, st: CampaignStructure, index: number, facing: Facing): Climb {
  const { top, blocks } = topOf(st);
  const [nx, nz] = FACE_DIRS[facing]!;
  // How far the face is from the centre: the footprint's half-extent on the ladder's axis (w
  // and d swap on odd facings; island only climbs square footprints, where it's the same).
  const halfX = st.shape === "cylinder" ? floorDiv(st.w, 2) : floorDiv(st.facing % 2 === 1 ? st.d : st.w, 2);
  const halfZ = st.shape === "cylinder" ? floorDiv(st.w, 2) : floorDiv(st.facing % 2 === 1 ? st.w : st.d, 2);
  const reach = nx !== 0 ? halfX : halfZ;
  const faceX = st.x + nx * reach;
  const faceZ = st.z + nz * reach;
  const out = BODY_RADIUS_MILLI + LADDER_STANDOFF_MILLI;
  const x = faceX + nx * out;
  const z = faceZ + nz * out;
  let inset = 0;
  while (inset < 2 * reach && !insideClimbTop(top, faceX - nx * inset, faceZ - nz * inset, -150)) inset += 50;
  return {
    id: `climb-${st.id}`,
    structure: st.id,
    structureIndex: index,
    top,
    blocks,
    ladder: {
      facing,
      faceX,
      faceZ,
      x,
      z,
      bottom: heightAt(field, x, z),
      top: top.y,
      topX: faceX - nx * inset,
      topZ: faceZ - nz * inset,
      halfWidth: LADDER_HALF_WIDTH_MILLI,
    },
  };
}

/* ------------------------------------------------------------------ placing */

export interface ReservedPoint {
  id: string;
  x: number;
  z: number;
}

export interface Skipped {
  def: StructureDef;
  reason: string;
}

export interface PlacedStructures {
  structures: CampaignStructure[];
  climbs: Climb[];
  skipped: Skipped[];
}

function roadClearance(area: Area, roads: readonly Road[]): { road: Road; distance: number } | null {
  const box = boxOf(area);
  let worst: { road: Road; distance: number } | null = null;
  for (const road of roads) {
    const reach = road.halfWidthMilli + ROAD_CLEAR_SOLID_MILLI + 4000;
    for (let i = 0; i < road.xs.length; i += 1) {
      const x = road.xs[i]!;
      const z = road.zs[i]!;
      if (x < box.minX - reach || x > box.maxX + reach || z < box.minZ - reach || z > box.maxZ + reach) continue;
      const d = distanceToArea(area, x, z) - road.halfWidthMilli;
      if (worst === null || d < worst.distance) worst = { road, distance: d };
    }
  }
  return worst;
}

/**
 * Places the chapter's structures on the field in order (see the file comment for the rules).
 * A boat floats at `waterMilli`; everything else stands at the lowest ground under it.
 */
export function placeStructures(field: Field, waterMilli: number, defs: readonly StructureDef[], roads: readonly Road[], reserved: readonly ReservedPoint[]): PlacedStructures {
  const structures: CampaignStructure[] = [];
  const climbs: Climb[] = [];
  const skipped: Skipped[] = [];
  const areas: Area[] = [];
  const free: boolean[] = [];
  const counters = new Map<string, number>();
  for (const def of defs) {
    const area = footprintOf(def);
    const decal = unchecked(def);
    const lift = def.lift ?? 0;
    const samples = groundSamples(area).map(([x, z]) => heightAt(field, x, z));
    const low = Math.min(...samples);
    const high = Math.max(...samples);
    const skip = (reason: string): void => {
      skipped.push({ def, reason });
    };
    if (def.kind === "boat") {
      if (high > waterMilli - BOAT_DEPTH_MILLI) {
        skip(`not afloat (ground ${high} mm)`);
        continue;
      }
    } else if (def.rock !== true) {
      if (low < waterMilli + DRY_MILLI) {
        skip(`in the water (ground ${low} mm)`);
        continue;
      }
      if (high - low > MAX_UNEVEN_MILLI) {
        skip(`on uneven ground (${high - low} mm)`);
        continue;
      }
    }
    const y = (def.kind === "boat" ? waterMilli : low) + lift;
    const h = def.top !== undefined ? def.top - y : def.h;
    if (h <= 0) {
      skip(`its top ${def.top} mm not over its base ${y} mm`);
      continue;
    }
    if (!decal) {
      const clear = roadClearance(area, roads);
      const need = def.solid ? ROAD_CLEAR_SOLID_MILLI : ROAD_CLEAR_PROP_MILLI;
      if (clear !== null && clear.distance < need) {
        skip(`on ${clear.road.id} (${clear.distance} mm past its edge)`);
        continue;
      }
      if (def.solid) {
        const hit = reserved.find((p) => distanceToArea(area, p.x, p.z) < RESERVED_CLEAR_MILLI);
        if (hit) {
          skip(`by reserved point ${hit.id}`);
          continue;
        }
      }
      let clash = -1;
      for (let j = 0; j < structures.length && clash < 0; j += 1) {
        const o = structures[j]!;
        if (free[j]) continue;
        if (!def.solid && !o.solid) continue;
        if (y >= o.y + o.h || o.y >= y + h) continue;
        if (areasMeet(area, areas[j]!, def.solid && o.solid ? SOLID_GAP_MILLI : PROP_GAP_MILLI)) clash = j;
      }
      if (clash >= 0) {
        skip(`against ${structures[clash]!.id}`);
        continue;
      }
    }
    const name = `${def.district ?? "wild"}:${def.block ?? def.kind}`;
    const n = (counters.get(name) ?? 0) + 1;
    counters.set(name, n);
    const st: CampaignStructure = {
      id: `${name}-${n}`,
      kind: def.kind,
      block: def.block ?? null,
      district: def.district,
      shape: def.shape,
      x: def.x,
      z: def.z,
      y,
      w: def.w,
      d: def.d,
      h,
      facing: def.facing,
      solid: def.solid,
      variant: def.variant,
      lift,
    };
    const index = structures.length;
    structures.push(st);
    areas.push(area);
    free.push(decal);
    if (def.ladder !== undefined) climbs.push(climbFor(field, st, index, def.ladder));
  }
  return { structures, climbs, skipped };
}

/* ------------------------------------------------------------------ colliders */

/**
 * The structures' colliders: a solid structure is a solid
 * from the ground (or its lift) to its top, stopping bodies, sight and swimmers; a climbable one
 * is solid up to its standable top, plus what stands on it up to full height, and its top is a
 * platform. Every collider's tag is its structure's index.
 */
export function structureColliders(structures: readonly CampaignStructure[], climbs: readonly Climb[]): Required<Pick<ColliderDefs, "solids" | "platforms">> {
  const solids: SolidDef[] = [];
  const platforms: PlatformDef[] = [];
  const climbOf = new Map<number, Climb>();
  for (const c of climbs) climbOf.set(c.structureIndex, c);
  structures.forEach((s, index) => {
    if (!s.solid) return;
    const area = footprintOf(s);
    const yMin = s.lift > 0 ? s.y : GROUND_ANCHOR_MILLI;
    const full = s.y + s.h;
    const climb = climbOf.get(index);
    if (!climb) {
      solids.push({ area, yMin, yMax: full, flags: FLAG_ALL, tag: index });
      return;
    }
    solids.push({ area, yMin, yMax: Math.min(climb.top.y, full), flags: FLAG_ALL, tag: index });
    for (const r of climb.blocks) {
      if (area.shape !== "box") throw new Error(`campaign: ${s.id} has blocks on a round footprint`);
      const clipped = rectArea(Math.max(r.minX, area.minX), Math.min(r.maxX, area.maxX), Math.max(r.minZ, area.minZ), Math.min(r.maxZ, area.maxZ));
      solids.push({ area: clipped, yMin, yMax: full, flags: FLAG_ALL, tag: index });
    }
    const t = climb.top;
    platforms.push({ area: t.shape === "cylinder" ? circleArea(t.x, t.z, floorDiv(t.w, 2)) : boxArea(t.x, t.z, t.w, t.d), y: t.y, tag: index });
  });
  return { solids, platforms };
}
