/**
 * A small Web Audio manager, no dependencies.
 *
 * - The AudioContext is created as soon as the game mounts and runs at once wherever the
 *   browser's autoplay rules allow it; otherwise the first user gesture resumes it. Later
 *   gestures resume it again if the OS suspended it (iOS interruptions).
 * - Files are asked for shortly before they can be heard (prepareSfx, prefetchMusic; cues.ts says
 *   when), at a low priority, so they never stand in the way of the models a mode waits for.
 *   Music is only asked for once sound may play. Decoding waits for the context.
 * - One-shots: play(cue, { volume, rate, jitter, delay, key }), with per-key throttling,
 *   per-cue voice caps and a global voice cap. A light compressor on the effects bus
 *   keeps stacked hits from clipping.
 * - Synthesised one-shots: synth(build, { key, volume, delay, minIntervalMs }) plays a sound built
 *   from Web Audio nodes (the Royale's guns) under the same switches and caps.
 * - Music: seamless loops (loop points from the manifest) with crossfades, ducking while
 *   paused, and at most two decoded tracks kept in memory (a 30 s stereo track is ~11 MB
 *   decoded; the encoded bytes stay cached for a cheap re-decode).
 * - Separate effects and music levels. The context is suspended while
 *   the page is hidden.
 * - An ambience bus with its own level (under the effects switch), and the context and buses
 *   handed out (context(), bus(), audible()) so the open world can run its own placed voices
 *   and streamed music through the same switches (open-world/audio).
 *
 * Import from AudioDirector.tsx (playCue) rather than from here.
 */
import type { MusicTrack } from "../contracts";
import { MUSIC_ASSETS, SFX_ASSETS } from "./audio-manifest";
import {
  CUE_MIX,
  CueGate,
  MAX_SFX_VOICES,
  MUSIC_FADE,
  MUSIC_HOLD_CUES,
  PAUSED_MUSIC_DUCK,
  intervalForKey,
  jitterRate,
} from "./cues";
import type { SfxCue } from "./types";
import { asset } from "@/game/asset";

export interface PlayOptions {
  /** 0..1, multiplied with the cue's mix level. Default 1. */
  volume?: number;
  /** Playback rate before jitter. Default 1. */
  rate?: number;
  /** Random pitch spread in semitones. Defaults to the cue's mix-table value. */
  jitter?: number;
  /** Seconds from now. Default 0. */
  delay?: number;
  /** Throttle key. Defaults to the cue name. */
  key?: string;
}

/**
 * Builds a synthesised one-shot: connect everything to `out` (the voice's gain, on the effects
 * bus), start it at `when` (context seconds) and stop its sources yourself. Returns how long it
 * rings after `when`, seconds.
 */
export type SynthBuild = (ctx: AudioContext, out: AudioNode, when: number) => number;

export interface SynthOptions {
  /** Throttle key: plays of the same key closer together than minIntervalMs are dropped. */
  key: string;
  /** 0..1. Default 1. */
  volume?: number;
  /** Seconds from now. Default 0. */
  delay?: number;
  /** Default 0 (never throttled). */
  minIntervalMs?: number;
}

/** Synthesised voices that may ring at once (they share MAX_SFX_VOICES with the samples). */
export const MAX_SYNTH_VOICES = 8;

export interface AudioLevels {
  /** 0..1 */
  sfx: number;
  /** 0..1 */
  music: number;
  /** 0..1: the open world's ambience beds and their one-shots (gated by the effects switch too). */
  ambience: number;
}

/** The engine's mix buses: effects (through the limiter), music, ambience. */
export type AudioBusKind = "sfx" | "music" | "ambience";

interface Voice {
  /** The sample cue, or null for a synthesised voice. */
  cue: SfxCue | null;
  /** The sample's source; a synthesised voice's sources stop themselves (null). */
  source: AudioBufferSourceNode | null;
  gain: GainNode;
}

