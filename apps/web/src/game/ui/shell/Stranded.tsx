import Image from "next/image";
import type { ReactNode } from "react";
import type { CharacterId } from "../../contracts";
import { ART } from "../art-manifest";
import { Figure } from "../components/Figure";
import { Snow } from "../components/Snow";
import styles from "./stranded.module.css";

/** A whole screen for when there's nowhere to go: a yeti alone in the snow, what happened, and the way back (`children`). */
export function Stranded({ who, title, line, alert, children }: { who: CharacterId; title: string; line: string; /** Something broke: read out at once. */ alert?: boolean; children: ReactNode }) {
  return (
    <main className={styles.stranded}>
      <Image src={ART.home.stage.src} alt="" fill sizes="max(100vw, 178vh)" className={styles.art} />
      <Snow />
      <Figure id={who} mood="lost" sizes="(orientation: portrait) 43vh, 62vh" className={styles.figure} />
      <div role={alert ? "alert" : undefined} className={styles.copy}>
        <h1 className={styles.title}>{title}</h1>
        <p className={styles.line}>{line}</p>
        {children}
      </div>
    </main>
  );
}
