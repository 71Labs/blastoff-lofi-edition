/**
 * The open world's voices (browser, Web Audio): a bus per group (into the engine's effects bus,
 * the ambience group into its ambience bus), one-shots (a buffer or a synth) and loops, each
 * either your own (unpanned) or placed in the world through a PannerNode (equal power; HRTF on the
 * high tier) with the group's inverse distance model (mix.ts GROUP_MIX), the listener on the
 * camera. Nothing starts past a group's maxDistance; a full group gives way by loudness where you
 * stand (mix.ts admit), and its loops are the loudest few (mix.ts loudest).
 *
 * Loops are reconciled once a frame: say what should play (`want`, keyed), `endLoops` starts the
 * new ones, eases the rest to their level, rate and place, and fades out what wasn't wanted.
 */
import { GROUP_MIX, admit, audibility, loudest, type MixGroup } from "./mix";
import { SynthBed, SynthEngine, SynthHorn, type BedKind } from "./synth";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

const GROUPS: readonly MixGroup[] = ["vehicle", "ambience", "foley", "object", "combat", "boss"];

interface OneShot {
  group: MixGroup;
  out: GainNode;
  panner: PannerNode | null;
  source: AudioBufferSourceNode | null;
  level: number;
  x: number;
  y: number;
  z: number;
  own: boolean;
  endsAt: number;
}

export interface LoopWant {
  key: string;
  group: MixGroup;
  /** 0..1 times the group's level. */
  level: number;
  rate: number;
  /** Your own (unpanned) when null. */
  pos: Vec3 | null;
  /** The buffer (null: a synth, or not decoded yet). */
  buffer: AudioBuffer | null;
  /** Its manifest id and variant (pinned while it plays). */
  id: string;
  variant: number;
  loopStart: number;
  loopEnd: number;
  /** The manifest's trim, as gain. */
  trim: number;
  /** A synth stand-in: an engine (rpm, load, cylinders), a horn (low) or an ambience bed (bed). */
  synth: "engine" | "horn" | "bed" | null;
  bed: BedKind;
  rpm: number;
  load: number;
  cylinders: number;
  low: boolean;
  /** The panner's refDistance instead of the group's (the car you drive). */
  ref: number;
  /** Seconds to fade out when it's no longer wanted. */
  fade: number;
}

class LoopVoice {
  readonly out: GainNode;
  readonly panner: PannerNode | null;
  source: AudioBufferSourceNode | null = null;
  engine: SynthEngine | null = null;
  horn: SynthHorn | null = null;
  bed: SynthBed | null = null;
  level = -1;
  rate = -1;
  px = Number.NaN;
  py = Number.NaN;
  pz = Number.NaN;
  stopped = false;

  constructor(
    readonly key: string,
    readonly group: MixGroup,
    readonly id: string,
    readonly variant: number,
    readonly synth: "engine" | "horn" | "bed" | null,
    out: GainNode,
    panner: PannerNode | null,
  ) {
    this.out = out;
    this.panner = panner;
  }
}

function setPos(p: PannerNode, x: number, y: number, z: number): void {
  if (p.positionX) {
    p.positionX.value = x;
    p.positionY.value = y;
    p.positionZ.value = z;
  } else {
    p.setPosition(x, y, z);
  }
}

/** A group's cap at `scale` of it: at least one voice. */
export function scaledCap(cap: number, scale: number): number {
  return Math.max(1, Math.round(cap * Math.max(0, Math.min(1, scale))));
}

export class Voices {
  readonly buses: Record<MixGroup, GainNode>;
  readonly listener: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly oneShots: OneShot[] = [];
  private readonly loops = new Map<string, LoopVoice>();
  private readonly wants: LoopWant[] = [];
  private wantCount = 0;
  private readonly scratch: number[] = [];
  /** Loops that may play this frame (their index into wants) per group. */
  private readonly byGroup = new Map<MixGroup, number[]>(GROUPS.map((g) => [g, []]));
  private disposed = false;
  /** The share of each group's voice cap in use (the low tier plays half as many at once; at least one each). */
  capScale = 1;

  constructor(
    readonly ctx: AudioContext,
    sfx: AudioNode,
    ambience: AudioNode,
    public hrtf: boolean,
    private readonly onPin: (id: string, v: number, on: boolean) => void,
  ) {
    this.buses = {} as Record<MixGroup, GainNode>;
    for (const g of GROUPS) {
      const bus = ctx.createGain();
      bus.gain.value = GROUP_MIX[g].gain;
      bus.connect(g === "ambience" ? ambience : sfx);
      this.buses[g] = bus;
    }
  }

