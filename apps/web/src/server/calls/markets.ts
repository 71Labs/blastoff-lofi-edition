/**
 * The Bitcoin markets Storm Calls shows, from DeepBook Predict (calls/chain.ts). Reads are shared
 * and kept for a moment, so a crowd on the hub costs the chain a read every two seconds. When the
 * chain can't be reached or its price is old, there's nothing to call and it says so: a game never
 * waits on this.
 */
import { mainnetChain, type Chain, type Listed, type Quote } from "./chain";

/** The protocol lists markets well ahead. This far from expiry one is worth showing. */
const HORIZON_MS = 5 * 60_000 + 5_000;
const LIST_FRESH_MS = 3_000;
/** A list older than this says nothing about now. */
const LIST_STALE_MS = 30_000;
const QUOTE_FRESH_MS = 2_000;
/** A price older than this can't be called on. */
export const STALE_MS = 5_000;
/** How long to wait for a new answer when there's still an old one. */
const PATIENCE_MS = 1_000;
/** After a failed read, how long before trying again. */
const REST_MS = 2_000;
/** A market settles a second or two after it expires: how often to look. */
const SETTLING_MS = 1_000;

export interface Market {
  id: string;
  /** Bitcoin's price to beat, in dollars. */
  line: number;
  expiryMs: number;
  /** Bitcoin now, as the market prices it. */
  price: number;
  /** The market's own chances, 0 to 1. */
  up: number;
  down: number;
  /** When its price was taken. */
  asOfMs: number;
  /** The chances the protocol takes an order between; outside them the market is as good as decided. */
  low: number;
  high: number;
  paused: boolean;
}

export interface Settled {
  id: string;
  line: number;
  expiryMs: number;
  price: number;
}

export interface MarketsAnswer {
  /** "live" with a market to look at, "between" while the next line is set, "unreachable" when the chain or its price can't be trusted. */
  state: "live" | "between" | "unreachable";
  /** Soonest first. */
  markets: Market[];
  /** The last one to settle that this server has seen. */
  last: Settled | null;
}

interface Kept<T> {
  value: T | null;
  atMs: number;
  triedMs: number;
  running: Promise<T> | null;
}

/** For the server log: what a read that failed was for, and why. */
const unread = (what: string) => (error: unknown) => {
  console.warn(`[calls] Couldn’t read ${what}: ${error instanceof Error ? error.message : String(error)}`);
  return null;
};

export class Markets {
  readonly #chain: Chain;
  readonly #now: () => number;
  readonly #list: Kept<Listed[]> = { value: null, atMs: -Infinity, triedMs: -Infinity, running: null };
  readonly #quotes = new Map<string, Kept<Quote>>();
  readonly #bands = new Map<string, Promise<[number, number]>>();
  /** Markets with a line this server has shown, until they settle and are a while gone. */
  readonly #seen = new Map<string, Listed & { line: number }>();
  readonly #settled = new Map<string, { price: number | null; readMs: number; running: Promise<number | null> | null }>();

  readonly #pause: (ms: number) => Promise<void>;

