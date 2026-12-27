"use client";

/**
 * The battle's HUD over the canvas: score bar and rival strip on top, a reticle with the pulse's
 * recharge ring and hit markers, your character (tap a teammate to switch), your abilities and
 * the order chips. Desktop: your character bottom-left, the rest bottom-right, "Click to play"
 * while the pointer isn't locked and a key legend that fades. Phones: your character and the
 * orders up top, the twin-stick overlay below, and a rotate prompt in portrait.
 *
 * The root is pointer-events-none; only real controls opt back in. The keys are the controller's
 * (game/input) except Escape and P, which pause. Back (Android's gesture, or the browser's) and
 * releasing the pointer lock pause too, rather than leaving the game.
 *
 * Game feel (hud/feel-model.ts): haptics, callouts by the reticle, and screen-edge markers to
 * your pad and to loose fuel, which the scene's FeelLayer projects.
 *
 * BattleScreen sets `sceneFailed` while its scene-failure panel is up: nothing pauses behind it.
 */
import type { CommandKind } from "@lofi/game-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { onPadChange, onPadMenu, playRumble, releasePointerLock, stopRumble, useInputDevice, usePadGameplay } from "../input";
import { getActiveLoop, useBattleEvents, useGameStore } from "../session";
import { IconButton } from "./components/Button";
import { Glyph } from "./components/Icon";
import { cx } from "./cx";
import styles from "./ui.module.css";
import { Callouts } from "./hud/Callouts";
import { EdgeMarkers } from "./hud/EdgeMarkers";
import { hapticFor, rumbleFor, type HapticPattern } from "./hud/feel-model";
import { CenterBanner, FeedToasts } from "./hud/Feed";
import { FirstRunTips } from "./hud/FirstRunTips";
import { showClickToPlay } from "./hud/manual-model";
import { AbilityBar } from "./hud/AbilityBar";
import { ManualPanel, OrderChips } from "./hud/ManualPanel";
import { PauseDialog } from "./hud/PauseDialog";
import { ClickToPlay, KeyLegend, RotatePrompt } from "./hud/PlayPrompts";
import { Reticle } from "./hud/Reticle";
import { RivalStrip, Scoreboard } from "./hud/Scoreboard";
import { TouchControls } from "./hud/TouchControls";
import { useInputMode, usePointerLocked } from "./hud/use-manual";
import { useMotionAttr } from "./use-motion";

const HAPTIC_MS = 18;

function vibrate(pattern: HapticPattern): void {
  if (!useGameStore.getState().settings.haptics) return;
  if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(typeof pattern === "number" ? pattern : [...pattern]);
}

/**
 * The history entry the battle holds, so Back lands on the page again (and pauses) instead
 * of leaving it. Marked per page load: an entry left over from before a reload isn't ours.
 */
const BATTLE_ENTRY = { lofiBattle: `${Date.now()}` };
/** Mounted HUDs (StrictMode mounts twice): the entry goes only once none is left. */
let battleEntryHolders = 0;

function isBattleEntry(state: unknown): boolean {
  return (state as { lofiBattle?: unknown } | null)?.lofiBattle === BATTLE_ENTRY.lofiBattle;
}

