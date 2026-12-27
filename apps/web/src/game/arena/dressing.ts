/**
 * Deck dressing for the Rooftop Launchyard, as pure data: planters on the hull ledges,
 * pines and berry bushes, bunting masts, the two launch gantries, team flags, string
 * lights, tethered balloons, circling seagulls and rocket steam. Everything is in world
 * metres and derived from ARENA_LAYOUT (through kit.ts's worldSlabs and the rocket anchors),
 * so the dressing follows the layout if it changes.
 *
 * The one rule: nothing sits on or intrudes into walkable space below head room (2.3 m over
 * any slab or ramp). Dressing lives outside the slab edges (hull ledges, masts, gantries),
 * overhead well above head height, or inside a rocket's solid footprint (the steam).
 * dressing.test.mts checks every vertex of the built meshes against ARENA_LAYOUT.
 *
 * Framing: the wide camera looks from team 0's end (+Z) in portrait and from the lower-lane
 * side (-X) in landscape, so anything tall stands at the far end (-Z), behind the deck (+X),
 * beside the wings (+X of the rockets) or out at the corners. The near end and the
 * lower-lane side only get low planters, so nothing stands between the camera and play.
 *
 * Pure: no three.js, no React. dressing-meshes.ts builds the geometry; ArenaDressing.tsx
 * mounts it.
 */
import { ARENA_LAYOUT, type ArenaLayout, type TeamId } from "@lofi/game-core";
import type { QualityTier } from "../contracts";
import { TEAM_COLORS } from "../world/palette";
import { simMetresToWorld } from "../world/coords";
import { worldSlabs, type WorldSlab } from "./kit";

/* ------------------------------------------------------------------ colours */

/** Dressing colours by role (sRGB hex): timber under snow, prayer flags, warm bulbs. */
export const DRESSING_COLORS = {
  timber: "#a9683a",
  timberDark: "#714425",
  timberPale: "#c98a52",
  snow: "#fbfdff",
  snowShade: "#b9d3f6",
  finial: "#ffd23f",
  clamp: "#ffd23f",
  string: "#3b2a33",
  /** The five prayer flags, in the order they hang. */
  flags: ["#4f9ff0", "#f7fbff", "#ff6b5b", "#4fecc1", "#ffd23f"],
  mark: "#f7fbff",
  pennant: "#ffd23f",
  wire: "#3b2a33",
  bulbs: ["#ffd86b", "#fff0b8", "#ffe7a8", "#ffc46b"],
  beacon: "#ffd23f",
  gull: "#ffffff",
  gullWing: "#ffffff",
  gullTip: "#2c3f86",
  gullBeak: "#ffb347",
  steam: "#ffffff",
  steamShade: "#d5e6fb",
} as const;

/** Team cloth colours (flags, gantry pennants), the scene's team colours. */
export const TEAM_CLOTH: readonly [string, string] = [TEAM_COLORS[0], TEAM_COLORS[1]];

/* ---------------------------------------------------------------- tunables */

/** Head room kept clear over every walkable surface (actors draw about 2.3 m tall). */
export const HEADROOM = 2.3;

/** Motion amplitudes in metres (the shaders and the clearance test share them). */
export const MOTION = {
  /** Travelling cloth wave at a flag's free edge. */
  flag: 0.16,
  /** Prayer flag flutter. */
  pennant: 0.09,
  /** Bough-tip sway for pines and bushes. */
  leaf: 0.12,
  /** Longest sideways sway the shader can make from one unit of sway weight (|(1, 0.6)|). */
  swayReach: Math.hypot(1, 0.6),
} as const;

/* ------------------------------------------------------------------- types */

export interface P3 {
  x: number;
  y: number;
  z: number;
}

/** A timber box of snow on a hull ledge (world AABB) and the hull face it hangs on. */
export interface PlanterSpec {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  top: number;
  bottom: number;
  /** Outward normal of the hull face (the planter's front faces this way). */
  out: { x: number; z: number };
  /** Rim bulbs along the front edge (medium and up). */
  bulbs: boolean;
}

export type PlantKind = "pine" | "bush" | "crystal";

export interface PlantSpec {
  id: string;
  kind: PlantKind;
  x: number;
  /** Where the roots sit (the planter's soil). */
  y: number;
  z: number;
  /** World rotation.y.  */
  yaw: number;
  scale: number;
  /** Picks its tint, or which cluster of crystals. */
  variant: number;
}

