/**
 * The open world's elites and bosses as the client sees them: pure maths over game-core's
 * campaign/bosses.ts (state.bosses, bossView, bossBar). No three.js, no React.
 *
 * - Sizes (`BOSS_LOOK`): where a big body's chest is (the reticle, the camera's aim), its head
 *   (pips), and how far the camera pulls back to keep it framed.
 * - How far a boss is through its mode (`bossProgress`: each move's own tell, its live part, the
 *   recovery or the overheat, the transition).
 * - Poses: the Bulwark's lowered-shoulder charge over the sentry's pose (`crusherPose`), the
 *   Frostwarden's joints (`wardenPose`: the sweep wound back, the charge's crouch, the vents'
 *   raised fists and slam, the transition's shudder, the slump, the fall) and the Frosttusk's
 *   hoist, sway and heat (`haulbackPose`).
 * - Furniture: a falling container's height over its circle (`containerDrop`), a sinking one's
 *   (`containerSink`), a seal's shutter (`sealShutter`).
 * - The HUD: the boss bar's model (`bossBarModel`: name, hp, phases, armour, the tag), its damage
 *   trail (`stepTrail`), the title card's epithet (`bossEpithet`), the victory card's lines.
 * - Feedback: the sounds (`bossCue`, the game's existing cues), camera kicks (`bossKick`).
 *
 * Distances are metres, angles radians (a model facing +z, its left +x).
 */
import { campaign } from "@lofi/game-core";
import { sentryPose, type SentryPose, type SentryPoseInput } from "./foes-view";
import type { CuePlay } from "./objects-view";

type FoeKind = campaign.FoeKind;
type FoeMode = campaign.FoeMode;
type BossMove = campaign.BossMove;

const clamp01 = (k: number): number => (k < 0 ? 0 : k > 1 ? 1 : k);
const smooth = (k: number): number => {
  const t = clamp01(k);
  return t * t * (3 - 2 * t);
};
const easeOut = (k: number): number => 1 - (1 - clamp01(k)) * (1 - clamp01(k));
const easeIn = (k: number): number => clamp01(k) * clamp01(k);
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

/* ------------------------------------------------------------------ sizes */

export interface BossLook {
  /** Its chest over its feet (m): the reticle and the camera's aim. */
  chest: number;
  /** The top of its head (m): pips over it. */
  head: number;
  /** Fighting it (locked on, or its bar up), the camera's arm is this much longer and its pivot this much higher (m). */
  arm: number;
  lift: number;
}

export const BOSS_LOOK: Readonly<Record<FoeKind, BossLook>> = {
  sentry: { chest: 1.25, head: 2.38, arm: 0, lift: 0 },
  drone: { chest: 0, head: 0.62, arm: 0, lift: 0 },
  crusher: { chest: 1.7, head: 3.05, arm: 0.6, lift: 0.2 },
  haulback: { chest: 3.6, head: 6.9, arm: 4.6, lift: 1.4 },
  dockwarden: { chest: 4.3, head: 6.3, arm: 3.6, lift: 1.1 },
};

/** The kinds big enough that the camera pulls back for them. */
export const isBigBoss = (kind: FoeKind): boolean => kind === "haulback" || kind === "dockwarden";

/** A boss lies this long before it's gone (s): falling, still, then fading. */
export const BOSS_DEAD_SECONDS = 4.2;

/* ------------------------------------------------------------------ progress */

/** The ticks of a mode a boss is in, for its move (0: a mode without an end). */
export function bossModeTicks(kind: FoeKind, mode: FoeMode, move: BossMove, step: number, phase: number, t: campaign.BossTicks, kt: campaign.FoeTicks): number {
  if (kind === "crusher") {
    if (mode === "tell") return kt.tell;
    if (mode === "active") return kt.active;
    if (mode === "recover") return kt.recover;
    if (mode === "stagger") return t.blastStagger;
    return 0;
  }
  switch (mode) {
    case "tell":
      if (move === "drop") return t.dropTell;
      if (move === "lane") return t.laneTell;
      if (move === "sweep") return step === 1 ? t.followTell : t.sweepTell;
      if (move === "charge") return t.chargeTell;
      if (move === "vents") return t.ventTell;
      return kt.tell;
    case "active":
      if (move === "drop") return t.dropActive;
      if (move === "lane") return t.laneActive;
      if (move === "sweep") return t.sweepActive;
      if (move === "charge") return t.chargeActive;
      if (move === "vents") return t.ventActive;
      return kt.active;
    case "recover":
      if (kind === "haulback") return move === "overheat" ? t.overheat : t.haulRecover;
      return phase === 2 ? t.recover2 : t.recover1;
    case "transition":
      return t.transition;
    default:
      return 0;
  }
}

