/**
 * The Thaw's one route: Hashi's rules, your deposit address and the deposit you're following
 * (server/bitcoin/thaw.ts). Test networks only. It reads; it can't sign or send.
 *
 * GET. PUT { txid, digest? }: follow a Bitcoin transaction, or note the Sui one that told Hashi.
 * DELETE: stop following. Each answers a ThawAnswer (game/thaw/answer.ts).
 */
import { requireAccount, requireAccounts } from "@/server/accounts/deps";
import { readWallet } from "@/server/accounts/wallet";
import { clearThaw, readThaw, saveThaw } from "@/server/bitcoin/thaw";
import { isSameSite } from "@/server/cookies";
import { HttpError, handle, json, readJson } from "@/server/http";
import { LIMITS, enforceLimit } from "@/server/rate-limit";
import { requireFeature } from "@/server/settings";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const route = (change?: (enter: { store: Parameters<typeof clearThaw>[0]; id: string; wallet: string | null; nowMs: number }, request: Request) => Promise<void>) =>
  handle("thaw", async (request: Request) => {
    requireFeature("thaw");
    if (change && !isSameSite(request)) throw new HttpError(403, "forbidden", "Use the Thaw from the game itself.");
    const deps = requireAccounts();
    const { id } = await requireAccount(deps, request);
    await enforceLimit(deps.store, deps.sessionSecret, LIMITS.thaw, id, deps.now());
    const wallet = (await readWallet(deps.store, id))?.address ?? null;
    await change?.({ store: deps.store, id, wallet, nowMs: deps.now() }, request);
    return json(await readThaw(deps.store, id, wallet, deps.now()));
  });

export const GET = route();
export const PUT = route(async ({ store, id, wallet, nowMs }, request) => {
  const { txid, digest } = await readJson(request, 512);
  await saveThaw(store, id, wallet, { txid, digest }, nowMs);
});
export const DELETE = route(({ store, id }) => clearThaw(store, id));
