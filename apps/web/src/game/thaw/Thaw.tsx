"use client";
/**
 * The Thaw: test Bitcoin to Sui, with the wait drawn as ice melting. machine.ts says where a
 * deposit is; this draws it. The page never holds a key or a coin: the player sends from their own
 * Bitcoin wallet, and their own Sui wallet asks them before it signs.
 */
import Image from "next/image";
import { useCallback, useEffect, useId, useReducer, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AccountButton, openSheet, useAccount } from "../account";
import form from "../account/account.module.css";
import { BRAND, BRAND_LINES } from "../brand";
import { ART } from "../ui/art-manifest";
import { Action, actionClass } from "../ui/components/Kit";
import { Snow } from "../ui/components/Snow";
import { cx } from "../ui/cx";
import { LinkWallet, messageOf } from "../wallet/LinkWallet";
import type { SuiWallet } from "../wallet/connect";
import { thawApi } from "../wallet/wallet-api";
import { useWallet } from "../wallet/wallet-store";
import type { ThawAnswer, ThawRules } from "./answer";
import { QrCode } from "./QrCode";
import { START, inBitcoin, minutesLeft, moving, next, recall, remember, thawState, type ThawState } from "./machine";
import styles from "./thaw.module.css";

const ASK_EVERY_MS = 30_000;
const storageKey = (accountId: string) => `lofi:thaw:${accountId}`;
const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private windows can refuse. The account has it too.
  }
};

export function Thaw() {
  const { status, account } = useAccount();
  const wallet = useWallet();
  return (
    <main className={styles.page}>
      <div aria-hidden="true" className={styles.sky}>
        <Image src={ART.home.stage.src} alt="" fill sizes="max(100vw, 178vh)" quality={90} priority />
        <Snow />
      </div>
      <header className={styles.top}>
        {/* Whole page loads: the game's pages don't live under this one's content policy. */}
        <a href="/hub" className={styles.wordmark} aria-label={`${BRAND}: back to the hub`}>
          {BRAND_LINES[0]} <span>{BRAND_LINES[1]}</span>
        </a>
        <AccountButton />
      </header>
      <section aria-labelledby="thaw-title" className={styles.card}>
        <p className={styles.test}>Test money</p>
        <header className={styles.intro}>
          <h1 id="thaw-title" className={styles.title}>
            The Thaw
          </h1>
          <p className={form.note}>Bring Bitcoin over to Sui with Hashi. This is a practice run on test networks: the coins are worth nothing. Never send real Bitcoin here.</p>
        </header>
        {status === "unknown" || (account && !wallet.answer && !wallet.failed && !wallet.off) ? (
          <p role="status" className={form.status}>
            One moment…
          </p>
        ) : !account ? (
          <>
            <Guards />
            <Action size="lg" onClick={openSheet}>
              Sign in to start
            </Action>
          </>
        ) : wallet.failed || wallet.off ? (
          <p role="alert" className={form.error}>
            We couldn’t read your wallet just now. Reload the page in a minute.
          </p>
        ) : (
          <Deposit key={account.id} accountId={account.id} linked={wallet.answer?.wallet?.address ?? null} />
        )}
      </section>
    </main>
  );
}

function Guards() {
  return <p className={form.note}>We never hold your coins or your keys. Hashi keeps the Bitcoin: a committee of Sui’s validators and a separate guardian both have to sign before any of it moves.</p>;
}

function Deposit({ accountId, linked }: { accountId: string; linked: string | null }) {
  const [known, tell] = useReducer(next, START, () => recall(read(storageKey(accountId))));
  const [answer, setAnswer] = useState<ThawAnswer | null>(null);
  const [offline, setOffline] = useState<string | null>(null);
  const state = thawState(known);
  const watching = moving(state);

  const take = useCallback((fresh: ThawAnswer) => {
    setAnswer(fresh);
    setOffline(null);
    tell({ type: "answer", answer: fresh });
  }, []);
  const ask = useCallback(() => thawApi.read().then(take, (error: unknown) => setOffline(messageOf(error))), [take]);

  useEffect(() => write(storageKey(accountId), remember(known)), [accountId, known]);
  // Now, when the wallet changes, and when you come back to the tab; while a deposit is moving, every half minute too.
  useEffect(() => {
    void ask();
    const seen = () => document.visibilityState === "visible" && void ask();
    document.addEventListener("visibilitychange", seen);
    const timer = watching ? setInterval(seen, ASK_EVERY_MS) : undefined;
    return () => {
      document.removeEventListener("visibilitychange", seen);
      clearInterval(timer);
    };
  }, [ask, linked, watching]);

  // A new screen: start reading, and tabbing, from its heading.
  const box = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else box.current?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
  }, [state.at]);

  const restart = () => {
    tell({ type: "restart" });
    void thawApi.clear().then(take, (error: unknown) => setOffline(messageOf(error)));
  };

  if (!linked && !known.deposit)
    return (
      <>
        <Guards />
        <h2 className={form.heading}>Where should the coins go?</h2>
        <p className={form.note}>To a Sui wallet you already own. Your game passkey can’t be used: it only works on this site.</p>
        <LinkWallet tone="primary" />
      </>
    );

  return (
    <div ref={box} className={styles.step}>
      <Step state={state} rules={known.rules} linked={linked} owner={known.deposit?.owner ?? linked} address={answer?.wallet === linked ? answer?.address ?? null : null} asked={answer !== null} tell={tell} take={take} restart={restart} ask={ask} />
      <p role="alert" className={form.error}>
        {offline}
      </p>
    </div>
  );
}

