/**
 * Storm Calls: calling whether Bitcoin settles above a line, for points only (docs/plans/deepbook-predict.md).
 *
 * The rules:
 * - 20 calls a day (UTC), one a market. Each stakes 10 of the day's points: a right call pays
 *   10 ÷ the market's own chance, to the nearest whole point; a wrong one pays nothing.
 * - The browser sends a side and a market. The time is the server's, and the chance is read from
 *   the chain after the call comes in.
 * - Calls close 20 seconds before expiry, when the price is over 5 seconds old, and outside the
 *   chances the protocol itself takes orders at.
 * - The protocol's settlement decides. Exactly on the line is down, as it is there.
 *
 * Two requests at once can't beat this, because nothing is read, changed and written back:
 * - A day is 20 slots, each written once (`putIfAbsent`). There is no 21st to take.
 * - A market is claimed once an account, the same way.
 * - Points go in a sorted set by market, so paying one twice changes nothing. The total is their
 *   sum, and the board only ever lifts to it.
 */
import { boardKey, scoreOf, tallyOf } from "../leaderboard";
import { HttpError, badRequest } from "../http";
import type { KeyValueStore } from "../store";
import type { Market, Markets } from "./markets";

export const CALLS_A_DAY = 20;
export const STAKE = 10;
export const CLOSES_MS = 20_000;
const DAY_MS = 86_400_000;
/** A call nobody has come back for is settled when they do, up to this long. */
const KEEP_SECONDS = 90 * 86_400;
const SETTLE_AT_ONCE = 6;
const SIDES = ["up", "down"] as const;
export type Side = (typeof SIDES)[number];

export interface Call {
  market: string;
  line: number;
  expiryMs: number;
  side: Side;
  /** The market's chance for that side when the server took the call. */
  chance: number;
  /** What it pays if it's right. */
  pays: number;
  atMs: number;
  /** Once the market has settled. */
  result: { price: number; right: boolean; points: number } | null;
}

export interface YourCalls {
  /** Today's, and any still open from before. The newest first. */
  calls: Call[];
  left: number;
  /** When today's calls start again. */
  resetsMs: number;
  /** The season's. */
  points: number;
  right: number;
  place: number | null;
}

export const payout = (chance: number): number => Math.round(STAKE / chance);
export const isRight = (side: Side, line: number, settledAt: number): boolean => (side === "up" ? settledAt > line : settledAt <= line);

export const dayOf = (nowMs: number): string => new Date(nowMs).toISOString().slice(0, 10);
const slotKeys = (accountId: string, day: string) => Array.from({ length: CALLS_A_DAY }, (_, i) => `calls/${accountId}/${day}/${i}`);
const claimKey = (accountId: string, market: string) => `calls-market/${accountId}/${market}`;
const daysKey = (accountId: string) => `calls-days/${accountId}`;
const wonKey = (accountId: string) => `calls-won/${accountId}`;
const settledKey = (market: string) => `market/${market}`;

const refused = (code: string, why: string) => new HttpError(409, code, why);

export function parseCall(body: Record<string, unknown>): { market: string; side: Side } {
  if (typeof body.market !== "string" || !/^0x[0-9a-f]{64}$/.test(body.market)) throw badRequest("market must be a market’s id");
  if (!(SIDES as readonly unknown[]).includes(body.side)) throw badRequest("side must be up or down");
  return { market: body.market, side: body.side as Side };
}

/** The chance a call is taken at. Throws 409 when this market isn't taking one now, 503 with no live price. */
export function chanceFor(market: Market | "unpriced" | null, side: Side, nowMs: number): number {
  if (market === "unpriced") throw new HttpError(503, "no_price", "We couldn’t get a live price just then. Nothing was used. Try again.");
  if (!market || market.paused) throw refused("closed", "That line isn’t open for calls right now. Nothing was used.");
  if (market.expiryMs - nowMs < CLOSES_MS) throw refused("late", "Calls had just closed on that one. Nothing was used.");
  const chance = market[side];
  if (!(chance >= market.low && chance <= market.high)) throw refused("decided", "That one’s as good as decided. Wait for the next line. Nothing was used.");
  return chance;
}

