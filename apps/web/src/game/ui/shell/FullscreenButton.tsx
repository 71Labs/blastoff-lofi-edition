"use client";
/**
 * The full-screen chip (shell top bar, results foot bar). Where the browser has the Fullscreen
 * API it toggles full screen (and holds landscape on Android); on an iPhone, where no browser
 * lets a page go full screen, it opens a short how-to: add Lofi Chronicles to the home screen and open
 * it from there. Hidden once Lofi Chronicles runs from the home screen. See fullscreen.ts.
 */
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { RoundButton } from "../components/Kit";
import { enterFullscreen, exitFullscreen, fullscreenMode, isFullscreen, readFullscreenEnv, type FullscreenMode } from "./fullscreen";
import styles from "./shell.module.css";

/** Fetched when it's opened: a dialog reads the game's settings, and the front page has no other use for them. */
const HomeScreenHowTo = dynamic(() => import("./HomeScreenHowTo"), { ssr: false });

function FullscreenGlyph({ active }: { active: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d={active ? "M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5" : "M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"} />
    </svg>
  );
}

export function FullscreenButton({ className }: { className?: string }) {
  const [mode, setMode] = useState<FullscreenMode>("none");
  const [active, setActive] = useState(false);
  const [failed, setFailed] = useState(false);
  const [howToOpen, setHowToOpen] = useState(false);

  useEffect(() => {
    setMode(fullscreenMode(readFullscreenEnv()));
    const update = () => setActive(isFullscreen());
    document.addEventListener("fullscreenchange", update);
    document.addEventListener("webkitfullscreenchange", update);
    update();
    return () => {
      document.removeEventListener("fullscreenchange", update);
      document.removeEventListener("webkitfullscreenchange", update);
    };
  }, []);

  if (mode === "none" || mode === "installed") return null;

  if (mode === "ios") {
    return (
      <>
        <RoundButton className={className ?? styles.fullscreenToggle} label="Play full screen" aria-haspopup="dialog" onClick={() => setHowToOpen(true)}>
          <FullscreenGlyph active={false} />
        </RoundButton>
        {howToOpen ? <HomeScreenHowTo onClose={() => setHowToOpen(false)} /> : null}
      </>
    );
  }

  return (
    <RoundButton
      className={className ?? styles.fullscreenToggle}
      label={failed ? "Full screen unavailable; try again" : active ? "Exit full screen" : "Play full screen"}
      onClick={async () => {
        setFailed(false);
        try {
          if (isFullscreen()) await exitFullscreen();
          else await enterFullscreen();
        } catch {
          setFailed(true);
        }
      }}
    >
      <FullscreenGlyph active={active} />
    </RoundButton>
  );
}