export function BattleHud({ sceneFailed = false }: { sceneFailed?: boolean }) {
  const motion = useMotionAttr();
  const hasHud = useGameStore((state) => state.hud !== null);
  const running = useGameStore((state) => state.hud?.status === "intro" || state.hud?.status === "live");
  // Behind the scene-failure panel only its Try again and Return to menu lead on.
  const canPause = running && !sceneFailed;
  const sceneFailedRef = useRef(sceneFailed);
  const setPaused = useGameStore((state) => state.setPaused);
  const quitBattle = useGameStore((state) => state.quitBattle);
  const sendCommand = useGameStore((state) => state.sendCommand);
  const [pauseOpen, setPauseOpen] = useState(false);
  // Mirrors pauseOpen for the window listeners, which outlive a single render.
  const pauseOpenRef = useRef(false);

  const status = useGameStore((state) => state.hud?.status ?? null);
  const loading = useGameStore((state) => Boolean(state.hud?.loading));
  const inputMode = useInputMode();
  // Playing with a pad, there's no mouse to lock: no "Click to play".
  const padPlaying = useInputDevice().device === "gamepad";
  const locked = usePointerLocked();
  const touch = inputMode === "touch";
  // The pad drives your character from the countdown on; the menus (PadMenuNavigator) get it
  // back for the pause menu and the results.
  usePadGameplay((status === "intro" || status === "live") && !pauseOpen && !sceneFailed);

  const openPause = useCallback(() => {
    if (pauseOpenRef.current) return;
    pauseOpenRef.current = true;
    stopRumble();
    // The menu needs the cursor back from the pointer lock.
    releasePointerLock();
    setPaused(true);
    setPauseOpen(true);
  }, [setPaused]);

  const resume = useCallback(() => {
    pauseOpenRef.current = false;
    setPauseOpen(false);
    setPaused(false);
  }, [setPaused]);

  const forfeit = useCallback(() => {
    pauseOpenRef.current = false;
    setPauseOpen(false);
    quitBattle();
  }, [quitBattle]);

  useEffect(() => {
    sceneFailedRef.current = sceneFailed;
  }, [sceneFailed]);

  /** Read at event time: the listeners below outlive a single render. */
  const pausableNow = useCallback(() => {
    const status = useGameStore.getState().hud?.status;
    return !sceneFailedRef.current && (status === "intro" || status === "live");
  }, []);

  const issueCommand = useCallback(
    (kind: CommandKind) => {
      if (sendCommand(kind)) vibrate(HAPTIC_MS);
    },
    [sendCommand],
  );

  // Haptics (hud/feel-model.ts): your pickups and deposits, your shots landing (a double tap),
  // your abilities, taking a hit or a knockdown, and the launch. A pad rumbles with the same
  // events (rumbleFor; the "Controller vibration" setting).
  useBattleEvents((event) => {
    const loop = getActiveLoop();
    if (!loop) return;
    const ctx = { playerTeam: loop.setup.playerTeam, controlledSlot: loop.controlledSlot };
    const pattern = hapticFor(event, ctx);
    if (pattern !== null) vibrate(pattern);
    const rumble = rumbleFor(event, ctx);
    if (rumble) playRumble(rumble.preset, rumble.amount);
  });

  // Keyboard shortcuts, and auto-pause when the tab or app goes to the background.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      if (pauseOpenRef.current || document.querySelector("dialog[open]")) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, select, textarea, [contenteditable='true']")) return;
      if (event.key === "Escape" || event.key === "p" || event.key === "P") {
        if (pausableNow()) {
          event.preventDefault();
          openPause();
        }
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden" && pausableNow()) openPause();
    };
    // Escape releases the pointer lock (the browser swallows the key), which pauses.
    let locked = false;
    const onLockChange = () => {
      const now = document.pointerLockElement !== null;
      if (locked && !now && pausableNow()) openPause();
      locked = now;
    };
    // A pad: Options (or the touchpad: there's no map here) pauses as Escape does; the pad being
    // played disconnecting pauses too.
    const offMenu = onPadMenu(() => {
      if (pauseOpenRef.current || document.querySelector("dialog[open]")) return;
      if (pausableNow()) openPause();
    });
    const offPads = onPadChange((change) => {
      if (change.type === "disconnected" && change.wasActive && !pauseOpenRef.current && pausableNow()) openPause();
    });
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("pointerlockchange", onLockChange);
    return () => {
      offMenu();
      offPads();
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("pointerlockchange", onLockChange);
    };
  }, [openPause, pausableNow]);

  // Back (Android's gesture closes an installed app outright) pauses instead of leaving: the
  // battle holds one history entry, and Back lands on the page again. Leaving is Forfeit.
  useEffect(() => {
    battleEntryHolders += 1;
    if (!isBattleEntry(history.state)) history.pushState({ ...BATTLE_ENTRY }, "");
    const onPopState = (event: PopStateEvent) => {
      if (isBattleEntry(event.state)) return;
      history.pushState({ ...BATTLE_ENTRY }, "");
      if (pausableNow()) openPause();
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      battleEntryHolders -= 1;
      // Deferred, so StrictMode's remount keeps the entry instead of popping and re-pushing it.
      window.setTimeout(() => {
        if (battleEntryHolders === 0 && isBattleEntry(history.state)) history.back();
      }, 0);
    };
  }, [openPause, pausableNow]);

  // Leaving the battle (the results, a forfeit) stops the pad's rumble.
  useEffect(() => () => stopRumble(), []);

  // If the battle ends (or the scene fails) while the pause menu is open, close it.
  useEffect(() => {
    if (!canPause && pauseOpenRef.current) resume();
  }, [canPause, resume]);

  if (!hasHud) return null;

  return (
    <div
      data-motion={motion}
      // A thumb held on a command must not open a context menu or callout.
      onContextMenu={(event) => event.preventDefault()}
      className={cx("pointer-events-none absolute inset-0 isolate flex flex-col text-text-primary select-none [-webkit-touch-callout:none]")}
    >
      {/* First in paint order: the panels, cards and controls all draw over the markers. */}
      <EdgeMarkers />
      <header
        className={cx(
          styles.hudHeader,
          "ps-[max(0.75rem,env(safe-area-inset-left))] pe-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.5rem,env(safe-area-inset-top))]",
        )}
      >
        <div className={cx(styles.hudScore, "mx-auto w-full max-w-xl min-w-0")}>
          <Scoreboard />
        </div>
        <IconButton
          label="Pause battle"
          variant="overlay"
          onClick={openPause}
          aria-keyshortcuts="Escape P"
          disabled={!canPause}
          // Over "Click to play" (z-10) and the rotate prompt (z-20): the menu is always one press away.
          className={cx(styles.hudPause, "pointer-events-auto relative z-30 justify-self-start disabled:invisible")}
        >
          <Glyph name="pause" />
        </IconButton>
        <div className={cx(styles.hudRival, "min-w-0")}>
          <RivalStrip />
        </div>
      </header>

      <div className="relative min-h-0 flex-1 ps-[max(0.75rem,env(safe-area-inset-left))] pe-[max(0.75rem,env(safe-area-inset-right))] pt-2">
        {touch ? (
          // Phones: your character and the orders up top, out of both thumbs' way. The first
          // battle's tips hang under the orders, above the fire cluster.
          <div className="flex items-start justify-between gap-3">
            <div className="grid min-w-0 justify-items-start gap-2">
              <ManualPanel mode={inputMode} />
              <FeedToasts />
            </div>
            <div className="grid justify-items-end gap-2">
              <OrderChips mode={inputMode} onCommand={issueCommand} />
              <FirstRunTips mode={inputMode} />
            </div>
          </div>
        ) : (
          <FeedToasts />
        )}
        <CenterBanner />
      </div>

      {touch ? null : (
        // Over "Click to play" (z-10), so the mates, abilities and orders take the mouse while it's up.
        <footer className="relative z-20 flex items-end justify-between gap-4 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pb-[max(1rem,env(safe-area-inset-bottom))]">
          <ManualPanel mode={inputMode} />
          <div className="flex items-end gap-4">
            <AbilityBar mode={inputMode} />
            <OrderChips mode={inputMode} onCommand={issueCommand} />
          </div>
        </footer>
      )}

      <Callouts />
      <Reticle />
      {touch ? <TouchControls /> : null}
      {touch ? <AbilityBar mode={inputMode} /> : null}
      {touch ? null : <KeyLegend locked={locked || (padPlaying && status === "live")} />}
      {touch ? null : <FirstRunTips mode={inputMode} />}
      {showClickToPlay({ desktop: !touch && !padPlaying, status, loading, locked, menuOpen: pauseOpen, sceneFailed }) ? <ClickToPlay /> : null}
      <RotatePrompt />

      <PauseDialog open={pauseOpen} onResume={resume} onForfeit={forfeit} />
    </div>
  );
}