/** How far through its mode (0..1) a boss is, `timer` ticks left of `length`. */
export function bossProgress(timer: number, length: number): number {
  return length > 0 ? clamp01(1 - timer / length) : 0;
}

/* ------------------------------------------------------------------ the Bulwark */

/**
 * The Bulwark: a sentry's pose, but its attack is the shoulder charge. The tell lowers the
 * guard-plate shoulder (its left) toward you, crouched, the head tucked, the right fist drawn
 * back, a foot pawing the ground; the charge drives in on that shoulder at a run; the recovery is
 * the sentry's slump, facing the way it went.
 */
export function crusherPose(inp: SentryPoseInput, out: SentryPose): SentryPose {
  sentryPose(inp, out);
  const p = inp.progress;
  if (inp.mode === "tell") {
    const w = easeOut(p / 0.6);
    const paw = p > 0.25 && p < 0.85 ? Math.max(0, Math.sin(inp.time * 13)) : 0;
    out.rootDrop = mix(0.07, 0.24, w);
    out.spinePitch = mix(0.1, 0.5, w);
    out.spineYaw = mix(0, 0.62, w);
    out.spineRoll = mix(0, 0.14, w);
    out.headPitch = mix(0, 0.28, w);
    out.headYaw = mix(0, -0.45, w);
    // The guard shoulder (left) tucked in front, the right fist drawn back.
    out.shoulderL = mix(-0.55, -0.35, w);
    out.elbowL = mix(-1.25, -1.6, w);
    out.rollL = mix(0.2, 0.05, w);
    out.shoulderR = mix(-0.75, 0.55, w);
    out.elbowR = mix(-1.1, -1.35, w);
    out.rollR = mix(-0.18, -0.4, w);
    out.hipL = mix(-0.28, -0.55, w);
    out.kneeL = mix(0.42, 0.85, w);
    // The right foot paws back.
    out.hipR = mix(0.12, 0.45, w) + 0.25 * paw;
    out.kneeR = mix(0.3, 0.6, w) + 0.35 * paw;
    out.visor = mix(1.3, 2.6, w) + (p > 0.75 ? 0.6 * Math.abs(Math.sin(inp.time * 30)) : 0);
    out.clamp = mix(0.6, 1.8, w);
    return out;
  }
  if (inp.mode === "active") {
    // Driving in on the shoulder: low, the legs at a run.
    const s = Math.sin(inp.time * 22);
    out.rootDrop = 0.2;
    out.rootForward = 0.25;
    out.spinePitch = 0.55;
    out.spineYaw = 0.62;
    out.spineRoll = 0.14;
    out.headPitch = 0.3;
    out.headYaw = -0.45;
    out.shoulderL = -0.35;
    out.elbowL = -1.6;
    out.rollL = 0.05;
    out.shoulderR = 0.6;
    out.elbowR = -1.35;
    out.rollR = -0.4;
    out.hipL = -0.7 * s - 0.2;
    out.hipR = 0.7 * s - 0.2;
    out.kneeL = Math.max(0, Math.cos(inp.time * 22)) * 1.1 + 0.2;
    out.kneeR = Math.max(0, -Math.cos(inp.time * 22)) * 1.1 + 0.2;
    out.visor = 2.8;
    out.clamp = 2;
    return out;
  }
  return out;
}

/* ------------------------------------------------------------------ the Frostwarden */

export interface WardenInput {
  mode: FoeMode;
  move: BossMove;
  /** 1: phase 2's follow-up sweep (mirrored, the left arm). */
  step: number;
  phase: number;
  progress: number;
  /** Seconds in the mode (the client's clock), its own clock, the walk cycle, the speed drawn (m/s). */
  modeTime: number;
  time: number;
  gait: number;
  speed: number;
  deadTime: number;
}

