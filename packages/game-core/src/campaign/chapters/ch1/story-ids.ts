/**
 * Chapter 1, "The Silent Beacon": the story's ids and shared places (no imports, so the chapter's
 * npcs.ts, dialogue.ts and quests.ts can all read them).
 */

export const CH1_QUEST_IDS = {
  arrival: "m1-arrival",
  wheels: "m2-wheels",
  signal: "m3-signal",
  safehouse: "m4-safehouse",
  pressure: "m5-pressure",
  gate: "m6-gate",
  dockwarden: "m7-dockwarden",
  beacon: "m8-beacon",
  unplugged: "x-unplugged",
  nineLives: "s-nine-lives",
  caches: "s-paw-caches",
  yard: "s-yard",
  fragments: "s-fragments",
  trials: "s-juniper-trials",
  fishing: "s-gone-fishing",
  network: "s-beacon-network",
  outposts: "s-outposts",
  goldenTin: "x-golden-tin",
} as const;

/** The staff skins (cosmetics). */
export const CH1_COSMETICS = {
  standard: "staff-standard",
  beacon: "staff-beacon",
  unplugged: "staff-unplugged",
  yard: "staff-yard",
  signal: "staff-signal",
  paw: "staff-paw",
  nineLives: "staff-nine-lives",
  racing: "staff-racing-stripe",
  goldFin: "staff-gold-fin",
  crew: "staff-crew-colours",
  goldenPaw: "staff-golden-paw",
} as const;

/** The flag taking the staff from the ice sets, and the one restoring the beacon sets (the client sweeps the rocket's beacon gold). */
export const CH1_STAFF_FLAG = "staff-found";
export const CH1_BEACON_FLAG = "beacon-restored";

/** The safehouse at the Crew Quarters: the yard east of house 12, by the beacon (metres; the yard's ground is 13.5 m). */
export const CH1_SAFEHOUSE = {
  boulder: [14.2, -8.6],
  bench: [13.6, -12.6],
  pema: [16.4, -3.4],
  flint: [11.4, -4.8],
  y: 13.5,
} as const;

/** The Nine Lives time Nima wants beaten (ticks at 60 Hz): 1:20. */
export const CH1_NINE_LIVES_PAR_TICKS = 80 * 60;

/** The flag Drift's spare rod sets: casting needs it. */
export const CH1_FISHING_FLAG = "fishing-rod";

/** The trial courses: Nima's on foot, Juniper's three at the wheel. */
export const CH1_TRIAL_IDS = {
  nineLives: "nine-lives",
  coast: "coast-sprint",
  pipeline: "pipeline-run",
  hill: "signal-hill-climb",
} as const;

/**
 * Medal times (ticks at 60 Hz). Nine Lives: gold is Nima's par (1:20). Juniper's: gold is the
 * scripted bot's best run (test/campaign-side.test.ts) plus about a second, rounded up to a half
 * second; silver 15% over gold, bronze 35% over, each rounded up to a half second.
 */
export const CH1_TRIAL_MEDALS = {
  "nine-lives": { gold: 80 * 60, silver: 100 * 60, bronze: 130 * 60 },
  // The bot: 15.33 s in a sports car.
  "coast-sprint": { gold: 990, silver: 1140, bronze: 1350 },
  // The bot: 15.67 s in the Pump Station's SUV.
  "pipeline-run": { gold: 1020, silver: 1200, bronze: 1380 },
  // The bot: 19.30 s in an SUV.
  "signal-hill-climb": { gold: 1230, silver: 1440, bronze: 1680 },
} as const satisfies Record<string, { gold: number; silver: number; bronze: number }>;
