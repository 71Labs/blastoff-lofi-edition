/**
 * Procedural stand-ins (browser, Web Audio nodes) for the sounds that matter most when their files
 * aren't in the manifest yet: an engine (a running loop that follows the RPM), a crash, a blast,
 * a footstep by surface, a horn, and the surf, wind and machine-hum beds. Each is built into `out`,
 * its sources stop themselves.
 */
import type { Surface } from "./zones";

let noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

/** One second of white noise per context (shared). */
function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  let b = noiseBuffers.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = b.getChannelData(0);
    let seed = 12345;
    for (let i = 0; i < data.length; i += 1) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      data[i] = (seed / 0x3fffffff - 1) * 0.9;
    }
    noiseBuffers.set(ctx, b);
  }
  return b;
}

function noise(ctx: BaseAudioContext, when: number, duration: number, loop = false): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx);
  src.loop = loop;
  src.start(when, Math.random() * 0.5);
  if (!loop) src.stop(when + duration + 0.05);
  return src;
}

function env(ctx: BaseAudioContext, when: number, peak: number, attack: number, decay: number): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), when + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, when + attack + decay);
  return g;
}

/** A crash: a body thump, a crunch of noise and, heavy, a metal ring and a longer tail. Returns how long it rings. */
export function synthCrash(ctx: BaseAudioContext, out: AudioNode, when: number, heavy: boolean, level: number): number {
  const thump = ctx.createOscillator();
  thump.type = "sine";
  thump.frequency.setValueAtTime(heavy ? 70 : 95, when);
  thump.frequency.exponentialRampToValueAtTime(32, when + 0.25);
  const tg = env(ctx, when, level * 0.9, 0.004, heavy ? 0.38 : 0.22);
  thump.connect(tg).connect(out);
  thump.start(when);
  thump.stop(when + 0.5);
  const crunch = noise(ctx, when, heavy ? 0.7 : 0.35);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = heavy ? 900 : 1400;
  bp.Q.value = 0.8;
  const cg = env(ctx, when, level * 0.8, 0.003, heavy ? 0.55 : 0.25);
  crunch.connect(bp).connect(cg).connect(out);
  if (!heavy) return 0.45;
  for (const f of [523, 787]) {
    const ring = ctx.createOscillator();
    ring.type = "triangle";
    ring.frequency.value = f * (0.97 + Math.random() * 0.06);
    const rg = env(ctx, when + 0.01, level * 0.12, 0.004, 0.7);
    ring.connect(rg).connect(out);
    ring.start(when);
    ring.stop(when + 0.85);
  }
  // Debris: glass and bits settling.
  const debris = noise(ctx, when + 0.12, 0.6);
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 3200;
  const dg = env(ctx, when + 0.12, level * 0.25, 0.02, 0.5);
  debris.connect(hp).connect(dg).connect(out);
  return 0.9;
}

/** A blast: a low boom and a long roar of noise. */
export function synthBlast(ctx: BaseAudioContext, out: AudioNode, when: number, level: number): number {
  const boom = ctx.createOscillator();
  boom.type = "sine";
  boom.frequency.setValueAtTime(80, when);
  boom.frequency.exponentialRampToValueAtTime(28, when + 0.6);
  const bg = env(ctx, when, level, 0.005, 0.9);
  boom.connect(bg).connect(out);
  boom.start(when);
  boom.stop(when + 1.1);
  const roar = noise(ctx, when, 1.6);
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(3000, when);
  lp.frequency.exponentialRampToValueAtTime(300, when + 1.4);
  const rg = env(ctx, when, level * 0.9, 0.01, 1.4);
  roar.connect(lp).connect(rg).connect(out);
  return 1.7;
}

const STEP_SHAPE: Readonly<Record<Surface, { type: BiquadFilterType; f: number; q: number; decay: number; peak: number }>> = {
  sand: { type: "lowpass", f: 900, q: 0.7, decay: 0.08, peak: 0.45 },
  grass: { type: "highpass", f: 1800, q: 0.7, decay: 0.07, peak: 0.3 },
  concrete: { type: "bandpass", f: 1900, q: 1.3, decay: 0.035, peak: 0.6 },
  metal: { type: "bandpass", f: 3100, q: 9, decay: 0.12, peak: 0.55 },
  wood: { type: "bandpass", f: 650, q: 2.2, decay: 0.06, peak: 0.65 },
  water: { type: "bandpass", f: 1100, q: 0.9, decay: 0.16, peak: 0.45 },
};

/** A footstep on a surface. */
export function synthStep(ctx: BaseAudioContext, out: AudioNode, when: number, surface: Surface, level: number): number {
  const s = STEP_SHAPE[surface];
  const src = noise(ctx, when, s.decay + 0.02);
  const f = ctx.createBiquadFilter();
  f.type = s.type;
  f.frequency.value = s.f * (0.9 + Math.random() * 0.2);
  f.Q.value = s.q;
  const g = env(ctx, when, s.peak * level, 0.003, s.decay);
  src.connect(f).connect(g).connect(out);
  return s.decay + 0.05;
}

/**
 * A running engine (a loop): a sawtooth at the firing frequency and a square an octave down
 * through a lowpass that opens with the RPM and the load, and a breath of noise for the intake.
 */
export class SynthEngine {
  readonly out: GainNode;
  private readonly saw: OscillatorNode;
  private readonly sub: OscillatorNode;
  private readonly air: AudioBufferSourceNode;
  private readonly airGain: GainNode;
  private readonly lp: BiquadFilterNode;
  private stopped = false;

