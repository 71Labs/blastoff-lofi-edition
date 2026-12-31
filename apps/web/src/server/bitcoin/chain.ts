/**
 * What we ask Sui itself (docs/plans/hashi.md): a balance on mainnet, and whether a zkLogin
 * signature holds. Tests pin their own with `setChain`.
 */
import { SuiGrpcClient } from "@mysten/sui/grpc";

export interface Chain {
  /** How much of a coin an address holds, on Sui mainnet. */
  balance(owner: string, coinType: string): Promise<bigint>;
  /** zkLogin proofs last as long as Sui's epochs do, so only the chain can check one. */
  verifyZkLogin(message: Uint8Array, signature: string, address: string): Promise<boolean>;
}

const WAIT_MS = 6_000;

/** `work`, given up on after `ms`: a page never waits on a chain for longer. */
export function within<T>(work: Promise<T>, ms = WAIT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

let client: SuiGrpcClient | null = null;
const mainnet = () => (client ??= new SuiGrpcClient({ network: "mainnet", baseUrl: "https://fullnode.mainnet.sui.io:443" }));

const live: Chain = {
  balance: async (owner, coinType) => BigInt((await within(mainnet().core.getBalance({ owner, coinType }))).balance.balance),
  verifyZkLogin: async (message, signature, address) => (await within(mainnet().core.verifySignature({ personalMessage: message, signature, address, checkAddressAliases: false }))).valid,
};

let override: Chain | null = null;

/** Tests: what the chain answers (null goes back to the real one). */
export function setChain(chain: Chain | null): void {
  override = chain;
}

export const chain = (): Chain => override ?? live;
