import type { Metadata } from "next";
import { WorldApp } from "@/game/open-world/WorldApp";

export const metadata: Metadata = { title: "Open world", description: "Roam the thawing island: climb it, drive it, and wake its beacons." };

export default function WorldPage() {
  return <WorldApp />;
}