  get loopCount(): number {
    return this.loops.size;
  }

  get oneShotCount(): number {
    return this.oneShots.length;
  }

  /** Ducks the effects groups (a pause: down to `sfx`) and the ambience (to `ambience`) over ~0.3 s. */
  setDuck(sfx: number, ambience: number): void {
    const t = this.ctx.currentTime;
    for (const g of GROUPS) this.buses[g].gain.setTargetAtTime(GROUP_MIX[g].gain * (g === "ambience" ? ambience : sfx), t, 0.1);
  }

  /** The listener at the camera, looking along `fx, fy, fz`. */
  setListener(x: number, y: number, z: number, fx: number, fy: number, fz: number): void {
    this.listener.x = x;
    this.listener.y = y;
    this.listener.z = z;
    const l = this.ctx.listener;
    if (l.positionX) {
      l.positionX.value = x;
      l.positionY.value = y;
      l.positionZ.value = z;
      l.forwardX.value = fx;
      l.forwardY.value = fy;
      l.forwardZ.value = fz;
      l.upX.value = 0;
      l.upY.value = 1;
      l.upZ.value = 0;
    } else {
      l.setPosition(x, y, z);
      l.setOrientation(fx, fy, fz, 0, 1, 0);
    }
  }

  distance(p: Vec3): number {
    return Math.hypot(p.x - this.listener.x, p.y - this.listener.y, p.z - this.listener.z);
  }

  private panner(group: MixGroup, ref = 0): PannerNode {
    const g = GROUP_MIX[group];
    const p = this.ctx.createPanner();
    p.panningModel = this.hrtf ? "HRTF" : "equalpower";
    p.distanceModel = "inverse";
    p.refDistance = ref > 0 ? ref : g.refDistance;
    p.maxDistance = g.maxDistance;
    p.rolloffFactor = g.rolloff;
    return p;
  }

  /* ------------------------------------------------------------------ one-shots */

  /**
   * A one-shot: a buffer, or a synth (build: connect into `out`, start at `when`, return how long
   * it rings). `pos` null: yours, unpanned. Dropped past the group's reach or when the group is
   * full of louder ones. Returns whether it plays.
   */
  play(
    group: MixGroup,
    sound: AudioBuffer | ((ctx: BaseAudioContext, out: AudioNode, when: number) => number),
    opts: { pos: Vec3 | null; volume: number; rate?: number; delay?: number; trim?: number; ref?: number; loopFor?: number; loopStart?: number; loopEnd?: number },
  ): boolean {
    if (this.disposed) return false;
    const g = GROUP_MIX[group];
    const d = opts.pos ? this.distance(opts.pos) : 0;
    const level = opts.pos ? audibility(opts.volume, d, { refDistance: opts.ref && opts.ref > 0 ? opts.ref : g.refDistance, maxDistance: g.maxDistance, rolloff: g.rolloff }) : opts.volume;
    if (level <= 0.001) return false;
    // Room in the group: cut the quietest ringing one, or give up.
    const ringing = this.scratch;
    ringing.length = 0;
    const idx: number[] = [];
    for (let i = 0; i < this.oneShots.length; i += 1) {
      const v = this.oneShots[i]!;
      if (v.group !== group) continue;
      idx.push(i);
      ringing.push(v.own ? v.level : audibility(v.level, Math.hypot(v.x - this.listener.x, v.y - this.listener.y, v.z - this.listener.z), g));
    }
    const verdict = admit(ringing, level, scaledCap(g.oneShots, this.capScale));
    if (verdict === -2) return false;
    if (verdict >= 0) this.stopOneShot(idx[verdict]!);
    const ctx = this.ctx;
    const when = ctx.currentTime + Math.max(0, opts.delay ?? 0);
    const out = ctx.createGain();
    out.gain.value = Math.max(0, opts.volume) * (opts.trim ?? 1);
    let panner: PannerNode | null = null;
    if (opts.pos) {
      panner = this.panner(group, opts.ref);
      setPos(panner, opts.pos.x, opts.pos.y, opts.pos.z);
      out.connect(panner).connect(this.buses[group]);
    } else {
      out.connect(this.buses[group]);
    }
    let source: AudioBufferSourceNode | null = null;
    let rings: number;
    if (typeof sound === "function") {
      try {
        rings = sound(ctx, out, when);
      } catch {
        out.disconnect();
        return false;
      }
    } else {
      source = ctx.createBufferSource();
      source.buffer = sound;
      const rate = Math.max(0.25, opts.rate ?? 1);
      source.playbackRate.value = rate;
      source.connect(out);
      if (opts.loopFor && opts.loopFor > 0) {
        source.loop = true;
        if (opts.loopEnd && opts.loopEnd > (opts.loopStart ?? 0)) {
          source.loopStart = opts.loopStart ?? 0;
          source.loopEnd = opts.loopEnd;
        }
        source.start(when);
        out.gain.setValueAtTime(out.gain.value, when + opts.loopFor - 0.25);
        out.gain.linearRampToValueAtTime(0, when + opts.loopFor);
        source.stop(when + opts.loopFor + 0.05);
        rings = opts.loopFor;
      } else {
        source.start(when);
        rings = sound.duration / rate;
      }
    }
    this.oneShots.push({ group, out, panner, source, level: opts.volume, x: opts.pos?.x ?? 0, y: opts.pos?.y ?? 0, z: opts.pos?.z ?? 0, own: !opts.pos, endsAt: when + rings });
    return true;
  }

