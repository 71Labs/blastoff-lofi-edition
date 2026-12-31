/**
 * POST /api/matches { ticket, setup, inputs }: plays a finished match again and puts it on the
 * leaderboard (server/matches.ts). Answers { counted: { place, knockouts, ticks } }, or
 * { again: true } for one that has been counted. 422 says why one doesn't count. Where proofs are on,
 * `proof` is the match's page, /proof/<id>: that's written once the answer has gone (server/proof).
 */
import { requireAccount, requireAccounts } from "@/server/accounts/deps";
import { isSameSite } from "@/server/cookies";
import { HttpError, handle, json, readJson } from "@/server/http";
import { MATCH_MAX_BYTES, countMatch } from "@/server/matches";
import { later } from "@/server/proof/later";
import { getProofDeps, keepProof, proofId, readProofAnswer, recordDue } from "@/server/proof/proofs";
import { LIMITS, enforceLimit } from "@/server/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = handle("matches", async (request: Request) => {
  if (!isSameSite(request)) throw new HttpError(403, "forbidden", "Play from the game itself.");
  const deps = requireAccounts();
  const account = await requireAccount(deps, request);
  await enforceLimit(deps.store, deps.sessionSecret, LIMITS.match, account.id, deps.now());
  const answer = await countMatch(deps.store, deps.sessionSecret, account, await readJson(request, MATCH_MAX_BYTES), deps.now());
  const proofs = getProofDeps();
  if ("again" in answer) {
    const id = proofId(answer.again.ticketId);
    const kept = proofs && (await readProofAnswer(proofs.store, id, false).catch(() => null));
    return json({ again: true, ...(kept ? { proof: id } : {}) });
  }
  const { counted } = answer;
  if (!proofs) return json({ counted: counted.played });
  later(async () => {
    try {
      await recordDue(proofs, await keepProof(proofs, account.id, counted));
    } catch (error) {
      console.error(`[proof] a match has no proof: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  return json({ counted: counted.played, proof: proofId(counted.ticketId) });
});
