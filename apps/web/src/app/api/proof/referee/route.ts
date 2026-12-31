/**
 * GET /api/proof/referee: { address, network, state }: the server's public address on Sui
 * (server/proof/referee.ts), and whether it can record. "ready", "gas" (it has run out),
 * "not-allowed" (it isn't on the board's list), "paused" or "unknown".
 */
import { CONTRACT } from "@/game/proof/chain";
import { HttpError, handle, json } from "@/server/http";
import { getProofDeps } from "@/server/proof/proofs";

export const dynamic = "force-dynamic";

const FRESH_MS = 30_000;
let kept: { atMs: number; state: Promise<string> } | null = null;

export const GET = handle("proof/referee", async () => {
  const deps = getProofDeps();
  if (!deps) throw new HttpError(404, "off", "This isn’t switched on here yet.");
  if (!kept || deps.now() - kept.atMs > FRESH_MS) kept = { atMs: deps.now(), state: deps.referee.health().catch(() => "unknown") };
  return json({ address: deps.referee.address, network: CONTRACT.network, state: await kept.state }, { headers: { "cache-control": "public, max-age=0, s-maxage=30" } });
});
