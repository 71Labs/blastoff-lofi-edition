/**
 * Campaign: world objects, loot and their state (the sim, sim.ts, runs them each tick; a chapter
 * authors them: chapters/ch1/interactables.ts). Integer millimetres, deterministic.
 *
 *   doors      a box solid on a dynamic slot spanning a wall opening (it stops bodies, cars and
 *              sight while shut; its slot is off while open). Interact opens and shuts it unless
 *              `requires` fails (locked); a linked door follows a flag instead (a lever's: set,
 *              the door is the other way from how the chapter starts it). A door never shuts on a
 *              body or a vehicle in it. Its bit says it's the other way from how it starts.
 *   levers     Interact toggles a flag (and the lever's bit); a valve is a held, one-way lever.
 *              Flags drive linked things: doors (`link`), lift power (`liftPower`: an unpowered
 *              lift neither moves nor answers a call), lights the client draws (`lights`), and
 *              rules (`rules`: a condition that fires effects once, "all three valves open" sets
 *              "pipeline-vented").
 *   crates     breakable: a strike (combat.ts: any light or heavy strike that reaches it,
 *              strikeProps) or a car ramming one (the sim's "ram" hook) breaks it and drops scrap
 *              where it stood, picked up by walking within dropPickupMilli.
 *   barrels    explosive: a strike or a ram lights it (knocked over: no longer solid), and after
 *              fuseMillis it blows: blastRadiusMilli round it the player takes up to
 *              blastPlayerDamage (falling off linearly with distance), vehicles up to
 *              blastVehicleDamage, crates break and standing barrels light on a chainFuseMillis
 *              fuse. A lit barrel's state is the tick it blows; barrels that blow on the same tick
 *              blow in index order, and a barrel a blast lights blows chainFuseMillis later.
 *   caches     Momo's: a held search gives scrap and counts toward the chapter's rule (the
 *              8th found gives a flask slot).
 *   fragments  signal fragments: walk-through pickups (any mode but driving).
 *   logs       audio logs: Interact plays one (an "audio-log" event with its id; text later).
 *   beacons    the chapter's six (chapter.spawns.beacons): Interact lights one (fast travel to
 *              it) and rests there: hp and flasks refilled, the respawn point set, every broken
 *              crate and blown barrel back and every camp not cleared back as it was (the sim's
 *              onRest hook: encounters.ts restEncounters), like a Souls bonfire; collected loot
 *              never is.
 *   cracked    a door of cracked rock (`blast`): Interact only says it's cracked; a barrel's blast
 *              reaching it sets its link flag, and it opens for good.
 *   specials   after the beacons: a crew flag (an outpost's: raised once its camp is cleared, an
 *              "outpost" event), a hatch (a way out, often one way: one bolted on its other side
 *              is `link`ed and only says so), a tin (a secret cache: a "tin" event).
 *   discovery  a place whose first visit sets its flag and raises a "discovery" event (its name).
 *   hints      what the client draws to hint at a secret (a crack, a glow): data only.
 *
 * The state is compact arrays by content index (state.props), plus state.inventory, state.flags,
 * state.respawn, state.hold and the player's hp. A fresh state's objects are all zero (nothing
 * open, broken, lit or taken), so the sim hashes them only once something has changed.
 */
import { type Area, FLAG_ALL, GROUND_ANCHOR_MILLI, type SolidDef, boxArea, circleArea, inShape, rectArea, setSlot } from "../open-world/colliders";
import { heightAt } from "../open-world/field";
import { FOOTING, groundFooting, standY } from "../open-world/footing";
import { aimToward, floorDiv, lengthMilli } from "../open-world/imath";
import { spawnBody } from "../open-world/move";
import { type VehicleRules, rimDistance, vehicleDiscs, vehicleShape, vehicleSpec } from "../open-world/vehicles";
import type { OpenWorld } from "../open-world/world";
import {
  type Condition,
  type Effect,
  FACING_CONE,
  type Interactable,
  type Inventory,
  type PointIndex,
  addItem,
  aimGap,
  bestInReach,
  buildPointIndex,
  checkCondition,
  hasFlag,
  pointsNear,
  setFlag,
} from "./interactables";
import type { CampaignWorldState, WorldEvent, WorldEventKind } from "./sim";
import { distanceToArea } from "./structures";
import type { TraversalLift, XYZ, XZ } from "./traversal";

/* ------------------------------------------------------------------ rules */

export interface ObjectRules {
  playerMaxHp: number;
  /** Flasks (and flask slots) a new game starts with (combat.ts drinks them). */
  startFlasks: number;
  /** Scrap lying on the ground and fragments are picked up within this (mm) horizontally, the feet within pickupRiseMilli. */
  dropPickupMilli: number;
  fragmentPickupMilli: number;
  pickupRiseMilli: number;
  /** Barrels: a lit one blows after fuseMillis (one a blast lights, chainFuseMillis). */
  fuseMillis: number;
  chainFuseMillis: number;
  /** A blast reaches blastRadiusMilli horizontally and blastRiseMilli up or down; damage falls off linearly to 0 at its edge. */
  blastRadiusMilli: number;
  blastRiseMilli: number;
  blastPlayerDamage: number;
  blastVehicleDamage: number;
  /** A car that rams a crate or a barrel keeps this share of its speed (permille), and takes no damage from it. */
  ramKeepPermille: number;
  /** Prop sizes (mm): a crate is a cube, a barrel a cylinder. */
  crateSizeMilli: number;
  barrelRadiusMilli: number;
  barrelHeightMilli: number;
  /** A door's thickness across its opening (mm). */
  doorThicknessMilli: number;
  /** Interactables: the feet within this of their level by default (mm). */
  interactRiseMilli: number;
}

export const OBJECT_RULES_V1: Readonly<ObjectRules> = Object.freeze({
  playerMaxHp: 100,
  startFlasks: 3,
  dropPickupMilli: 1000,
  fragmentPickupMilli: 1000,
  pickupRiseMilli: 1500,
  fuseMillis: 1200,
  chainFuseMillis: 200,
  blastRadiusMilli: 4000,
  blastRiseMilli: 3000,
  blastPlayerDamage: 60,
  blastVehicleDamage: 150,
  ramKeepPermille: 700,
  crateSizeMilli: 1000,
  barrelRadiusMilli: 350,
  barrelHeightMilli: 1100,
  doorThicknessMilli: 400,
  interactRiseMilli: 1500,
});

export interface ObjectTicks {
  fuse: number;
  chainFuse: number;
}

