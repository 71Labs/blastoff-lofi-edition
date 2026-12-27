/**
 * Gun feel for your own shots in a battle, presentation only: nothing here reaches the input or
 * the sim. The camera's recoil kick, on critically damped springs (the same impulse settles the
 * same at 30 or 144 Hz).
 *
 *   Spring       one critically damped axis: give it a velocity, step it toward a target
 *   RecoilKick   pitch, roll and yaw springs: each shot kicks the view up a touch and rolls
 *                and turns it a hair to alternating sides, back at rest in about 0.2 s; each
 *                axis is clamped small. Off (it reads zero) with `enabled` false: reduced motion
 *
 * Pure: no three.js, no React. Tested in __tests__/gun-feel.test.mts.
 */

/** A critically damped spring on one axis: `value` rests at the step's target. */
export class Spring {
  value = 0;
  velocity = 0;
  readonly omega: number;

  constructor(stiffness = 220) {
    this.omega = Math.sqrt(Math.max(0, stiffness));
  }

  /** The exact critically damped solution over `dt` seconds (frame-rate independent). */
  step(dt: number, target = 0): number {
    if (!Number.isFinite(dt) || dt <= 0) return this.value;
    const x = this.value - target;
    const c = this.velocity + this.omega * x;
    const decay = Math.exp(-this.omega * dt);
    this.value = target + (x + c * dt) * decay;
    this.velocity = (this.velocity - this.omega * c * dt) * decay;
    return this.value;
  }

  reset(): void {
    this.value = 0;
    this.velocity = 0;
  }
}

/** The kick's springs' stiffness: peaks about 40 ms after the shot, ~90% gone by 0.2 s. */
const RECOIL_STIFFNESS = 600;
/** A shot's impulse on each axis (radians a second): up, and to one side then the other. */
const RECOIL_IMPULSE = { pitch: 0.8, roll: 0.45, yaw: 0.25 } as const;
/** The most each axis turns the view, however fast you fire (radians). */
export const RECOIL_MAX = { pitch: 0.03, roll: 0.02, yaw: 0.012 } as const;

export interface RecoilPose {
  /** Up (+) about the camera's right axis, radians. */
  pitch: number;
  /** About the view direction, radians. */
  roll: number;
  /** Left (+) about the camera's up axis, radians. */
  yaw: number;
}

const clamp = (value: number, limit: number): number => Math.max(-limit, Math.min(limit, value));

export class RecoilKick {
  /** False (reduced motion): no kicks, and the pose reads zero. */
  enabled = true;
  private readonly pitch = new Spring(RECOIL_STIFFNESS);
  private readonly roll = new Spring(RECOIL_STIFFNESS);
  private readonly yaw = new Spring(RECOIL_STIFFNESS);
  private side = 1;
  private readonly pose: RecoilPose = { pitch: 0, roll: 0, yaw: 0 };

  /** Your shot: kick the view up, and roll and turn it toward this shot's side (sides alternate). */
  fire(strength = 1): void {
    if (!this.enabled) return;
    const s = Number.isFinite(strength) ? Math.max(0, strength) : 0;
    this.pitch.velocity += RECOIL_IMPULSE.pitch * s;
    this.roll.velocity += RECOIL_IMPULSE.roll * s * this.side;
    this.yaw.velocity += RECOIL_IMPULSE.yaw * s * this.side;
    this.side = -this.side;
  }

  /** Steps the springs `dt` seconds; returns the view's offset now (the same object every call). */
  update(dt: number): RecoilPose {
    if (!this.enabled) {
      this.reset();
      return this.pose;
    }
    this.pose.pitch = clamp(this.pitch.step(dt), RECOIL_MAX.pitch);
    this.pose.roll = clamp(this.roll.step(dt), RECOIL_MAX.roll);
    this.pose.yaw = clamp(this.yaw.step(dt), RECOIL_MAX.yaw);
    return this.pose;
  }

  /** At rest (a new battle, reduced motion). */
  reset(): void {
    this.pitch.reset();
    this.roll.reset();
    this.yaw.reset();
    this.side = 1;
    this.pose.pitch = 0;
    this.pose.roll = 0;
    this.pose.yaw = 0;
  }
}
