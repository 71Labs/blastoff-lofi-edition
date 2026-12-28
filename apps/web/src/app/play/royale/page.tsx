import type { Metadata } from "next";
import { RoyaleApp } from "@/game/royale/RoyaleApp";

export const metadata: Metadata = { title: "Royale", description: "Twenty yetis drop onto a snowy island with guns that shoot snow. Be the last one standing." };

export default function RoyalePage() {
  return <RoyaleApp />;
}
