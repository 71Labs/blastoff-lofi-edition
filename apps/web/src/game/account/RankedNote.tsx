"use client";
/** On the results: whether the match you've just played is on the leaderboard. Nothing while you're signed out. */
import styles from "./account.module.css";
import { useAccountStore } from "./account-store";
import { useRankedStore, type RankedState } from "./ranked";

const COPY: Record<Exclude<RankedState["is"], "refused">, string> = {
  checking: "Checking this match for the leaderboard…",
  counted: "Checked by the server and counted.",
  waiting: "We couldn’t reach the server. We’ll check this match when you’re back online.",
  unranked: "This match isn’t ranked: we couldn’t reach the server before it started.",
};

export function RankedNote({ seed, className }: { seed: number; className?: string }) {
  const signedIn = useAccountStore((s) => s.status === "signed-in");
  const state = useRankedStore((s) => s.matches[seed]);
  if (!signedIn || !state) return null;
  return (
    <p role="status" className={className}>
      {state.is === "refused" ? `${state.why} It isn’t on the leaderboard.` : COPY[state.is]}
      {state.is === "counted" && state.proof ? (
        <>
          {" "}
          {/* In a tab of its own, so the results are still here after. */}
          <a href={`/proof/${state.proof}`} target="_blank" className={styles.proof}>
            See the proof
          </a>
        </>
      ) : null}
    </p>
  );
}
