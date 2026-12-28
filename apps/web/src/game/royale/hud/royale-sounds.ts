/**
 * Which of the game's one-shots (game/audio: the engine and its sfx, docs in cues.ts) a royale
 * match event plays. Pure: no Web Audio, no DOM; tested in royale-sounds.test.mts. RoyaleAudio
 * plays them through the shared engine, which honours the sound settings.
 *
 *   shots              synthesised per gun class (gun-sounds.ts: the shots, reloads, bolts,
 *                      pumps, draws, dry clicks and the headshot ding), not here; your hit lands
 *                      a confirm just after (brighter on a shield)
 *   hits on you        agent.hit
 *   cars               a shot a car soaks clangs (shot.deflect: yours, and your car taking
 *                      one); getting in or out thunks (move.jump, low); a wreck crunches
 *                      (agent.knockdown and shot.deflect, low) by how near it is; a ram (a car
 *                      hitting a body) is a heavy thud with a knock of metal, a crash (car on
 *                      car) a metal crunch, both louder the harder they hit, full when it's
 *                      you (driving, rammed, or in either car) and by earshot otherwise. There's
 *                      no engine hum: the engine has one-shots and music only, no looping effect
 *   pickups            fuel.pickup (a weapon a step higher by rarity, ammo a touch, an ability
 *                      charge higher still)
 *   abilities          ability.fly / magnet / freeze
 *   knockouts          agent.knockdown: yours loud, rivals' near you quieter
 *   the drop           move.dash, slowed into a long whoosh as you leave the rocket
 *   storm              timer.warning on the last seconds before a shrink and a double beep as
 *                      it starts closing; a low beep when you step out into it
 *   the end            battle.win or battle.lose
 */
import type { royale } from "@lofi/game-core";
import { SHOT_CONFIRM_DELAY, semitones, type CuePlay } from "../../audio/cues";
import type { SfxCue } from "../../audio/types";

/** Rivals' shots and knockouts further than this from you (metres) are silent (gun-sounds.ts hears a sniper twice as far). */
export const RIVAL_EARSHOT = 40;
const RIVAL_PITCH = semitones(-2);

function cue(name: SfxCue, volume = 1, rate = 1, delay = 0, key: string = name): CuePlay {
  return { cue: name, volume, rate, delay, key };
}

/** Volume for something `metres` away: full at your feet, gone at RIVAL_EARSHOT. */
export function earshot(metres: number): number {
  if (!(metres < RIVAL_EARSHOT)) return 0;
  const t = 1 - Math.max(0, metres) / RIVAL_EARSHOT;
  return t * t;
}

export interface SoundContext {
  /** Your entrant index. */
  you: number;
  /** Metres from you to entrant `index` now. */
  distance(index: number): number;
  /** Metres from you to car `vehicle` now (a wreck's crunch fades with it). */
  carDistance?(vehicle: number): number;
  /** Metres from you to a point (mm, the sim's): where a ram or a crash happened. */
  pointDistance?(x: number, z: number): number;
  /** Who drives car `vehicle` as of this event (-1: nobody): you hear your own car's crash in full. */
  driverOf?(vehicle: number): number;
}

/** How hard a ram or a crash met, 0 (the slowest that counts, 130 mm a tick) to 1 (520 and up). */
export function impactStrength(speed: number): number {
  return Math.max(0, Math.min(1, (speed - 130) / 390));
}

