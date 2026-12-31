/** POST /api/account/passkey/challenge: { message } for the device to sign (server/accounts/challenges.ts). */
import { signInChallenge } from "@/server/accounts/challenges";
import { limitByIp, requireAccounts } from "@/server/accounts/deps";
import { isSameSite, requestOrigin } from "@/server/cookies";
import { HttpError, handle, json } from "@/server/http";
import { LIMITS } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

export const POST = handle("account/passkey/challenge", async (request: Request) => {
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Sign in from the game itself.");
  const deps = requireAccounts();
  await limitByIp(deps, LIMITS.passkey, request);
  return json({ message: signInChallenge(deps.sessionSecret, requestOrigin(request), deps.now()) });
});
