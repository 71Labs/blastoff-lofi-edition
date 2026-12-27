"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getActiveLoop, renderFrameRef, useBattleEvents, useGameStore } from "../../session";
import { button } from "../components/buttons";
import { PadGlyph, usePadHints } from "../components/PadGlyph";
import type { PadFamily } from "../../input";
import { cx } from "../cx";
import styles from "./feel.module.css";
import { MOVE_TIP_METRES, TIP_GAP_MS, TIPS, TIPS_START_MS, markTipsSeen, tipDone, tipsSeen, type PadText } from "./tips-model";
import type { InputMode } from "./use-manual";

/** How often the move tip checks how far you've gone, ms. */
const MOVE_CHECK_MS = 250;

type Phase = "waiting" | "showing" | "between" | "done";

/**
 * Short tips through your first battle: move, pick up, bank, fire,
 * abilities. One at a time, each gone as soon as you do it (or after a while); "Skip tips"
 * ends them. They run once per device (tips-model's localStorage flag, guarded). On a phone
 * the card hangs under the order chips, clear of both thumbs and the reticle; with mouse and
 * keys it sits under the score bar (the bottom edge is where "behind you" markers go). Only
 * the Skip button takes touches.
 */
export function FirstRunTips({ mode }: { mode: InputMode }) {
  const family = usePadHints();
  const battle = useGameStore((state) => state.battle);
  const status = useGameStore((state) => state.hud?.status ?? null);
  const [armed, setArmed] = useState(false);
  const [phase, setPhase] = useState<Phase>("waiting");
  const [index, setIndex] = useState(0);
  const tip = TIPS[Math.min(index, TIPS.length - 1)]!;
  // The listener and timers below read these between renders.
  const live = useRef({ phase, tip: tip.id, index });
  useEffect(() => {
    live.current = { phase, tip: tip.id, index };
  }, [phase, tip, index]);

  // Once per battle: on a device that hasn't had the tips.
  useEffect(() => {
    setArmed(Boolean(battle && !tipsSeen()));
    setPhase("waiting");
    setIndex(0);
  }, [battle]);

  const finish = useCallback(() => {
    live.current.phase = "done";
    markTipsSeen();
    setPhase("done");
  }, []);

  const advance = useCallback(() => {
    const { phase: current, index: at } = live.current;
    if (current !== "showing") return;
    if (at + 1 >= TIPS.length) {
      finish();
      return;
    }
    // Marked at once, so a second trigger in the same moment (the deed and the timeout) can't skip a tip.
    live.current.phase = "between";
    setPhase("between");
    window.setTimeout(() => {
      setIndex(at + 1);
      setPhase((now) => (now === "between" ? "showing" : now));
    }, TIP_GAP_MS);
  }, [finish]);

  // Start a beat after Go; stop with the battle (they count as seen once it's over).
  useEffect(() => {
    if (!armed || phase === "done") return undefined;
    if (status === "outro" || status === "done") {
      finish();
      return undefined;
    }
    if (status !== "live" || phase !== "waiting") return undefined;
    const timer = window.setTimeout(() => setPhase("showing"), TIPS_START_MS);
    return () => window.clearTimeout(timer);
  }, [armed, phase, status, finish]);

  // Each tip moves on by itself after a while.
  useEffect(() => {
    if (phase !== "showing") return undefined;
    const timer = window.setTimeout(advance, tip.timeoutMs);
    return () => window.clearTimeout(timer);
  }, [phase, tip, advance]);

  // The move tip: done once you're MOVE_TIP_METRES from where it appeared.
  useEffect(() => {
    if (phase !== "showing" || tip.id !== "move") return undefined;
    let start: { x: number; z: number } | null = null;
    const check = () => {
      const actor = renderFrameRef.current.actors.find((entry) => entry.controlled);
      if (!actor) return;
      if (!start) start = { x: actor.position.x, z: actor.position.z };
      else if (Math.hypot(actor.position.x - start.x, actor.position.z - start.z) >= MOVE_TIP_METRES) advance();
    };
    check();
    const timer = window.setInterval(check, MOVE_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [phase, tip, advance]);

  useBattleEvents((event) => {
    const now = live.current;
    if (now.phase !== "showing") return;
    const loop = getActiveLoop();
    if (loop && tipDone(now.tip, event, { team: loop.setup.playerTeam, slot: loop.controlledSlot })) advance();
  });

  if (!armed || phase !== "showing") return null;
  const touch = mode === "touch";
  const padTip = family && tip.pad ? tip.pad : null;

  return (
    <section
      key={tip.id}
      aria-label="Tips"
      className={cx(
        styles.tip,
        styles.tipAnim,
        // Concentric with the Skip button: its 12 px radius (14 px from 64rem) + the 8 px (6 px) inset.
        "pointer-events-none flex items-center gap-3 rounded-[20px] py-2 ps-3.5 pe-2 lg:rounded-[22px] [@media(orientation:landscape)_and_(max-height:26.25rem)]:rounded-[18px] [@media(orientation:landscape)_and_(max-height:26.25rem)]:py-1.5",
        touch
          ? "w-[min(19rem,100%)]"
          : // Over "Click to play" (z-10), so Skip tips takes the mouse while it's up.
            "absolute top-[calc(max(0.5rem,env(safe-area-inset-top))+6rem)] left-1/2 z-20 w-[min(24rem,calc(100%-2rem))] -translate-x-1/2",
      )}
    >
      <div role="status" className="grid min-w-0 flex-1 gap-1">
        <p className="sr-only">
          Tip {index + 1} of {TIPS.length}
        </p>
        {/* The progress dots go on a short landscape phone, so the card stays clear of the fire cluster. */}
        <span aria-hidden="true" className="flex items-center gap-1 [@media(orientation:landscape)_and_(max-height:26.25rem)]:hidden">
          {TIPS.map((entry, i) => (
            <span key={entry.id} className={styles.tipDot} data-state={i < index ? "done" : i === index ? "current" : "next"} />
          ))}
        </span>
        <p className="text-[0.9375rem] leading-5 font-bold text-pretty text-text-primary">
          {padTip && family ? <PadWords text={padTip.title} family={family} /> : touch ? tip.title.touch : tip.title.desktop}
        </p>
        <p className="text-[0.8125rem] leading-[1.125rem] font-medium text-pretty text-text-secondary">
          {padTip && family ? <PadWords text={padTip.line} family={family} /> : touch ? tip.line.touch : tip.line.desktop}
        </p>
      </div>
      <button type="button" onClick={finish} data-sfx="back" className={button("overlay", "compact", "pointer-events-auto shrink-0")}>
        Skip tips
      </button>
    </section>
  );
}

/** A tip's words with the pad's buttons drawn inline (each glyph named for a screen reader). */
function PadWords({ text, family }: { text: PadText; family: PadFamily }) {
  return (
    <>
      {text.map((part, i) => (typeof part === "string" ? part : <PadGlyph key={i} input={part.pad} family={family} className="mx-0.5 -mt-0.5 h-5" />))}
    </>
  );
}
