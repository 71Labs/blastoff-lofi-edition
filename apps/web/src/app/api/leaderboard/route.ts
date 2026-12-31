/**
 * GET /api/leaderboard: { boards } (server/leaderboard.ts), the same for everyone, or null where
 * accounts aren't set up. Vercel's edge keeps an answer for half a minute, and so does each server,
 * so a crowd on the hub costs the store next to nothing.
 */
import { accountsReady, getAccountDeps } from "@/server/accounts/deps";
import { handle, json } from "@/server/http";
import { openBoards, readBoards } from "@/server/leaderboard";
import { settings } from "@/server/settings";
import type { KeyValueStore } from "@/server/store";

export const dynamic = "force-dynamic";

const FRESH_MS = 30_000;
const kept = new WeakMap<KeyValueStore, { atMs: number; boards: ReturnType<typeof readBoards> }>();

export const GET = handle("leaderboard", async () => {
  const deps = getAccountDeps();
  if (!accountsReady(deps)) return json({ boards: null });
  const nowMs = deps.now();
  let answer = kept.get(deps.store);
  if (!answer || nowMs - answer.atMs >= FRESH_MS) {
    answer = { atMs: nowMs, boards: readBoards(deps.store, openBoards(settings())) };
    kept.set(deps.store, answer);
    answer.boards.catch(() => kept.delete(deps.store));
  }
  return json({ boards: await answer.boards }, { headers: { "cache-control": "public, max-age=0, s-maxage=30, stale-while-revalidate=60" } });
});
