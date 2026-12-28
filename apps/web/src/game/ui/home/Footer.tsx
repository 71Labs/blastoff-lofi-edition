/**
 * The foot of the front page: every way in and around, then his family standing in the snow behind
 * the game's name, as wide as the screen.
 */
import Image from "next/image";
import Link from "next/link";
import type { CharacterId } from "../../contracts";
import { BRAND_LINES } from "../../brand";
import { getYeti } from "../../data/crew";
import { Snow } from "../components/Snow";
import styles from "./footer.module.css";

const HERE = [
  ["#story", "How he woke up"],
  ["#island", "The island"],
  ["#battle", "3v3 battles"],
  ["#royale", "The Royale"],
  ["#crew", "The crew"],
  ["#foes", "What else thawed"],
  ["#controls", "How to play"],
  ["#questions", "Questions"],
] as const;

/** Left to right behind the letters, him in the middle. */
const FAMILY: readonly CharacterId[] = ["boulder", "pema", "howl", "lofi", "tashi", "nima", "shiver"];

export function Footer() {
  return (
    <footer className={styles.foot}>
      <div className={styles.ways}>
        <nav aria-label="Play">
          <h2 className={styles.label}>Play</h2>
          <ul className={styles.big}>
            <li>
              <Link href="/world" data-enter-game="">
                Explore the island
              </Link>
            </li>
            <li>
              <Link href="/play" data-enter-game="">
                Start a 3v3 battle
              </Link>
            </li>
            <li>
              <Link href="/play/royale" data-enter-game="">
                Play the Royale
              </Link>
            </li>
          </ul>
        </nav>
        <nav aria-label="On this page">
          <h2 className={styles.label}>On this page</h2>
          <ul className={styles.list}>
            {HERE.map(([to, name]) => (
              <li key={to}>
                <a href={to}>{name}</a>
              </li>
            ))}
          </ul>
        </nav>
        <nav aria-label="Lofi elsewhere">
          <h2 className={styles.label}>The yeti himself</h2>
          <ul className={styles.list}>
            <li>
              <a href="https://lofitheyeti.com">lofitheyeti.com</a>
            </li>
            <li>
              <a href="https://x.com/lofitheyeti">@lofitheyeti on X</a>
            </li>
          </ul>
        </nav>
      </div>

      <div className={styles.stage}>
        <Snow />
        <div aria-hidden="true" className={styles.family}>
          {FAMILY.map((id) => (
            <span key={id}>
              <Image src={getYeti(id).portraitUrl} alt="" width={640} height={640} sizes={id === "lofi" ? "(max-width: 40rem) 75vw, 29vw" : "(max-width: 40rem) 55vw, 21vw"} draggable={false} />
            </span>
          ))}
        </div>
        <p aria-hidden="true" className={styles.name}>
          {BRAND_LINES[0]} <span>{BRAND_LINES[1]}</span>
        </p>
        <svg aria-hidden="true" viewBox="0 0 1440 120" preserveAspectRatio="none" className={styles.drift}>
          <path d="M0 58C120 30 236 26 372 40s238 26 372 14 214-38 356-34 236 34 340 26v76H0Z" />
        </svg>
      </div>

      <div className={styles.end}>
        <p>Made by fans of Lofi the Yeti. Not an official game.</p>
        <a href="#top">
          Back to the top
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 19V5m-6 6 6-6 6 6" />
          </svg>
        </a>
      </div>
    </footer>
  );
}
