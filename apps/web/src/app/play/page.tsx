import type { Metadata } from "next";
import { BattleApp } from "@/game/ui/battle/BattleApp";

export const metadata: Metadata = { title: "3v3 battle", description: "Pick a crew of three and race a rival crew to fill your rocket." };

export default function PlayPage() {
  return <BattleApp />;
}