  constructor(chain: Chain, now: () => number = Date.now, pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))) {
    this.#chain = chain;
    this.#now = now;
    this.#pause = pause;
  }

  /** One read at a time for everyone; the last good value while a new one fails. */
  async #fresh<T>(kept: Kept<T>, freshMs: number, read: () => Promise<T>): Promise<T | null> {
    const nowMs = this.#now();
    if (kept.value !== null && nowMs - kept.atMs < freshMs) return kept.value;
    if (!kept.running) {
      if (nowMs - kept.triedMs < REST_MS && kept.triedMs > kept.atMs) return kept.value;
      kept.triedMs = nowMs;
      kept.running = read().finally(() => (kept.running = null));
      kept.running.then(
        (value) => Object.assign(kept, { value, atMs: kept.triedMs }),
        () => undefined,
      );
    }
    try {
      // With something to show, a slow read isn't waited out: the next answer has it.
      return await (kept.value === null ? kept.running : Promise.race([kept.running, this.#pause(PATIENCE_MS).then(() => kept.value)]));
    } catch (error) {
      unread("the markets")(error);
      return kept.value;
    }
  }

  async #listed(): Promise<(Listed & { line: number })[] | null> {
    const list = await this.#fresh(this.#list, LIST_FRESH_MS, () => this.#chain.list());
    const nowMs = this.#now();
    if (!list || nowMs - this.#list.atMs > LIST_STALE_MS) return null;
    const open = list.filter((market): market is Listed & { line: number } => market.line !== null && market.expiryMs > nowMs && market.expiryMs - nowMs <= HORIZON_MS).sort((a, b) => a.expiryMs - b.expiryMs);
    for (const market of open) this.#seen.set(market.id, market);
    for (const [id, market] of this.#seen) {
      if (nowMs - market.expiryMs < 10 * 60_000) continue;
      for (const kept of [this.#seen, this.#quotes, this.#bands, this.#settled]) kept.delete(id);
    }
    return open;
  }

  #band(market: Listed): Promise<[number, number]> {
    let band = this.#bands.get(market.id);
    if (!band) {
      band = this.#chain.band(market);
      this.#bands.set(market.id, band);
      band.catch(() => this.#bands.delete(market.id));
    }
    return band;
  }

  async #priced(market: Listed & { line: number }, freshMs: number): Promise<Market | null> {
    let kept = this.#quotes.get(market.id);
    if (!kept) this.#quotes.set(market.id, (kept = { value: null, atMs: -Infinity, triedMs: -Infinity, running: null }));
    const [quote, band] = await Promise.all([
      freshMs > 0
        ? this.#fresh(kept, freshMs, () => this.#chain.quote(market))
        : this.#chain.quote(market).catch(unread("a price")),
      this.#band(market).catch(unread("a market’s limits")),
    ]);
    if (!quote || !band || this.#now() - quote.asOfMs > STALE_MS) return null;
    const { id, line, expiryMs, paused } = market;
    return { id, line, expiryMs, paused, ...quote, low: band[0], high: band[1] };
  }

  async #last(): Promise<Settled | null> {
    const nowMs = this.#now();
    const gone = [...this.#seen.values()].filter((market) => market.expiryMs <= nowMs).sort((a, b) => b.expiryMs - a.expiryMs);
    // The newest may still be settling: then it's the one before.
    for (const { id, line, expiryMs } of gone.slice(0, 2)) {
      const price = await this.settlement({ id, expiryMs }).catch(() => null);
      if (price !== null) return { id, line, expiryMs, price };
    }
    return null;
  }

  async read(): Promise<MarketsAnswer> {
    const listed = await this.#listed();
    const [priced, last] = await Promise.all([Promise.all((listed ?? []).map((market) => this.#priced(market, QUOTE_FRESH_MS))), this.#last()]);
    const markets = priced.filter((market) => market !== null);
    return { state: markets.length > 0 ? "live" : listed && listed.length === 0 ? "between" : "unreachable", markets, last };
  }

  /**
   * One market, priced this moment for a call: null when it isn't open, "unpriced" when no price
   * under five seconds old can be had. The protocol itself refuses for a second now and then, when
   * a price reaches the chain late, so it asks up to three times.
   */
  async priceNow(id: string): Promise<Market | "unpriced" | null> {
    const listed = await this.#listed();
    if (!listed) return "unpriced";
    const market = listed.find((one) => one.id === id);
    if (!market) return null;
    for (let tries = 1; ; tries += 1) {
      const priced = await this.#priced(market, 0);
      if (priced) return priced;
      if (tries === 3) return "unpriced";
      await this.#pause(400);
    }
  }

  /** What a market settled at, or null until it has. Throws when the chain can't be read. */
  async settlement(market: Pick<Listed, "id" | "expiryMs">): Promise<number | null> {
    if (market.expiryMs > this.#now()) return null;
    let kept = this.#settled.get(market.id);
    if (!kept) {
      // Old calls bring old markets: don't keep them all.
      if (this.#settled.size > 500) this.#settled.clear();
      this.#settled.set(market.id, (kept = { price: null, readMs: -Infinity, running: null }));
    }
    if (kept.price !== null) return kept.price;
    if (kept.running) return kept.running;
    if (this.#now() - kept.readMs < SETTLING_MS) return null;
    const one = kept;
    one.running = this.#chain.settlement(market).finally(() => (one.running = null));
    one.price = await one.running;
    one.readMs = this.#now();
    return one.price;
  }
}

let shared: Markets | null = null;
let override: Markets | null = null;

/** Tests: pin what the calls route reads (null goes back to the chain). */
export function setMarkets(markets: Markets | null): void {
  override = markets;
}

export const getMarkets = (): Markets => override ?? (shared ??= new Markets(mainnetChain()));
