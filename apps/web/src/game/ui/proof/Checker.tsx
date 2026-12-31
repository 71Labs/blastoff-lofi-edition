"use client";
/**
 * "Check it yourself": reads the match's record from Sui in this browser, then hashes the replay and
 * plays it again (game/proof/verify.ts), and shows how each check went.
 */
import { useEffect, useRef, useState } from "react";
import type { Played } from "../../ranked/replay";
import { verifyMatch, type Bundle, type Check, type CheckKey, type ProofAnswer, type Verdict } from "../../proof/verify";
import { Glyph, type GlyphName } from "../components/Icon";
import { Action, actionClass } from "../components/Kit";
import styles from "./proof.module.css";

const NAMES: Record<CheckKey, string> = { sui: "The record on Sui", setup: "The setup", inputs: "What was pressed", replay: "The match, played again" };
const MARKS: Record<Check["is"], { word: string; glyph: GlyphName }> = { pass: { word: "Passed", glyph: "check" }, fail: { word: "Failed", glyph: "close" }, unknown: { word: "Not checked", glyph: "minus" } };
const VERDICTS: Record<Verdict["is"], string> = {
  pass: "It checks out. This match happened the way it says here.",
  fail: "It doesn’t check out. Something here isn’t what was recorded.",
  unknown: "We couldn’t finish the check.",
};
const POLL_MS = 4_000;
const POLLS = 15;

/** The match played again in a worker, so the page doesn't freeze. */
function replayInWorker(mode: ProofAnswer["mode"], seed: number, bundle: Bundle): Promise<Played | null> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("../../proof/replay.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Played | null>) => (worker.terminate(), resolve(data));
    worker.onerror = () => (worker.terminate(), reject(new Error("The replay stopped")));
    worker.postMessage({ mode, seed, bundle });
  });
}

async function fetchMatch(id: string): Promise<ProofAnswer> {
  const answer = await fetch(`/api/proof/${id}`, { signal: AbortSignal.timeout(20_000) });
  if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
  return (await answer.json()) as ProofAnswer;
}

export function Checker({ match: first }: { match: ProofAnswer }) {
  const [match, setMatch] = useState(first);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // Still on its way to Sui: look again until it's there.
  const waiting = match.state === "waiting";
  useEffect(() => {
    if (!waiting) return;
    let polls = 0;
    const timer = window.setInterval(() => {
      if (++polls >= POLLS) window.clearInterval(timer);
      fetchMatch(first.id).then(setMatch, () => undefined);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [waiting, first.id]);

  useEffect(() => {
    if (verdict) heading.current?.focus();
  }, [verdict]);

  async function check() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    setVerdict(null);
    try {
      const [fresh, chain] = await Promise.all([fetchMatch(first.id), import("../../proof/chain")]);
      const client = chain.testnet();
      // What this page shows is what's held against Sui.
      setVerdict(await verifyMatch({ ...match, bundle: fresh.bundle }, { readChain: (id) => chain.readChainMatch(client, id, AbortSignal.timeout(20_000)), replay: replayInWorker }));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const tx = verdict?.record?.tx ?? match.tx;
  return (
    <>
      <section aria-labelledby="check-title" className={styles.check}>
        <h2 id="check-title" className={styles.heading}>
          Don’t take our word for it
        </h2>
        <p className={styles.text}>
          {match.state === "recorded"
            ? "This match is on Sui, a public network, where nobody can change it unseen. Your browser can read it there, play the match again from what was pressed, and see whether they agree."
            : waiting
              ? "This match is on its way to Sui, a public network. It usually takes a few seconds, and you can check it as soon as it’s there."
              : "The board on Sui didn’t take this match, so there’s no record to check it against."}
        </p>
        {match.state === "recorded" ? (
          <div className={styles.actions}>
            <Action onClick={() => void check()} aria-disabled={busy}>
              {busy ? "Checking…" : verdict ? "Check again" : "Check it yourself"}
            </Action>
            {tx ? (
              <a href={`https://suiscan.xyz/testnet/tx/${tx}`} target="_blank" rel="noreferrer" className={actionClass("secondary")}>
                See it on Sui
              </a>
            ) : null}
          </div>
        ) : null}
        <p role="status" className={styles.text} data-empty={!busy && !failed ? "" : undefined}>
          {busy ? "Reading Sui and playing the match again…" : failed ? "We couldn’t get the replay. Check your connection and try again." : ""}
        </p>
      </section>

      {verdict ? (
        <section aria-labelledby="verdict" className={styles.verdict} data-is={verdict.is}>
          <h2 id="verdict" ref={heading} tabIndex={-1} className={styles.heading}>
            {VERDICTS[verdict.is]}
          </h2>
          <ul className={styles.checks}>
            {verdict.checks.map(({ key, is, detail }) => (
              <li key={key} data-is={is}>
                <span className={styles.mark}>
                  <Glyph name={MARKS[is].glyph} />
                </span>
                <span className={styles.name}>{NAMES[key]}</span>
                <span className={styles.word}>{MARKS[is].word}</span>
                <span className={styles.detail}>{detail}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p className={styles.small}>
        This shows what was pressed and that it earns this result under the game’s rules. It can’t show who was pressing: a program that plays well would pass too. The record is on Sui’s test network.
      </p>
    </>
  );
}
