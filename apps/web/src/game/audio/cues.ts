/**
 * Pure audio rules: the mix table, which cue a battle event or a click plays, which music
 * track a screen wants, timer warnings and cue throttling. No Web Audio and no runtime
 * imports (types only), so cues.test.mjs can run this file under vitest.
 */
import type { AudioCue, BattleEvent, HudSnapshot, MusicTrack, ScreenId, TeamId } from "../contracts";
import type { SfxCue } from "./types";

/* ------------------------------------------------------------------ mix table */

export interface CueMix {
  /** Base level, 0..1, multiplied by the per-play volume. The files are peak-normalised. */
  gain: number;
  /** Random pitch spread per play, in semitones (plus or minus), so repeats don't sound robotic. */
  jitter: number;
  /** Plays of the same throttle key closer together than this are dropped. */
  minIntervalMs: number;
  /** Voices of this cue that may ring at once; the oldest is cut when exceeded. */
  maxVoices: number;
}

export const CUE_MIX: Record<SfxCue, CueMix> = {
  "ui.tap": { gain: 0.45, jitter: 0.4, minIntervalMs: 40, maxVoices: 2 },
  "ui.confirm": { gain: 0.55, jitter: 0, minIntervalMs: 80, maxVoices: 1 },
  "ui.back": { gain: 0.5, jitter: 0, minIntervalMs: 80, maxVoices: 1 },
  "battle.countdown": { gain: 0.75, jitter: 0, minIntervalMs: 300, maxVoices: 1 },
  "battle.go": { gain: 0.85, jitter: 0, minIntervalMs: 500, maxVoices: 1 },
  "fuel.spawn": { gain: 0.35, jitter: 1, minIntervalMs: 150, maxVoices: 2 },
  "fuel.pickup": { gain: 0.55, jitter: 0.3, minIntervalMs: 70, maxVoices: 3 },
  "fuel.drop": { gain: 0.75, jitter: 0.6, minIntervalMs: 100, maxVoices: 2 },
  "fuel.deposit": { gain: 0.8, jitter: 0, minIntervalMs: 90, maxVoices: 3 },
  "agent.hit": { gain: 0.7, jitter: 0.8, minIntervalMs: 80, maxVoices: 3 },
  "agent.knockdown": { gain: 0.75, jitter: 0.4, minIntervalMs: 150, maxVoices: 2 },
  "command.rush": { gain: 0.75, jitter: 0, minIntervalMs: 250, maxVoices: 1 },
  "command.regroup": { gain: 0.75, jitter: 0, minIntervalMs: 250, maxVoices: 1 },
  "command.defend": { gain: 0.75, jitter: 0, minIntervalMs: 250, maxVoices: 1 },
  "battle.overtime": { gain: 0.85, jitter: 0, minIntervalMs: 1000, maxVoices: 1 },
  "timer.warning": { gain: 0.5, jitter: 0, minIntervalMs: 400, maxVoices: 1 },
  "battle.win": { gain: 0.85, jitter: 0, minIntervalMs: 1000, maxVoices: 1 },
  "battle.lose": { gain: 0.85, jitter: 0, minIntervalMs: 1000, maxVoices: 1 },
  "battle.draw": { gain: 0.85, jitter: 0, minIntervalMs: 1000, maxVoices: 1 },
  "rocket.launch": { gain: 0.8, jitter: 0, minIntervalMs: 1000, maxVoices: 1 },
  // The shooter. Firing repeats on every recharge, so it sits under the
  // impacts; the confirm is the brightest part of a hit, so you hear your shot land.
  "shot.fire": { gain: 0.5, jitter: 0.5, minIntervalMs: 60, maxVoices: 2 },
  "shot.confirm": { gain: 0.6, jitter: 0.2, minIntervalMs: 60, maxVoices: 2 },
  "shot.deflect": { gain: 0.6, jitter: 0.6, minIntervalMs: 80, maxVoices: 2 },
  "move.dash": { gain: 0.5, jitter: 0.6, minIntervalMs: 120, maxVoices: 1 },
  "move.jump": { gain: 0.42, jitter: 0.5, minIntervalMs: 120, maxVoices: 1 },
  "ability.fly": { gain: 0.55, jitter: 0, minIntervalMs: 300, maxVoices: 1 },
  "ability.magnet": { gain: 0.6, jitter: 0, minIntervalMs: 300, maxVoices: 1 },
  "ability.freeze": { gain: 0.7, jitter: 0.3, minIntervalMs: 200, maxVoices: 1 },
};

