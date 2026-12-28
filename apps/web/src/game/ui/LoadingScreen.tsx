"use client";
/**
 * A mode's loading screen, up from the first paint until its first frame is drawn. The island's is
 * Lofi in his block of ice: it melts down past him as the island loads, and he opens his eyes. The
 * battle's is the two crews, the Royale's his whole gang. Under the picture: what's happening, how far it's got, and a tip.
 *
 * Everything that moves is a transform or an opacity, so it keeps moving while the page builds.
 */
import Image, { getImageProps } from "next/image";
import { useEffect, useState, type CSSProperties } from "react";
import { preload } from "react-dom";
import { ART } from "./art-manifest";
import { Snow } from "./components/Snow";
import { cx } from "./cx";
import { useLoadShare, type LoadMode } from "./load-progress";
import styles from "./loading-screen.module.css";

const WORDS: Record<LoadMode, { title: string; tips: readonly string[] }> = {
  world: {
    title: "Thawing the island",
    tips: [
      "Rest at a beacon to heal up and fill your flasks. It’s where you’ll wake if you fall.",
      "Light a beacon once and you can travel back to it from the pause menu.",
      "Every car on the island is yours to take. So are the boats.",
      "Six kinds of fish live round the island. Drift still talks about the gold one.",
      "Golems hold still before they swing. That’s your moment to dodge.",
      "Momo has hidden eight tins round the island. Follow the paw prints.",
    ],
  },
  battle: {
    title: "Smoothing the ice",
    tips: [
      "First rocket to 20 fuel wins. After ninety seconds, whoever has more.",
      "You can carry three cells, but a full pack makes you slower.",
      "Hit a rival and half the fuel they’re carrying falls out.",
      "Fly, Magnet and Freeze only have a few uses each. Save one for the end.",
      "Fuel crates drop in the middle late on. Be there first.",
    ],
  },
  royale: {
    title: "Packing the snowballs",
    tips: [
      "Twenty drop in. The last one standing wins.",
      "You land with a Popper. Better guns are lying around the island.",
      "Snow takes a moment to get there. Aim a little ahead of anyone running.",
      "When the blizzard closes in, get inside the white circle on the map.",
      "Aim first, then shoot: your shots land closer together.",
      "A car takes the hits for you, until it doesn’t.",
    ],
  },
};

/** What's behind the words. The island's is Lofi in the ice, which melts. */
const PICTURE: Record<LoadMode, string> = { world: ART.home.thaw.src, battle: ART.home.battle.src, royale: ART.home.hero.src };

/** How long a tip stays up (ms). */
const TIP_MS = 5000;
/** The picture covers the screen, whatever its shape. */
const SIZES = "(max-aspect-ratio: 1/1) 120vh, max(100vw, 178vh)";
/** After it's done: a moment to see him awake, then the fade (loading-screen.module.css). */
const LEAVE_MS = 900;

/** Fetches the battle's picture quietly while a crew is being picked, so it's there at the tap. */
export function preloadBattlePicture(): void {
  const { props } = getImageProps({ src: ART.home.battle.src, alt: "", fill: true, sizes: SIZES });
  preload(props.src, { as: "image", imageSrcSet: props.srcSet, imageSizes: props.sizes, fetchPriority: "low" });
}

export function LoadingScreen({ mode, done }: { mode: LoadMode; done?: boolean }) {
  const reported = useLoadShare(mode);
  const over = done ?? reported >= 1;
  const share = over ? 1 : reported;
  const [gone, setGone] = useState(false);
  const [tip, setTip] = useState(0);
  const { title, tips } = WORDS[mode];

  useEffect(() => {
    if (!over) {
      setGone(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setGone(true), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [over]);
  useEffect(() => {
    if (over) return undefined;
    const timer = window.setInterval(() => setTip((n) => n + 1), TIP_MS);
    return () => window.clearInterval(timer);
  }, [over]);

  if (gone) return null;
  const percent = Math.round(share * 100);
  return (
    <div className={cx(styles.screen, mode !== "world" && styles.faceOff, mode === "royale" && styles.gang, over && styles.leaving)} style={{ "--share": share } as CSSProperties}>
      <div aria-hidden="true" className={styles.scene}>
        <Image src={PICTURE[mode]} alt="" fill sizes={SIZES} priority className={styles.art} />
        {mode === "world" ? (
          <div className={styles.ice}>
            <Image src={ART.home["thaw-ice"].src} alt="" fill sizes={SIZES} priority className={styles.art} />
          </div>
        ) : null}
        <Snow />
      </div>
      <div className={styles.copy}>
        <p role="status" className={styles.title}>
          {title}
        </p>
        <div className={styles.meter}>
          <div role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className={styles.track}>
            <span className={styles.fill} />
          </div>
          <span aria-hidden="true" className={styles.percent}>
            {percent}%
          </span>
        </div>
        <p key={tip} className={styles.tip}>
          {tips[tip % tips.length]}
        </p>
      </div>
    </div>
  );
}