interface StepProps {
  state: ThawState;
  rules: ThawRules | null;
  linked: string | null;
  owner: string | null;
  address: string | null;
  /** The server has answered at least once. */
  asked: boolean;
  tell: (event: { type: "sent" } | { type: "back" }) => void;
  take: (answer: ThawAnswer) => void;
  restart: () => void;
  ask: () => Promise<void>;
}

const Heading = ({ children }: { children: ReactNode }) => (
  <h2 tabIndex={-1} className={styles.heading}>
    {children}
  </h2>
);

function Step(props: StepProps) {
  const { state, rules, restart, ask } = props;
  switch (state.at) {
    case "address":
      return <Address {...props} />;
    case "looking":
      return <Looking {...props} />;
    case "telling":
      return <Telling {...props} state={state} />;
    case "freezing":
      return (
        <>
          <Heading>Melting the ice</Heading>
          <Ice melted={state.blocks} of={state.needed} />
          <p role="status" className={form.note}>
            <strong className={styles.count}>
              {state.blocks} of {state.needed}
            </strong>{" "}
            Bitcoin blocks. About {minutesLeft(state.blocks, state.needed)} minutes to go, give or take. You can close this page, or go and play: it carries on without you.
          </p>
          <Facts sats={state.sats} txid={state.txid} />
          <PlayMeanwhile />
        </>
      );
    case "handing":
      return (
        <>
          <Heading>{state.readyAtMs === null ? "Hashi is checking" : `Now a ${Math.round((rules?.delayMs ?? 600_000) / 60_000)} minute wait`}</Heading>
          <Ice melted={rules?.confirmations ?? 6} of={rules?.confirmations ?? 6} />
          <p role="status" className={form.note}>
            {state.readyAtMs === null
              ? "Bitcoin is done. Hashi’s committee is looking at your deposit now. That usually takes a few minutes, and can take longer when the committee changes."
              : `The committee has agreed. Hashi waits a little before it makes your coins, in case anything looks wrong. Ready around ${new Date(state.readyAtMs).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`}
          </p>
          <Facts sats={state.sats} txid={state.txid} />
          <PlayMeanwhile />
        </>
      );
    case "thawed":
      return (
        <>
          <Heading>Thawed</Heading>
          <p role="status" className={form.note}>
            {state.sats === null ? "Your test Bitcoin is" : `${inBitcoin(state.sats)} test Bitcoin is`} on Sui’s test network now, in the wallet you linked{props.owner ? "" : "."}
            {props.owner ? <span className={styles.id}> {props.owner}</span> : null}
          </p>
          <Facts sats={state.sats} txid={state.txid} />
          <Action onClick={restart}>Thaw some more</Action>
        </>
      );
    case "tooSmall":
      return (
        <>
          <Heading>This one can’t cross</Heading>
          <p role="status" className={form.note}>
            You sent {inBitcoin(state.sats)}, and Hashi takes {rules ? inBitcoin(rules.minSats) : "more than that"} or more in one go. Smaller amounts don’t add up, and we can’t send it back: only Hashi can move what’s at that address.
          </p>
          <Facts sats={state.sats} txid={state.txid} />
          <Action onClick={restart}>Start a new deposit</Action>
        </>
      );
    case "stuck":
      return (
        <>
          <Heading>{state.why === "unread" ? "We can’t see it right now" : state.why === "paused" ? "Hashi is paused" : "Bitcoin doesn’t have it"}</Heading>
          <p role="status" className={form.note}>
            {state.why === "unread"
              ? "The test networks aren’t answering us. Your deposit doesn’t depend on this page, and we’ve kept its transaction."
              : state.why === "paused"
                ? "Hashi has stopped taking deposits for now. Your coins are at your address, and you can carry on from here when it opens again."
                : "The test network has dropped this transaction. Look in your Bitcoin wallet: it may have been replaced by another one."}
          </p>
          <Facts sats={null} txid={state.txid} />
          <p className={form.note}>Still stuck? Ask Hashi’s own team, and give them the transaction ID.</p>
          <Buttons>
            <Action onClick={() => void ask()}>Check again</Action>
            <Action tone="secondary" onClick={restart}>
              Change transaction
            </Action>
          </Buttons>
        </>
      );
  }
}