/** End-of-battle stings: new music waits for them so the results loop doesn't clash. */
export const MUSIC_HOLD_CUES: ReadonlySet<SfxCue> = new Set<SfxCue>(["battle.win", "battle.lose", "battle.draw"]);

/** Hard cap on ringing one-shots across all cues (mobile CPU budget). */
export const MAX_SFX_VOICES = 12;

/** Default and fade timings for music, in seconds. */
export const MUSIC_FADE = { crossfade: 1.2, fadeOut: 0.8, fadeIn: 0.6 } as const;

/** Music level while the battle is paused, as a fraction of the normal level. */
export const PAUSED_MUSIC_DUCK = 0.35;

/* ----------------------------------------------------------------- one play */

/** One cue to play, as decided by the rules below. */
export interface CuePlay {
  cue: SfxCue;
  /** 0..1, multiplied with CUE_MIX[cue].gain. */
  volume: number;
  /** Playback rate before jitter (1 = as recorded; pitch moves with it). */
  rate: number;
  /** Seconds from now. */
  delay: number;
  /** Throttle key; plays of the same key within CUE_MIX[cue].minIntervalMs are dropped. */
  key: string;
}

export function semitones(steps: number): number {
  return Math.pow(2, steps / 12);
}

function play(cue: SfxCue, volume = 1, rate = 1, delay = 0, key: string = cue): CuePlay {
  return { cue, volume, rate, delay, key };
}

/** The rival's crew is quieter and a little lower so your own crew stands out. */
const RIVAL_VOLUME = 0.55;
const RIVAL_PITCH = semitones(-2);

/** Deposits climb by up to this many semitones as the team's score heads to the win. */
const DEPOSIT_PITCH_SPAN = 3;
const DEPOSIT_PITCH_SCORE = 20;

/** Win and lose stings wait a moment so they land after the rocket ignition. */
const STING_DELAY = 0.45;

/** The hit confirm lands just after the shot, so the pair reads as "fire, then hit". */
export const SHOT_CONFIRM_DELAY = 0.035;
/** A miss fires a little lower and quieter than a shot that lands. */
const MISS_PITCH = semitones(-1.5);
const MISS_VOLUME = 0.85;

const ABILITY_CUE = { fly: "ability.fly", magnet: "ability.magnet", freeze: "ability.freeze" } as const satisfies Record<string, SfxCue>;

/**
 * The cues for one battle event. Most events map to one cue; the result is empty for
 * events that stay silent. `playerTeam` is the listener's team (always 0 today).
 */
