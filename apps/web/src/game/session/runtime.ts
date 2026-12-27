/**
 * Module-level runtime shared by the scene, HUD and audio: the active match loop, the
 * render-frame ref the scene reads every frame, and the battle event bus.
 *
 * These live outside React on purpose: per-frame data must never go through React
 * state, and one battle runs at a time.
 */
import type { BattleEvent, RenderFrame } from "../contracts";
import type { MatchLoop } from "./match-loop";

export function createEmptyFrame(): RenderFrame {
  return {
    frameId: 0,
    status: "intro",
    time: 0,
    phase: "regulation",
    outcome: "pending",
    deposited: [0, 0],
    fuelToWin: 20,
    commands: [null, null],
    actors: [],
    fuel: [],
  };
}

const EMPTY_FRAME = createEmptyFrame();

/**
 * Read `renderFrameRef.current` inside useFrame on every frame. The object it points to
 * is replaced when a battle starts or ends, so don't cache it across frames.
 */
export const renderFrameRef: { current: RenderFrame } = { current: EMPTY_FRAME };

let activeLoop: MatchLoop | null = null;

export function getActiveLoop(): MatchLoop | null {
  return activeLoop;
}

export function setActiveLoop(loop: MatchLoop | null): void {
  activeLoop = loop;
  renderFrameRef.current = loop ? loop.frame : EMPTY_FRAME;
}

let sceneReadyFor: number | null = null;

/**
 * The 3D scene for battle `setupId` has loaded (or failed, or took too long): release the
 * intro hold. Either order works: the scene can finish before the loop exists.
 */
export function markSceneReady(setupId: number): void {
  sceneReadyFor = setupId;
  if (sceneWait?.setupId === setupId) cancelSceneWait(setupId);
  if (activeLoop?.setup.id === setupId) activeLoop.setHeld(false);
}

/**
 * The 3D scene for battle `setupId` is drawing frames: release the intro hold and lift a
 * block set after a failure or a lost context (MatchLoop.setBlocked). Only the scene
 * calls this. The failsafe timer and the error paths call markSceneReady, which never
 * lifts a block, so a failed scene stays stopped behind its panel.
 */
export function markSceneDrawn(setupId: number): void {
  markSceneReady(setupId);
  if (activeLoop?.setup.id === setupId) activeLoop.setBlocked(false);
}

export function isSceneReady(setupId: number): boolean {
  return sceneReadyFor === setupId;
}

let sceneWait: { setupId: number; timer: ReturnType<typeof setTimeout> } | null = null;

/**
 * The intro for battle `setupId` waits at most `ms` more for its scene, then starts anyway
 * (markSceneReady). Replaces any earlier wait.
 */
export function waitForScene(setupId: number, ms: number): void {
  cancelSceneWait();
  const timer = setTimeout(() => {
    sceneWait = null;
    markSceneReady(setupId);
  }, ms);
  sceneWait = { setupId, timer };
}

/**
 * The scene for battle `setupId` is still downloading and a file just landed: restart its
 * wait at `ms`, so a slow connection that keeps delivering holds the countdown until the
 * rigs are in, and only a stall releases it. Does nothing once the intro is released.
 */
export function extendSceneWait(setupId: number, ms: number): void {
  if (sceneWait?.setupId === setupId) waitForScene(setupId, ms);
}

/** Stops the wait (for battle `setupId` only, when given) without releasing the intro. */
export function cancelSceneWait(setupId?: number): void {
  if (!sceneWait || (setupId !== undefined && sceneWait.setupId !== setupId)) return;
  clearTimeout(sceneWait.timer);
  sceneWait = null;
}

type Listener = (event: BattleEvent) => void;
const listeners = new Set<Listener>();

/** Subscribe to MatchEvents and loop signals as they happen. Returns an unsubscribe function. */
export function subscribeBattleEvents(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Delivers synchronously, inside the loop's step. Listeners must be quick and must not throw. */
export function emitBattleEvent(event: BattleEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (error) {
      console.error("Battle event listener failed", error);
    }
  }
}
