"use client";

/** React bindings for the session runtime. */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { recordMatch } from "../account/account-store";
import { finishRanked } from "../account/ranked";
import type { BattleEvent, BattleSetup, QualityPreset, RenderFrame } from "../contracts";
import { MatchLoop } from "./match-loop";
import { QUALITY_PRESETS, RECOVERY_QUALITY, prefersReducedMotion, resolveQualityTier } from "./quality";
import {
  cancelSceneWait,
  emitBattleEvent,
  getActiveLoop,
  isSceneReady,
  renderFrameRef,
  setActiveLoop,
  subscribeBattleEvents,
  waitForScene,
} from "./runtime";
import { useGameStore } from "./store";
import { graphicsSafetyEnabled, subscribeGraphicsSafety } from "./graphics-budget";

/** The ref the scene reads inside useFrame: `const frame = ref.current`. Stable identity. */
export function useRenderFrameRef(): { readonly current: RenderFrame } {
  return renderFrameRef;
}

/**
 * Calls `listener` for every MatchEvent and loop signal while mounted. The latest
 * listener is always used, so inline arrow functions are fine.
 */
export function useBattleEvents(listener: (event: BattleEvent) => void): void {
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  useEffect(() => subscribeBattleEvents((event) => latest.current(event)), []);
}

function subscribeSystemMotion(onChange: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** The device's prefers-reduced-motion, live: it follows changes made while the game is open. */
function useSystemReducedMotion(): boolean {
  return useSyncExternalStore(subscribeSystemMotion, prefersReducedMotion, () => false);
}

/**
 * Whether motion should be reduced: the player's setting or the device's preference.
 * Read this, not settings.reducedMotion, anywhere motion is decided.
 */
export function useReducedMotion(): boolean {
  const setting = useGameStore((s) => s.settings.reducedMotion);
  const system = useSystemReducedMotion();
  return setting || system;
}

/** The resolved quality preset for the current setting ("auto" uses the device check). */
export function useQualityPreset(): QualityPreset {
  const tier = useGameStore((s) => resolveQualityTier(s.settings.quality, s.detectedQuality));
  const safe = useSyncExternalStore(subscribeGraphicsSafety, graphicsSafetyEnabled, () => false);
  return safe ? RECOVERY_QUALITY : QUALITY_PRESETS[tier];
}

/**
 * How long the intro waits for the 3D scene chunk to arrive and start loading. Once it
 * has, the scene keeps extending the wait while its downloads land (SCENE_STALL_MS).
 */
const SCENE_WAIT_MS = 30_000;

/**
 * With the scene loading, the intro starts anyway after this long without a finished
 * download, so a stalled one never blocks the battle.
 */
export const SCENE_STALL_MS = 8000;

/**
 * Runs one battle for the lifetime of the calling component: creates the MatchLoop,
 * makes it the active loop, drives it with requestAnimationFrame (so the clock and HUD
 * keep going even if WebGL fails), and tears it down on unmount or a new setup.
 *
 * The intro countdown is held until the scene calls markSceneReady(setup.id), or for at
 * most SCENE_WAIT_MS (the scene extends that while its downloads keep landing).
 */
export function useMatchSession(setup: BattleSetup | null): void {
  useEffect(() => {
    if (!setup) return;
    const store = useGameStore.getState();
    const holdIntro = !isSceneReady(setup.id);
    const loop = new MatchLoop({
      setup,
      holdIntro,
      sinks: {
        hud: (snapshot, events) => store.publishHud(snapshot, events),
        event: emitBattleEvent,
        finished: (result) => {
          // You can play any of the three, so what counts is your crew's.
          const knockouts = result.stats.filter((agent) => agent.team === result.playerTeam).reduce((sum, agent) => sum + agent.knockdowns, 0);
          recordMatch("battle", { place: result.playerWon ? 1 : 2, knockouts, seed: setup.seed });
          const [mine, rival] = setup.squads;
          finishRanked(setup.seed, { lineup: mine.lineup, strategy: mine.strategy, opponent: rival.id }, loop.inputs);
          useGameStore.getState().finishBattle(result);
        },
      },
    });
    setActiveLoop(loop);

    let handle = 0;
    const tick = () => {
      loop.advance(performance.now());
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    if (holdIntro) waitForScene(setup.id, SCENE_WAIT_MS);

    return () => {
      cancelSceneWait(setup.id);
      cancelAnimationFrame(handle);
      loop.dispose();
      if (getActiveLoop() === loop) setActiveLoop(null);
    };
  }, [setup]);
}