/** A timber pole lashed to the hull, with a pennant on top. */
export interface MastSpec {
  id: string;
  x: number;
  z: number;
  baseY: number;
  topY: number;
  radius: number;
  /** Where the pennant flies (world XZ direction, unit). */
  wind: { x: number; z: number };
}

/** A launch gantry beside a rocket, on the wing's outer hull. */
export interface GantrySpec {
  team: TeamId;
  /** Centre of the tower's square footprint. */
  x: number;
  z: number;
  half: number;
  baseY: number;
  topY: number;
  /** The umbilical arm reaching toward the rocket's nose. */
  armY: number;
  armToX: number;
  /** Top of the little mast on the roof that flies the team's pennant. */
  mastTopY: number;
}

/** A team flag on a pole outside the wing railing. */
export interface FlagSpec {
  id: string;
  team: TeamId;
  x: number;
  z: number;
  baseY: number;
  topY: number;
  width: number;
  height: number;
  /** The cloth streams this way from the pole (world XZ, unit). */
  wind: { x: number; z: number };
}

/** A sagging line between two points (bunting or a festoon of bulbs). */
export interface StringSpec {
  id: string;
  from: P3;
  to: P3;
  /** Drop at the middle, metres (a parabola, close enough to a catenary at this sag). */
  sag: number;
  /** Prayer flags hang from it (static dressing). */
  pennants: boolean;
  /** Bulbs hang from it (medium and up). */
  bulbs: boolean;
  /** Draw the line itself with the lights (medium and up) instead of with the static dressing. */
  wireWithLights: boolean;
}

/** A lazy seagull orbit: centre, radius, angular speed (rad/s, sign = direction). */
export interface GullSpec {
  id: string;
  cx: number;
  cy: number;
  cz: number;
  radius: number;
  speed: number;
  phase: number;
}

/**
 * Where a rocket vents: flame-trench mouths in the wing's outer hull just under the launch
 * pad, a vent on the body's downwind side, and the umbilical arm's clamp near the nose.
 */
export interface SteamSource {
  team: TeamId;
  /** The rocket's base centre (top of its launch plinth). */
  base: P3;
  /** Radius of the rocket's solid cylinder (game-core propSolidsMilli): body steam stays inside it below head room. */
  solidRadius: number;
  /** The upper vent, at the umbilical arm's clamp. */
  vent: P3;
  /** Flame-trench mouths on the wing's outer hull face, below the floor, either side of the gantry. */
  trench: P3[];
}

export interface DressingLayout {
  planters: PlanterSpec[];
  plants: PlantSpec[];
  masts: MastSpec[];
  gantries: GantrySpec[];
  flags: FlagSpec[];
  strings: StringSpec[];
  gulls: GullSpec[];
  steam: SteamSource[];
}

/* ------------------------------------------------------------ the layout */

const PLANTER = {
  /** Planter top sits this far under the floor edge, so plants peek over the railing. */
  drop: 0.14,
  height: 0.7,
  /** How far a planter reaches out from the hull. */
  depth: 1.5,
  soil: 0.1,
} as const;

/** The rocket's solid cylinder in game-core (propSolidsMilli: 1100 mm). */
const ROCKET_SOLID_RADIUS = 1.1;
/** The rocket stands on a full-height pad_deposit (placements.ts LAUNCH_PLINTH_HEIGHT). */
const LAUNCH_PLINTH_TOP = 0.3;
/** Body vent on the rocket's downwind side: height above the plinth and distance from the axis. */
const BODY_VENT = { height: 1.6, radius: 0.74 } as const;
/**
 * Flame-trench puffs: born this far out from the hull face, never moving back toward it, so
 * even their soft edge (half-size s0 at birth) stays off the wing.
 */
const TRENCH = { out0: 0.26, s0: 0.25 } as const;

/** How far a plant reaches sideways from its root at scale 1 (leaf tips, blobs), for keeping it off the hull face. */
const PLANT_REACH: Record<Exclude<PlantKind, "pine">, number> = {
  // Shards leaning out of a 0.5 m patch of snow.
  crystal: 0.78,
  // Its longest boughs, plus a 0.12 rad turn.
  bush: 1.23,
};
const BUSH_TURN = 0.12;
/** Air between a plant's reach and the hull face. */
const FACE_AIR = 0.08;
const BUSH_SCALE = 0.55;
const CRYSTAL_SCALE = 1.05;

