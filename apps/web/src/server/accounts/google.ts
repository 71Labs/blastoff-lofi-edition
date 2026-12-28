/**
 * Sign in with Google: OpenID Connect, Authorization Code with PKCE, as a confidential client
 * (docs/accounts.md). No auth library.
 *
 * 1. POST /api/account/google/start makes a random state, nonce and code_verifier, keeps them
 *    in short-lived httpOnly cookies and answers the consent URL (S256 challenge, the nonce).
 * 2. Google sends the browser back to /api/account/google/callback with `code` and `state`.
 *    The state must match its cookie; the code is exchanged (client secret and verifier) for
 *    an ID token, whose RS256 signature is checked against Google's published keys (JWKS,
 *    cached by its max-age) and whose `iss`, `aud`, `exp`, `iat`, `nonce` and
 *    `email_verified` must hold. Nothing else from Google is kept: no access token is used.
 *
 * Scopes: openid email profile. Tokens never reach a log line: failures log the step and the
 * HTTP status only.
 */
import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { tokensMatch } from "../cookies";

/** The Google OAuth web client. */
export interface GoogleAppConfig {
  clientId: string;
  clientSecret: string;
}

/** The S256 code_challenge for a code_verifier. */
export const pkceChallenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

export const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
export const GOOGLE_SCOPES = "openid email profile";
export const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"] as const;
export const GOOGLE_CALLBACK_PATH = "/api/account/google/callback";

const TIMEOUT_MS = 10_000;
/** Clock skew allowed on `exp` and `iat`. */
export const ID_TOKEN_SKEW_MS = 60_000;
/** JWKS kept at most this long whatever its max-age says, and at least this long. */
const JWKS_MAX_MS = 24 * 3_600_000;
const JWKS_MIN_MS = 5 * 60_000;
/** An unknown key id refetches the keys at most this often (Google rotates them rarely). */
const JWKS_REFETCH_MS = 60_000;

/** The Google identity an account keeps: nothing else from the ID token. */
export interface GoogleIdentity {
  /** Google's stable user id. */
  sub: string;
  email: string;
  name: string;
  picture: string | null;
}

/** A failed step against Google. The message names the step and status, never a token. */
export class GoogleAuthError extends Error {
  constructor(
    readonly step: "token" | "jwks" | "id_token",
    readonly status: number | null,
    /** Why, in a few words (Google's error code, or the claim that failed): never a token. */
    readonly reason: string | null = null,
  ) {
    super(`Google ${step} failed${status === null ? "" : ` (HTTP ${status})`}${reason ? `: ${reason}` : ""}`);
    this.name = "GoogleAuthError";
  }
}

export function googleAuthorizeUrl(google: GoogleAppConfig, options: { redirectUri: string; state: string; verifier: string; nonce: string }): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: google.clientId,
    redirect_uri: options.redirectUri,
    scope: GOOGLE_SCOPES,
    state: options.state,
    nonce: options.nonce,
    code_challenge: pkceChallenge(options.verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `${GOOGLE_AUTHORIZE_URL}?${params}`;
}

/** Google's error code from a failed token reply (`error`, `error_description`), single line. */
function googleReason(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  const parts = [b.error, b.error_description].filter((v): v is string => typeof v === "string" && v.length > 0).map((v) => v.replace(/[\r\n\t]+/g, " "));
  return parts.length ? parts.join(" | ").slice(0, 200) : null;
}

