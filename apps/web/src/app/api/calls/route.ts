/**
 * Storm Calls (server/calls), 404 unless it's switched on.
 *
 * GET: { nowMs, state, markets, last }: the open lines, the same for everyone, signed in or not. The
 *   edge keeps it for two seconds and it touches no account, so watching costs next to nothing.
 * GET ?yours: { nowMs, yours }: your calls and points, settling what has settled.
 * POST { market, side }: { nowMs, call, yours }: makes a call. The server's clock and the chain's chance.
 */
import { requireAccount, requireAccounts } from "@/server/accounts/deps";
import { makeCall, parseCall, yourCalls } from "@/server/calls/calls";
import { getMarkets } from "@/server/calls/markets";
import { isSameSite } from "@/server/cookies";
import { HttpError, handle, json, readJson } from "@/server/http";
import { LIMITS, enforceLimit } from "@/server/rate-limit";
import { requireFeature } from "@/server/settings";

export const dynamic = "force-dynamic";

export const GET = handle("calls", async (request: Request) => {
  requireFeature("calls");
  if (!new URL(request.url).searchParams.has("yours")) {
    const answer = await getMarkets().read();
    return json({ nowMs: Date.now(), ...answer }, { headers: { "cache-control": "public, max-age=0, s-maxage=2" } });
  }
  const deps = requireAccounts();
  const { id } = await requireAccount(deps, request);
  await enforceLimit(deps.store, deps.sessionSecret, LIMITS.callsRead, id, deps.now());
  return json({ nowMs: deps.now(), yours: await yourCalls(deps.store, getMarkets(), id, deps.now()) });
});

export const POST = handle("calls", async (request: Request) => {
  requireFeature("calls");
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Make your call from the game itself.");
  const deps = requireAccounts();
  const { id } = await requireAccount(deps, request);
  await enforceLimit(deps.store, deps.sessionSecret, LIMITS.call, id, deps.now());
  const wanted = parseCall(await readJson(request, 1_024));
  const call = await makeCall(deps.store, getMarkets(), id, wanted, deps.now);
  return json({ nowMs: deps.now(), call, yours: await yourCalls(deps.store, getMarkets(), id, deps.now()) });
});
