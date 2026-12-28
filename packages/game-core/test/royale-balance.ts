/**
 * Royale bot balance audit (docs/ROYALE.md, "Bots"): the strong scripted player
 * (test/royale-expert.ts) against 19 bots at each level. Not a test: a full run plays hundreds
 * of matches. From packages/game-core:
 *
 *   node ../../node_modules/.pnpm/jiti@2.7.0/node_modules/jiti/lib/jiti-cli.mjs test/royale-balance.ts [seeds] [levels] [first]
 *
 * (or any TypeScript runner). `seeds` defaults to 100, `levels` to easy,medium,hard, `first` (the
 * first seed) to 1. Prints a line per level: the player's win and top-3 rates and mean place, the
 * median match length, and what the bots did (matches with a car entered, rams, matches with a
 * ram knockout, abilities, reloads) and their think time.
 */
import { playExpertMatch, reportLine, summarise, type ExpertMatch } from "./royale-expert";
import type { royale } from "../src/index";

const seeds = Number(process.argv[2] ?? 100);
const levels = (process.argv[3] ?? "easy,medium,hard").split(",") as royale.BotDifficulty[];
const first = Number(process.argv[4] ?? 1);
for (const level of levels) {
  const matches: ExpertMatch[] = [];
  for (let seed = first; seed < first + seeds; seed += 1) matches.push(playExpertMatch(seed, level));
  console.log(reportLine(summarise(level, matches)));
}
