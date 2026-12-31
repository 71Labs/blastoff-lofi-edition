import { afterEach, expect, it } from "vitest";
import { GET } from "@/app/api/health/route";
import { setAccountDeps } from "@/server/accounts/deps";
import { JwksCache } from "@/server/accounts/google";
import { MemoryStore } from "@/server/store";
import { SECRET } from "./helpers.mts";

const deps = (store: MemoryStore | null, nowMs: number) => ({ store, sessionSecret: SECRET, google: null, devGoogle: true, now: () => nowMs, fetch, jwks: new JwksCache() });
afterEach(() => setAccountDeps(null));

it("says whether accounts can be changed, and asks the store once a minute", async () => {
  const store = new MemoryStore();
  setAccountDeps(deps(store, 1_000_000));
  expect(await (await GET()).json()).toEqual({ ok: true, signIn: true, store: true });

  store.update = () => Promise.reject(new Error("down"));
  setAccountDeps(deps(store, 1_030_000));
  expect((await GET()).status).toBe(200);
  setAccountDeps(deps(store, 1_070_000));
  const down = await GET();
  expect(down.status).toBe(503);
  expect(await down.json()).toEqual({ ok: false, signIn: true, store: false });

  setAccountDeps(deps(null, 1_200_000));
  expect(await (await GET()).json()).toEqual({ ok: false, signIn: false, store: false });
});
