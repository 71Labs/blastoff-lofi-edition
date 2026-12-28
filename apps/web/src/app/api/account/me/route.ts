/**
 * GET /api/account/me: { account, google, passkey }: who is signed in (null when nobody is) and
 * which ways in work here. PATCH { name }: changes the name.
 */
import { getAccount, publicAccount, renameAccount } from "@/server/accounts/accounts";
import { accountsReady, getAccountDeps, requireAccount, requireAccounts } from "@/server/accounts/deps";
import { accountSessionOf } from "@/server/accounts/session";
import { isSameSite } from "@/server/cookies";
import { HttpError, handle, json, readJson } from "@/server/http";
import { LIMITS, enforceLimit } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

export const GET = handle("account/me", async (request: Request) => {
  const deps = getAccountDeps();
  if (!accountsReady(deps)) return json({ account: null, google: false, passkey: false });
  const session = accountSessionOf(request, deps.sessionSecret, deps.now());
  const account = session ? await getAccount(deps.store, session.accountId) : null;
  return json({ account: account ? publicAccount(account) : null, google: deps.google !== null || deps.devGoogle, passkey: true });
});

export const PATCH = handle("account/me", async (request: Request) => {
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Change your name from the game itself.");
  const deps = requireAccounts();
  const account = await requireAccount(deps, request);
  await enforceLimit(deps.store, deps.sessionSecret, LIMITS.rename, account.id, deps.now());
  const { name } = await readJson(request, 2_048);
  return json({ account: publicAccount(await renameAccount(deps.store, account, name)) });
});
