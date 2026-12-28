/**
 * The snow guns, heard: every shot, burst and reload is synthesised through the shared engine
 * (audio/engine.ts synth). A shot is a slug of packed snow thrown by compressed air: a hard knock and a
 * low thump, then the hiss of the gas and the snow; the bigger the gun, the lower and longer. Rivals'
 * are quieter by distance (a sniper's carries twice as far). A burst is a soft, wet smack.
 *
 * A sniper's bolt and a shotgun's pump follow the shot inside its fireTicks; a reload's sounds land on
 * its moves (RELOAD_CUES). gunCues is pure (tested in gun-sounds.test.mts); playGunCue plays one.
 */
import { royale } from "@lofi/game-core";
import { SHOT_CONFIRM_DELAY, semitones } from "../../audio/cues";
import { playSynth } from "../../audio/engine";
import { earshot, type SoundContext } from "./royale-sounds";

/** Every gun sound: the five shots (index = weapon class) and the handling. */
export type GunSound =
  | "pistol"
  | "smg"
  | "assault"
  | "shotgun"
  | "sniper"
  | "magOut"
  | "magIn"
  | "shellIn"
  | "boltBack"
  | "boltForward"
  | "pump"
  | "charge"
  | "slide"
  | "dry"
  | "draw"
  | "headshot"
  | "splat"
  | "landing"
  | "wind";

/** One gun sound to play: volume 0..1 (times GUN_MIX), seconds from now, a rate on every pitch, and its throttle key. */
export interface GunCue {
  sound: GunSound;
  volume: number;
  delay: number;
  rate: number;
  key: string;
}

/** The shot of each weapon class (game-core WEAPON_CLASSES order). */
export const GUN_SHOT_SOUNDS: readonly GunSound[] = ["pistol", "smg", "assault", "shotgun", "sniper"];

/** A reload's sounds land at these shares of it: the magazine out, in, then the charging handle (the reference's RELOAD_CUES). */
export const RELOAD_CUES = [0.18, 0.58, 0.82] as const;
/** The sniper's bolt goes back and forward at these shares of its 1.5 s fireTicks. */
export const BOLT_CUES = [0.35, 0.6] as const;
/** The shotgun's pump starts this share into its fireTicks. */
export const PUMP_CUE = 0.3;
/** A sniper is heard this many times further than the other guns. */
export const SNIPER_EARSHOT_SCALE = 2;
/** Rivals' guns: quieter and a little lower; their handling quieter still. */
const RIVAL_VOLUME = 0.5;
const RIVAL_RATE = semitones(-1.5);
const RIVAL_HANDLING = 0.35;
/** A rival's bolt, pump or reload sounds only this near (its earshot level). */
const NEAR_LEVEL = 0.12;
const SIM_HZ = royale.ROYALE_SIM_HZ;

/** Each sound's level (the files' role in CUE_MIX; the shots sit under the hits). */
export const GUN_MIX: Readonly<Record<GunSound, number>> = {
  pistol: 0.5,
  smg: 0.42,
  assault: 0.52,
  shotgun: 0.62,
  sniper: 0.7,
  magOut: 0.55,
  magIn: 0.6,
  shellIn: 0.5,
  boltBack: 0.55,
  boltForward: 0.6,
  pump: 0.6,
  charge: 0.55,
  slide: 0.5,
  dry: 0.5,
  draw: 0.45,
  headshot: 0.55,
  splat: 0.42,
  landing: 0.8,
  wind: 0.5,
};

/** Plays of one key closer than this are dropped (ms): an SMG fires every 100 ms. */
const GUN_THROTTLE: Readonly<Record<GunSound, number>> = {
  pistol: 40,
  smg: 35,
  assault: 40,
  shotgun: 80,
  sniper: 120,
  magOut: 60,
  magIn: 60,
  shellIn: 50,
  boltBack: 60,
  boltForward: 60,
  pump: 80,
  charge: 60,
  slide: 60,
  dry: 80,
  draw: 80,
  headshot: 60,
  splat: 45,
  landing: 120,
  wind: 0,
};

function cue(sound: GunSound, volume = 1, delay = 0, rate = 1, key: string = sound): GunCue {
  return { sound, volume, delay, rate, key };
}

/** A weapon class's fireTicks in seconds (the bolt and the pump fit inside it). */
function fireSeconds(weapon: number): number {
  const cls = royale.WEAPON_CLASSES[weapon];
  return cls ? royale.ROYALE_RULES_V1.weapons[cls].fireTicks / SIM_HZ : 1;
}