/** The Frostwarden's joints. Pitches: + leans forward (arms: - raises them forward and up); rolls: + spreads the left arm out, - the right. */
export interface WardenPose {
  /** Down into a crouch (m), forward along its facing (m), a lean (+ forward), a shudder's sway. */
  rootDrop: number;
  rootForward: number;
  lean: number;
  rootRoll: number;
  torsoYaw: number;
  torsoPitch: number;
  torsoRoll: number;
  headPitch: number;
  headYaw: number;
  shoulderL: number;
  shoulderR: number;
  rollL: number;
  rollR: number;
  elbowL: number;
  elbowR: number;
  hipL: number;
  hipR: number;
  /** Its reactor core's and visor's glow (1 calm), and the fall (0 standing .. 1 down). */
  core: number;
  visor: number;
  fall: number;
  fade: number;
}

export function freshWardenPose(): WardenPose {
  return { rootDrop: 0, rootForward: 0, lean: 0, rootRoll: 0, torsoYaw: 0, torsoPitch: 0, torsoRoll: 0, headPitch: 0, headYaw: 0, shoulderL: -0.08, shoulderR: 0.06, rollL: 0.08, rollR: -0.08, elbowL: -0.2, elbowR: -0.2, hipL: 0, hipR: 0, core: 1, visor: 1, fall: 0, fade: 1 };
}

const WARDEN_REST: Readonly<WardenPose> = Object.freeze(freshWardenPose());

