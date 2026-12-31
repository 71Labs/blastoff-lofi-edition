/**
 * The signed-in player's linked Sui wallet, and what it earned (server/accounts/wallet.ts,
 * server/bitcoin/holdings.ts). Only its owner is ever told the address.
 *
 * Every method answers { wallet, miner, checkedAtMs, wears, wearing, thaw }: `miner` is "held",
 * "none" or "unknown" (null with no wallet), `wears` what they chose, `wearing` whether they do.
 *
 * GET. POST { message, signature, address }: links. PATCH { wears } or { check: true }: chooses the
 * look, or reads the balance again now. DELETE: unlinks.
 */
import { requireAccount, requireAccounts, type ReadyDeps } from "@/server/accounts/deps";
import { linkWallet, readWallet, unlinkWallet, verifyWalletLink, wearMiner, type LinkedWallet } from "@/server/accounts/wallet";
import { readHolding } from "@/server/bitcoin/holdings";
import { isSameSite, requestOrigin } from "@/server/cookies";
import { HttpError, badRequest, handle, json, readJson } from "@/server/http";
import { LIMITS, enforceLimit, type Limit } from "@/server/rate-limit";
import { requireFeature, settings } from "@/server/settings";

export const dynamic = "force-dynamic";

async function enter(request: Request, limit: Limit) {
  requireFeature("miner");
  if (request.method !== "GET" && !isSameSite(request)) throw new HttpError(403, "forbidden", "Change your wallet from the game itself.");
  const deps = requireAccounts();
  const account = await requireAccount(deps, request);
  await enforceLimit(deps.store, deps.sessionSecret, limit, account.id, deps.now());
  return { deps, account };
}

async function answer(deps: ReadyDeps, wallet: LinkedWallet | null, again = false): Promise<Response> {
  const { thaw } = settings();
  if (!wallet) return json({ wallet: null, miner: null, checkedAtMs: null, wears: false, wearing: false, thaw });
  const { state, checkedAtMs } = await readHolding(deps.store, wallet.address, deps.now(), again);
  return json({ wallet: { address: wallet.address }, miner: state, checkedAtMs, wears: wallet.wears, wearing: wallet.wears && state === "held", thaw });
}

export const GET = handle("wallet", async (request: Request) => {
  const { deps, account } = await enter(request, LIMITS.walletRead);
  return answer(deps, await readWallet(deps.store, account.id));
});

export const POST = handle("wallet", async (request: Request) => {
  const { deps, account } = await enter(request, LIMITS.walletWrite);
  const { message, signature, address } = await readJson(request, 20_480);
  const nowMs = deps.now();
  const signer = await verifyWalletLink(deps.store, deps.sessionSecret, { message, signature, address, accountId: account.id, origin: requestOrigin(request), nowMs });
  return answer(deps, await linkWallet(deps.store, account, signer, nowMs));
});

export const PATCH = handle("wallet", async (request: Request) => {
  const { deps, account } = await enter(request, LIMITS.walletWrite);
  const { wears, check } = await readJson(request, 256);
  if (check === true) return answer(deps, await readWallet(deps.store, account.id), true);
  if (typeof wears !== "boolean") throw badRequest("wears must be true or false");
  return answer(deps, await wearMiner(deps.store, account.id, wears));
});

export const DELETE = handle("wallet", async (request: Request) => {
  const { deps, account } = await enter(request, LIMITS.walletWrite);
  await unlinkWallet(deps.store, account.id);
  return answer(deps, null);
});