const ticksOf = (ms: number, hz: number): number => Math.max(1, Math.round((ms * hz) / 1000));

export function objectTicks(rules: Readonly<ObjectRules>, hz: number): ObjectTicks {
  return { fuse: ticksOf(rules.fuseMillis, hz), chainFuse: ticksOf(rules.chainFuseMillis, hz) };
}

/* ------------------------------------------------------------------ what a chapter authors (mm) */

export type DoorStyle = "door" | "gate" | "blast-gate" | "cracked";

/** A door across a wall opening from a to b (along x or z; its ends against the opening's sides), h tall over the ground there. */
export interface DoorDef {
  id: string;
  district: string | null;
  a: XZ;
  b: XZ;
  h: number;
  style: DoorStyle;
  requires?: Condition;
  lockedPrompt?: string;
  /** Worked from elsewhere: while this flag is set the door is the other way from how it starts. */
  link?: string;
  /** It starts open (default shut). */
  open?: boolean;
  /** Cracked rock: a barrel's blast reaching it sets its `link` flag (it must have one), opening it for good; Interact only says lockedPrompt. */
  blast?: boolean;
}

/** A lever (toggles `flag`) or a valve (held, one way: sets it). y: its floor (default the ground or deck there). */
export interface LeverDef {
  id: string;
  kind: "lever" | "valve";
  district: string | null;
  x: number;
  z: number;
  y?: number;
  flag: string;
  prompt: string;
  requires?: Condition;
  lockedPrompt?: string;
  holdTicks?: number;
  /** One way: a lever that only sets its flag, once (the relay feed, cut). */
  once?: boolean;
}

/** A crate or barrel standing at (x, z) on the ground (or y: a deck, a top). */
export interface PropDef {
  id: string;
  district: string | null;
  x: number;
  z: number;
  y?: number;
  /** A crate's scrap. */
  scrap?: number;
}

export interface CacheDef {
  id: string;
  district: string | null;
  x: number;
  z: number;
  y?: number;
  scrap: number;
}

/** A signal fragment: where a body's feet are to take it (y default the ground there; `swim`: a swimmer's under the water there). */
export interface FragmentDef {
  id: string;
  district: string | null;
  /** Where it is, for the map ("Relay mast top"). */
  where: string;
  x: number;
  z: number;
  y?: number;
  swim?: boolean;
}

export interface LogDef {
  id: string;
  district: string | null;
  x: number;
  z: number;
  y?: number;
  title: string;
  /** A key it gives ("the Motor Pool's"), its id. */
  key?: string;
}

/** Effects fired once, the first tick `when` holds. */
export interface ObjectRuleDef {
  id: string;
  when: Condition;
  effects: Effect[];
}

/** A lift (traversal id) that runs only while `flag` is set. */
export interface LiftPowerDef {
  lift: string;
  flag: string;
}

/** A light the client draws while `flag` is set (floodlights, a lamp). */
export interface LightDef {
  id: string;
  flag: string;
  x: number;
  y: number;
  z: number;
}

/** A crew flag, a hatch or a secret tin: an interactable with its own prompt and effects (y: its floor, default the ground or deck there). */
export interface SpecialDef {
  id: string;
  kind: "crew-flag" | "hatch" | "tin";
  district: string | null;
  x: number;
  z: number;
  y?: number;
  prompt: string;
  promptOn?: string;
  lockedPrompt?: string;
  requires?: Condition;
  /** Worked from elsewhere (a hatch bolted on its other side): pressing it only says lockedPrompt. */
  link?: string;
  holdTicks?: number;
  once?: boolean;
  /** Default 1200 mm. */
  radius?: number;
  /** Default 45 (over a log, under a cache). */
  priority?: number;
  effects: Effect[];
}

/** A place whose first visit is a discovery: its flag set and a "discovery" event (text: its name). The feet within minY..maxY. */
export interface DiscoveryDef {
  id: string;
  name: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
  flag: string;
}

/** What the client draws to hint at a secret: a crack in a wall (w x h, its face looking `yaw`), a glow (radius w) seeping out. */
export interface HintDef {
  id: string;
  kind: "crack" | "glow";
  /** What it gives away (a door's or an interactable's id). */
  at: string;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  /** The way its face looks (an aim step, 256 a turn). */
  yaw: number;
}

export interface ObjectDefs {
  doors: readonly DoorDef[];
  levers: readonly LeverDef[];
  crates: readonly PropDef[];
  barrels: readonly PropDef[];
  caches: readonly CacheDef[];
  fragments: readonly FragmentDef[];
  logs: readonly LogDef[];
  rules: readonly ObjectRuleDef[];
  liftPower: readonly LiftPowerDef[];
  lights: readonly LightDef[];
  specials?: readonly SpecialDef[];
  discoveries?: readonly DiscoveryDef[];
  hints?: readonly HintDef[];
}

/* ------------------------------------------------------------------ resolved */

export interface DoorObject {
  id: string;
  district: string | null;
  style: DoorStyle;
  /** Its interactable (its bit there: 1 open). */
  interactable: number;
  slot: number;
  /** Its solid (an index into the world's colliders.solids). */
  solid: number;
  area: Area;
  a: XZ;
  b: XZ;
  /** The ground at its foot and its height (mm). */
  y: number;
  h: number;
  link: string | null;
  /** How it starts (its bit set: the other way). */
  initialOpen: boolean;
  /** Cracked rock: a blast reaching it sets its link flag. */
  blast: boolean;
}

export interface PropObject {
  id: string;
  kind: "crate" | "barrel";
  district: string | null;
  x: number;
  y: number;
  z: number;
  area: Area;
  h: number;
  slot: number;
  solid: number;
  scrap: number;
}

export interface FragmentObject {
  id: string;
  district: string | null;
  where: string;
  x: number;
  y: number;
  z: number;
}

export interface BeaconObject {
  id: string;
  name: string;
  district: string;
  /** Its interactable (its bit: lit). */
  interactable: number;
  /** Where the beacon stands, and where a body arrives (fast travel, respawn). */
  at: XYZ;
  spot: XYZ;
}

