"use client";
/** The open world's page. The loading screen stays up over it, from the first paint until the island is drawn. */
import dynamic from "next/dynamic";
import { useEffect } from "react";
import { LoadingScreen } from "@/game/ui/LoadingScreen";
import { PadStatus } from "@/game/ui/PadStatus";
import { resetLoad } from "@/game/ui/load-progress";
import { useWallet } from "@/game/wallet/wallet-store";

const OpenWorldView = dynamic(() => import("./OpenWorldView"), { ssr: false });

export function WorldApp() {
  useWallet();
  useEffect(() => () => resetLoad("world"), []);
  return (
    <>
      <OpenWorldView />
      <LoadingScreen mode="world" />
      <PadStatus />
    </>
  );
}
