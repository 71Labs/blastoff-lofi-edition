/**
 * What accounts run on, from the environment (docs/accounts.md): the store, the session secret,
 * the Google client, the clock and `fetch`. Tests pin their own with `setAccountDeps`.
 *
 * In production, sign-in needs ACCOUNT_SESSION_SECRET (32 characters or more) and the store, and
 * is off without them. Anywhere else both have stand-ins, and with no Google client "Continue with
 * Google" signs in a made-up account.
 */
import { HttpError, clientIp } from "../http";
import { LIMITS, enforceLimit, networkOf, type Limit } from "../rate-limit";
import { isProduction, storeFromEnv, type KeyValueStore } from "../store";
import { getAccount, secondKeyOf, type Account } from "./accounts";
import { JwksCache, type GoogleAppConfig } from "./google";
import { ACCOUNT_SESSION_TTL_SECONDS, accountSessionOf } from "./session";

type Env = Record<string, string | undefined>;

/** Signs dev sessions when ACCOUNT_SESSION_SECRET is unset. Never used in production. */
const DEV_SESSION_SECRET = "blastoff-account-dev-session-secret";
const MIN_SECRET_LENGTH = 32;

export interface AccountDeps {
  store: KeyValueStore | null;
  sessionSecret: string | null;
  google: GoogleAppConfig | null;
  /** Google's stand-in, for a dev server with no Google client. */
  devGoogle: boolean;
  now: () => number;
  fetch: typeof fetch;
  jwks: JwksCache;
}

export function accountDepsFromEnv(env: Env): AccountDeps {
  const production = isProduction(env);
  const clientId = env.GOOGLE_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim() ?? "";
  const configured = env.ACCOUNT_SESSION_SECRET?.trim() ?? "";
  const sessionSecret = production ? (configured.length >= MIN_SECRET_LENGTH ? configured : null) : configured || DEV_SESSION_SECRET;
  const store = storeFromEnv(env);
  if (production && !sessionSecret) console.error(`[accounts] ACCOUNT_SESSION_SECRET is unset or under ${MIN_SECRET_LENGTH} characters: sign-in is off`);
  if (production && !store) console.error("[accounts] No store (KV_REST_API_URL and KV_REST_API_TOKEN): sign-in is off");
  return {
    store,
    sessionSecret,
    google: clientId && clientSecret ? { clientId, clientSecret } : null,
    devGoogle: !clientId && !production,
    now: Date.now,
    fetch: (input, init) => fetch(input, init),
    jwks: new JwksCache(),
  };
}

let cached: AccountDeps | null = null;
let override: AccountDeps | null = null;

/** Tests: pin what every account route uses (null goes back to the environment). */
export function setAccountDeps(deps: AccountDeps | null): void {
  override = deps;
}

export function getAccountDeps(): AccountDeps {
  return override ?? (cached ??= accountDepsFromEnv(process.env));
}

export type ReadyDeps = AccountDeps & { store: KeyValueStore; sessionSecret: string };

export const accountsReady = (deps: AccountDeps): deps is ReadyDeps => deps.store !== null && deps.sessionSecret !== null;

/** The deps, or 503 when sign-in isn't set up here. */
export function requireAccounts(): ReadyDeps {
  const deps = getAccountDeps();
  if (!accountsReady(deps)) throw new HttpError(503, "unavailable", "Sign-in isn’t switched on here yet.");
  return deps;
}

/** Counts a request against a limit, by the caller's IP. */
export const limitByIp = (deps: ReadyDeps, limit: Limit, request: Request) => enforceLimit(deps.store, deps.sessionSecret, limit, clientIp(request), deps.now());

/** Counts a new account against its network's day. */
export const limitNewAccounts = (deps: ReadyDeps, request: Request) => () => enforceLimit(deps.store, deps.sessionSecret, LIMITS.newAccounts, networkOf(clientIp(request)), deps.now());

/**
 * Who's signed in, or null. A session from before the account's second lock went on was opened with one
 * key, so it ends there: whoever has it signs in again, with both.
 */
export async function signedInAccount(deps: ReadyDeps, request: Request): Promise<Account | null> {
  const session = accountSessionOf(request, deps.sessionSecret, deps.now());
  const account = session ? await getAccount(deps.store, session.accountId) : null;
  if (!session || !account) return null;
  const lock = secondKeyOf(account);
  return lock && session.expiresAt - ACCOUNT_SESSION_TTL_SECONDS < Math.floor(lock.addedAtMs / 1000) ? null : account;
}

/** The signed-in account, or 401. */
export async function requireAccount(deps: ReadyDeps, request: Request): Promise<Account> {
  const account = await signedInAccount(deps, request);
  if (!account) throw new HttpError(401, "signed_out", "You’re signed out. Sign in again to keep saving.");
  return account;
}
