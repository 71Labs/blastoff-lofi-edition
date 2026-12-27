"use client";
/** Everyone you can play: pick a face to see what they do and what they're good at. */
import Image from "next/image";
import { useState } from "react";
import type { CharacterId } from "../../contracts";
import { CREW, ROLE_SUMMARY, getYeti } from "../../data/crew";
import { ART } from "../art-manifest";
import { Figure } from "../components/Figure";
import { Portrait } from "../components/Portrait";
import styles from "./landing.module.css";

export function CrewBrowser() {
  const [id, setId] = useState<CharacterId>("lofi");
  const yeti = getYeti(id);
  return (
    <div className={styles.crew}>
      <div className={styles.chosen}>
        <div className={styles.chosenArt}>
          <Image src={ART.home.stage.src} alt="" fill sizes="(max-width: 40rem) 640px, (max-width: 56rem) 92vw, 680px" className={styles.art} />
          <Figure key={id} id={id} sizes="296px" className={styles.chosenYeti} />
        </div>
        <div role="status" className={styles.chosenText}>
          <h3 className={styles.chosenName}>{yeti.name}</h3>
          <p className={styles.chosenRole}>
            <strong>{yeti.role}.</strong> {ROLE_SUMMARY[yeti.role]}
          </p>
          <p className={styles.perk}>
            <strong>{yeti.perk.name}</strong>
            <span>{yeti.perk.line}</span>
          </p>
        </div>
      </div>
      <ul className={styles.faces}>
        {CREW.map((one) => (
          <li key={one.id}>
            <button type="button" aria-pressed={one.id === id} onClick={() => setId(one.id)} className={styles.face}>
              <Portrait id={one.id} sizes="(max-width: 40rem) 20vw, 160px" className={styles.faceArt} />
              <span>{one.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
