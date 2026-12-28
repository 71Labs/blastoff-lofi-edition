/**
 * The Royale bot balance (docs/ROYALE.md, "Bots"): a strong scripted player against
 * 19 bots at one level, headless. Shared by test/royale-bots.test.ts (a small sample with checks)
 * and the audit tool test/royale-balance.ts (a full run with a report).
 *
 * The player is a good human's proxy, as Quick battle's expert is the house AI's Hard brain
 * (src/manual-balance.ts): the bots' own brain (src/royale/bots.ts) on EXPERT_PROFILE, which is
 * Hard sharpened to what a skilled player does by hand: a quicker reaction, a steadier aim that
 * settles tighter and tracks a strafing rival better, more recoil control and headshots, the
 * smart call every time (cover, bursts, the third party, a timed Freeze), and it sees a car
 * coming. It isn't varied like a bot.
 *
 * It picks its landing as a player does on the drop map (expertDrop): the drop point with the
 * fewest bots landing within 25 m (the bots drop with the crowd, a seeded pick weighted by
 * loot, which anyone watching the drop can see), the richest place on a tie. Dropping with the
 * crowd instead, a landing is mostly a race to the first gun, which skill barely touches.
 */
import { royale } from "../src/index";

export const EXPERT_PROFILE: royale.BotProfile = {
  ...royale.BOT_PROFILES.hard,
  reactionTicks: 5,
  thinkTicks: 3,
  aimErrorStart: 28,
  aimErrorMin: 5,
  aimSettle: 3,
  trackLagTicks: 1,
  recoilPermille: 800,
  headPermille: 400,
  decisionPermille: 1000,
  dodgePermille: 950,
};

/** What one match says about the player (entrant 0) and the bots. */
export interface ExpertMatch {
  seed: number;
  level: royale.BotDifficulty;
  /** The player's place (1 = won), knockouts and seconds survived. */
  placement: number;
  knockouts: number;
  survivedSeconds: number;
  lengthSeconds: number;
  /** The bots': cars entered, rams that hit, knockouts a ram dealt, abilities used (and Freezes that caught someone), reloads started. */
  botEnters: number;
  botRams: number;
  botRamKnockouts: number;
  botFly: number;
  botMagnet: number;
  botFreeze: number;
  botFreezeHits: number;
  botReloads: number;
  /** Bot think time over the match, ms per tick (all 19 bots and the player's brain). */
  botMsPerTick: number;
  /** The worst single tick's bot think, ms. */
  botWorstMs: number;
}

/** Bots landing this close to a drop point make it a contested one, mm. */
const CONTESTED_MILLI = 25_000;

/** The expert's landing: the drop point with the fewest bots (entrants 1..count-1, dropping with the crowd) landing within CONTESTED_MILLI, the richest place on a tie, then the lowest index. */
export function expertDrop(seed: number, count = 20): number {
  const w = royale.world();
  const lands = Array.from({ length: count - 1 }, (_, i) => w.dropPoints[royale.crowdDropPoint(seed >>> 0, i + 1, w)]!);
  let best = 0;
  let bestKey = Number.POSITIVE_INFINITY;
  w.dropPoints.forEach((p, i) => {
    const crowd = lands.filter((q) => (q.x - p.x) ** 2 + (q.z - p.z) ** 2 < CONTESTED_MILLI ** 2).length;
    const loot = p.place === null ? 2 : w.places.find((place) => place.id === p.place)!.lootValue;
    const key = crowd * 10 - loot;
    if (key < bestKey) {
      best = i;
      bestKey = key;
    }
  });
  return best;
}

