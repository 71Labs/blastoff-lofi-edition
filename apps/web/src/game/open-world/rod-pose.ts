/**
 * Drift's rod in Lofi's hands (OpenHero poses him, OpenFishing draws the rod and its line):
 * pure maths, shared so his hands, the rod and the line's origin agree.
 *
 * - `rodElevation`: how steeply the rod points up (radians over level) for the line out now: on
 *   the cast it starts near upright and whips forward as the float flies, then settles; a bite
 *   dips it; the reel bends it lower the harder the fish pulls.
 * - `rodDirection`: the rod's way along (butt to tip) for a facing and that elevation.
 * - `rodGoals`: where his hands go: the right on the grip in front of him at his waist, a little
 *   to the right, the left on the butt below and behind it, along the rod.
 * - `heldRods`: what the hero drew this frame (his right fist on the grip, the rod's way), so the
 *   rod is drawn through his hand and the line runs from its tip (OpenFishing reads it after the
 *   hero's frame; it falls back to `rodGoals` when the hero didn't hold it).
 */
import { Vector3 } from "three";

/** The rod (m): its length, how far below the right hand the butt is, and the grip's place off his feet (right, forward, up) at scale 1. */
export const ROD = { length: 2.1, butt: 0.34, grip: { right: 0.16, forward: 0.32, up: 0.86 } } as const;

export interface RodLine {
  phase: "cast" | "wait" | "bite" | "reel";
  /** The tick the line went out. */
  castTick: number;
  /** 0..1000 (the reel's strain). */
  tension: number;
}

const DEG = Math.PI / 180;
/** Resting, on a bite, upright at the cast's start, whipped down mid-cast, and bent under a full strain. */
const REST = 36 * DEG;
const BITE = 26 * DEG;
const CAST_TOP = 78 * DEG;
const CAST_LOW = 22 * DEG;
const STRAINED = 20 * DEG;

const smooth = (t: number) => {
  const k = Math.max(0, Math.min(1, t));
  return k * k * (3 - 2 * k);
};

/** How steeply the rod points up for the line out (`tick` plus `alpha` of the next: the sim's clock as drawn). */
export function rodElevation(line: RodLine, tick: number, alpha: number, castTicks: number): number {
  if (line.phase === "cast") {
    const t = (tick - line.castTick + alpha) / Math.max(1, castTicks);
    if (t < 0.35) return CAST_TOP + (CAST_LOW - CAST_TOP) * smooth(t / 0.35);
    return CAST_LOW + (REST - CAST_LOW) * smooth((t - 0.35) / 0.65);
  }
  if (line.phase === "bite") return BITE;
  if (line.phase === "reel") return REST + (STRAINED - REST) * Math.min(1, Math.max(0, line.tension) / 900);
  return REST;
}

/** The rod's way (butt to tip) facing `facing` (rotation.y: (sin, cos) in x, z) at `elevation`. */
export function rodDirection(facing: number, elevation: number, out: Vector3): Vector3 {
  const c = Math.cos(elevation);
  return out.set(Math.sin(facing) * c, Math.sin(elevation), Math.cos(facing) * c);
}

/** His hands' goals: the right on the grip (in front, at his waist), the left on the butt along the rod from it. `scale`: his drawn size. */
export function rodGoals(feet: { x: number; y: number; z: number }, facing: number, scale: number, dir: Vector3, grip: Vector3, butt: Vector3): void {
  const fx = Math.sin(facing);
  const fz = Math.cos(facing);
  // His right as he faces (sin f, cos f): (-cos f, sin f).
  const rx = -fz;
  const rz = fx;
  const g = ROD.grip;
  grip.set(feet.x + (rx * g.right + fx * g.forward) * scale, feet.y + g.up * scale, feet.z + (rz * g.right + fz * g.forward) * scale);
  butt.copy(grip).addScaledVector(dir, -ROD.butt * scale);
}

/** The rod's butt and tip for a grip (his right fist) and its way. */
export function rodEnds(grip: Vector3, dir: Vector3, scale: number, butt: Vector3, tip: Vector3): void {
  butt.copy(grip).addScaledVector(dir, -ROD.butt * scale);
  tip.copy(butt).addScaledVector(dir, ROD.length);
}

export interface HeldRod {
  /** The hero held it this frame (OpenFishing reads it and clears it). */
  on: boolean;
  grip: Vector3;
  dir: Vector3;
  scale: number;
}

/** What the hero drew this frame, by walker. */
const heldRods = new WeakMap<object, HeldRod>();

export function heldRod(owner: object): HeldRod {
  let h = heldRods.get(owner);
  if (!h) {
    h = { on: false, grip: new Vector3(), dir: new Vector3(), scale: 1 };
    heldRods.set(owner, h);
  }
  return h;
}
