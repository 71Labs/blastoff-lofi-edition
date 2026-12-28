/**
 * The royale maps' pure geometry (docs/ROYALE.md, "The match": "You pick a landing spot
 * on the map (or drop with the crowd)", and the HUD's minimap). No React, no DOM: tested in
 * map-model.test.mts.
 *
 * Frames: the maps draw the island north up, so map x = world x (east, right) and map y =
 * world z (south, down), in metres. The island's heightfield spans ±MAP_HALF metres; the
 * raster (island-raster.ts) covers exactly that square.
 *
 *   landing        the drop points (game-core world().dropPoints, indices are what an entrant's
 *                  `drop` takes), the nearest one to a tap, a keyboard step to the next one,
 *                  and each place's own (its rally, the first six points)
 *   minimap        the pointer's turn for your heading
 *   hit direction  which way on screen whoever hit you is, and where on its edge
 *   cars           where the cars are on the maps, turned to their headings (wrecks too)
 *   way back       how far and which way to the safe circle while you're outside it
 */
import { royale } from "@lofi/game-core";

const MM = 0.001;

/** Half the heightfield's side, metres: the maps' extent. */
export const MAP_HALF = royale.HALF_EXTENT_MILLI * MM;
/** The heightfield's side, metres. */
export const MAP_SIZE = MAP_HALF * 2;

/* ------------------------------------------------------------------ frames */

/** A point on a map box (0..1 across and down) as world metres. */
export function mapToWorld(u: number, v: number): { x: number; z: number } {
  return { x: (u - 0.5) * MAP_SIZE, z: (v - 0.5) * MAP_SIZE };
}

/** World metres as a share across and down the whole-island map (0..1), for CSS percentages. */
export function worldToMap(x: number, z: number): { u: number; v: number } {
  return { u: x / MAP_SIZE + 0.5, v: z / MAP_SIZE + 0.5 };
}

/* ------------------------------------------------------------------ landing */

export interface LandingPoint {
  /** Index into world().dropPoints. */
  index: number;
  /** Metres. */
  x: number;
  z: number;
  place: royale.PlaceId | null;
}

/** Every drop point in metres. */
export function landingPoints(world: royale.World = royale.world()): LandingPoint[] {
  return world.dropPoints.map((p, index) => ({ index, x: p.x * MM, z: p.z * MM, place: p.place }));
}