export function wardenPose(inp: WardenInput, out: WardenPose): WardenPose {
  Object.assign(out, WARDEN_REST);
  const p = inp.progress;
  const breathe = Math.sin(inp.time * 1.1);
  // The follow-up sweep is the mirror: the left arm.
  const left = inp.step === 1;
  const arm = (pitch: number, roll: number, elbow: number) => {
    if (left) {
      out.shoulderL = pitch;
      out.rollL = -roll;
      out.elbowL = elbow;
    } else {
      out.shoulderR = pitch;
      out.rollR = roll;
      out.elbowR = elbow;
    }
  };
  const turn = left ? -1 : 1;
  switch (inp.mode) {
    case "idle":
    case "patrol":
    case "return":
    case "chase": {
      const moving = clamp01(inp.speed / 0.5);
      const s = Math.sin(inp.gait);
      const swing = mix(0.22, 0.38, clamp01((inp.speed - 2) / 2.5)) * moving;
      out.hipL = -s * swing;
      out.hipR = s * swing;
      out.shoulderL = s * swing * 0.6 - 0.12;
      out.shoulderR = -s * swing * 0.6 - 0.12;
      out.rootDrop = Math.abs(Math.cos(inp.gait)) * 0.12 * moving;
      out.rootRoll = s * 0.04 * moving;
      out.torsoYaw = -s * 0.08 * moving;
      out.lean = 0.06 * moving;
      if (inp.mode === "idle") {
        // Powered down at its post: hunched, the core low, breathing slowly.
        out.lean = 0.12 + 0.015 * breathe;
        out.headPitch = 0.35;
        out.core = 0.45 + 0.1 * breathe;
        out.visor = 0.3;
        out.elbowL = out.elbowR = -0.35;
      } else {
        // On its feet in the fight: fists ready.
        out.elbowL = out.elbowR = mix(-0.75, -0.45, moving);
        out.rollL = 0.18;
        out.rollR = -0.18;
        out.torsoPitch = 0.03 * breathe * (1 - moving);
        out.core = 1.15;
        out.visor = 1.3;
      }
      return out;
    }
    case "alert": {
      // Powering up: the head comes up, the arms flex out, the core lights.
      const k = smooth(p);
      out.lean = mix(0.12, -0.05, k);
      out.headPitch = mix(0.35, -0.15, k);
      out.rollL = mix(0.08, 0.5, k);
      out.rollR = mix(-0.08, -0.5, k);
      out.elbowL = out.elbowR = mix(-0.35, -1.1, k);
      out.core = mix(0.45, 2.4, k);
      out.visor = mix(0.3, 2.2, k);
      return out;
    }
    case "tell": {
      const w = easeOut(p / 0.8);
      const shiver = p > 0.78 ? Math.sin(inp.time * 60) * 0.03 : 0;
      out.core = mix(1.2, 2.6, w);
      out.visor = mix(1.3, 2.6, w) + (p > 0.78 ? 0.6 * Math.abs(Math.sin(inp.time * 28)) : 0);
      if (inp.move === "sweep") {
        // Wound back: the arm out wide behind it, the body turned away, crouched.
        arm(mix(-0.2, 0.55, w) + shiver, mix(-0.2, -1.35, w), mix(-0.5, -0.15, w));
        out.torsoYaw = mix(0, -0.75, w) * turn;
        out.torsoPitch = mix(0, 0.08, w);
        out.rootDrop = mix(0, 0.35, w);
        out.headYaw = mix(0, 0.5, w) * turn;
        if (left) {
          out.shoulderR = -0.6;
          out.elbowR = -1.1;
        } else {
          out.shoulderL = -0.6;
          out.elbowL = -1.1;
        }
        out.hipL = mix(0, -0.22, w);
        out.hipR = mix(0, 0.18, w);
      } else if (inp.move === "charge") {
        // Head down, both arms back, low.
        out.rootDrop = mix(0, 0.55, w);
        out.lean = mix(0, 0.32, w);
        out.torsoPitch = mix(0, 0.2, w);
        out.headPitch = mix(0, -0.25, w);
        out.shoulderL = out.shoulderR = mix(0, 0.85, w) + shiver;
        out.rollL = mix(0.08, 0.35, w);
        out.rollR = mix(-0.08, -0.35, w);
        out.elbowL = out.elbowR = mix(-0.2, -0.6, w);
        out.hipL = mix(0, -0.35, w);
        out.hipR = mix(0, 0.3, w);
      } else {
        // The vents: both fists raised high, then held, trembling.
        out.shoulderL = out.shoulderR = mix(-0.1, -2.9, w) + shiver;
        out.rollL = mix(0.08, 0.2, w);
        out.rollR = mix(-0.08, -0.2, w);
        out.elbowL = out.elbowR = mix(-0.2, -0.6, w);
        out.torsoPitch = mix(0, -0.18, w);
        out.headPitch = mix(0, -0.2, w);
        out.rootDrop = mix(0, 0.15, w);
      }
      return out;
    }
    case "active": {
      const k = easeOut(p);
      out.core = 2.8;
      out.visor = 2.8;
      if (inp.move === "sweep") {
        arm(-1.35, mix(-1.35, 0.9, k), -0.12);
        out.torsoYaw = mix(-0.75, 0.85, k) * turn;
        out.rootDrop = 0.35;
        out.rootForward = 0.4 * k;
        out.hipL = -0.3;
        out.hipR = 0.25;
      } else if (inp.move === "charge") {
        const s = Math.sin(inp.time * 14);
        out.rootDrop = 0.4;
        out.lean = 0.38;
        out.headPitch = -0.2;
        out.shoulderL = out.shoulderR = 0.9;
        out.rollL = 0.35;
        out.rollR = -0.35;
        out.elbowL = out.elbowR = -0.6;
        out.hipL = -0.5 * s - 0.1;
        out.hipR = 0.5 * s - 0.1;
      } else {
        // The slam: both fists down into the floor.
        out.shoulderL = out.shoulderR = mix(-2.9, -0.55, k);
        out.elbowL = out.elbowR = -0.25;
        out.torsoPitch = mix(-0.18, 0.62, k);
        out.lean = 0.12 * k;
        out.rootDrop = mix(0.15, 0.6, k);
        out.headPitch = 0.2 * k;
      }
      return out;
    }
    case "recover": {
      // Spent: slumped over, the arms hanging, the core flickering low (your opening).
      const back = smooth((p - 0.75) / 0.25);
      const slump = (1 - back) * smooth(p / 0.15);
      out.lean = mix(0, 0.28, slump);
      out.torsoPitch = mix(0, 0.35, slump);
      out.headPitch = mix(0, 0.45, slump);
      out.rootDrop = mix(0, 0.45, slump);
      out.shoulderL = out.shoulderR = mix(-0.12, 0.25, slump);
      out.rollL = mix(0.18, 0.05, slump);
      out.rollR = mix(-0.18, -0.05, slump);
      out.elbowL = out.elbowR = mix(-0.6, -0.1, slump);
      out.core = mix(1.1, 0.35, slump) + 0.25 * slump * Math.abs(Math.sin(inp.time * 17));
      out.visor = mix(1.2, 0.3, slump);
      return out;
    }
    case "transition": {
      // Venting: arms flung wide, head back, shaking, the core strobing.
      const k = smooth(p / 0.15) * (1 - smooth((p - 0.85) / 0.15));
      const shake = Math.sin(inp.time * 47) * 0.05 + Math.sin(inp.time * 31) * 0.04;
      out.rollL = mix(0.08, 1.15, k);
      out.rollR = mix(-0.08, -1.15, k);
      out.shoulderL = out.shoulderR = mix(0, -0.45, k);
      out.elbowL = out.elbowR = mix(-0.2, -0.35, k);
      out.torsoPitch = mix(0, -0.3, k) + shake * k;
      out.torsoRoll = shake * 1.5 * k;
      out.rootRoll = shake * k;
      out.headPitch = mix(0, -0.5, k);
      out.rootDrop = 0.2 * k;
      out.core = 1.5 + 2 * Math.abs(Math.sin(inp.time * 19));
      out.visor = 2.5;
      return out;
    }
    case "dead": {
      // To its knees, then over forward; the core out; then gone.
      const d = inp.deadTime;
      const kneel = easeOut(d / 0.7);
      const over = easeIn((d - 0.6) / 0.8);
      out.rootDrop = mix(0, 1.6, kneel);
      out.hipL = out.hipR = mix(0, -1.2, kneel);
      out.torsoPitch = mix(0, 0.4, kneel);
      out.shoulderL = out.shoulderR = mix(0, 0.3, kneel);
      out.headPitch = mix(0, 0.6, kneel);
      out.fall = over;
      out.core = Math.max(0, 1.8 * (1 - d / 1.2)) * (0.6 + 0.4 * Math.abs(Math.sin(d * 23)));
      out.visor = Math.max(0, 1 - d / 0.8);
      out.fade = 1 - clamp01((d - (BOSS_DEAD_SECONDS - 1)) / 1);
      return out;
    }
    default:
      return out;
  }
}

