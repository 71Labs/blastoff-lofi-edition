/** The account routes (src/app/api), from the browser. A failure throws ApiError in words the player can read. */
import type { Call, Side, YourCalls } from "@/server/calls/calls";
import type { MarketsAnswer } from "@/server/calls/markets";
import type { WrappedKey } from "./protocol";
import type { Batch, Mode, Records } from "./records";

export interface Account {
  id: string;
  provider: "google" | "passkey";
  name: string;
  email: string | null;
  /** The name everyone else sees (server/accounts/accounts.ts). */
  boardName: string;
  /** Signing in takes both keys (docs/accounts.md). */
  secondLock: boolean;
}

export interface Me {
  account: Account | null;
  /** Which ways in work here. */
  google: boolean;
  passkey: boolean;
  /** Whether a second lock can be turned on here. */
  secondLock: boolean;
}

export interface ProgressAnswer {
  islandRev: number;
  island: unknown;
  records: Records;
  kept: "yours" | "account" | null;
}

/** "calls" is Storm Calls, there only when it’s switched on. */
export type Board = Mode | "calls";
export type Boards<T> = Partial<Record<Board, T>>;
/** Wins, then knockouts; on the calls board points, then right calls. */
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
    /** The server's word for it, and anything it sent along. */
    readonly code = "",
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function call<T>(method: string, path: string, body?: unknown, keepalive = false, waitMs = 15_000): Promise<T> {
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
  const answer = (await response.json().catch(() => null)) as (T & { message?: unknown; error?: unknown }) | null;
  if (response.ok && answer) return answer;
  throw new ApiError(response.status, typeof answer?.message === "string" ? answer.message : "Something went wrong on our side. Try again in a moment.", typeof answer?.error === "string" ? answer.error : "", { ...answer });
}

export const api = {
  me: () => call<Me>("GET", "/api/account/me"),
  rename: (name: string) => call<{ account: Account }>("PATCH", "/api/account/me", { name }),
  signOut: () => call("POST", "/api/account/signout"),
  startGoogle: (back: string) => call<{ url: string }>("POST", "/api/account/google/start", { return: back }),
  challenge: () => call<{ message: string }>("POST", "/api/account/passkey/challenge"),
  passkey: (body: { message: string; signature: string; credentialId?: string; secondSignature?: string }) => call<{ account: Account }>("POST", "/api/account/passkey", body),
  /** The fingerprint of the public key registered for a passkey; for one we don't know, it fits nothing. */
  lookupPasskey: (credentialId: string) => call<{ fingerprint: string }>("GET", `/api/passkey/${credentialId}`).then((found) => found.fingerprint),
  lockChallenge: (change: { action: "add"; commitment: string } | { action: "remove" }) => call<{ message: string }>("POST", "/api/account/second-lock/challenge", change),
  changeLock: (body: { message: string; signature: string; secondSignature?: string; wrapped?: WrappedKey }) => call<{ account: Account }>("POST", "/api/account/second-lock", body),
  /** Null where accounts aren't set up. */
  boards: () => call<{ boards: Boards<BoardRow[]> | null }>("GET", "/api/leaderboard").then((answer) => answer.boards),
  standings: () => call<{ key: string; standings: Boards<Standing> }>("GET", "/api/leaderboard/me"),
  matchTicket: (mode: Mode, rules: number) => call<{ ticket: string; seed: number }>("POST", "/api/matches/ticket", { mode, rules }),
  /** The server plays it again before it answers. */
  finishMatch: (body: { ticket: string; setup: object; inputs: string }) => call<{ /** The match's page at /proof. */ proof?: string }>("POST", "/api/matches", body, false, 60_000),
  /** Storm Calls: the open lines, your calls, and making one (app/api/calls). */
  callLines: () => call<{ nowMs: number } & MarketsAnswer>("GET", "/api/calls", undefined, false, 10_000),
  yourCalls: () => call<{ nowMs: number; yours: YourCalls }>("GET", "/api/calls?yours"),
  makeCall: (market: string, side: Side) => call<{ nowMs: number; call: Call; yours: YourCalls }>("POST", "/api/calls", { market, side }),
  progress: () => call<ProgressAnswer>("GET", "/api/progress"),
  /** `leaving`: the page may be closing, so the request outlives it (browsers allow that up to 64 KB). */
  saveProgress: (body: { island?: unknown; baseRev?: number | null; restarted?: boolean; batch?: Batch }, leaving: boolean) =>
    call<ProgressAnswer>("PUT", "/api/progress", body, leaving && JSON.stringify(body).length < 60_000),
};
