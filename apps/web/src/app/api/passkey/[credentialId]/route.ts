/**
 * GET /api/passkey/:credentialId: { publicKey } registered for a passkey, or 404. A hint only: the
 * browser uses it when its own fresh signature recovers to that key (game/account/passkey.ts).
 */
import { limitByIp, requireAccounts } from "@/server/accounts/deps";
import { lookupPasskey, parseCredentialId } from "@/server/accounts/passkeys";
import { HttpError, handle, json } from "@/server/http";
import { LIMITS } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

export const GET = handle("passkey/[credentialId]", async (request: Request, context: { params: Promise<{ credentialId: string }> }) => {
  const deps = requireAccounts();
  await limitByIp(deps, LIMITS.passkeyLookup, request);
  const record = await lookupPasskey(deps.store, parseCredentialId((await context.params).credentialId));
  if (!record) throw new HttpError(404, "not_found", "We don’t know that passkey");
  return json({ publicKey: record.publicKey });
});