  private stopOneShot(i: number, fade = 0.04): void {
    const v = this.oneShots[i];
    if (!v) return;
    this.oneShots.splice(i, 1);
    const t = this.ctx.currentTime;
    v.out.gain.cancelScheduledValues(t);
    v.out.gain.setTargetAtTime(0, t, fade / 4);
    try {
      v.source?.stop(t + fade);
    } catch {
      // Already stopped.
    }
    const out = v.out;
    const panner = v.panner;
    setTimeout(() => {
      out.disconnect();
      panner?.disconnect();
    }, fade * 1000 + 80);
  }

  /** Lets go of the one-shots that have rung out (call once a frame). */
  sweep(): void {
    const now = this.ctx.currentTime;
    for (let i = this.oneShots.length - 1; i >= 0; i -= 1) {
      const v = this.oneShots[i]!;
      if (now < v.endsAt + 0.15) continue;
      this.oneShots.splice(i, 1);
      v.out.disconnect();
      v.panner?.disconnect();
    }
  }

  /* ------------------------------------------------------------------ loops */

  beginLoops(): void {
    this.wantCount = 0;
  }

  /** A loop that should play this frame (the returned record is reused: fill it in). */
  want(key: string, group: MixGroup): LoopWant {
    let w = this.wants[this.wantCount];
    if (!w) {
      w = { key, group, level: 0, rate: 1, pos: null, buffer: null, id: "", variant: 1, loopStart: 0, loopEnd: 0, trim: 1, synth: null, bed: "waves", rpm: 0, load: 0, cylinders: 4, low: false, ref: 0, fade: 0.35 };
      this.wants.push(w);
    }
    this.wantCount += 1;
    w.key = key;
    w.group = group;
    w.level = 0;
    w.rate = 1;
    w.pos = null;
    w.buffer = null;
    w.id = "";
    w.variant = 1;
    w.loopStart = 0;
    w.loopEnd = 0;
    w.trim = 1;
    w.synth = null;
    w.ref = 0;
    w.fade = 0.35;
    return w;
  }

  /** Starts, updates and fades out the loops for this frame's wants (the loudest few per group). */
  endLoops(): void {
    if (this.disposed) return;
    for (const list of this.byGroup.values()) list.length = 0;
    const levels = this.scratch;
    // Per group: the candidates' audibilities, then the loudest `loops` of them.
    for (const g of GROUPS) {
      const mix = GROUP_MIX[g];
      levels.length = 0;
      const idx = this.byGroup.get(g)!;
      const cand: number[] = [];
      for (let i = 0; i < this.wantCount; i += 1) {
        const w = this.wants[i]!;
        if (w.group !== g) continue;
        cand.push(i);
        if (w.level <= 0.001) levels.push(0);
        else if (!w.pos) levels.push(w.level + 1e-3);
        else levels.push(audibility(w.level, this.distance(w.pos), { refDistance: w.ref > 0 ? w.ref : mix.refDistance, maxDistance: mix.maxDistance, rolloff: mix.rolloff }));
      }
      // A loop already on keeps a small edge, so two near-equal ones don't flicker.
      for (let k = 0; k < cand.length; k += 1) if (this.loops.has(this.wants[cand[k]!]!.key)) levels[k] = levels[k]! * 1.15;
      for (const k of loudest(levels, scaledCap(mix.loops, this.capScale))) idx.push(cand[k]!);
    }
    const keep = new Set<string>();
    for (const idx of this.byGroup.values()) {
      for (const i of idx) {
        const w = this.wants[i]!;
        let v = this.loops.get(w.key);
        if (!v) {
          const started = this.startLoop(w);
          if (!started) continue;
          v = started;
          this.loops.set(w.key, v);
        }
        keep.add(w.key);
        this.updateLoop(v, w);
      }
    }
    for (const [key, v] of this.loops) {
      if (keep.has(key)) continue;
      this.loops.delete(key);
      const w = this.findWant(key);
      this.stopLoop(v, w?.fade ?? 0.35);
    }
  }

