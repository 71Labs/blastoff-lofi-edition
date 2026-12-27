/**
 * Sim -> world coordinates and camera framing.
 *
 * The sim frame runs base to base along +X (team 0 at x = 4, team 1 at x = 36) with the
 * lanes spread along Z. The world frame turns that +90 degrees about Y around the arena
 * centre (sim x = 20, z = 14):
 *
 *   world.x = sim.z - 14      lower lane -8, centre lane 0, upper deck +8
 *   world.y = sim.y
 *   world.z = 20 - sim.x      team 0 base +16, team 1 base -16
 *
 * It's a proper rotation (no mirroring), so models keep their handedness. A camera on the
 * +Z side looking toward -Z puts team 0 at the bottom of a portrait screen and the upper
 * deck on the right. Landscape views the arena from the -X side, which puts team 0 on
 * the right and the upper deck at the back.
 *
 * Pure functions; no React, no three.js.
 */
import { ARENA_LAYOUT, NODES, type NodeId, type RectXZ } from "@lofi/game-core";
import type { CameraPose, Orientation, ViewInsets, WorldRect, WorldVec3 } from "../contracts";

const CENTER_X = ARENA_LAYOUT.center.x;
const CENTER_Z = ARENA_LAYOUT.center.z;

export function simToWorld(xMilli: number, yMilli: number, zMilli: number, out: WorldVec3 = { x: 0, y: 0, z: 0 }): WorldVec3 {
  out.x = zMilli / 1000 - CENTER_Z;
  out.y = yMilli / 1000;
  out.z = CENTER_X - xMilli / 1000;
  return out;
}

export function simMetresToWorld(x: number, y: number, z: number, out: WorldVec3 = { x: 0, y: 0, z: 0 }): WorldVec3 {
  out.x = z - CENTER_Z;
  out.y = y;
  out.z = CENTER_X - x;
  return out;
}

export function worldToSimMetres(x: number, y: number, z: number, out: WorldVec3 = { x: 0, y: 0, z: 0 }): WorldVec3 {
  const simX = CENTER_X - z;
  const simZ = x + CENTER_Z;
  out.x = simX;
  out.y = y;
  out.z = simZ;
  return out;
}

export function nodeToWorld(node: NodeId, out: WorldVec3 = { x: 0, y: 0, z: 0 }): WorldVec3 {
  const n = NODES[node];
  return simMetresToWorld(n.x, n.y, n.z, out);
}

export function simRectToWorld(rect: RectXZ): WorldRect {
  return {
    minX: rect.minZ - CENTER_Z,
    maxX: rect.maxZ - CENTER_Z,
    minZ: CENTER_X - rect.maxX,
    maxZ: CENTER_X - rect.minX,
  };
}

/** Wraps an angle into (-PI, PI]. */
export function wrapAngle(angle: number): number {
  const turn = Math.PI * 2;
  let a = angle % turn;
  if (a <= -Math.PI) a += turn;
  if (a > Math.PI) a -= turn;
  return a;
}

/** Sim yaw 0 faces +Z sim, which is world +X, i.e. a world yaw of +PI/2. */
export function simYawToWorld(yaw: number): number {
  return wrapAngle(yaw + Math.PI / 2);
}

export function yawFromWorldDelta(dx: number, dz: number): number {
  return Math.atan2(dx, dz);
}

export function orientationFor(width: number, height: number): Orientation {
  return width >= height ? "landscape" : "portrait";
}

/** World yaw that faces from `team`'s base toward the enemy base. */
export function teamForwardYaw(team: 0 | 1): number {
  // Team 0 sits at world +Z and faces -Z (yaw PI); team 1 faces +Z (yaw 0).
  return team === 0 ? Math.PI : 0;
}

interface ViewSpec {
  /** Degrees above the horizon. */
  elevation: number;
  /** Unit XZ direction from the target toward the camera. */
  heading: { x: number; z: number };
  fov: number;
}

/**
 * Portrait looks from team 0's end (+Z); landscape from the lower-lane side (-X), so the
 * upper deck sits at the back. 45 degrees keeps characters taller on screen than a
 * steeper view (measured: ~14 CSS px for a 1.2 m character on a 390x844 phone at 58
 * degrees it was ~10 px), which is why actors should also render above native size.
 */
const VIEWS: Record<Orientation, ViewSpec> = {
  portrait: { elevation: 45, heading: { x: 0, z: 1 }, fov: 32 },
  landscape: { elevation: 50, heading: { x: -1, z: 0 }, fov: 30 },
};

/** Default HUD reservations: a score bar on top and the command bar in the thumb zone. */
export const DEFAULT_INSETS: Record<Orientation, ViewInsets> = {
  portrait: { top: 0.08, bottom: 0.14, left: 0.02, right: 0.02 },
  landscape: { top: 0.1, bottom: 0.12, left: 0.03, right: 0.03 },
};

