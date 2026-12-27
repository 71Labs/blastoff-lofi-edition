"use client";
/**
 * The dialogue sheet: a bottom sheet (story.module.css .sheet), not modal, across
 * the foot of the view while a conversation is open (game-core state.dialogue; the sim freezes
 * the world under it).
 *
 * - The speaker's portrait and name (Radio or Recording beside it for a call or Tashi's
 *   message), and the line typing out (story-view typedLength; all at once under reduced motion),
 *   with a soft blip every few characters at the speaker's pitch (the shared engine's ui.tap:
 *   no new sounds). The whole line is there for screen readers from the start.
 * - Choices as buttons, shown once the line has typed out (their room kept meanwhile); the
 *   highlighted one (what Interact or Cross picks: the sim's highlight, moved with W/S, the
 *   arrows, the stick or the d-pad) is white. A click or a tap picks one at once.
 * - Interact (E), Space, a pad's Cross or Square, a click or a tap on the sheet or the view:
 *   the whole line if it's still typing, then the next (story-runtime.ts talkPress). The hint
 *   at its foot says how for the input in use.
 * - `ending`: the chapter's closing shot plays a line of Tashi's message here, on its own (no
 *   presses).
 *
 * Its typed text is written straight into its node every frame (no re-render per character);
 * the sheet re-renders when the line, its choices or the highlight change.
 */
import { campaign } from "@lofi/game-core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { playCue } from "@/game/audio/engine";
import { isCharacterId } from "@/game/data/roster";
import { PadGlyph, usePadHints } from "@/game/ui/components/PadGlyph";
import { Portrait } from "@/game/ui/components/Portrait";
import { cx } from "@/game/ui/cx";
import manual from "@/game/ui/hud/manual.module.css";
import type { InputMode } from "@/game/ui/hud/use-manual";
import { follow } from "./hud-loop";
import { OPEN_INTERACT_KEYCAP, type PlayRuntime } from "./OpenPlay";
import { talkChoose, talkPress } from "./story-runtime";
import { BLIP_EVERY, blipRate, typedLength } from "./story-view";
import styles from "./story.module.css";

/** A line the sheet shows without the sim (the ending's). */
export interface ShownLine {
  key: string;
  speaker: string;
  name: string;
  characterId: string | null;
  text: string;
  via: campaign.LineVia | null;
}

interface SheetView extends ShownLine {
  choices: { text: string; index: number }[];
  choice: number;
}

const sameView = (a: SheetView | null, b: SheetView | null): boolean =>
  a === b || (a !== null && b !== null && a.key === b.key && a.choice === b.choice && a.choices.length === b.choices.length && a.text === b.text);

function viewOf(sc: campaign.StoryCtx | null, state: campaign.CampaignWorldState): SheetView | null {
  if (!sc) return null;
  const v = campaign.dialogueView(sc, state);
  if (!v) return null;
  return { key: v.line, speaker: v.speaker, name: v.name, characterId: v.characterId, text: v.text, via: v.via, choices: v.choices, choice: v.choice };
}