export async function makeCall(store: KeyValueStore, markets: Pick<Markets, "priceNow">, accountId: string, { market: id, side }: { market: string; side: Side }, now: () => number): Promise<Call> {
  const claim = claimKey(accountId, id);
  const already = () => refused("called", "You’ve already called this one.");
  if ((await store.get(claim)) !== null) throw already();
  const market = await markets.priceNow(id);
  // The time once the chance is in hand, so a slow read can't turn a late call into an early one.
  const atMs = now();
  const chance = chanceFor(market, side, atMs);
  const { line, expiryMs } = market as Market;
  const call: Call = { market: id, line, expiryMs, side, chance, pays: payout(chance), atMs, result: null };

  if (!(await store.putIfAbsent(claim, 1, { ttlSeconds: 3_600 }))) throw already();
  try {
    const day = dayOf(atMs);
    // The day first, so a call that's written can always be found again.
    await store.raise(daysKey(accountId), day, Math.floor(atMs / DAY_MS));
    const keys = slotKeys(accountId, day);
    const taken = await store.getMany<Call>(keys);
    for (const [i, key] of keys.entries()) {
      if (taken[i] === null && (await store.putIfAbsent(key, call, { ttlSeconds: KEEP_SECONDS }))) return call;
    }
    throw refused("used_up", "That’s all your calls for today.");
  } catch (error) {
    // Not taken, so the market can be called again. A failed write may have landed: leave that one.
    if (error instanceof HttpError) await store.delete(claim).catch(() => undefined);
    throw error;
  }
}

async function settlementOf(store: KeyValueStore, markets: Pick<Markets, "settlement">, call: Call): Promise<number | null> {
  const kept = await store.get<{ price: number }>(settledKey(call.market));
  if (kept) return kept.price;
  const price = await markets.settlement({ id: call.market, expiryMs: call.expiryMs });
  if (price !== null) await store.putIfAbsent(settledKey(call.market), { price }, { ttlSeconds: KEEP_SECONDS });
  return price;
}

/** Your calls, settling any whose market has. One that can't be read yet stays open. */
export async function yourCalls(store: KeyValueStore, markets: Pick<Markets, "settlement">, accountId: string, nowMs: number): Promise<YourCalls> {
  const today = dayOf(nowMs);
  // The last two days with calls: today, and one that may have ended with calls still open.
  const days = (await store.top(daysKey(accountId), 2)).map((row) => row.member);
  const keys = days.flatMap((day) => slotKeys(accountId, day));
  const found = (await store.getMany<Call>(keys)).flatMap((call, i) => (call ? [{ key: keys[i]!, call }] : []));

  // The oldest first, a few at a time: someone back after a while asks again until they're done.
  const due = found
    .filter(({ call }) => call.result === null && call.expiryMs <= nowMs)
    .sort((a, b) => a.call.atMs - b.call.atMs)
    .slice(0, SETTLE_AT_ONCE);
  const settled = await Promise.all(
    due.map(async (slot) => {
      const price = await settlementOf(store, markets, slot.call).catch(() => null);
      if (price === null) return null;
      const right = isRight(slot.call.side, slot.call.line, price);
      slot.call.result = { price, right, points: right ? slot.call.pays : 0 };
      return slot;
    }),
  );
  const done = settled.filter((slot) => slot !== null);
  const won = done.filter(({ call }) => call.result!.right);
  if (won.length > 0) {
    // Any part of this can run again and land in the same place, so the slots are marked last.
    await Promise.all(won.map(({ call }) => store.raise(wonKey(accountId), call.market, call.pays)));
    const all = await store.top(wonKey(accountId), 100_000);
    await store.raise(boardKey("calls"), accountId, scoreOf([all.reduce((sum, row) => sum + row.score, 0), all.length]));
  }
  await Promise.all(done.map(({ key, call }) => store.put(key, call, { ttlSeconds: KEEP_SECONDS })));

  const at = await store.placeOf(boardKey("calls"), accountId);
  const [points, right] = at ? tallyOf(at.score) : [0, 0];
  return {
    calls: found.map(({ call }) => call).filter((call) => call.result === null || dayOf(call.atMs) === today).sort((a, b) => b.atMs - a.atMs),
    left: CALLS_A_DAY - found.filter(({ call }) => dayOf(call.atMs) === today).length,
    resetsMs: (Math.floor(nowMs / DAY_MS) + 1) * DAY_MS,
    points,
    right,
    place: at?.place ?? null,
  };
}
