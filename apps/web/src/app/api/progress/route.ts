/**
 * The signed-in player's progress (server/progress.ts).
 *
 * GET: { islandRev, island, records }.
 * PUT { island?, baseRev?, restarted?, batch? }: folds a device's in. Answers the same with `kept`:
 * "yours" when the island sent is now the account's (which isn't sent back), "account" when the
 * account's was further along.
 */
import { requireAccount, requireAccounts } from "@/server/accounts/deps";
import { isSameSite } from "@/server/cookies";
import { HttpError, handle, json, readJson } from "@/server/http";
import { PROGRESS_MAX_BYTES, parseProgressUpdate, readProgress, updateProgress } from "@/server/progress";
import { LIMITS, enforceLimit } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

export const GET = handle("progress", async (request: Request) => {
  const deps = requireAccounts();
  const { id } = await requireAccount(deps, request);
  await enforceLimit(deps.store, deps.sessionSecret, LIMITS.progressRead, id, deps.now());
  const { islandRev, island, records } = await readProgress(deps.store, id);
  return json({ islandRev, island, records, kept: null });
});

export const PUT = handle("progress", async (request: Request) => {
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Save from the game itself.");
  const deps = requireAccounts();
  const { id } = await requireAccount(deps, request);
  await enforceLimit(deps.store, deps.sessionSecret, LIMITS.progressWrite, id, deps.now());
  const update = parseProgressUpdate(await readJson(request, PROGRESS_MAX_BYTES));
  const { progress, kept } = await updateProgress(deps.store, id, update, deps.now());
  return json({ islandRev: progress.islandRev, island: kept === "yours" ? null : progress.island, records: progress.records, kept });
});