export function OpenDialogue({
  runtime,
  mode,
  reduced,
  ending,
  onTalking,
}: {
  runtime: PlayRuntime;
  mode: InputMode;
  reduced: boolean;
  ending: ShownLine | null;
  /** A conversation opened or ended. */
  onTalking: (talking: boolean) => void;
}) {
  const sc = useMemo(() => campaign.storyCtxOf(runtime.walker.chapter), [runtime]);
  const [live, setLive] = useState<SheetView | null>(() => viewOf(sc, runtime.walker.state));
  const typedRef = useRef<HTMLSpanElement>(null);
  const restRef = useRef<HTMLSpanElement>(null);
  const family = usePadHints();
  const view: SheetView | null = live ?? (ending ? { ...ending, choices: [], choice: 0 } : null);
  const talkingRef = useRef(false);
  /** The line has typed out (the answers show then: a first press only finishes the line). */
  const [typedOut, setTypedOut] = useState(false);
  const onTalkingRef = useRef(onTalking);
  onTalkingRef.current = onTalking;

  // The sim's conversation, followed every frame (a re-render on a new line, choices or highlight).
  useEffect(() => {
    const stop = follow(() => {
      const next = viewOf(sc, runtime.walker.state);
      setLive((old) => (sameView(old, next) ? old : next));
      const talking = next !== null;
      if (talking !== talkingRef.current) {
        talkingRef.current = talking;
        onTalkingRef.current(talking);
        if (talking) playCue("ui.tap", { volume: 0.5 });
      }
      return talking;
    });
    return () => {
      stop();
      runtime.story.typing = false;
    };
  }, [runtime, sc]);

  // The line typing out, straight into its nodes; a blip every few characters.
  const key = view?.key ?? "";
  const text = view?.text ?? "";
  const speaker = view?.speaker ?? "";
  const via = view?.via ?? null;
  // (A layout effect: the first characters are in before the sheet paints.)
  useLayoutEffect(() => {
    if (!key) {
      runtime.story.typing = false;
      return undefined;
    }
    const story = runtime.story;
    let start = performance.now();
    let shown = -1;
    let frame = 0;
    const rate = blipRate(speaker, via);
    const write = (n: number) => {
      if (typedRef.current) typedRef.current.textContent = text.slice(0, n);
      if (restRef.current) restRef.current.textContent = text.slice(n);
    };
    story.finishLine = () => {
      start = Number.NEGATIVE_INFINITY;
    };
    setTypedOut(false);
    const tick = () => {
      const n = typedLength(text, performance.now() - start, undefined, reduced);
      if (n !== shown) {
        // A blip for every few new characters that aren't spaces (not when skipping to the end).
        if (start !== Number.NEGATIVE_INFINITY && n > shown && Math.floor(n / BLIP_EVERY) > Math.floor(Math.max(0, shown) / BLIP_EVERY) && text[n - 1] !== " ") {
          playCue("ui.tap", { volume: 0.16, rate, jitter: 0.5, key: "dialogue-blip" });
        }
        shown = n;
        write(n);
      }
      story.typing = n < text.length;
      if (n < text.length) frame = requestAnimationFrame(tick);
      else setTypedOut(true);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      story.typing = false;
      story.finishLine = () => undefined;
    };
  }, [key, text, speaker, via, reduced, runtime]);

  if (!view) return null;
  const interactive = live !== null;
  const choosing = interactive && view.choices.length > 0;
  const touch = mode === "touch";
  return (
    <section
      aria-label={`${view.name} says`}
      data-motion={reduced ? "reduce" : "full"}
      className={styles.sheet}
      onClick={() => {
        if (interactive) talkPress(runtime.story, runtime.walker);
      }}
    >
      <div className={styles.sheetBody}>
        <SpeakerPortrait characterId={view.characterId} name={view.name} />
        <div className="grid min-w-0 content-start gap-1">
          <p className="m-0 flex items-baseline gap-2">
            <span className="lobby-label text-xl leading-none text-text-primary [@media(max-height:26rem)]:text-lg">{view.name}</span>
            {view.via ? <span className="eyebrow text-text-secondary">{view.via === "radio" ? "Radio" : "Recording"}</span> : null}
          </p>
          <p className={styles.line}>
            <span className="sr-only" aria-live="polite">
              {`${view.name}: ${view.text}`}
            </span>
            {/* Written by the typing effect (not React's children). */}
            <span aria-hidden="true">
              <span ref={typedRef} />
              <span ref={restRef} className={styles.untyped} />
            </span>
          </p>
        </div>
        {choosing ? (
          <ul className={styles.choices} aria-label="Your answer" data-typed={typedOut} inert={!typedOut}>
            {view.choices.map((c, k) => (
              <li key={c.index}>
                <button
                  type="button"
                  data-highlight={k === view.choice}
                  aria-current={k === view.choice ? "true" : undefined}
                  className={styles.choice}
                  onClick={(e) => {
                    e.stopPropagation();
                    playCue("ui.confirm", { volume: 0.5 });
                    talkChoose(runtime.story, runtime.walker, c.index);
                  }}
                >
                  <span aria-hidden="true" className={styles.choiceMark} />
                  {c.text}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {interactive ? <Hint choosing={choosing} touch={touch} family={family} /> : null}
      </div>
    </section>
  );
}

/** The speaker's portrait (the roster's), or their initial on yellow for a voice without one. */
function SpeakerPortrait({ characterId, name }: { characterId: string | null; name: string }) {
  if (characterId && isCharacterId(characterId)) return <Portrait id={characterId} sizes="144px" className={styles.portrait} />;
  return (
    <span aria-hidden="true" className={cx(styles.portrait, styles.portraitNone)}>
      {name.slice(0, 1)}
    </span>
  );
}

/** How to go on, for the input in use: a tap, Cross (and the d-pad to choose), or E (and W/S). */
function Hint({ choosing, touch, family }: { choosing: boolean; touch: boolean; family: ReturnType<typeof usePadHints> }) {
  let body;
  if (family) {
    body = (
      <>
        {choosing ? (
          <span className="inline-flex items-center gap-1.5">
            <PadGlyph input="dpad" family={family} aria-hidden className="h-5 text-text-primary" />
            Choose
          </span>
        ) : null}
        <span className="inline-flex items-center gap-1.5">
          <PadGlyph input="confirm" family={family} aria-hidden className="h-5 text-text-primary" />
          {choosing ? "Answer" : "Continue"}
        </span>
      </>
    );
  } else if (touch) {
    body = <span>{choosing ? "Tap an answer" : "Tap to continue"}</span>;
  } else {
    body = (
      <>
        {choosing ? (
          <span className="inline-flex items-center gap-1.5">
            <kbd className={cx(manual.keycap, "rounded-md px-1.5 py-px font-sans text-xs leading-4 font-bold text-text-primary")}>W/S</kbd>
            Choose
          </span>
        ) : null}
        <span className="inline-flex items-center gap-1.5">
          <kbd className={cx(manual.keycap, "rounded-md px-1.5 py-px font-sans text-xs leading-4 font-bold text-text-primary")}>{OPEN_INTERACT_KEYCAP}</kbd>
          {choosing ? "Answer" : "Continue"}
        </span>
      </>
    );
  }
  return <p className="col-span-full m-0 flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-sm font-semibold text-text-secondary [@media(max-height:26rem)]:-mt-1 [@media(max-height:26rem)]:text-xs">{body}</p>;
}
