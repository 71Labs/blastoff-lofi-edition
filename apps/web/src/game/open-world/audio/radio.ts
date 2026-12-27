/**
 * The car radio (pure; radio.test.mts). Two stations, each a playlist on a clock that never stops
 * (like GTA's): getting back in a car, the station you had on is where it would be had it played
 * all along. R at the wheel (or a pad's d-pad right) goes Thaw FM → Island Wave → Off → Thaw FM;
 * the d-pad left goes the other way. No radio in a boat.
 */

export interface Station {
  id: string;
  name: string;
  tracks: readonly string[];
  ident: string;
}

export const STATIONS: readonly Station[] = [
  { id: "thawfm", name: "Thaw FM", tracks: ["radio-thawfm-1", "radio-thawfm-2"], ident: "radio-thawfm-ident" },
  { id: "islandwave", name: "Island Wave", tracks: ["radio-islandwave-1", "radio-islandwave-2"], ident: "radio-islandwave-ident" },
];

/** The radio off. */
export const RADIO_OFF = -1;

/** The next station (dir +1) or the one before (-1), through Off: 0 → 1 → Off → 0. */
export function cycleStation(current: number, dir: 1 | -1, count = STATIONS.length): number {
  // Off sits after the last station: positions 0..count-1, then count (Off).
  const pos = current < 0 || current >= count ? count : current;
  const next = (pos + dir + count + 1) % (count + 1);
  return next === count ? RADIO_OFF : next;
}

export function stationName(index: number): string {
  return STATIONS[index]?.name ?? "Radio off";
}

/**
 * Where a station's playlist is `elapsed` seconds after its clock began: the track and how far
 * into it (s). Tracks with no known length (0) count as DEFAULT_TRACK_SECONDS.
 */
const DEFAULT_TRACK_SECONDS = 120;
export function stationPosition(durations: readonly number[], elapsed: number): { track: number; offset: number } {
  if (durations.length === 0) return { track: 0, offset: 0 };
  const lengths = durations.map((d) => (d > 1 ? d : DEFAULT_TRACK_SECONDS));
  const total = lengths.reduce((a, b) => a + b, 0);
  let t = ((elapsed % total) + total) % total;
  for (let i = 0; i < lengths.length; i += 1) {
    if (t < lengths[i]!) return { track: i, offset: t };
    t -= lengths[i]!;
  }
  return { track: 0, offset: 0 };
}

/** Each station's clock starts at a different point, so they aren't in step. */
export function stationEpoch(index: number): number {
  return -index * 47;
}
