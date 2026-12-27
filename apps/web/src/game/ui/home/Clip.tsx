"use client";
/**
 * A few seconds of the game, silent and looping. Its first frame is a still, so there's always a
 * picture; the film is only fetched when it's about to be seen, plays while it's on screen, and
 * waits to be asked if you'd rather things didn't move or you're saving data.
 */
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { cx } from "../cx";
import { CLIPS, type ClipName } from "./clips-manifest";
import styles from "./clip.module.css";

const wantsStill = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches || !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;

export function Clip({ name, alt, sizes, className }: { name: ClipName; alt: string; sizes: string; className?: string }) {
  const clip = CLIPS[name];
  const video = useRef<HTMLVideoElement>(null);
  /** Near enough to fetch. */
  const [near, setNear] = useState(false);
  const [seen, setSeen] = useState(false);
  /** What you asked for with the button; until then it goes by your settings. */
  const [asked, setAsked] = useState<boolean | null>(null);
  const [playing, setPlaying] = useState(false);
  const [still, setStill] = useState(false);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    const element = video.current;
    if (!element) return undefined;
    setStill(wantsStill());
    const fetching = new IntersectionObserver(([entry]) => entry?.isIntersecting && setNear(true), { rootMargin: "60% 0px" });
    const showing = new IntersectionObserver(([entry]) => setSeen(!!entry?.isIntersecting), { threshold: 0.2 });
    fetching.observe(element);
    showing.observe(element);
    return () => {
      fetching.disconnect();
      showing.disconnect();
    };
  }, []);

  const wanted = asked ?? !still;
  const run = near && seen && wanted;
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    // (A browser may refuse to start it, in low-power mode for one: the still stays.)
    if (run) void element.play().catch(() => {});
    else element.pause();
  }, [run]);

  return (
    <div className={cx(styles.clip, className)}>
      <Image src={clip.still} alt={alt} fill sizes={sizes} className={styles.picture} />
      <video
        ref={video}
        muted
        loop
        playsInline
        disablePictureInPicture
        preload="none"
        aria-hidden="true"
        tabIndex={-1}
        data-started={started || undefined}
        className={styles.picture}
        onPlaying={() => {
          setStarted(true);
          setPlaying(true);
        }}
        onPause={() => setPlaying(false)}
      >
        {near && wanted ? (
          <>
            <source src={clip.webm} type='video/webm; codecs="av01.0.08M.08"' />
            <source src={clip.mp4} type="video/mp4" />
          </>
        ) : null}
      </video>
      <button type="button" className={styles.toggle} aria-label={playing ? "Pause the clip" : "Play the clip"} onClick={() => setAsked(!playing)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
          {playing ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /> : <path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l10.6-6.8a.8.8 0 0 0 0-1.4L9.2 4.5a.8.8 0 0 0-1.2.7z" />}
        </svg>
      </button>
    </div>
  );
}
