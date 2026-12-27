/**
 * Where every environment prop goes, in world metres. Pure data derived from
 * ARENA_LAYOUT: bases (rockets, launch plinths, deposit pads), fuel spawners, the layout's
 * decor anchors, plus a little extra dressing placed by hand and validated in checks.ts
 * (clear of every path, pad, rocket and spawner, on a walkable slab).
 */
import { ARENA_LAYOUT, NODES, type ArenaLayout, type NodeId, type TeamId } from "@lofi/game-core";
import type { WorldVec3 } from "../contracts";
import { simMetresToWorld, simYawToWorld } from "../world/coords";
import type { EnvModelId } from "./config";
import type { KitContact } from "./kit";

/** Footprint radius at scale 1 (round props: half extent; boxy ones: half diagonal). */
const MODEL_FOOTPRINT: Record<EnvModelId, number> = {
  rocket_home: 1.3,
  rocket_away: 1.3,
  pad_deposit: 1.5,
  fuel_spawner: 1.12,
  recovery_beacon: 0.415,
  flag_away: 0.7,
  flag_home: 0.7,
  crate_navy: 0.553,
  crate_snow: 0.553,
  vent_fan: 0.82,
  console: 0.63,
  barrier_low: 0.956,
  antenna: 0.6,
  snowballs: 0.47,
};

/** Half extents (x, z) of the model's bounding box at scale 1. */
const MODEL_HALF_EXTENTS: Record<EnvModelId, readonly [number, number]> = {
  rocket_home: [1.3, 1.3],
  rocket_away: [1.3, 1.3],
  pad_deposit: [1.5, 1.5],
  fuel_spawner: [1.115, 1.026],
  recovery_beacon: [0.412, 0.408],
  flag_away: [0.522, 0.466],
  flag_home: [0.522, 0.466],
  crate_navy: [0.391, 0.391],
  crate_snow: [0.391, 0.391],
  vent_fan: [0.584, 0.579],
  console: [0.471, 0.419],
  barrier_low: [0.931, 0.216],
  antenna: [0.429, 0.42],
  snowballs: [0.44, 0.38],
};

/** World XZ corners of a placement's scaled, rotated bounding box. */
export function footprintCorners(p: PropPlacement): [number, number][] {
  const [hx, hz] = MODEL_HALF_EXTENTS[p.model];
  const ax = hx * p.scale[0];
  const az = hz * p.scale[2];
  const c = Math.cos(p.yaw);
  const s = Math.sin(p.yaw);
  // rotation.y maps local (x, z) to (x cos + z sin, -x sin + z cos).
  return [
    [-ax, -az],
    [ax, -az],
    [ax, az],
    [-ax, az],
  ].map(([lx, lz]) => [p.position.x + lx! * c + lz! * s, p.position.z - lx! * s + lz! * c]);
}

/** Height at scale 1. */
export const MODEL_HEIGHT: Record<EnvModelId, number> = {
  rocket_home: 4,
  rocket_away: 4,
  pad_deposit: 0.3,
  fuel_spawner: 0.6,
  recovery_beacon: 1,
  flag_away: 2,
  flag_home: 2,
  crate_navy: 0.8,
  crate_snow: 0.8,
  vent_fan: 1,
  console: 1.1,
  barrier_low: 0.7,
  antenna: 2.5,
  snowballs: 0.55,
};

/** Largest uniform scale a decor prop may take when its anchor has room (characters render ~2x). */
const MAX_DECOR_SCALE: Partial<Record<EnvModelId, number>> = {
  crate_navy: 1.25,
  crate_snow: 1.25,
  vent_fan: 1.25,
  console: 1.5,
  recovery_beacon: 1.25,
  barrier_low: 1,
  flag_away: 1,
  flag_home: 1,
};

/** Flags are stretched upward so team colours read from the high camera. */
const FLAG_STRETCH_Y = 1.3;

/**
 * Walk-through props sit flush with the floor (agents run straight across them):
 * squashed in Y and sunk slightly so their top stays within 0.1 m of the surface.
 */
const FLUSH = {
  padScaleY: 0.45,
  padSink: 0.035,
  spawnerScaleY: 0.22,
  spawnerSink: 0.04,
} as const;

/** The rocket stands on a full-height pad_deposit used as a launch plinth. */
const LAUNCH_PLINTH_HEIGHT = MODEL_HEIGHT.pad_deposit;

export type PropRole = "rocket" | "launch-pad" | "deposit-pad" | "spawner" | "beacon" | "flag" | "dressing";

export interface PropPlacement {
  id: string;
  model: EnvModelId;
  role: PropRole;
  /** Base centre (the model origin) in world metres. */
  position: WorldVec3;
  /** World rotation.y (models face +Z). */
  yaw: number;
  scale: readonly [number, number, number];
  /** Footprint radius in world metres after scaling. */
  footprint: number;
  team: TeamId | null;
  /** "core" props exist on every tier; "decor" ones only with decorDensity "full". */
  tier: "core" | "decor";
  /** The node a spawner, pad or beacon belongs to. */
  node: NodeId | null;
}

