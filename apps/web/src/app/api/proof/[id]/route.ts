/**
 * GET /api/proof/<id>: a ranked match and its replay (ProofAnswer in game/proof/verify.ts), for anyone
 * to check against Sui. One that's still waiting to be recorded is tried again.
 */
import { HttpError, handle, json } from "@/server/http";
import { later } from "@/server/proof/later";
import { getProofDeps, readProofAnswer, recordDue } from "@/server/proof/proofs";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = handle("proof", async (_request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const deps = getProofDeps();
  if (!deps) throw new HttpError(404, "off", "This isn’t switched on here yet.");
  const { id } = await params;
  const answer = await readProofAnswer(deps.store, id, true);
  if (!answer) throw new HttpError(404, "not_found", "We don’t have a proof for that match.");
  if (answer.state === "waiting") later(() => recordDue(deps, id));
  return json(answer, answer.state === "recorded" ? { headers: { "cache-control": "public, max-age=0, s-maxage=60, stale-while-revalidate=300" } } : {});
});