export interface ChapterObjects {
  rules: Readonly<ObjectRules>;
  /** Doors, levers and valves, caches, logs, beacons, specials (in that order). */
  interactables: Interactable[];
  doors: DoorObject[];
  crates: PropObject[];
  barrels: PropObject[];
  fragments: FragmentObject[];
  beacons: BeaconObject[];
  objectRules: ObjectRuleDef[];
  /** Per traversal lift: the flag that powers it, or null (always). */
  liftPower: (string | null)[];
  lights: LightDef[];
  /** Places whose first visit is a discovery. */
  discoveries: DiscoveryDef[];
  /** Hints at secrets for the client to draw. */
  hints: HintDef[];
  /** The interactables (by pos), the crates then the barrels (crate k is k, barrel k is crates.length + k), the fragments. */
  interactableIndex: PointIndex;
  maxRadius: number;
  propIndex: PointIndex;
  fragmentIndex: PointIndex;
  /** The solids the objects add after the world's own (from solidBase) and their dynamic slots (from slotBase). */
  solids: SolidDef[];
  solidBase: number;
  slotBase: number;
  /** Per added solid (its index - solidBase): what it is. */
  owners: { kind: "door" | "crate" | "barrel"; index: number }[];
}

/** The tag the objects' solids carry (a ram's target): OBJECT_TAG + the index of the solid among them. */
export const OBJECT_TAG = 2_000_000;

export interface ResolveObjectsContext {
  /** The world before the objects' solids (the terrain, structures, decks and lift cars). */
  world: OpenWorld;
  beacons: readonly { id: string; name: string; district: string; x: number; z: number }[];
  lifts: readonly TraversalLift[];
  /** How many solids and slots the world has before the objects'. */
  solidBase: number;
  slotBase: number;
}

/** The lowest ground (or deck) under an area's centre and corners. */
function floorUnder(world: OpenWorld, area: Area): number {
  const pts: [number, number][] =
    area.shape === "cylinder"
      ? [
          [area.x, area.z],
          [area.x - area.radius, area.z],
          [area.x + area.radius, area.z],
          [area.x, area.z - area.radius],
          [area.x, area.z + area.radius],
        ]
      : [
          [floorDiv(area.minX + area.maxX, 2), floorDiv(area.minZ + area.maxZ, 2)],
          [area.minX, area.minZ],
          [area.maxX, area.minZ],
          [area.minX, area.maxZ],
          [area.maxX, area.maxZ],
        ];
  return Math.min(...pts.map(([x, z]) => standY(world, x, z)));
}

/** Where a body stands at a beacon: beside it (1.5 m south, else north, east, west), on ground it can stand on. */
function beaconSpot(world: OpenWorld, x: number, z: number): XYZ {
  for (const [dx, dz] of [
    [0, 1500],
    [0, -1500],
    [1500, 0],
    [-1500, 0],
  ] as const) {
    const g = groundFooting(world, x + dx, z + dz);
    if (g === FOOTING.land || g === FOOTING.deck) return { x: x + dx, y: standY(world, x + dx, z + dz), z: z + dz };
  }
  return { x, y: standY(world, x, z), z };
}

const doorWord = (style: DoorStyle): string => (style === "door" ? "door" : "gate");

