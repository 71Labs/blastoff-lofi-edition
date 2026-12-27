/**
 * Controller rumble: named presets played on the active pad (gamepads.ts) through
 * `vibrationActuator.playEffect("dual-rumble", …)` (Chrome, Edge, Safari), falling back to
 * Firefox's `hapticActuators[0].pulse()`, and doing nothing where neither exists.
 *
 * - Presets (RUMBLE_PRESETS): hits dealt light and heavy, hurt (scaled by the damage), the
 *   perfect dodge, a block and a guard break, an explosion (by how far), a car crash (by how
 *   hard), a hard landing, a boss's slam and its phase change, death, and the pickup tick.
 * - Rate-limited and coalesced: one actuator call per RUMBLE_MIN_GAP_MS at most (what comes
 *   between merges into the next: the strongest motors, the longest time); a weaker rumble the
 *   one playing already covers is dropped (a new effect cuts the one playing short), and each
 *   preset has its own cooldown (a burst of pickups is one tick, not ten).
 * - stopRumble() on pause, blur, the death card and unmount; the window's blur and a hidden
 *   tab stop it by themselves.
 * - setRumbleEnabled(): the "Controller vibration" setting (on by default).
 *
 * The Rumbler takes its target and clock as functions, so tests drive it with a fake actuator.
 */
import { activeGamepad } from "./gamepads";

export type RumblePreset =
  | "light-hit-dealt"
  | "heavy-hit-dealt"
  | "hurt"
  | "perfect-dodge"
  | "block"
  | "guard-break"
  | "explosion"
  | "car-crash"
  | "landing-hard"
  | "boss-slam"
  | "boss-phase"
  | "death"
  | "pickup-tick";

export interface RumbleEffect {
  /** ms */
  duration: number;
  /** The low-frequency (left, heavy) motor, 0..1. */
  strong: number;
  /** The high-frequency (right, light) motor, 0..1. */
  weak: number;
}

interface PresetSpec {
  /** The effect at `amount` (0..1; for an explosion: metres away). Null: too faint to bother. */
  effect(amount: number): RumbleEffect | null;
  /** A second play of the same preset within this (ms) is dropped. */
  cooldown: number;
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const fixed = (duration: number, strong: number, weak: number) => () => ({ duration, strong, weak });

/** Full within 4 m, nothing past 40 m. */
export function explosionNearness(metres: number): number {
  return clamp01(1 - (Math.max(0, metres) - 4) / 36);
}

export const RUMBLE_PRESETS: Readonly<Record<RumblePreset, PresetSpec>> = {
  // A crisp tick on the light motor: you landed one.
  "light-hit-dealt": { effect: fixed(55, 0.05, 0.4), cooldown: 60 },
  "heavy-hit-dealt": { effect: fixed(120, 0.55, 0.5), cooldown: 90 },
  // Scaled by the damage's share (0..1): a graze is a nudge, a big hit a thump.
  hurt: {
    effect: (a) => {
      const k = Math.max(0.15, clamp01(a));
      return { duration: 110 + 160 * k, strong: 0.3 + 0.6 * k, weak: 0.2 + 0.35 * k };
    },
    cooldown: 70,
  },
  "perfect-dodge": { effect: fixed(70, 0, 0.55), cooldown: 150 },
  block: { effect: fixed(85, 0.3, 0.6), cooldown: 80 },
  "guard-break": { effect: fixed(220, 0.85, 0.6), cooldown: 200 },
  // `amount` is how far away it went off (m).
  explosion: {
    effect: (metres) => {
      const k = explosionNearness(metres);
      return k < 0.05 ? null : { duration: 180 + 260 * k, strong: 0.95 * k, weak: 0.5 * k };
    },
    cooldown: 60,
  },
  // `amount` is how hard (0..1).
  "car-crash": {
    effect: (a) => {
      const k = clamp01(a);
      return { duration: 110 + 200 * k, strong: 0.35 + 0.65 * k, weak: 0.25 + 0.35 * k };
    },
    cooldown: 90,
  },
  "landing-hard": {
    effect: (a) => {
      const k = clamp01(a);
      return { duration: 80 + 100 * k, strong: 0.3 + 0.5 * k, weak: 0.15 + 0.1 * k };
    },
    cooldown: 250,
  },
  // `amount` is how near and big it was (0..1, the camera shake's).
  "boss-slam": {
    effect: (a) => {
      const k = clamp01(a);
      return k < 0.05 ? null : { duration: 200 + 220 * k, strong: 0.9 * k, weak: 0.45 * k };
    },
    cooldown: 120,
  },
  "boss-phase": { effect: fixed(600, 0.6, 0.65), cooldown: 1000 },
  death: { effect: fixed(700, 1, 0.7), cooldown: 1500 },
  "pickup-tick": { effect: fixed(28, 0, 0.18), cooldown: 90 },
};

/** At most one actuator call this often (ms). */
export const RUMBLE_MIN_GAP_MS = 45;

/** What playEffect / pulse / reset need; the Gamepad's actuators. */
export interface RumbleActuator {
  playEffect?(type: "dual-rumble", params: { duration: number; startDelay?: number; strongMagnitude: number; weakMagnitude: number }): unknown;
  reset?(): unknown;
}
export interface PulseActuator {
  pulse?(value: number, duration: number): unknown;
}
export interface RumbleTarget {
  vibrationActuator?: RumbleActuator | null;
  hapticActuators?: readonly PulseActuator[] | null;
}

export interface RumblerOptions {
  /** The pad to rumble now (null: none). */
  target: () => RumbleTarget | null;
  now?: () => number;
  schedule?: (run: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
}

/** Swallows an actuator promise's rejection ("preempted", a pad gone). */
function quiet(result: unknown): void {
  if (result && typeof (result as Promise<unknown>).catch === "function") (result as Promise<unknown>).catch(() => {});
}

export class Rumbler {
  enabled = true;
  private readonly target: () => RumbleTarget | null;
  private readonly now: () => number;
  private readonly schedule: (run: () => void, ms: number) => unknown;
  private readonly cancel: (handle: unknown) => void;
  private lastSent = Number.NEGATIVE_INFINITY;
  private playingUntil = 0;
  /** The motors of what's playing. */
  private playing: RumbleEffect = { duration: 0, strong: 0, weak: 0 };
  private pending: RumbleEffect | null = null;
  private timer: unknown = null;
  private readonly lastPlayed = new Map<RumblePreset, number>();

