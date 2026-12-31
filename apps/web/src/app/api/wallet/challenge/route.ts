/** POST /api/wallet/challenge: { message } for a wallet to sign, for this account only (server/accounts/wallet.ts). */
import { requireAccount, requireAccounts } from "@/server/accounts/deps";
import { walletChallenge } from "@/server/accounts/wallet";
import { isSameSite, requestOrigin } from "@/server/cookies";
import { HttpError, handle, json } from "@/server/http";
import { LIMITS, enforceLimit } from "@/server/rate-limit";
import { requireFeature } from "@/server/settings";

export const dynamic = "force-dynamic";

export const POST = handle("wallet/challenge", async (request: Request) => {
  requireFeature("miner");
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Link a wallet from the game itself.");
  const deps = requireAccounts();
  const { id } = await requireAccount(deps, request);
  await enforceLimit(deps.store, deps.sessionSecret, LIMITS.walletWrite, id, deps.now());
  return json({ message: walletChallenge(deps.sessionSecret, requestOrigin(request), id, deps.now()) });
});
