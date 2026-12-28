/**
 * The front page: Lofi on his ice block with the three ways in, then what the game is. How he woke up,
 * the island, a 3v3 match, the Royale, everyone you can play, who's against you, the controls and the questions
 * people ask. The words are in facts.ts; the paintings come from scripts/yeti, the clips from the game (scripts/clips).
 */
import Image, { getImageProps } from "next/image";
import Link from "next/link";
import { AccountButton } from "../../account";
import { BRAND_LINES } from "../../brand";
import { RIVALS } from "../../data/crew";
import { MapNames } from "../../open-world/MapNames";
import { CAMPAIGN_MAP } from "../../open-world/campaign-map-manifest";
import { GunGlyph } from "../../royale/hud/glyphs";
import { cx } from "../cx";
import { Icon } from "../components/Icon";
import { actionClass, type ActionSize } from "../components/Kit";
import { Portrait } from "../components/Portrait";
import { Snow } from "../components/Snow";
import { ART } from "../art-manifest";
import { AbilityGlyph } from "../hud/AbilityGlyph";
import { FullscreenButton } from "../shell/FullscreenButton";
import { Clip } from "./Clip";
import { CrewBrowser } from "./CrewBrowser";
import { Footer } from "./Footer";
import { ABILITIES, BOSSES, CONTROLS, FOES, ISLAND_SHOTS, LEVELS, MATCH, ORDERS, PLACES, QUESTIONS, ROYALE, TO_FIND, type Shot } from "./facts";
import styles from "./landing.module.css";

const HERO = { alt: "Lofi, a white-furred yeti with a blue face, plants a yellow flag on a block of ice while his crew cheers", sizes: "max(100vw, 178vh)", loading: "eager", fetchPriority: "high" } as const;

function Explore({ size = "lg", first = false }: { size?: ActionSize; first?: boolean }) {
  return (
    <Link href="/world" className={actionClass("primary", size)} data-enter-game="" data-pad-default={first ? "" : undefined}>
      Explore the island
    </Link>
  );
}

function Battle({ primary = false }: { primary?: boolean }) {
  return (
    <Link href="/play" className={actionClass(primary ? "primary" : "secondary", "lg")} data-enter-game="">
      Start a 3v3 battle
    </Link>
  );
}

function Royale() {
  return (
    <Link href="/play/royale" className={actionClass("secondary", "lg")} data-enter-game="">
      Play the Royale
    </Link>
  );
}

function Shots({ shots, className, sizes }: { shots: readonly Shot[]; className?: string; sizes: string }) {
  return (
    <ul className={cx(styles.shots, className)}>
      {shots.map((shot) => (
        <li key={shot.name}>
          <div className={styles.frame}>
            <Clip name={shot.clip} alt={shot.alt} sizes={sizes} />
          </div>
          <h3 className={styles.name}>{shot.name}</h3>
          <p className={styles.line}>{shot.line}</p>
        </li>
      ))}
    </ul>
  );
}

