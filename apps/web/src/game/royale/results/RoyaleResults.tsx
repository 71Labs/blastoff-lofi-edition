"use client";
/**
 * After a Royale match, like the 3v3's: your yeti on the snow, cheering or gutted, with your place
 * over them; under them how it went and what to do next. It covers the match, which plays on.
 */
import Image from "next/image";
import { useId } from "react";
import { RankedNote } from "../../account";
import { ART } from "../../ui/art-manifest";
import { Confetti } from "../../ui/battle/Confetti";
import shared from "../../ui/battle/results.module.css";
import { Figure } from "../../ui/components/Figure";
import { Action } from "../../ui/components/Kit";
import { Snow } from "../../ui/components/Snow";
import { cx } from "../../ui/cx";
import { useFocusOnMount } from "../../ui/use-motion";
import { royaleResultView, type RoyaleMatchResult } from "./royale-result";
import styles from "./royale-results.module.css";

export interface RoyaleResultsProps {
  /** royaleMatchResult(loop.state, loop.characters), taken once you're out or it's over. */
  result: RoyaleMatchResult;
  /** Your entrant index. */
  playerId: number;
  onPlayAgain(): void;
  onHome(): void;
}

export function RoyaleResults({ result, playerId, onPlayAgain, onHome }: RoyaleResultsProps) {
  const id = useId();
  const heading = useFocusOnMount<HTMLHeadingElement>();
  const view = royaleResultView(result, playerId);
  return (
    <section aria-labelledby={id} className={styles.over}>
      <div className={cx(shared.page, styles.page)} data-outcome={view.won ? "win" : "loss"}>
        <div className={shared.scene}>
          <div aria-hidden="true" className={shared.sky}>
            <Image src={ART.home.stage.src} alt="" fill sizes="max(100vw, 140vh)" priority />
          </div>
          <header className={shared.outcome}>
            <h1 id={id} ref={heading} tabIndex={-1} className={shared.title}>
              {view.title}
            </h1>
            <p className={cx(shared.detail, styles.detail)}>{view.detail}</p>
          </header>
          <div aria-hidden="true" className={cx(shared.crew, styles.you)}>
            <span>
              <Figure id={result.characters[playerId]!} mood={view.won ? "won" : "lost"} sizes="(orientation: portrait) 70vw, 36vw" />
            </span>
          </div>
          {view.won ? <Confetti /> : null}
          <Snow />
        </div>
        <div className={cx(shared.sheet, styles.sheet)}>
          <dl className={styles.stats}>
            {view.stats.map((stat) => (
              <div key={stat.label}>
                <dt>{stat.label}</dt>
                <dd>{stat.value}</dd>
              </div>
            ))}
          </dl>
          <nav aria-label="What next" className={cx(shared.next, styles.next)}>
            <Action size="lg" onClick={onPlayAgain} data-pad-default="">
              Play again
            </Action>
            <Action tone="secondary" onClick={onHome}>
              Go home
            </Action>
            <RankedNote seed={result.seed} className={shared.ranked} />
          </nav>
        </div>
      </div>
    </section>
  );
}
