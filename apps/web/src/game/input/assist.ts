/**
 * Touch and gamepad help as pure maths:
 *
 * - Aim assist: firing (or pressing Freeze) on touch or a pad snaps the aim to the nearest
 *   standing rival within ±35° of the view and 7 m. The snapped aim is the input's aim
 *   step, so the shot goes exactly where the reticle locked.
 * - Camera follow: while you run with the stick and aren't dragging to look, the view
 *   turns gently toward a sideways run (never while backpedalling), so a trip home doesn't
 *   need a half-screen drag. Movement is relative to the view, so a held sideways stick
 *   runs a wide arc, as in most mobile action games.
 *
 * Yaws follow mapping.ts's convention: a world facing yaw looks along (sin yaw, cos yaw).
 */
import { wrapAngle } from "../world/coords";
import { clampStick, type Stick } from "./mapping";

export const AIM_ASSIST_CONE_RAD = (35 * Math.PI) / 180;
const AIM_ASSIST_RANGE_M = 7;
/** Camera follow: radians per second at full sideways tilt. */
export const FOLLOW_RATE = 1.4;
/** Below this stick tilt the view never follows. */
const FOLLOW_MIN_TILT = 0.3;

export interface Point {
  x: number;
  z: number;
}

/** The facing yaw to the nearest rival inside the assist cone and range, or null. */
export function assistedAimYaw(aimYaw: number, me: Point, rivals: readonly Point[]): number | null {
  let best: { yaw: number; off: number } | null = null;
  for (const rival of rivals) {
    const dx = rival.x - me.x;
    const dz = rival.z - me.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.05 || distance > AIM_ASSIST_RANGE_M) continue;
    const yaw = Math.atan2(dx, dz);
    const off = Math.abs(wrapAngle(yaw - aimYaw));
    if (off > AIM_ASSIST_CONE_RAD) continue;
    // Prefer the rival nearest the crosshair, then the nearer one.
    const score = off + distance * 0.02;
    if (!best || score < best.off) best = { yaw, off: score };
  }
  return best ? best.yaw : null;
}

/** The view yaw after `dt` seconds of following a sideways run (unchanged when it shouldn't follow). */
export function followYaw(yaw: number, stick: Stick, dt: number): number {
  const { x: right, y: forward } = clampStick(stick);
  const tilt = Math.hypot(right, forward);
  if (tilt < FOLLOW_MIN_TILT || dt <= 0) return yaw;
  // Backpedalling (mostly back): keep facing the way you look.
  if (forward < -Math.abs(right) * 0.6) return yaw;
  // The run's offset from the view: right is clockwise (yaw decreases, mapping.ts).
  const offset = Math.atan2(-right, Math.max(forward, 0.0001));
  const step = Math.min(Math.abs(offset), FOLLOW_RATE * Math.abs(right) * dt);
  return wrapAngle(yaw + Math.sign(offset) * step);
}
