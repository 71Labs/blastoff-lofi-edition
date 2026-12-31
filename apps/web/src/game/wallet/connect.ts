/**
 * The wallets installed in this browser, by the Wallet Standard, and what we ask of one: to say who
 * it is, to sign a message, and in the Thaw to sign and send a transaction you approve there. Loaded
 * only when you press a button that needs it.
 */
import {
  getWallets,
  signAndExecuteTransaction,
  type StandardConnectFeature,
  type SuiSignPersonalMessageFeature,
  type Wallet,
  type WalletAccount,
  type WalletWithRequiredFeatures,
} from "@mysten/wallet-standard";

export type SuiWallet = Wallet & { features: StandardConnectFeature & SuiSignPersonalMessageFeature };

export class WalletError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "WalletError";
  }
}

const usable = (wallet: Wallet): wallet is SuiWallet => "standard:connect" in wallet.features && "sui:signPersonalMessage" in wallet.features && wallet.chains.some((chain) => chain.startsWith("sui:"));

/** Wallets answer as they load: `waitMs` gives a slow one a moment when there's none yet. */
export async function installedWallets(waitMs = 400): Promise<SuiWallet[]> {
  const wallets = getWallets();
  if (!wallets.get().some(usable)) {
    await new Promise<void>((done) => {
      const off = wallets.on("register", () => finish());
      const timer = setTimeout(() => finish(), waitMs);
      const finish = () => {
        off();
        clearTimeout(timer);
        done();
      };
    });
  }
  return wallets.get().filter(usable);
}

/** A closed prompt and a refusal look alike from here, whichever way a wallet says it. */
function asWalletError(error: unknown, wallet: Wallet): WalletError {
  if (error instanceof WalletError) return error;
  return new WalletError(`${wallet.name} didn’t go through with it. Open it, then try again.`, { cause: error });
}

const onSui = (account: WalletAccount) => account.chains.some((chain) => chain.startsWith("sui:"));

/** The wallet's account: the one at `address` when you give one, else its first. Asks you the first time. */
export async function connect(wallet: SuiWallet, address?: string): Promise<WalletAccount> {
  try {
    const { accounts } = await wallet.features["standard:connect"].connect();
    const found = accounts.find((account) => onSui(account) && (!address || account.address === address));
    if (found) return found;
  } catch (error) {
    throw asWalletError(error, wallet);
  }
  throw new WalletError(address ? `${wallet.name} isn’t open on the wallet you linked. Switch to it there, then try again.` : `${wallet.name} has no Sui account to link.`);
}

export async function signMessage(wallet: SuiWallet, account: WalletAccount, message: string): Promise<string> {
  try {
    const { signature } = await wallet.features["sui:signPersonalMessage"].signPersonalMessage({ account, message: new TextEncoder().encode(message) });
    return signature;
  } catch (error) {
    throw asWalletError(error, wallet);
  }
}

/** Shows a transaction in the wallet, on Sui testnet only, and sends it once you approve. Answers its digest. */
export async function sendOnTestnet(wallet: SuiWallet, account: WalletAccount, transaction: { toJSON: () => Promise<string> }): Promise<string> {
  if (!wallet.chains.includes("sui:testnet")) throw new WalletError(`${wallet.name} can’t use Sui testnet. Link a wallet that can.`);
  try {
    const { digest } = await signAndExecuteTransaction(wallet as unknown as WalletWithRequiredFeatures, { account, chain: "sui:testnet", transaction });
    return digest;
  } catch (error) {
    throw asWalletError(error, wallet);
  }
}
