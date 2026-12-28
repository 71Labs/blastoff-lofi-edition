"use client";

/**
 * The royale's sound, through the game's shared audio engine (game/audio/engine.ts: the same
 * one-shots as the 3v3 battles, its voice caps and throttles). Renders nothing. The route has
 * no AudioDirector (that's the /play shell's), so this does its share here:
 *
 * - attaches the engine (music starts at once where the browser allows it, otherwise on the
 *   first tap or key) and follows the player's Sound
 *   and Music settings from the store;
 * - match events → one-shots (royale-sounds.ts): hits, pickups, abilities, knockouts,
 *   landings, the cars (getting in and out, rams, crashes, wrecks) and the storm starting to
 *   close; and the guns (gun-sounds.ts, synthesised: every shot by its class, reloads, bolts,
 *   pumps, draws, dry clicks and the headshot ding);
 * - from the HUD snapshot: the drop's whoosh as you leave the rocket, the storm's last three
 *   seconds of warning, a low beep as you step out into the storm, and the end sting;
 * - the battle music while the match is live (ducked while paused), none on the rocket or
 *   after the end;
 * - and a pad's rumble from the same events (royale-rumble.ts: your hits, hits on you, rams,
 *   crashes, wrecks near you, your landing, your knockout, pickups; game/input/haptics.ts).
 */
import { useEffect, useRef } from "react";
import type { CuePlay } from "../../audio/cues";
import { getAudioEngine } from "../../audio/engine";
import { useGameStore } from "../../session";
import type { RoyaleLoop } from "../session/royale-loop";
import type { RoyaleHudSnapshot } from "../session/royale-logic";
import { playRumble } from "../../input";
import { WIND_STEP_MS, gunCues, playGunCue, playWind } from "./gun-sounds";
import { royaleRumble } from "./royale-rumble";
import { DROP_WHOOSH, STORM_ENTER, endSting, royaleCues, stormWarning, type SoundContext } from "./royale-sounds";

function play(cue: CuePlay): void {
  getAudioEngine()?.play(cue.cue, cue);
}

export function RoyaleAudio({ loop, hud }: { loop: RoyaleLoop; hud: RoyaleHudSnapshot }) {
  const sound = useGameStore((s) => s.settings.sound);
  const music = useGameStore((s) => s.settings.music);

  useEffect(() => getAudioEngine()?.attach(), []);
  useEffect(() => getAudioEngine()?.setSfxEnabled(sound), [sound]);
  useEffect(() => getAudioEngine()?.setMusicEnabled(music), [music]);

  // Match events → one-shots.
  useEffect(() => {
    const ctx: SoundContext = {
      you: loop.playerIndex,
      distance(index) {
        const me = loop.player;
        const other = loop.state.bodies[index];
        return other ? Math.hypot(other.x - me.x, other.z - me.z) * 0.001 : Number.POSITIVE_INFINITY;
      },
      carDistance(vehicle) {
        const me = loop.player;
        const car = loop.state.vehicles[vehicle];
        return car ? Math.hypot(car.x - me.x, car.z - me.z) * 0.001 : Number.POSITIVE_INFINITY;
      },
      pointDistance(x, z) {
        const me = loop.player;
        return Math.hypot(x - me.x, z - me.z) * 0.001;
      },
      driverOf(vehicle) {
        return loop.vehicleDriver[vehicle] ?? -1;
      },
    };
    return loop.onEvent((event) => {
      for (const cue of royaleCues(event, ctx)) play(cue);
      for (const cue of gunCues(event, ctx)) playGunCue(cue);
      const rumble = royaleRumble(event, ctx);
      if (rumble) playRumble(rumble.preset, rumble.amount);
    });
  }, [loop]);

  // The wind as you fall from the rocket.
  const falling = hud.status === "live" && hud.stage === "glide" && !hud.paused;
  useEffect(() => {
    if (!falling) return;
    const blow = () => playWind(Math.min(1, Math.max(0, -loop.player.vy) / 367));
    blow();
    const timer = window.setInterval(blow, WIND_STEP_MS);
    return () => window.clearInterval(timer);
  }, [falling, loop]);

  // The battle music while live; ducked while paused.
  const live = hud.status === "live" && hud.stage !== "out";
  useEffect(() => {
    getAudioEngine()?.setMusic(live ? "battle" : null);
  }, [live]);
  useEffect(() => getAudioEngine()?.setDucked(hud.paused), [hud.paused]);
  useEffect(() => () => getAudioEngine()?.setMusic(null), []);

  // Transitions in the snapshot: the drop, the storm's countdown, stepping out, the end.
  const prev = useRef<RoyaleHudSnapshot | null>(null);
  useEffect(() => {
    const before = prev.current;
    prev.current = hud;
    if (!before || before === hud) return;
    if (before.status === "ready" && hud.status === "live") for (const cue of DROP_WHOOSH) play(cue);
    if (hud.status === "live" && !hud.paused && stormWarning(before.storm, hud.storm)) play({ cue: "timer.warning", volume: 0.9, rate: 1, delay: 0, key: "timer.warning" });
    if (hud.status === "live" && hud.outside && !before.outside) play(STORM_ENTER);
    const ended = (hud.stage === "out" && before.stage !== "out") || (hud.status === "over" && before.status !== "over" && hud.won);
    if (ended) play(endSting(hud.won));
  }, [hud]);

  // A new match: start from its snapshot.
  useEffect(() => {
    prev.current = null;
  }, [loop]);

  return null;
}
