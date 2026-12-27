/**
 * Streaming music for the open world (browser): two-minute tracks play from <audio> elements
 * through MediaElementSource nodes (decoded whole, one would be ~46 MB), into the engine's music
 * bus. Two decks crossfade the director's tracks; a duck sits under stings. The radio is a third
 * deck with its own lowpass (heard from the car once you're out); each sting has a deck of its
 * own, loaded ahead so it plays at once.
 *
 * A track: its URL base (plus .m4a), loop points (seconds; the element jumps
 * from loopEnd back to loopStart, or loops the whole file when loopEnd is 0) and its gain.
 */
import { asset } from "@/game/asset";
export interface StreamTrack {
  key: string;
  base: string;
  loopStart: number;
  loopEnd: number;
  gain: number;
  /** false: plays once (the radio's tracks; the deck's `ended` says when). */
  loop?: boolean;
}

/** One <audio> element wired into the graph: element → source → gain → `to`. */
export class Deck {
  readonly el: HTMLAudioElement;
  readonly gain: GainNode;
  private readonly source: MediaElementAudioSourceNode;
  track: StreamTrack | null = null;
  /** Seek here once the element can (s), or -1. */
  private seekTo = -1;
  private wantPlay = false;
  private stopTimer = 0;

  constructor(
    private readonly ctx: AudioContext,
    to: AudioNode,
  ) {
    this.el = new Audio();
    this.el.preload = "auto";
    this.source = ctx.createMediaElementSource(this.el);
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.source.connect(this.gain).connect(to);
    this.el.addEventListener("loadedmetadata", this.onMeta);
  }

  private readonly onMeta = () => {
    if (this.seekTo >= 0) {
      try {
        this.el.currentTime = Math.min(this.seekTo, Math.max(0, (this.el.duration || this.seekTo + 1) - 0.25));
      } catch {
        // Not seekable yet.
      }
      this.seekTo = -1;
    }
  };

  /** Sets a track to load (buffering ahead) without playing it: a sting ready to go. */
  prepare(track: StreamTrack): void {
    if (this.track?.key === track.key) return;
    this.track = track;
    this.el.loop = false;
    this.el.src = asset(`${track.base}.m4a`);
  }

  /** Plays a prepared one-shot from its start at `level`. */
  fire(level: number): void {
    window.clearTimeout(this.stopTimer);
    if (!this.track) return;
    try {
      this.el.currentTime = 0;
    } catch {
      // Not loaded yet: it starts at 0 anyway.
    }
    this.wantPlay = true;
    const t = this.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(t);
    this.gain.gain.setValueAtTime(level * this.track.gain, t);
    this.el.play().catch(() => {});
  }

  /** Loads a track (from `offset` s) and fades it in to `level` over `fade` s. */
  start(track: StreamTrack, offset: number, level: number, fade: number): void {
    window.clearTimeout(this.stopTimer);
    if (this.track?.key !== track.key) {
      this.track = track;
        this.el.loop = track.loop !== false && track.loopEnd <= track.loopStart;
      this.el.src = asset(`${track.base}.m4a`);
      this.seekTo = offset > 0 ? offset : track.loopStart > 0 ? 0 : -1;
    } else if (offset > 0) {
      this.seekTo = offset;
      this.onMeta();
    }
    this.wantPlay = true;
    this.tryPlay();
    this.fadeTo(level * track.gain, fade);
  }

  fadeTo(level: number, fade: number): void {
    const t = this.ctx.currentTime;
    const g = this.gain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(Math.max(0, level), t + Math.max(0.02, fade));
  }

  /** Fades out over `fade` s, then pauses. */
  stop(fade: number): void {
    this.wantPlay = false;
    this.fadeTo(0, fade);
    window.clearTimeout(this.stopTimer);
    this.stopTimer = window.setTimeout(() => {
      if (!this.wantPlay) this.el.pause();
    }, fade * 1000 + 60);
  }

  get playing(): boolean {
    return this.wantPlay;
  }

  /** A track that plays once has reached its end. */
  get ended(): boolean {
    return this.wantPlay && this.el.ended;
  }

  /** Autoplay may refuse before a gesture: the next tick tries again. */
  tryPlay(): void {
    if (!this.wantPlay || !this.el.paused) return;
    this.el.play().catch(() => {});
  }

  /** Once a frame: the loop's jump back, a play that was refused. */
  tick(): void {
    if (!this.wantPlay) return;
    if (this.el.paused && this.ctx.state === "running") this.tryPlay();
    const tr = this.track;
    if (tr && tr.loop !== false && tr.loopEnd > tr.loopStart && this.el.currentTime >= tr.loopEnd) this.el.currentTime -= tr.loopEnd - tr.loopStart;
  }

  /** Paused with the page hidden; picked up again after. */
  suspend(hidden: boolean): void {
    if (hidden) this.el.pause();
    else this.tryPlay();
  }

  dispose(): void {
    window.clearTimeout(this.stopTimer);
    this.wantPlay = false;
    this.el.removeEventListener("loadedmetadata", this.onMeta);
    this.el.pause();
    this.el.removeAttribute("src");
    this.el.load();
    this.source.disconnect();
    this.gain.disconnect();
  }
}

/** The director's music: two decks crossfading, and a duck for stings. */
export class MusicPlayer {
  readonly duck: GainNode;
  private readonly decks: [Deck, Deck];
  private active = 0;

  constructor(
    private readonly ctx: AudioContext,
    bus: AudioNode,
  ) {
    this.duck = ctx.createGain();
    this.duck.connect(bus);
    this.decks = [new Deck(ctx, this.duck), new Deck(ctx, this.duck)];
  }

  get current(): string | null {
    const d = this.decks[this.active]!;
    return d.playing ? (d.track?.key ?? null) : null;
  }

  /** Crossfades to `track` (null: fades to quiet) over `fade` s. */
  play(track: StreamTrack | null, fade: number): void {
    const now = this.decks[this.active]!;
    if (track && now.playing && now.track?.key === track.key) return;
    if (!track) {
      if (now.playing) now.stop(Math.max(0.3, fade));
      return;
    }
    if (now.playing) now.stop(Math.max(0.3, fade));
    this.active = 1 - this.active;
    this.decks[this.active]!.start(track, 0, 1, Math.max(0.3, fade));
  }

  /** The music under a sting (or not): `level` 0..1 over `seconds`. */
  setDuck(level: number, seconds: number): void {
    const t = this.ctx.currentTime;
    const g = this.duck.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(level, t + Math.max(0.02, seconds));
  }

  tick(): void {
    for (const d of this.decks) d.tick();
  }

  suspend(hidden: boolean): void {
    for (const d of this.decks) if (d.playing) d.suspend(hidden);
  }

  dispose(): void {
    for (const d of this.decks) d.dispose();
    this.duck.disconnect();
  }
}