/** The handling after a shot: the sniper's bolt, the shotgun's pump. */
function afterShot(weapon: number, volume: number, rate: number, suffix: string): GunCue[] {
  const seconds = fireSeconds(weapon);
  if (weapon === royale.SNIPER) {
    return [cue("boltBack", volume, BOLT_CUES[0] * seconds, rate, `boltBack${suffix}`), cue("boltForward", volume, BOLT_CUES[1] * seconds, rate, `boltForward${suffix}`)];
  }
  if (GUN_SHOT_SOUNDS[weapon] === "shotgun") return [cue("pump", volume, PUMP_CUE * seconds, rate, `pump${suffix}`)];
  return [];
}

/** A reload of `ticks` for weapon class `weapon`: what plays when. */
function reloadCues(weapon: number, ticks: number, volume: number, rate: number, suffix: string): GunCue[] {
  const seconds = Math.max(0, ticks) / SIM_HZ;
  const at = (share: number) => share * seconds;
  const sound = GUN_SHOT_SOUNDS[weapon];
  if (sound === "shotgun") {
    // Shells, one by one, then the pump.
    return [0.22, 0.4, 0.58].map((share, i) => cue("shellIn", volume, at(share), rate * semitones(i * 0.3), `shellIn${suffix}`)).concat(cue("pump", volume, at(RELOAD_CUES[2]), rate, `pump${suffix}`));
  }
  const finish: GunSound = sound === "sniper" ? "boltForward" : sound === "pistol" ? "slide" : "charge";
  const out = [cue("magOut", volume, at(RELOAD_CUES[0]), rate, `magOut${suffix}`), cue("magIn", volume, at(RELOAD_CUES[1]), rate, `magIn${suffix}`)];
  if (finish === "boltForward") out.push(cue("boltBack", volume, at(RELOAD_CUES[2]) - 0.16, rate, `boltBack${suffix}`));
  out.push(cue(finish, volume, at(RELOAD_CUES[2]), rate, `${finish}${suffix}`));
  return out;
}

/** The gun sounds for one match event (empty for the rest). */
export function gunCues(event: royale.RoyaleEvent, ctx: SoundContext): GunCue[] {
  switch (event.kind) {
    case "shot": {
      // One sound a trigger pull: a shotgun's pellets after the first stay quiet.
      if (event.pellet !== 0) return [];
      const sound = GUN_SHOT_SOUNDS[event.weapon] ?? "assault";
      if (event.who === ctx.you) return [cue(sound), ...afterShot(event.weapon, 1, 1, "")];
      const scale = event.weapon === royale.SNIPER ? SNIPER_EARSHOT_SCALE : 1;
      const level = earshot(ctx.distance(event.who) / scale);
      if (!(level > 0.02)) return [];
      const shot = cue(sound, level * RIVAL_VOLUME, 0, RIVAL_RATE, `${sound}:rival`);
      return level > NEAR_LEVEL ? [shot, ...afterShot(event.weapon, level * RIVAL_HANDLING, RIVAL_RATE, ":rival")] : [shot];
    }
    case "splat": {
      if (event.on === "air") return [];
      const near = earshot(ctx.pointDistance?.(event.x, event.z) ?? Number.POSITIVE_INFINITY);
      const level = event.target === ctx.you ? 1 : near * (event.who === ctx.you ? 0.9 : 0.55);
      return level > 0.04 ? [cue("splat", level, 0, event.on === "body" ? semitones(-3) : semitones((event.snow % 5) - 2), event.who === ctx.you ? "splat" : "splat:rival")] : [];
    }
    case "land":
      return event.who === ctx.you ? [cue("landing", Math.max(0.35, Math.min(1, event.speed / 420)))] : [];
    case "reload": {
      if (event.who === ctx.you) return reloadCues(event.weapon, event.ticks, 1, 1, "");
      const level = earshot(ctx.distance(event.who));
      return level > NEAR_LEVEL ? reloadCues(event.weapon, event.ticks, level * RIVAL_HANDLING, RIVAL_RATE, ":rival") : [];
    }
    case "draw":
      return event.who === ctx.you ? [cue("draw", 1, 0, event.weapon === royale.SNIPER ? semitones(-2) : 1)] : [];
    case "dry":
      return event.who === ctx.you ? [cue("dry")] : [];
    case "hit":
      return event.who === ctx.you && event.head === true && event.vehicle === undefined ? [cue("headshot", 1, SHOT_CONFIRM_DELAY + 0.02)] : [];
    case "pickup":
      return event.who === ctx.you && event.loot === "weapon" ? [cue("draw", 0.9, 0.04, semitones(2), "draw:pickup")] : [];
    default:
      return [];
  }
}

