/**
 * DeepBook Predict on Sui mainnet, read-only (docs/plans/deepbook-predict.md). Every read is a
 * simulation from the zero address over Sui's public gRPC: nothing is signed or sent, and there's
 * no key. Package and object IDs come from the SDK's own mainnet config, never from here.
 *
 * What a market says, in the protocol's terms:
 * - Prices and chances are whole numbers scaled by 1e9; here they're dollars and 0 to 1.
 * - The line is the market's reference price: the last window's closing price, put on its $0.01 grid.
 * - Up covers (line, ∞] and down (-∞, line], so a price exactly on the line is down.
 * - After expiry the protocol records one settlement price, which stays readable by market ID.
 */
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import { POS_INF_TICK, getConfig, loadLivePricer, predict, priceToRaw, pricingMoveCalls, rangeCodecMoveCalls, rawToPrice, rawToProbability, toGeneratedConfig } from "@mysten/deepbook-v3/predict";

const URL = "https://fullnode.mainnet.sui.io:443";
const TIMEOUT_MS = 4_000;
/** Listing takes two reads and now and then several seconds. */
const LIST_TIMEOUT_MS = 8_000;
const ZERO = `0x${"0".repeat(64)}`;

/** A Bitcoin market the protocol hasn't settled yet. */
export interface Listed {
  id: string;
  expiryMs: number;
  /** The price to beat, or null in the first moments of its window. */
  line: number | null;
  /** The smallest step its line can sit on. */
  tick: number;
  paused: boolean;
}

export interface Quote {
  /** The protocol's own chances for the line. */
  up: number;
  down: number;
  /** What it expects Bitcoin to settle at: the live price, carried to expiry. */
  price: number;
  /** When the oldest price behind this was taken. */
  asOfMs: number;
}

export interface Chain {
  list(): Promise<Listed[]>;
  quote(market: Listed & { line: number }): Promise<Quote>;
  /** The lowest and highest chance the protocol itself takes an order at. Fixed for a market's life. */
  band(market: Pick<Listed, "id" | "expiryMs">): Promise<[low: number, high: number]>;
  /** The settlement price, or null until the protocol has recorded it. */
  settlement(market: Pick<Listed, "id" | "expiryMs">): Promise<number | null>;
}

/** Rejects once `ms` is up, whatever the read does. */
export function withTimeout<T>(work: Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`Sui didn’t answer in ${ms} ms`)), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const u64 = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, 8).getBigUint64(0, true);

export function mainnetChain(): Chain {
  const client = new SuiGrpcClient({ network: "mainnet", baseUrl: URL }).$extend(predict({ network: "mainnet" }));
  const { read, cfg } = client.predict;
  const config = toGeneratedConfig(getConfig("mainnet"));
  const feeds = cfg.underlyings.BTC!;
  const at = ({ id, expiryMs }: Pick<Listed, "id" | "expiryMs">) => ({ underlying: "BTC", expiryMs: BigInt(expiryMs), marketId: id }) as const;
  return {
    list: () =>
      withTimeout(
        read.markets().then((markets) =>
          markets
            .filter((market) => market.propbookUnderlyingId === feeds.propbookUnderlyingId)
            .map((market) => ({ id: market.id, expiryMs: Number(market.expiryMs), line: market.referencePrice, tick: market.tickSize, paused: market.mintPaused })),
        ),
        LIST_TIMEOUT_MS,
      ),

    // The SDK's `read.price` and `read.pricer` in one, so the chance and its time are of one moment.
    quote: (market) =>
      withTimeout(
        (async () => {
          const tx = new Transaction();
          tx.setSender(ZERO);
          const pricer = tx.add(loadLivePricer(config, { expiryMarketId: market.id, ...feeds }));
          const tickSize = priceToRaw(market.tick);
          const strike = (tick: bigint) => tx.add(rangeCodecMoveCalls.strikeFromTick({ config, arguments: { tick, tickSize } }));
          const [line, top, bottom] = [strike(priceToRaw(market.line) / tickSize), strike(POS_INF_TICK), strike(0n)];
          const up = tx.add(pricingMoveCalls.rangePrice({ config, arguments: { pricer, lower: line, higher: top } }));
          const down = tx.add(pricingMoveCalls.rangePrice({ config, arguments: { pricer, lower: bottom, higher: line } }));
          tx.add(pricingMoveCalls.probability({ config, arguments: { price: up } }));
          tx.add(pricingMoveCalls.probability({ config, arguments: { price: down } }));
          const result = await client.core.simulateTransaction({ transaction: tx, checksEnabled: false, include: { commandResults: true }, signal: AbortSignal.timeout(TIMEOUT_MS) });
          const outputs = result.commandResults?.map((command) => command.returnValues[0]?.bcs);
          const [raw, upRaw, downRaw] = [outputs?.[0], outputs?.at(-2), outputs?.at(-1)];
          if (result.$kind === "FailedTransaction") throw new Error(`The protocol won’t price it now: ${result.FailedTransaction.status.error?.message ?? "no reason given"}`);
          if (!raw || !upRaw || !downRaw) throw new Error("Sui left out the price");
          const priced = pricingMoveCalls.Pricer.parse(raw);
          return {
            up: rawToProbability(u64(upRaw)),
            down: rawToProbability(u64(downRaw)),
            price: rawToPrice(BigInt(priced.forward)),
            asOfMs: Math.min(Number(priced.pyth_spot_source_timestamp_ms), Number(priced.block_scholes_spot_source_timestamp_ms), Number(priced.block_scholes_forward_source_timestamp_ms)),
          };
        })(),
      ),

    band: (market) =>
      withTimeout(read.feePolicy(at(market)).then((policy) => [rawToProbability(policy.minEntryProbability), rawToProbability(policy.maxEntryProbability)])),

    settlement: (market) => withTimeout(read.settlement(at(market)).then((settled) => settled.settlementPrice)),
  };
}
