/**
 * Bakes both islands' maps (paint.ts) to the pictures the minimaps and the full maps show, and writes
 * what the game loads (open-world/campaign-map-manifest.ts, royale/hud/island-map-manifest.ts). Run it
 * again after changing either world.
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
import { campaign, royale } from "@lofi/game-core";
import { mapBounds } from "/apps/web/src/game/open-world/map-art";
import { paintMap } from "/scripts/map/paint";
import { islandCoast, islandChapter, islandField, islandPlants, islandRoads } from "/apps/web/src/game/royale/world/island-data";
const canvas = (w, h) => new OffscreenCanvas(w, h);
const pictures = async (full, sides) => {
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
  return files;
};
window.bake = async (sides) => {
  const world = campaign.buildChapter1();
  return { files: await pictures(paintMap(world, sides[0], canvas), sides), key: { chapter: world.id, version: world.version, worldHash: world.hash, bounds: mapBounds(world), names: world.districts.map((d) => ({ name: d.label.text, x: d.label.x / 1000, z: d.label.z / 1000 })) } };
};
window.bakeRoyale = async (sides) => {
  const world = royale.world(), field = islandField(world);
  const full = paintMap({ ...islandChapter(world), world: { field, waterMilli: world.waterLevelMilli }, roads: islandRoads(world), coast: islandCoast(world) }, sides[0], canvas, islandPlants(world));
  const [r, g, b] = full.getContext("2d").getImageData(2, 2, 1, 1).data;
  return { files: await pictures(full, sides), key: { worldVersion: world.version, worldHash: world.hash, ocean: "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("") } };
};
window.ready = true;
</script>`;

const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
  if (path === "/") return response.setHeader("content-type", "text/html").end(page);
  response.setHeader("content-type", "text/javascript");
  if (path === "/core.js") return response.end('export * as campaign from "/packages/game-core/src/campaign/index"; export * as royale from "/packages/game-core/src/royale/index";');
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

/** Writes one island's pictures in place of its last ones, and gives their addresses by side. */
function save(prefix, sides, files) {
  for (const old of readdirSync(maps)) if (old.startsWith(prefix) && old.endsWith(".webp")) rmSync(maps + old);
  return Object.fromEntries(
    sides.map((side, i) => {
      const data = Buffer.from(files[i], "base64");
      const name = `${prefix}${side}-${createHash("sha256").update(data).digest("hex").slice(0, 10)}.webp`;
      writeFileSync(maps + name, data);
      console.log(name, Math.round(data.length / 1024), "KB");
      return [side, `/maps/${name}`];
    }),
  );
}

{
  const sides = [4096, 2048, 1024];
  const { files, key } = await tab.evaluate((s) => window.bake(s), sides);
  const names = save("campaign-ch1-", sides, files);
  writeFileSync(
    `${root}apps/web/src/game/open-world/campaign-map-manifest.ts`,
    `/** The island's baked map: written by scripts/map/bake.mjs. \`bounds\` is what it covers (m: its north-west corner and its side), north up; \`names\` go on top as text. */
export const CAMPAIGN_MAP = ${JSON.stringify({ ...key, files: names }, null, 2)} as const;
`,
  );
}
{
  const sides = [2048, 1024];
  const { files, key } = await tab.evaluate((s) => window.bakeRoyale(s), sides);
  const names = save("royale-", sides, files);
  writeFileSync(
    `${root}apps/web/src/game/royale/hud/island-map-manifest.ts`,
    `/** The Royale island's baked map: written by scripts/map/bake.mjs. \`ocean\` is the open sea at its edge. */
export const ISLAND_MAP = ${JSON.stringify({ ...key, files: names }, null, 2)} as const;
`,
  );
}
await browser.close();
server.close();