const w = (x: number, y: number, z: number): WorldVec3 => simMetresToWorld(x, y, z);

function basePlacements(layout: ArenaLayout): PropPlacement[] {
  const out: PropPlacement[] = [];
  for (const base of layout.bases) {
    const pad = w(base.pad.x, base.pad.y, base.pad.z);
    out.push({
      id: `pad-${base.team}`,
      model: "pad_deposit",
      role: "deposit-pad",
      position: { x: pad.x, y: pad.y - FLUSH.padSink, z: pad.z },
      yaw: 0,
      scale: [base.pad.radius / MODEL_FOOTPRINT.pad_deposit, FLUSH.padScaleY, base.pad.radius / MODEL_FOOTPRINT.pad_deposit],
      footprint: base.pad.radius,
      team: base.team,
      tier: "core",
      node: base.node,
    });
    const rocket = w(base.rocket.x, base.rocket.y, base.rocket.z);
    const yaw = simYawToWorld(base.rocket.yaw);
    out.push({
      id: `launch-pad-${base.team}`,
      model: "pad_deposit",
      role: "launch-pad",
      position: rocket,
      // A disc: no need to turn it with the rocket (keeps its box inside the wing railings).
      yaw: 0,
      scale: [1, 1, 1],
      footprint: MODEL_FOOTPRINT.pad_deposit,
      team: base.team,
      tier: "core",
      node: null,
    });
    const s = base.rocket.height / MODEL_HEIGHT.rocket_home;
    out.push({
      id: `rocket-${base.team}`,
      model: base.team === 0 ? "rocket_home" : "rocket_away",
      role: "rocket",
      position: { x: rocket.x, y: rocket.y + LAUNCH_PLINTH_HEIGHT, z: rocket.z },
      yaw,
      scale: [s, s, s],
      footprint: base.rocket.radius,
      team: base.team,
      tier: "core",
      node: null,
    });
  }
  for (const spawn of layout.fuelSpawns) {
    const p = w(spawn.position.x, spawn.position.y, spawn.position.z);
    out.push({
      id: `spawner-${spawn.node}`,
      model: "fuel_spawner",
      role: "spawner",
      position: { x: p.x, y: p.y - FLUSH.spawnerSink, z: p.z },
      yaw: 0,
      scale: [1, FLUSH.spawnerScaleY, 1],
      footprint: MODEL_FOOTPRINT.fuel_spawner,
      team: null,
      tier: "core",
      node: spawn.node,
    });
  }
  return out;
}

function isNodeId(value: string): value is NodeId {
  return value in NODES;
}

function decorPlacements(layout: ArenaLayout): PropPlacement[] {
  const out: PropPlacement[] = [];
  for (const anchor of layout.decor) {
    const model: EnvModelId = anchor.hint;
    const fit = Math.min(MAX_DECOR_SCALE[model] ?? 1, anchor.radius / MODEL_FOOTPRINT[model]);
    const flag = model === "flag_away" || model === "flag_home";
    const beacon = model === "recovery_beacon";
    const nodeId = anchor.id.replace(/^beacon-/, "");
    const p = w(anchor.position.x, anchor.position.y, anchor.position.z);
    const yaw = simYawToWorld(anchor.yaw);
    out.push({
      id: anchor.id,
      model,
      role: flag ? "flag" : beacon ? "beacon" : "dressing",
      position: p,
      yaw,
      scale: [fit, fit * (flag ? FLAG_STRETCH_Y : 1), fit],
      footprint: MODEL_FOOTPRINT[model] * fit,
      team: anchor.team,
      tier: flag || beacon ? "core" : "decor",
      node: beacon && isNodeId(nodeId) ? nodeId : null,
    });
    // A smaller crate stacked on each crate anchor (stays inside the bottom crate's footprint).
    if (model === "crate_navy" || model === "crate_snow") {
      out.push({
        id: `${anchor.id}-stack`,
        model,
        role: "dressing",
        position: { x: p.x, y: p.y + MODEL_HEIGHT[model] * fit, z: p.z },
        yaw: yaw + 0.55,
        scale: [fit * 0.72, fit * 0.72, fit * 0.72],
        footprint: MODEL_FOOTPRINT[model] * fit * 0.72,
          team: anchor.team,
        tier: "decor",
        node: null,
      });
    }
  }
  return out;
}

interface ExtraSpec {
  id: string;
  model: EnvModelId;
  /** World XZ. */
  x: number;
  z: number;
  yaw: number;
  scale: number;
  team: TeamId | null;
  role: PropRole;
  tier: "core" | "decor";
}