/** Resolves a chapter's object content on its world (before the objects' own solids are added). */
export function resolveObjects(defs: ObjectDefs, ctx: ResolveObjectsContext, rules: Readonly<ObjectRules> = OBJECT_RULES_V1): ChapterObjects {
  const world = ctx.world;
  const yAt = (x: number, z: number, y?: number): number => y ?? standY(world, x, z);
  const interactables: Interactable[] = [];
  const solids: SolidDef[] = [];
  const owners: ChapterObjects["owners"] = [];
  let slot = ctx.slotBase;
  const addSolid = (def: Omit<SolidDef, "slot" | "tag">, owner: ChapterObjects["owners"][number]): { solid: number; slot: number } => {
    const k = solids.length;
    solids.push({ ...def, slot, tag: OBJECT_TAG + k });
    owners.push(owner);
    slot += 1;
    return { solid: ctx.solidBase + k, slot: slot - 1 };
  };
  const ids = new Set<string>();
  const unique = (id: string): string => {
    if (ids.has(id)) throw new Error(`campaign objects: ${id} twice`);
    ids.add(id);
    return id;
  };

  const doors = defs.doors.map((d, i): DoorObject => {
    const alongX = d.a.z === d.b.z;
    if (!alongX && d.a.x !== d.b.x) throw new Error(`campaign objects: door ${d.id} must run along x or z`);
    const t = floorDiv(rules.doorThicknessMilli, 2);
    const area = alongX
      ? rectArea(Math.min(d.a.x, d.b.x), Math.max(d.a.x, d.b.x), d.a.z - t, d.a.z + t)
      : rectArea(d.a.x - t, d.a.x + t, Math.min(d.a.z, d.b.z), Math.max(d.a.z, d.b.z));
    const y = floorUnder(world, area);
    const { solid, slot: s } = addSolid({ area, yMin: GROUND_ANCHOR_MILLI, yMax: y + d.h, flags: FLAG_ALL }, { kind: "door", index: i });
    const span = Math.abs(d.b.x - d.a.x) + Math.abs(d.b.z - d.a.z);
    const word = doorWord(d.style);
    const it: Interactable = {
      id: unique(d.id),
      kind: "door",
      district: d.district,
      // Where a body stands at its middle (its solid stands on the lowest ground under it).
      pos: { x: floorDiv(d.a.x + d.b.x, 2), y: standY(world, floorDiv(d.a.x + d.b.x, 2), floorDiv(d.a.z + d.b.z, 2)), z: floorDiv(d.a.z + d.b.z, 2) },
      radius: Math.max(1500, Math.min(3000, floorDiv(span, 2) + 500)),
      rise: rules.interactRiseMilli,
      prompt: `Open ${word}`,
      promptOn: `Close ${word}`,
      lockedPrompt: d.lockedPrompt ?? "Locked",
      priority: 30,
      effects: [{ kind: "toggleProp" }],
    };
    if (d.requires) it.requires = d.requires;
    if (d.link !== undefined) it.link = d.link;
    if (d.blast === true) {
      if (d.link === undefined) throw new Error(`campaign objects: cracked door ${d.id} needs a link flag`);
      // Out of focus once it's open (it never shuts).
      it.once = true;
    }
    interactables.push(it);
    return { id: d.id, district: d.district, style: d.style, interactable: interactables.length - 1, slot: s, solid, area, a: { ...d.a }, b: { ...d.b }, y, h: d.h, link: d.link ?? null, initialOpen: d.open === true, blast: d.blast === true };
  });

  for (const l of defs.levers) {
    const it: Interactable = {
      id: unique(l.id),
      kind: l.kind,
      district: l.district,
      pos: { x: l.x, y: yAt(l.x, l.z, l.y), z: l.z },
      radius: 1200,
      rise: rules.interactRiseMilli,
      cone: FACING_CONE,
      prompt: l.prompt,
      priority: 50,
      effects: l.kind === "valve" || l.once === true ? [{ kind: "toggleProp" }, { kind: "setFlag", flag: l.flag }] : [{ kind: "toggleProp" }, { kind: "toggleFlag", flag: l.flag }],
    };
    if (l.kind === "valve") {
      it.once = true;
      it.holdTicks = l.holdTicks ?? 60;
    } else if (l.holdTicks !== undefined) it.holdTicks = l.holdTicks;
    if (l.once === true) it.once = true;
    if (l.requires) it.requires = l.requires;
    if (l.lockedPrompt !== undefined) it.lockedPrompt = l.lockedPrompt;
    interactables.push(it);
  }

  for (const c of defs.caches) {
    interactables.push({
      id: unique(c.id),
      kind: "cache",
      district: c.district,
      pos: { x: c.x, y: yAt(c.x, c.z, c.y), z: c.z },
      radius: 1200,
      rise: rules.interactRiseMilli,
      cone: FACING_CONE,
      prompt: "Search cache",
      priority: 40,
      holdTicks: 30,
      once: true,
      effects: [
        { kind: "give", item: "scrap", n: c.scrap },
        { kind: "give", item: "caches", n: 1 },
      ],
    });
  }

  for (const g of defs.logs) {
    const effects: Effect[] = [{ kind: "give", item: `log:${g.id}`, n: 1 }];
    if (g.key !== undefined) effects.push({ kind: "give", item: `key:${g.key}`, n: 1 });
    interactables.push({
      id: unique(g.id),
      kind: "log",
      district: g.district,
      pos: { x: g.x, y: yAt(g.x, g.z, g.y), z: g.z },
      radius: 1200,
      rise: rules.interactRiseMilli,
      prompt: "Play audio log",
      priority: 35,
      once: true,
      effects,
    });
  }

  const beacons = ctx.beacons.map((b): BeaconObject => {
    const at = { x: b.x, y: standY(world, b.x, b.z), z: b.z };
    interactables.push({
      id: unique(b.id),
      kind: "beacon",
      district: b.district,
      pos: at,
      radius: 2500,
      rise: 2000,
      prompt: "Light beacon",
      promptOn: "Rest at beacon",
      priority: 100,
      effects: [{ kind: "unlockBeacon" }, { kind: "rest" }],
    });
    return { id: b.id, name: b.name, district: b.district, interactable: interactables.length - 1, at, spot: beaconSpot(world, b.x, b.z) };
  });

  for (const sp of defs.specials ?? []) {
    const it: Interactable = {
      id: unique(sp.id),
      kind: sp.kind,
      district: sp.district,
      pos: { x: sp.x, y: yAt(sp.x, sp.z, sp.y), z: sp.z },
      radius: sp.radius ?? 1200,
      rise: rules.interactRiseMilli,
      cone: FACING_CONE,
      prompt: sp.prompt,
      priority: sp.priority ?? 45,
      effects: sp.effects.map((e) => ({ ...e })),
    };
    if (sp.promptOn !== undefined) it.promptOn = sp.promptOn;
    if (sp.lockedPrompt !== undefined) it.lockedPrompt = sp.lockedPrompt;
    if (sp.requires) it.requires = sp.requires;
    if (sp.link !== undefined) it.link = sp.link;
    if (sp.holdTicks !== undefined) it.holdTicks = sp.holdTicks;
    if (sp.once === true) it.once = true;
    interactables.push(it);
  }

  const crates = defs.crates.map((c, i): PropObject => {
    const area = boxArea(c.x, c.z, rules.crateSizeMilli, rules.crateSizeMilli);
    const y = c.y ?? floorUnder(world, area);
    const h = rules.crateSizeMilli;
    const { solid, slot: s } = addSolid({ area, yMin: y - 300, yMax: y + h, flags: FLAG_ALL }, { kind: "crate", index: i });
    return { id: unique(c.id), kind: "crate", district: c.district, x: c.x, y, z: c.z, area, h, slot: s, solid, scrap: c.scrap ?? 5 };
  });
  const barrels = defs.barrels.map((c, i): PropObject => {
    const area = circleArea(c.x, c.z, rules.barrelRadiusMilli);
    const y = c.y ?? floorUnder(world, area);
    const h = rules.barrelHeightMilli;
    const { solid, slot: s } = addSolid({ area, yMin: y - 300, yMax: y + h, flags: FLAG_ALL }, { kind: "barrel", index: i });
    return { id: unique(c.id), kind: "barrel", district: c.district, x: c.x, y, z: c.z, area, h, slot: s, solid, scrap: 0 };
  });

  const fragments = defs.fragments.map(
    (f): FragmentObject => ({
      id: unique(f.id),
      district: f.district,
      where: f.where,
      x: f.x,
      y: f.swim ? Math.max(world.waterMilli - world.rules.swimDepthMilli, heightAt(world.field, f.x, f.z)) : yAt(f.x, f.z, f.y),
      z: f.z,
    }),
  );

  const liftPower = ctx.lifts.map((l) => defs.liftPower.find((p) => p.lift === l.id)?.flag ?? null);
  for (const p of defs.liftPower) if (!ctx.lifts.some((l) => l.id === p.lift)) throw new Error(`campaign objects: no lift ${p.lift}`);
  for (const r of defs.rules) unique(`rule:${r.id}`);
  for (const d of defs.discoveries ?? []) unique(`discovery:${d.id}`);

  const field = world.field;
  return {
    rules,
    interactables,
    doors,
    crates,
    barrels,
    fragments,
    beacons,
    objectRules: defs.rules.map((r) => ({ ...r })),
    liftPower,
    lights: defs.lights.map((l) => ({ ...l })),
    discoveries: (defs.discoveries ?? []).map((d) => ({ ...d })),
    hints: (defs.hints ?? []).map((h) => ({ ...h })),
    interactableIndex: buildPointIndex(field, interactables.map((it) => it.pos)),
    maxRadius: Math.max(0, ...interactables.map((it) => it.radius)),
    propIndex: buildPointIndex(field, [...crates, ...barrels]),
    fragmentIndex: buildPointIndex(field, fragments),
    solids,
    solidBase: ctx.solidBase,
    slotBase: ctx.slotBase,
    owners,
  };
}

/* ------------------------------------------------------------------ state */

/** Scrap lying where a crate broke. */
export interface Drop {
  x: number;
  y: number;
  z: number;
  scrap: number;
}