export function cuesForEvent(event: BattleEvent, playerTeam: TeamId): CuePlay[] {
  switch (event.kind) {
    case "countdown":
      return [play("battle.countdown")];
    case "go":
      return [play("battle.go")];
    case "spawn":
      return [play("fuel.spawn")];
    case "pickup": {
      const mine = event.team === playerTeam;
      // Second and third cells step up a tone each: carrying more sounds fuller.
      const step = semitones(2 * Math.max(0, Math.min(2, event.carrying - 1)));
      return [
        play(
          "fuel.pickup",
          mine ? 0.9 : RIVAL_VOLUME,
          (mine ? 1 : RIVAL_PITCH) * step,
          0,
          `fuel.pickup:${event.team}`,
        ),
      ];
    }
    case "drop": {
      const mine = event.team === playerTeam;
      return [play("fuel.drop", mine ? 0.9 : RIVAL_VOLUME, mine ? 1 : RIVAL_PITCH, 0, `fuel.drop:${event.team}`)];
    }
    case "deposit": {
      const mine = event.team === playerTeam;
      const progress = Math.max(0, Math.min(1, event.score / DEPOSIT_PITCH_SCORE));
      const climb = semitones(DEPOSIT_PITCH_SPAN * progress);
      return [
        play("fuel.deposit", mine ? 1 : RIVAL_VOLUME, (mine ? 1 : RIVAL_PITCH) * climb, 0, `fuel.deposit:${event.team}`),
      ];
    }
    case "hit":
    case "knockdown": {
      // Loud either way: your agent getting hit and your disruptor landing a hit both matter.
      const cue: AudioCue = event.kind === "hit" ? "agent.hit" : "agent.knockdown";
      const victimIsMine = event.team === playerTeam;
      return [play(cue, victimIsMine ? 1 : 0.85, victimIsMine ? 1 : semitones(1), 0, `${cue}:${event.team}`)];
    }
    case "shield": {
      // A guard blocked a pulse: the shield-up sound, shorter and brighter.
      const mine = event.team === playerTeam;
      return [play("command.defend", mine ? 0.8 : RIVAL_VOLUME, semitones(4), 0, `command.defend:shield:${event.team}`)];
    }
    case "steal": {
      // The thief grabs cells: a quick, higher pickup for the thief's team.
      const mine = event.team === playerTeam;
      return [
        play("fuel.pickup", mine ? 1 : RIVAL_VOLUME, (mine ? 1 : RIVAL_PITCH) * semitones(5), 0, `fuel.pickup:steal:${event.team}`),
      ];
    }
    case "command": {
      const cue: AudioCue = `command.${event.command}`;
      const mine = event.team === playerTeam;
      return [play(cue, mine ? 1 : RIVAL_VOLUME, mine ? 1 : RIVAL_PITCH, 0, `${cue}:${event.team}`)];
    }
    case "overtime":
      return [play("battle.overtime")];
    case "finished": {
      if (event.outcome === "draw") return [play("battle.draw", 1, 1, 0.2)];
      const won = event.outcome === (playerTeam === 0 ? "team0" : "team1");
      return [play(won ? "battle.win" : "battle.lose", 1, 1, STING_DELAY)];
    }
    case "launch":
      return [play("rocket.launch", event.team === playerTeam ? 1 : 0.8)];
    case "shot": {
      // An aimed pulse. A miss is the shot alone, lower; a shot that lands
      // adds the confirm for its shooter (the victim's hit or knockdown cue follows this tick).
      const mine = event.team === playerTeam;
      const volume = mine ? 1 : RIVAL_VOLUME;
      const pitch = mine ? 1 : RIVAL_PITCH;
      const key = `shot.fire:${event.team}`;
      if (event.result === "miss") return [play("shot.fire", volume * MISS_VOLUME, pitch * MISS_PITCH, 0, key)];
      const fire = play("shot.fire", volume, pitch, 0, key);
      // A blocked shot gets the block from its shield event instead of a confirm.
      if (!mine || event.result === "shield") return [fire];
      const confirmPitch = event.result === "knockdown" ? semitones(3) : 1;
      return [fire, play("shot.confirm", 1, confirmPitch, SHOT_CONFIRM_DELAY, `shot.confirm:${event.team}`)];
    }
    case "ability": {
      const mine = event.team === playerTeam;
      const volume = mine ? 1 : RIVAL_VOLUME;
      // Freeze with no rival in reach spends nothing: a soft "no" rather than the freeze.
      if (event.ability === "freeze" && !event.target) return [play("ui.back", 0.6 * volume, 1, 0, `ui.back:freeze:${event.team}`)];
      const cue = ABILITY_CUE[event.ability];
      return [play(cue, volume, mine ? 1 : RIVAL_PITCH, 0, `${cue}:${event.team}`)];
    }
    case "regroupShield": {
      // A pulse glanced off a Regroup shield: the ricochet, louder on your side.
      const mine = event.team === playerTeam;
      return [play("shot.deflect", mine ? 1 : 0.8, mine ? 1 : semitones(1), 0, `shot.deflect:${event.team}`)];
    }
    case "results":
      return [];
    default:
      // Event kinds added later stay silent until they get a cue.
      return [];
  }
}

