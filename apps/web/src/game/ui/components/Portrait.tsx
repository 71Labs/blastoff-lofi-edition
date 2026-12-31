"use client";
import Image from "next/image";
import type { CSSProperties } from "react";
import type { CharacterId } from "../../contracts";
import { MINER_ACCENT, getYeti } from "../../data/crew";
import { useLook } from "../../look/look-store";
import { ART } from "../art-manifest";
import { cx } from "../cx";
import styles from "../ui.module.css";

/**
 * A character portrait (a render with alpha, ui/art-manifest.ts) on a tint of the character's accent.
 * Decorative: always pair it with the character's name in text (visible or sr-only).
 * Size it with `className` (e.g. "size-10 rounded-xl").
 * Lofi is shown in whatever he's wearing (look/look-store.ts).
 * `art` draws any other character (a rival) instead of a roster `id`.
 */
export function Portrait({
  id,
  art,
  sizes,
  className,
  dimmed = false,
  eager = false,
}: ({ id: CharacterId; art?: undefined } | { id?: undefined; art: { accent: string; portraitUrl: string } }) & {
  /** How wide it's drawn, as in <img sizes>. */
  sizes: string;
  className?: string;
  dimmed?: boolean;
  /** On screen from the start: don't wait to load it. */
  eager?: boolean;
}) {
  const look = useLook(id ?? "tashi");
  const character = art ?? (look === "miner" ? { accent: MINER_ACCENT, portraitUrl: ART.portraits.miner } : getYeti(look));
  return (
    <span
      className={cx(
        "relative block shrink-0 overflow-hidden bg-(--character-accent)/20",
        styles.imageFrame,
        className,
      )}
      style={{ "--character-accent": character.accent } as CSSProperties}
    >
      <Image
        src={character.portraitUrl}
        alt=""
        width={1152}
        height={1152}
        sizes={sizes}
        draggable={false}
        loading={eager ? "eager" : "lazy"}
        className={cx("size-full object-cover select-none", dimmed && "opacity-55 grayscale")}
      />
    </span>
  );
}
