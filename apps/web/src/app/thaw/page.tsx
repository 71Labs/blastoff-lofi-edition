import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Thaw } from "@/game/thaw/Thaw";
import { settings } from "@/server/settings";

export const metadata: Metadata = { title: "The Thaw", description: "Bring Bitcoin over to Sui with Hashi, on test networks, with test money.", robots: { index: false } };
/** Drawn for each visit: its content policy has a nonce, and the page can be switched off. */
export const dynamic = "force-dynamic";

export default function ThawPage() {
  const { thaw, miner } = settings();
  if (!thaw || !miner) notFound();
  return <Thaw />;
}