/** Compact arrays by content index; a fresh state's are all 0. */
export interface PropsState {
  /** Per interactable: 1 the other way from how it starts (a door), on (a lever, a valve), lit (a beacon), taken (a cache, a log). */
  used: number[];
  /** Per crate: 0 standing, 1 broken. */
  crates: number[];
  /** Per barrel: 0 standing, n > 0 lit (it blows on tick n), -1 blown. */
  barrels: number[];
  /** Per fragment: 1 picked up. */
  fragments: number[];
  /** Per rule: 1 fired. */
  rules: number[];
  drops: Drop[];
}

/** A held interaction: its interactable (-1 none) and how long it has been held. */
export interface HoldState {
  target: number;
  ticks: number;
}

export function freshInventory(rules: Readonly<ObjectRules> = OBJECT_RULES_V1): Inventory {
  return { scrap: 0, flasks: rules.startFlasks, maxFlasks: rules.startFlasks, fragments: 0, caches: 0, logs: [], keys: [] };
}

export function freshProps(objects: ChapterObjects | undefined): PropsState {
  const zeros = (n: number): number[] => new Array<number>(n).fill(0);
  return {
    used: zeros(objects?.interactables.length ?? 0),
    crates: zeros(objects?.crates.length ?? 0),
    barrels: zeros(objects?.barrels.length ?? 0),
    fragments: zeros(objects?.fragments.length ?? 0),
    rules: zeros(objects?.objectRules.length ?? 0),
    drops: [],
  };
}

/** Whether the objects' state is still a fresh one's (nothing opened, broken, lit or taken; full hp; nothing held). */
export function objectsUntouched(state: CampaignWorldState, rules: Readonly<ObjectRules> = OBJECT_RULES_V1): boolean {
  const pr = state.props;
  const inv = state.inventory;
  const zero = (a: readonly number[]): boolean => a.every((v) => v === 0);
  return (
    state.player.hp === rules.playerMaxHp &&
    state.player.attackTicks === 0 &&
    state.respawn === -1 &&
    state.hold.target === -1 &&
    state.flags.length === 0 &&
    inv.scrap === 0 &&
    inv.flasks === rules.startFlasks &&
    inv.maxFlasks === rules.startFlasks &&
    inv.fragments === 0 &&
    inv.caches === 0 &&
    inv.logs.length === 0 &&
    inv.keys.length === 0 &&
    pr.drops.length === 0 &&
    zero(pr.used) &&
    zero(pr.crates) &&
    zero(pr.barrels) &&
    zero(pr.fragments) &&
    zero(pr.rules)
  );
}

function stringInts(s: string, out: number[]): void {
  out.push(s.length);
  for (let i = 0; i < s.length; i += 1) out.push(s.charCodeAt(i));
}

/** The ints that pin the objects' state in a state hash. */
export function objectInts(state: CampaignWorldState): number[] {
  const pr = state.props;
  const inv = state.inventory;
  const out = [state.player.hp, state.player.attackTicks, state.respawn, state.hold.target, state.hold.ticks, inv.scrap, inv.flasks, inv.maxFlasks, inv.fragments, inv.caches];
  for (const list of [inv.logs, inv.keys, state.flags]) {
    out.push(list.length);
    for (const s of list) stringInts(s, out);
  }
  for (const a of [pr.used, pr.crates, pr.barrels, pr.fragments, pr.rules]) out.push(a.length, ...a);
  out.push(pr.drops.length);
  for (const d of pr.drops) out.push(d.x, d.y, d.z, d.scrap);
  return out;
}

/** Whether a door is open in a state (its bit flips it from how it starts; no state: how it starts). */
export function doorOpen(d: DoorObject, state: Pick<CampaignWorldState, "props"> | null): boolean {
  return ((state?.props?.used[d.interactable] ?? 0) === 1) !== d.initialOpen;
}

/** Sets the objects' dynamic slots from a state (null: a fresh one's): a door's solid while shut, a crate's or barrel's while it stands. */
export function syncObjects(objects: ChapterObjects | undefined, world: OpenWorld, state: CampaignWorldState | null): void {
  if (!objects) return;
  const cs = world.colliders;
  const pr = state?.props;
  for (const d of objects.doors) setSlot(cs, d.slot, !doorOpen(d, state));
  objects.crates.forEach((c, k) => setSlot(cs, c.slot, (pr?.crates[k] ?? 0) === 0));
  objects.barrels.forEach((c, k) => setSlot(cs, c.slot, (pr?.barrels[k] ?? 0) === 0));
}

/* ------------------------------------------------------------------ the runtime */

/** What the objects need from the sim (sim.ts builds it). */
export interface ObjectsCtx {
  objects: ChapterObjects;
  world: OpenWorld;
  vr: Readonly<VehicleRules>;
  ticks: ObjectTicks;
  /** Takes health off vehicle i (a wreck throws its driver out). */
  damageVehicle: (state: CampaignWorldState, i: number, loss: number) => void;
  /** After a rest at a beacon (the camps not cleared come back). */
  onRest?: (state: CampaignWorldState) => void;
  /** A barrel blew at (x, y, z) with this radius (bosses.ts: it staggers a Bulwark). */
  onBlast?: (state: CampaignWorldState, x: number, y: number, z: number, radius: number) => void;
}

export interface ObjectEvent {
  index?: number;
  id?: string;
  amount?: number;
  text?: string;
}

function emitEvent(state: CampaignWorldState, kind: WorldEventKind, e: ObjectEvent = {}): void {
  const ev: WorldEvent = { kind, index: e.index ?? -1 };
  if (e.id !== undefined) ev.id = e.id;
  if (e.amount !== undefined) ev.amount = e.amount;
  if (e.text !== undefined) ev.text = e.text;
  state.events.push(ev);
}

/** The player is on its feet on the ground or a lift (where it can use things and strike). */
export function freeOnFeet(state: CampaignWorldState): boolean {
  const p = state.player;
  return (p.mode === "ground" || p.mode === "lift") && (p.body.mode === "land" || p.body.mode === "wade");
}

/** Whether interactable i can be in focus at all (a spent cache or log can't). */
function focusable(state: CampaignWorldState, it: Interactable, i: number): boolean {
  return !(it.once && state.props.used[i] === 1);
}

const scratch: number[] = [];

/** The interactable an Interact press would use now (state.focus), or -1. */
export function objectFocus(ctx: ObjectsCtx, state: CampaignWorldState): number {
  if (!freeOnFeet(state)) return -1;
  const o = ctx.objects;
  const b = state.player.body;
  return bestInReach(o.interactables, o.interactableIndex, o.maxRadius, b, (i) => focusable(state, o.interactables[i]!, i), scratch);
}