/** Synthesises one gun cue through the shared engine (nothing before audio is unlocked, or with sound off). */
export function playGunCue(play: GunCue): void {
  playSynth((ctx, out, when) => synthGun(play.sound, ctx, out, when, play.rate), {
    key: play.key,
    volume: Math.max(0, Math.min(1, play.volume)) * GUN_MIX[play.sound],
    delay: play.delay,
    minIntervalMs: GUN_THROTTLE[play.sound],
  });
}

/** The wind past your ears for the next WIND_STEP_MS: `rush` 0..1, how fast you're falling. Call it again each step. */
export const WIND_STEP_MS = 220;
export function playWind(rush: number): void {
  if (rush > 0.03) playGunCue(cue("wind", 0.12 + 0.88 * rush * rush, 0, 0.7 + 0.9 * rush));
}

/* ----------------------------------------------------------------- the recipes */

const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

/** A second of white noise per context, shared by every sound. */
function noiseOf(ctx: BaseAudioContext): AudioBuffer {
  let buffer = noiseBuffers.get(ctx);
  if (!buffer) {
    buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    noiseBuffers.set(ctx, buffer);
  }
  return buffer;
}

/** Builds layers at `when` into `out`, every pitch times `rate`; tracks when the last one ends. */
class Layers {
  end: number;
  constructor(
    private readonly ctx: AudioContext,
    private readonly out: AudioNode,
    private readonly when: number,
    private readonly rate: number,
  ) {
    this.end = when;
  }

  /** Filtered noise: an exponential rise over `attack` to `gain`, then a fall over `decay` (no clicks). */
  noise(type: BiquadFilterType, freq: number, q: number, gain: number, attack: number, decay: number, at = 0): this {
    const ctx = this.ctx;
    const t = this.when + at;
    const src = ctx.createBufferSource();
    src.buffer = noiseOf(ctx);
    src.loop = true;
    src.playbackRate.value = 0.85 + Math.random() * 0.3;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq * this.rate;
    filter.Q.value = q;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + Math.max(0.0008, attack));
    env.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    src.connect(filter).connect(env).connect(this.out);
    const stop = t + attack + decay + 0.03;
    src.start(t, Math.random() * 0.5);
    src.stop(stop);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      env.disconnect();
    };
    this.end = Math.max(this.end, stop);
    return this;
  }

  /** A tone sliding from `from` to `to` Hz, struck at `gain` and falling away over `decay`. */
  tone(type: OscillatorType, from: number, to: number, gain: number, decay: number, at = 0): this {
    const ctx = this.ctx;
    const t = this.when + at;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from * this.rate, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, to * this.rate), t + decay);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    osc.connect(env).connect(this.out);
    const stop = t + decay + 0.03;
    osc.start(t);
    osc.stop(stop);
    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
    };
    this.end = Math.max(this.end, stop);
    return this;
  }

  /** A short metallic click. */
  click(gain: number, at = 0, pitch = 1): this {
    return this.noise("highpass", 3000 * pitch, 1, gain, 0.001, 0.035, at).tone("square", 900 * pitch, 700 * pitch, gain * 0.2, 0.035, at);
  }
}

