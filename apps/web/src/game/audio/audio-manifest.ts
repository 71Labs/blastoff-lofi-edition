/**
 * Runtime table of the audio files in apps/web/public/audio: lengths, loop points and sizes
 * as measured from the files.
 */
import type { MusicTrack } from "../contracts";
import type { MusicAsset, SfxAsset, SfxCue } from "./types";

export const SFX_ASSETS: Record<SfxCue, SfxAsset> = {
  "ui.tap": { base: "/audio/sfx/ui-tap", duration: 0.515 },
  "ui.confirm": { base: "/audio/sfx/ui-confirm", duration: 0.928 },
  "ui.back": { base: "/audio/sfx/ui-back", duration: 0.765 },
  "battle.countdown": { base: "/audio/sfx/battle-countdown", duration: 0.398 },
  "battle.go": { base: "/audio/sfx/battle-go", duration: 1.88 },
  "fuel.spawn": { base: "/audio/sfx/fuel-spawn", duration: 0.92 },
  "fuel.pickup": { base: "/audio/sfx/fuel-pickup", duration: 0.718 },
  "fuel.drop": { base: "/audio/sfx/fuel-drop", duration: 0.615 },
  "fuel.deposit": { base: "/audio/sfx/fuel-deposit", duration: 1.29 },
  "agent.hit": { base: "/audio/sfx/agent-hit", duration: 0.53 },
  "agent.knockdown": { base: "/audio/sfx/agent-knockdown", duration: 1.43 },
  "command.rush": { base: "/audio/sfx/command-rush", duration: 1.518 },
  "command.regroup": { base: "/audio/sfx/command-regroup", duration: 1.63 },
  "command.defend": { base: "/audio/sfx/command-defend", duration: 1.267 },
  "battle.overtime": { base: "/audio/sfx/battle-overtime", duration: 2.817 },
  "timer.warning": { base: "/audio/sfx/timer-warning", duration: 0.23 },
  "battle.win": { base: "/audio/sfx/battle-win", duration: 7.51 },
  "battle.lose": { base: "/audio/sfx/battle-lose", duration: 4.98 },
  "battle.draw": { base: "/audio/sfx/battle-draw", duration: 5.13 },
  "rocket.launch": { base: "/audio/sfx/rocket-launch", duration: 4.47 },
  "shot.fire": { base: "/audio/sfx/shot-fire", duration: 0.447 },
  "shot.confirm": { base: "/audio/sfx/shot-confirm", duration: 0.4 },
  "shot.deflect": { base: "/audio/sfx/shot-deflect", duration: 0.45 },
  "move.dash": { base: "/audio/sfx/move-dash", duration: 0.36 },
  "move.jump": { base: "/audio/sfx/move-jump", duration: 0.34 },
  "ability.fly": { base: "/audio/sfx/ability-fly", duration: 2.65 },
  "ability.magnet": { base: "/audio/sfx/ability-magnet", duration: 1.12 },
  "ability.freeze": { base: "/audio/sfx/ability-freeze", duration: 0.95 },
};

export const MUSIC_ASSETS: Record<MusicTrack, MusicAsset> = {
  menu: { base: "/audio/music/menu", duration: 18.99983, loopStart: 0.5, loopEnd: 18.49983 },
  battle: { base: "/audio/music/battle", duration: 33.0011, loopStart: 0.5, loopEnd: 32.5011 },
  overtime: { base: "/audio/music/overtime", duration: 20.22719, loopStart: 0.5, loopEnd: 19.72719 },
  results: { base: "/audio/music/results", duration: 17.02627, loopStart: 0.5, loopEnd: 16.52627 },
  "campaign-explore": { base: "/audio/music/guardians-explore", duration: 51.5, loopStart: 0.5, loopEnd: 51 },
  "campaign-boss": { base: "/audio/music/guardians-boss", duration: 79.5, loopStart: 0.5, loopEnd: 79 },
};
