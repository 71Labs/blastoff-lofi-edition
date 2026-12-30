/**
 * One config for every web-side unit test under apps/web/src/game (*.test.mts and
 * *.test.mjs). The web app has no test runner, so they run on game-core's vitest:
 * `pnpm --filter @lofi/web test` (which root `pnpm test`, and so CI, includes), or
 * from the repo root:
 *
 *   pnpm --filter @lofi/game-core exec vitest run \
 *     --config "$PWD/apps/web/src/game/session/__tests__/vitest.config.mjs"
 *
 * Plain object (no vitest import) because apps/web doesn't depend on vitest. Globals are
 * on because some suites use describe/it without importing them. The alias mirrors
 * tsconfig's "@/*" so data/roster.ts can import the roster manifest.
 */
const at = (relative) => new URL(relative, import.meta.url).pathname;

export default {
  root: at("../../"),
  // Keep vite's cache in game-core rather than a node_modules folder in the web source.
  cacheDir: at("../../../../../../packages/game-core/node_modules/.vite"),
  resolve: { alias: [{ find: /^@\//, replacement: at("../../../") }] },
  // Some suites play whole battles: seconds on a laptop, minutes on a busy one. This only stops one that hangs.
  test: { environment: "node", globals: true, include: ["**/*.test.{mts,mjs}"], testTimeout: 180_000 },
};
