/**
 * Where accounts and progress are kept: a small key-value store of JSON values.
 *
 * - Production: Redis over Upstash's REST API (Vercel KV is the same thing), from KV_REST_API_URL
 *   and KV_REST_API_TOKEN, or UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN. Without them
 *   there is no store and sign-in is off: progress is never kept where it would be lost.
 * - Anywhere else: this process's memory, gone when it stops, even when an .env file names the
 *   real store, so a dev server can't write to players' accounts.
 *
 * NAMESPACE is the prefix the game has used in production since its first account
 * (`<network>-<first 12 hex digits of the economy package>`). It must not change: every existing
 * account, Google link and passkey is under it. A Vercel preview has its own.
 */
export const NAMESPACE = "mainnet-94bb2ec96ef3";

type Env = Record<string, string | undefined>;
interface Expiry {
  ttlSeconds?: number;
}

export interface KeyValueStore {
  get<T>(key: string): Promise<T | null>;
  put(key: string, value: unknown, options?: Expiry): Promise<void>;
  /** Writes only when the key holds nothing (atomic); true when it wrote. */
  putIfAbsent(key: string, value: unknown, options?: Expiry): Promise<boolean>;
  delete(key: string): Promise<void>;
  /** Adds one to the counter at `key` (atomic), which expires `ttlSeconds` later; its new value. */
  count(key: string, ttlSeconds: number): Promise<number>;
}

const KEY = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/;

function checkKey(key: string): string {
  if (!KEY.test(key) || key.includes("..")) throw new Error(`Invalid store key ${JSON.stringify(key)}`);
  return key;
}

export class MemoryStore implements KeyValueStore {
  readonly #data = new Map<string, { text: string; expiresAtMs: number }>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  #read(key: string): string | null {
    const entry = this.#data.get(checkKey(key));
    if (!entry) return null;
    if (entry.expiresAtMs > this.#now()) return entry.text;
    this.#data.delete(key);
    return null;
  }

  #write(key: string, value: unknown, ttlSeconds?: number): void {
    this.#data.set(checkKey(key), { text: JSON.stringify(value), expiresAtMs: ttlSeconds ? this.#now() + ttlSeconds * 1000 : Infinity });
  }

  async get<T>(key: string): Promise<T | null> {
    const text = this.#read(key);
    return text === null ? null : (JSON.parse(text) as T);
  }

  async put(key: string, value: unknown, options: Expiry = {}): Promise<void> {
    this.#write(key, value, options.ttlSeconds);
  }

  async putIfAbsent(key: string, value: unknown, options: Expiry = {}): Promise<boolean> {
    if (this.#read(key) !== null) return false;
    this.#write(key, value, options.ttlSeconds);
    return true;
  }

  async delete(key: string): Promise<void> {
    this.#data.delete(checkKey(key));
  }

  async count(key: string, ttlSeconds: number): Promise<number> {
    const next = Number(this.#read(key) ?? "0") + 1;
    this.#write(key, next, ttlSeconds);
    return next;
  }

  /** Every key, for tests. */
  keys(): string[] {
    return [...this.#data.keys()].sort();
  }
}

type RedisCommand = (string | number)[];
type RedisReply = { result?: unknown; error?: string };

export class RedisStore implements KeyValueStore {
  readonly #url: string;
  readonly #token: string;
  readonly #namespace: string;
  readonly #fetch: typeof fetch;

  constructor(options: { url: string; token: string; namespace: string; fetch?: typeof fetch }) {
    if (!options.url.startsWith("https://")) throw new Error("The store's REST URL must start with https://");
    this.#url = options.url.replace(/\/+$/, "");
    this.#token = options.token;
    this.#namespace = checkKey(options.namespace);
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
  }

  #key(key: string): string {
    return `${this.#namespace}/${checkKey(key)}`;
  }

  async #post(path: string, body: RedisCommand | RedisCommand[]): Promise<unknown> {
    const response = await this.#fetch(`${this.#url}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.#token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    const reply = (await response.json().catch(() => null)) as RedisReply | RedisReply[] | null;
    if (!response.ok || reply === null) throw new Error(`The store answered HTTP ${response.status}`);
    return reply;
  }

  async #command(command: RedisCommand): Promise<unknown> {
    const reply = (await this.#post("", command)) as RedisReply;
    if (reply.error) throw new Error(`The store refused ${command[0]}: ${reply.error}`);
    return reply.result;
  }

  async get<T>(key: string): Promise<T | null> {
    const value = await this.#command(["GET", this.#key(key)]);
    return value === null || value === undefined ? null : (JSON.parse(String(value)) as T);
  }

  async put(key: string, value: unknown, options: Expiry = {}): Promise<void> {
    await this.#command(["SET", this.#key(key), JSON.stringify(value), ...(options.ttlSeconds ? ["EX", Math.ceil(options.ttlSeconds)] : [])]);
  }

  async putIfAbsent(key: string, value: unknown, options: Expiry = {}): Promise<boolean> {
    return (await this.#command(["SET", this.#key(key), JSON.stringify(value), "NX", ...(options.ttlSeconds ? ["EX", Math.ceil(options.ttlSeconds)] : [])])) === "OK";
  }

  async delete(key: string): Promise<void> {
    await this.#command(["DEL", this.#key(key)]);
  }

  async count(key: string, ttlSeconds: number): Promise<number> {
    const full = this.#key(key);
    const replies = (await this.#post("/pipeline", [
      ["INCR", full],
      ["EXPIRE", full, Math.ceil(ttlSeconds)],
    ])) as RedisReply[];
    const failed = Array.isArray(replies) ? replies.find((reply) => reply.error) : { error: "malformed reply" };
    if (failed) throw new Error(`The store refused a counter: ${failed.error}`);
    return Number(replies[0]!.result);
  }
}

/** Deployed, or a production build run by hand: no dev stand-ins, and nothing works half set up. */
export function isProduction(env: Env): boolean {
  return Boolean(env.VERCEL) || env.NODE_ENV === "production";
}

/** The dev store, kept across hot reloads. */
const devStore = globalThis as { __lofiDevStore?: MemoryStore };

/** The store for this environment, or null in production when none is set up. */
export function storeFromEnv(env: Env): KeyValueStore | null {
  if (!isProduction(env)) return (devStore.__lofiDevStore ??= new MemoryStore());
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return new RedisStore({ url, token, namespace: env.VERCEL_ENV === "preview" ? `preview-${NAMESPACE}` : NAMESPACE });
}
