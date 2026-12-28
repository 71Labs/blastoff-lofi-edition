/**
 * GET /api/account/google/callback: where Google sends people back. Checks `state` against its
 * cookie, trades `code` (with the PKCE verifier) for the ID token, verifies it, finds or makes the
 * account and sets the session. Always ends on the page the sign-in started from, with ?account=ok
 * or what went wrong for the game to say. Never logs a code or a token.
 */
import { signInWithGoogle } from "@/server/accounts/accounts";
import { accountsReady, getAccountDeps, limitByIp, limitNewAccounts } from "@/server/accounts/deps";
import { GOOGLE_CALLBACK_PATH, exchangeGoogleCode, verifyGoogleIdToken } from "@/server/accounts/google";
import {
  GOOGLE_COOKIE_PATH,
  GOOGLE_NONCE_COOKIE,
  GOOGLE_RETURN_COOKIE,
  GOOGLE_STATE_COOKIE,
  GOOGLE_VERIFIER_COOKIE,
  accountReturnUrl,
  accountSessionCookie,
  signAccountSession,
  type SignInOutcome,
} from "@/server/accounts/session";
import { clearCookie, isHttps, readCookies, redirect, requestOrigin, tokensMatch } from "@/server/cookies";
import { HttpError } from "@/server/http";
import { LIMITS } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const deps = getAccountDeps();
  const origin = requestOrigin(request);
  const secure = isHttps(origin);
  const cookies = readCookies(request);
  // Used once: cleared on every way out.
  const cleared = [GOOGLE_STATE_COOKIE, GOOGLE_VERIFIER_COOKIE, GOOGLE_NONCE_COOKIE, GOOGLE_RETURN_COOKIE].map((name) => clearCookie(name, GOOGLE_COOKIE_PATH, secure));
  const back = (outcome: SignInOutcome, session: string[] = []) => redirect(accountReturnUrl(origin, cookies.get(GOOGLE_RETURN_COOKIE), outcome), [...cleared, ...session]);

  if (!accountsReady(deps) || !deps.google) return back("unavailable");
  const params = new URL(request.url).searchParams;
  const state = params.get("state") ?? "";
  const verifier = cookies.get(GOOGLE_VERIFIER_COOKIE) ?? "";
  const nonce = cookies.get(GOOGLE_NONCE_COOKIE) ?? "";
  try {
    await limitByIp(deps, LIMITS.google, request);
    if (!verifier || !nonce || !tokensMatch(state, cookies.get(GOOGLE_STATE_COOKIE) ?? "")) return back("expired");
    if (params.has("error")) return back(params.get("error") === "access_denied" ? "denied" : "failed");
    const code = params.get("code") ?? "";
    if (!code || code.length > 2_048) return back("failed");
    const idToken = await exchangeGoogleCode(deps.fetch, deps.google, { code, verifier, redirectUri: `${origin}${GOOGLE_CALLBACK_PATH}` });
    const identity = await verifyGoogleIdToken(idToken, { clientId: deps.google.clientId, nonce, nowMs: deps.now(), fetch: deps.fetch, jwks: deps.jwks });
    const account = await signInWithGoogle(deps.store, identity, { nowMs: deps.now(), beforeCreate: limitNewAccounts(deps, request) });
    return back("ok", [accountSessionCookie(signAccountSession(deps.sessionSecret, account.id, deps.now()), secure)]);
  } catch (error) {
    if (error instanceof HttpError && (error.status === 429 || error.status === 409)) return back("busy");
    // The message names the step that failed, never a token (GoogleAuthError).
    console.error(`[account/google/callback] ${error instanceof Error ? error.message : "failed"}`);
    return back("failed");
  }
}
