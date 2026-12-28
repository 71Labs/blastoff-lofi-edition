/**
 * Where your snow goes: exactly where the crosshair is. The view's ray finds what's under the
 * crosshair (a rival, a car, a wall, the ground), and the gun is laid on that spot from your eye,
 * held over by just what the snow falls on the way there. Aim help then draws it to a rival close to
 * the crosshair and leads one who's running.
 */
import { royale } from "@lofi/game-core";
import type { AimHelp } from "./aim-settings";

/** A ray in world metres: from (ox, oy, oz) along (dx, dy, dz) (unit). */
export interface AimRay {
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dy: number;
  dz: number;
}

/** A rival's feet (m), and how it's moving over the ground (m a tick). */
export interface Rival {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
}

/** A car in the way: its middle, base and size (m). */
export interface Obstacle {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
}

export interface Aim {
  /** World facing yaw, and how far up from level, before the drop's allowance (radians): where the gun points. */
  yaw: number;
  pitch: number;
  /** RoyaleInput.rise: up from level, with the drop allowed for (mm a metre). */
  rise: number;
  /** To what's under the crosshair (m). */
  distance: number;
  /** The rival under the crosshair or drawn to by aim help (its index), or -1. */
  rival: number;
}

/** A yeti as big as the sim's: its radius and height, and the middle of its chest and head (m). */
const BODY_RADIUS = 0.5;
const BODY_TOP = 2.4;
const CHEST = 1.25;
const HEAD = 2;
/** Nothing nearer than this along the view's ray counts (m): what's beside you isn't what you're aiming at. */
const NEAREST = 1.2;
/** Aim help reaches this far round the crosshair (radians): from the hip, and aimed in. */
const REACH: Record<AimHelp, readonly [hip: number, aimed: number]> = {
  off: [0, 0],
  light: [0.045, 0.024],
  strong: [0.13, 0.07],
};
/** Thumbs get more of it than a mouse. */
const THUMBS = 1.8;
/** How much of a run it leads. */
const LEAD: Record<AimHelp, number> = { off: 0, light: 0.75, strong: 1 };

export interface AimQuestion {
  ray: AimRay;
  /** Your eye: where the snow leaves (m). */
  eye: { x: number; y: number; z: number };
  rivals: readonly Rival[];
  cars: readonly Obstacle[];
  /** How far the gun in hand reaches (m). */
  range: number;
  gun: number;
  rules: royale.RoyaleRules;
  help: AimHelp;
  thumbs: boolean;
  aimedIn: boolean;
  /** The first solid thing on the way from a to b (m), or null. */
  block(ax: number, ay: number, az: number, bx: number, by: number, bz: number): { x: number; y: number; z: number } | null;
}

/** How far along the ray it meets an upright cylinder, or -1. */
function meets(ray: AimRay, from: number, x: number, y: number, z: number, radius: number, height: number): number {
  const a = ray.dx * ray.dx + ray.dz * ray.dz;
  if (a < 1e-6) return -1;
  const mx = ray.ox - x;
  const mz = ray.oz - z;
  const b = mx * ray.dx + mz * ray.dz;
  const c = mx * mx + mz * mz - radius * radius;
  const root = b * b - a * c;
  if (root < 0) return -1;
  const near = Math.max(from, (-b - Math.sqrt(root)) / a);
  const far = (-b + Math.sqrt(root)) / a;
  if (far < near) return -1;
  // It may come in over the top, or under.
  const top = y + height;
  const at = ray.oy + ray.dy * near;
  if (at >= y && at <= top) return near;
  if (Math.abs(ray.dy) < 1e-6) return -1;
  const t = ((at > top ? top : y) - ray.oy) / ray.dy;
  return t >= near && t <= far ? t : -1;
}

