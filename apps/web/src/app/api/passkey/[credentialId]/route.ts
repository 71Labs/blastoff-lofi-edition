/**
 * GET /api/passkey/:credentialId: { fingerprint } of the public key registered for a passkey, never the
 * key itself. A hint only: the browser uses it when its own fresh signature recovers to a key that fits
 * (game/account/passkey.ts). A passkey we don't know gets an answer too, one that fits nothing.
 */
import { limitByIp, requireAccounts } from "@/server/accounts/deps";
import { lookupFingerprint, parseCredentialId } from "@/server/accounts/passkeys";
import { handle, json } from "@/server/http";
import { LIMITS } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

export const GET = handle("passkey/[credentialId]", async (request: Request, context: { params: Promise<{ credentialId: string }> }) => {
  const deps = requireAccounts();
  await limitByIp(deps, LIMITS.passkeyLookup, request);
  return json({ fingerprint: await lookupFingerprint(deps.store, deps.sessionSecret, parseCredentialId((await context.params).credentialId)) });
});
