/**
 * Helpers for the route handlers under src/app/api: JSON in and out, typed errors and the
 * caller's IP. An error meant for the player carries its own words; anything else answers a bare
 * "Something went wrong" with an id, and its message goes to the server log only.
 */
import { randomUUID } from "node:crypto";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const badRequest = (message: string) => new HttpError(400, "bad_request", message);

/** A JSON response, never cached unless `headers` says how; `cookies` are Set-Cookie values. */
export function json(body: unknown, init: { status?: number; headers?: Record<string, string>; cookies?: readonly string[] } = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
  for (const cookie of init.cookies ?? []) headers.append("set-cookie", cookie);
  return new Response(JSON.stringify(body), { status: init.status ?? 200, headers });
}

export function errorResponse(error: unknown, route: string): Response {
  if (error instanceof HttpError) {
    const retry = error.details?.retryAfterSeconds;
    return json(
      { error: error.code, message: error.message, ...(error.details ?? {}) },
      { status: error.status, headers: typeof retry === "number" ? { "retry-after": String(retry) } : {} },
    );
  }
  const requestId = randomUUID();
  console.error(`[${route}] ${requestId} ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
  return json({ error: "internal", message: "Something went wrong on our side. Try again in a moment.", requestId }, { status: 500 });
}

/** Wraps a handler so every failure becomes a JSON error. */
export function handle<A extends unknown[]>(route: string, fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (error) {
      return errorResponse(error, route);
    }
  };
}

/** Reads a JSON object body of at most `maxBytes`, stopping as soon as it runs over. */
export async function readJson(request: Request, maxBytes: number): Promise<Record<string, unknown>> {
  const tooLarge = () => new HttpError(413, "too_large", `The body is over ${maxBytes} bytes`);
  if (Number(request.headers.get("content-length") ?? "0") > maxBytes) throw tooLarge();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  let value: unknown;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw badRequest("The body isn’t valid JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw badRequest("The body must be a JSON object");
  return value as Record<string, unknown>;
}

/**
 * The caller's IP, for rate limits. Only what the platform sets is trusted: Vercel's own header,
 * then x-real-ip, then the last x-forwarded-for hop (the first is whatever the caller claims).
 */
export function clientIp(request: Request): string {
  const vercel = request.headers.get("x-vercel-forwarded-for");
  if (vercel) return vercel.split(",")[0]!.trim();
  const real = request.headers.get("x-real-ip");
  if (real) return real.trim();
  return request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";
}
