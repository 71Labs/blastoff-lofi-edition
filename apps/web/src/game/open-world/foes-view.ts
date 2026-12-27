/**
 * The open world's foes as the client sees them: pure maths over game-core's campaign foes
 * (campaign/foes.ts, combat.ts, encounters.ts) and the sim's state. No three.js, no React.
 *
 * - How far a foe is through its mode (`modeProgress`: a tell filling, a swing, a recovery, a
 *   stagger), and the procedural poses drawn from it: a sentry's joints (`sentryPose`: idle and
 *   patrol walk, the alert look, the chase run, the 0.8 s wind-up of a tell, the swing, the
 *   slump of a recovery, the reel of a stagger, the fall when it dies) and a drone's attitude
 *   (`droneAttitude`: bob, bank, the dip).
 * - What's shown over a foe: hp pips while it fights (`hpPips`, never over a dormant one) and
 *   the "Alerted" glyph's pop (`alertGlyph`).
 * - Feedback for the sim's foe events: the hitstop (`hitstopFor`: heavy hits and perfect dodges,
 *   40-60 ms), the camera kick by distance (`kickFor`), the sound (`foeCue`, the game's existing
 *   cues), where it happened (`foeEventPlace`), and the camps' names for the cleared toast
 *   (`campTitles`: objects-view eventToast says "Motor Pool fuel yard cleared · +50 scrap").
 *
 * Distances are metres, angles radians (a model facing +z, its left +x).
 */
import { campaign } from "@lofi/game-core";
import type { CuePlay } from "./objects-view";

type State = campaign.CampaignWorldState;
type Foe = campaign.FoeState;

const MM = 0.001;
const HZ = campaign.CAMPAIGN_TICK_HZ;

/** A fallen foe falls for DEAD_FALL, lies still for DEAD_LIE, then fades over DEAD_FADE (s). */
export const DEAD_FALL = 0.55;
const DEAD_LIE = 0.6;
const DEAD_FADE = 0.9;
export const DEAD_SECONDS = DEAD_FALL + DEAD_LIE + DEAD_FADE;
/** The "Alerted" glyph pops in and stays this long (s) after a foe turns to you. */
export const ALERT_SECONDS = 1.4;
/** A foe's hit flash (s). */
export const FLASH_SECONDS = 0.14;
/** A sentry this fast (m/s) runs rather than walks. */
export const RUN_OVER = 2.6;
/** Hitstops (s): a heavy hit, a combo's third (finishing) light, a perfect dodge. The first two lights have none, so the combo flows. */
const HEAVY_HITSTOP = 0.055;
export const FINISHER_HITSTOP = 0.035;
const DODGE_HITSTOP = 0.05;
/** A drone's bolt flies for its tell's last this many ticks, from the drone to its circle. */
export const BOLT_FLIGHT_TICKS = 9;
/** Hp per pip over a foe. */
const HP_PER_PIP = 10;

const clamp01 = (k: number): number => (k < 0 ? 0 : k > 1 ? 1 : k);
const smooth = (k: number): number => {
  const t = clamp01(k);
  return t * t * (3 - 2 * t);
};
const easeOut = (k: number): number => 1 - (1 - clamp01(k)) * (1 - clamp01(k));
const easeIn = (k: number): number => clamp01(k) * clamp01(k);
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

/* ------------------------------------------------------------------ progress */

/** How far foe `f` is through its mode (0 at its start .. 1 at its end); 0 for the modes without an end. */
export function modeProgress(f: Foe, ticks: Readonly<Record<campaign.FoeKind, campaign.FoeTicks>>, alertTicks = Math.round(0.5 * HZ)): number {
  const kt = ticks[f.kind];
  const of = (length: number) => (length > 0 ? clamp01(1 - f.timer / length) : 1);
  switch (f.mode) {
    case "tell":
      return of(f.swing === 0 ? kt.tell : kt.comboTell);
    case "active":
      return of(kt.active);
    case "recover":
      return of(f.kind === "drone" ? kt.dip : kt.recover);
    case "stagger":
      return of(kt.stagger);
    case "alert":
      return of(alertTicks);
    default:
      return 0;
  }
}

