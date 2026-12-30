/**
 * POST /api/matches { ticket, setup, inputs }: plays a finished match again and puts it on the
 * leaderboard (server/matches.ts). Answers { counted: { place, knockouts, ticks } }, or
 * { again: true } for one that has been counted. 422 says why one doesn't count.
 */
import { requireAccount, requireAccounts } from "@/server/accounts/deps";
import { isSameSite } from "@/server/cookies";
import { HttpError, handle, json, readJson } from "@/server/http";
import { MATCH_MAX_BYTES, countMatch } from "@/server/matches";
import { LIMITS, enforceLimit } from "@/server/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = handle("matches", async (request: Request) => {
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Play from the game itself.");
  const deps = requireAccounts();
  const account = await requireAccount(deps, request);
  await enforceLimit(deps.store, deps.sessionSecret, LIMITS.match, account.id, deps.now());
  return json(await countMatch(deps.store, deps.sessionSecret, account, await readJson(request, MATCH_MAX_BYTES), deps.now()));
});
