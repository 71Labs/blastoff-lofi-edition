"use client";
/** The second lock's switch, in the account sheet (docs/accounts.md). Passkey accounts only. */
import { useEffect, useId, useRef, useState } from "react";
import { Action } from "../ui/components/Kit";
import { Switch } from "../ui/components/Switch";
import type { Account } from "./api";
import { canHoldLock, changeSecondLock, useAccountStore, type Busy } from "./account-store";
import styles from "./account.module.css";

const WAITING: Partial<Record<Exclude<Busy, null>, string>> = {
  lock: "Confirm it’s you, to make the new key…",
  "lock-check": "Confirm once more, to check that it opens…",
  sign: "Confirm it’s you on your device…",
  again: "Once more with the same passkey, so we’re sure which one it is…",
  check: "One moment…",
};

export function SecondLock({ account }: { account: Account }) {
  const offered = useAccountStore((s) => s.methods?.secondLock ?? false);
  const busy = useAccountStore((s) => s.busy);
  const [can, setCan] = useState<boolean | null | undefined>(undefined);
  const [asking, setAsking] = useState(false);
  /** This part's own wait, not the sheet's. */
  const [changing, setChanging] = useState(false);
  const [done, setDone] = useState("");
  const [problem, setProblem] = useState("");
  const headingId = useId();
  const warning = useRef<HTMLDivElement>(null);
  const part = useRef<HTMLElement>(null);
  const shown = account.provider === "passkey" && (offered || account.secondLock);
  const on = account.secondLock;

  useEffect(() => {
    if (shown && can === undefined) void canHoldLock().then(setCan, () => setCan(null));
  }, [shown, can]);
  useEffect(() => {
    if (asking) warning.current?.focus();
  }, [asking]);

  if (!shown || (!on && can === undefined)) return null;

  async function change(next: boolean) {
    if (busy) return;
    setDone("");
    setProblem("");
    setChanging(true);
    const failed = await changeSecondLock(next);
    setChanging(false);
    setAsking(false);
    if (failed) setProblem(failed);
    else setDone(next ? "The second lock is on." : "The second lock is off.");
    // It may have just learned that this passkey can't.
    setCan(await canHoldLock().catch(() => null));
    part.current?.focus({ preventScroll: true });
  }

  function ask(next: boolean) {
    if (busy) return;
    setDone("");
    setProblem("");
    if (next) setAsking(true);
    else void change(false);
  }

  return (
    <section ref={part} tabIndex={-1} aria-labelledby={headingId} className={styles.lock}>
      <h3 id={headingId} className={styles.heading}>
        Second lock
      </h3>
      {!on && can === false ? (
        <p className={styles.note}>You can’t add a second lock here: this browser or passkey can’t hold the extra key it needs. If you update either one, sign out and in again to check.</p>
      ) : (
        <Switch
          label="Add a second lock"
          description={on ? "Signing in needs both of your keys. To turn this off, you need both too." : "Adds a post-quantum key to your passkey. Signing in then needs both, still in one step."}
          checked={on}
          onChange={ask}
        />
      )}
      {asking && !on ? (
        <div ref={warning} tabIndex={-1} role="group" aria-label="Before you turn it on" className={styles.warning}>
          <p className={styles.warningTitle}>Before you turn it on</p>
          <ul>
            <li>You can only sign in where your passkey can open the lock. Some browsers, devices and password managers can’t.</li>
            <li>If you lose your passkey, or move it somewhere that can’t open the lock, you lose this account. We can’t let you back in.</li>
            <li>Your other devices are signed out, and sign in with both keys from then on.</li>
            <li>Your device asks twice: once to make the key, once to check that it opens.</li>
          </ul>
          <div className={styles.pair}>
            <Action block aria-disabled={busy !== null || undefined} onClick={() => void change(true)}>
              Turn on lock
            </Action>
            <Action
              block
              tone="secondary"
              aria-disabled={busy !== null || undefined}
              onClick={() => {
                if (busy) return;
                setAsking(false);
                part.current?.focus({ preventScroll: true });
              }}
            >
              Keep it off
            </Action>
          </div>
        </div>
      ) : null}
      <p role="alert" className={styles.error}>
        {problem}
      </p>
      <p role="status" className={styles.status}>
        {changing && busy ? WAITING[busy] : done}
      </p>
    </section>
  );
}