/* ------------------------------------------------------------------ a sentry's pose */

/** A sentry's joints (radians; offsets in m). Pitches: + leans or swings forward (arms: - raises them forward and up); rolls: + spreads the left (+x) arm out. */
export interface SentryPose {
  /** The whole body about its feet: pitch (- tips back), and how far it's moved along its facing (a lunge +, a reel -), and down (a crouch). */
  rootPitch: number;
  rootForward: number;
  rootDrop: number;
  /** The torso about the waist. */
  spinePitch: number;
  spineYaw: number;
  spineRoll: number;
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
  kneeL: number;
  kneeR: number;
  /** The visor's and the clamp's glow (1 calm; brighter winding up; dim slumped, out when it falls). */
  visor: number;
  clamp: number;
  /** 1 drawn, 0 gone (dithered out after its fall). */
  fade: number;
}

export function freshSentryPose(): SentryPose {
  return { rootPitch: 0, rootForward: 0, rootDrop: 0, spinePitch: 0, spineYaw: 0, spineRoll: 0, headPitch: 0, headYaw: 0, shoulderL: 0, shoulderR: 0, rollL: 0.08, rollR: -0.08, elbowL: -0.15, elbowR: -0.15, hipL: 0, hipR: 0, kneeL: 0, kneeR: 0, visor: 1, clamp: 0.4, fade: 1 };
}

const REST: Readonly<SentryPose> = Object.freeze(freshSentryPose());

export interface SentryPoseInput {
  mode: campaign.FoeMode;
  /** modeProgress. */
  progress: number;
  /** Seconds since the mode began (the client's clock). */
  modeTime: number;
  /** Which swing of a combo (0 the overhead slam, 1 the sweep). */
  swing: number;
  /** The walk cycle (radians) and the speed it's drawn moving at (m/s). */
  gait: number;
  speed: number;
  /** Its own clock (s) and a per-foe number 0..1 (so a camp doesn't breathe in step). */
  time: number;
  seed: number;
  /** Seconds since it fell (dead). */
  deadTime: number;
}

/** The guard stance: knees bent, the clamp held ready in front, the free arm up. */
function guard(out: SentryPose, k: number): void {
  out.rootDrop = mix(out.rootDrop, 0.07, k);
  out.spinePitch = mix(out.spinePitch, 0.1, k);
  out.shoulderR = mix(out.shoulderR, -0.75, k);
  out.elbowR = mix(out.elbowR, -1.1, k);
  out.rollR = mix(out.rollR, -0.18, k);
  out.shoulderL = mix(out.shoulderL, -0.55, k);
  out.elbowL = mix(out.elbowL, -1.25, k);
  out.rollL = mix(out.rollL, 0.2, k);
  out.hipL = mix(out.hipL, -0.28, k);
  out.hipR = mix(out.hipR, 0.12, k);
  out.kneeL = mix(out.kneeL, 0.42, k);
  out.kneeR = mix(out.kneeR, 0.3, k);
}

/** Legs and arms on the walk or run cycle. */
function stride(out: SentryPose, gait: number, run: number, moving: number): void {
  const s = Math.sin(gait);
  const c = Math.cos(gait);
  const legSwing = mix(0.42, 0.8, run) * moving;
  out.hipL = -s * legSwing;
  out.hipR = s * legSwing;
  // Each knee bends as its leg comes through.
  out.kneeL = Math.max(0, c) * mix(0.55, 1.25, run) * moving + 0.05;
  out.kneeR = Math.max(0, -c) * mix(0.55, 1.25, run) * moving + 0.05;
  const armSwing = mix(0.32, 0.75, run) * moving;
  out.shoulderL = s * armSwing - 0.05;
  out.shoulderR = -s * armSwing * 0.7 - mix(0.05, 0.5, run) * moving;
  out.elbowL = -mix(0.15, 1.05, run * moving);
  out.elbowR = -mix(0.2, 1.15, run * moving);
  out.spinePitch = mix(0.03, 0.2, run) * moving;
  out.spineYaw = -s * 0.08 * moving;
  out.rootDrop = Math.abs(Math.sin(gait)) * -mix(0.03, 0.07, run) * moving + mix(0, 0.05, run) * moving;
}

