"use client";
/**
 * The leaderboard (server/leaderboard.ts): one mode at a time, the top twenty and, further down,
 * you. Matches you play signed in are on it, once the server has checked them, and so are your
 * settled calls while Storm Calls is on.
 */
import { useCallback, useEffect, useState } from "react";
import { api, openSheet, useAccount, useRankedStore, type Board, type BoardRow, type Boards, type Standing } from "../../account";
import { cx } from "../cx";
import { Action } from "../components/Kit";
import { SegmentedControl } from "../components/Segmented";
import styles from "./hub.module.css";

const TABS = [
  { value: "royale", label: "Royale" },
  { value: "battle", label: "3v3" },
] as const;
const CALLS_TAB = { value: "calls", label: "Calls" } as const;

/** What a board's two numbers are. */
const HEADS: Record<Board, [string, string]> = { royale: ["Wins", "Knockouts"], battle: ["Wins", "Knockouts"], calls: ["Points", "Right calls"] };

const EMPTY: Record<Board, string> = {
  royale: "Nobody’s on this board yet. Knock someone out and you’re top of it.",
  battle: "Nobody’s on this board yet. Win a battle and you’re top of it.",
  calls: "Nobody’s on this board yet. Make a right call and you’re top of it.",
};

type Loaded = { state: "loading" | "failed" | "off" } | { state: "ready"; boards: Boards<BoardRow[]> };
type Mine = { key: string; standings: Boards<Standing> };

/** `calls`: whether Storm Calls is on, which brings its board. */
export function Leaderboard({ calls = false }: { calls?: boolean }) {
  const { status, account, sync } = useAccount();
  const counted = useRankedStore((s) => s.counted);
  const [board, setBoard] = useState<Board>("royale");
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [mine, setMine] = useState<Mine | null>(null);

  const load = useCallback(async () => {
    setLoaded({ state: "loading" });
    try {
      const boards = await api.boards();
      setLoaded(boards ? { state: "ready", boards } : { state: "off" });
    } catch {
      setLoaded({ state: "failed" });
    }
  }, []);
  useEffect(() => void load(), [load]);

  // Where you are, once what you've just played has been counted. Changing tabs asks again: a call may have settled.
  const id = account?.id;
  useEffect(() => {
    if (!id) return setMine(null);
    if (sync !== "saved") return;
    let gone = false;
    api.standings().then(
      (answer) => gone || setMine(answer),
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [id, sync, counted, board]);

  const rows = loaded.state === "ready" ? (loaded.boards[board] ?? []) : [];
  const standing = mine?.standings[board] ?? null;
  const listed = rows.some((row) => row.key === mine?.key);
  return (
    <section id="leaderboard" aria-labelledby="leaderboard-title" className={styles.board}>
      <h2 id="leaderboard-title" className={styles.title}>
        Leaderboard
      </h2>
      <div data-pad-tabs="">
        <SegmentedControl name="board" legend="Which game" hideLegend options={calls ? [...TABS, CALLS_TAB] : TABS} value={board} onChange={setBoard} />
      </div>

      <div className={styles.rows} tabIndex={rows.length > 6 ? 0 : undefined} role="region" aria-label="Standings">
        {rows.length > 0 || standing ? (
          <table>
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Place</span>
                </th>
                <th scope="col">Yeti</th>
                <th scope="col">{HEADS[board][0]}</th>
                <th scope="col">{HEADS[board][1]}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ key, ...row }) => (
                <Row key={key} {...row} you={key === mine?.key} />
              ))}
              {standing && account && !listed ? <Row place={standing.place} name={account.boardName} tally={standing.tally} you below /> : null}
            </tbody>
          </table>
        ) : (
          <p role="status" className={styles.note}>
            {loaded.state === "loading" ? "Getting the scores…" : loaded.state === "failed" ? "We couldn’t get the scores." : loaded.state === "off" ? "The leaderboard isn’t switched on here yet." : EMPTY[board]}
          </p>
        )}
        {loaded.state === "failed" ? (
          <Action tone="secondary" onClick={() => void load()}>
            Try again
          </Action>
        ) : null}
      </div>

      {loaded.state === "off" ? null : status === "signed-out" ? (
        <div className={styles.join}>
          <p className={styles.note}>{board === "calls" ? "Sign in and your calls count here." : "Sign in before you play and your matches count here."}</p>
          <Action tone="secondary" aria-haspopup="dialog" onClick={openSheet}>
            Sign in
          </Action>
        </div>
      ) : account && account.boardName !== account.name ? (
        <div className={styles.join}>
          <p className={styles.note}>
            You’re <strong>{account.boardName}</strong> on here until you choose.
          </p>
          <Action tone="secondary" aria-haspopup="dialog" onClick={openSheet}>
            Choose a name
          </Action>
        </div>
      ) : null}
    </section>
  );
}

function Row({ place, name, tally, you, below = false }: Pick<BoardRow, "place" | "name" | "tally"> & { you: boolean; /** Under the ones shown: held in view. */ below?: boolean }) {
  return (
    <tr className={cx(you && styles.you, below && styles.below)}>
      <td className={styles.place} data-top={place <= 3 || undefined}>
        {place}
      </td>
      <th scope="row">
        <span className={styles.who} title={name}>
          {name}
        </span>
        {you ? <span className={styles.tag}>You</span> : null}
      </th>
      <td>{tally[0]}</td>
      <td>{tally[1]}</td>
    </tr>
  );
}
