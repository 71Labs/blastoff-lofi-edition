"use client";
import Image from "next/image";
import type { CharacterId } from "../../contracts";
import { useLook } from "../../look/look-store";
import { ART } from "../art-manifest";
import { cx } from "../cx";
import styles from "./figure.module.css";

export type Mood = "ready" | "won" | "lost";

/**
 * A yeti from head to foot with its own shadow, to stand on the empty "stage" picture (both come
 * from scripts/yeti). The picture is 3:4 with the feet near its bottom edge. Size it by width.
 * Decorative: say the name in text beside it.
 */
export function Figure({ id, mood = "ready", sizes, className }: { id: CharacterId; mood?: Mood; /** How wide it's drawn. */ sizes: string; className?: string }) {
  return (
    <span className={cx(styles.figure, className)} data-mood={mood}>
      <Image src={ART.figures[useLook(id)][mood]} alt="" width={960} height={1280} sizes={sizes} loading="eager" draggable={false} />
    </span>
  );
}
