// The picture a shared link shows (apps/web/src/app/opengraph-image.jpg): the front page's own hero
// with the game's name on it, photographed from a running copy of the site.
//
//     node scripts/yeti/preview.mjs [http://localhost:3000]
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const APP = fileURLToPath(new URL("../../apps/web/src/app/", import.meta.url));
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1200, height: 640 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
await page.goto(process.argv[2] ?? "http://localhost:3000", { waitUntil: "networkidle" });
// Only the picture and the name.
await page.addStyleTag({ content: "h1 ~ *, button { display: none !important } h1 { font-size: 100px !important }" });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(500);
await page.screenshot({ path: `${APP}opengraph-image.jpg`, type: "jpeg", quality: 88, clip: { x: 0, y: 0, width: 1200, height: 630 } });
writeFileSync(`${APP}opengraph-image.alt.txt`, "Lofi Chronicles: Lofi the Yeti on a block of ice with a yellow flag, his crew around him");
await browser.close();
