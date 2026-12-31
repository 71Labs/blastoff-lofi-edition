/** What /api/thaw says: Hashi's rules now, your address, and how your deposit is doing. Read live, never guessed. */

/** Hashi's own numbers on its test network, which it can change. Amounts are in sats. */
export interface ThawRules {
  minSats: number;
  withdrawMinSats: number;
  /** The most Bitcoin's own fee can take from a withdrawal. */
  feeSats: number;
  confirmations: number;
  delayMs: number;
  paused: boolean;
}

/** The parts of a transaction that pay your address. */
export interface PaidOutput {
  vout: number;
  sats: number;
}

export interface BitcoinSide {
  confirmations: number;
  outputs: PaidOutput[];
}

export interface HashiSide {
  /**
   * "none": nobody has told Hashi about it. "asked": told, and its committee is checking. "approved":
   * agreed, waiting out the delay. "minted": the coin is in the wallet. "expired": Hashi dropped the
   * request, and it can be made again.
   */
  state: "none" | "asked" | "approved" | "minted" | "expired";
  askedAtMs: number | null;
  /** When an approved deposit can be finished. */
  readyAtMs: number | null;
}

export interface DepositAnswer {
  txid: string;
  /** The Sui address it's for: the wallet you had linked when you started. */
  owner: string;
  /** "missing": Bitcoin doesn't have the transaction. Null: we couldn't read Bitcoin just now. */
  bitcoin: BitcoinSide | "missing" | null;
  /** Null: we couldn't read Hashi just now. */
  hashi: HashiSide | null;
}

export interface ThawAnswer {
  /** Null: we couldn't read Hashi just now. */
  rules: ThawRules | null;
  wallet: string | null;
  /** The address as our server works it out. The browser works it out again before showing it. */
  address: string | null;
  deposit: DepositAnswer | null;
}
