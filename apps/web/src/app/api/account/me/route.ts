/**
 * GET /api/account/me: { account, google, passkey, secondLock }: who is signed in (null when nobody is),
 * which ways in work here, and whether a second lock can be turned on. PATCH { name }: changes the name.
 */
import { publicAccount, renameAccount } from "@/server/accounts/accounts";
import { accountsReady, getAccountDeps, requireAccount, requireAccounts, signedInAccount } from "@/server/accounts/deps";
import { isSameSite } from "@/server/cookies";
import { HttpError, handle, json, readJson } from "@/server/http";
import { LIMITS, enforceLimit } from "@/server/rate-limit";
import { settings } from "@/server/settings";

export const dynamic = "force-dynamic";

export const GET = handle("account/me", async (request: Request) => {
  const deps = getAccountDeps();
  if (!accountsReady(deps)) return json({ account: null, google: false, passkey: false, secondLock: false });
  const account = await signedInAccount(deps, request);
  return json({ account: account ? publicAccount(account) : null, google: deps.google !== null || deps.devGoogle, passkey: true, secondLock: settings().secondLock });
});

export const PATCH = handle("account/me", async (request: Request) => {
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Change your name from the game itself.");
  const deps = requireAccounts();
  const account = await requireAccount(deps, request);
  await enforceLimit(deps.store, deps.sessionSecret, LIMITS.rename, account.id, deps.now());
  const { name } = await readJson(request, 2_048);
  return json({ account: publicAccount(await renameAccount(deps.store, account, name)) });
});
