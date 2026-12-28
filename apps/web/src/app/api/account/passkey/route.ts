/**
 * POST /api/account/passkey { message, signature, credentialId? }: signs in with a passkey. The
 * message is the challenge's, signed; the first sign-in makes the account. `credentialId`
 * (unpadded base64url) puts the passkey in the registry, so the next device asks once.
 */
import { publicAccount, signInWithPasskey } from "@/server/accounts/accounts";
import { limitByIp, limitNewAccounts, requireAccounts } from "@/server/accounts/deps";
import { verifyPasskeySignIn } from "@/server/accounts/passkey";
import { parseCredentialId, registerPasskey } from "@/server/accounts/passkeys";
import { accountSessionCookie, signAccountSession } from "@/server/accounts/session";
import { isHttps, isSameSite, requestOrigin } from "@/server/cookies";
import { HttpError, handle, json, readJson } from "@/server/http";
import { LIMITS } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

export const POST = handle("account/passkey", async (request: Request) => {
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Sign in from the game itself.");
  const deps = requireAccounts();
  await limitByIp(deps, LIMITS.passkey, request);
  const body = await readJson(request, 8_192);
  const credentialId = body.credentialId === undefined ? null : parseCredentialId(body.credentialId);
  const origin = requestOrigin(request);
  const nowMs = deps.now();
  const { publicKey, address } = await verifyPasskeySignIn(deps.store, deps.sessionSecret, { message: body.message, signature: body.signature, origin, nowMs });
  const account = await signInWithPasskey(deps.store, address, { nowMs, beforeCreate: limitNewAccounts(deps, request) });
  if (credentialId) await registerPasskey(deps.store, credentialId, publicKey, nowMs);
  return json({ account: publicAccount(account) }, { cookies: [accountSessionCookie(signAccountSession(deps.sessionSecret, account.id, nowMs), isHttps(origin))] });
});
