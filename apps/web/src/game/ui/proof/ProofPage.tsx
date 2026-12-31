/** A ranked match's own page: how it went, and the check anyone can run on it (docs/PROOF.md). */
import Image from "next/image";
import Link from "next/link";
import { ordinal, seconds, type ProofAnswer } from "../../proof/verify";
import { ART } from "../art-manifest";
import { Figure } from "../components/Figure";
import { Snow } from "../components/Snow";
import { Checker } from "./Checker";
import styles from "./proof.module.css";

export const matchTitle = ({ mode, place }: Pick<ProofAnswer, "mode" | "place">) =>
  mode === "battle" ? (place === 1 ? "Won a 3v3 battle" : "Lost a 3v3 battle") : place === 1 ? "Won a Royale" : `${ordinal(place)} in a Royale`;

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function ProofPage({ match }: { match: ProofAnswer }) {
  const won = match.place === 1;
  const facts = [
    { label: "Result", value: match.mode === "battle" ? (won ? "Win" : "Loss") : ordinal(match.place) },
    { label: "Knockouts", value: match.knockouts },
    { label: "Length", value: seconds(match.ticks) },
  ];
  return (
    <main className={styles.page}>
      <div aria-hidden="true" className={styles.sky}>
        <Image src={ART.home.stage.src} alt="" fill sizes="max(100vw, 178vh)" priority />
        <Snow />
      </div>
      <Link href="/hub" className={styles.back}>
        Go to the game hub
      </Link>
      <header className={styles.intro}>
        <h1 className={styles.title}>{matchTitle(match)}</h1>
        <p className={styles.by}>
          <strong>{match.name}</strong>
          <time dateTime={new Date(match.playedAtMs).toISOString()}>{DATE.format(match.playedAtMs)}</time>
        </p>
      </header>
      <Figure id="lofi" mood={won ? "won" : "ready"} sizes="(max-width: 60rem) 1px, 34vw" className={styles.figure} />
      <div className={styles.panel}>
        <dl className={styles.facts}>
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
        <Checker match={match} />
      </div>
    </main>
  );
}
