/**
 * The story's client runtime (outside React): what OpenPlay, the crew (OpenCrew), the dialogue
 * sheet (OpenDialogue) and the HUD's story pieces share, on the play runtime as `story`.
 *
 * - Talking: a press (Interact, the jump or attack button, a pad's Cross or Square, a tap or a
 *   click on the view or the sheet) goes through `talkPress`: while the line is still typing
 *   it shows the whole line; otherwise it advances (or picks the highlighted choice) on the
 *   sim's next tick, held until the line has been up long enough for the sim to take it
 *   (DIALOGUE_RULES_V1.minTicks).
 * - The overlay: the crew's name tags and talk markers, the world marker and the compass are
 *   DOM nodes the HUD renders and OpenCrew moves every frame after the camera (no re-render).
 * - The ending: `endingAt` (performance.now() ms) while the chapter's closing shot plays.
 */
import { campaign } from "@lofi/game-core";
import type { OpenWalker } from "./walker";

export interface CrewDrawn {
  /** Draw calls the crew took last frame, and how many skinned bodies drew. */
  drawCalls: number;
  skinned: number;
}

export interface StoryRuntime {
  /** The sheet's line is still typing out (a press shows all of it); `finishLine` does that (the sheet sets it). */
  typing: boolean;
  finishLine: () => void;
  /** A press waiting for the line to be up long enough (the sim takes it once it is). */
  pending: boolean;
  /** The crew's tags by talk point (data-on, data-near for the name, data-new for the chevron), the world marker and the compass's strip. */
  tags: Map<number, HTMLElement>;
  marker: { current: HTMLElement | null };
  compass: { current: HTMLElement | null };
  /** The crew as drawn (OpenCrew). */
  crew: CrewDrawn;
  /** The chapter's closing shot began then (performance.now() ms), -1 none. */
  endingAt: number;
  /** Playing by touch (the HUD says): the world marker keeps clear of the stick and the buttons. */
  touch: boolean;
  /** The workbench's sheet is open: the camera turns to Lofi, his staff beside the sheet. */
  bench: boolean;
}

export function freshStoryRuntime(): StoryRuntime {
  return {
    typing: false,
    finishLine: () => undefined,
    pending: false,
    tags: new Map(),
    marker: { current: null },
    compass: { current: null },
    crew: { drawCalls: 0, skinned: 0 },
    endingAt: -1,
    touch: false,
    bench: false,
  };
}

/** A press in a conversation: the whole line if it's still typing, else on to the next (or the highlighted choice). */
export function talkPress(story: StoryRuntime, walker: OpenWalker): void {
  if (!walker.state.dialogue) return;
  if (story.typing) {
    story.finishLine();
    return;
  }
  story.pending = true;
  sendPending(story, walker);
}

/** Sends a waiting press once the sim will take it (the line up for minTicks). */
export function sendPending(story: StoryRuntime, walker: OpenWalker): void {
  const d = walker.state.dialogue;
  if (!d) {
    story.pending = false;
    return;
  }
  if (!story.pending || d.ticks < campaign.DIALOGUE_RULES_V1.minTicks) return;
  story.pending = false;
  walker.interact();
}

/** A choice clicked or tapped (its place among those offered): picked on the sim's next tick (shown whole first if it was typing). */
export function talkChoose(story: StoryRuntime, walker: OpenWalker, i: number): void {
  const d = walker.state.dialogue;
  if (!d || d.ticks < campaign.DIALOGUE_RULES_V1.minTicks) return;
  if (story.typing) story.finishLine();
  walker.choose(i);
}