/** The drop point nearest (x, z) metres. */
export function nearestLanding(points: readonly LandingPoint[], x: number, z: number): LandingPoint {
  let best = points[0]!;
  let bestD = Number.POSITIVE_INFINITY;
  for (const p of points) {
    const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
    if (d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

/** A place's own drop point (its rally, where the bots and the "drop at" buttons land). */
export function placeLanding(points: readonly LandingPoint[], place: royale.Place): LandingPoint {
  const x = place.rally.x * MM;
  const z = place.rally.z * MM;
  return points.find((p) => p.place === place.id && p.x === x && p.z === z) ?? nearestLanding(points, x, z);
}

/** Arrow-key nudge on the drop map, metres. */
export const KEY_STEP = 8;

/**
 * The drop point a keyboard nudge of (dx, dz) metres lands on: the nearest one to the moved
 * pin that is a different point and lies the way the key points. Walks further out (up to
 * the island's edge) until one does; stays put when none does.
 */
export function stepLanding(points: readonly LandingPoint[], from: LandingPoint, dx: number, dz: number): LandingPoint {
  const length = Math.hypot(dx, dz);
  if (!(length > 0)) return from;
  const ux = dx / length;
  const uz = dz / length;
  for (let reach = length; reach <= MAP_SIZE; reach += length) {
    const tx = from.x + ux * reach;
    const tz = from.z + uz * reach;
    let best: LandingPoint | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    for (const p of points) {
      if (p.index === from.index) continue;
      // Only points ahead, within 60° of the key's direction.
      const px = p.x - from.x;
      const pz = p.z - from.z;
      const along = px * ux + pz * uz;
      if (along <= 0 || along < Math.hypot(px, pz) * 0.5) continue;
      const d = (p.x - tx) * (p.x - tx) + (p.z - tz) * (p.z - tz);
      if (d < bestD) {
        best = p;
        bestD = d;
      }
    }
    if (best && bestD <= reach * reach) return best;
  }
  return from;
}

/** The place a landing point is in (or the place it is nearest within `near` metres), for "near Momo Market". */
export function placeNear(world: royale.World, x: number, z: number, near = 18): royale.Place | null {
  const inside = royale.placeAt(Math.round(x / MM), Math.round(z / MM), world);
  if (inside) return inside;
  let best: royale.Place | null = null;
  let bestD = near;
  for (const place of world.places) {
    const d = Math.hypot(place.centre.x * MM - x, place.centre.z * MM - z) - boundsRadius(place);
    if (d < bestD) {
      best = place;
      bestD = d;
    }
  }
  return best;
}

function boundsRadius(place: royale.Place): number {
  const b = place.bounds;
  return (Math.min(b.maxX - b.minX, b.maxZ - b.minZ) / 2) * MM;
}

/** Where the drop map's pin sits, in words. */
export function landingLabel(world: royale.World, point: LandingPoint): string {
  const place = point.place ? world.places.find((p) => p.id === point.place)! : placeNear(world, point.x, point.z);
  if (!place) return "Open ground";
  return point.place ? place.name : `Near ${place.name}`;
}

/* ------------------------------------------------------------------ minimap */

/**
 * The turn (degrees, clockwise) for a pointer drawn pointing up (north) so that it points
 * along a world facing yaw: a model facing +Z turned by `yaw` looks along (sin, cos) in (x, z),
 * and on the north-up map +z is down.
 */
export function pointerDegrees(yaw: number): number {
  const degrees = 180 - (yaw * 180) / Math.PI;
  return ((degrees % 360) + 360) % 360;
}

/**
 * The turn of the arrow toward whoever hit you (radians, clockwise from screen-up) toward a shooter at
 * (dx, dz) from you, for a camera looking along the facing yaw `viewYaw`: straight ahead is
 * up; facing yaws grow to your left (facing +z, +x is on your left), so a shooter at a
 * larger yaw than the view turns the arc anticlockwise.
 */
export function hurtAngle(viewYaw: number, dx: number, dz: number): number {
  return viewYaw - Math.atan2(dx, dz);
}

/** Where on the screen's edge something at `angle` (hurtAngle: 0 ahead, clockwise) sits, as shares across and down. */
export function edgePoint(angle: number): { x: number; y: number } {
  return { x: 0.5 + Math.sin(angle) * 0.46, y: 0.5 - Math.cos(angle) * 0.44 };
}

/* --------------------------------------------------------------------- cars */

export interface MapCar {
  id: number;
  /** Metres. */
  x: number;
  z: number;
  /** Its turn on the north-up map (degrees, clockwise), for a glyph drawn pointing up. */
  degrees: number;
  wrecked: boolean;
  /** Someone's at the wheel. */
  driven: boolean;
}

/**
 * The cars the maps show (state.vehicles, metres): every car but the one you drive (your
 * pointer is there). Wrecks stay on the map, charred: they're cover.
 */
export function mapCars(vehicles: readonly royale.RoyaleVehicle[], you: number): MapCar[] {
  const out: MapCar[] = [];
  for (const v of vehicles) {
    if (v.driver !== null && v.driver === you) continue;
    const yaw = (v.heading * Math.PI * 2) / royale.VEHICLE_HEADING_STEPS;
    out.push({ id: v.id, x: v.x * MM, z: v.z * MM, degrees: pointerDegrees(yaw), wrecked: v.wreckedTick !== null, driven: v.driver !== null });
  }
  return out;
}

/* ---------------------------------------------------------------- way back    */

export interface WayBack {
  /** You stand outside the safe circle. */
  outside: boolean;
  /** Metres to the safe circle's edge (0 inside). */
  distance: number;
  /** The way to the circle's centre, degrees clockwise from north (map up). */
  degrees: number;
}

/**
 * The way back: while you're outside the safe circle (x, z, radius in metres), how far its
 * edge is and which way its centre lies. A closed blizzard (radius 0) has no inside.
 */
export function wayBack(meX: number, meZ: number, circle: { x: number; z: number; radius: number }): WayBack {
  const dx = circle.x - meX;
  const dz = circle.z - meZ;
  const d = Math.hypot(dx, dz);
  const outside = !(d < circle.radius);
  // atan2(east, north): north is −z.
  const degrees = ((((Math.atan2(dx, -dz) * 180) / Math.PI) % 360) + 360) % 360;
  return { outside, distance: outside ? Math.max(0, d - circle.radius) : 0, degrees };
}

/** "42 m" for a distance cue (whole metres, at least 1). */
export function formatMetres(metres: number): string {
  return `${Math.max(1, Math.round(metres))} m`;
}