/**
 * The pose for a sentry's mode. The tell reads at a glance: the clamp arm goes up and back over
 * the head (or out to the side for the combo's sweep), the free arm points at you, the body
 * coils and crouches, the visor and the clamp brighten, and it shivers at the top before the
 * swing comes down.
 */
export function sentryPose(inp: SentryPoseInput, out: SentryPose): SentryPose {
  Object.assign(out, REST);
  const breathe = Math.sin(inp.time * 1.7 + inp.seed * 6.3);
  const p = inp.progress;
  switch (inp.mode) {
    case "idle":
    case "patrol":
    case "return":
    case "chase": {
      const moving = clamp01(inp.speed / 0.6);
      const run = clamp01((inp.speed - 1.6) / (RUN_OVER - 1.6)) * (inp.mode === "chase" ? 1 : 0.6);
      stride(out, inp.gait, run, moving);
      if (inp.mode === "chase") {
        // Standing in a fight: the guard; moving: the run with the clamp held forward.
        guard(out, 1 - moving);
        out.shoulderR = mix(out.shoulderR, -0.6, moving * 0.5);
        out.visor = 1.25;
      } else {
        // On watch: breathing, the head turning slowly round.
        out.spinePitch += 0.02 * breathe * (1 - moving);
        out.headYaw = 0.38 * Math.sin(inp.time * 0.45 + inp.seed * 9) * (1 - moving);
        out.headPitch = 0.05 + 0.03 * breathe;
      }
      return out;
    }
    case "alert": {
      // A start: it jolts upright, looking right at you, then drops into its guard.
      const jolt = Math.sin(Math.PI * clamp01(inp.modeTime / 0.22));
      guard(out, smooth(inp.modeTime / 0.3));
      out.spinePitch -= 0.22 * jolt;
      out.headPitch = -0.16 * jolt - 0.05;
      out.rootDrop -= 0.05 * jolt;
      out.rollL += 0.25 * jolt;
      out.rollR -= 0.25 * jolt;
      out.visor = 1.6 + 0.8 * jolt;
      return out;
    }
    case "tell": {
      guard(out, 1);
      // The wind-up (the first 80%), then a held, trembling top.
      const w = easeOut(p / 0.8);
      const shiver = p > 0.75 ? Math.sin(inp.time * 70) * 0.025 * (p - 0.75) * 4 : 0;
      if (inp.swing === 0) {
        out.shoulderR = mix(-0.75, -3.35, w) + shiver;
        out.elbowR = mix(-1.1, -0.55, w);
        out.rollR = mix(-0.18, -0.35, w);
        out.spinePitch = mix(0.1, -0.24, w);
        out.spineYaw = mix(0, -0.32, w);
      } else {
        // The sweep: the clamp out wide to its right and back, the body turned away to coil.
        out.shoulderR = mix(-0.75, -1.45, w) + shiver;
        out.rollR = mix(-0.18, -1.25, w);
        out.elbowR = mix(-1.1, -0.35, w);
        out.spineYaw = mix(0, -0.85, w);
        out.spinePitch = mix(0.1, 0.02, w);
      }
      // The free arm points at you.
      out.shoulderL = mix(-0.55, -1.42, w);
      out.elbowL = mix(-1.25, -0.12, w);
      out.rollL = mix(0.2, 0.06, w);
      out.rootDrop = mix(0.07, 0.16, w);
      out.kneeL = mix(0.42, 0.62, w);
      out.kneeR = mix(0.3, 0.55, w);
      out.hipR = mix(0.12, 0.32, w);
      out.headPitch = mix(0, 0.08, w);
      out.visor = mix(1.3, 2.8, w) + (p > 0.75 ? 0.6 * Math.abs(Math.sin(inp.time * 30)) : 0);
      out.clamp = mix(0.6, 2.6, w);
      return out;
    }
    case "active": {
      guard(out, 1);
      const k = easeOut(p);
      if (inp.swing === 0) {
        // The slam: over and down in front, the body lunging in after it.
        out.shoulderR = mix(-3.35, 0.35, k);
        out.elbowR = mix(-0.55, -0.15, k);
        out.rollR = -0.3;
        out.spinePitch = mix(-0.24, 0.5, k);
        out.spineYaw = mix(-0.32, 0.1, k);
      } else {
        out.shoulderR = -1.35;
        out.rollR = mix(-1.25, 0.45, k);
        out.elbowR = -0.3;
        out.spineYaw = mix(-0.85, 0.75, k);
        out.spinePitch = 0.18;
      }
      out.shoulderL = mix(-1.42, 0.3, k);
      out.elbowL = -0.5;
      out.rootForward = 0.38 * k;
      out.rootDrop = mix(0.16, 0.22, k);
      out.hipL = -0.55;
      out.kneeL = 0.75;
      out.hipR = 0.4;
      out.kneeR = 0.55;
      out.visor = 2.8;
      out.clamp = 3;
      return out;
    }
    case "recover": {
      // Spent: slumped over the swing, the clamp hanging, the visor dim; it gathers itself at the end.
      const back = smooth((p - 0.72) / 0.28);
      const slump = (1 - back) * smooth(p / 0.12);
      guard(out, back);
      out.spinePitch = mix(out.spinePitch, 0.62, slump);
      out.headPitch = mix(out.headPitch, 0.5, slump);
      out.shoulderR = mix(out.shoulderR, 0.3, slump);
      out.elbowR = mix(out.elbowR, -0.15, slump);
      out.shoulderL = mix(out.shoulderL, 0.15, slump);
      out.elbowL = mix(out.elbowL, -0.2, slump);
      out.rootForward = 0.38 * (1 - back);
      out.rootDrop = mix(out.rootDrop, 0.2, slump);
      out.kneeL = mix(out.kneeL, 0.7, slump);
      out.kneeR = mix(out.kneeR, 0.55, slump);
      out.hipL = mix(out.hipL, -0.5, slump);
      out.hipR = mix(out.hipR, 0.35, slump);
      out.visor = mix(1.2, 0.35, slump) + 0.1 * Math.sin(inp.time * 9);
      out.clamp = mix(0.6, 0.15, slump);
      return out;
    }
    case "stagger": {
      // Reeling: thrown back off its feet's line, arms flung, the head snapped back.
      const hit = Math.sin(Math.PI * clamp01(p / 0.55)) * (p < 0.55 ? 1 : 0) + (p >= 0.55 ? 1 - smooth((p - 0.55) / 0.45) : 0);
      const k = p < 0.25 ? easeOut(p / 0.25) : hit;
      guard(out, 1 - k);
      out.spinePitch = mix(out.spinePitch, -0.55, k);
      out.spineRoll = 0.22 * k * (inp.seed > 0.5 ? 1 : -1);
      out.headPitch = -0.6 * k;
      out.shoulderL = mix(out.shoulderL, -0.9, k);
      out.shoulderR = mix(out.shoulderR, -1.1, k);
      out.rollL = mix(out.rollL, 1.1, k);
      out.rollR = mix(out.rollR, -1.0, k);
      out.elbowL = mix(out.elbowL, -0.3, k);
      out.elbowR = mix(out.elbowR, -0.35, k);
      out.rootForward = -0.35 * easeOut(clamp01(p / 0.4)) * (1 - smooth((p - 0.6) / 0.4));
      out.hipL = mix(out.hipL, 0.35, k);
      out.kneeL = mix(out.kneeL, 0.15, k);
      out.hipR = mix(out.hipR, -0.25, k);
      out.kneeR = mix(out.kneeR, 0.6, k);
      out.visor = 0.6 + 2.2 * Math.abs(Math.sin(inp.time * 24)) * (1 - p);
      out.clamp = 0.3;
      return out;
    }
    case "dead": {
      // Over backwards (gravity: slow then fast, a little bounce), limp, the visor out; then gone.
      const d = inp.deadTime;
      const fall = easeIn(d / DEAD_FALL);
      const bounce = d > DEAD_FALL ? Math.sin(Math.min(Math.PI, ((d - DEAD_FALL) / 0.22) * Math.PI)) * 0.1 * (1 - clamp01((d - DEAD_FALL) / 0.22)) : 0;
      out.rootPitch = -(Math.PI / 2) * fall + bounce;
      out.rootForward = -0.25 * fall;
      out.spinePitch = 0.25 * fall;
      out.headPitch = -0.35 * fall;
      // Arms thrown out flat to the sides, one knee up.
      out.shoulderL = -0.35 * fall;
      out.shoulderR = -0.2 * fall;
      out.rollL = 0.08 + 1.15 * fall;
      out.rollR = -0.08 - 1.05 * fall;
      out.elbowL = -0.45 * fall;
      out.elbowR = -0.25 * fall;
      out.hipL = -0.5 * fall;
      out.kneeL = 0.85 * fall;
      out.hipR = -0.1 * fall;
      out.kneeR = 0.2 * fall;
      out.visor = Math.max(0, 1 - d / 0.25) * 2;
      out.clamp = 0;
      out.fade = 1 - clamp01((d - DEAD_FALL - DEAD_LIE) / DEAD_FADE);
      return out;
    }
    default:
      return out;
  }
}

