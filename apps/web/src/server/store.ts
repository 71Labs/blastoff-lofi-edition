/**
 * Where accounts and progress are kept: a small key-value store of JSON values.
 *
 * - Production: Redis over Upstash's REST API (Vercel KV is the same thing), from KV_REST_API_URL
 *   and KV_REST_API_TOKEN, or UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN. Without them
 *   there is no store and sign-in is off: progress is never kept where it would be lost.
 * - Anywhere else: this process's memory, gone when it stops, even when an .env file names the
 *   real store, so a dev server can't write to players' accounts.
 *
 * NAMESPACE is the season's prefix: every account, Google link, passkey, save and board is under it,
 * so a new one starts everybody afresh and leaves the last season's records where they were
 * (docs/accounts.md). Season 1 began with the game hub. A Vercel preview has its own.
 */
export const NAMESPACE = "lofi-s1";

type Env = Record<string, string | undefined>;
interface Expiry {
  ttlSeconds?: number;
}

export interface KeyValueStore {
  get<T>(key: string): Promise<T | null>;
  put(key: string, value: unknown, options?: Expiry): Promise<void>;
  /** Writes only when the key holds nothing (atomic); true when it wrote. */
  putIfAbsent(key: string, value: unknown, options?: Expiry): Promise<boolean>;
  /**
   * Changes the value at `key` from what it is at that moment (atomic): `change` runs again if
   * something else wrote in between. It may throw, or return null, to leave the value alone. For keys
   * that don't expire. The new value, or null.
   */
  update<T>(key: string, change: (current: T | null) => T | null): Promise<T | null>;
  delete(key: string): Promise<void>;
  /** Adds one to the counter at `key` (atomic), which expires `ttlSeconds` later; its new value. */
  count(key: string, ttlSeconds: number): Promise<number>;
  /** Several values at once, null where a key holds nothing. */
  getMany<T>(keys: readonly string[]): Promise<(T | null)[]>;
  /** Puts `member` on a board with this score, or lifts it there; a lower score changes nothing. */
  raise(board: string, member: string, score: number): Promise<void>;
  /** A board's best, highest first. */
  top(board: string, count: number): Promise<Ranked[]>;
  /** Where `member` is on a board (1 is the top), or null. */
  placeOf(board: string, member: string): Promise<{ place: number; score: number } | null>;
}

export interface Ranked {
  member: string;
  score: number;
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

  async update<T>(key: string, change: (current: T | null) => T | null): Promise<T | null> {
    const text = this.#read(key);
    const next = change(text === null ? null : (JSON.parse(text) as T));
    if (next !== null) this.#write(key, next);
    return next;
  }

  async delete(key: string): Promise<void> {
    this.#data.delete(checkKey(key));
  }

  async count(key: string, ttlSeconds: number): Promise<number> {
    const next = Number(this.#read(key) ?? "0") + 1;
    this.#write(key, next, ttlSeconds);
    return next;
  }

  getMany<T>(keys: readonly string[]): Promise<(T | null)[]> {
    return Promise.all(keys.map((key) => this.get<T>(key)));
  }

  /** As Redis orders them: by score, then by name, both from the top down. */
  #board(board: string): Ranked[] {
    const scores = JSON.parse(this.#read(board) ?? "{}") as Record<string, number>;
    return Object.entries(scores)
      .map(([member, score]) => ({ member, score }))
      .sort((a, b) => b.score - a.score || (a.member < b.member ? 1 : -1));
  }

  async raise(board: string, member: string, score: number): Promise<void> {
    const scores = Object.fromEntries(this.#board(board).map((row) => [row.member, row.score]));
    this.#write(board, { ...scores, [member]: Math.max(score, scores[member] ?? -Infinity) });
  }

  async top(board: string, count: number): Promise<Ranked[]> {
    return this.#board(board).slice(0, count);
  }

  async placeOf(board: string, member: string): Promise<{ place: number; score: number } | null> {
    const rows = this.#board(board);
    const at = rows.findIndex((row) => row.member === member);
    return at < 0 ? null : { place: at + 1, score: rows[at]!.score };
  }

  /** Every key, for tests. */
  keys(): string[] {
    return [...this.#data.keys()].sort();
  }
}

const UPDATE_TRIES = 6;
/** Writes the new value only while the old one is still there ("" stands for none). */
const SWAP = `if (redis.call("GET", KEYS[1]) or "") == ARGV[1] then redis.call("SET", KEYS[1], ARGV[2]) return 1 end return 0`;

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

  async update<T>(key: string, change: (current: T | null) => T | null): Promise<T | null> {
    const full = this.#key(key);
    for (let tries = 0; tries < UPDATE_TRIES; tries += 1) {
      if (tries > 0) await new Promise((done) => setTimeout(done, 40 * tries));
      const value = await this.#command(["GET", full]);
      const text = value === null || value === undefined ? null : String(value);
      const next = change(text === null ? null : (JSON.parse(text) as T));
      if (next === null) return null;
      if (Number(await this.#command(["EVAL", SWAP, 1, full, text ?? "", JSON.stringify(next)])) === 1) return next;
    }
    throw new Error("The store was too busy to change a value");
  }

  async delete(key: string): Promise<void> {
    await this.#command(["DEL", this.#key(key)]);
  }

  async #pipeline(what: string, commands: RedisCommand[]): Promise<unknown[]> {
    const replies = (await this.#post("/pipeline", commands)) as RedisReply[];
    const failed = Array.isArray(replies) ? replies.find((reply) => reply.error) : { error: "malformed reply" };
    if (failed) throw new Error(`The store refused ${what}: ${failed.error}`);
    return replies.map((reply) => reply.result);
  }

  async count(key: string, ttlSeconds: number): Promise<number> {
    const full = this.#key(key);
    const [value] = await this.#pipeline("a counter", [
      ["INCR", full],
      ["EXPIRE", full, Math.ceil(ttlSeconds)],
    ]);
    return Number(value);
  }

  async getMany<T>(keys: readonly string[]): Promise<(T | null)[]> {
    if (keys.length === 0) return [];
    const values = (await this.#command(["MGET", ...keys.map((key) => this.#key(key))])) as (string | null)[];
    return values.map((value) => (value === null ? null : (JSON.parse(String(value)) as T)));
  }

  async raise(board: string, member: string, score: number): Promise<void> {
    await this.#command(["ZADD", this.#key(board), "GT", score, member]);
  }

  async top(board: string, count: number): Promise<Ranked[]> {
    const flat = (await this.#command(["ZREVRANGE", this.#key(board), 0, count - 1, "WITHSCORES"])) as (string | number)[];
    return Array.from({ length: flat.length / 2 }, (_, i) => ({ member: String(flat[i * 2]), score: Number(flat[i * 2 + 1]) }));
  }

  async placeOf(board: string, member: string): Promise<{ place: number; score: number } | null> {
    const key = this.#key(board);
    const [above, score] = await this.#pipeline("a place", [
      ["ZREVRANK", key, member],
      ["ZSCORE", key, member],
    ]);
    return above === null || score === null ? null : { place: Number(above) + 1, score: Number(score) };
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
