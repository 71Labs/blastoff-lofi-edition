/**
 * Cookies and origins on plain Request and Response headers, so the routes and their tests share
 * one path. Every cookie set here is HttpOnly and SameSite=Lax, and Secure on https.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

/** Compares two secrets in constant time: hashed first, so not even their lengths leak. */
export function tokensMatch(given: string, expected: string): boolean {
  if (!given || !expected) return false;
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(given), hash(expected));
}

/** Every cookie on the request (the first of a name wins). */
export function readCookies(request: Request): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    if (!name || cookies.has(name)) continue;
    let value = part.slice(eq + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      // Keep it raw: a signature check refuses anything odd.
    }
    cookies.set(name, value);
  }
  return cookies;
}

export function serializeCookie(name: string, value: string, options: { maxAge: number; path: string; secure: boolean }): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${options.path}`, `Max-Age=${Math.max(0, Math.floor(options.maxAge))}`, "HttpOnly", "SameSite=Lax"];
  if (options.maxAge <= 0) parts.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  if (options.secure) parts.push("Secure");
  return parts.join("; ");
}

export const clearCookie = (name: string, path: string, secure: boolean) => serializeCookie(name, "", { maxAge: 0, path, secure });

/** The site's origin for this request, from the host the platform forwards, else the URL. */
export function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host).split(",")[0]!.trim().toLowerCase();
  const forwarded = (request.headers.get("x-forwarded-proto") ?? "").split(",")[0]!.trim().toLowerCase();
  const proto = forwarded === "https" || forwarded === "http" ? forwarded : url.protocol.replace(":", "");
  return /^[a-z0-9.-]+(:\d{1,5})?$/.test(host) ? `${proto}://${host}` : url.origin;
}

export const isHttps = (origin: string) => origin.startsWith("https:");

/**
 * Writes from this site only: a browser's Origin, when it sends one, must be this site, and its
 * Sec-Fetch-Site same-origin. SameSite=Lax already keeps the session off a cross-site POST; this
 * is the second lock (and stops another site signing you in to an account that isn't yours).
 */
export function isSameSite(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin && origin.toLowerCase() !== requestOrigin(request)) return false;
  const site = request.headers.get("sec-fetch-site");
  return !site || site === "same-origin";
}

/** A redirect that can carry cookies. */
export function redirect(location: string, cookies: readonly string[] = []): Response {
  const headers = new Headers({ location, "cache-control": "no-store" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 302, headers });
}
