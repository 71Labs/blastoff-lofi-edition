/** POST /api/matches/ticket { mode, rules }: { ticket, seed } for a ranked match about to start (server/matches.ts). */
import { requireAccount, requireAccounts } from "@/server/accounts/deps";
import { isSameSite } from "@/server/cookies";
import { HttpError, handle, json, readJson } from "@/server/http";
import { issueTicket, parseMode } from "@/server/matches";
import { LIMITS, enforceLimit } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

export const POST = handle("matches/ticket", async (request: Request) => {
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Play from the game itself.");
  const deps = requireAccounts();
  const { id } = await requireAccount(deps, request);
  await enforceLimit(deps.store, deps.sessionSecret, LIMITS.matchTicket, id, deps.now());
  const { mode, rules } = await readJson(request, 1_024);
  return json(issueTicket(deps.sessionSecret, id, parseMode(mode), rules, deps.now()));
});
