/**
 * Does an address hold Hashi's Bitcoin, hBTC, on Sui mainnet? Any amount counts, and the amount
 * itself is never kept: only yes or no, and when we looked.
 *
 * An answer is good for ten minutes. If the chain can't be read, the last one stands until it's
 * ten minutes old; after that the answer is "unknown", and the game says so.
 */
import type { KeyValueStore } from "../store";
import { chain } from "./chain";

/**
 * Hashi's package on Sui mainnet, and its coin. Mysten Labs publish the package's address in
 * Hashi's own docs and code, and the chain has the coin under it (docs/plans/hashi.md, "The coin").
 */
export const HBTC_MAINNET = "0xd30fb3f8914efdbeb7b8e85fae1d65dc584b44a1281f66737b92bb9f03a59d06::btc::BTC";

export const HOLDINGS_FRESH_MS = 10 * 60_000;

export interface Holding {
  /** "unknown": the chain can't be read, and what we knew is too old to go by. */
  state: "held" | "none" | "unknown";
  /** When the chain last answered, or null. */
  checkedAtMs: number | null;
}

interface Kept {
  held: boolean;
  atMs: number;
}

const holdingKey = (address: string) => `holdings/${address.slice(2)}`;

/** `again`: the player asked us to look now, however fresh the last answer is. */
export async function readHolding(store: KeyValueStore, address: string, nowMs: number, again = false): Promise<Holding> {
  const kept = await store.get<Kept>(holdingKey(address));
  const known: Holding | null = kept && nowMs - kept.atMs < HOLDINGS_FRESH_MS ? { state: kept.held ? "held" : "none", checkedAtMs: kept.atMs } : null;
  if (known && !again) return known;
  try {
    const held = (await chain().balance(address, HBTC_MAINNET)) > 0n;
    await store.put(holdingKey(address), { held, atMs: nowMs } satisfies Kept, { ttlSeconds: HOLDINGS_FRESH_MS / 1000 });
    return { state: held ? "held" : "none", checkedAtMs: nowMs };
  } catch (error) {
    console.error(`[holdings] Sui didn’t answer: ${error instanceof Error ? error.message : "unknown"}`);
    return known ?? { state: "unknown", checkedAtMs: null };
  }
}
