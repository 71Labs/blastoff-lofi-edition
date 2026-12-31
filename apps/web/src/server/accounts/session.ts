/**
 * The account cookies (docs/accounts.md):
 *
 * - `bo_account`: who is signed in, by passkey or Google. `<payload>.<mac>`, both base64url: the
 *   payload is JSON { v, sub (account id), exp (unix seconds) }, the MAC an HMAC-SHA256 of the
 *   payload text with ACCOUNT_SESSION_SECRET. 30 days. Nothing else about the account is in it.
 *   Its name, format and secret are the ones the game has always used, so nobody is signed out.
 * - `bo_google_*`: the OAuth state, PKCE verifier, OpenID nonce and the page to come back to,
 *   between /api/account/google/start and the callback. 10 minutes, on that path only.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { readCookies, serializeCookie } from "../cookies";

export const ACCOUNT_ID = /^[A-Za-z0-9_-]{8,64}$/;

export const ACCOUNT_COOKIE = "bo_account";
export const GOOGLE_STATE_COOKIE = "bo_google_state";
export const GOOGLE_VERIFIER_COOKIE = "bo_google_verifier";
export const GOOGLE_NONCE_COOKIE = "bo_google_nonce";
export const GOOGLE_RETURN_COOKIE = "bo_google_return";
export const GOOGLE_COOKIE_PATH = "/api/account/google";
export const GOOGLE_COOKIE_TTL_SECONDS = 10 * 60;

export const ACCOUNT_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

export interface AccountSession {
  accountId: string;
  /** Unix seconds. */
  expiresAt: number;
}

const b64url = (data: Buffer | string) => Buffer.from(data).toString("base64url");

function mac(secret: string, payload: string): Buffer {
  return createHmac("sha256", secret).update(`blastoff-account-session-v1.${payload}`).digest();
}

/** Used by openSession (open-session.ts) and nothing else. The cookie value for `accountId`'s session, ending `ttlSeconds` from `nowMs`. */
export function signAccountSession(secret: string, accountId: string, nowMs: number, ttlSeconds = ACCOUNT_SESSION_TTL_SECONDS): string {
  if (!ACCOUNT_ID.test(accountId)) throw new Error("Session account id is malformed");
  const payload = b64url(JSON.stringify({ v: 1, sub: accountId, exp: Math.floor(nowMs / 1000) + ttlSeconds }));
  return `${payload}.${b64url(mac(secret, payload))}`;
}

/** The session in a cookie value, or null when it is missing, tampered with, malformed or expired. */
export function verifyAccountSession(secret: string | null, value: string | null | undefined, nowMs: number): AccountSession | null {
  if (!secret || !value || value.length > 1024) return null;
  const dot = value.indexOf(".");
  if (dot <= 0 || dot !== value.lastIndexOf(".")) return null;
  const payload = value.slice(0, dot);
  const given = Buffer.from(value.slice(dot + 1), "base64url");
  const expected = mac(secret, payload);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  let data: unknown;
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const { v, sub, exp } = data as Record<string, unknown>;
  if (v !== 1 || typeof sub !== "string" || !ACCOUNT_ID.test(sub)) return null;
  if (typeof exp !== "number" || !Number.isSafeInteger(exp) || exp * 1000 <= nowMs) return null;
  return { accountId: sub, expiresAt: exp };
}

/** The account session the request's `bo_account` cookie carries, or null. */
export function accountSessionOf(request: Request, secret: string | null, nowMs: number): AccountSession | null {
  return verifyAccountSession(secret, readCookies(request).get(ACCOUNT_COOKIE), nowMs);
}

export const accountSessionCookie = (value: string, secure: boolean) => serializeCookie(ACCOUNT_COOKIE, value, { maxAge: ACCOUNT_SESSION_TTL_SECONDS, path: "/", secure });

/* ------------------------------------------------------------------ return */

/** The pages a Google sign-in may come back to. */
const RETURN_PATHS: readonly string[] = ["/", "/hub", "/play", "/play/royale", "/royale", "/world", "/thaw"];

/** Where a Google sign-in comes back to: one of the game's own pages, else the front page. */
export function accountReturnPath(raw: unknown): string {
  return typeof raw === "string" && RETURN_PATHS.includes(raw) ? raw : "/";
}

/** How a sign-in ended, on the page it came back to: "ok", or what went wrong. */
export type SignInOutcome = "ok" | "denied" | "expired" | "failed" | "unavailable" | "busy";

export const accountReturnUrl = (origin: string, path: unknown, outcome: SignInOutcome) => `${origin}${accountReturnPath(path)}?account=${outcome}`;