interface MusicVoice {
  track: MusicTrack;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

const DEFAULT_LEVELS: AudioLevels = { sfx: 1, music: 0.5, ambience: 1 };
/** Decoded music tracks kept in memory. */
const MUSIC_CACHE_SIZE = 2;
/** A cue requested before its buffer was decoded still plays if decoding finishes this soon. */
const LATE_PLAY_MS = 250;
/** A track nobody has asked for yet waits this long first: the tap that starts the sound may also be leaving the screen that wanted it. */
const MUSIC_SETTLE_MS = 200;
/** The interface's effects, wanted on every screen: ready first, so the tap that unlocks audio can already be heard. */
const UI_CUES: readonly SfxCue[] = ["ui.tap", "ui.confirm", "ui.back"];
const GESTURE_EVENTS = ["pointerdown", "pointerup", "touchend", "keydown", "click"] as const;

type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const legacy = (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  return window.AudioContext ?? legacy ?? null;
}

const clamp01 = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private ambienceBus: GainNode | null = null;

  private readonly bytes = new Map<string, Promise<ArrayBuffer | null>>();
  private readonly sfx = new Map<SfxCue, AudioBuffer>();
  private readonly sfxLoading = new Map<SfxCue, Promise<AudioBuffer | null>>();
  /** The effects asked for so far (prepareSfx). */
  private readonly prepared = new Set<SfxCue>();
  /** Insertion order is recency: the first key is the least recently used. */
  private readonly music = new Map<MusicTrack, AudioBuffer>();
  private readonly musicLoading = new Map<MusicTrack, Promise<AudioBuffer | null>>();

  private readonly voices: Voice[] = [];
  private readonly gate = new CueGate(intervalForKey);
  /** The last play of each synth key (performance.now() ms). */
  private readonly synthLast = new Map<string, number>();
  private pending: { cue: SfxCue; options: PlayOptions; atMs: number } | null = null;

  private sfxEnabled = true;
  private musicEnabled = true;
  private ducked = false;
  private hidden = false;
  private levels: AudioLevels = { ...DEFAULT_LEVELS };

  private wanted: MusicTrack | null = null;
  private current: MusicVoice | null = null;
  private musicRequest = 0;
  /** Context time before which new music waits (a win/lose sting is ringing). */
  private holdMusicUntil = 0;

  /* ------------------------------------------------------------ lifecycle */

