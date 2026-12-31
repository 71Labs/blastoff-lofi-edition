/**
 * The browser's own side of Hashi, loaded when it's needed: it works out your deposit address
 * without asking us, and makes the transaction your wallet sends to tell Hashi about a deposit.
 * Sui testnet only, fixed here.
 */
import { hashi } from "@mysten/hashi";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { WalletError, connect, installedWallets, sendOnTestnet, type SuiWallet } from "../wallet/connect";
import type { PaidOutput } from "./answer";

const client = new SuiGrpcClient({ network: "testnet", baseUrl: "https://fullnode.testnet.sui.io:443" }).$extend(hashi());

/** Your address, if this browser works out the same one our server did. Null when they differ: nothing should be sent then. */
export async function agreedAddress(owner: string, fromServer: string): Promise<string | null> {
  const ours = await client.hashi.generateDepositAddress({ suiAddress: owner });
  return ours === fromServer && ours.startsWith("tb1p") ? ours : null;
}

/** The installed wallets that hold `owner`, or all of them when none has said yet. */
export async function walletsFor(owner: string): Promise<SuiWallet[]> {
  const wallets = await installedWallets();
  const open = wallets.filter((wallet) => wallet.accounts.some((account) => account.address === owner));
  return open.length > 0 ? open : wallets;
}

/** Has your wallet tell Hashi about the outputs that paid you. Answers the Sui transaction. */
export async function tellHashi(wallet: SuiWallet, owner: string, txid: string, outputs: readonly PaidOutput[]): Promise<string> {
  const account = await connect(wallet, owner);
  const { balance } = await client.core.getBalance({ owner });
  if (BigInt(balance.balance) === 0n) throw new WalletError("Your wallet needs a little testnet SUI to send this. It’s free from Sui’s own faucet, at faucet.sui.io.");
  const transaction = client.hashi.tx.deposit({ txid: `0x${txid}`, utxos: outputs.map(({ vout, sats }) => ({ vout, amountSats: BigInt(sats) })), recipient: owner });
  transaction.setSenderIfNotSet(owner);
  return sendOnTestnet(wallet, account, { toJSON: () => transaction.toJSON({ client }) });
}
