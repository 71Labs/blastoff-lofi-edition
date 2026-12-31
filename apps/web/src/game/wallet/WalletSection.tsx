"use client";
/** Your linked wallet and the Miner, in the account sheet. Nothing here when linking isn't switched on. */
import Image from "next/image";
import { useId, useRef, useState } from "react";
import account from "../account/account.module.css";
import { ART } from "../ui/art-manifest";
import { Glyph } from "../ui/components/Icon";
import { Action, actionClass } from "../ui/components/Kit";
import { Switch } from "../ui/components/Switch";
import { LinkWallet, messageOf } from "./LinkWallet";
import { walletApi, type WalletAnswer } from "./wallet-api";
import { changeWallet, loadWallet, useWallet } from "./wallet-store";
import { useAccountStore } from "../account/account-store";
import styles from "./wallet.module.css";

const STANDING: Record<NonNullable<WalletAnswer["miner"]>, string> = {
  held: "Your wallet holds Bitcoin on Sui, so the Miner is yours.",
  none: "There’s no Hashi Bitcoin in this wallet yet, so Lofi stays as he is.",
  unknown: "We can’t check your wallet right now, so Lofi is himself for a while. Try again in a few minutes.",
};

export function WalletSection() {
  const { answer, off, failed } = useWallet();
  const id = useId();
  const accountId = useAccountStore((s) => s.account?.id);
  if (off || (!answer && !failed)) return null;
  return (
    <section aria-labelledby={id} className={account.way}>
      <div className={styles.miner}>
        <Image src={ART.portraits.miner} alt="Lofi with gold fur and a miner’s lamp" width={88} height={88} className={styles.face} />
        <div>
          <h3 id={id} className={account.heading}>
            The Miner
          </h3>
          <p className={account.note}>Hold Bitcoin on Sui, made by Hashi, and Lofi can wear gold fur and a miner’s lamp. It changes how he looks, not how he plays.</p>
        </div>
      </div>
      {!answer ? (
        <>
          <p className={account.note}>We couldn’t read your wallet just now.</p>
          <Action block tone="secondary" onClick={() => accountId && void loadWallet(accountId)}>
            Try again
          </Action>
        </>
      ) : answer.wallet ? (
        <Linked answer={answer} address={answer.wallet.address} />
      ) : (
        <LinkWallet />
      )}
      {/* A whole page load, not a hop: /thaw has its own content policy, which only a new page gets. */}
      {answer?.thaw ? (
        <p className={account.note}>
          <a href="/thaw" className={styles.link}>
            Try the Thaw: Bitcoin to Sui, with test money
          </a>
        </p>
      ) : null}
    </section>
  );
}

export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

function Linked({ answer, address }: { answer: WalletAnswer; address: string }) {
  const [state, setState] = useState<{ busy: string | null; error: string | null }>({ busy: null, error: null });
  const working = useRef(false);

  async function change(work: () => Promise<WalletAnswer>, text: string) {
    if (working.current) return;
    working.current = true;
    setState({ busy: text, error: null });
    try {
      await changeWallet(work);
      setState({ busy: null, error: null });
    } catch (error) {
      setState({ busy: null, error: messageOf(error) });
    } finally {
      working.current = false;
    }
  }

  const waiting = state.busy !== null || undefined;
  return (
    <>
      <details className={styles.address}>
        <summary>
          Linked to <span>{shortAddress(address)}</span>
        </summary>
        <p>{address}</p>
      </details>
      <p role="status" className={account.saved} data-state={answer.miner === "held" ? "saved" : undefined}>
        {answer.miner === "held" ? <Glyph name="check" className="size-5 flex-none" /> : null}
        {state.busy ?? STANDING[answer.miner ?? "unknown"]}
      </p>
      {answer.miner === "held" ? <Switch label="Wear the Miner" checked={answer.wears} onChange={(on) => void change(() => walletApi.wear(on), "Changing Lofi’s look…")} /> : null}
      <p role="alert" className={account.error}>
        {state.error}
      </p>
      <div className={account.pair}>
        <button type="button" aria-disabled={waiting} className={actionClass("secondary")} onClick={() => void change(walletApi.check, "Checking your wallet…")}>
          Check again
        </button>
        <button type="button" aria-disabled={waiting} className={actionClass("secondary")} onClick={() => void change(walletApi.unlink, "Unlinking your wallet…")}>
          Unlink wallet
        </button>
      </div>
    </>
  );
}