/** The cues for one match event (empty for the ones that stay silent). */
export function royaleCues(event: royale.RoyaleEvent, ctx: SoundContext): CuePlay[] {
  switch (event.kind) {
    case "shot":
      // Every gunshot is synthesised by its class (gun-sounds.ts gunCues).
      return [];
    case "hit": {
      // A car soaked it: a clang off its body (yours ringing louder), never a hit on a body.
      if (event.vehicle !== undefined) {
        if (event.who === ctx.you) return [cue("shot.deflect", 0.85, semitones(-2), SHOT_CONFIRM_DELAY, "shot.deflect:car")];
        if (event.target === ctx.you) return [cue("shot.deflect", 1, semitones(-4), 0, "shot.deflect:your-car")];
        return [];
      }
      if (event.who === ctx.you) {
        // All shield: a touch brighter, so you hear the armour before the body.
        const onShield = event.health === 0;
        return [cue("shot.confirm", 1, onShield ? semitones(3) : 1, SHOT_CONFIRM_DELAY)];
      }
      if (event.target === ctx.you) return [cue("agent.hit", event.health > 0 ? 1 : 0.75)];
      return [];
    }
    case "pickup": {
      if (event.who !== ctx.you) return [];
      const rate =
        event.loot === "weapon" ? semitones(2 + event.tier) : event.loot === "ammo" ? semitones(1) : event.loot === "fly" || event.loot === "magnet" || event.loot === "freeze" ? semitones(5) : 1;
      return [cue("fuel.pickup", 0.9, rate)];
    }
    case "ability": {
      if (event.who !== ctx.you) return [];
      return [cue(event.ability === "fly" ? "ability.fly" : event.ability === "magnet" ? "ability.magnet" : "ability.freeze")];
    }
    case "knockout": {
      if (event.by === ctx.you) return [cue("agent.knockdown", 1, semitones(2), 0.05)];
      if (event.victim === ctx.you) return [cue("agent.knockdown", 1, semitones(-3))];
      const level = earshot(ctx.distance(event.victim)) * 0.6;
      return level > 0.02 ? [cue("agent.knockdown", level, RIVAL_PITCH, 0, "agent.knockdown:rival")] : [];
    }
    case "land":
      // The thump is gun-sounds.ts's, by how hard it was.
      return [];
    case "vehicle": {
      // Getting in or out: a soft thunk. A wreck: a low crunch and a clang, by how near it is.
      if (event.action !== "wreck") return event.who === ctx.you ? [cue("move.jump", 0.7, semitones(event.action === "enter" ? -7 : -4), 0, "move.jump:car")] : [];
      const level = event.who === ctx.you ? 1 : earshot(ctx.carDistance?.(event.vehicle) ?? Number.POSITIVE_INFINITY);
      return level > 0.02 ? [cue("agent.knockdown", level, semitones(-8), 0, "agent.knockdown:wreck"), cue("shot.deflect", level * 0.8, semitones(-7), 0.06, "shot.deflect:wreck")] : [];
    }
    case "ram": {
      // A body hit by a car: a heavy thud and a knock of metal.
      const mine = event.who === ctx.you || event.target === ctx.you;
      const level = (mine ? 1 : earshot(ctx.pointDistance?.(event.x, event.z) ?? Number.POSITIVE_INFINITY)) * (0.7 + 0.3 * impactStrength(event.speed));
      return level > 0.02 ? [cue("agent.knockdown", level, semitones(-6), 0, "agent.knockdown:ram"), cue("shot.deflect", level * 0.7, semitones(-9), 0.02, "shot.deflect:ram")] : [];
    }
    case "crash": {
      // Car on car: a metal crunch, a clang and a rattle after it.
      const mine = event.who === ctx.you || ctx.driverOf?.(event.other) === ctx.you;
      const level = (mine ? 1 : earshot(ctx.pointDistance?.(event.x, event.z) ?? Number.POSITIVE_INFINITY)) * (0.65 + 0.35 * impactStrength(event.speed));
      return level > 0.02
        ? [
            cue("shot.deflect", level, semitones(-6), 0, "shot.deflect:crash"),
            cue("agent.knockdown", level * 0.85, semitones(-10), 0.01, "agent.knockdown:crash"),
            cue("shot.deflect", level * 0.55, semitones(-12), 0.07, "shot.deflect:crash-rattle"),
          ]
        : [];
    }
    case "storm":
      // The circle starts closing: two quick beeps.
      return event.stage === "shrink" ? [cue("timer.warning", 1, semitones(2)), cue("timer.warning", 1, semitones(2), 0.42, "timer.warning:2")] : [];
    default:
      return [];
  }
}

/** Leaving the rocket: a long, low whoosh. */
export const DROP_WHOOSH: readonly CuePlay[] = [cue("move.dash", 1, semitones(-7)), cue("move.dash", 0.6, semitones(-12), 0.18, "move.dash:tail")];

/** Stepping out into the storm: one low beep. */
export const STORM_ENTER: CuePlay = cue("timer.warning", 0.8, semitones(-5), 0, "timer.warning:storm");

/** The seconds before a shrink that tick a warning. */
export const STORM_WARNING_SECONDS: readonly number[] = [3, 2, 1];

/**
 * True when the storm's wait countdown (whole seconds, as the HUD shows it) crossed into one
 * of STORM_WARNING_SECONDS between two snapshots of the same phase.
 */
export function stormWarning(
  prev: { stage: string; phase: number; secondsLeft: number } | null,
  next: { stage: string; phase: number; secondsLeft: number },
): boolean {
  if (!prev || prev.stage !== "wait" || next.stage !== "wait" || prev.phase !== next.phase) return false;
  if (next.secondsLeft >= prev.secondsLeft) return false;
  return STORM_WARNING_SECONDS.some((value) => next.secondsLeft <= value && value < prev.secondsLeft);
}

/** The end of your match: the win, or the loss (once you're out, or the match ends without you). */
export function endSting(won: boolean): CuePlay {
  return cue(won ? "battle.win" : "battle.lose", 1, 1, 0.45);
}
