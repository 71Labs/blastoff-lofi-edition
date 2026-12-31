/**
 * The hub, between the front page and the games: the three modes with how you've done in each, the
 * leaderboard, and your account in the corner. Every mode comes back here.
 */
import Image from "next/image";
import Link from "next/link";
import { AccountButton } from "../../account";
import { BRAND, BRAND_LINES } from "../../brand";
import { ART } from "../art-manifest";
import { Snow } from "../components/Snow";
import { FullscreenButton } from "../shell/FullscreenButton";
import { Leaderboard } from "./Leaderboard";
import { StormCalls } from "./StormCalls";
import { YourRecord } from "./YourRecord";
import styles from "./hub.module.css";

/** `focus`: where Lofi stands in the picture, for the narrow cuts. */
const MODES = [
  { board: "island", href: "/world", art: ART.home.world, focus: "70% 50%", name: "Explore the island", line: "Quests, cars, boats and something big in the ice." },
  { board: "battle", href: "/play", art: ART.home.battle, focus: "9% 50%", name: "Start a 3v3 battle", line: "Two crews, one frozen lake. Fill your rocket first." },
  { board: "royale", href: "/play/royale", art: ART.home.royale, focus: "20% 50%", name: "Play the Royale", line: "Twenty yetis with snow guns. Be the last one standing." },
] as const;

/** `calls`: Storm Calls is switched on (server/settings.ts). Without it the hub is as it was. */
export function Hub({ calls = false }: { calls?: boolean }) {
  return (
    <main className={styles.page}>
      <div aria-hidden="true" className={styles.sky}>
        <Image src={ART.home.stage.src} alt="" fill sizes="max(100vw, 178vh)" quality={90} priority />
        <Snow />
      </div>

      <header className={styles.top}>
        <h1 className="sr-only">Game hub</h1>
        <Link href="/" className={styles.wordmark} aria-label={`${BRAND}: back to the front page`}>
          {BRAND_LINES[0]} <span>{BRAND_LINES[1]}</span>
        </Link>
        <div className={styles.corner}>
          <AccountButton />
          <FullscreenButton className={styles.fullscreen} />
        </div>
      </header>

      <nav aria-label="Pick a game" className={styles.modes}>
        {MODES.map((mode, i) => (
          <Link key={mode.board} href={mode.href} className={styles.mode} data-enter-game="" data-pad-default={i === 0 ? "" : undefined}>
            <span className={styles.picture}>
              <Image src={mode.art.src} alt="" fill sizes="(max-width: 48rem) 100vw, 45vw" quality={90} priority style={{ objectPosition: mode.focus }} />
            </span>
            <span className={styles.text}>
              <span className={styles.name}>{mode.name}</span>
              <span className={styles.line}>{mode.line}</span>
              <YourRecord board={mode.board} />
            </span>
          </Link>
        ))}
      </nav>

      <Leaderboard calls={calls} />
      {calls ? <StormCalls /> : null}
    </main>
  );
}