  private findWant(key: string): LoopWant | undefined {
    for (let i = 0; i < this.wantCount; i += 1) if (this.wants[i]!.key === key) return this.wants[i];
    return undefined;
  }

  private startLoop(w: LoopWant): LoopVoice | null {
    if (!w.synth && !w.buffer) return null;
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.value = 0;
    const panner = w.pos ? this.panner(w.group, w.ref) : null;
    if (panner) {
      setPos(panner, w.pos!.x, w.pos!.y, w.pos!.z);
      out.connect(panner).connect(this.buses[w.group]);
    } else out.connect(this.buses[w.group]);
    const v = new LoopVoice(w.key, w.group, w.id, w.variant, w.synth, out, panner);
    if (w.synth === "engine") {
      v.engine = new SynthEngine(ctx, w.cylinders);
      v.engine.out.connect(out);
    } else if (w.synth === "horn") {
      v.horn = new SynthHorn(ctx, w.low);
      v.horn.out.connect(out);
    } else if (w.synth === "bed") {
      v.bed = new SynthBed(ctx, w.bed);
      v.bed.out.connect(out);
    } else if (w.buffer) {
      const src = ctx.createBufferSource();
      src.buffer = w.buffer;
      src.loop = true;
      if (w.loopEnd > w.loopStart) {
        src.loopStart = w.loopStart;
        src.loopEnd = Math.min(w.loopEnd, w.buffer.duration);
      }
      src.playbackRate.value = w.rate;
      src.connect(out);
      // Start somewhere in the loop, so two of the same don't phase.
      const from = w.loopEnd > w.loopStart ? w.loopStart + Math.random() * (w.loopEnd - w.loopStart) : Math.random() * w.buffer.duration;
      src.start(ctx.currentTime, from);
      v.source = src;
      this.onPin(w.id, w.variant, true);
    }
    return v;
  }

  private updateLoop(v: LoopVoice, w: LoopWant): void {
    const t = this.ctx.currentTime;
    const level = Math.max(0, w.level) * w.trim;
    if (v.engine) {
      v.engine.set(w.rpm, w.load, 1);
    }
    if (Math.abs(level - v.level) > 0.004) {
      v.out.gain.setTargetAtTime(level, t, v.level < 0 ? 0.08 : 0.06);
      v.level = level;
    }
    if (v.source && Math.abs(w.rate - v.rate) > 0.003) {
      v.source.playbackRate.setTargetAtTime(Math.max(0.25, w.rate), t, 0.05);
      v.rate = w.rate;
    }
    if (v.panner && w.pos) {
      const p = w.pos;
      if (Math.abs(p.x - v.px) + Math.abs(p.y - v.py) + Math.abs(p.z - v.pz) > 0.03) {
        setPos(v.panner, p.x, p.y, p.z);
        v.px = p.x;
        v.py = p.y;
        v.pz = p.z;
      }
    }
  }

  private stopLoop(v: LoopVoice, fade: number): void {
    if (v.stopped) return;
    v.stopped = true;
    const t = this.ctx.currentTime;
    v.out.gain.cancelScheduledValues(t);
    v.out.gain.setTargetAtTime(0, t, Math.max(0.01, fade / 4));
    v.engine?.stop(fade);
    v.horn?.stop();
    v.bed?.stop(fade);
    if (v.source) {
      try {
        v.source.stop(t + fade + 0.05);
      } catch {
        // Already stopped.
      }
      this.onPin(v.id, v.variant, false);
    }
    const out = v.out;
    const panner = v.panner;
    setTimeout(() => {
      out.disconnect();
      panner?.disconnect();
    }, (fade + 0.15) * 1000);
  }

  /** Every loop and one-shot stops (fast travel keeps nothing hanging; unmount). */
  stopAll(fade = 0.15): void {
    for (const v of this.loops.values()) this.stopLoop(v, fade);
    this.loops.clear();
    while (this.oneShots.length > 0) this.stopOneShot(this.oneShots.length - 1, fade);
  }

  dispose(): void {
    this.stopAll(0.05);
    this.disposed = true;
    setTimeout(() => {
      for (const g of GROUPS) this.buses[g].disconnect();
    }, 300);
  }
}
