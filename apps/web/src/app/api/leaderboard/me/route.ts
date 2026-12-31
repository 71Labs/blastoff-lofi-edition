/** GET /api/leaderboard/me: { key, standings }: which row is yours, and where you are on each board (null: not yet). */
import { requireAccount, requireAccounts } from "@/server/accounts/deps";
import { handle, json } from "@/server/http";
import { openBoards, readStandings, rowKey } from "@/server/leaderboard";
import { LIMITS, enforceLimit } from "@/server/rate-limit";
import { settings } from "@/server/settings";

export const dynamic = "force-dynamic";

export const GET = handle("leaderboard/me", async (request: Request) => {
  const deps = requireAccounts();
  const { id } = await requireAccount(deps, request);
  await enforceLimit(deps.store, deps.sessionSecret, LIMITS.standings, id, deps.now());
  return json({ key: rowKey(id), standings: await readStandings(deps.store, id, openBoards(settings())) });
});
