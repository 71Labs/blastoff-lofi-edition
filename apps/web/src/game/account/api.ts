/** The account routes (src/app/api), from the browser. A failure throws ApiError in words the player can read. */
import type { Batch, Records } from "./records";

export interface Account {
  id: string;
  provider: "google" | "passkey";
  name: string;
  email: string | null;
  /** The name everyone else sees (server/accounts/accounts.ts). */
  boardName: string;
}

export interface Me {
  account: Account | null;
  /** Which ways in work here. */
  google: boolean;
  passkey: boolean;
}

export interface ProgressAnswer {
  islandRev: number;
  island: unknown;
  records: Records;
  kept: "yours" | "account" | null;
}

export type Board = "royale" | "battle";
/** Wins, then knockouts. */
export type Tally = [first: number, second: number];

export interface BoardRow {
  key: string;
  place: number;
  name: string;
  tally: Tally;
}

export type Standing = { place: number; tally: Tally } | null;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function call<T>(method: string, path: string, body?: unknown, keepalive = false, waitMs = 15_000): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      cache: "no-store",
      keepalive,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(waitMs),
    });
  } catch {
    throw new ApiError(0, "We couldn’t reach the game’s server. Check your connection and try again.");
  }
  const answer = (await response.json().catch(() => null)) as (T & { message?: unknown }) | null;
  if (response.ok && answer) return answer;
  throw new ApiError(response.status, typeof answer?.message === "string" ? answer.message : "Something went wrong on our side. Try again in a moment.");
}

export const api = {
  me: () => call<Me>("GET", "/api/account/me"),
  rename: (name: string) => call<{ account: Account }>("PATCH", "/api/account/me", { name }),
  signOut: () => call("POST", "/api/account/signout"),
  startGoogle: (back: string) => call<{ url: string }>("POST", "/api/account/google/start", { return: back }),
  challenge: () => call<{ message: string }>("POST", "/api/account/passkey/challenge"),
  passkey: (body: { message: string; signature: string; credentialId?: string }) => call<{ account: Account }>("POST", "/api/account/passkey", body),
  /** The public key registered for a passkey, or null. */
  lookupPasskey: (credentialId: string) => call<{ publicKey: string }>("GET", `/api/passkey/${credentialId}`).then((found) => found.publicKey),
  /** Null where accounts aren't set up. */
  boards: () => call<{ boards: Record<Board, BoardRow[]> | null }>("GET", "/api/leaderboard").then((answer) => answer.boards),
  standings: () => call<{ key: string; standings: Record<Board, Standing> }>("GET", "/api/leaderboard/me"),
  matchTicket: (mode: Board, rules: number) => call<{ ticket: string; seed: number }>("POST", "/api/matches/ticket", { mode, rules }),
  /** The server plays it again before it answers. */
  finishMatch: (body: { ticket: string; setup: object; inputs: string }) => call("POST", "/api/matches", body, false, 60_000),
  progress: () => call<ProgressAnswer>("GET", "/api/progress"),
  /** `leaving`: the page may be closing, so the request outlives it (browsers allow that up to 64 KB). */
  saveProgress: (body: { island?: unknown; baseRev?: number | null; restarted?: boolean; batch?: Batch }, leaving: boolean) =>
    call<ProgressAnswer>("PUT", "/api/progress", body, leaving && JSON.stringify(body).length < 60_000),
};