/* ------------------------------------------------------------------ a drone's attitude */

export interface DroneAttitude {
  /** Added height (m), pitch (+ nose down), roll (+ banks to its left), the rotors' spin rate (turns/s), the eye's glow, fade. */
  bob: number;
  pitch: number;
  roll: number;
  spin: number;
  eye: number;
  fade: number;
}

export interface DroneInput {
  mode: campaign.FoeMode;
  progress: number;
  time: number;
  seed: number;
  /** Its drawn velocity in its own frame: forward (m/s along its facing), left (m/s to its +x). */
  forward: number;
  left: number;
  deadTime: number;
}

export function droneAttitude(inp: DroneInput, out: DroneAttitude): DroneAttitude {
  const hover = Math.sin(inp.time * 2.2 + inp.seed * 7) * 0.12 + Math.sin(inp.time * 3.7 + inp.seed * 3) * 0.04;
  // Into the way it flies: nose down going forward, banked into a turn or a slide.
  out.pitch = Math.max(-0.4, Math.min(0.4, inp.forward * 0.07));
  out.roll = Math.max(-0.45, Math.min(0.45, -inp.left * 0.09));
  out.bob = hover;
  out.spin = 9;
  out.eye = 1;
  out.fade = 1;
  switch (inp.mode) {
    case "tell":
      // Locked on: steady, its eye charging.
      out.bob = hover * 0.3;
      out.eye = 1.3 + 2.4 * inp.progress + (inp.progress > 0.7 ? 0.8 * Math.abs(Math.sin(inp.time * 28)) : 0);
      out.spin = 11;
      break;
    case "active":
      out.eye = 4;
      out.pitch -= 0.2;
      break;
    case "recover":
      // Dipped to recharge: nose down, the rotors labouring, the eye dim and flickering (hit it now).
      out.pitch += 0.28 * Math.sin(Math.PI * clamp01(inp.progress / 0.3)) + 0.12;
      out.spin = 5.5;
      out.eye = 0.25 + 0.2 * Math.abs(Math.sin(inp.time * 13));
      out.bob = hover * 0.5 - 0.06;
      break;
    case "alert":
      out.eye = 2;
      break;
    case "dead": {
      const d = inp.deadTime;
      out.spin = Math.max(0, 9 - d * 14);
      out.eye = Math.max(0, 1 - d / 0.2);
      out.pitch = 0.9 * Math.min(1, d / DEAD_FALL);
      out.roll = 1.2 * Math.min(1, d / DEAD_FALL) * (inp.seed > 0.5 ? 1 : -1);
      out.bob = 0;
      out.fade = 1 - clamp01((d - DEAD_FALL - DEAD_LIE) / DEAD_FADE);
      break;
    }
    default:
      break;
  }
  return out;
}

