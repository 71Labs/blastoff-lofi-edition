/** POST /api/account/signout: clears the session cookie. */
import { ACCOUNT_COOKIE } from "@/server/accounts/session";
import { clearCookie, isHttps, isSameSite, requestOrigin } from "@/server/cookies";
import { HttpError, handle, json } from "@/server/http";

export const dynamic = "force-dynamic";

export const POST = handle("account/signout", async (request: Request) => {
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Sign out from the game itself.");
  return json({ ok: true }, { cookies: [clearCookie(ACCOUNT_COOKIE, "/", isHttps(requestOrigin(request)))] });
});
