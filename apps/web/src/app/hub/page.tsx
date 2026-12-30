import type { Metadata } from "next";
import { Hub } from "@/game/ui/hub/Hub";

export const metadata: Metadata = { title: "Game hub", description: "Pick a game: the open island, a 3v3 battle or the Royale. See who’s top of the leaderboard." };

export default function HubPage() {
  return <Hub />;
}
