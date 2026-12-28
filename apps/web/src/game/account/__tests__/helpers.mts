/** Requests as the site's own pages make them, and cookies in and out. */
export const ORIGIN = "https://www.playblastoff.fun";
export const SECRET = "test-account-session-secret-0123456789abcdef";

export function request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: { "x-real-ip": "198.51.100.7", ...(method === "GET" ? {} : { origin: ORIGIN, "content-type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export function setCookies(response: Response): Map<string, string> {
  return new Map(
    response.headers.getSetCookie().map((line) => {
      const pair = line.split(";")[0]!;
      const eq = pair.indexOf("=");
      return [pair.slice(0, eq), decodeURIComponent(pair.slice(eq + 1))];
    }),
  );
}

export const cookieHeader = (cookies: Map<string, string>) => [...cookies].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; ");