/** Whether interactable i is locked now (its condition fails, or it's a door opened from elsewhere). */
export function objectLocked(objects: ChapterObjects, state: CampaignWorldState, i: number): boolean {
  const it = objects.interactables[i]!;
  return it.link !== undefined || (it.requires !== undefined && !checkCondition(it.requires, state));
}

/** What the HUD says for interactable i now. */
export function objectPrompt(objects: ChapterObjects, state: CampaignWorldState, i: number): string {
  const it = objects.interactables[i]!;
  if (objectLocked(objects, state, i)) return it.lockedPrompt ?? "Locked";
  const door = it.kind === "door" ? doorOf(objects, i) : null;
  const on = door ? doorOpen(door, state) : state.props.used[i] === 1;
  return on && it.promptOn !== undefined ? it.promptOn : it.prompt;
}

/** An Interact press with interactable f in focus: says it's locked, starts a hold, or uses it. */
export function pressObject(ctx: ObjectsCtx, state: CampaignWorldState, f: number): void {
  const it = ctx.objects.interactables[f]!;
  if (objectLocked(ctx.objects, state, f)) {
    emitEvent(state, "locked", { index: f, id: it.id, text: it.lockedPrompt ?? "Locked" });
    return;
  }
  if (it.holdTicks !== undefined && it.holdTicks > 0) {
    state.hold = { target: f, ticks: 0 };
    emitEvent(state, "hold-start", { index: f, id: it.id });
    return;
  }
  useObject(ctx, state, f);
}

/** Whether a body or a vehicle stands in an area (grown by its radius) at heights yLo..yHi. */
function occupied(ctx: ObjectsCtx, state: CampaignWorldState, area: Area, yLo: number, yHi: number): boolean {
  const shape = area.shape === "cylinder" ? { round: 1 as const, minX: 0, maxX: 0, minZ: 0, maxZ: 0, x: area.x, z: area.z, radius: area.radius } : { round: 0 as const, ...area, x: 0, z: 0, radius: 0 };
  const b = state.player.body;
  const r = ctx.world.rules;
  if (state.player.mode !== "drive" && b.y < yHi && b.y + r.bodyHeightMilli > yLo && inShape(shape, b.x, b.z, r.bodyRadiusMilli)) return true;
  for (const v of state.vehicles) {
    const spec = vehicleSpec(ctx.vr, v.kind);
    if (v.y >= yHi || v.y + spec.heightMilli <= yLo) continue;
    const discs = vehicleDiscs(vehicleShape(ctx.vr, v), spec.radiusMilli);
    for (let k = 0; k < discs.length; k += 2) if (inShape(shape, discs[k]!, discs[k + 1]!, spec.radiusMilli)) return true;
  }
  return false;
}

function doorOf(objects: ChapterObjects, interactable: number): DoorObject | null {
  for (const d of objects.doors) if (d.interactable === interactable) return d;
  return null;
}

/** Opens or shuts a door; false when it can't shut on what's in it. */
function setDoor(ctx: ObjectsCtx, state: CampaignWorldState, d: DoorObject, open: boolean): boolean {
  if (doorOpen(d, state) === open) return true;
  if (!open && occupied(ctx, state, d.area, d.y - 300, d.y + d.h)) return false;
  state.props.used[d.interactable] = open !== d.initialOpen ? 1 : 0;
  setSlot(ctx.world.colliders, d.slot, !open);
  emitEvent(state, open ? "door-open" : "door-close", { index: ctx.objects.doors.indexOf(d), id: d.id });
  return true;
}

/** Uses interactable f: its effects in order, spent if once; then the rules and links settle. */
export function useObject(ctx: ObjectsCtx, state: CampaignWorldState, f: number): void {
  const o = ctx.objects;
  const it = o.interactables[f]!;
  const door = it.kind === "door" ? doorOf(o, f) : null;
  if (door && doorOpen(door, state) && occupied(ctx, state, door.area, door.y - 300, door.y + door.h)) {
    emitEvent(state, "door-blocked", { index: o.doors.indexOf(door), id: door.id });
    return;
  }
  emitEvent(state, "interact", { index: f, id: it.id });
  for (const e of it.effects) applyEffect(ctx, state, e, f);
  if (it.once) state.props.used[f] = 1;
  if (it.kind === "log") emitEvent(state, "audio-log", { index: f, id: it.id });
  if (it.kind === "cache") emitEvent(state, "cache", { index: f, id: it.id, amount: state.inventory.caches });
  if (it.kind === "crew-flag") emitEvent(state, "outpost", { index: f, id: it.id, amount: o.interactables.filter((x, i) => x.kind === "crew-flag" && state.props.used[i] === 1).length });
  if (it.kind === "tin") emitEvent(state, "tin", { index: f, id: it.id });
  settleObjects(ctx, state);
}

function interactableId(objects: ChapterObjects, id: string): number {
  return objects.interactables.findIndex((x) => x.id === id);
}

function beaconOf(objects: ChapterObjects, interactable: number): number {
  return objects.beacons.findIndex((b) => b.interactable === interactable);
}

/** Applies one effect (`source`: the interactable used, -1 for a rule). */
export function applyEffect(ctx: ObjectsCtx, state: CampaignWorldState, e: Effect, source: number): void {
  const o = ctx.objects;
  switch (e.kind) {
    case "setFlag":
    case "toggleFlag": {
      const value = e.kind === "toggleFlag" ? !hasFlag(state.flags, e.flag) : (e.value ?? true);
      if (setFlag(state.flags, e.flag, value)) emitEvent(state, "flag", { id: e.flag, amount: value ? 1 : 0 });
      return;
    }
    case "give":
    case "take": {
      const n = e.kind === "give" ? e.n : -e.n;
      addItem(state.inventory, e.item, n);
      emitEvent(state, "item", { id: e.item, amount: n });
      return;
    }
    case "toggleProp": {
      const t = e.target !== undefined ? interactableId(o, e.target) : source;
      if (t < 0) return;
      const door = doorOf(o, t);
      if (door) setDoor(ctx, state, door, !doorOpen(door, state));
      else state.props.used[t] = state.props.used[t] === 1 ? 0 : 1;
      return;
    }
    case "unlockBeacon": {
      const t = e.beacon !== undefined ? interactableId(o, e.beacon) : source;
      const k = beaconOf(o, t);
      if (k < 0 || state.props.used[t] === 1) return;
      state.props.used[t] = 1;
      emitEvent(state, "beacon-lit", { index: k, id: o.beacons[k]!.id });
      return;
    }
    case "rest": {
      const t = e.beacon !== undefined ? interactableId(o, e.beacon) : source;
      const k = beaconOf(o, t);
      if (k >= 0) restAt(ctx, state, k);
      return;
    }
    case "teleport": {
      placePlayer(ctx.world, state, e.x, e.z, state.player.body.yaw);
      emitEvent(state, "teleport");
      return;
    }
    case "message":
      emitEvent(state, "message", { text: e.text });
  }
}

