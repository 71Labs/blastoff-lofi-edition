/** Plays a match again off the page's own thread: a long Royale takes a while. */
import type { RankedMode } from "../ranked/play-again";
import { replayBundle, type Bundle } from "./verify";

addEventListener("message", ({ data }: MessageEvent<{ mode: RankedMode; seed: number; bundle: Bundle }>) => {
  try {
    postMessage(replayBundle(data.mode, data.seed, data.bundle));
  } catch {
    postMessage(null);
  }
});