export function takeAim(q: AimQuestion): Aim {
  const { ray, eye, rivals } = q;
  // From abreast of you on.
  const start = Math.max(0, (eye.x - ray.ox) * ray.dx + (eye.y - ray.oy) * ray.dy + (eye.z - ray.oz) * ray.dz) + NEAREST;
  let reach = start + q.range;
  let rival = -1;
  const stop = q.block(ray.ox + ray.dx * start, ray.oy + ray.dy * start, ray.oz + ray.dz * start, ray.ox + ray.dx * reach, ray.oy + ray.dy * reach, ray.oz + ray.dz * reach);
  if (stop) reach = Math.max(start, (stop.x - ray.ox) * ray.dx + (stop.y - ray.oy) * ray.dy + (stop.z - ray.oz) * ray.dz);
  for (const car of q.cars) {
    const t = meets(ray, start, car.x, car.y, car.z, car.radius, car.height);
    if (t >= 0 && t < reach) reach = t;
  }
  rivals.forEach((r, i) => {
    const t = meets(ray, start, r.x, r.y, r.z, BODY_RADIUS, BODY_TOP);
    if (t < 0 || t >= reach) return;
    reach = t;
    rival = i;
  });
  let x = ray.ox + ray.dx * reach;
  let y = ray.oy + ray.dy * reach;
  let z = ray.oz + ray.dz * reach;

  const cone = REACH[q.help][q.aimedIn ? 1 : 0] * (q.thumbs ? THUMBS : 1);
  if (rival < 0 && cone > 0) {
    let best = cone;
    rivals.forEach((r, i) => {
      const away = Math.hypot(r.x - eye.x, r.z - eye.z);
      if (away > q.range || away < 0.6) return;
      // Where the ray passes nearest its upright line, and how far outside its fur that is.
      const flat = Math.hypot(ray.dx, ray.dz);
      const along = ((r.x - ray.ox) * ray.dx + (r.z - ray.oz) * ray.dz) / (flat * flat);
      if (along < start) return;
      const ry = ray.oy + ray.dy * along;
      const ty = Math.max(r.y + 0.5, Math.min(r.y + 1.7, ry));
      const off = Math.max(0, Math.hypot(ray.ox + ray.dx * along - r.x, ray.oz + ray.dz * along - r.z) - BODY_RADIUS * 0.6);
      const angle = Math.hypot(off, ry - ty) / along;
      if (angle >= best || q.block(eye.x, eye.y, eye.z, r.x, r.y + CHEST, r.z)) return;
      best = angle;
      rival = i;
      x = r.x;
      y = ty;
      z = r.z;
    });
  } else if (rival >= 0) {
    // Through its middle, not the near side of its fur.
    const r = rivals[rival]!;
    const into = Math.max(0, (r.x - x) * ray.dx + (r.z - z) * ray.dz);
    x += ray.dx * into;
    y += ray.dy * into;
    z += ray.dz * into;
  }

  // You see over cover your gun doesn't: then it goes for the head.
  if (rival >= 0 && q.help !== "off") {
    const r = rivals[rival]!;
    if (y < r.y + HEAD && q.block(eye.x, eye.y, eye.z, x, y, z) && !q.block(eye.x, eye.y, eye.z, r.x, r.y + HEAD, r.z)) y = r.y + HEAD;
  }

  let distance = Math.max(0.5, Math.hypot(x - eye.x, z - eye.z));
  if (rival >= 0 && q.help !== "off") {
    const r = rivals[rival]!;
    const at = { x, z };
    // Twice: the further it leads, the longer the snow takes.
    for (let k = 0; k < 2; k += 1) {
      const { ticks } = royale.snowFlight(q.rules, q.gun, distance * 1000);
      x = at.x + r.vx * ticks * LEAD[q.help];
      z = at.z + r.vz * ticks * LEAD[q.help];
      distance = Math.max(0.5, Math.hypot(x - eye.x, z - eye.z));
    }
  }
  const level = ((y - eye.y) * 1000) / distance;
  const held = Math.hypot(distance, y - eye.y) * 1000;
  const rise = Math.max(-royale.RISE_MAX, Math.min(royale.RISE_MAX, Math.round(level + royale.snowFlight(q.rules, q.gun, held).rise)));
  return { yaw: Math.atan2(x - eye.x, z - eye.z), pitch: Math.atan(level / 1000), rise, distance, rival };
}