  constructor(options: RumblerOptions) {
    this.target = options.target;
    this.now = options.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
    this.schedule = options.schedule ?? ((run, ms) => setTimeout(run, ms));
    this.cancel = options.cancel ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  /**
   * Plays `preset` (amount: its scale, see RUMBLE_PRESETS). True when it was sent or merged into
   * the next send; false when off, unsupported, too faint, cooling down or covered by what's playing.
   */
  play(preset: RumblePreset, amount = 1): boolean {
    if (!this.enabled) return false;
    const spec = RUMBLE_PRESETS[preset];
    const effect = spec.effect(amount);
    if (!effect || effect.duration <= 0) return false;
    const t = this.now();
    const last = this.lastPlayed.get(preset);
    if (last !== undefined && t - last < spec.cooldown) return false;
    if (!supports(this.target())) return false;
    this.lastPlayed.set(preset, t);
    const strength = Math.max(effect.strong, effect.weak);
    // What's playing already covers it.
    if (!this.pending && t < this.playingUntil && strength <= Math.max(this.playing.strong, this.playing.weak) && t + effect.duration <= this.playingUntil) return false;
    this.pending = this.pending ? merge(this.pending, effect) : { ...effect };
    const wait = this.lastSent + RUMBLE_MIN_GAP_MS - t;
    if (wait <= 0) this.flush();
    else if (this.timer === null) this.timer = this.schedule(() => this.flush(), wait);
    return true;
  }

  /** Stops the rumble now and drops anything waiting. */
  stop(): void {
    if (this.timer !== null) this.cancel(this.timer);
    this.timer = null;
    this.pending = null;
    const wasPlaying = this.playingUntil > this.now();
    this.playingUntil = 0;
    this.playing = { duration: 0, strong: 0, weak: 0 };
    if (!wasPlaying) return;
    const target = this.target();
    try {
      const actuator = target?.vibrationActuator;
      if (actuator?.reset) quiet(actuator.reset.call(actuator));
      else if (actuator?.playEffect) quiet(actuator.playEffect.call(actuator, "dual-rumble", { duration: 0, strongMagnitude: 0, weakMagnitude: 0 }));
      else {
        const pulse = target?.hapticActuators?.[0];
        if (pulse?.pulse) quiet(pulse.pulse.call(pulse, 0, 1));
      }
    } catch {
      // A pad gone mid-call.
    }
  }

  private flush(): void {
    this.timer = null;
    const effect = this.pending;
    this.pending = null;
    if (!effect) return;
    const t = this.now();
    // The tail of what's playing carries on in the new effect (a new one cuts the old short).
    const remaining = this.playingUntil - t;
    const merged = remaining > 0 ? merge(effect, { ...this.playing, duration: remaining }) : effect;
    const target = this.target();
    try {
      const actuator = target?.vibrationActuator;
      if (actuator?.playEffect) {
        quiet(
          actuator.playEffect.call(actuator, "dual-rumble", {
            duration: Math.round(merged.duration),
            startDelay: 0,
            strongMagnitude: clamp01(merged.strong),
            weakMagnitude: clamp01(merged.weak),
          }),
        );
      } else {
        const pulse = target?.hapticActuators?.[0];
        if (!pulse?.pulse) return;
        quiet(pulse.pulse.call(pulse, clamp01(Math.max(merged.strong, merged.weak)), Math.round(merged.duration)));
      }
    } catch {
      return;
    }
    this.lastSent = t;
    this.playingUntil = t + merged.duration;
    this.playing = merged;
  }
}

function merge(a: RumbleEffect, b: RumbleEffect): RumbleEffect {
  return { duration: Math.max(a.duration, b.duration), strong: Math.max(a.strong, b.strong), weak: Math.max(a.weak, b.weak) };
}

function supports(target: RumbleTarget | null): boolean {
  if (!target) return false;
  if (target.vibrationActuator && typeof target.vibrationActuator.playEffect === "function") return true;
  return typeof target.hapticActuators?.[0]?.pulse === "function";
}

/* ----------------------------------------------------------------- the page's */

const rumble = new Rumbler({ target: () => activeGamepad() as unknown as RumbleTarget | null });
let stopsInstalled = false;

function installStops(): void {
  if (stopsInstalled || typeof window === "undefined") return;
  stopsInstalled = true;
  window.addEventListener("blur", () => rumble.stop());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") rumble.stop();
  });
}

/** Rumbles the active pad with `preset` (see RUMBLE_PRESETS for what `amount` scales). */
export function playRumble(preset: RumblePreset, amount = 1): boolean {
  installStops();
  return rumble.play(preset, amount);
}

/** Stops the active pad's rumble (pause, blur, the death card, leaving). */
export function stopRumble(): void {
  rumble.stop();
}

/** The "Controller vibration" setting; off stops what's playing. */
export function setRumbleEnabled(on: boolean): void {
  rumble.enabled = on;
  if (!on) rumble.stop();
}