/** Trades the authorization code for the ID token (client_secret_post, with the PKCE verifier). */
export async function exchangeGoogleCode(fetchFn: typeof fetch, google: GoogleAppConfig, input: { code: string; verifier: string; redirectUri: string }): Promise<string> {
  let response: Response;
  try {
    response = await fetchFn(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: input.code,
        redirect_uri: input.redirectUri,
        code_verifier: input.verifier,
        client_id: google.clientId,
        client_secret: google.clientSecret,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new GoogleAuthError("token", null);
  }
  const body = (await response.json().catch(() => null)) as { id_token?: unknown } | null;
  // A failed reply carries an error code, never a token.
  if (!response.ok) throw new GoogleAuthError("token", response.status, googleReason(body));
  if (typeof body?.id_token !== "string" || !body.id_token || body.id_token.length > 8_192) throw new GoogleAuthError("token", response.status, "no id_token");
  return body.id_token;
}

/* -------------------------------------------------------------------- JWKS */

interface RsaJwk {
  kid?: string;
  kty?: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

/** Google's ID-token signing keys by key id, refetched when they expire or an unknown id shows up. */
export class JwksCache {
  #keys = new Map<string, KeyObject>();
  #expiresAtMs = 0;
  #fetchedAtMs = 0;

  async key(fetchFn: typeof fetch, kid: string, nowMs: number): Promise<KeyObject | null> {
    const fresh = nowMs < this.#expiresAtMs;
    if (fresh && this.#keys.has(kid)) return this.#keys.get(kid)!;
    if (fresh && nowMs - this.#fetchedAtMs < JWKS_REFETCH_MS) return null;
    await this.#refresh(fetchFn, nowMs);
    return this.#keys.get(kid) ?? null;
  }

  async #refresh(fetchFn: typeof fetch, nowMs: number): Promise<void> {
    let response: Response;
    try {
      response = await fetchFn(GOOGLE_JWKS_URL, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new GoogleAuthError("jwks", null);
    }
    const body = (await response.json().catch(() => null)) as { keys?: unknown } | null;
    if (!response.ok || !Array.isArray(body?.keys)) throw new GoogleAuthError("jwks", response.status);
    const keys = new Map<string, KeyObject>();
    for (const raw of body.keys as RsaJwk[]) {
      if (typeof raw !== "object" || raw === null || raw.kty !== "RSA" || typeof raw.kid !== "string" || (raw.use && raw.use !== "sig")) continue;
      try {
        keys.set(raw.kid, createPublicKey({ key: { kty: "RSA", n: raw.n, e: raw.e }, format: "jwk" }));
      } catch {
        // A malformed key is skipped; a token signed with it fails as an unknown key.
      }
    }
    const maxAge = /max-age=(\d+)/i.exec(response.headers.get("cache-control") ?? "");
    const ttl = maxAge ? Math.min(JWKS_MAX_MS, Math.max(JWKS_MIN_MS, Number(maxAge[1]) * 1000)) : JWKS_MIN_MS;
    this.#keys = keys;
    this.#fetchedAtMs = nowMs;
    this.#expiresAtMs = nowMs + ttl;
  }
}

/* ---------------------------------------------------------------- ID token */

function decodePart(part: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Display name: invisible characters out, whitespace collapsed, at most 80 characters. */
function cleanName(raw: unknown, fallback: string): string {
  const name = typeof raw === "string" ? raw.replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/g, " ").trim() : "";
  return [...(name || fallback)].slice(0, 80).join("");
}

/** Only Google's own image hosts, over https. */
export function cleanPictureUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 1024) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  return url.protocol === "https:" && /(^|\.)googleusercontent\.com$/.test(url.hostname) ? url.toString() : null;
}

const SUB = /^[A-Za-z0-9_-]{1,255}$/;
const EMAIL = /^[^\s@]{1,200}@[^\s@]{1,200}$/;

/**
 * The identity in a Google ID token, once its signature (RS256, Google's JWKS) and claims
 * check out: `iss` is Google, `aud` is our client id, `exp` hasn't passed and `iat` isn't in
 * the future (each with ID_TOKEN_SKEW_MS), `nonce` is the one this sign-in sent and
 * `email_verified` is true. Throws GoogleAuthError("id_token", …) otherwise.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  options: { clientId: string; nonce: string; nowMs: number; fetch: typeof fetch; jwks: JwksCache },
): Promise<GoogleIdentity> {
  const fail = (reason: string) => new GoogleAuthError("id_token", null, reason);
  const parts = idToken.split(".");
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) throw fail("malformed");
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  const header = decodePart(headerPart);
  const claims = decodePart(payloadPart);
  if (!header || !claims) throw fail("malformed");
  if (header.alg !== "RS256" || typeof header.kid !== "string" || header.kid.length > 128) throw fail("unsupported key");
  const key = await options.jwks.key(options.fetch, header.kid, options.nowMs);
  if (!key) throw fail("unknown key");
  const signed = verify("RSA-SHA256", Buffer.from(`${headerPart}.${payloadPart}`), key, Buffer.from(signaturePart, "base64url"));
  if (!signed) throw fail("bad signature");

  if (typeof claims.iss !== "string" || !(GOOGLE_ISSUERS as readonly string[]).includes(claims.iss)) throw fail("iss");
  const aud = claims.aud;
  if (!(aud === options.clientId || (Array.isArray(aud) && aud.includes(options.clientId)))) throw fail("aud");
  if (Array.isArray(aud) && aud.length > 1 && claims.azp !== options.clientId) throw fail("azp");
  if (typeof claims.exp !== "number" || claims.exp * 1000 + ID_TOKEN_SKEW_MS <= options.nowMs) throw fail("exp");
  if (typeof claims.iat !== "number" || claims.iat * 1000 - ID_TOKEN_SKEW_MS > options.nowMs) throw fail("iat");
  if (typeof claims.nonce !== "string" || !tokensMatch(claims.nonce, options.nonce)) throw fail("nonce");
  if (claims.email_verified !== true && claims.email_verified !== "true") throw fail("email_verified");
  if (typeof claims.sub !== "string" || !SUB.test(claims.sub)) throw fail("sub");
  if (typeof claims.email !== "string" || claims.email.length > 320 || !EMAIL.test(claims.email)) throw fail("email");
  const email = claims.email.toLowerCase();
  return { sub: claims.sub, email, name: cleanName(claims.name, email.split("@")[0]!), picture: cleanPictureUrl(claims.picture) };
}

/**
 * Dev sign-in only: a stand-in Google identity for `email` (default dev@blastoff.local), with
 * a stable made-up `sub`, so the same email is the same account every time.
 */
export function devGoogleIdentity(rawEmail: unknown): GoogleIdentity {
  const email = typeof rawEmail === "string" && rawEmail.length <= 120 && EMAIL.test(rawEmail.trim()) ? rawEmail.trim().toLowerCase() : "dev@blastoff.local";
  const digest = createHash("sha256").update(`dev-google-user/${email}`).digest();
  const sub = `9${(digest.readBigUInt64BE(0) % 10n ** 18n).toString().padStart(18, "0")}`;
  const local = email.split("@")[0]!;
  return { sub, email, name: `Dev ${local[0]!.toUpperCase()}${local.slice(1)}`, picture: null };
}