/** A dead drone's height over where it fell to (m): it drops from `from` m up under gravity, bounces once. */
export function droneFallHeight(from: number, d: number): number {
  const g = 9.8;
  const t = Math.sqrt((2 * Math.max(0, from)) / g);
  if (d < t) return Math.max(0, from - 0.5 * g * d * d);
  const b = d - t;
  const up = 0.9;
  const h = up * b - 0.5 * g * b * b;
  return Math.max(0, h);
}

/* ------------------------------------------------------------------ over a foe */

/** Whether a foe gets hp pips: alive, its camp there, in a fight (never dormant: idling, patrolling, walking home). */
export function showsPips(f: Foe): boolean {
  return campaign.foeEngaged(f);
}

/** A foe's pips stay up this long after a hit (s); a hurt one shows them this near (m). */
export const PIPS_AFTER_HIT = 4;
export const PIPS_HURT_NEAR = 8;

/**
 * Whether a foe's pips show now (so a fight of a dozen isn't a dozen bars): engaged, and the one
 * you're locked on to, or hit in the last PIPS_AFTER_HIT s, or hurt and within PIPS_HURT_NEAR m. A
 * Bulwark never (it has its own bar when locked on or near).
 */
export function pipsShown(f: Foe, locked: boolean, sinceHit: number, distance: number): boolean {
  if (f.kind === "crusher" || !showsPips(f)) return false;
  if (locked || sinceHit < PIPS_AFTER_HIT) return true;
  return f.hp < f.maxHp && distance <= PIPS_HURT_NEAR;
}