/* ------------------------------------------------------------------ the Frosttusk */

export interface FrosttuskInput {
  mode: FoeMode;
  move: BossMove;
  progress: number;
  time: number;
  /** Speed drawn (m/s) and acceleration along its facing (m/s²). */
  speed: number;
  accel: number;
  deadTime: number;
}

export interface FrosttuskPose {
  /** The spreader's height under the top frame (0 at the top, m down), the frame's pitch and roll (sway), its heat (0..1), the cab's warning lamps (0..1), fade, and how far it has sunk (dead, m). */
  hoist: number;
  pitch: number;
  roll: number;
  heat: number;
  lamp: number;
  sag: number;
  fade: number;
}

/** The spreader hangs this far under the top frame (m): carrying, hoisted up for a drop. */
export const HOIST_CARRY = 3.1;
export const HOIST_UP = 0.6;

export function haulbackPose(inp: FrosttuskInput, out: FrosttuskPose): FrosttuskPose {
  out.hoist = HOIST_CARRY + 0.05 * Math.sin(inp.time * 1.3);
  out.pitch = Math.max(-0.05, Math.min(0.05, -inp.accel * 0.012));
  out.roll = 0.01 * Math.sin(inp.time * 0.9);
  out.heat = 0;
  out.lamp = inp.mode === "idle" ? 0 : 0.35;
  out.sag = 0;
  out.fade = 1;
  const p = inp.progress;
  if (inp.mode === "tell") {
    out.lamp = Math.abs(Math.sin(inp.time * 14));
    if (inp.move === "drop") {
      // Hoisting: the container comes up the frame, the machine bracing.
      out.hoist = mix(HOIST_CARRY, HOIST_UP, easeOut(p / 0.6)) + (p > 0.8 ? Math.sin(inp.time * 50) * 0.04 : 0);
      out.pitch -= 0.015 * smooth(p);
    } else {
      // The lane: it rears back on its springs.
      out.pitch = mix(0, -0.045, smooth(p)) + (p > 0.75 ? Math.sin(inp.time * 45) * 0.008 : 0);
    }
  } else if (inp.mode === "active") {
    out.lamp = 1;
    if (inp.move === "drop") out.hoist = HOIST_UP;
  } else if (inp.mode === "recover" && inp.move === "overheat") {
    // Overheated: red-hot, sagging on its legs, the spreader slumped down.
    const on = smooth(p / 0.12) * (1 - smooth((p - 0.88) / 0.12));
    out.heat = on * (0.8 + 0.2 * Math.sin(inp.time * 9));
    out.sag = 0.22 * on;
    out.hoist = mix(HOIST_CARRY, HOIST_CARRY + 0.9, on);
    out.roll += 0.012 * Math.sin(inp.time * 23) * on;
    out.lamp = 0;
  } else if (inp.mode === "dead") {
    const d = inp.deadTime;
    out.sag = mix(0, 0.9, easeIn(d / 1.2));
    out.pitch = mix(0, 0.08, easeOut(d / 1.4));
    out.roll = mix(0, -0.06, easeOut(d / 1.6));
    out.hoist = mix(HOIST_CARRY, 5.2, easeIn(d / 0.8));
    out.heat = Math.max(0, 0.6 - d * 0.3);
    out.lamp = 0;
    out.fade = 1 - clamp01((d - (BOSS_DEAD_SECONDS - 1)) / 1);
  }
  return out;
}

