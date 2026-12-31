"use client";
/** The 3v3 mode's page: pick a crew, battle, results. The store (game/session) says which is up. */
import { useEffect } from "react";
import { AudioDirector } from "@/game/audio/AudioDirector";
import { BattleScreen } from "@/game/battle/BattleScreen";
import { useGameStore } from "@/game/session";
import { PadStatus } from "../PadStatus";
import { CrewSelect } from "./CrewSelect";
import { prepareRanked, useAccount } from "../../account";
import { useWallet } from "../../wallet/wallet-store";
import { Results } from "./Results";

declare global {
  interface Window {
    /** With ?debug=1: the store, so a script can open any screen (the island has __owPlay). */
    __lofi?: typeof useGameStore;
  }
}

export function BattleApp() {
  const screen = useGameStore((s) => s.screen);
  const openSquad = useGameStore((s) => s.openSquad);
  // Signed in, the next match is a ranked one.
  const accountId = useAccount().account?.id;
  useEffect(() => {
    if (accountId) void prepareRanked("battle");
  }, [accountId, screen]);
  useWallet();
  // The mode opens on the crew (and comes back to it from a battle you leave).
  useEffect(() => {
    if (screen === "menu") openSquad();
  }, [screen, openSquad]);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("debug") === "1") window.__lofi = useGameStore;
  }, []);
  return (
    <>
      <AudioDirector />
      {screen === "battle" ? <BattleScreen /> : screen === "results" ? <Results /> : <CrewSelect />}
      <PadStatus />
    </>
  );
}
