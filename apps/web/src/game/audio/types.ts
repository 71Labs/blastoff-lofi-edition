/**
 * Audio asset shapes; audio-manifest.ts fills these in.
 */
import type { AudioCue } from "../contracts";

/**
 * The shooter's own sounds: firing, the hit confirm, a pulse glancing off a
 * shield, dash, jump and the three abilities. Kept here rather than in contracts.ts's
 * AudioCue because only the audio layer plays them (cues.ts and the motion watcher).
 */
export type FeelCue =
  | "shot.fire"
  | "shot.confirm"
  | "shot.deflect"
  | "move.dash"
  | "move.jump"
  | "ability.fly"
  | "ability.magnet"
  | "ability.freeze";

/** Every one-shot the engine can play. */
export type SfxCue = AudioCue | FeelCue;

export interface SfxAsset {
  /** URL without the extension, e.g. "/audio/sfx/ui-tap". The file is that plus ".m4a". */
  base: string;
  /** Seconds, after trimming. */
  duration: number;
}

export interface MusicAsset {
  base: string;
  /** Seconds, the whole file: pre-roll + loop + post-roll. */
  duration: number;
  /**
   * The loop body is [loopStart, loopEnd). The file carries a copy of the loop's tail before
   * loopStart and of its head after loopEnd, so a decoder that adds or drops a few ms of
   * padding at the start still loops seamlessly.
   */
  loopStart: number;
  loopEnd: number;
}