/* ------------------------------------------------------------------ furniture */

/** A falling container's height over its circle (m) at its drop's tell `p` (0..1): it hangs high, sways down, then falls in the last quarter. */
export function containerDrop(p: number): number {
  const HIGH = 18;
  const HANG = 10;
  if (p < 0.72) return mix(HIGH, HANG, easeOut(p / 0.72));
  return HANG * (1 - easeIn((p - 0.72) / 0.28));
}

/** A container gone: it sinks into the ground over this (s). */
export const SINK_SECONDS = 0.7;

/** How far (m) a container `since` s past its "container-gone" has sunk, and its fade. */
export function containerSink(since: number, height: number): { drop: number; fade: number } {
  const k = clamp01(since / SINK_SECONDS);
  return { drop: easeIn(k) * height * 0.9, fade: 1 - smooth((k - 0.2) / 0.8) };
}

/** A seal's shutter opening: its bottom edge over the floor (m, `top` when open); it drops fast and bounces, it rolls up slowly. */
export function sealShutter(sealed: boolean, since: number, top: number): number {
  if (sealed) {
    const fall = 0.45;
    if (since < fall) return top * (1 - easeIn(since / fall));
    // A bounce off the floor.
    const b = since - fall;
    return b < 0.25 ? Math.sin((b / 0.25) * Math.PI) * 0.35 : 0;
  }
  return top * smooth(since / 1.4);
}

/* ------------------------------------------------------------------ the HUD */

/** What the boss bar shows (a re-render only when one of these changes). */
export interface BossBarModel {
  /** Its foe (keys the bar: another boss is another bar). */
  foe: number;
  kind: FoeKind;
  name: string;
  hp: number;
  maxHp: number;
  /** Phases: how many, and which it's in. */
  phases: number;
  phase: number;
  /** Armour pips (the relay feed live), of armourMax; 0 max: none. */
  armour: number;
  armourMax: number;
  /** A state that opens it up: "Overheated", "Guard broken"; null none. */
  tag: string | null;
  /** It's down (the bar drains, then goes). */
  down: boolean;
}

/** The Bulwark's bar's name (an elite has no encounter of its own). */
const CRUSHER_NAME = "Bulwark";