/** Its pips: how many (one per HP_PER_PIP of its max), and how many are lit (a part-lit one counts lit). */
export function hpPips(hp: number, maxHp: number): { n: number; lit: number } {
  const n = Math.max(1, Math.min(10, Math.ceil(maxHp / HP_PER_PIP)));
  const lit = hp <= 0 ? 0 : Math.max(1, Math.min(n, Math.ceil((hp / Math.max(1, maxHp)) * n)));
  return { n, lit };
}

/** The "Alerted" glyph `since` seconds after it went up: its scale (a pop past full, then settling) and alpha; null once gone. */
export function alertGlyph(since: number): { scale: number; alpha: number } | null {
  if (since < 0 || since > ALERT_SECONDS) return null;
  const pop = since < 0.12 ? easeOut(since / 0.12) * 1.25 : 1.25 - 0.25 * smooth((since - 0.12) / 0.15);
  const alpha = 1 - smooth((since - (ALERT_SECONDS - 0.3)) / 0.3);
  return { scale: pop, alpha };
}

/* ------------------------------------------------------------------ feedback */

/** A hitstop for an event (s): a heavy strike landing, a combo's finisher landing, a perfect dodge; 0 for anything else. `heavy`: the strike (or reflect) this tick was heavy; `finisher`: it was the combo's third light. */
export function hitstopFor(e: campaign.WorldEvent, heavy: boolean, finisher = false): number {
  if (e.kind === "foe-hit" && heavy) return HEAVY_HITSTOP;
  if (e.kind === "foe-hit" && finisher) return FINISHER_HITSTOP;
  if (e.kind === "perfect-dodge") return DODGE_HITSTOP;
  return 0;
}

