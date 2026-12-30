"use client";
/**
 * The crew: your three out on the snow (the first is the one you drive), everyone to pick from under
 * them, and the rival on the side with the start key. It opens with a crew already picked, so
 * starting is one press. Tap a place, then who goes in it; someone already in the crew swaps.
 */
import Image from "next/image";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { preloadBattle } from "@/game/battle/preload";
import type { SlotIndex } from "@/game/contracts";
import { HOUSE_CREWS } from "@/game/data/house-crews";
import { ROLE_SUMMARY } from "@/game/data/crew";
import { DEFAULT_LINEUP, ROSTER, getCharacter } from "@/game/data/roster";
import { useGameStore } from "@/game/session";
import { ART } from "../art-manifest";
import { preloadBattlePicture } from "../LoadingScreen";
import { cx } from "../cx";
import { Figure } from "../components/Figure";
import { Glyph } from "../components/Icon";
import { Portrait } from "../components/Portrait";
import { Snow } from "../components/Snow";
import { Action, chipClass } from "../components/Kit";
import styles from "./crew-select.module.css";

const SLOTS: readonly SlotIndex[] = [0, 1, 2];
const LEVEL = { easy: "Easy", normal: "Medium", hard: "Hard" } as const;

export function CrewSelect() {
  const draft = useGameStore((s) => s.draft);
  const opponentId = useGameStore((s) => s.opponentId);
  const pick = useGameStore((s) => s.pickCharacter);
  const setOpponent = useGameStore((s) => s.setOpponent);
  const startBattle = useGameStore((s) => s.startBattle);
  const [slot, setSlot] = useState<SlotIndex>(0);
  const [live, setLive] = useState(false);
  const rivalsId = useId();

  useEffect(() => {
    const { draft: now, pickCharacter } = useGameStore.getState();
    SLOTS.forEach((s) => {
      if (!now[s]) pickCharacter(s, DEFAULT_LINEUP[s]);
    });
    preloadBattle();
    setLive(true);
    // After the page's own pictures, so it doesn't hold them up.
    if (document.readyState === "complete") {
      preloadBattlePicture();
      return undefined;
    }
    window.addEventListener("load", preloadBattlePicture, { once: true });
    return () => window.removeEventListener("load", preloadBattlePicture);
  }, []);
  useEffect(() => {
    const page = document.documentElement;
    if (!live || !("early" in page.dataset)) return;
    // Start was tapped before this code had loaded (app/layout.tsx).
    delete page.dataset.early;
    startBattle();
  }, [live, startBattle]);

  /** Three yetis at random, a different one in each place. */
  const shuffle = () => {
    const left = ROSTER.map((c) => c.id);
    for (const s of SLOTS) pick(s, left.splice(Math.floor(Math.random() * left.length), 1)[0]!);
  };

  return (
    <main className={styles.page}>
      <header className={styles.top}>
        <Link href="/hub" className={chipClass()} aria-label="Back to the hub">
          <Glyph name="back" className="size-5" />
        </Link>
        <h1 className={styles.title}>Pick your crew</h1>
      </header>

      <section aria-label="Your crew" className={styles.crew}>
        <Image src={ART.home.stage.src} alt="" fill sizes="(max-width: 40rem) and (orientation: portrait) 52vh, (orientation: portrait) 66vh, (min-width: 112rem) 83vw, (min-width: 60rem) 74vw, 50vw" priority className={styles.stage} />
        <Snow />
        {SLOTS.map((s) => {
          const id = draft[s] ?? DEFAULT_LINEUP[s];
          const character = getCharacter(id);
          return (
            <button key={s} type="button" aria-pressed={slot === s} onClick={() => setSlot(s)} className={styles.slot}>
              <Figure key={id} id={id} sizes="(orientation: portrait) 34vw, (min-width: 75rem) 23vw, 16vw" className={styles.slotArt} />
              <span className={styles.slotText}>
                <span className={styles.slotName}>{character.name}</span>
                <span className={styles.slotRole}>{character.role}</span>
                <span className={styles.slotPerk}>{character.perk.line}</span>
              </span>
              {s === 0 ? <span className={styles.you}>You</span> : null}
            </button>
          );
        })}
      </section>

      <section aria-label="Everyone" className={styles.roster}>
        {ROSTER.map((character) => {
          const at = draft.indexOf(character.id);
          return (
            <button key={character.id} type="button" onClick={() => pick(slot, character.id)} data-in={at >= 0 || undefined} className={styles.pick} title={ROLE_SUMMARY[character.role]}>
              <Portrait id={character.id} sizes="(orientation: portrait) 17vw, 8.8vw" className={styles.pickArt} />
              <span className={styles.pickName}>{character.name}</span>
              {at >= 0 ? (
                <span className={styles.pickAt}>
                  <span className="sr-only">In place </span>
                  {at + 1}
                </span>
              ) : null}
            </button>
          );
        })}
        <button type="button" onClick={shuffle} className={cx(styles.pick, styles.shuffle)}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 7h3.5c5 0 6 10 11 10H21m-3-3 3 3-3 3M3 17h3.5c1.6 0 2.8-1 3.7-2.3M13.8 9.3C14.7 8 15.9 7 17.5 7H21m-3-3 3 3-3 3" />
          </svg>
          <span className={styles.pickName}>Shuffle</span>
        </button>
      </section>

      <aside className={styles.side}>
        <h2 id={rivalsId} className={styles.sideTitle}>
          Rival crew
        </h2>
        <div role="radiogroup" aria-labelledby={rivalsId} className={styles.rivals}>
          {HOUSE_CREWS.map((crew) => (
            <label key={crew.id} className={styles.rival}>
              <input type="radio" name="rival" value={crew.id} checked={opponentId === crew.id} onChange={() => setOpponent(crew.id)} className="sr-only" />
              <span className={styles.rivalHead}>
                <span className={styles.rivalName}>{crew.name}</span>
                <span className={styles.level} data-level={crew.difficulty}>
                  {LEVEL[crew.difficulty as keyof typeof LEVEL]}
                </span>
              </span>
              <span className={styles.rivalLine}>{crew.blurb}</span>
              <span className={styles.rivalCrew}>
                {crew.lineup.map((id) => (
                  <span key={id} className={styles.rivalYeti}>
                    <Portrait id={id} sizes="112px" className={styles.rivalFace} />
                    <span className={styles.rivalYetiName}>{getCharacter(id).name}</span>
                  </span>
                ))}
              </span>
            </label>
          ))}
        </div>
        <Action size="lg" block onClick={() => startBattle()} data-pad-default="" data-enter-game="" data-early={live ? undefined : ""}>
          Start battle
        </Action>
      </aside>
    </main>
  );
}
