"use client";

/**
 * Game audio, mounted once by the shell outside the Canvas. Renders nothing.
 *
 * - Battle events (useBattleEvents) -> one-shots, via the pure rules in cues.ts: your shots
 *   (a confirm when one lands), abilities and pulses glancing off a shield among them.
 * - Dash, jump and the end of a flight (no MatchEvent for those) -> one-shots, read from the
 *   driven character's state once per sim tick while a battle is on screen.
 * - Screen + HUD status/phase -> the music track, crossfaded.
 * - Timer warnings from the HUD clock (10, then 5 to 1 seconds left).
 * - UI clicks: any button, link or [role=button] taps; a click that moves forward in the
 *   screen flow confirms and one that goes back to the menu sounds "back". Controls can
 *   override with data-sfx="tap|confirm|back|none" on themselves or an ancestor.
 * - Reads settings.sound and settings.music from the store (read-only).
 * - The AudioContext starts when this mounts, wherever the browser's autoplay rules allow;
 *   otherwise on the first user gesture (see engine.ts and AudioPrimer.tsx).
 *
 * Entry point: AudioDirector (no props). Also exports playCue for UI code
 * that wants an explicit sound.
 */
import { useEffect } from "react";
import type { ScreenId } from "../contracts";
import { getActiveLoop, useBattleEvents, useGameStore } from "../session";
import {
  CREW_SCREEN_SFX,
  FLY_FADE_SECONDS,
  createMotionSample,
  cuesForEvent,
  motionChanges,
  musicTrackFor,
  parseClickSfx,
  resolveClickCue,
  soundsToLoad,
  timerWarning,
  warningRate,
  type MotionChanges,
} from "./cues";
import { getAudioEngine } from "./engine";

export { playCue } from "./engine";

/** Elements whose clicks make a UI sound. */
const CONTROL_SELECTOR = [
  "button",
  "a[href]",
  "summary",
  "label",
  'input[type="checkbox"]',
  'input[type="radio"]',
  '[role="button"]',
  '[role="tab"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="option"]',
  '[role="menuitem"]',
  "[data-sfx]",
].join(", ");

export function AudioDirector(): null {
  const sound = useGameStore((s) => s.settings.sound);
  const music = useGameStore((s) => s.settings.music);
  const screen = useGameStore((s) => s.screen);
  const track = useGameStore((s) => musicTrackFor(s.screen, s.hud));
  const paused = useGameStore((s) => s.screen === "battle" && s.hud !== null && s.hud.paused);

  useEffect(() => getAudioEngine()?.attach(), []);
  useEffect(() => getAudioEngine()?.setSfxEnabled(sound), [sound]);
  useEffect(() => getAudioEngine()?.setMusicEnabled(music), [music]);
  useEffect(() => getAudioEngine()?.setMusic(track), [track]);
  useEffect(() => getAudioEngine()?.setDucked(paused), [paused]);
  useEffect(() => {
    if (screen !== "battle") getAudioEngine()?.prepareSfx(CREW_SCREEN_SFX);
  }, [screen]);

  useClickSounds();
  useTimerWarnings();
  useMotionSounds(screen);

  useBattleEvents((event) => {
    const engine = getAudioEngine();
    if (!engine) return;
    const load = soundsToLoad(event);
    if (load) {
      engine.prepareSfx(load.sfx);
      engine.prefetchMusic(load.music);
    }
    const playerTeam = useGameStore.getState().battle?.playerTeam ?? 0;
    for (const play of cuesForEvent(event, playerTeam)) engine.play(play.cue, play);
  });

  return null;
}

/** One delegated listener for every UI control, so screens need no audio wiring. */
function useClickSounds(): void {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const control = target?.closest(CONTROL_SELECTOR);
      if (!control || control.getAttribute("aria-disabled") === "true") return;
      const sfx = parseClickSfx(control.closest("[data-sfx]")?.getAttribute("data-sfx"));
      const from = useGameStore.getState().screen;
      // Runs after the app's own click handlers, so a screen change they make is audible
      // as confirm or back instead of a plain tap.
      window.setTimeout(() => {
        const cue = resolveClickCue(sfx, from, useGameStore.getState().screen);
        if (cue) getAudioEngine()?.play(cue);
      }, 0);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
}

/**
 * Dash, jump and the end of a flight raise no MatchEvent, so while a battle is on screen this
 * reads the driven character's state once per sim tick, from the
 * animation frame (the HUD's 10 Hz snapshot would land them up to 100 ms late). Two samples
 * swap roles each tick: nothing is allocated per frame.
 */
function useMotionSounds(screen: ScreenId): void {
  useEffect(() => {
    if (screen !== "battle") return;
    let prev = createMotionSample();
    let next = createMotionSample();
    const changes: MotionChanges = { dash: false, jump: false, flightEnded: false };
    let watched: ReturnType<typeof getActiveLoop> = null;
    let frame = 0;
    const read = () => {
      frame = requestAnimationFrame(read);
      const loop = getActiveLoop();
      if (loop !== watched) {
        watched = loop;
        prev.tick = -1;
      }
      if (!loop || loop.status !== "live" || loop.state.tick === prev.tick) return;
      const team = loop.setup.playerTeam;
      const body = loop.state.manual?.teams[team];
      if (!body) return;
      next.tick = loop.state.tick;
      next.slot = body.slot;
      next.dashCooldown = body.dashCooldown;
      next.airborne = body.airborne;
      next.vy = body.vy;
      next.flying = (loop.state.abilities?.teams[team]?.active.fly ?? 0) > 0;
      motionChanges(prev, next, changes);
      const engine = getAudioEngine();
      if (engine) {
        if (changes.dash) engine.play("move.dash");
        if (changes.jump) engine.play("move.jump");
        if (changes.flightEnded) engine.stopCue("ability.fly", FLY_FADE_SECONDS);
      }
      const done = prev;
      prev = next;
      next = done;
    };
    frame = requestAnimationFrame(read);
    return () => cancelAnimationFrame(frame);
  }, [screen]);
}

/** Ticks from the HUD clock without re-rendering: a store subscription, not a selector. */
function useTimerWarnings(): void {
  useEffect(
    () =>
      useGameStore.subscribe((state, prev) => {
        if (state.hud === prev.hud || state.screen !== "battle" || !state.hud) return;
        if (timerWarning(prev.hud, state.hud)) {
          const engine = getAudioEngine();
          // Ten seconds left: overtime may be next.
          if (state.hud.phase !== "overtime") engine?.prefetchMusic(["overtime"]);
          engine?.play("timer.warning", { rate: warningRate(state.hud.secondsLeft) });
        }
      }),
    [],
  );
}
