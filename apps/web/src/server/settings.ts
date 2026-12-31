/**
 * What's switched on, from the environment (apps/web/.env.example names each one). In production everything
 * is off until its variable says "on"; a dev server has it all on. Read it on the server only: a
 * page passes down what its parts need, and every route checks for itself.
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
} as const;

export type Feature = keyof typeof VARIABLES;
export type Settings = Readonly<Record<Feature, boolean>>;

export function settingsFromEnv(env: Env): Settings {
  const on = (name: string) => {
    const value = env[name]?.trim().toLowerCase();
    return value ? value === "on" : !isProduction(env);
  };
  return Object.fromEntries(Object.entries(VARIABLES).map(([feature, name]) => [feature, on(name)])) as Record<Feature, boolean>;
}

export const settings = (): Settings => settingsFromEnv(process.env);

/** Throws 404 when a feature is off here. */
export function requireFeature(feature: Feature, env: Env = process.env): void {
  if (!settingsFromEnv(env)[feature]) throw new HttpError(404, "off", "This isn’t switched on here yet.");
}
