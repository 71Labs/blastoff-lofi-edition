"use client";
/** The account sheet: the ways to sign in, or your account once you have. */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { asset } from "@/game/asset";
import { cx } from "../ui/cx";
import { Dialog } from "../ui/components/Dialog";
import { Glyph } from "../ui/components/Icon";
import { Action } from "../ui/components/Kit";
import { SheetHeader } from "../ui/components/SheetHeader";
import { WalletSection } from "../wallet/WalletSection";
import type { Account } from "./api";
import { closeSheet, continueWithGoogle, continueWithPasskey, rename, signOut, useAccountStore, type Busy, type SyncState } from "./account-store";
import { SecondLock } from "./SecondLock";
import styles from "./account.module.css";

const WAITING: Partial<Record<Exclude<Busy, null>, string>> = {
  create: "Follow your device to create the passkey…",
  sign: "Now confirm it’s you on your device…",
  again: "Once more with the same passkey, so we’re sure which one it is…",
  google: "Taking you to Google…",
  check: "One moment…",
};

const SAVED: Record<SyncState, string> = {
  idle: "",
  saving: "Saving your progress…",
  saved: "Your progress is saved to your account.",
  failed: "We couldn’t save just now. We’ll keep trying while you play.",
};

export default function SignInSheet() {
  const titleId = useId();
  const account = useAccountStore((s) => s.account);
  return (
    <Dialog open onClose={closeSheet} titleId={titleId}>
      <SheetHeader
        titleId={titleId}
        title={account ? account.name : "Sign in"}
        description={account ? (account.provider === "google" ? `Signed in with Google${account.email ? ` as ${account.email}` : ""}` : "Signed in with a passkey") : "Sign in to keep your progress on every device. You can play without it too."}
        onClose={closeSheet}
        closeLabel={account ? "Close account" : "Close sign-in"}
      />
      <Problem />
      {account ? <Signed account={account} /> : <Ways />}
    </Dialog>
  );
}

function Problem() {
  const error = useAccountStore((s) => s.error);
  return (
    <p role="alert" className={cx(styles.error, styles.sheetError)}>
      {error}
    </p>
  );
}

function Ways() {
  const busy = useAccountStore((s) => s.busy);
  const methods = useAccountStore((s) => s.methods);
  if (methods && !methods.passkey) return <p className={styles.note}>Sign-in isn’t switched on here yet. Your progress stays on this device.</p>;
  // Focusable while it waits, so the keyboard isn't thrown out of the sheet; a press does nothing.
  const waiting = busy !== null || undefined;
  return (
    <div className={styles.ways}>
      <section className={styles.way} aria-label="Passkey">
        <p className={styles.note}>A passkey is your face, fingerprint or screen lock. There’s no password to remember.</p>
        <div className={styles.pair}>
          <Action block aria-disabled={waiting} data-autofocus="" onClick={() => void continueWithPasskey("create")}>
            Create a passkey
          </Action>
          <Action block tone="secondary" aria-disabled={waiting} onClick={() => void continueWithPasskey("use")}>
            Use my passkey
          </Action>
        </div>
      </section>
      {methods?.google === false ? null : (
        <section className={styles.way} aria-label="Google">
          <Action block tone="secondary" aria-disabled={waiting} icon={<img src={asset("/ui/google.svg")} alt="" width={22} height={22} />} onClick={() => void continueWithGoogle()}>
            Continue with Google
          </Action>
        </section>
      )}
      <p role="status" className={styles.status}>
        {busy ? WAITING[busy] : null}
      </p>
    </div>
  );
}

function Signed({ account }: { account: Account }) {
  const busy = useAccountStore((s) => s.busy);
  const sync = useAccountStore((s) => s.sync);
  const royale = useAccountStore((s) => s.records.royale);
  const top = useRef<HTMLDivElement>(null);
  // The button you pressed is gone: carry on from here.
  useEffect(() => top.current?.focus({ preventScroll: true }), []);
  return (
    <div ref={top} tabIndex={-1} className={styles.ways}>
      <p role="status" className={styles.saved} data-state={sync}>
        {sync === "saved" ? <Glyph name="check" className="size-5" /> : null}
        {SAVED[sync]}
      </p>
      {royale && royale.played > 0 ? (
        <section aria-labelledby="royale-record">
          <h3 id="royale-record" className={styles.heading}>
            Battle royale
          </h3>
          <dl className={styles.tally}>
            <Tally label="Matches" value={royale.played} />
            <Tally label="Wins" value={royale.wins} />
            <Tally label="Best place" value={royale.bestPlace ?? "–"} />
            <Tally label="Knockouts" value={royale.knockouts} />
          </dl>
        </section>
      ) : null}
      <WalletSection />
      <NameForm account={account} />
      <SecondLock account={account} />
      <div className={styles.way}>
        <Action block tone="secondary" aria-disabled={busy !== null || undefined} onClick={() => void signOut()}>
          Sign out
        </Action>
        <p className={styles.note}>This device keeps a copy of your progress when you sign out.</p>
      </div>
    </div>
  );
}

function Tally({ label, value }: { label: string; value: number | string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function NameForm({ account }: { account: Account }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<{ kind: "idle" | "saving" | "saved" | "error"; text: string }>({ kind: "idle", text: "" });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (state.kind === "saving") return;
    setState({ kind: "saving", text: "Saving your name…" });
    try {
      await rename(input.current!.value);
      setState({ kind: "saved", text: "Name saved." });
    } catch (error) {
      setState({ kind: "error", text: error instanceof Error ? error.message : "We couldn’t save that. Try again." });
      input.current?.focus();
    }
  }

  const wrong = state.kind === "error";
  return (
    <form className={styles.form} onSubmit={(event) => void submit(event)} noValidate>
      <label htmlFor={id} className={styles.heading}>
        Your name
      </label>
      <div className={styles.field}>
        <input
          ref={input}
          id={id}
          type="text"
          inputMode="text"
          name="nickname"
          autoComplete="nickname"
          spellCheck={false}
          defaultValue={account.name}
          aria-invalid={wrong || undefined}
          aria-describedby={`${id}-note`}
          className={styles.input}
        />
        <Action type="submit" tone="secondary" aria-disabled={state.kind === "saving" || undefined}>
          Save name
        </Action>
      </div>
      <p className={styles.note}>This is the name everyone sees on the leaderboard.</p>
      <p id={`${id}-note`} role={wrong ? "alert" : "status"} className={wrong ? styles.error : styles.status}>
        {state.text}
      </p>
    </form>
  );
}
