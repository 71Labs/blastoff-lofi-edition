/**
 * What's switched on. In production that's what LIVE lists; a dev server has everything. A variable
 * (apps/web/.env.example names each one) wins over both: "on", or anything else for off. Read it on
 * the server only: a page passes down what its parts need, and every route checks for itself.
 *
 * Real money isn't a setting. No flag here opens an order, a mainnet deposit or a payment.
 */
import { HttpError } from "./http";
import { isProduction } from "./store";

type Env = Record<string, string | undefined>;

const VARIABLES = {
  /** Storm Calls: calling Bitcoin's next move, for points (docs/plans/deepbook-predict.md). */
  calls: "STORM_CALLS",
  /** Linking a Sui wallet, and the Miner for holding Bitcoin on Sui (docs/plans/hashi.md). */
  miner: "WALLET_LINK",
  /** The Thaw: Bitcoin to Sui with Hashi, on test networks only (docs/plans/hashi.md). */
  thaw: "HASHI_THAW",
  /** A second, post-quantum key on a passkey account (docs/plans/post-quantum.md). */
  secondLock: "SECOND_LOCK",
  /** Proof of play: each ranked match on a public board on Sui's testnet (docs/PROOF.md). */
  proof: "MATCH_PROOFS",
} as const;

export type Feature = keyof typeof VARIABLES;
/** On in production. To turn one off there, set its variable to "off" and deploy again. */
const LIVE: ReadonlySet<Feature> = new Set<Feature>(["calls", "miner", "thaw", "proof", "secondLock"]);

export type Settings = Readonly<Record<Feature, boolean>>;

export function settingsFromEnv(env: Env): Settings {
  const on = ([feature, name]: [Feature, string]): [Feature, boolean] => {
    const value = env[name]?.trim().toLowerCase();
    return [feature, value ? value === "on" : LIVE.has(feature) || !isProduction(env)];
  };
  return Object.fromEntries((Object.entries(VARIABLES) as [Feature, string][]).map(on)) as Record<Feature, boolean>;
}

export const settings = (): Settings => settingsFromEnv(process.env);

/** Throws 404 when a feature is off here. */
export function requireFeature(feature: Feature, env: Env = process.env): void {
  if (!settingsFromEnv(env)[feature]) throw new HttpError(404, "off", "This isn’t switched on here yet.");
}
