/**
 * GET /api/health: { ok, signIn, store }: whether accounts can be read and changed here. It changes
 * one value of its own, the way an account is changed (store.update). Kept a minute, and it says
 * nothing about anyone. 503 when something isn't working.
 */
import { accountsReady, getAccountDeps } from "@/server/accounts/deps";
import { handle, json } from "@/server/http";

export const dynamic = "force-dynamic";

const FRESH_MS = 60_000;
let last: { atMs: number; store: boolean } | null = null;

export const GET = handle("health", async () => {
  const deps = getAccountDeps();
  const signIn = accountsReady(deps);
  const nowMs = deps.now();
  if (signIn && (!last || nowMs - last.atMs > FRESH_MS || nowMs < last.atMs)) {
    const store = await deps.store
      .update<{ atMs: number }>("health/last", () => ({ atMs: nowMs }))
      .then((value) => value?.atMs === nowMs)
      .catch((error: unknown) => (console.error(`[health] ${error instanceof Error ? error.message : "The store failed"}`), false));
    last = { atMs: nowMs, store };
  }
  const store = signIn && last!.store;
  return json({ ok: signIn && store, signIn, store }, { status: signIn && store ? 200 : 503 });
});