/**
 * Hand-placed dressing in world metres, mirrored per team (z -> -z). Each spot was chosen
 * off every path and is re-checked by checks.ts against the live layout.
 */
const EXTRA_TEAM0: Omit<ExtraSpec, "team">[] = [
  // A second team flag on the other side of the base, so each base is framed by two. Behind the
  // rocket: any nearer the pad and it fills a side of the screen when a battle starts.
  { id: "flag-b", model: "flag_home", x: 4.2, z: 18.55, yaw: Math.PI, scale: 1, role: "flag", tier: "core" },
  // A cairn of prayer flags on the wing behind the rocket.
  { id: "antenna", model: "antenna", x: 5.52, z: 18.45, yaw: 0, scale: 1, role: "dressing", tier: "decor" },
  // Crate on the wing between the gap railing and the rocket.
  { id: "crate-wing", model: "crate_navy", x: 3.45, z: 12.7, yaw: 0.35, scale: 1.1, role: "dressing", tier: "decor" },
];

/** Neutral island dressing between the lower and centre lanes. */
const EXTRA_NEUTRAL: ExtraSpec[] = [
  // Snowballs, ready to throw.
  { id: "snowballs-0", model: "snowballs", x: -4, z: 2, yaw: Math.PI / 2, scale: 1, team: null, role: "dressing", tier: "decor" },
  { id: "snowballs-1", model: "snowballs", x: -4, z: -2, yaw: Math.PI / 2, scale: 1, team: null, role: "dressing", tier: "decor" },
];

const TEAM_SWAP: Partial<Record<EnvModelId, EnvModelId>> = {
  flag_home: "flag_away",
  crate_navy: "crate_snow",
  rocket_home: "rocket_away",
};

function extraPlacements(layout: ArenaLayout): PropPlacement[] {
  const specs: ExtraSpec[] = [...EXTRA_NEUTRAL];
  for (const spec of EXTRA_TEAM0) {
    specs.push({ ...spec, id: `${spec.id}-0`, team: 0 });
    specs.push({
      ...spec,
      id: `${spec.id}-1`,
      team: 1,
      model: TEAM_SWAP[spec.model] ?? spec.model,
      z: -spec.z,
      // Mirror across the z = 0 plane: yaw -> PI - yaw.
      yaw: Math.PI - spec.yaw,
    });
  }
  const y = layout.groundY;
  return specs.map((spec) => {
    const flag = spec.role === "flag";
    return {
      id: spec.id,
      model: spec.model,
      role: spec.role,
      position: { x: spec.x, y, z: spec.z },
      yaw: spec.yaw,
      scale: [spec.scale, spec.scale * (flag ? FLAG_STRETCH_Y : 1), spec.scale],
      footprint: MODEL_FOOTPRINT[spec.model] * spec.scale,
      team: spec.team,
      tier: spec.tier,
      node: null,
    };
  });
}

export function arenaPlacements(layout: ArenaLayout = ARENA_LAYOUT): PropPlacement[] {
  return [...basePlacements(layout), ...decorPlacements(layout), ...extraPlacements(layout)];
}

export const ARENA_PLACEMENTS: readonly PropPlacement[] = arenaPlacements();

/** Props flush with the floor (agents run across them): they cast no contact shade. */
const FLUSH_ROLES = new Set<PropRole>(["deposit-pad", "spawner"]);

/**
 * The footprints that shade the floor around them (kit.ts bakes a soft contact shade into
 * the floor's vertex colours), for the props a tier actually shows: core props always,
 * dressing only with "full" decor. Round props are a circle; long ones (barriers, consoles)
 * a capsule along their long side. Rockets stand on their plinth, which covers it.
 */
export function floorContacts(decor: "minimal" | "full", placements: readonly PropPlacement[] = ARENA_PLACEMENTS): KitContact[] {
  const out: KitContact[] = [];
  for (const p of placements) {
    if (FLUSH_ROLES.has(p.role) || p.role === "rocket" || p.id.endsWith("-stack")) continue;
    if (p.tier === "decor" && decor !== "full") continue;
    const [hx, hz] = MODEL_HALF_EXTENTS[p.model];
    const ax = hx * p.scale[0];
    const az = hz * p.scale[2];
    const long = Math.max(ax, az);
    const short = Math.min(ax, az);
    // rotation.y maps local +X to world (cos, -sin) in (x, z).
    const c = Math.cos(p.yaw);
    const s = Math.sin(p.yaw);
    const axis = ax >= az ? { x: c, z: -s } : { x: s, z: c };
    const reach = long > short * 1.5 ? long - short : 0;
    const radius = reach > 0 ? short : (ax + az) / 2;
    out.push({
      a: { x: p.position.x - axis.x * reach, z: p.position.z - axis.z * reach },
      b: { x: p.position.x + axis.x * reach, z: p.position.z + axis.z * reach },
      radius,
      y: p.position.y,
    });
  }
  return out;
}