  /** `cylinders`: firings per two revolutions (4: a four-pot, 8: a V8). */
  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly cylinders: number,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.lp = ctx.createBiquadFilter();
    this.lp.type = "lowpass";
    this.lp.frequency.value = 400;
    this.lp.Q.value = 1.6;
    this.saw = ctx.createOscillator();
    this.saw.type = "sawtooth";
    this.sub = ctx.createOscillator();
    this.sub.type = "square";
    const subGain = ctx.createGain();
    subGain.gain.value = 0.45;
    this.air = noise(ctx, ctx.currentTime, 0, true);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1200;
    bp.Q.value = 0.6;
    this.airGain = ctx.createGain();
    this.airGain.gain.value = 0.05;
    this.saw.connect(this.lp);
    this.sub.connect(subGain).connect(this.lp);
    this.air.connect(bp).connect(this.airGain).connect(this.out);
    this.lp.connect(this.out);
    this.saw.start();
    this.sub.start();
  }

  /** The RPM, the load (0..1) and the level (0..1), eased over ~60 ms. */
  set(rpm: number, load: number, level: number): void {
    if (this.stopped) return;
    const t = this.ctx.currentTime;
    const f = Math.max(12, (rpm / 60) * (this.cylinders / 2));
    this.saw.frequency.setTargetAtTime(f, t, 0.03);
    this.sub.frequency.setTargetAtTime(f / 2, t, 0.03);
    this.lp.frequency.setTargetAtTime(220 + f * 3.2 + load * 900, t, 0.05);
    this.airGain.gain.setTargetAtTime(0.03 + load * 0.12, t, 0.08);
    this.out.gain.setTargetAtTime(level * 0.32, t, 0.06);
  }

  stop(fade = 0.2): void {
    if (this.stopped) return;
    this.stopped = true;
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(0, t, Math.max(0.01, fade / 4));
    const end = t + fade + 0.1;
    this.saw.stop(end);
    this.sub.stop(end);
    this.air.stop(end);
    setTimeout(() => this.out.disconnect(), (fade + 0.2) * 1000);
  }
}

/** A horn while held: two square waves a third apart through a lowpass (a truck's lower). */
export class SynthHorn {
  readonly out: GainNode;
  private readonly oscs: OscillatorNode[] = [];
  private stopped = false;

  constructor(
    private readonly ctx: BaseAudioContext,
    low: boolean,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = low ? 900 : 1800;
    lp.connect(this.out);
    for (const f of low ? [196, 247] : [392, 494]) {
      const o = ctx.createOscillator();
      o.type = "square";
      o.frequency.value = f;
      o.connect(lp);
      o.start();
      this.oscs.push(o);
    }
    this.out.gain.setTargetAtTime(0.16, ctx.currentTime, 0.01);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(0, t, 0.02);
    for (const o of this.oscs) o.stop(t + 0.15);
    setTimeout(() => this.out.disconnect(), 300);
  }
}

export type BedKind = "waves" | "wind" | "hum";

/**
 * An ambience bed stand-in (a loop): the surf (noise through a lowpass, swelling on a slow LFO,
 * with a fizz on top), the wind (noise through a bandpass whose centre and level drift) or a
 * machine hum (mains sines over low noise).
 */
export class SynthBed {
  readonly out: GainNode;
  private readonly sources: AudioScheduledSourceNode[] = [];
  private stopped = false;

  constructor(
    private readonly ctx: BaseAudioContext,
    kind: BedKind,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = 0.0001;
    this.out.gain.setTargetAtTime(1, ctx.currentTime, 0.6);
    const t = ctx.currentTime;
    const lfo = (hz: number, depth: number, param: AudioParam) => {
      const o = ctx.createOscillator();
      o.frequency.value = hz;
      const g = ctx.createGain();
      g.gain.value = depth;
      o.connect(g).connect(param);
      o.start(t);
      this.sources.push(o);
    };
    const bed = (filter: BiquadFilterType, f: number, q: number, level: number): { gain: GainNode; filter: BiquadFilterNode } => {
      const n = noise(ctx, t, 0, true);
      this.sources.push(n);
      const bq = ctx.createBiquadFilter();
      bq.type = filter;
      bq.frequency.value = f;
      bq.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = level;
      n.connect(bq).connect(g).connect(this.out);
      return { gain: g, filter: bq };
    };
    if (kind === "waves") {
      const body = bed("lowpass", 800, 0.5, 0.07);
      lfo(0.085, 0.055, body.gain.gain);
      lfo(0.085, 350, body.filter.frequency);
      const fizz = bed("highpass", 2600, 0.5, 0.012);
      lfo(0.11, 0.01, fizz.gain.gain);
    } else if (kind === "wind") {
      const gust = bed("bandpass", 520, 0.8, 0.06);
      lfo(0.06, 260, gust.filter.frequency);
      lfo(0.13, 0.035, gust.gain.gain);
      bed("lowpass", 180, 0.7, 0.05);
    } else {
      for (const [f, level] of [
        [55, 0.035],
        [110, 0.02],
        [165, 0.008],
      ] as const) {
        const o = ctx.createOscillator();
        o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.value = level;
        o.connect(g).connect(this.out);
        o.start(t);
        this.sources.push(o);
      }
      bed("lowpass", 240, 0.7, 0.04);
    }
  }

  stop(fade = 1): void {
    if (this.stopped) return;
    this.stopped = true;
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(0, t, Math.max(0.02, fade / 4));
    for (const s of this.sources) s.stop(t + fade + 0.1);
    setTimeout(() => this.out.disconnect(), (fade + 0.3) * 1000);
  }
}
