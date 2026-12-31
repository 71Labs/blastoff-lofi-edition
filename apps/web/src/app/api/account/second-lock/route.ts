/**
 * POST /api/account/second-lock { message, signature, secondSignature?, wrapped? }: turns the second lock
 * on or off, as the signed message says. Signed in only, with fresh signatures by both keys.
 *
 * - On: `wrapped` is the new key's encrypted copy. The message names it and the new key. Other devices
 *   are signed out.
 * - Off: sent first without `secondSignature`, it answers 401 second_key_needed and the wrapped key,
 *   like signing in does.
 */
import { publicAccount } from "@/server/accounts/accounts";
import { proveLockChange } from "@/server/accounts/challenges";
import { requireAccount, requireAccounts } from "@/server/accounts/deps";
import { openSession } from "@/server/accounts/open-session";
import { addSecondLock, parseWrappedKey, removeSecondLock } from "@/server/accounts/second-lock";
import { refused } from "@/server/accounts/signatures";
import { isSameSite, requestOrigin } from "@/server/cookies";
import { HttpError, handle, json, readJson } from "@/server/http";
import { LIMITS, enforceLimit } from "@/server/rate-limit";
import { requireFeature } from "@/server/settings";

export const dynamic = "force-dynamic";

export const POST = handle("account/second-lock", async (request: Request) => {
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Change your lock from the game itself.");
  const deps = requireAccounts();
  const account = await requireAccount(deps, request);
  const nowMs = deps.now();
  await enforceLimit(deps.store, deps.sessionSecret, LIMITS.secondLock, account.id, nowMs);
  const body = await readJson(request, 16_384);
  const proof = await proveLockChange(deps.store, deps.sessionSecret, { message: body.message, signature: body.signature, secondSignature: body.secondSignature, origin: requestOrigin(request), nowMs });
  if (proof.accountId !== account.id) throw refused();
  if (proof.action === "remove") return json({ account: publicAccount(await removeSecondLock(deps.store, account.id, proof.keys)) });
  requireFeature("secondLock");
  const locked = await addSecondLock(deps.store, account.id, proof, parseWrappedKey(body.wrapped), nowMs);
  // Sessions from before end here (signedInAccount). This one has shown both keys, so it gets a new one.
  return json({ account: publicAccount(locked) }, { cookies: [openSession(deps, locked, { keys: proof.keys }, requestOrigin(request), nowMs)] });
});
