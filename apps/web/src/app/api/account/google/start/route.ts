/**
 * POST /api/account/google/start { return? }: begins "Continue with Google" and answers { url } for
 * the browser to go to. Keeps a random state, nonce and PKCE verifier in 10-minute cookies; Google
 * sends the browser back to /api/account/google/callback, which ends on `return`.
 *
 * A dev server with no Google client signs in a stand-in account at once and answers the return page.
 */
import { signInWithGoogle } from "@/server/accounts/accounts";
import { limitByIp, limitNewAccounts, requireAccounts } from "@/server/accounts/deps";
import { openSession } from "@/server/accounts/open-session";
import { GOOGLE_CALLBACK_PATH, devGoogleIdentity, googleAuthorizeUrl } from "@/server/accounts/google";
import {
  GOOGLE_COOKIE_PATH,
  GOOGLE_COOKIE_TTL_SECONDS,
  GOOGLE_NONCE_COOKIE,
  GOOGLE_RETURN_COOKIE,
  GOOGLE_STATE_COOKIE,
  GOOGLE_VERIFIER_COOKIE,
  accountReturnPath,
  accountReturnUrl,
} from "@/server/accounts/session";
import { isHttps, isSameSite, randomToken, requestOrigin, serializeCookie } from "@/server/cookies";
import { HttpError, handle, json, readJson } from "@/server/http";
import { LIMITS } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

export const POST = handle("account/google/start", async (request: Request) => {
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Sign in from the game itself.");
  const deps = requireAccounts();
  await limitByIp(deps, LIMITS.google, request);
  const body = await readJson(request, 2_048);
  const back = accountReturnPath(body.return);
  const origin = requestOrigin(request);
  const secure = isHttps(origin);

  if (!deps.google && deps.devGoogle) {
    const identity = devGoogleIdentity(body.devEmail);
    const account = await signInWithGoogle(deps.store, identity, { nowMs: deps.now(), beforeCreate: limitNewAccounts(deps, request) });
    return json({ url: accountReturnUrl("", back, "ok") }, { cookies: [openSession(deps, account, { google: identity.sub }, origin, deps.now())] });
  }
  if (!deps.google) throw new HttpError(503, "unavailable", "Google sign-in isn’t switched on here yet.");

  const state = randomToken(24);
  const nonce = randomToken(24);
  const verifier = randomToken(48);
  const cookie = (name: string, value: string) => serializeCookie(name, value, { maxAge: GOOGLE_COOKIE_TTL_SECONDS, path: GOOGLE_COOKIE_PATH, secure });
  return json(
    { url: googleAuthorizeUrl(deps.google, { redirectUri: `${origin}${GOOGLE_CALLBACK_PATH}`, state, verifier, nonce }) },
    { cookies: [cookie(GOOGLE_STATE_COOKIE, state), cookie(GOOGLE_VERIFIER_COOKIE, verifier), cookie(GOOGLE_NONCE_COOKIE, nonce), cookie(GOOGLE_RETURN_COOKIE, back)] },
  );
});