/** The boss bar from a BossView (game-core bossBar, or the Bulwark you're on). */
export function bossBarModel(v: campaign.BossView, armourMax: number): BossBarModel {
  const tag = v.exposed ? "Overheated" : v.guardBroken ? "Guard broken" : v.mode === "transition" ? "Venting" : null;
  return {
    foe: v.foe,
    kind: v.kind,
    name: v.kind === "crusher" ? CRUSHER_NAME : v.name,
    hp: Math.max(0, v.hp),
    maxHp: Math.max(1, v.maxHp),
    phases: v.kind === "dockwarden" ? 2 : 1,
    phase: v.phase,
    armour: v.kind === "dockwarden" ? v.armour : 0,
    armourMax: v.kind === "dockwarden" && v.armour > 0 ? armourMax : 0,
    tag,
    down: v.hp <= 0 || v.mode === "dead",
  };
}

export const sameBar = (a: BossBarModel | null, b: BossBarModel | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.foe === b.foe &&
    a.name === b.name &&
    a.hp === b.hp &&
    a.maxHp === b.maxHp &&
    a.phase === b.phase &&
    a.armour === b.armour &&
    a.armourMax === b.armourMax &&
    a.tag === b.tag &&
    a.down === b.down);

/** The damage trail behind the hp bar (shares 0..1): it holds a moment after a hit, then drains to the bar; healing jumps it up. */
export function stepTrail(trail: number, share: number, sinceHit: number, dt: number): number {
  if (share >= trail) return share;
  if (sinceHit < 0.45) return trail;
  return Math.max(share, trail - dt * 0.9);
}

/** The line under a boss's name on its title card. */
export function bossEpithet(kind: FoeKind): string {
  switch (kind) {
    case "dockwarden":
      return "King of the Deep Freeze";
    case "haulback":
      return "Ten thousand winters old, and still angry";
    case "crusher":
      return "Hit it from behind.";
    default:
      return "";
  }
}

/** The victory card's lines for the flags a fall raised (in order), and the scrap. */
export function victoryLines(flags: readonly string[], scrap: number): string[] {
  const out: string[] = [];
  if (scrap > 0) out.push(`+${scrap} scrap`);
  for (const f of flags) {
    if (f === campaign.CH1_BOSS_FLAGS.dockwarden) out.push("The gantry’s lift has power");
    else if (f === campaign.CH1_BOSS_FLAGS.title) out.push("Title earned · Unplugged");
    else if (f === campaign.CH1_BOSS_FLAGS.haulback) out.push("The yard is clear");
  }
  return out;
}

/* ------------------------------------------------------------------ feedback */

/** The sound for a boss event (the game's existing cues; null: none), quieter the further (m). */
export function bossCue(e: campaign.WorldEvent, distance = 0): CuePlay | null {
  const far = Math.max(0.15, 1 - Math.max(0, distance - 8) / 60);
  switch (e.kind) {
    case "block":
      return { cue: "shot.deflect", volume: 0.85, rate: 1.45 };
    case "guard-break":
      return { cue: "agent.knockdown", volume: 0.95, rate: 1.15 };
    case "weak-spot":
      return { cue: "shot.confirm", volume: 0.8, rate: 0.8 };
    case "boss-start":
      return { cue: "battle.overtime", volume: 0.8, rate: 0.85 };
    case "boss-move":
      return { cue: "timer.warning", volume: 0.6 * far, rate: 0.7 };
    case "boss-phase":
      return { cue: "battle.overtime", volume: 0.85, rate: 0.7 };
    case "boss-immune":
      // A dull clank: the deflect, low and soft.
      return { cue: "shot.deflect", volume: 0.5, rate: 0.55 };
    case "armour-chip":
      return { cue: "shot.deflect", volume: 0.85, rate: 1.1 };
    case "armour-regen":
      return { cue: "ability.magnet", volume: 0.45 * far, rate: 1.3 };
    case "overheat":
      return { cue: "fuel.drop", volume: 0.8 * far, rate: 0.6 };
    case "container-land":
      return { cue: "agent.knockdown", volume: 0.9 * far, rate: 0.5 };
    case "container-gone":
      return { cue: "fuel.spawn", volume: 0.35 * far, rate: 0.6 };
    case "seal-close":
      return { cue: "agent.knockdown", volume: 0.9, rate: 0.42 };
    case "seal-open":
      return { cue: "rocket.launch", volume: 0.35, rate: 1.6 };
    case "boss-defeated":
      return { cue: "battle.win", volume: 0.9, rate: 1 };
    default:
      return null;
  }
}