const Buttons = ({ children }: { children: ReactNode }) => <div className={form.pair}>{children}</div>;

const PlayMeanwhile = () => (
  <a href="/hub" className={actionClass("secondary")}>
    Play while you wait
  </a>
);

function Facts({ sats, txid }: { sats: number | null; txid: string }) {
  return (
    <dl className={styles.facts}>
      {sats === null ? null : (
        <div>
          <dt>Test Bitcoin</dt>
          <dd>{inBitcoin(sats)}</dd>
        </div>
      )}
      <div>
        <dt>Bitcoin transaction</dt>
        <dd className={styles.id}>{txid}</dd>
      </div>
    </dl>
  );
}

/** A row of ice, one block for each of Bitcoin's. The words beside it say the number. */
function Ice({ melted, of }: { melted: number; of: number }) {
  return (
    <div aria-hidden="true" className={styles.ice}>
      {Array.from({ length: of }, (_, i) => (
        <span key={i} data-melted={i < melted || undefined} />
      ))}
    </div>
  );
}

/** Your address, worked out here as well as on the server. "differ" means don't send anything. */
function useAgreed(owner: string | null, address: string | null) {
  const [result, setResult] = useState<{ for: string; value: string | "differ" | "unread" } | null>(null);
  const [tries, setTries] = useState(0);
  const key = `${owner} ${address} ${tries}`;
  useEffect(() => {
    if (!owner || !address) return;
    let alive = true;
    void import("./hashi-browser")
      .then((browser) => browser.agreedAddress(owner, address))
      .then(
        (agreed) => alive && setResult({ for: key, value: agreed ?? "differ" }),
        () => alive && setResult({ for: key, value: "unread" }),
      );
    return () => {
      alive = false;
    };
  }, [owner, address, key]);
  return { agreed: result?.for === key ? result.value : null, again: () => setTries((n) => n + 1) };
}

function Address({ rules, linked, address, asked, tell, ask }: StepProps) {
  const { agreed, again } = useAgreed(linked, address);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);

  if (asked && (!rules || !address))
    return (
      <>
        <Heading>We can’t reach Hashi right now</Heading>
        <p className={form.note}>We won’t show an address we can’t check. Try again in a few minutes.</p>
        <Action onClick={() => void ask()}>Check again</Action>
      </>
    );
  if (rules?.paused)
    return (
      <>
        <Heading>Hashi is paused</Heading>
        <p className={form.note}>It isn’t taking deposits for now, so don’t send anything yet.</p>
        <Action onClick={() => void ask()}>Check again</Action>
      </>
    );
  if (agreed === "differ" || agreed === "unread")
    return (
      <>
        <Heading>{agreed === "differ" ? "Don’t send anything" : "We can’t check your address"}</Heading>
        <p role="alert" className={form.note}>
          {agreed === "differ" ? "Your browser and our server worked out different addresses, so one of them is wrong. We won’t show either." : "Your browser couldn’t reach Sui’s test network to check the address, so we won’t show it yet."}
        </p>
        <Action onClick={() => (void ask(), again())}>Check again</Action>
      </>
    );
  if (!rules || !agreed)
    return (
      <p role="status" className={form.status}>
        Working out your address, here and on our server…
      </p>
    );

  const smallest = inBitcoin(rules.minSats);
  return (
    <>
      <Guards />
      <Heading>Before you send</Heading>
      <dl className={styles.facts}>
        <div>
          <dt>Smallest deposit</dt>
          <dd>{smallest} test Bitcoin</dd>
        </div>
        <div>
          <dt>Smallest withdrawal</dt>
          <dd>{inBitcoin(rules.withdrawMinSats)} test Bitcoin</dd>
        </div>
        <div>
          <dt>Most a withdrawal can cost</dt>
          <dd>{inBitcoin(rules.feeSats)} test Bitcoin</dd>
        </div>
        <div>
          <dt>How long it takes</dt>
          <dd>About {Math.round((rules.confirmations * 10 + rules.delayMs / 60_000) / 10) * 10} minutes</dd>
        </div>
      </dl>
      <p className={form.note}>Your Bitcoin wallet adds its own fee when you send. Anything under {smallest} can’t cross and we can’t get it back, so send it all in one go.</p>

      <h3 className={form.heading}>Your address on Bitcoin’s test network (signet)</h3>
      <div className={styles.address}>
        <QrCode text={agreed} label={`QR code for the test address ${agreed}`} className={styles.qr} />
        <div className={form.way}>
          <p className={styles.id}>{agreed}</p>
          <Action
            tone="secondary"
            onClick={() =>
              void navigator.clipboard.writeText(agreed).then(
                () => setCopied("yes"),
                () => setCopied("no"),
              )
            }
          >
            Copy address
          </Action>
          <p role="status" className={form.status}>
            {copied === "yes" ? "Copied. Check the first and last letters after you paste it." : copied === "no" ? "Your browser wouldn’t copy it. Select the address and copy it yourself." : null}
          </p>
          <p className={form.note}>Send test money only, {smallest} test Bitcoin or more. Your browser and our server both worked out this address, and they agree.</p>
        </div>
      </div>
      <Action size="lg" onClick={() => tell({ type: "sent" })}>
        I’ve sent it
      </Action>
    </>
  );
}

