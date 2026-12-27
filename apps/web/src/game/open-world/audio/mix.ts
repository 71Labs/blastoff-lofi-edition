/**
 * The open world's mix rules (pure; mix.test.mts): each group's distance model (a PannerNode's
 * inverse model: refDistance, maxDistance, rolloff; nothing starts past maxDistance and a loop
 * fades out there) and voice caps, and which voice a full group gives up for a new one: the
 * quietest where you stand (its level times the distance model's gain), and never for a quieter
 * newcomer.
 */
import type { SoundGroup } from "./manifest";

/** The runtime's groups: the manifest's, with the bosses' (bigger, further) apart from combat. */
export type MixGroup = Exclude<SoundGroup, "music" | "radio" | "sting"> | "boss";

export interface GroupMix {
  refDistance: number;
  maxDistance: number;
  rolloff: number;
  /** One-shots ringing at once. */
  oneShots: number;
  /** Loops at once. */
  loops: number;
  /** The group's level (0..1). */
  gain: number;
}

export const GROUP_MIX: Readonly<Record<MixGroup, GroupMix>> = {
  vehicle: { refDistance: 6, maxDistance: 90, rolloff: 1.2, oneShots: 8, loops: 16, gain: 0.9 },
  ambience: { refDistance: 10, maxDistance: 120, rolloff: 1, oneShots: 3, loops: 6, gain: 1 },
  foley: { refDistance: 3, maxDistance: 35, rolloff: 1.3, oneShots: 6, loops: 3, gain: 0.8 },
  object: { refDistance: 4, maxDistance: 70, rolloff: 1.1, oneShots: 8, loops: 5, gain: 0.85 },
  combat: { refDistance: 5, maxDistance: 80, rolloff: 1.1, oneShots: 10, loops: 4, gain: 0.85 },
  boss: { refDistance: 12, maxDistance: 160, rolloff: 1, oneShots: 6, loops: 3, gain: 0.95 },
};

/** The driven car's own loops: a long refDistance so the chase camera (7-11 m back) hears them full. */
export const OWN_CAR_REF = 14;
/** Other cars' engines are heard within this (m), at most this many. */
export const OTHER_CAR_RANGE = 60;
export const OTHER_CAR_VOICES = 4;

/** The inverse distance model's gain at `d` m (PannerNode "inverse"; distances under ref count as ref, over max as max). */
export function distanceGain(d: number, ref: number, max: number, rolloff: number): number {
  const dd = Math.min(Math.max(d, ref), max);
  return ref / (ref + rolloff * (dd - ref));
}

/** How loud a voice is where you stand: its level times the distance model (a past-max voice is silent). */
export function audibility(level: number, d: number, g: Pick<GroupMix, "refDistance" | "maxDistance" | "rolloff">): number {
  if (d > g.maxDistance) return 0;
  return level * distanceGain(d, g.refDistance, g.maxDistance, g.rolloff);
}

/**
 * A new voice into a group of `ringing` (their audibilities) capped at `cap`: -1 to start it with
 * room to spare, the index of the voice to cut for it, or -2 to drop it (the group is full of
 * louder ones).
 */
export function admit(ringing: readonly number[], incoming: number, cap: number): number {
  if (cap <= 0) return -2;
  if (ringing.length < cap) return -1;
  let lowest = -1;
  let lowestValue = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ringing.length; i += 1) {
    if (ringing[i]! < lowestValue) {
      lowestValue = ringing[i]!;
      lowest = i;
    }
  }
  return incoming > lowestValue ? lowest : -2;
}

/**
 * The `cap` loudest of some candidates (their audibilities): their indices, loudest first. Ties go
 * to the earlier one, so a loop that's on stays on rather than flickering.
 */
export function loudest(values: readonly number[], cap: number): number[] {
  const order = values.map((_, i) => i).filter((i) => values[i]! > 0);
  order.sort((a, b) => values[b]! - values[a]! || a - b);
  return order.slice(0, Math.max(0, cap));
}