/** A camera shake (0..1) for a boss event `distance` m away: containers landing, a seal slamming, a guard breaking, the phase's burst. */
export function bossShake(e: campaign.WorldEvent, distance: number): number {
  let k: number;
  switch (e.kind) {
    case "container-land":
      k = 0.75;
      break;
    case "seal-close":
      k = 0.55;
      break;
    case "guard-break":
      k = 0.5;
      break;
    case "boss-phase":
      k = 0.8;
      break;
    case "boss-defeated":
      k = 0.6;
      break;
    default:
      return 0;
  }
  return k * clamp01(1 - (distance - 4) / 30);
}

/** Victory's slow motion: the sim's pace `since` s after a boss fell (1: full speed again). */
export function victoryPace(since: number): number {
  if (since < 0) return 1;
  if (since < 0.9) return 0.28;
  return Math.min(1, 0.28 + (since - 0.9) * 1.2);
}

/** The boss events (the sounds, the shakes): which they are. */
export const BOSS_EVENTS: ReadonlySet<campaign.WorldEventKind> = new Set<campaign.WorldEventKind>([
  "block",
  "guard-break",
  "weak-spot",
  "boss-start",
  "boss-move",
  "boss-phase",
  "boss-immune",
  "boss-defeated",
  "armour-chip",
  "armour-regen",
  "overheat",
  "container-land",
  "container-gone",
  "seal-close",
  "seal-open",
]);

/** Where a boss event happened (m): a container's site, else the boss. */
export function bossEventPlace(chapter: Pick<campaign.ChapterWorld, "bosses">, state: Pick<campaign.CampaignWorldState, "foes" | "bosses">, e: campaign.WorldEvent): { x: number; y: number; z: number } | null {
  if (!BOSS_EVENTS.has(e.kind)) return null;
  if ((e.kind === "container-land" || e.kind === "container-gone") && e.target !== undefined) {
    const r = state.bosses.find((b) => b.foe === e.index);
    const s = r ? chapter.bosses?.arenas[r.arena]?.sites[e.target] : undefined;
    if (s) return { x: s.x / 1000, y: s.y / 1000, z: s.z / 1000 };
  }
  const f = state.foes[e.index];
  return f ? { x: f.x / 1000, y: f.y / 1000, z: f.z / 1000 } : null;
}

/* ------------------------------------------------------------------ a Bulwark's broken guard plate */

/** A broken plate's half: thrown up (m/s), out to its side and forward (m/s), bouncing once (m/s up off the ground). */
const HALF_UP = 3.6;
export const HALF_OUT = 1.9;
export const HALF_FWD = 1.3;
const HALF_BOUNCE = 1.5;

/**
 * A broken plate's half `t` s after the break, starting `drop` m over the ground: how high it is
 * (m), how far it has gone along its throw (a share of its flight's pace: slowed once down), its
 * tumble (radians), and whether it's down (from its first landing on).
 */
export function halfFlight(t: number, drop: number): { y: number; travel: number; tumble: number; down: boolean; landAt: number } {
  // Its first landing: drop + HALF_UP t - 4.9 t^2 = 0.
  const landAt = (HALF_UP + Math.sqrt(HALF_UP * HALF_UP + 4 * 4.9 * Math.max(0, drop))) / 9.8;
  if (t < landAt) return { y: drop + HALF_UP * t - 4.9 * t * t, travel: t, tumble: Math.min(Math.PI / 2, t * 4.2), down: false, landAt };
  // One bounce, then it slides to a stop.
  const b = t - landAt;
  const bounceFor = (2 * HALF_BOUNCE) / 9.8;
  const y = b < bounceFor ? HALF_BOUNCE * b - 4.9 * b * b : 0;
  const slide = Math.min(b, 0.45);
  return { y: Math.max(0, y), travel: landAt + slide * 0.5 - (slide * slide) / 1.8, tumble: Math.PI / 2, down: true, landAt };
}
