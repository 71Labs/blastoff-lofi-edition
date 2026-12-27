"use client";
/**
 * Wires the open world's soundscape to the page: attaches the shared engine (the open world has no
 * AudioDirector), follows the Sound, Music and Ambience settings, ducks while paused (a menu, the
 * beacon's dialog, the fall's card) and stops every voice when the view goes. Development builds
 * (or ?debug=1) put it on window.__owAudio for scripts.
 */
import { useEffect } from "react";
import { getAudioEngine } from "@/game/audio/engine";
import { useGameStore } from "@/game/session";
import type { OpenSoundscape } from "./soundscape";

declare global {
  interface Window {
    __owAudio?: OpenSoundscape;
  }
}

/** `ready`: the island has drawn. The browser's sound engine takes a moment to start, so it waits for that. */
export function useOpenAudio(audio: OpenSoundscape, ready: boolean, paused: boolean, expose: boolean): void {
  const sound = useGameStore((s) => s.settings.sound);
  const music = useGameStore((s) => s.settings.music);
  const ambience = useGameStore((s) => s.settings.ambience);
  useEffect(() => (ready ? getAudioEngine()?.attach() : undefined), [ready]);
  useEffect(() => getAudioEngine()?.setSfxEnabled(sound), [sound]);
  useEffect(() => getAudioEngine()?.setMusicEnabled(music), [music]);
  useEffect(() => getAudioEngine()?.setLevels({ ambience: ambience ?? 1 }), [ambience]);
  useEffect(() => {
    audio.setPaused(paused);
    getAudioEngine()?.setDucked(paused);
  }, [audio, paused]);
  useEffect(() => {
    audio.revive();
    if (expose) window.__owAudio = audio;
    return () => {
      audio.dispose();
      getAudioEngine()?.setDucked(false);
      if (window.__owAudio === audio) window.__owAudio = undefined;
    };
  }, [audio, expose]);
}