/* ---------------------------------------------------------------------- music */

/**
 * The music a screen wants. Battle music starts on "go" (the countdown plays over
 * silence), switches to the overtime loop in overtime, and stops for the outro so the
 * launch and the stings are clear.
 */
export function musicTrackFor(
  screen: ScreenId,
  hud: Pick<HudSnapshot, "status" | "phase"> | null,
): MusicTrack | null {
  switch (screen) {
    case "menu":
    case "squad":
      return "menu";
    case "results":
      return "results";
    case "battle":
      if (!hud || hud.status !== "live") return null;
      return hud.phase === "overtime" ? "overtime" : "battle";
    default:
      // Screens added later get the menu loop until they're given their own.
      return "menu";
  }
}

/* -------------------------------------------------------------------- loading */

/** Ready while you pick a crew: the countdown is the first sound of a battle. */
export const CREW_SCREEN_SFX: readonly SfxCue[] = ["battle.countdown"];

/** Heard from "go" on. */
const PLAY_SFX: readonly SfxCue[] = [
  "battle.go",
  "fuel.spawn",
  "fuel.pickup",
  "fuel.drop",
  "fuel.deposit",
  "agent.hit",
  "agent.knockdown",
  "shot.fire",
  "shot.confirm",
  "shot.deflect",
  "move.dash",
  "move.jump",
  "command.rush",
  "command.regroup",
  "command.defend",
  "ability.fly",
  "ability.magnet",
  "ability.freeze",
];

/** Heard as a battle runs out, and after it. */
const END_SFX: readonly SfxCue[] = ["timer.warning", "battle.overtime", "rocket.launch", "battle.win", "battle.lose", "battle.draw"];

/**
 * What to load at each moment of a battle, a step ahead of when it can be heard: the countdown
 * starts once the arena has drawn, and by "go" the battle's own sounds are in; the end's follow
 * during play. Null: nothing new. (The overtime loop: AudioDirector, at ten seconds left.)
 */
export function soundsToLoad(event: BattleEvent): { sfx: readonly SfxCue[]; music: readonly MusicTrack[] } | null {
  switch (event.kind) {
    case "countdown":
      return { sfx: PLAY_SFX, music: ["battle"] };
    case "go":
      return { sfx: END_SFX, music: [] };
    case "finished":
      return { sfx: [], music: ["results"] };
    default:
      return null;
  }
}

/* ----------------------------------------------------------------------- movement */

/**
 * What the motion watcher (AudioDirector) samples of the character you drive, once per sim
 * tick. Dash, jump and the end of a flight raise no MatchEvent, so they're read from the
 * sim's state instead.
 */
export interface MotionSample {
  /** Sim tick of the sample. */
  tick: number;
  /** The slot you drive: a switch starts the comparison over. */
  slot: number;
  /** ManualTeamState.dashCooldown: it jumps up the tick a dash starts. */
  dashCooldown: number;
  airborne: boolean;
  /** Vertical speed, mm per tick (up is positive): a jump leaves the ground rising, a fall or a takeoff doesn't. */
  vy: number;
  /** In flight (the Fly ability). */
  flying: boolean;
}

export interface MotionChanges {
  dash: boolean;
  jump: boolean;
  /** A flight ended (landed early, ran out, or was knocked out of the air): its jet fades. */
  flightEnded: boolean;
}

export function createMotionSample(): MotionSample {
  return { tick: -1, slot: -1, dashCooldown: 0, airborne: false, vy: 0, flying: false };
}

/** What started or ended between two samples. Writes into `out` (no allocation per frame). */
export function motionChanges(prev: MotionSample, next: MotionSample, out: MotionChanges): MotionChanges {
  const same = prev.tick >= 0 && prev.slot === next.slot && next.tick > prev.tick;
  out.dash = same && next.dashCooldown > prev.dashCooldown;
  out.jump = same && !prev.airborne && next.airborne && next.vy > 0 && !next.flying;
  out.flightEnded = prev.tick >= 0 && prev.flying && !next.flying;
  return out;
}

