/**
 * The open world's music, as a state machine (pure; music-director.test.mts). Never wall to wall:
 *
 *   explore   the district's family track (DISTRICT_FAMILY) plays for PLAY_FOR seconds, then
 *             rests REST_FOR (40-90 s: the ambience alone), then plays again; walking into
 *             another family's district crossfades (EXPLORE_FADE) without resetting the clock
 *   combat    an encounter engaging crossfades (COMBAT_FADE, 1.5 s) to the combat track; when it
 *             ends, a short rest
 *   boss      the Frosttusk's theme; the Frostwarden's phase 1 (the existing guardians-boss) then
 *             phase 2 (ow-dockwarden-p2) on its boss-phase; an elite (the Bulwark) is a combat
 *   radio     at the wheel with a station on, the radio is the music: the director is quiet; out
 *             of the car it comes back (after the radio's fade)
 *   silent    fallen: quiet until you're up again (then a rest)
 *
 * Stings (camp cleared, boss defeated, beacon lit, fell, a district's first visit) duck the music
 * while they ring (stingFor; the runtime ducks). A first visit while resting starts the district's
 * track after the sting.
 */
import type { MusicFamily } from "./zones";

export type MusicMode = "explore" | "rest" | "combat" | "boss" | "radio" | "silent";

export const FAMILY_TRACK: Readonly<Record<MusicFamily, string>> = {
  coast: "ow-explore-coast",
  industrial: "ow-explore-industrial",
  hill: "ow-explore-hill",
  launch: "ow-explore-launch",
};
export const COMBAT_TRACK = "ow-combat";
export const HAULBACK_TRACK = "ow-haulback";
/** Phase 1 reuses the guardians' boss loop (game/audio MUSIC_ASSETS "campaign-boss"). */
export const DOCKWARDEN_P1_TRACK = "guardians-boss";
export const DOCKWARDEN_P2_TRACK = "ow-dockwarden-p2";

/** Seconds a family track plays before a rest, and a rest's length (each picked in its range). */
export const PLAY_FOR: readonly [number, number] = [140, 220];
export const REST_FOR: readonly [number, number] = [40, 90];
/** After a fight or a fall: a shorter rest. */
const AFTER_FIGHT_REST: readonly [number, number] = [18, 35];
/** On arrival the music waits this long before it starts. */
export const ARRIVAL_WAIT = 4;
const EXPLORE_FADE = 4;
export const COMBAT_FADE = 1.5;
const BOSS_FADE = 1.5;
const REST_FADE = 6;
const RADIO_FADE = 1.2;
/** A fight that ends holds its music this long (another foe may come). */
const COMBAT_HOLD = 5;

export interface BossMusic {
  kind: "crusher" | "haulback" | "dockwarden";
  phase: number;
}

export interface DirectorInput {
  /** Seconds (any clock that only goes forward). */
  now: number;
  family: MusicFamily;
  combat: boolean;
  boss: BossMusic | null;
  radio: boolean;
  dead: boolean;
}

export interface DirectorState {
  mode: MusicMode;
  /** The track playing (null: quiet). */
  track: string | null;
  /** explore: when it rests; rest: when it plays again. */
  until: number;
  /** combat: when the fight's music may end (it held since the last engaged moment). */
  holdUntil: number;
  /** The fade the last change asked for (s). */
  fade: number;
  /** Bumped on each change of track. */
  changes: number;
}

export function freshDirector(now: number): DirectorState {
  return { mode: "rest", track: null, until: now + ARRIVAL_WAIT, holdUntil: 0, fade: 0, changes: 0 };
}

const span = (r: readonly [number, number], rand: () => number): number => r[0] + (r[1] - r[0]) * rand();

function bossTrack(boss: BossMusic): string {
  if (boss.kind === "haulback") return HAULBACK_TRACK;
  if (boss.kind === "dockwarden") return boss.phase >= 2 ? DOCKWARDEN_P2_TRACK : DOCKWARDEN_P1_TRACK;
  return COMBAT_TRACK;
}

function set(s: DirectorState, mode: MusicMode, track: string | null, fade: number): void {
  if (s.track !== track) s.changes += 1;
  s.mode = mode;
  s.track = track;
  s.fade = fade;
}

