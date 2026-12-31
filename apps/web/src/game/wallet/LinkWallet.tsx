"use client";
/** The button that links a wallet: finds what's installed, asks which if there are several, then has it sign our message. */
import { useRef, useState } from "react";
import account from "../account/account.module.css";
import { Action, type ActionTone } from "../ui/components/Kit";
import type { SuiWallet } from "./connect";
import { walletApi } from "./wallet-api";
import { changeWallet } from "./wallet-store";

type Step = { at: "idle" } | { at: "busy"; text: string } | { at: "choose"; wallets: SuiWallet[] } | { at: "none" } | { at: "error"; text: string };

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Try again.");

export function LinkWallet({ tone = "secondary" }: { tone?: ActionTone }) {
  const [step, setStep] = useState<Step>({ at: "idle" });
  const busy = useRef(false);

  async function run(work: () => Promise<Step>, text: string) {
    if (busy.current) return;
    busy.current = true;
    setStep({ at: "busy", text });
    try {
      setStep(await work());
    } catch (error) {
      setStep({ at: "error", text: messageOf(error) });
    } finally {
      busy.current = false;
    }
  }

  const link = (wallet: SuiWallet) =>
    run(async () => {
      const { connect, signMessage } = await import("./connect");
      const from = await connect(wallet);
      const { message } = await walletApi.challenge();
      const signature = await signMessage(wallet, from, message);
      await changeWallet(() => walletApi.link({ message, signature, address: from.address }));
      return { at: "idle" };
    }, `Open ${wallet.name} to say yes…`);

  const find = async () => {
    let only: SuiWallet | undefined;
    await run(async () => {
      const wallets = await (await import("./connect")).installedWallets();
      if (wallets.length === 0) return { at: "none" };
      if (wallets.length === 1) only = wallets[0];
      return { at: "choose", wallets };
    }, "Looking for your wallet…");
    if (only) await link(only);
  };

  return (
    <div className={account.way}>
      {step.at === "choose" ? (
        <div role="group" aria-label="Your wallets" className={account.way}>
          {step.wallets.map((wallet) => (
            <Action key={wallet.name} block tone="secondary" icon={<img src={wallet.icon} alt="" width={24} height={24} />} onClick={() => void link(wallet)}>
              Use {wallet.name}
            </Action>
          ))}
        </div>
      ) : (
        <Action block tone={tone} aria-disabled={step.at === "busy" || undefined} onClick={() => void find()}>
          Link a Sui wallet
        </Action>
      )}
      <p className={account.note}>You sign a short message to show it’s yours. It moves nothing, costs nothing, and only you see the address.</p>
      <p role="status" className={account.status}>
        {step.at === "busy" ? step.text : step.at === "none" ? "There’s no Sui wallet in this browser. Add one, or open this page in your wallet app’s own browser." : null}
      </p>
      <p role="alert" className={account.error}>
        {step.at === "error" ? step.text : null}
      </p>
    </div>
  );
}