function Looking({ tell, take, linked }: StepProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (state.busy) return;
    setState({ busy: true, error: null });
    try {
      take(await thawApi.save({ txid: input.current!.value.trim().toLowerCase() }));
    } catch (error) {
      setState({ busy: false, error: messageOf(error) });
      input.current?.focus();
    }
  }

  return (
    <>
      <Heading>Which transaction is it?</Heading>
      <form noValidate onSubmit={(event) => void submit(event)} className={form.form}>
        <label htmlFor={id} className={form.heading}>
          Transaction ID
        </label>
        <p id={`${id}-help`} className={form.note}>
          Paste it from your Bitcoin wallet, where it may be called a TXID. It’s 64 letters and numbers.
        </p>
        <input ref={input} id={id} name="txid" type="text" inputMode="text" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-invalid={state.error !== null || undefined} aria-describedby={`${id}-help ${id}-error`} className={form.input} />
        <p id={`${id}-error`} role="alert" className={form.error}>
          {state.error}
        </p>
        <Action type="submit" block aria-disabled={state.busy || !linked || undefined}>
          Find my deposit
        </Action>
        <p role="status" className={form.status}>
          {state.busy ? "Looking on Bitcoin’s test network…" : null}
        </p>
      </form>
      <Action tone="secondary" onClick={() => tell({ type: "back" })}>
        Show the address
      </Action>
    </>
  );
}

function Telling({ state, owner, take, restart }: StepProps & { state: Extract<ThawState, { at: "telling" }> }) {
  const [step, setStep] = useState<{ busy?: string; error?: string; wallets?: SuiWallet[] }>({});
  const working = useRef(false);

  async function send(chosen?: SuiWallet) {
    if (working.current || !owner) return;
    working.current = true;
    setStep({ busy: "Looking for your wallet…" });
    try {
      const { tellHashi, walletsFor } = await import("./hashi-browser");
      const wallets = chosen ? [chosen] : await walletsFor(owner);
      if (wallets.length === 0) throw new Error("There’s no Sui wallet in this browser. Open this page where your linked wallet is.");
      if (wallets.length > 1) return setStep({ wallets });
      const wallet = wallets[0]!;
      setStep({ busy: `Open ${wallet.name} to say yes…` });
      const digest = await tellHashi(wallet, owner, state.txid, state.outputs);
      setStep({ busy: "Sent. Checking with Hashi…" });
      take(await thawApi.save({ txid: state.txid, digest }));
      setStep({});
    } catch (error) {
      setStep({ error: messageOf(error) });
    } finally {
      working.current = false;
    }
  }

  return (
    <>
      <Heading>{state.again ? "Tell Hashi again" : "Found it. Now tell Hashi"}</Heading>
      <p className={form.note}>
        {state.again
          ? "Hashi dropped the last request because it took too long. Your Bitcoin hasn’t moved, and you can ask again."
          : "Hashi doesn’t watch Bitcoin by itself, so your Sui wallet has to point it at your deposit. It costs a little testnet SUI, which is free test money too."}
      </p>
      <Facts sats={state.sats} txid={state.txid} />
      {step.wallets ? (
        <div role="group" aria-label="Your wallets" className={form.way}>
          {step.wallets.map((wallet) => (
            <Action key={wallet.name} block onClick={() => void send(wallet)}>
              Use {wallet.name}
            </Action>
          ))}
        </div>
      ) : (
        <Action size="lg" aria-disabled={step.busy ? true : undefined} onClick={() => void send()}>
          Tell Hashi
        </Action>
      )}
      <p role="status" className={form.status}>
        {step.busy}
      </p>
      <p role="alert" className={form.error}>
        {step.error}
      </p>
      <Action tone="secondary" onClick={restart} className={cx(step.busy && "invisible")}>
        Change transaction
      </Action>
    </>
  );
}