/** One step (call a few times a second); mutates and returns the state. */
export function stepDirector(s: DirectorState, input: DirectorInput, rand: () => number = Math.random): DirectorState {
  const now = input.now;
  if (input.dead) {
    if (s.mode !== "silent") set(s, "silent", null, 2.5);
    return s;
  }
  if (s.mode === "silent") {
    // Up again: a short rest first.
    set(s, "rest", null, 1);
    s.until = now + span(AFTER_FIGHT_REST, rand);
  }
  // A big boss's fight (or an elite's, as a fight) comes first.
  if (input.boss && input.boss.kind !== "crusher") {
    const track = bossTrack(input.boss);
    if (s.mode !== "boss" || s.track !== track) set(s, "boss", track, BOSS_FADE);
    return s;
  }
  if (input.radio) {
    if (s.mode !== "radio") set(s, "radio", null, RADIO_FADE);
    return s;
  }
  if (input.combat || input.boss) {
    s.holdUntil = now + COMBAT_HOLD;
    if (s.mode !== "combat") set(s, "combat", COMBAT_TRACK, COMBAT_FADE);
    return s;
  }
  switch (s.mode) {
    case "combat":
      if (now < s.holdUntil) return s;
      set(s, "rest", null, REST_FADE * 0.5);
      s.until = now + span(AFTER_FIGHT_REST, rand);
      return s;
    case "boss":
      set(s, "rest", null, REST_FADE * 0.5);
      s.until = now + span(AFTER_FIGHT_REST, rand);
      return s;
    case "radio":
      // Out of the car (or the station off): the island's music again, after the radio's fade.
      set(s, "rest", null, 0);
      s.until = now + 2.5;
      return s;
    case "rest":
      if (now >= s.until) {
        set(s, "explore", FAMILY_TRACK[input.family], EXPLORE_FADE);
        s.until = now + span(PLAY_FOR, rand);
      }
      return s;
    case "explore": {
      if (now >= s.until) {
        set(s, "rest", null, REST_FADE);
        s.until = now + span(REST_FOR, rand);
        return s;
      }
      const track = FAMILY_TRACK[input.family];
      if (track !== s.track) set(s, "explore", track, EXPLORE_FADE);
      return s;
    }
    default:
      return s;
  }
}

/** A first visit to a district: resting, the district's music starts once the sting is done. */
export function discover(s: DirectorState, now: number, stingSeconds: number): void {
  if (s.mode === "rest") s.until = Math.min(s.until, now + stingSeconds);
}

/* ------------------------------------------------------------------ stings */

export type StingId = "sting-camp-cleared" | "sting-boss-defeated" | "sting-beacon-lit" | "sting-fell" | "sting-discovery";

/** How long a sting rings (s) when the manifest doesn't say: the music ducks for this long. */
export const STING_SECONDS: Readonly<Record<StingId, number>> = {
  "sting-camp-cleared": 5,
  "sting-boss-defeated": 10,
  "sting-beacon-lit": 6,
  "sting-fell": 5,
  "sting-discovery": 4,
};

/** The music's level under a sting. */
export const STING_DUCK = 0.25;

export interface StingEvent {
  kind: string;
  /** encounter-cleared: the encounter was a boss's (its own sting plays on boss-defeated). */
  boss?: boolean;
  /** flag: the flag set (the rocket's beacon restored rings the beacon's sting). */
  id?: string;
  /** fish-catch: "new" for a species' first. */
  text?: string;
}

/** The flag the rocket's beacon sets when it's restored (game-core CH1_BEACON_FLAG). */
const BEACON_RESTORED_FLAG = "beacon-restored";

export function stingFor(e: StingEvent): StingId | null {
  switch (e.kind) {
    case "encounter-cleared":
      return e.boss ? null : "sting-camp-cleared";
    case "boss-defeated":
      return "sting-boss-defeated";
    case "beacon-lit":
      return "sting-beacon-lit";
    case "player-dead":
      return "sting-fell";
    case "discovery":
      return "sting-discovery";
    // The story: a quest done (the camp's chime), the rocket's beacon back, the chapter's end (the victory's).
    case "quest-complete":
      return "sting-camp-cleared";
    case "flag":
      return e.id === BEACON_RESTORED_FLAG ? "sting-beacon-lit" : null;
    case "chapter-complete":
      return "sting-boss-defeated";
    // The side activities: a medal first reached, a new species, a lore entry, a skin.
    case "trial-medal":
    case "lore":
    case "cosmetic":
      return "sting-discovery";
    case "fish-catch":
      return e.text === "new" ? "sting-discovery" : null;
    default:
      return null;
  }
}