/** Puts the player on its footing at (x, z), on its feet (or swimming, or falling), with nothing held. */
export function placePlayer(world: OpenWorld, state: CampaignWorldState, x: number, z: number, yaw: number): void {
  const p = state.player;
  p.body = spawnBody(world, x, z, yaw);
  p.mode = p.body.mode === "air" ? "air" : p.body.mode === "swim" ? "swim" : "ground";
  p.modeData = { kind: "none" };
  p.vx = 0;
  p.vz = 0;
  p.jumpBuffer = 0;
  p.regrab = { system: "none", index: -1, ticks: 0 };
  state.hold = { target: -1, ticks: 0 };
}

/** Rests at beacon k: hp and flasks refilled, the respawn set, broken crates and blown barrels back (those nothing stands in). */
export function restAt(ctx: ObjectsCtx, state: CampaignWorldState, k: number): void {
  const o = ctx.objects;
  const pr = state.props;
  state.player.hp = o.rules.playerMaxHp;
  state.inventory.flasks = state.inventory.maxFlasks;
  state.respawn = k;
  const cs = ctx.world.colliders;
  o.crates.forEach((c, i) => {
    if (pr.crates[i] === 0 || occupied(ctx, state, c.area, c.y, c.y + c.h)) return;
    pr.crates[i] = 0;
    setSlot(cs, c.slot, true);
  });
  o.barrels.forEach((c, i) => {
    if (pr.barrels[i] === 0 || occupied(ctx, state, c.area, c.y, c.y + c.h)) return;
    pr.barrels[i] = 0;
    setSlot(cs, c.slot, true);
  });
  ctx.onRest?.(state);
  emitEvent(state, "rest", { index: k, id: o.beacons[k]!.id });
}

/** Fires every rule whose condition now holds (once each), then makes the linked doors follow their flags. */
export function settleObjects(ctx: ObjectsCtx, state: CampaignWorldState): void {
  const o = ctx.objects;
  const fired = state.props.rules;
  for (let round = 0; round <= o.objectRules.length; round += 1) {
    let any = false;
    o.objectRules.forEach((r, i) => {
      if (fired[i] === 1 || !checkCondition(r.when, state)) return;
      fired[i] = 1;
      any = true;
      emitEvent(state, "rule", { index: i, id: r.id });
      for (const e of r.effects) applyEffect(ctx, state, e, -1);
    });
    if (!any) break;
  }
  for (const d of o.doors) if (d.link !== null) setDoor(ctx, state, d, hasFlag(state.flags, d.link) !== d.initialOpen);
}

/** Whether lift i (traversal) has power now. */
export function liftPowered(objects: ChapterObjects | undefined, state: CampaignWorldState, i: number): boolean {
  const flag = objects?.liftPower[i] ?? null;
  return flag === null || hasFlag(state.flags, flag);
}

/* ------------------------------------------------------------------ crates, barrels, blasts */

/** A body's hits: hp clamped at 0; at 0 the player is dead ("player-down" and "player-dead" once, when it gets there). */
export function hurtPlayer(state: CampaignWorldState, damage: number): void {
  const p = state.player;
  if (damage <= 0 || p.hp <= 0 || p.dead) return;
  p.hp = Math.max(0, p.hp - damage);
  emitEvent(state, "player-hurt", { amount: damage });
  if (p.hp === 0) {
    p.dead = true;
    emitEvent(state, "player-down");
    emitEvent(state, "player-dead");
  }
}

export function breakCrate(ctx: ObjectsCtx, state: CampaignWorldState, k: number): void {
  const c = ctx.objects.crates[k]!;
  if (state.props.crates[k] !== 0) return;
  state.props.crates[k] = 1;
  setSlot(ctx.world.colliders, c.slot, false);
  if (c.scrap > 0) state.props.drops.push({ x: c.x, y: c.y, z: c.z, scrap: c.scrap });
  emitEvent(state, "crate-break", { index: k, id: c.id });
}

/** Lights a standing barrel on a fuse of `fuse` ticks: it blows that many ticks after this one (it's knocked over: no longer solid). */
export function igniteBarrel(ctx: ObjectsCtx, state: CampaignWorldState, k: number, fuse: number): void {
  if (state.props.barrels[k] !== 0) return;
  const c = ctx.objects.barrels[k]!;
  state.props.barrels[k] = state.tick + Math.max(1, fuse);
  setSlot(ctx.world.colliders, c.slot, false);
  emitEvent(state, "barrel-ignite", { index: k, id: c.id });
}

/** Damage at distance d from a blast of `max` (linear to 0 at the radius). */
function falloff(max: number, d: number, radius: number): number {
  return d >= radius ? 0 : floorDiv(max * (radius - d), radius);
}

/** Barrel k blows (see the file comment). */
function explode(ctx: ObjectsCtx, state: CampaignWorldState, k: number): void {
  const o = ctx.objects;
  const r = o.rules;
  const c = o.barrels[k]!;
  state.props.barrels[k] = -1;
  emitEvent(state, "explode", { index: k, id: c.id });
  const R = r.blastRadiusMilli;
  const p = state.player;
  if (p.mode !== "drive" && Math.abs(p.body.y - c.y) <= r.blastRiseMilli) hurtPlayer(state, falloff(r.blastPlayerDamage, lengthMilli(p.body.x - c.x, p.body.z - c.z), R));
  for (const j of pointsNear(o.propIndex, c.x, c.z, R + r.crateSizeMilli, [])) {
    const prop = j < o.crates.length ? o.crates[j]! : o.barrels[j - o.crates.length]!;
    if (Math.abs(prop.y - c.y) > r.blastRiseMilli || distanceToArea(prop.area, c.x, c.z) >= R) continue;
    if (prop.kind === "crate") breakCrate(ctx, state, j);
    else igniteBarrel(ctx, state, j - o.crates.length, ctx.ticks.chainFuse);
  }
  // Cracked rock in reach gives: its link flag (the door opens as the objects settle).
  for (const d of o.doors) {
    if (!d.blast || d.link === null || hasFlag(state.flags, d.link) || Math.abs(d.y - c.y) > r.blastRiseMilli || distanceToArea(d.area, c.x, c.z) >= R) continue;
    setFlag(state.flags, d.link);
    emitEvent(state, "flag", { id: d.link, amount: 1 });
  }
  state.vehicles.forEach((v, i) => {
    if (v.wrecked || Math.abs(v.y - c.y) > r.blastRiseMilli) return;
    const d = Math.max(0, rimDistance(vehicleShape(ctx.vr, v), c.x, c.z));
    const loss = falloff(r.blastVehicleDamage, d, R);
    if (loss > 0) ctx.damageVehicle(state, i, loss);
  });
  ctx.onBlast?.(state, c.x, c.y, c.z, R);
}