  /**
   * Installs the gesture unlock and visibility handling, asks for the interface's effects and
   * starts the context straight away. Browsers that allow sound without a fresh tap (Chrome after a
   * click anywhere on the site, an installed app, a site you often play sound on) play the
   * music immediately; elsewhere the context waits, suspended, for the first gesture.
   * Returns a cleanup.
   */
  attach(): () => void {
    const onGesture = () => this.unlock();
    const onVisibility = () => this.setHidden(document.visibilityState === "hidden");
    for (const type of GESTURE_EVENTS) window.addEventListener(type, onGesture, { capture: true, passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    this.prepareSfx(UI_CUES);
    if (!this.ctx && document.visibilityState !== "hidden") this.createContext();
    return () => {
      for (const type of GESTURE_EVENTS) window.removeEventListener(type, onGesture, { capture: true });
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }

  /** Call from a user gesture. Creates the context the first time, resumes it afterwards. */
  unlock(): void {
    if (this.ctx?.state === "running" || this.hidden) return;
    if (!this.ctx && !this.createContext()) return;
    const ctx = this.ctx!;
    // iOS only fully unlocks output once something starts inside the gesture.
    const silent = ctx.createBufferSource();
    silent.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    silent.connect(ctx.destination);
    silent.start();
    ctx.resume().catch(() => {});
  }

  private createContext(): boolean {
    const Ctor = audioContextCtor();
    if (!Ctor) return false;
    let ctx: AudioContext;
    try {
      ctx = new Ctor({ latencyHint: "interactive" });
    } catch {
      return false;
    }
    const master = ctx.createGain();
    const sfxBus = ctx.createGain();
    const musicBus = ctx.createGain();
    const ambienceBus = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 8;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    sfxBus.connect(limiter);
    limiter.connect(master);
    musicBus.connect(master);
    ambienceBus.connect(master);
    master.connect(ctx.destination);
    this.ctx = ctx;
    this.sfxBus = sfxBus;
    this.musicBus = musicBus;
    this.ambienceBus = ambienceBus;
    this.applyLevels(true);
    ctx.addEventListener("statechange", () => {
      if (ctx.state === "running") void this.syncMusic();
    });
    this.loadPrepared();
    void this.syncMusic();
    return true;
  }

  /** The context once it exists (it may still be suspended until a gesture), else null. */
  context(): AudioContext | null {
    return this.ctx;
  }

  /** A mix bus to connect your own nodes to (the open world's voices), or null before the context exists. */
  bus(kind: AudioBusKind): GainNode | null {
    return kind === "sfx" ? this.sfxBus : kind === "music" ? this.musicBus : this.ambienceBus;
  }

  /** Whether a bus is heard at all now (its switch on, the page visible): skip the work when it isn't. */
  audible(kind: AudioBusKind): boolean {
    if (this.hidden) return false;
    return kind === "music" ? this.musicEnabled : this.sfxEnabled && (kind === "sfx" || this.levels.ambience > 0);
  }

  private setHidden(hidden: boolean): void {
    this.hidden = hidden;
    const ctx = this.ctx;
    if (!ctx) return;
    if (hidden && ctx.state === "running") ctx.suspend().catch(() => {});
    else if (!hidden && ctx.state === "suspended") ctx.resume().catch(() => {});
  }

  /* --------------------------------------------------------------- levels */

  setSfxEnabled(enabled: boolean): void {
    if (this.sfxEnabled === enabled) return;
    this.sfxEnabled = enabled;
    if (enabled) this.loadPrepared();
    else this.stopAllVoices();
    this.applyLevels();
  }

  setMusicEnabled(enabled: boolean): void {
    if (this.musicEnabled === enabled) return;
    this.musicEnabled = enabled;
    this.applyLevels();
    void this.syncMusic();
  }

  setLevels(levels: Partial<AudioLevels>): void {
    this.levels = {
      sfx: clamp01(levels.sfx ?? this.levels.sfx),
      music: clamp01(levels.music ?? this.levels.music),
      ambience: clamp01(levels.ambience ?? this.levels.ambience),
    };
    this.applyLevels();
  }

  /** Lowers the music (while the battle is paused). */
  setDucked(ducked: boolean): void {
    if (this.ducked === ducked) return;
    this.ducked = ducked;
    this.applyLevels();
  }

  private applyLevels(immediate = false): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxBus || !this.musicBus || !this.ambienceBus) return;
    const sfx = this.sfxEnabled ? this.levels.sfx : 0;
    const music = this.musicEnabled ? this.levels.music * (this.ducked ? PAUSED_MUSIC_DUCK : 1) : 0;
    const ambience = this.sfxEnabled ? this.levels.ambience : 0;
    if (immediate) {
      this.sfxBus.gain.value = sfx;
      this.musicBus.gain.value = music;
      this.ambienceBus.gain.value = ambience;
      return;
    }
    const now = ctx.currentTime;
    this.sfxBus.gain.setTargetAtTime(sfx, now, 0.03);
    this.musicBus.gain.setTargetAtTime(music, now, 0.12);
    this.ambienceBus.gain.setTargetAtTime(ambience, now, 0.25);
  }

  /* -------------------------------------------------------------- loading */

  private fetchBytes(url: string): Promise<ArrayBuffer | null> {
    let request = this.bytes.get(url);
    if (!request) {
      request = fetch(url, { priority: "low" })
        .then((response) => (response.ok ? response.arrayBuffer() : null))
        .catch(() => null)
        .then((buffer) => {
          if (!buffer) this.bytes.delete(url); // let a later attempt retry
          return buffer;
        });
      this.bytes.set(url, request);
    }
    return request;
  }

  private async load(base: string): Promise<AudioBuffer | null> {
    const ctx = this.ctx;
    const bytes = ctx && (await this.fetchBytes(asset(`${base}.m4a`)));
    if (!bytes) return null;
    // decodeAudioData detaches its input; keep the cached bytes for a later re-decode.
    return ctx.decodeAudioData(bytes.slice(0)).catch(() => null);
  }

  /** Gets effects ready that are about to be needed: downloaded now, decoded once the context exists. Asking again costs nothing. */
  prepareSfx(cues: readonly SfxCue[]): void {
    for (const cue of cues) this.prepared.add(cue);
    this.loadPrepared();
  }

  /** With effects off nothing is downloaded; switching them back on catches up. */
  private loadPrepared(): void {
    if (!this.sfxEnabled) return;
    for (const cue of this.prepared) {
      if (this.ctx) void this.ensureSfx(cue);
      else void this.fetchBytes(asset(`${SFX_ASSETS[cue].base}.m4a`));
    }
  }

  /** Starts downloading music that's about to play (not with music off). */
  prefetchMusic(tracks: readonly MusicTrack[]): void {
    if (!this.musicEnabled) return;
    for (const track of tracks) {
      if (!this.music.has(track)) void this.fetchBytes(asset(`${MUSIC_ASSETS[track].base}.m4a`));
    }
  }

  private ensureSfx(cue: SfxCue): Promise<AudioBuffer | null> {
    const ready = this.sfx.get(cue);
    if (ready) return Promise.resolve(ready);
    let loading = this.sfxLoading.get(cue);
    if (!loading) {
      loading = this.load(SFX_ASSETS[cue].base).then((buffer) => {
        this.sfxLoading.delete(cue);
        if (buffer) {
          this.sfx.set(cue, buffer);
          const pending = this.pending;
          if (pending?.cue === cue && performance.now() - pending.atMs <= LATE_PLAY_MS) {
            this.pending = null;
            this.startVoice(cue, buffer, pending.options);
          }
        }
        return buffer;
      });
      this.sfxLoading.set(cue, loading);
    }
    return loading;
  }

  private musicBuffer(track: MusicTrack): Promise<AudioBuffer | null> {
    const cached = this.music.get(track);
    if (cached) {
      this.music.delete(track);
      this.music.set(track, cached);
      return Promise.resolve(cached);
    }
    let loading = this.musicLoading.get(track);
    if (!loading) {
      loading = this.load(MUSIC_ASSETS[track].base).then((buffer) => {
        this.musicLoading.delete(track);
        if (buffer) {
          this.music.set(track, buffer);
          this.evictMusic(track);
        }
        return buffer;
      });
      this.musicLoading.set(track, loading);
    }
    return loading;
  }

  private evictMusic(keep: MusicTrack): void {
    for (const track of this.music.keys()) {
      if (this.music.size <= MUSIC_CACHE_SIZE) return;
      // A playing source keeps its own reference, so dropping it here is safe.
      if (track !== keep && track !== this.current?.track) this.music.delete(track);
    }
  }

  /* ------------------------------------------------------------ one-shots */

  /** Plays a one-shot. Silently does nothing before unlock, when effects are off or when throttled. */
  play(cue: SfxCue, options: PlayOptions = {}): void {
    if (!this.ctx || !this.sfxEnabled) return;
    if (!this.gate.tryPass(options.key ?? cue, performance.now())) return;
    const buffer = this.sfx.get(cue);
    if (!buffer) {
      this.pending = { cue, options, atMs: performance.now() };
      void this.ensureSfx(cue);
      return;
    }
    this.startVoice(cue, buffer, options);
  }

  private startVoice(cue: SfxCue, buffer: AudioBuffer, options: PlayOptions): void {
    const ctx = this.ctx;
    const bus = this.sfxBus;
    if (!ctx || !bus || ctx.state !== "running") return;
    const mix = CUE_MIX[cue];
    this.makeRoom(cue, mix.maxVoices);

    const rate = Math.max(0.25, (options.rate ?? 1) * jitterRate(options.jitter ?? mix.jitter));
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const gain = ctx.createGain();
    gain.gain.value = clamp01(options.volume ?? 1) * mix.gain;
    source.connect(gain);
    gain.connect(bus);
    const when = ctx.currentTime + Math.max(0, options.delay ?? 0);
    source.start(when);

    const voice: Voice = { cue, source, gain };
    this.voices.push(voice);
    source.onended = () => {
      const index = this.voices.indexOf(voice);
      if (index >= 0) this.voices.splice(index, 1);
      gain.disconnect();
    };
    if (MUSIC_HOLD_CUES.has(cue)) {
      // New music (the results loop) waits until the sting is nearly done.
      this.holdMusicUntil = Math.max(this.holdMusicUntil, when + buffer.duration / rate - MUSIC_FADE.crossfade);
    }
  }

  /**
   * Plays a synthesised one-shot (see SynthBuild). Silently does nothing before unlock, while
   * hidden, when effects are off, or within options.minIntervalMs of the last play of
   * the same key. The oldest synth voice is cut past MAX_SYNTH_VOICES, the oldest of all past
   * MAX_SFX_VOICES; a voice is let go once it has rung out.
   */
  synth(build: SynthBuild, options: SynthOptions): void {
    const ctx = this.ctx;
    const bus = this.sfxBus;
    if (!ctx || !bus || ctx.state !== "running" || !this.sfxEnabled || this.hidden) return;
    const nowMs = performance.now();
    const last = this.synthLast.get(options.key);
    if (last !== undefined && nowMs - last < (options.minIntervalMs ?? 0)) return;
    this.synthLast.set(options.key, nowMs);
    this.makeRoom(null, MAX_SYNTH_VOICES);
    const gain = ctx.createGain();
    gain.gain.value = clamp01(options.volume ?? 1);
    gain.connect(bus);
    const delay = Math.max(0, options.delay ?? 0);
    let rings = 0;
    try {
      rings = Math.max(0, build(ctx, gain, ctx.currentTime + delay));
    } catch {
      gain.disconnect();
      return;
    }
    const voice: Voice = { cue: null, source: null, gain };
    this.voices.push(voice);
    setTimeout(() => {
      const index = this.voices.indexOf(voice);
      if (index >= 0) this.voices.splice(index, 1);
      gain.disconnect();
    }, (delay + rings + 0.1) * 1000);
  }

  /** Cuts the oldest voices so this cue (null: the synthesised ones) stays under its cap and the total under MAX_SFX_VOICES. */
  private makeRoom(cue: SfxCue | null, maxVoices: number): void {
    let sameCue = 0;
    for (const voice of this.voices) if (voice.cue === cue) sameCue += 1;
    while (sameCue >= maxVoices) {
      const oldest = this.voices.find((voice) => voice.cue === cue);
      if (!oldest) break;
      this.stopVoice(oldest);
      sameCue -= 1;
    }
    while (this.voices.length >= MAX_SFX_VOICES) this.stopVoice(this.voices[0]!);
  }

  /**
   * Fades out every ringing voice of `cue` over about `seconds` (Fly's jet when the flight
   * ends early). A play still waiting for its buffer is dropped too.
   */
  stopCue(cue: SfxCue, seconds = 0.15): void {
    if (this.pending?.cue === cue) this.pending = null;
    for (let i = this.voices.length - 1; i >= 0; i -= 1) {
      const voice = this.voices[i]!;
      if (voice.cue === cue) this.stopVoice(voice, seconds);
    }
  }

  private stopVoice(voice: Voice, seconds = 0.03): void {
    const index = this.voices.indexOf(voice);
    if (index >= 0) this.voices.splice(index, 1);
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    // A short fade (15 ms by default) instead of a hard stop, which would click.
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setTargetAtTime(0, now, Math.max(0.005, seconds / 6));
    if (!voice.source) {
      // A synthesised voice: its sources stop themselves; let the faded gain go.
      const gain = voice.gain;
      setTimeout(() => gain.disconnect(), Math.max(0.03, seconds) * 1000 + 50);
      return;
    }
    try {
      voice.source.stop(now + Math.max(0.03, seconds));
    } catch {
      // Already stopped.
    }
  }

  private stopAllVoices(): void {
    while (this.voices.length > 0) this.stopVoice(this.voices[0]!);
    this.pending = null;
  }

  /* ---------------------------------------------------------------- music */

  /** The track that should be playing, or null for silence. Crossfades on change. */
  setMusic(track: MusicTrack | null): void {
    this.wanted = track;
    void this.syncMusic();
  }

  private async syncMusic(): Promise<void> {
    // Bumped even when nothing changes, so a load still in flight for another track is dropped.
    const request = ++this.musicRequest;
    const ctx = this.ctx;
    if (ctx?.state !== "running") return; // nothing would be heard: it starts when the context does
    const target = this.musicEnabled ? this.wanted : null;
    if ((this.current?.track ?? null) === target) return;
    if (!target) {
      this.fadeOutCurrent(MUSIC_FADE.fadeOut);
      return;
    }
    if (!this.music.has(target) && !this.bytes.has(asset(`${MUSIC_ASSETS[target].base}.m4a`))) {
      await new Promise((settled) => setTimeout(settled, MUSIC_SETTLE_MS));
      if (request !== this.musicRequest) return;
    }
    const buffer = await this.musicBuffer(target);
    if (request !== this.musicRequest || !buffer || this.ctx !== ctx) return;
    this.startMusic(ctx, target, buffer);
  }

  private startMusic(ctx: AudioContext, track: MusicTrack, buffer: AudioBuffer): void {
    const bus = this.musicBus;
    if (!bus) return;
    const asset = MUSIC_ASSETS[track];
    const fade = this.current ? MUSIC_FADE.crossfade : MUSIC_FADE.fadeIn;
    this.fadeOutCurrent(fade);

    const startAt = Math.max(ctx.currentTime, this.holdMusicUntil);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = asset.loopStart;
    source.loopEnd = Math.min(asset.loopEnd, buffer.duration);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setValueAtTime(0, startAt);
    gain.gain.linearRampToValueAtTime(1, startAt + fade);
    source.connect(gain);
    gain.connect(bus);
    source.start(startAt, asset.loopStart);
    this.current = { track, source, gain };
  }

  private fadeOutCurrent(seconds: number): void {
    const voice = this.current;
    const ctx = this.ctx;
    this.current = null;
    if (!voice || !ctx) return;
    const now = ctx.currentTime;
    const level = voice.gain.gain;
    level.cancelScheduledValues(now);
    level.setValueAtTime(level.value, now);
    level.linearRampToValueAtTime(0, now + seconds);
    voice.source.onended = () => voice.gain.disconnect();
    try {
      voice.source.stop(now + seconds + 0.05);
    } catch {
      // Already stopped.
    }
  }
}

let engine: AudioEngine | null = null;

/** The shared engine, created on first use in the browser; null during server rendering. */
export function getAudioEngine(): AudioEngine | null {
  if (typeof window === "undefined") return null;
  engine ??= new AudioEngine();
  return engine;
}

/**
 * Plays a one-shot from anywhere (UI code included). Safe to call before audio is
 * unlocked or when sound is off: it just does nothing.
 */
export function playCue(cue: SfxCue, options?: PlayOptions): void {
  getAudioEngine()?.play(cue, options);
}

/** Plays a synthesised one-shot from anywhere (AudioEngine.synth). Safe before unlock or with sound off. */
export function playSynth(build: SynthBuild, options: SynthOptions): void {
  getAudioEngine()?.synth(build, options);
}