/**
 * The breeze every cloth flies on and the steam drifts with (world XZ, unit): out past the
 * deck and toward team 0's end, so flags face both wide cameras at an angle, never edge-on.
 */
export const WIND = { x: 0.8, z: 0.6 } as const;

function bySlab(slabs: WorldSlab[], id: string): WorldSlab {
  const s = slabs.find((slab) => slab.id === id);
  if (!s) throw new Error(`Arena dressing: slab ${id} missing`);
  return s;
}

/** Planter hanging on a hull face: `axis` is the constant world axis of the face. */
function planterOn(id: string, face: { axis: "x" | "z"; coord: number; sign: 1 | -1 }, centre: number, length: number, top: number, bulbs: boolean, depth: number = PLANTER.depth): PlanterSpec {
  const near = face.coord;
  const far = face.coord + face.sign * depth;
  const across: [number, number] = [Math.min(near, far), Math.max(near, far)];
  const along: [number, number] = [centre - length / 2, centre + length / 2];
  const t = top - PLANTER.drop;
  return {
    id,
    minX: face.axis === "x" ? across[0] : along[0],
    maxX: face.axis === "x" ? across[1] : along[1],
    minZ: face.axis === "z" ? across[0] : along[0],
    maxZ: face.axis === "z" ? across[1] : along[1],
    top: t,
    bottom: t - PLANTER.height,
    out: face.axis === "x" ? { x: face.sign, z: 0 } : { x: 0, z: face.sign },
    bulbs,
  };
}

/** Soil height of a planter (where plant roots sit). */
function soilY(p: PlanterSpec): number {
  return p.top - PLANTER.soil;
}

/** Yaw that turns a plant's local +X toward world direction (dx, dz). */
function leanYaw(dx: number, dz: number): number {
  // rotation.y maps local +X to (cos, 0, -sin).
  return Math.atan2(-dz, dx);
}

