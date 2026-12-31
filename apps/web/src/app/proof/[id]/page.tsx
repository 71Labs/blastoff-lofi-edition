import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProofPage, matchTitle } from "@/game/ui/proof/ProofPage";
import { getProofDeps, readProofAnswer } from "@/server/proof/proofs";

export const dynamic = "force-dynamic";

async function load(params: Promise<{ id: string }>) {
  const deps = getProofDeps();
  return deps && readProofAnswer(deps.store, (await params).id, false);
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const match = await load(params);
  // Somebody's own match: for whoever has the link.
  return match ? { title: `${matchTitle(match)}: the proof`, description: "Play this ranked match again in your browser and check it against its record on Sui.", robots: { index: false } } : { title: "Proof not found" };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const match = await load(params);
  if (!match) notFound();
  return <ProofPage match={match} />;
}
