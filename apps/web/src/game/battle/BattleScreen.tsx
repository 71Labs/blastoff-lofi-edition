"use client";

/**
 * The battle screen: runs the match session, shows the 3D scene full-bleed and the HUD
 * on top. While the scene loads, the loading screen covers both and the intro countdown
 * waits (see useMatchSession). If the scene fails, the battle stops behind a panel that
 * offers a retry.
 */
import { GameplaySurface } from "../ui/GameplaySurface";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { getActiveLoop, useGameStore, useMatchSession } from "../session";
import { enableGraphicsSafety } from "../session/graphics-budget";
import { ContextRecoveryBudget } from "./context-recovery";
import { BattleHud } from "../ui/BattleHud";
import { LoadingScreen } from "../ui/LoadingScreen";
import { reportLoad, resetLoad } from "../ui/load-progress";
import { preloadBattle } from "./preload";
import { SceneErrorBoundary, SceneFailurePanel, type SceneFailureKind } from "./SceneFailure";

const BattleScene = dynamic(() => import("./BattleScene"), { ssr: false, loading: () => null });

export function BattleScreen() {
  const setup = useGameStore((s) => s.battle);
  const quitBattle = useGameStore((s) => s.quitBattle);
  const [failure, setFailure] = useState<SceneFailureKind | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [restoring, setRestoring] = useState(false);
  const [recoveries] = useState(() => new ContextRecoveryBudget());
  const onContextLost = useCallback(() => { recoveries.lost(performance.now()); enableGraphicsSafety(); setRestoring(true); }, [recoveries]);
  const onDrawn = useCallback(() => { recoveries.drawn(performance.now()); setRestoring(false); }, [recoveries]);
  const onContextStalled = useCallback(() => {
    if (!recoveries.retry()) { setRestoring(false); setFailure("lost"); return; }
   
    enableGraphicsSafety();
    setRestoring(true);
    setAttempt(value => value + 1);
  }, [recoveries]);
  useMatchSession(setup);
  const loading = useGameStore((s) => Boolean(s.hud?.loading ?? true));
  useEffect(() => {
    reportLoad("battle", 0.08);
    return () => resetLoad("battle");
  }, []);

  // Fetch the rigs alongside the scene chunk rather than after it.
  useEffect(() => {
    if (setup) preloadBattle();
  }, [setup]);

  // A downward flick on a HUD control must not pull-to-refresh the battle away.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overscrollBehavior;
    root.style.overscrollBehavior = "none";
    return () => {
      root.style.overscrollBehavior = previous;
    };
  }, []);

  const onSceneError = useCallback((kind: SceneFailureKind) => setFailure(kind), []);

  // Blocked, not paused: the HUD's Resume (after Escape, P or a trip to the background)
  // must not run the battle behind the panel. Only the remounted scene lifts it, once it
  // draws. An effect, so it also reaches a loop created after a first-render failure.
  useEffect(() => {
    if (failure) getActiveLoop()?.setBlocked(true);
  }, [failure]);

  const retry = useCallback(async () => {
    if (failure === "chunk") {
      // A failed chunk import stays failed for this page load.
      window.location.reload();
      return;
    }
    if (failure === "lost" || failure === "webgl") {
      // Valid model downloads survive a GPU reset. Reuse them and reduce GPU load.
      enableGraphicsSafety();
      setRestoring(true);
    } else {
      try {
        const scene = await import("./BattleScene");
        scene.clearSceneAssets();
      } catch {
        // The remount below reports it again.
      }
    }
    recoveries.reset();
    // Still blocked: the battle waits for the new scene (the HUD says it's loading).
    setFailure(null);
    setAttempt((value) => value + 1);
  }, [failure, recoveries]);

  if (!setup) return null;
  return (
    <GameplaySurface className="relative h-dvh overflow-hidden overscroll-none bg-surface-scene">
      <section aria-label="Arena" data-graphics={failure ? "failed" : restoring ? "recovering" : "ready"} data-scene-attempt={attempt} className="absolute inset-0">
        {!failure ? <SceneErrorBoundary key={`${setup.id}-${attempt}`} onError={onSceneError}>
          <BattleScene setupId={setup.id} squads={setup.squads} onContextLost={onContextLost} onContextStalled={onContextStalled} onDrawn={onDrawn} />
        </SceneErrorBoundary> : null}
      </section>
      <BattleHud sceneFailed={failure !== null} />
      <LoadingScreen mode="battle" done={!loading || failure !== null || restoring} />
      {restoring && !failure ? <div role="status" className="pointer-events-none absolute inset-x-4 top-24 mx-auto max-w-sm border border-border-subtle bg-surface-panel p-4 text-center text-sm text-text-primary">Restoring the arena with lighter graphics…</div> : null}
      {failure ? <SceneFailurePanel kind={failure} onRetry={retry} onLeave={quitBattle} /> : null}
    </GameplaySurface>
  );
}
