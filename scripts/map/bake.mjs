/**
 * Bakes the island's map (paint.ts) to the pictures the minimap and the full map show, and writes
 * what the game loads (open-world/campaign-map-manifest.ts). Run it again after changing the world.
 *
 *     node scripts/map/bake.mjs
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../../", import.meta.url));
const maps = `${root}apps/web/public/maps/`;

const page = `<!doctype html><script type="importmap">{"imports":{"@lofi/game-core":"/core.js"}}</script><script type="module">
import { campaign } from "@lofi/game-core";
import { mapBounds } from "/apps/web/src/game/open-world/map-art";
import { paintMap } from "/scripts/map/paint";
window.bake = async (sides) => {
  const world = campaign.buildChapter1();
  const full = paintMap(world, sides[0], (w, h) => new OffscreenCanvas(w, h));
  const files = [];
  for (const side of sides) {
    const out = new OffscreenCanvas(side, side), c = out.getContext("2d");
    c.imageSmoothingQuality = "high";
    c.drawImage(full, 0, 0, side, side);
    const data = new Uint8Array(await (await out.convertToBlob({ type: "image/webp", quality: 0.86 })).arrayBuffer());
    let s = "";
    for (const b of data) s += String.fromCharCode(b);
    files.push(btoa(s));
  }
  return { files, key: { chapter: world.id, version: world.version, worldHash: world.hash, bounds: mapBounds(world), names: world.districts.map((d) => ({ name: d.label.text, x: d.label.x / 1000, z: d.label.z / 1000 })) } };
};
window.ready = true;
</script>`;

const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
  if (path === "/") return response.setHeader("content-type", "text/html").end(page);
  response.setHeader("content-type", "text/javascript");
  if (path === "/core.js") return response.end('export * as campaign from "/packages/game-core/src/campaign/index";');
  const at = [`${root}${path}.ts`, `${root}${path}/index.ts`, `${root}${path}`].find((f) => statSync(f, { throwIfNoEntry: false })?.isFile());
  if (!at) return response.writeHead(404).end();
  response.end(stripTypeScriptTypes(readFileSync(at, "utf8"), { mode: "transform" }));
}).listen(0);

const browser = await chromium.launch({ channel: "chrome" });
const tab = await browser.newPage();
tab.on("pageerror", (e) => console.error(e.message));
tab.on("response", (r) => r.status() >= 400 && console.error(r.status(), r.url()));
await tab.goto(`http://localhost:${server.address().port}/`);
await tab.waitForFunction(() => window.ready, null, { timeout: 20_000 });
const sides = [4096, 2048, 1024];
const { files, key } = await tab.evaluate((s) => window.bake(s), sides);
for (const old of readdirSync(maps)) if (/^campaign-ch1-.*\.webp$/.test(old)) rmSync(maps + old);
const names = {};
for (const [i, side] of sides.entries()) {
  const data = Buffer.from(files[i], "base64");
  const name = `campaign-ch1-${side}-${createHash("sha256").update(data).digest("hex").slice(0, 10)}.webp`;
  writeFileSync(maps + name, data);
  names[side] = `/maps/${name}`;
  console.log(name, Math.round(data.length / 1024), "KB");
}
writeFileSync(
  `${root}apps/web/src/game/open-world/campaign-map-manifest.ts`,
  `/** The island's baked map: written by scripts/map/bake.mjs. \`bounds\` is what it covers (m: its north-west corner and its side), north up; \`names\` go on top as text. */
export const CAMPAIGN_MAP = ${JSON.stringify({ ...key, files: names }, null, 2)} as const;
`,
);
await browser.close();
server.close();