export function Landing() {
  const wide = getImageProps({ ...HERO, quality: 90, ...ART.home.hero }).props;
  const tall = getImageProps({ ...HERO, quality: 90, ...ART.home["hero-tall"] }).props;
  const island = getImageProps({ src: ART.home.world.src, alt: "", fill: true, quality: 90, sizes: "(orientation: portrait) 1300px, 100vw" }).props;
  const islandTall = getImageProps({ alt: "", quality: 90, sizes: "656px", ...ART.home["world-tall"] }).props;
  return (
    <main className={styles.page}>
      <section id="top" className={styles.hero}>
        <picture>
          <source media="(max-aspect-ratio: 1/1)" srcSet={tall.srcSet} sizes="max(100vw, 67vh)" />
          <img {...wide} className={styles.scene} />
        </picture>
        <Snow />
        <div className={styles.corner}>
          <AccountButton />
          <FullscreenButton className="" />
        </div>
        <div className={styles.copy}>
          <h1 className={styles.wordmark}>
            {BRAND_LINES[0]} <span>{BRAND_LINES[1]}</span>
          </h1>
          <div className={styles.start}>
            <p className={styles.lead}>Ten thousand years in the ice, and he’s finally awake.</p>
            <nav aria-label="Play" className={styles.ways}>
              <Explore first />
              <Battle />
              <Royale />
            </nav>
          </div>
        </div>
      </section>

      <section aria-labelledby="story" className={cx(styles.section, styles.story)}>
        <div>
          <h2 id="story" className={styles.title}>
            The ice let him go
          </h2>
          <div className={styles.prose}>
            <p>Lofi fell asleep in the Himalayas and the ice closed over him. Ten thousand winters later it cracks open, and he wakes up on an island he doesn’t know.</p>
            <p>The beacon is dark. His family is scattered from the cove to the lighthouse. And the ice let other things go too.</p>
            <p>Find the others, light the beacons, and work out what the last signal was trying to say.</p>
          </div>
        </div>
        <div className={cx(styles.frame, styles.thaw)}>
          <Image src={ART.home.thaw.src} alt="Lofi standing in the snow, half out of a block of ice" fill sizes="(max-width: 56rem) 118vw, min(60vw, 1064px)" className={styles.art} />
          <Image src={ART.home["thaw-ice"].src} alt="" fill sizes="(max-width: 56rem) 118vw, min(60vw, 1064px)" className={cx(styles.art, styles.frozen)} />
        </div>
      </section>

      <section aria-labelledby="island" className={styles.section}>
        <header className={styles.head}>
          <h2 id="island" className={styles.title}>
            A whole island to thaw out
          </h2>
          <p className={styles.intro}>One open world, about a kilometre across, with no loading once you’re in. Follow the story, or get in a car and forget about it for an hour.</p>
          <Explore />
        </header>
        <Shots shots={ISLAND_SHOTS} className={styles.zigzag} sizes="(max-width: 48rem) 100vw, min(55vw, 914px)" />

        <div className={styles.atlas}>
          <div className={styles.map}>
            <Image src={CAMPAIGN_MAP.files["2048"]} alt="The island from above, its eight districts joined by roads" width={2048} height={2048} sizes="(max-width: 56rem) min(100vw, 754px), min(44vw, 754px)" />
            <MapNames />
          </div>
          <div>
            <h3 className={styles.subtitle}>Eight places to get to know</h3>
            <dl className={styles.places}>
              {PLACES.map((place) => (
                <div key={place.name}>
                  <dt>{place.name}</dt>
                  <dd>{place.line}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>

        <h3 className={styles.subtitle}>And plenty to find</h3>
        <ul className={styles.finds}>
          {TO_FIND.map((find) => (
            <li key={find.what}>
              <strong>{find.count}</strong> {find.what}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="battle" className={cx(styles.section, styles.band)}>
        <header className={styles.head}>
          <h2 id="battle" className={styles.title}>
            Ninety seconds on the frozen lake
          </h2>
          <p className={styles.intro}>Two crews of three, one lake and not enough fuel. You play one yeti; the other two play themselves and listen when you shout.</p>
          <Battle primary />
        </header>
        <div className={styles.match}>
          <div className={styles.frame}>
            <Clip name="battle" alt="Two crews of yetis racing for fuel between their rockets on a frozen lake" sizes="(max-width: 56rem) min(100vw, 754px), min(56vw, 961px)" />
          </div>
          <ol className={styles.steps}>
            {MATCH.map((step) => (
              <li key={step.name}>
                <span className={styles.badge}>
                  <Icon name={step.icon} className="size-8" />
                </span>
                <h3 className={styles.name}>{step.name}</h3>
                <p className={styles.line}>{step.line}</p>
              </li>
            ))}
          </ol>
        </div>
        <div className={styles.moves}>
          <div>
            <h3 className={styles.subtitle}>Three abilities, a few uses each</h3>
            <ul className={styles.moveList}>
              {ABILITIES.map((ability) => (
                <li key={ability.kind}>
                  <span className={styles.badge}>
                    <AbilityGlyph kind={ability.kind} className="size-8" />
                  </span>
                  <h4 className={styles.name}>{ability.name}</h4>
                  <p className={styles.line}>{ability.line}</p>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className={styles.subtitle}>Three orders to shout</h3>
            <ul className={styles.moveList}>
              {ORDERS.map((order) => (
                <li key={order.name}>
                  <span className={styles.badge}>
                    <Icon name={order.icon} className="size-8" />
                  </span>
                  <h4 className={styles.name}>{order.name}</h4>
                  <p className={styles.line}>{order.line}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <h3 className={styles.subtitle}>Four crews to beat</h3>
        <ul className={styles.rivals}>
          {RIVALS.map((crew) => (
            <li key={crew.id}>
              <span className={styles.rivalFaces}>
                {crew.lineup.map((id) => (
                  <Portrait key={id} id={id} sizes="64px" className={styles.rivalFace} />
                ))}
              </span>
              <h4 className={styles.name}>{crew.name}</h4>
              <p className={styles.line}>
                <strong>{LEVELS[crew.difficulty]}.</strong> {crew.blurb}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="royale" className={styles.section}>
        <header className={styles.head}>
          <h2 id="royale" className={styles.title}>
            Twenty drop in, one stays standing
          </h2>
          <p className={styles.intro}>A big snowy island, guns that shoot snow and a blizzard closing in. It’s you against nineteen others, all run by the computer.</p>
          <Royale />
        </header>
        <div className={styles.match}>
          <div className={styles.frame}>
            <Image src={ART.home.royale.src} alt="Yetis firing snow guns at each other in front of the rocket, while one more drops in from the sky" fill sizes="(max-width: 56rem) min(100vw, 754px), min(56vw, 961px)" className={styles.art} />
          </div>
          <ol className={styles.steps}>
            {ROYALE.map((step) => (
              <li key={step.name}>
                <span className={styles.badge}>{step.icon === "gun" ? <GunGlyph gun={2} className="w-11" /> : <AbilityGlyph kind={step.icon} className="size-8" />}</span>
                <h3 className={styles.name}>{step.name}</h3>
                <p className={styles.line}>{step.line}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section aria-labelledby="crew" className={styles.section}>
        <header className={styles.head}>
          <h2 id="crew" className={styles.title}>
            Meet the crew
          </h2>
          <p className={styles.intro}>Fifteen yetis, six jobs, and something each of them does better than anyone. Pick a face.</p>
        </header>
        <CrewBrowser />
      </section>

      <section aria-labelledby="foes" className={styles.section}>
        <header className={styles.head}>
          <h2 id="foes" className={styles.title}>
            He wasn’t the only one frozen
          </h2>
          <p className={styles.intro}>The same thaw woke everything else under the ice. None of it slept well.</p>
        </header>
        <Shots shots={BOSSES} className={styles.pair} sizes="(max-width: 48rem) 100vw, min(45vw, 778px)" />
        <Shots shots={FOES} className={styles.trio} sizes="(max-width: 48rem) 100vw, min(30vw, 506px)" />
      </section>

      <section aria-labelledby="controls" className={styles.section}>
        <header className={styles.head}>
          <h2 id="controls" className={styles.title}>
            How to play
          </h2>
          <p className={styles.intro}>
            On a phone, your left thumb moves and your right thumb does everything else. With a controller, the buttons show up on screen as you play. On a keyboard:
          </p>
        </header>
        <div className={styles.controls}>
          {CONTROLS.map((set) => (
            <div key={set.mode}>
              <h3 className={styles.subtitle}>{set.mode}</h3>
              <dl className={styles.keys}>
                {set.keys.map(([keys, does]) => (
                  <div key={does}>
                    <dt>
                      {keys.map((key) => (
                        <kbd key={key}>{key}</kbd>
                      ))}
                    </dt>
                    <dd>{does}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="questions" className={cx(styles.section, styles.asked)}>
        <h2 id="questions" className={styles.title}>
          Questions people ask
        </h2>
        <div>
          {QUESTIONS.map((question) => (
            <details key={question.ask} className={styles.question}>
              <summary>{question.ask}</summary>
              <p>{question.answer}</p>
            </details>
          ))}
        </div>
      </section>

      <section aria-labelledby="go" className={styles.last}>
        <picture>
          <source media="(max-width: 40rem)" srcSet={islandTall.srcSet} sizes="656px" />
          <img {...island} className={styles.art} />
        </picture>
        <Snow />
        <div className={styles.lastCopy}>
          <h2 id="go" className={styles.call}>
            The beacon’s still dark
          </h2>
          <div className={styles.ways}>
            <Explore />
            <Battle />
            <Royale />
          </div>
        </div>
      </section>

      <Footer />
    </main>
  );
}
