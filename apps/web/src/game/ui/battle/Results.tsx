"use client";
/**
 * After a battle: your three out on the snow, cheering or gutted, with the score either side of
 * them; under them both crews' numbers and what to do next.
 */
import Image from "next/image";
import { useId, type CSSProperties } from "react";
import { RULES } from "@lofi/game-core";
import type { AgentStats, BattleResult, SlotIndex, TeamId } from "@/game/contracts";
import { getCharacter } from "@/game/data/roster";
import { useGameStore } from "@/game/session";
import { ART } from "../art-manifest";
import { Figure } from "../components/Figure";
import { Action, Bar } from "../components/Kit";
import { Portrait } from "../components/Portrait";
import { Snow } from "../components/Snow";
import { characterAt, outcomeSummary, teamStats } from "../debrief";
import { useFocusOnMount } from "../use-motion";
import styles from "./results.module.css";

const COLUMNS: { label: string; of: (row: AgentStats) => number }[] = [
  { label: "Banked", of: (r) => r.deposits },
  { label: "Grabbed", of: (r) => r.pickups },
  { label: "Hits", of: (r) => r.hits + r.knockdowns },
  { label: "Dropped", of: (r) => r.dropped },
];
const MOOD = { win: "won", loss: "lost", draw: "ready" } as const;

/** Your best in the middle, the other two either side. */
function lineUp(result: BattleResult): SlotIndex[] {
  const mine = result.playerTeam;
  const best = result.mvp?.team === mine ? result.mvp.slot : 0;
  const [left, right] = ([0, 1, 2] as SlotIndex[]).filter((slot) => slot !== best);
  return [left!, best, right!];
}

export function Results() {
  const result = useGameStore((s) => s.result);
  const rematch = useGameStore((s) => s.rematch);
  const goTo = useGameStore((s) => s.goTo);
  const heading = useFocusOnMount<HTMLHeadingElement>();
  if (!result) return null;
  const mine = result.playerTeam;
  const rival: TeamId = mine === 0 ? 1 : 0;
  const rivalName = result.squads[rival].name;
  const outcome = outcomeSummary(result);
  return (
    <main className={styles.page} data-outcome={outcome.kind}>
      <section className={styles.scene}>
        <div aria-hidden="true" className={styles.sky}>
          <Image src={ART.home.stage.src} alt="" fill sizes="max(100vw, 140vh)" priority />
        </div>
        <header className={styles.outcome}>
          <h1 ref={heading} tabIndex={-1} className={styles.title}>
            {outcome.title}
          </h1>
          <p className={styles.detail}>{outcome.detail}</p>
        </header>
        <Score side="home" name="Your crew" score={result.score[mine]} />
        <Score side="away" name={rivalName} score={result.score[rival]} />
        <div aria-hidden="true" className={styles.crew}>
          {lineUp(result).map((slot) => (
            <span key={slot}>
              <Figure id={characterAt(result, mine, slot)} mood={MOOD[outcome.kind]} sizes="(orientation: portrait) 46vw, 30vw" />
            </span>
          ))}
        </div>
        {outcome.kind === "win" ? <Confetti /> : null}
        <Snow />
      </section>

      <div className={styles.sheet}>
        <CrewTable result={result} team={mine} title="Your crew" />
        <nav aria-label="What next" className={styles.next}>
          <Action size="lg" onClick={() => rematch()} data-pad-default="">
            Play again
          </Action>
          <Action tone="secondary" onClick={() => goTo("squad")}>
            Change crew
          </Action>
        </nav>
        <CrewTable result={result} team={rival} title={rivalName} />
      </div>
    </main>
  );
}

function Score({ side, name, score }: { side: "home" | "away"; name: string; score: number }) {
  return (
    <p className={styles.score} data-side={side}>
      <span className={styles.scoreName}>{name}</span>
      <span className={styles.number}>{score}</span>
      <Bar value={score / RULES.fuelToWin} className={styles.rocket} />
    </p>
  );
}

const PIECES = Array.from({ length: 28 }, (_, i) => ({
  "--x": `${(i * 61.8) % 100}%`,
  "--wait": `${-((i * 0.37) % 4.6)}s`,
  "--last": `${3.6 + ((i * 7) % 10) / 5}s`,
  "--drift": `${((i * 29) % 90) - 45}px`,
}));

function Confetti() {
  return (
    <div aria-hidden="true" className={styles.confetti}>
      {PIECES.map((style, i) => (
        <span key={i} style={style as CSSProperties} />
      ))}
    </div>
  );
}

function CrewTable({ result, team, title }: { result: BattleResult; team: TeamId; title: string }) {
  const id = useId();
  const best = team === result.playerTeam ? result.mvp : result.opponentMvp;
  return (
    <section aria-labelledby={id} className={styles.table} data-side={team === result.playerTeam ? "home" : "away"}>
      <table aria-labelledby={id}>
        <thead>
          <tr>
            <th scope="col" id={id}>
              {title}
            </th>
            {COLUMNS.map((c) => (
              <th key={c.label} scope="col">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {teamStats(result, team).map((row) => {
            const who = characterAt(result, team, row.slot);
            return (
              <tr key={row.slot}>
                <th scope="row">
                  <span className={styles.who}>
                    <Portrait id={who} sizes="48px" eager className={styles.face} />
                    {getCharacter(who).name}
                    {best?.team === team && best.slot === row.slot ? <span className={styles.best}>Best</span> : null}
                  </span>
                </th>
                {COLUMNS.map((c) => (
                  <td key={c.label} data-none={c.of(row) === 0 || undefined}>
                    {c.of(row)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
