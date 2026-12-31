/**
 * POST /api/account/passkey { message, signature, credentialId?, secondSignature? }: signs in with a
 * passkey. The message is the challenge's, signed; the first sign-in makes the account. `credentialId`
 * (unpadded base64url) puts the passkey in the registry, so the next device asks once.
 *
 * An account with a second lock answers 401 second_key_needed and the wrapped key; the browser opens
 * it, signs the same message with it, and sends both signatures.
 */
import { publicAccount, signInWithPasskey } from "@/server/accounts/accounts";
import { proveSignIn } from "@/server/accounts/challenges";
import { limitByIp, limitNewAccounts, requireAccounts } from "@/server/accounts/deps";
import { openSession } from "@/server/accounts/open-session";
import { parseCredentialId, registerPasskey } from "@/server/accounts/passkeys";
import { isSameSite, requestOrigin } from "@/server/cookies";
import { HttpError, handle, json, readJson } from "@/server/http";
import { LIMITS } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

export const POST = handle("account/passkey", async (request: Request) => {
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Sign in from the game itself.");
  const deps = requireAccounts();
  await limitByIp(deps, LIMITS.passkey, request);
  const body = await readJson(request, 16_384);
  const credentialId = body.credentialId === undefined ? null : parseCredentialId(body.credentialId);
  const origin = requestOrigin(request);
  const nowMs = deps.now();
  const keys = await proveSignIn(deps.store, deps.sessionSecret, { message: body.message, signature: body.signature, secondSignature: body.secondSignature, origin, nowMs });
  const account = await signInWithPasskey(deps.store, keys[0]!, { nowMs, beforeCreate: limitNewAccounts(deps, request) });
  if (credentialId) await registerPasskey(deps.store, credentialId, keys[0]!, nowMs);
  return json({ account: publicAccount(account) }, { cookies: [openSession(deps, account, { keys }, origin, nowMs)] });
});