/** Plays the expert (entrant 0, landing at expertDrop) against 19 bots at `level` on `seed` to the end. */
export function playExpertMatch(seed: number, level: royale.BotDifficulty, count = 20): ExpertMatch {
  const state = royale.createRoyaleMatch(
    seed,
    Array.from({ length: count }, (_, i) => (i === 0 ? { id: "you", drop: expertDrop(seed, count) } : { id: `bot-${i}` })),
  );
  const difficulties: (royale.BotDifficulty | royale.BotProfile)[] = Array.from({ length: count }, (_, i) => (i === 0 ? EXPERT_PROFILE : level));
  const bots = royale.createRoyaleBots(state, difficulties);
  const out: ExpertMatch = {
    seed,
    level,
    placement: 0,
    knockouts: 0,
    survivedSeconds: 0,
    lengthSeconds: 0,
    botEnters: 0,
    botRams: 0,
    botRamKnockouts: 0,
    botFly: 0,
    botMagnet: 0,
    botFreeze: 0,
    botFreezeHits: 0,
    botReloads: 0,
    botMsPerTick: 0,
    botWorstMs: 0,
  };
  let thinkMs = 0;
  while (state.phase !== "over" && state.tick < 15 * 60 * state.rules.simHz) {
    const started = performance.now();
    const inputs = royale.botInputs(bots, state);
    const took = performance.now() - started;
    thinkMs += took;
    out.botWorstMs = Math.max(out.botWorstMs, took);
    royale.stepRoyale(state, inputs);
    // Rams this tick, so a knockout on the same tick can be put down to one.
    let rammed = 0;
    for (const e of state.events) {
      if (e.kind === "ram" && e.who !== 0) {
        out.botRams += 1;
        rammed |= 1 << e.target;
      } else if (e.kind === "vehicle" && e.action === "enter" && e.who !== 0) out.botEnters += 1;
      else if (e.kind === "ability" && e.who !== 0) {
        if (e.ability === "fly") out.botFly += 1;
        else if (e.ability === "magnet") out.botMagnet += 1;
        else {
          out.botFreeze += 1;
          if (e.target !== null) out.botFreezeHits += 1;
        }
      } else if (e.kind === "reload" && e.who !== 0) out.botReloads += 1;
      else if (e.kind === "knockout" && e.by !== null && e.by !== 0 && (rammed & (1 << e.victim)) !== 0) out.botRamKnockouts += 1;
    }
  }
  const you = state.bodies[0]!;
  out.placement = you.placement ?? 1;
  out.knockouts = you.knockouts;
  out.lengthSeconds = Math.floor(state.tick / state.rules.simHz);
  out.survivedSeconds = Math.floor((you.knockedOutTick ?? state.tick) / state.rules.simHz);
  out.botMsPerTick = thinkMs / Math.max(1, state.tick);
  return out;
}

/** A summary of many matches at one level. */
export interface ExpertSummary {
  level: royale.BotDifficulty;
  matches: number;
  /** The player's win and top-3 shares, and mean place, permille / tenths. */
  winPermille: number;
  top3Permille: number;
  meanPlace: number;
  medianLengthSeconds: number;
  /** Shares of matches (permille) with a bot in a car, and with a bot's ram knockout. */
  enterMatchPermille: number;
  ramKnockoutMatchPermille: number;
  /** Per match: cars entered, rams, ram knockouts, Fly, Magnet, Freeze, reloads (bots). */
  enters: number;
  rams: number;
  ramKnockouts: number;
  fly: number;
  magnet: number;
  freeze: number;
  reloads: number;
  botMsPerTick: number;
  botWorstMs: number;
}

export function summarise(level: royale.BotDifficulty, matches: readonly ExpertMatch[]): ExpertSummary {
  const n = Math.max(1, matches.length);
  const share = (f: (m: ExpertMatch) => boolean): number => Math.round((1000 * matches.filter(f).length) / n);
  const mean = (f: (m: ExpertMatch) => number): number => matches.reduce((t, m) => t + f(m), 0) / n;
  const lengths = matches.map((m) => m.lengthSeconds).sort((a, b) => a - b);
  const median = lengths.length === 0 ? 0 : (lengths[(lengths.length - 1) >> 1]! + lengths[lengths.length >> 1]!) / 2;
  return {
    level,
    matches: matches.length,
    winPermille: share((m) => m.placement === 1),
    top3Permille: share((m) => m.placement <= 3),
    meanPlace: mean((m) => m.placement),
    medianLengthSeconds: median,
    enterMatchPermille: share((m) => m.botEnters > 0),
    ramKnockoutMatchPermille: share((m) => m.botRamKnockouts > 0),
    enters: mean((m) => m.botEnters),
    rams: mean((m) => m.botRams),
    ramKnockouts: mean((m) => m.botRamKnockouts),
    fly: mean((m) => m.botFly),
    magnet: mean((m) => m.botMagnet),
    freeze: mean((m) => m.botFreeze),
    reloads: mean((m) => m.botReloads),
    botMsPerTick: mean((m) => m.botMsPerTick),
    botWorstMs: Math.max(0, ...matches.map((m) => m.botWorstMs)),
  };
}

/** One line of a report. */
export function reportLine(s: ExpertSummary): string {
  const pct = (permille: number): string => `${Math.round(permille / 10)}%`.padStart(4);
  return [
    s.level.padEnd(6),
    `n ${s.matches}`,
    `player win ${pct(s.winPermille)}`,
    `top3 ${pct(s.top3Permille)}`,
    `place ${s.meanPlace.toFixed(1)}`,
    `length ${(s.medianLengthSeconds / 60).toFixed(2)} min`,
    `| bots: drive ${pct(s.enterMatchPermille)} of matches (${s.enters.toFixed(1)} a match)`,
    `rams ${s.rams.toFixed(1)}`,
    `ram KO ${pct(s.ramKnockoutMatchPermille)} of matches`,
    `fly ${s.fly.toFixed(1)} magnet ${s.magnet.toFixed(1)} freeze ${s.freeze.toFixed(1)}`,
    `reloads ${s.reloads.toFixed(0)}`,
    `| think ${s.botMsPerTick.toFixed(3)} ms/tick (worst ${s.botWorstMs.toFixed(1)})`,
  ].join("  ");
}