/** Height of the box the camera keeps in view: floor to head height (actors draw about 2.3 m tall). */
const FIT_HEIGHT = 2.4;
/** Air kept around the paths when framing the play area. */
const PLAY_MARGIN = 1.5;

type V3 = [number, number, number];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * The part of the arena that matters for play, in world metres: every node plus a margin,
 * the deck, both pads and both rockets. The outer yard margin stays out, so the default
 * camera sits closer than it would for WORLD_BOUNDS.
 */
export const PLAY_REGION: WorldRect = (() => {
  const rects: WorldRect[] = [];
  for (const id of Object.keys(NODES) as NodeId[]) {
    const p = nodeToWorld(id);
    rects.push({ minX: p.x - PLAY_MARGIN, maxX: p.x + PLAY_MARGIN, minZ: p.z - PLAY_MARGIN, maxZ: p.z + PLAY_MARGIN });
  }
  for (const slab of ARENA_LAYOUT.slabs) {
    if (slab.kind === "deck" || slab.kind === "landing") rects.push(simRectToWorld(slab));
  }
  for (const base of ARENA_LAYOUT.bases) {
    for (const circle of [base.pad, base.rocket]) {
      const c = simMetresToWorld(circle.x, circle.y, circle.z);
      rects.push({ minX: c.x - circle.radius, maxX: c.x + circle.radius, minZ: c.z - circle.radius, maxZ: c.z + circle.radius });
    }
  }
  return {
    minX: Math.min(...rects.map((r) => r.minX)),
    maxX: Math.max(...rects.map((r) => r.maxX)),
    minZ: Math.min(...rects.map((r) => r.minZ)),
    maxZ: Math.max(...rects.map((r) => r.maxZ)),
  };
})();

/**
 * Closest camera distance along `dir` (unit, target -> camera) at which every point
 * projects inside the viewport minus the insets. Closed form per point: a point at
 * offset a from the target has depth a.f + d and must satisfy |a.r| <= k tanH (a.f + d).
 */
function fitDistance(dir: V3, target: V3, points: V3[], fovDeg: number, aspect: number, insets: ViewInsets): number {
  const f: V3 = [-dir[0], -dir[1], -dir[2]];
  const r = normalize(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  const tanV = Math.tan((fovDeg * Math.PI) / 360);
  const tanH = tanV * Math.max(0.1, aspect);
  const top = Math.max(0.05, 1 - 2 * insets.top);
  const bottom = Math.max(0.05, 1 - 2 * insets.bottom);
  const left = Math.max(0.05, 1 - 2 * insets.left);
  const right = Math.max(0.05, 1 - 2 * insets.right);
  let distance = 0;
  for (const p of points) {
    const a: V3 = [p[0] - target[0], p[1] - target[1], p[2] - target[2]];
    const ar = dot(a, r);
    const au = dot(a, u);
    const af = dot(a, f);
    const horizontal = ar >= 0 ? ar / (right * tanH) : -ar / (left * tanH);
    const vertical = au >= 0 ? au / (top * tanV) : -au / (bottom * tanV);
    distance = Math.max(distance, horizontal - af, vertical - af);
  }
  return distance;
}

/**
 * Frames `region` (world rect, floor to head height) for the orientation's view angle.
 * Use it for zoomed or follow cameras; cameraPose frames the whole play region.
 */
function framePose(orientation: Orientation, aspect: number, region: WorldRect, insets: Partial<ViewInsets> = {}): CameraPose {
  const view = VIEWS[orientation];
  const inset = { ...DEFAULT_INSETS[orientation], ...insets };
  const target: V3 = [(region.minX + region.maxX) / 2, 0, (region.minZ + region.maxZ) / 2];
  const el = (view.elevation * Math.PI) / 180;
  const dir: V3 = [Math.cos(el) * view.heading.x, Math.sin(el), Math.cos(el) * view.heading.z];
  const points: V3[] = [];
  for (const x of [region.minX, region.maxX]) {
    for (const y of [0, FIT_HEIGHT]) for (const z of [region.minZ, region.maxZ]) points.push([x, y, z]);
  }
  // Heads on the upper deck stand its height above the others (the ramps up to it run
  // between its nodes and the ground's, so they're covered too).
  for (const id of Object.keys(NODES) as NodeId[]) {
    const p = nodeToWorld(id);
    const inside = p.x >= region.minX && p.x <= region.maxX && p.z >= region.minZ && p.z <= region.maxZ;
    if (p.y > 0 && inside) points.push([p.x, p.y + FIT_HEIGHT, p.z]);
  }
  const distance = fitDistance(dir, target, points, view.fov, aspect, inset);
  return {
    position: [target[0] + dir[0] * distance, target[1] + dir[1] * distance, target[2] + dir[2] * distance],
    target,
    fov: view.fov,
  };
}

export function cameraPose(orientation: Orientation, aspect: number, insets: Partial<ViewInsets> = {}): CameraPose {
  return framePose(orientation, aspect, PLAY_REGION, insets);
}
