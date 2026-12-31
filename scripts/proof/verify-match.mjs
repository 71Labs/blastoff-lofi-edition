/**
 * Checks a ranked match from the command line (docs/PROOF.md), with the same code as its page:
 *
 *   pnpm verify:match https://www.playblastoff.fun/proof/<id>
 *   pnpm verify:match <id> [--site http://localhost:3000]
 *
 * The record comes from Sui. The replay comes from the site, or a file you've saved from
 * /api/proof/<id> (--file). Ends with 0 when everything passes, 1 when something fails and 2 when it
 * can't be checked.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { parseArgs } from "node:util";

const stop = (message) => {
  console.error(message);
  process.exit(2);
};
const { values, positionals } = parseArgs({ allowPositionals: true, options: { site: { type: "string", default: "https://www.playblastoff.fun" }, file: { type: "string" } } });
const [, origin, id] = /^(?:(https?:\/\/[^/]+)\/(?:api\/)?proof\/)?([0-9a-f]{32})\/?$/.exec(positionals[0] ?? "") ?? [];
if (!id) stop("Usage: pnpm verify:match <a match's page, or its id> [--site <url>] [--file <saved answer>]");

// The game is TypeScript with no build step of its own: Vite, which the tests run on, loads it.
const root = path.join(import.meta.dirname, "../..");
const core = createRequire(path.join(root, "packages/game-core/package.json"));
const vite = await import(createRequire(core.resolve("vitest/package.json")).resolve("vite"));
const server = await vite.createServer({
  root: path.join(root, "apps/web"),
  cacheDir: path.join(root, "packages/game-core/node_modules/.vite-verify"),
  configFile: false,
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: [{ find: /^@\//, replacement: `${path.join(root, "apps/web/src")}/` }] },
});
let code = 2;
try {
  const { testnet, readChainMatch } = await server.ssrLoadModule("/src/game/proof/chain.ts");
  const { verifyMatch } = await server.ssrLoadModule("/src/game/proof/verify.ts");
  let match;
  if (values.file) match = JSON.parse(readFileSync(values.file, "utf8"));
  else {
    const answer = await fetch(new URL(`/api/proof/${id}`, origin ?? values.site), { signal: AbortSignal.timeout(20_000) });
    if (!answer.ok) throw new Error(`The site answered HTTP ${answer.status}: ${(await answer.json().catch(() => ({}))).message ?? "no such match"}`);
    match = await answer.json();
  }
  const client = testnet();
  const verdict = await verifyMatch({ ...match, id }, { readChain: (which) => readChainMatch(client, which, AbortSignal.timeout(20_000)) });
  const names = { sui: "Record on Sui", setup: "Setup", inputs: "Inputs", replay: "Played again" };
  for (const { key, is, detail } of verdict.checks) console.log(`${{ pass: "PASS", fail: "FAIL", unknown: "????" }[is]}  ${names[key].padEnd(14)} ${detail}`);
  if (verdict.record?.tx) console.log(`      Transaction    https://suiscan.xyz/testnet/tx/${verdict.record.tx}`);
  code = { pass: 0, fail: 1, unknown: 2 }[verdict.is];
  console.log(["It checks out.", "It doesn’t check out.", "It couldn’t be checked."][code]);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
} finally {
  await server.close();
}
process.exit(code);