/** Builds `sound` into `out` at `when`; returns how long it rings, seconds. */
export function synthGun(sound: GunSound, ctx: AudioContext, out: AudioNode, when: number, rate = 1): number {
  const l = new Layers(ctx, out, when, rate);
  switch (sound) {
    case "pistol":
      l.noise("bandpass", 1500, 0.7, 0.6, 0.0015, 0.05).noise("lowpass", 620, 0.8, 0.6, 0.002, 0.1).tone("sine", 230, 70, 0.5, 0.09).noise("highpass", 4200, 0.6, 0.14, 0.006, 0.13, 0.012);
      break;
    case "smg":
      l.noise("bandpass", 1900, 0.8, 0.5, 0.001, 0.035).noise("lowpass", 800, 0.8, 0.42, 0.002, 0.06).tone("sine", 280, 105, 0.38, 0.055).noise("highpass", 5000, 0.6, 0.09, 0.004, 0.07, 0.008);
      break;
    case "assault":
      l.noise("bandpass", 1150, 0.7, 0.7, 0.0015, 0.07)
        .noise("lowpass", 460, 0.8, 0.75, 0.002, 0.16)
        .tone("sine", 175, 46, 0.65, 0.14)
        .noise("highpass", 3800, 0.6, 0.15, 0.006, 0.15, 0.012)
        // The bolt's dry chatter after the report.
        .noise("bandpass", 3300, 2, 0.1, 0.001, 0.025, 0.045);
      break;
    case "shotgun":
      l.noise("lowpass", 340, 0.8, 1, 0.002, 0.3).noise("bandpass", 820, 0.6, 0.65, 0.002, 0.15).tone("sine", 120, 32, 0.95, 0.3).noise("highpass", 3000, 0.5, 0.26, 0.01, 0.32, 0.015);
      break;
    case "sniper":
      l.noise("highpass", 3200, 0.8, 0.5, 0.0008, 0.025)
        .noise("bandpass", 1050, 0.6, 0.8, 0.002, 0.13)
        .noise("lowpass", 330, 0.8, 0.95, 0.003, 0.36)
        .tone("sine", 140, 34, 0.9, 0.3)
        .noise("highpass", 2600, 0.5, 0.2, 0.012, 0.42, 0.02)
        // The long roll back off the hills.
        .noise("lowpass", 480, 0.6, 0.26, 0.09, 1.1, 0.06);
      break;
    case "splat":
      l.noise("lowpass", 950, 0.8, 0.6, 0.002, 0.075).noise("bandpass", 2600, 0.7, 0.24, 0.004, 0.12, 0.004).tone("sine", 190, 85, 0.24, 0.06);
      break;
    case "landing":
      // The body, then the snow packing under it.
      l.tone("sine", 95, 34, 0.95, 0.26).noise("lowpass", 260, 0.8, 0.9, 0.003, 0.22).noise("bandpass", 1700, 0.8, 0.3, 0.02, 0.3, 0.02).noise("highpass", 3600, 0.6, 0.12, 0.05, 0.5, 0.05);
      break;
    case "wind":
      l.noise("bandpass", 420, 0.55, 0.5, 0.2, 0.36).noise("bandpass", 1300, 0.7, 0.16, 0.2, 0.36);
      break;
    case "magOut":
      l.click(0.25).noise("bandpass", 650, 0.8, 0.14, 0.01, 0.12, 0.01);
      break;
    case "magIn":
      l.noise("lowpass", 650, 0.8, 0.32, 0.002, 0.07).tone("triangle", 340, 160, 0.1, 0.06).click(0.15, 0.03, 1.1);
      break;
    case "shellIn":
      l.noise("lowpass", 900, 0.8, 0.22, 0.002, 0.05).tone("triangle", 520, 300, 0.08, 0.05).click(0.1, 0.02, 1.2);
      break;
    case "boltBack":
      l.click(0.22, 0, 0.9).noise("bandpass", 1400, 2, 0.16, 0.02, 0.08, 0.01).tone("triangle", 700, 480, 0.06, 0.07, 0.01);
      break;
    case "boltForward":
      l.noise("bandpass", 1600, 2, 0.14, 0.015, 0.06).click(0.28, 0.06).noise("lowpass", 500, 0.7, 0.2, 0.002, 0.06, 0.06);
      break;
    case "pump":
      // Back, then forward.
      l.noise("bandpass", 900, 1.5, 0.25, 0.01, 0.07).click(0.18, 0.02, 0.8).noise("lowpass", 600, 0.8, 0.3, 0.002, 0.08, 0.14).click(0.25, 0.15);
      break;
    case "charge":
      l.click(0.28).click(0.24, 0.035, 0.85);
      break;
    case "slide":
      l.click(0.2).noise("bandpass", 2000, 1.5, 0.12, 0.01, 0.04, 0.01).click(0.26, 0.06, 1.1);
      break;
    case "dry":
      l.tone("square", 2200, 1800, 0.06, 0.03).noise("highpass", 4000, 1, 0.06, 0.001, 0.02);
      break;
    case "draw":
      l.noise("bandpass", 1200, 1, 0.12, 0.02, 0.12).click(0.18, 0.08);
      break;
    case "headshot":
      l.tone("triangle", 1760, 1720, 0.3, 0.2).tone("sine", 3520, 3480, 0.1, 0.14).tone("triangle", 2640, 2600, 0.2, 0.26, 0.03);
      break;
  }
  return l.end - when;
}