/** How quickly a cut-short Fly jet fades out, in seconds. */
export const FLY_FADE_SECONDS = 0.18;

/* -------------------------------------------------------------- timer warnings */

/** The clock values (whole seconds, as the HUD shows them) that tick a warning. */
const WARNING_SECONDS: readonly number[] = [10, 5, 4, 3, 2, 1];

type ClockHud = Pick<HudSnapshot, "status" | "phase" | "secondsLeft">;

/**
 * True when the HUD clock (Math.ceil of secondsLeft, like formatClock) crossed into one of
 * WARNING_SECONDS between two snapshots of the same live phase. Several values crossed in
 * one hitch still give a single warning.
 */
export function timerWarning(prev: ClockHud | null, next: ClockHud | null): boolean {
  if (!prev || !next) return false;
  if (next.status !== "live" || prev.status !== "live" || prev.phase !== next.phase) return false;
  const before = Math.ceil(prev.secondsLeft);
  const after = Math.ceil(next.secondsLeft);
  if (after >= before) return false;
  return WARNING_SECONDS.some((value) => after <= value && value < before);
}

/** The last three seconds tick a tone higher. */
export function warningRate(secondsLeft: number): number {
  return Math.ceil(secondsLeft) <= 3 ? semitones(2) : 1;
}

/* ---------------------------------------------------------------- UI clicks */

/** Values of the `data-sfx` attribute UI code can put on a control or any ancestor. */
export type ClickSfx = "tap" | "confirm" | "back" | "none";

export function parseClickSfx(value: string | null | undefined): ClickSfx | null {
  return value === "tap" || value === "confirm" || value === "back" || value === "none" ? value : null;
}

/** Forward moves in the screen flow confirm; moves back toward the menu sound like "back". */
export function cueForScreenChange(from: ScreenId, to: ScreenId): AudioCue | null {
  if (from === to) return null;
  if (to === "menu") return "ui.back";
  if (from === "results" && to === "squad") return "ui.back";
  if (from === "battle" && to === "results") return null; // automatic, not a click
  return "ui.confirm";
}

/**
 * The cue for a click on a control: an explicit `data-sfx` wins; otherwise a click that
 * changed the screen confirms or goes back, and any other click taps.
 */
export function resolveClickCue(sfx: ClickSfx | null, from: ScreenId, to: ScreenId): AudioCue | null {
  switch (sfx) {
    case "none":
      return null;
    case "tap":
      return "ui.tap";
    case "confirm":
      return "ui.confirm";
    case "back":
      return "ui.back";
    case null:
      return cueForScreenChange(from, to) ?? "ui.tap";
  }
}

/* ------------------------------------------------------------------ throttle */

/**
 * Drops repeats of the same key that arrive closer together than `intervalFor(key)`.
 * Time is passed in, so it's deterministic and testable.
 */
export class CueGate {
  private readonly last = new Map<string, number>();

  constructor(private readonly intervalFor: (key: string) => number) {}

  /** True if a play with this key may go ahead at `nowMs`; records it when it does. */
  tryPass(key: string, nowMs: number): boolean {
    const previous = this.last.get(key);
    if (previous !== undefined && nowMs - previous < this.intervalFor(key)) return false;
    this.last.set(key, nowMs);
    return true;
  }
}

/** The cue part of a throttle key ("fuel.pickup:1" -> "fuel.pickup"). */
export function cueOfKey(key: string): SfxCue {
  const colon = key.indexOf(":");
  return (colon < 0 ? key : key.slice(0, colon)) as SfxCue;
}

/** Interval for a throttle key, from the mix table (unknown cues are not throttled). */
export function intervalForKey(key: string): number {
  return CUE_MIX[cueOfKey(key)]?.minIntervalMs ?? 0;
}

/** A random rate multiplier within plus or minus `spread` semitones. `random` is injectable for tests. */
export function jitterRate(spread: number, random: () => number = Math.random): number {
  if (spread <= 0) return 1;
  return semitones((random() * 2 - 1) * spread);
}