/** Whether a light strike of `damage` was a combo's third (its damage has two combo steps on it). */
export function isFinisher(damage: number, rules: { lightDamage: number; comboStepDamage: number }): boolean {
  return damage >= rules.lightDamage + 2 * rules.comboStepDamage;
}

/** A camera kick (0..1) for an event `distance` m from you: hits landing near you (a finisher harder), a stagger, a hit on you, a bolt landing. */
export function kickFor(e: campaign.WorldEvent, heavy: boolean, distance: number, finisher = false): number {
  let k: number;
  switch (e.kind) {
    case "foe-hit":
      k = heavy ? 0.85 : finisher ? 0.55 : 0.35;
      break;
    case "foe-stagger":
      k = 0.6;
      break;
    case "player-hurt":
      k = 0.9;
      break;
    case "bolt":
      k = 0.4;
      break;
    case "perfect-dodge":
      k = 0.3;
      break;
    default:
      return 0;
  }
  // Full within 3 m, nothing past 18 m.
  const near = clamp01(1 - (distance - 3) / 15);
  return k * near;
}

/** The sound for a foe event (the game's existing cues; null: none), quieter the further it is (m). */
export function foeCue(e: campaign.WorldEvent, distance = 0, heavy = false): CuePlay | null {
  const far = Math.max(0.12, 1 - Math.max(0, distance - 5) / 45);
  switch (e.kind) {
    case "foe-hit":
      return heavy ? { cue: "agent.knockdown", volume: 0.85 * far, rate: 1.35 } : { cue: "agent.hit", volume: 0.8 * far, rate: 1.2 };
    case "foe-stagger":
      return { cue: "shot.deflect", volume: 0.75 * far, rate: 0.75 };
    case "foe-down":
      return { cue: "agent.knockdown", volume: 0.8 * far, rate: 0.85 };
    case "foe-tell":
      return { cue: "timer.warning", volume: 0.55 * far, rate: (e.amount ?? 48) > 40 ? 0.8 : 1.1 };
    case "foe-swing":
      return { cue: "move.dash", volume: 0.7 * far, rate: 0.72 };
    case "bolt":
      return { cue: "shot.fire", volume: 0.75 * far, rate: 0.85 };
    case "reflect":
      return { cue: "shot.deflect", volume: 0.9, rate: 1.3 };
    case "perfect-dodge":
      return { cue: "ability.freeze", volume: 0.55, rate: 1.6 };
    case "encounter-alert":
      return { cue: "battle.countdown", volume: 0.6 * far, rate: 0.8 };
    case "encounter-cleared":
      return { cue: "fuel.deposit", volume: 0.8, rate: 1.15 };
    default:
      return null;
  }
}

/** Where a foe event happened (m): the foe (a bolt: its circle); null when it's not a foe's. */
export function foeEventPlace(state: Pick<State, "foes">, e: campaign.WorldEvent): { x: number; y: number; z: number } | null {
  switch (e.kind) {
    case "foe-hit":
    case "foe-stagger":
    case "foe-down":
    case "foe-tell":
    case "foe-swing":
    case "foe-dip":
    case "reflect": {
      const f = state.foes[e.index];
      return f ? { x: f.x * MM, y: f.y * MM, z: f.z * MM } : null;
    }
    case "bolt": {
      const f = state.foes[e.index];
      return f ? { x: f.boltX * MM, y: f.boltY * MM, z: f.boltZ * MM } : null;
    }
    case "encounter-alert":
    case "encounter-cleared":
      return null;
    default:
      return null;
  }
}

/** The camps' names by id (`camp:<id>`), for the toasts. */
export function campTitles(chapter: Pick<campaign.ChapterWorld, "encounters">): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of chapter.encounters?.defs ?? []) out.set(`camp:${d.id}`, d.name);
  return out;
}
