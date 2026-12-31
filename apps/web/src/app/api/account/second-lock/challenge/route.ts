/**
 * POST /api/account/second-lock/challenge { action: "add", commitment } or { action: "remove" }:
 * { message } for both keys to sign (server/accounts/challenges.ts). Signed in only.
 */
import { lockChallenge } from "@/server/accounts/challenges";
import { requireAccount, requireAccounts } from "@/server/accounts/deps";
import { COMMITMENT, requirePasskeyAccount } from "@/server/accounts/second-lock";
import { isSameSite, requestOrigin } from "@/server/cookies";
import { HttpError, badRequest, handle, json, readJson } from "@/server/http";
import { LIMITS, enforceLimit } from "@/server/rate-limit";
import { requireFeature } from "@/server/settings";

export const dynamic = "force-dynamic";

export const POST = handle("account/second-lock/challenge", async (request: Request) => {
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Change your lock from the game itself.");
  const deps = requireAccounts();
  const account = await requireAccount(deps, request);
  await enforceLimit(deps.store, deps.sessionSecret, LIMITS.secondLock, account.id, deps.now());
  requirePasskeyAccount(account);
  const { action, commitment } = await readJson(request, 1_024);
  const message = (change: Parameters<typeof lockChallenge>[1]) => json({ message: lockChallenge(deps.sessionSecret, change, account.id, requestOrigin(request), deps.now()) });
  // Taking a lock off works even where new ones are switched off, or nobody could.
  if (action === "remove") return message({ action });
  if (action !== "add" || typeof commitment !== "string" || !COMMITMENT.test(commitment)) throw badRequest("action must be add, with a commitment, or remove");
  requireFeature("secondLock");
  return message({ action, commitment });
});