/** A vehicle hit solid `solid` at `impact` mm/s: a crate breaks, a barrel lights (true: it gave way). */
export function ramObject(ctx: ObjectsCtx, state: CampaignWorldState, solid: number): boolean {
  const o = ctx.objects;
  const owner = o.owners[solid - o.solidBase];
  if (!owner || owner.kind === "door") return false;
  if (owner.kind === "crate") breakCrate(ctx, state, owner.index);
  else igniteBarrel(ctx, state, owner.index, ctx.ticks.fuse);
  return true;
}

/** Whether a solid (an index into the world's solids) is a crate or barrel a vehicle breaks through. */
export function breakableSolid(objects: ChapterObjects | undefined, solid: number): boolean {
  if (!objects || solid < objects.solidBase) return false;
  const owner = objects.owners[solid - objects.solidBase];
  return owner !== undefined && owner.kind !== "door";
}

/** A strike (combat.ts, at its hit frame) reaching `reach` mm within `cone` aim steps either side of the facing: every standing crate and barrel there breaks or lights. */
export function strikeProps(ctx: ObjectsCtx, state: CampaignWorldState, reach: number, cone: number): void {
  const o = ctx.objects;
  const b = state.player.body;
  for (const j of pointsNear(o.propIndex, b.x, b.z, reach + o.rules.crateSizeMilli, [])) {
    const crate = j < o.crates.length;
    const k = crate ? j : j - o.crates.length;
    const prop = crate ? o.crates[k]! : o.barrels[k]!;
    if ((crate ? state.props.crates[k] : state.props.barrels[k]) !== 0) continue;
    if (prop.y > b.y + 1500 || prop.y + prop.h < b.y + 200) continue;
    if (distanceToArea(prop.area, b.x, b.z) > reach) continue;
    const dx = prop.x - b.x;
    const dz = prop.z - b.z;
    if ((dx !== 0 || dz !== 0) && aimGap(aimToward(dx, dz), b.yaw) > cone) continue;
    if (crate) breakCrate(ctx, state, k);
    else igniteBarrel(ctx, state, k, ctx.ticks.fuse);
  }
}

/** The input the objects read this tick (strikes and flasks are combat.ts's now). */
export interface ObjectsInput {
  /** Interact held (undefined: a hold goes on while its target stays in focus). */
  interactHeld?: boolean;
}

/**
 * The objects' tick, after the player and the vehicles have moved: a hold goes on (or is let go),
 * fuses burn down and barrels blow, scrap and fragments are picked up, rules and links settle,
 * and the focus is found for the HUD.
 */
export function stepObjects(ctx: ObjectsCtx, state: CampaignWorldState, inp: ObjectsInput): void {
  const o = ctx.objects;
  const r = o.rules;
  const p = state.player;
  const b = p.body;
  const pr = state.props;

  // A hold: on while held (or, with no held state sent, while it stays in focus), done after holdTicks.
  if (state.hold.target >= 0) {
    const f = state.hold.target;
    const it = o.interactables[f]!;
    if (inp.interactHeld === false || objectFocus(ctx, state) !== f) {
      state.hold = { target: -1, ticks: 0 };
      emitEvent(state, "hold-cancel", { index: f, id: it.id });
    } else {
      state.hold.ticks += 1;
      if (state.hold.ticks >= (it.holdTicks ?? 0)) {
        state.hold = { target: -1, ticks: 0 };
        useObject(ctx, state, f);
      }
    }
  }

  // The barrels whose fuses end this tick blow, in index order (what they light blows later).
  const blow: number[] = [];
  for (let k = 0; k < pr.barrels.length; k += 1) {
    const n = pr.barrels[k]!;
    if (n > 0 && n <= state.tick) blow.push(k);
  }
  for (const k of blow) explode(ctx, state, k);

  if (p.mode !== "drive") {
    const reach2 = r.dropPickupMilli * r.dropPickupMilli;
    for (let i = 0; i < pr.drops.length; ) {
      const d = pr.drops[i]!;
      if ((d.x - b.x) * (d.x - b.x) + (d.z - b.z) * (d.z - b.z) <= reach2 && Math.abs(d.y - b.y) <= r.pickupRiseMilli) {
        state.inventory.scrap += d.scrap;
        pr.drops.splice(i, 1);
        emitEvent(state, "pickup", { amount: d.scrap });
      } else i += 1;
    }
    const fr2 = r.fragmentPickupMilli * r.fragmentPickupMilli;
    for (const k of pointsNear(o.fragmentIndex, b.x, b.z, r.fragmentPickupMilli, [])) {
      const f = o.fragments[k]!;
      if (pr.fragments[k] === 1 || (f.x - b.x) * (f.x - b.x) + (f.z - b.z) * (f.z - b.z) > fr2 || Math.abs(f.y - b.y) > r.pickupRiseMilli) continue;
      pr.fragments[k] = 1;
      state.inventory.fragments += 1;
      emitEvent(state, "fragment", { index: k, id: f.id, amount: state.inventory.fragments });
    }
  }

  // A first visit to a place of discovery (on foot, swimming or climbing: not at a wheel).
  if (p.mode !== "drive") {
    o.discoveries.forEach((d, k) => {
      if (b.x < d.minX || b.x > d.maxX || b.z < d.minZ || b.z > d.maxZ || b.y < d.minY || b.y > d.maxY || hasFlag(state.flags, d.flag)) return;
      setFlag(state.flags, d.flag);
      emitEvent(state, "flag", { id: d.flag, amount: 1 });
      emitEvent(state, "discovery", { index: k, id: d.id, text: d.name });
    });
  }

  settleObjects(ctx, state);
  state.focus = objectFocus(ctx, state);
}
