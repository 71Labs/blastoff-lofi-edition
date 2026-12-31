/** What the Storm Calls panel shows, worked out from the server's answers. Pure; no React. */
import type { Call, YourCalls } from "@/server/calls/calls";
import type { Market, MarketsAnswer, Settled } from "@/server/calls/markets";

/** As the server has them (server/calls/calls.ts), which decides either way. */
export const CLOSES_MS = 20_000;
export const CALLS_A_DAY = 20;
const STAKE = 10;
/** The server's say on a price it gave us runs out: a phone that lost its signal mustn't show an old one. */
export const STALE_MS = 9_000;

export type Length = "one" | "five";
const FIVE_MIN_MS = 5 * 60_000;

/** The soonest line, or the one that settles on the next five-minute mark. In that last minute they're the same one. */
export function lineFor(markets: readonly Market[], length: Length, nowMs: number): Market | null {
  const open = markets.filter((market) => market.expiryMs > nowMs);
  return (length === "one" ? open[0] : open.find((market) => market.expiryMs % FIVE_MIN_MS === 0)) ?? null;
}

export const pays = (chance: number) => Math.round(STAKE / chance);

/** Two sides that always add up to 100. */
export function percents(market: Pick<Market, "up">): { up: number; down: number } {
  const up = Math.min(99, Math.max(1, Math.round(market.up * 100)));
  return { up, down: 100 - up };
}

export type Moment = "loading" | "unreachable" | "between" | "open" | "closed" | "decided" | "paused";

/** Whether the line can be called now. */
export function momentOf(answer: MarketsAnswer | null, market: Market | null, nowMs: number): Moment {
  if (!answer) return "loading";
  if (answer.state === "unreachable") return "unreachable";
  if (!market) return "between";
  if (nowMs - market.asOfMs > STALE_MS) return "unreachable";
  if (market.expiryMs - nowMs < CLOSES_MS) return "closed";
  if (market.paused) return "paused";
  if (market.up < market.low || market.up > market.high || market.down < market.low || market.down > market.high) return "decided";
  return "open";
}

/** Yours on this line, if you've called it. */
export const callOn = (yours: YourCalls | null, market: Market | null): Call | null => yours?.calls.find((call) => call.market === market?.id) ?? null;

/** Your calls still waiting on a line that has run out, or null: when to ask how they went. */
export const settling = (yours: YourCalls | null, nowMs: number): boolean => yours?.calls.some((call) => !call.result && call.expiryMs <= nowMs) ?? false;

/** The latest call of yours that has settled. */
export const lastResult = (yours: YourCalls | null): Call | null => yours?.calls.find((call) => call.result) ?? null;

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
/** Whole cents, cut and not rounded, as the protocol makes a line from a price (which has nine places). */
export const usd = (price: number) => dollars.format(Math.floor(Math.round(price * 1e9) / 1e7) / 100);

export const lastLine = ({ price, line }: Settled) => `The last line was ${usd(line)}. Bitcoin settled ${price > line ? "above" : "at or below"} it, at ${usd(price)}.`;

/** The newest line to have settled of two. Any of several servers may answer, and one that has just started hasn't seen one. */
export const newerOf = (known: Settled | null, told: Settled | null): Settled | null => (known && (!told || told.expiryMs < known.expiryMs) ? known : told);

/** One sample a price, oldest first, for the picture. */
export interface Sample {
  atMs: number;
  price: number;
}

export const WINDOW_MS = 90_000;
export function withSample(samples: readonly Sample[], market: Market): Sample[] {
  if (samples.length > 0 && samples.at(-1)!.atMs >= market.asOfMs) return samples as Sample[];
  return [...samples, { atMs: market.asOfMs, price: market.price }].filter((sample) => market.asOfMs - sample.atMs <= WINDOW_MS);
}

/** The price's path in a 100 × 40 box, with the line's height in it. The scale always holds both. */
export function picture(samples: readonly Sample[], line: number): { path: string; lineY: number; tip: { x: number; y: number } } | null {
  if (samples.length === 0) return null;
  const end = samples.at(-1)!.atMs;
  const prices = [line, ...samples.map((sample) => sample.price)];
  const middle = (Math.min(...prices) + Math.max(...prices)) / 2;
  // At least $10 from top to bottom, or a cent looks like a cliff.
  const half = Math.max(5, (Math.max(...prices) - Math.min(...prices)) / 2) * 1.2;
  const y = (price: number) => Math.round((20 - ((price - middle) / half) * 20) * 100) / 100;
  const x = (atMs: number) => Math.round((96 - ((end - atMs) / WINDOW_MS) * 96) * 100) / 100;
  const points = samples.map((sample) => `${x(sample.atMs)} ${y(sample.price)}`);
  return { path: `M${points.join("L")}`, lineY: y(line), tip: { x: x(end), y: y(samples.at(-1)!.price) } };
}
