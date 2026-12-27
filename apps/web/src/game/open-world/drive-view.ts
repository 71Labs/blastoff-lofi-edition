/**
 * At the wheel, as the client sees it: pure numbers for OpenPlay's drive camera and controls,
 * and the trial clock's format (no three.js, no React; walker.test.mts checks them).
 *
 *   drive camera   behind the vehicle by kind (DRIVE_ARM), further with speed, the lens about
 *                  DRIVE_OVER_ROOF over its roof at DRIVE_PITCH; it comes back round behind the
 *                  vehicle DRIVE_RECENTRE_SECONDS after you last looked round
 *   controls       the throttle from the stick's vertical, or a pad's triggers (RT on, LT brake
 *                  then reverse) when either is pressed
 *   a crash        shakes the view by how hard it hit
 */
import { campaign, type openWorld } from "@lofi/game-core";
import type { ChaseTuning } from "@/game/battle/chase-camera";
import { OPEN_CHASE } from "./open-chase";

/** The per-mode camera numbers (OpenPlay CameraMode): extra arm and lift (m), shoulder share, extra lens (degrees), steer rate (1/s). */
export interface DriveCameraMode {
  arm: number;
  lift: number;
  shoulder: number;
  fov: number;
  steer: number;
}

/** The drive camera's arm behind a vehicle's centre by kind (m: behind its tail with room to see it), and how much further at top speed. */
export const DRIVE_ARM: Readonly<Record<openWorld.VehicleKind, number>> = { sports: 7, muscle: 7.2, suv: 7.8, pickup: 8.2, truck: 11, boat: 9 };
const DRIVE_ARM_SPEED = 1.8;
/** The lens rides about this far over the roof (m), at the drive camera's resting pitch. */
export const DRIVE_OVER_ROOF = 2.5;
export const DRIVE_PITCH = -0.16;
/** It turns back round behind the vehicle at this rate (1/s), this long after you last looked round (s). */
export const DRIVE_FOLLOW = 3.2;
export const DRIVE_RECENTRE_SECONDS = 1.5;
/** Its lens widens this much (degrees) at top speed. */
const DRIVE_FOV_SPEED = 7;

/**
 * At the wheel: the arm's extra length (over the on-foot arm) and the pivot's extra lift for a
 * vehicle `height` tall at `pace` (its speed's share of its top, 0..1): behind by kind, pulled
 * back with speed, the lens ~DRIVE_OVER_ROOF over the roof at DRIVE_PITCH.
 */
export function driveCamera(kind: openWorld.VehicleKind, height: number, pace: number, chase: ChaseTuning = OPEN_CHASE): DriveCameraMode {
  const arm = DRIVE_ARM[kind] + DRIVE_ARM_SPEED * Math.max(0, Math.min(1, pace));
  // The lens: pivot (pivotHeight) + lift, then up the arm by the pitch.
  const lens = chase.pivotHeight + chase.lift - Math.sin(DRIVE_PITCH) * arm;
  return { arm: arm - chase.armLength, lift: Math.max(0, height + DRIVE_OVER_ROOF - lens), shoulder: 0, fov: DRIVE_FOV_SPEED * Math.max(0, Math.min(1, pace)), steer: 0 };
}

/** The pad's trigger (or the stick) as the throttle: RT forward, LT brake then reverse. */
export function driveThrottle(stickY: number, triggers: { left: number; right: number }): number {
  const pedal = triggers.right - triggers.left;
  return Math.abs(pedal) > 0.05 ? pedal : stickY;
}

/** A crash's shake (0..1) from how hard it hit (mm/s). */
export function crashShake(speed: number): number {
  return Math.max(0.15, Math.min(1, speed / 14_000));
}

/** A trial's time: m:ss.cc (ticks at the sim's rate). */
export function trialClock(ticks: number, hz = campaign.CAMPAIGN_TICK_HZ): string {
  const centis = Math.max(0, Math.floor((ticks * 100) / hz));
  const minutes = Math.floor(centis / 6000);
  const seconds = Math.floor((centis % 6000) / 100);
  return `${minutes}:${String(seconds).padStart(2, "0")}.${String(centis % 100).padStart(2, "0")}`;
}

