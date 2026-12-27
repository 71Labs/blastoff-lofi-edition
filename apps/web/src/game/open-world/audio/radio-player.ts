/**
 * The car radio's sound (browser): a deck (music-player.ts) through a lowpass and a gain into the
 * music bus. In the car the filter is open; getting out it closes to a muffle and the radio fades
 * away behind you, as if heard from the car. The idents play over a short dip of the track.
 * Which station and where its playlist is: radio.ts.
 */
import { Deck, type StreamTrack } from "./music-player";
import { STATIONS, stationEpoch, stationPosition } from "./radio";

/** Out of the car: the muffle (Hz), the level it drops to at once and how long it then fades (s). */
const OUTSIDE_CUTOFF = 750;
const OUTSIDE_LEVEL = 0.45;
const OUTSIDE_FADE = 3.5;

export class RadioPlayer {
  private readonly filter: BiquadFilterNode;
  private readonly out: GainNode;
  private readonly deck: Deck;
  private readonly identOut: GainNode;
  /** The station tuned (-1 none) and the playlist index playing. */
  private station = -1;
  private track = -1;

  constructor(
    private readonly ctx: AudioContext,
    bus: AudioNode,
    /** A radio track by id (the manifest's, or a stand-in), and its length (s). */
    private readonly resolve: (id: string) => StreamTrack | null,
    private readonly length: (id: string) => number,
  ) {
    this.filter = ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.frequency.value = 20_000;
    this.filter.Q.value = 0.5;
    this.out = ctx.createGain();
    this.out.gain.value = 1;
    this.filter.connect(this.out).connect(bus);
    this.deck = new Deck(ctx, this.filter);
    this.identOut = ctx.createGain();
    this.identOut.connect(this.filter);
  }

  get playing(): boolean {
    return this.deck.playing;
  }

  /** Tunes in (in the car): the station where its clock says, the filter open; `ident`: its jingle over a dip. */
  tune(index: number, clock: number, ident: AudioBuffer | null, identGain = 1): void {
    const st = STATIONS[index];
    if (!st) {
      this.off(0.35);
      return;
    }
    const t = this.ctx.currentTime;
    this.filter.frequency.cancelScheduledValues(t);
    this.filter.frequency.setTargetAtTime(20_000, t, 0.05);
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(1, t, 0.05);
    this.station = index;
    const pos = stationPosition(
      st.tracks.map((id) => this.length(id)),
      clock - stationEpoch(index),
    );
    this.track = pos.track;
    const tr = this.resolve(st.tracks[pos.track]!);
    if (!tr) {
      this.deck.stop(0.3);
    } else {
      this.deck.start({ ...tr, loop: false }, pos.offset, ident ? 0.35 : 1, ident ? 0.15 : 0.6);
      if (ident) {
        // Up again as the ident finishes.
        const end = t + ident.duration;
        this.deck.gain.gain.setValueAtTime(0.35 * tr.gain, end - 0.3);
        this.deck.gain.gain.linearRampToValueAtTime(tr.gain, end + 0.4);
      }
    }
    if (ident) {
      const src = this.ctx.createBufferSource();
      src.buffer = ident;
      const g = this.ctx.createGain();
      g.gain.value = identGain;
      src.connect(g).connect(this.identOut);
      src.start();
      src.onended = () => g.disconnect();
    }
  }

  /** The station's next track once one ends (call once a frame with the clock). */
  tick(clock: number): void {
    this.deck.tick();
    if (this.station < 0 || !this.deck.ended) return;
    const st = STATIONS[this.station]!;
    const pos = stationPosition(
      st.tracks.map((id) => this.length(id)),
      clock - stationEpoch(this.station),
    );
    // The clock and the file's real length may differ by a moment: go to the next one either way.
    const next = pos.track === this.track ? (this.track + 1) % st.tracks.length : pos.track;
    this.track = next;
    const tr = this.resolve(st.tracks[next]!);
    if (tr) this.deck.start({ ...tr, loop: false }, next === pos.track ? pos.offset : 0, 1, 0.05);
  }

  /** Out of the car: muffled at once, then fading away. */
  leave(): void {
    if (this.station < 0 || !this.deck.playing) {
      this.station = -1;
      return;
    }
    const t = this.ctx.currentTime;
    this.filter.frequency.cancelScheduledValues(t);
    this.filter.frequency.setValueAtTime(this.filter.frequency.value, t);
    this.filter.frequency.exponentialRampToValueAtTime(OUTSIDE_CUTOFF, t + 0.25);
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setValueAtTime(this.out.gain.value, t);
    this.out.gain.linearRampToValueAtTime(OUTSIDE_LEVEL, t + 0.25);
    this.out.gain.linearRampToValueAtTime(0, t + 0.25 + OUTSIDE_FADE);
    this.deck.stop(0.25 + OUTSIDE_FADE + 0.1);
    this.station = -1;
  }

  off(fade = 0.35): void {
    this.station = -1;
    this.deck.stop(fade);
  }

  suspend(hidden: boolean): void {
    if (this.deck.playing) this.deck.suspend(hidden);
  }

  dispose(): void {
    this.deck.dispose();
    this.identOut.disconnect();
    this.filter.disconnect();
    this.out.disconnect();
  }
}
