"use client";
/** "Sign in", or your name once you have: opens the account sheet, whose code comes with it. */
import dynamic from "next/dynamic";
import { useEffect } from "react";
import { cx } from "../ui/cx";
import { Glyph } from "../ui/components/Icon";
import { openSheet, syncProgress, useAccountStore } from "./account-store";
import { useAccount } from "./use-account";
import styles from "./account.module.css";

const SignInSheet = dynamic(() => import("./SignInSheet"), { ssr: false });

export function AccountButton({ className }: { className?: string }) {
  const { account } = useAccount();
  const open = useAccountStore((s) => s.sheetOpen);
  // Back from a game: send what it saved, and take anything newer before the next one.
  useEffect(() => void syncProgress(), []);
  return (
    <>
      <button type="button" className={cx(styles.button, className)} aria-haspopup="dialog" onClick={openSheet}>
        {account ? (
          <>
            <Glyph name="check" className="size-4" />
            <span className="sr-only">Open your account: </span>
            <span className={styles.buttonName}>{account.name}</span>
          </>
        ) : (
          "Sign in"
        )}
      </button>
      {open ? <SignInSheet /> : null}
    </>
  );
}