/** A small deterministic hash in [0, 1) for variety without randomness. */
export function hash01(n: number): number {
  const h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/**
 * Low plants along a planter: evenly spaced along it, each far enough from the hull face
 * that no leaf reaches back over the deck (they may spill over the planter's front).
 */
function planterPlants(p: PlanterSpec, seed: number, kinds: Exclude<PlantKind, "pine">[], scaleOf: (kind: PlantKind) => number): PlantSpec[] {
  const out: PlantSpec[] = [];
  const alongX = p.out.x === 0;
  const length = alongX ? p.maxX - p.minX : p.maxZ - p.minZ;
  // The hull face is the planter side opposite its outward normal.
  const face = alongX ? (p.out.z > 0 ? p.minZ : p.maxZ) : p.out.x > 0 ? p.minX : p.maxX;
  const depth = alongX ? p.maxZ - p.minZ : p.maxX - p.minX;
  const cx = (p.minX + p.maxX) / 2;
  const cz = (p.minZ + p.maxZ) / 2;
  const n = kinds.length;
  kinds.forEach((kind, i) => {
    const t = (i + 0.5) / n - 0.5;
    const along = t * (length - 0.6);
    const r = hash01(seed * 31 + i);
    const scale = scaleOf(kind) * (0.92 + 0.16 * r);
    // Bushes are longest along their local X: lay that along the planter, turned a little.
    const yaw = (alongX ? 0 : Math.PI / 2) + (r - 0.5) * 2 * (kind === "bush" ? BUSH_TURN : 0.6);
    const off = Math.max(depth / 2 + (kind === "crystal" ? 0.12 : 0), PLANT_REACH[kind] * scale + FACE_AIR);
    const across = face + (alongX ? p.out.z : p.out.x) * off;
    out.push({
      id: `${p.id}-${kind}-${i}`,
      kind,
      x: alongX ? cx + along : across,
      y: soilY(p),
      z: alongX ? across : cz + along,
      yaw,
      scale,
      variant: (seed + i) % 4,
    });
  });
  return out;
}

export function buildDressing(layout: ArenaLayout = ARENA_LAYOUT): DressingLayout {
  const slabs = worldSlabs(layout);
  const yard = bySlab(slabs, "yard");
  const deck = bySlab(slabs, "deck");
  const wings = slabs.filter((s) => s.kind === "wing");
  const landings = slabs.filter((s) => s.kind === "landing");
  const nearWing = wings.find((s) => s.maxZ > 0)!;
  const ground = layout.groundY;
  const upper = layout.upperY;
  // The deck's back edge with its landings: one hull face at maxX.
  const backX = Math.max(deck.maxX, ...landings.map((l) => l.maxX));
  const backMinZ = Math.min(deck.minZ, ...landings.map((l) => l.minZ));
  const backMaxZ = Math.max(deck.maxZ, ...landings.map((l) => l.maxZ));
  const wingOuterX = nearWing.maxX;
  const endZ = yard.maxZ; // the yard and the wings share their end faces
  const leftX = yard.minX;
  const rockets = layout.bases.map((b) => ({ team: b.team, ...simMetresToWorld(b.rocket.x, b.rocket.y, b.rocket.z) }));

  const planters: PlanterSpec[] = [];
  const plants: PlantSpec[] = [];
  const masts: MastSpec[] = [];
  const gantries: GantrySpec[] = [];
  const flags: FlagSpec[] = [];
  const strings: StringSpec[] = [];

  /* Lower-lane side (-X): a run of low flower planters on the hull. */
  const leftFace = { axis: "x" as const, coord: leftX, sign: -1 as const };
  const leftSpan = yard.maxZ - yard.minZ;
  const leftCount = 6;
  const leftLength = 4.2;
  for (let i = 0; i < leftCount; i++) {
    const c = yard.minZ + (leftSpan * (i + 0.5)) / leftCount;
    const p = planterOn(`planter-left-${i}`, leftFace, c, leftLength, ground, true);
    planters.push(p);
    plants.push(...planterPlants(p, 10 + i, ["crystal", "bush", "crystal", "bush", "crystal"], (k) => (k === "bush" ? BUSH_SCALE : CRYSTAL_SCALE)));
  }

  /* Both ends (+/-Z): planters along the yard and wing end faces. */
  const endLeft = yard.minX;
  const endRight = nearWing.maxX;
  const endSpots: [number, number][] = [
    [endLeft + 3.6, 4.6],
    [endLeft + 9.2, 4.6],
    [endRight - 2.3, 2.6],
  ];
  for (const sign of [1, -1] as const) {
    const face = { axis: "z" as const, coord: sign * endZ, sign };
    endSpots.forEach(([c, len], i) => {
      const p = planterOn(`planter-end-${sign > 0 ? "near" : "far"}-${i}`, face, c, len, ground, true);
      planters.push(p);
      const kinds: Exclude<PlantKind, "pine">[] = len > 3 ? ["crystal", "bush", "crystal", "bush", "crystal"] : ["crystal", "bush", "crystal"];
      plants.push(...planterPlants(p, 30 + i + (sign > 0 ? 0 : 7), kinds, (k) => (k === "bush" ? BUSH_SCALE : CRYSTAL_SCALE)));
    });
  }

  /* Corner pines: square planters off the four outer corners, leaning out. */
  const cornerSize = 1.7;
  const corners: { id: string; x: number; z: number; sx: 1 | -1; sz: 1 | -1 }[] = [
    { id: "near-left", x: leftX, z: endZ, sx: -1, sz: 1 },
    { id: "far-left", x: leftX, z: -endZ, sx: -1, sz: -1 },
    { id: "near-right", x: wingOuterX, z: endZ, sx: 1, sz: 1 },
    { id: "far-right", x: wingOuterX, z: -endZ, sx: 1, sz: -1 },
  ];
  for (const c of corners) {
    const x0 = c.x;
    const x1 = c.x + c.sx * cornerSize;
    const z0 = c.z;
    const z1 = c.z + c.sz * cornerSize;
    const top = ground - PLANTER.drop;
    const p: PlanterSpec = {
      id: `planter-corner-${c.id}`,
      minX: Math.min(x0, x1),
      maxX: Math.max(x0, x1),
      minZ: Math.min(z0, z1),
      maxZ: Math.max(z0, z1),
      top,
      bottom: top - PLANTER.height,
      out: { x: c.sx, z: 0 },
      bulbs: false,
    };
    planters.push(p);
    const far = c.sz < 0;
    const px = c.x + c.sx * cornerSize * 0.55;
    const pz = c.z + c.sz * cornerSize * 0.55;
    plants.push({
      id: `pine-${c.id}`,
      kind: "pine",
      x: px,
      y: soilY(p),
      z: pz,
      yaw: leanYaw(c.sx, c.sz * 0.8),
      // The near corners frame the bottom of the portrait view: keep them shorter.
      scale: far ? 0.62 : 0.52,
      variant: far ? 1 : 2,
    });
  }

  /* Behind the deck (+X): planters on the deck's back hull with two pines. */
  const backFace = { axis: "x" as const, coord: backX, sign: 1 as const };
  const backMid = (backMinZ + backMaxZ) / 2;
  const backHalf = (backMaxZ - backMinZ) / 2;
  const backSpots = [backMid - backHalf + 2.2, backMid, backMid + backHalf - 2.2];
  backSpots.forEach((c, i) => {
    const p = planterOn(`planter-back-${i}`, backFace, c, 3.6, upper, true, 1.3);
    planters.push(p);
    if (i === 1) {
      plants.push(...planterPlants(p, 50, ["crystal", "bush", "crystal", "bush", "crystal"], (k) => (k === "bush" ? BUSH_SCALE : CRYSTAL_SCALE)));
    } else {
      // A pine toward the outer end, flowers toward the middle.
      const sz = c < backMid ? -1 : 1;
      plants.push({ id: `pine-back-${i}`, kind: "pine", x: backX + 0.98, y: soilY(p), z: c + sz * 0.7, yaw: leanYaw(1, sz * 0.35), scale: 0.39, variant: i });
      const crystals = planterPlants(p, 60 + i, ["crystal", "crystal", "crystal", "crystal"], () => 0.9);
      plants.push(...crystals.filter((f) => (f.z - c) * sz < 0.2));
    }
  });

  /* Bunting masts: along the far end hull (-Z), in the gaps between its planters, and behind the deck (+X). */
  const farMastXs = [endLeft + 0.4, endLeft + 6.5, endLeft + 12.7, endRight - 0.3];
  farMastXs.forEach((x, i) => masts.push({ id: `mast-far-${i}`, x, z: -endZ - 0.28, baseY: ground - 0.9, topY: ground + 6.3, radius: 0.085, wind: WIND }));
  const backMastZs = [backMinZ + 0.2, backMid - 2.6, backMid + 2.6, backMaxZ - 0.2];
  backMastZs.forEach((z, i) => masts.push({ id: `mast-back-${i}`, x: backX + 0.28, z, baseY: upper - 0.9, topY: upper + 4.3, radius: 0.085, wind: WIND }));

  /* Launch gantries on each wing's outer hull, beside the rocket. */
  const finRadius = Math.max(...layout.bases.map((b) => b.rocket.radius));
  for (const r of rockets) {
    const g: GantrySpec = {
      team: r.team,
      x: wingOuterX + 1.0,
      z: r.z,
      half: 0.72,
      baseY: ground - 1.4,
      topY: ground + 6.4,
      armY: ground + 4.7,
      // The clamp stops outside the fins' radius, so the winner's rocket climbs past it cleanly.
      armToX: r.x + finRadius + 0.2,
      mastTopY: ground + 7.5,
    };
    gantries.push(g);
  }

  /* Team flags on poles outside the wing railing, two per rocket. */
  for (const w of wings) {
    const team: TeamId = w.maxZ > 0 ? 0 : 1;
    const inner = w.maxZ > 0 ? w.minZ : w.maxZ;
    const outer = w.maxZ > 0 ? w.maxZ : w.minZ;
    const s = Math.sign(outer - inner);
    for (const [k, z] of [inner + s * 0.8, outer - s * 0.35].entries()) {
      flags.push({ id: `flag-${team}-${k}`, team, x: w.maxX + 0.32, z, baseY: ground - 0.9, topY: ground + 5.2, width: 1.5, height: 0.95, wind: WIND });
    }
  }

  /* Bunting with bulbs: the far end, gantry to gantry around the back of the deck. */
  const mastTop = (m: MastSpec): P3 => ({ x: m.x, y: m.topY - 0.25, z: m.z });
  const gantryTop = (g: GantrySpec): P3 => ({ x: g.x, y: g.topY + 0.15, z: g.z });
  const far = masts.filter((m) => m.id.startsWith("mast-far"));
  const back = masts.filter((m) => m.id.startsWith("mast-back"));
  const g0 = gantries.find((g) => g.team === 0)!;
  const g1 = gantries.find((g) => g.team === 1)!;
  const chain: P3[] = [...far.map(mastTop), gantryTop(g1), ...back.map(mastTop), gantryTop(g0)];
  for (let i = 0; i + 1 < chain.length; i++) {
    const a = chain[i]!;
    const b = chain[i + 1]!;
    const span = Math.hypot(b.x - a.x, b.z - a.z);
    strings.push({ id: `bunting-${i}`, from: a, to: b, sag: Math.min(1.1, 0.12 * span + 0.2), pennants: true, bulbs: true, wireWithLights: false });
  }

  /*
   * A festoon of bulbs swagged under the deck's front edge (from deeper under the deck the
   * deck itself hides it): the wide landscape camera sees it through the gap. It stops
   * short of the ramps' top ends.
   */
  const festoonX = deck.minX + 0.12;
  const festoonY = deck.hullBottom - 0.1;
  const festoonReach = (deck.maxZ - deck.minZ) / 2 - 1.2;
  const festoonMid = (deck.minZ + deck.maxZ) / 2;
  const swags = 4;
  for (let i = 0; i < swags; i++) {
    const z0 = festoonMid - festoonReach + (2 * festoonReach * i) / swags;
    const z1 = festoonMid - festoonReach + (2 * festoonReach * (i + 1)) / swags;
    strings.push({ id: `festoon-deck-${i}`, from: { x: festoonX, y: festoonY, z: z0 }, to: { x: festoonX, y: festoonY, z: z1 }, sag: 0.42, pennants: false, bulbs: true, wireWithLights: true });
  }

  /*
   * Seagulls: lazy loops behind the deck, over the far end, and one high circle over the
   * far half. None passes between the wide camera and play (the near end, the -X side).
   */
  const centreY = ground;
  const gulls: GullSpec[] = [
    { id: "gull-back-0", cx: backX + 7, cy: centreY + 11, cz: -4, radius: 6.5, speed: 0.3, phase: 0.4 },
    { id: "gull-back-1", cx: backX + 4, cy: centreY + 13.5, cz: 11, radius: 5.5, speed: -0.26, phase: 2.1 },
    { id: "gull-far", cx: -2, cy: centreY + 14, cz: -endZ - 8, radius: 8, speed: 0.22, phase: 4.0 },
    { id: "gull-high", cx: 6, cy: centreY + 18, cz: -10, radius: 14, speed: -0.13, phase: 1.2 },
    { id: "gull-back-2", cx: backX + 11, cy: centreY + 16, cz: 6, radius: 7.5, speed: 0.2, phase: 5.3 },
  ];

  const steam: SteamSource[] = rockets.map((r) => {
    const g = gantries.find((q) => q.team === r.team)!;
    const plinthTop = r.y + LAUNCH_PLINTH_TOP;
    const mouth = (dz: number): P3 => ({ x: wingOuterX + TRENCH.out0, y: ground - 0.35, z: r.z + dz });
    return {
      team: r.team,
      base: { x: r.x, y: plinthTop, z: r.z },
      solidRadius: ROCKET_SOLID_RADIUS,
      vent: { x: g.armToX, y: g.armY, z: g.z },
      trench: [mouth(-(g.half + 0.75)), mouth(g.half + 0.75)],
    };
  });

  return { planters, plants, masts, gantries, flags, strings, gulls, steam };
}

export const ARENA_DRESSING: DressingLayout = buildDressing();

/* ------------------------------------------------------------ camera solids */

/** An upright cylinder the manual chase camera should not pass through (chase-camera.ts props shape). */
export interface DressingSolid {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
}

/** A pine at scale 1: its height, and how wide its lower boughs are to a camera. */
const PINE = { height: 7.2, boughs: 1.5 } as const;

/**
 * The tall dressing as upright cylinders, in the shape the chase camera takes for floor
 * props: gantry towers, pines, masts and flag poles. Near
 * the edges the third-person camera's arm can swing out over the hull; with these it pulls
 * in instead of ending up inside a lattice or a tree.
 */
export function dressingSolids(d: DressingLayout = ARENA_DRESSING): DressingSolid[] {
  const out: DressingSolid[] = [];
  for (const g of d.gantries) out.push({ x: g.x, y: g.baseY, z: g.z, radius: g.half * Math.SQRT2 + 0.1, height: g.mastTopY - g.baseY });
  for (const p of d.plants) {
    if (p.kind === "pine") out.push({ x: p.x, y: p.y, z: p.z, radius: PINE.boughs * p.scale, height: PINE.height * p.scale });
  }
  for (const m of d.masts) out.push({ x: m.x, y: m.baseY, z: m.z, radius: m.radius + 0.12, height: m.topY - m.baseY });
  for (const f of d.flags) out.push({ x: f.x, y: f.baseY, z: f.z, radius: 0.18, height: f.topY - f.baseY });
  return out;
}

/* ----------------------------------------------------------------- strings */

/** Point on a sagging string at s in [0, 1]. */
export function stringPoint(s: StringSpec, t: number): P3 {
  return {
    x: s.from.x + (s.to.x - s.from.x) * t,
    y: s.from.y + (s.to.y - s.from.y) * t - s.sag * 4 * t * (1 - t),
    z: s.from.z + (s.to.z - s.from.z) * t,
  };
}

/* ---------------------------------------------------------------- gulls */

/** Seagull height bob and glide timing, shared with the gull shader. */
export const GULL = {
  bob: 0.45,
  bobRate: 0.5,
  /** Wingspan, metres (tip to tip). */
  span: 1.35,
  flapRate: 7.5,
  /** Bank into the turn, radians. */
  bank: 0.32,
} as const;

/** A gull's centre at time t (seconds) on its orbit. */
export function gullPosition(g: GullSpec, t: number): P3 {
  const a = g.phase + g.speed * t;
  return { x: g.cx + Math.cos(a) * g.radius, y: g.cy + Math.sin(t * GULL.bobRate + g.phase) * GULL.bob, z: g.cz + Math.sin(a) * g.radius };
}

/* ---------------------------------------------------------------- steam */

/** Fade-in and fade-out over a puff's life (shared with the steam shader). */
export const STEAM_FADE = { in: 0.14, outStart: 0.45 } as const;

/**
 * One steam puff slot. Over its life u in [0, 1) the puff moves out along `dir`, rises with
 * an ease-out, drifts downwind (+X) and swells, fading in and out; then it starts again.
 * The steam shader evaluates puffAt's curve from these numbers (as vertex attributes).
 */
export interface PuffSpec {
  team: TeamId;
  kind: "trench" | "side" | "vent";
  origin: P3;
  /** Unit horizontal direction the puff travels out along. */
  dir: { x: number; z: number };
  out0: number;
  out1: number;
  rise: number;
  /** Downwind drift (along WIND) at the end of its life. */
  drift: number;
  /** Billboard half-size at birth and at the end. */
  s0: number;
  s1: number;
  /** Life offset in [0, 1) and lives per second. */
  phase: number;
  rate: number;
}

export interface SteamPuff {
  x: number;
  y: number;
  z: number;
  /** Half the billboard's side, metres. */
  size: number;
  alpha: number;
}

function smooth(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

export function puffAt(p: PuffSpec, u: number): SteamPuff {
  const out = p.out0 + (p.out1 - p.out0) * u;
  return {
    x: p.origin.x + p.dir.x * out + WIND.x * p.drift * u * u,
    y: p.origin.y + p.rise * (1 - (1 - u) * (1 - u)),
    z: p.origin.z + p.dir.z * out + WIND.z * p.drift * u * u,
    size: p.s0 + (p.s1 - p.s0) * u,
    alpha: smooth(0, STEAM_FADE.in, u) * (1 - smooth(STEAM_FADE.outStart, 1, u)),
  };
}


/**
 * `count` puff slots across both rockets (even split), from three sources:
 *
 *   trench  big soft puffs billowing out of the wing's outer hull under the launch pad,
 *           off the deck entirely, rising beside the gantry
 *   side    puffs from a vent on the body's downwind side: they clear head room within the
 *           first moments of their life, still inside the rocket's solid footprint, and
 *           only then swell and drift out
 *   vent    a plume off the gantry arm's clamp near the nose, billowing downwind
 *
 * so no puff ever clouds walkable floor (dressing.test.mts checks every one over its life).
 */
export function steamPuffs(steam: readonly SteamSource[], count: number): PuffSpec[] {
  const out: PuffSpec[] = [];
  const perRocket = Math.floor(count / Math.max(1, steam.length));
  const downwind = Math.atan2(WIND.z, WIND.x);
  for (const s of steam) {
    const trenches = Math.ceil(perRocket * 0.42);
    const vents = Math.ceil((perRocket - trenches) / 2);
    const sides = perRocket - trenches - vents;
    for (let k = 0; k < trenches; k++) {
      const j = hash01(s.team * 401 + k + 9);
      const mouth = s.trench[k % s.trench.length]!;
      // Out of the hull (+X), fanned a little along it; never back toward the wing.
      const a = (j - 0.5) * 0.8;
      out.push({
        team: s.team,
        kind: "trench",
        origin: mouth,
        dir: { x: Math.cos(a), z: Math.sin(a) },
        out0: 0,
        out1: 1.1 + 0.4 * j,
        rise: 2.0 + 0.6 * j,
        drift: 0.8,
        s0: TRENCH.s0,
        s1: 0.85 + 0.2 * j,
        phase: (k + 0.45 * j) / trenches,
        rate: 0.36 + 0.06 * j,
      });
    }
    for (let k = 0; k < vents; k++) {
      const j = hash01(s.team * 101 + k);
      // Fan out a little either side of the breeze.
      const a = downwind + (j - 0.5) * 0.9;
      out.push({
        team: s.team,
        kind: "vent",
        origin: s.vent,
        dir: { x: Math.cos(a), z: Math.sin(a) },
        out0: 0.05,
        out1: 0.5,
        rise: 1.9 + 0.5 * j,
        drift: 0.9,
        s0: 0.2,
        s1: 0.78 + 0.16 * j,
        phase: (k + 0.37 * j) / vents,
        rate: 0.45 + 0.08 * j,
      });
    }
    const sideOrigin = { x: s.base.x + Math.cos(downwind) * BODY_VENT.radius, y: s.base.y + BODY_VENT.height, z: s.base.z + Math.sin(downwind) * BODY_VENT.radius };
    for (let k = 0; k < sides; k++) {
      const j = hash01(s.team * 307 + k + 20);
      const a = downwind + (j - 0.5) * 1.1;
      out.push({
        team: s.team,
        kind: "side",
        origin: sideOrigin,
        dir: { x: Math.cos(a), z: Math.sin(a) },
        out0: 0,
        out1: 0.9,
        rise: 1.7 + 0.4 * j,
        drift: 0.6,
        s0: 0.1,
        s1: 0.55 + 0.1 * j,
        phase: (k + 0.41 * j) / sides,
        rate: 0.5 + 0.08 * j,
      });
    }
  }
  return out;
}

/* ---------------------------------------------------------------- tiers */

export interface DressingTier {
  /** String-light bulbs, their wires and their glow halos. */
  lights: boolean;
  gulls: number;
  /** Flakes of falling snow. */
  snow: number;
  /** Steam puffs across both rockets. */
  steam: number;
  /** Waving, bobbing, sway, flapping and twinkle run (off on low, like the arena's ambient motion). */
  animate: boolean;
}

/**
 * What each tier draws. Low keeps only the static dressing (snow boxes,
 * plants, poles, gantries, flags: 2 draw calls); birds, falling
 * snow, steam and lights (bulbs plus their glow) come in from medium (7 draw calls). Steam takes a quarter
 * of the scene's particle cap (quality.maxParticles), at most 24 puffs.
 */
export function dressingTier(tier: QualityTier, maxParticles: number): DressingTier {
  if (tier === "low") return { lights: false, gulls: 0, snow: 0, steam: 0, animate: false };
  const steam = Math.max(0, Math.min(24, Math.floor(maxParticles / 4)));
  return { lights: true, gulls: tier === "high" ? 5 : 4, snow: tier === "high" ? 420 : 220, steam: steam - (steam % 2), animate: true };
}

/** Draw calls the dressing adds per tier (one merged or instanced mesh per material). */
export function dressingDrawCalls(t: DressingTier): number {
  return 2 + (t.lights ? 2 : 0) + (t.gulls > 0 ? 1 : 0) + (t.snow > 0 ? 1 : 0) + (t.steam > 0 ? 1 : 0);
}
