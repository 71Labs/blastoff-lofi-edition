/** The wallet and Thaw routes, from the browser. A failure throws ApiError in words the player can read. */
import { call } from "../account/api";
import type { ThawAnswer } from "../thaw/answer";

export interface WalletAnswer {
  wallet: { address: string } | null;
  /** Does it hold Bitcoin on Sui? "unknown" when Sui can't be read; null with no wallet. */
  miner: "held" | "none" | "unknown" | null;
  checkedAtMs: number | null;
  /** They'd like to wear the Miner, and whether they are. */
  wears: boolean;
  wearing: boolean;
  /** The Thaw is open here. */
  thaw: boolean;
}

export const walletApi = {
  read: () => call<WalletAnswer>("GET", "/api/wallet"),
  challenge: () => call<{ message: string }>("POST", "/api/wallet/challenge"),
  link: (proof: { message: string; signature: string; address: string }) => call<WalletAnswer>("POST", "/api/wallet", proof),
  wear: (wears: boolean) => call<WalletAnswer>("PATCH", "/api/wallet", { wears }),
  check: () => call<WalletAnswer>("PATCH", "/api/wallet", { check: true }),
  unlink: () => call<WalletAnswer>("DELETE", "/api/wallet"),
};

export const thawApi = {
  read: () => call<ThawAnswer>("GET", "/api/thaw", undefined, false, 30_000),
  save: (deposit: { txid: string; digest?: string }) => call<ThawAnswer>("PUT", "/api/thaw", deposit, false, 30_000),
  clear: () => call<ThawAnswer>("DELETE", "/api/thaw", undefined, false, 30_000),
};
