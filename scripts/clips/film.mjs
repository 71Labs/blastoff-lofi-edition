/**
 * Films the front page's clips in the running game: the canvas itself, at 2560 × 1440 and 60 frames a
 * second, without the HUD. publish.py cuts, loops and encodes what this leaves behind.
 *
 *     node scripts/clips/film.mjs <folder> [names…]        (URL=http://localhost:3210)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const [out, ...only] = process.argv.slice(2);
const URL_ = process.env.URL ?? "http://localhost:3210";
mkdirSync(out, { recursive: true });

/* Camera moves, run in the page every frame. `at` is a smoothed { x, y, z } to follow, `t` seconds since it began. */
const yeti = "(() => { const b = window.__owPlay.walker.state.player.body; return { x: b.x / 1000, y: b.y / 1000, z: b.z / 1000 }; })()";
const foe = (i) => `(() => { const f = window.__owPlay.walker.state.foes[${i}]; return { x: f.x / 1000, y: f.y / 1000, z: f.z / 1000 }; })()`;
/** Behind and beside something on the move: right, up and back from the way it's going (m), looking `ahead` of it. */
const ride = (right, up, back, look, ahead) => ({ of: yeti, eye: `[at.x - way.z * ${right} - way.x * ${back}, at.y + ${up}, at.z + way.x * ${right} - way.z * ${back}, at.x + way.x * ${ahead}, at.y + ${look}, at.z + way.z * ${ahead}]` });
/** Round something at `far` metres, from angle `a` (radians) turning `turn` a second. */
const round = (of, far, a, turn, up, look, side = 0) => ({ of, eye: `[at.x + Math.sin(${a} + ${turn} * t) * ${far}, at.y + ${up}, at.z + Math.cos(${a} + ${turn} * t) * ${far}, at.x + Math.cos(${a} + ${turn} * t) * ${side}, at.y + ${look}, at.z - Math.sin(${a} + ${turn} * t) * ${side}]` });
/** A set place, sliding by (dx, dy, dz) metres a second. */
const slide = (x, y, z, tx, ty, tz, [dx, dy, dz] = [0, 0, 0], [ex, ey, ez] = [0, 0, 0]) => ({ of: "({ x: 0, y: 0, z: 0 })", eye: `[${x} + ${dx} * t, ${y} + ${dy} * t, ${z} + ${dz} * t, ${tx} + ${ex} * t, ${ty} + ${ey} * t, ${tz} + ${ez} * t]` });

/** The coast road from Thaw Cove past the Motor Pool (x,z in metres). */
const COAST = "292,352 298,337 304,322 310,308 315,293 320,278 324,262 327,247 330,231 333,215 335,200 337,184 338,168 338,152 337,137 336,121 334,106 332,90 330,75 327,59 325,44 324,28 322,12 321,-3 319,-19 318,-35 315,-51 313,-66".split(" ").map((p) => p.split(",").map(Number));

/** at: where he stands (x,y,z,yaw,pitch). before: keys to press before filming. keys: while filming; [key(s), ms, let go?]. road: what a car steers along by itself, from before the filming to its end; boost: when it does (s).
    stand: where to put him first, for places `at` can't reach (it drops him to the ground). */
const SCENES = {
  drive: { at: "296,3,356,0,-6", before: [["KeyE", 300], ["", 3800]], road: COAST, boost: 6, cam: ride(1.9, 1.25, 4.5, 0.85, 4), long: 9 },
  boat: { at: "350,1,388,90,-6", before: [["KeyE", 300], ["KeyW", 1500, false]], cam: ride(4.4, 1.9, 6.2, 0.9, 2), keys: [["KeyW", 2200], ["KeyW+KeyD", 700], ["KeyW", 1800], ["KeyW+KeyA", 900], ["KeyW", 1800]], long: 7.5 },
  fight: { at: "337,3,361,30,-6", cam: slide(334.4, 3.1, 355.4, 340, 2.3, 359.6, [0.12, 0, 0.05]), keys: [["", 500], ["KeyJ", 80], ["", 900], ["KeyJ", 80], ["", 700], ["KeyJ", 80], ["", 1100], ["KeyJ", 80], ["", 800], ["KeyJ", 80], ["", 800], ["KeyJ", 80], ["", 900]], long: 7 },
  view: { at: "-242.2,82,-9,95,-10", stand: [-242.2, 82.2, -9], before: [["", 500], ["KeyE", 300], ["", 1200]], cam: ride(1.5, 0.9, 4.3, 0.5, 5), long: 8 },
  frosttusk: { at: "59,8,205,180,-5", cam: round(foe(39), 11.5, 3.75, 0.05, 1.3, 3.1), long: 7 },
  frostwarden: { at: "2,20,-300,0,-5", cam: round(foe(42), 11.6, 0.42, -0.05, 1.6, 3.7), long: 7 },
  golem: { at: "59,8,212,180,-5", cam: round(foe(41), 4.4, 3.4, 0.08, 1.35, 1.3), long: 7 },
  wisp: { at: "-226,60,20,60,-8", cam: round(foe(11), 3.6, 0.75, 0.08, -0.6, 0.15), long: 7 },
  bulwark: { at: "-150,20,-175,180,-5", cam: round(foe(16), 4.9, -1.25, 0.06, 1.5, 1.6), long: 7 },
  battle: { battle: true, long: 14 },
};

/** The camera for each frame, eased towards what it follows so nothing jitters. */
const aim = (cam, hook) => `(() => {
  let at = null, last = null, way = { x: 0, z: -1 }, then = performance.now(); const began = then;
  const go = () => {
    const now = performance.now(), dt = Math.min(0.05, (now - then) / 1000), t = (now - began) / 1000, to = ${cam.of}; then = now;
    if (!at) at = { ...to };
    const near = 1 - Math.exp(-dt * 14);
    at = { x: at.x + (to.x - at.x) * near, y: at.y + (to.y - at.y) * near, z: at.z + (to.z - at.z) * near };
    if (last) { const dx = at.x - last.x, dz = at.z - last.z, l = Math.hypot(dx, dz); if (l > dt * 0.8) { const k = 1 - Math.exp(-dt * 3.2); way = { x: way.x + (dx / l - way.x) * k, z: way.z + (dz / l - way.z) * k }; const n = Math.hypot(way.x, way.z) || 1; way = { x: way.x / n, z: way.z / n }; } }
    last = { ...at };
    const e = ${cam.eye}; window.${hook} = { x: e[0], y: e[1], z: e[2], tx: e[3], ty: e[4], tz: e[5] };
    requestAnimationFrame(go);
  };
  go();
})()`;

/** Holds the wheel: keeps the car on the line, easing off for bends. */
const steer = (line, boost) => `(() => {
  const line = ${JSON.stringify(line)}, down = new Set(), began = performance.now(); let next = 1;
  const hold = (code, on) => { if (on === down.has(code)) return; if (on) down.add(code); else down.delete(code); window.dispatchEvent(new KeyboardEvent(on ? "keydown" : "keyup", { code, key: code, bubbles: true })); };
  const go = () => {
    const state = window.__owPlay.walker.state, b = state.player.body, x = b.x / 1000, z = b.z / 1000;
    const car = state.vehicles.reduce((a, v) => (Math.hypot(v.x / 1000 - x, v.z / 1000 - z) < Math.hypot(a.x / 1000 - x, a.z / 1000 - z) ? v : a));
    while (next < line.length - 1 && Math.hypot(line[next][0] - x, line[next][1] - z) < 13) next += 1;
    const turn = (car.heading / 4096) * Math.PI * 2, dx = Math.sin(turn), dz = Math.cos(turn), tx = line[next][0] - x, tz = line[next][1] - z, l = Math.hypot(tx, tz) || 1;
    const side = (tx * -dz + tz * dx) / l;
    hold("KeyW", true); hold("KeyD", side > 0.05); hold("KeyA", side < -0.05); hold("ShiftLeft", (performance.now() - began) / 1000 > ${boost ?? 1e9});
    setTimeout(go, 30);
  };
  go();
})()`;

const press = async (page, list) => {
  for (const [keys, ms, letGo] of list ?? []) {
    const all = keys.split("+").filter(Boolean);
    for (const k of all) await page.keyboard.down(k);
    await page.waitForTimeout(ms);
    if (letGo !== false) for (const k of all) await page.keyboard.up(k);
  }
};

const browser = await chromium.launch({ channel: "chrome", headless: process.env.SHOW !== "1", args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--mute-audio"] });
for (const [name, scene] of Object.entries(SCENES)) {
  if (only.length && !only.includes(name)) continue;
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(name, "error:", e.message.slice(0, 200)));
  await page.addInitScript(() => localStorage.setItem("lofi.game.v1", JSON.stringify({ state: { settings: { quality: "high" } }, version: 1 })));
  if (scene.battle) {
    await page.goto(`${URL_}/play`, { waitUntil: "load" });
    await page.getByRole("button", { name: "Start battle" }).click();
    await page.waitForSelector("canvas");
    await page.waitForTimeout(6500);
    await page.evaluate(aim(scene.cam ?? slide(-10.5, 9.4, 13.5, 1.5, 1.2, 0, [0.42, -0.06, 0.02], [0.1, 0, 0]), "__arenaCam"));
    await page.waitForTimeout(300);
  } else {
    await page.goto(`${URL_}/world?debug=1&hud=0&tier=high&at=${scene.at}`, { waitUntil: "load" });
    await page.waitForFunction(() => window.__owReady === true, null, { timeout: 60000 });
    await page.waitForTimeout(1500);
    if (scene.stand) await page.evaluate(([x, y, z]) => { const b = window.__owPlay.walker.state.player.body; b.x = Math.round(x * 1000); b.y = Math.round(y * 1000); b.z = Math.round(z * 1000); }, scene.stand);
    if (scene.road) {
      await press(page, scene.before.slice(0, 1));
      await page.evaluate(steer(scene.road, scene.boost));
      await press(page, scene.before.slice(1));
    } else await press(page, scene.before);
    await page.evaluate(aim(scene.cam, "__owCam"));
    await page.waitForTimeout(600);
  }
  const size = await page.evaluate(() => {
    const canvas = [...document.querySelectorAll("canvas")].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const type = ["video/x-matroska;codecs=avc1.640033", "video/mp4;codecs=avc1.640033", "video/webm;codecs=vp9"].find((t) => MediaRecorder.isTypeSupported(t));
    const film = new MediaRecorder(canvas.captureStream(60), { mimeType: type, videoBitsPerSecond: 90_000_000 });
    const held = [];
    film.ondataavailable = (e) => held.push(e.data);
    window.__film = { stop: () => new Promise((done) => { film.onstop = async () => { const bytes = new Uint8Array(await new Blob(held).arrayBuffer()); let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); done(btoa(s)); }; film.stop(); }) };
    let frames = 0; const count = () => { frames += 1; requestAnimationFrame(count); }; count(); window.__frames = () => frames;
    film.start();
    return `${canvas.width} x ${canvas.height} ${type}`;
  });
  await Promise.all([press(page, scene.keys), page.waitForTimeout(scene.long * 1000)]);
  const [data, frames] = await page.evaluate(async () => { const n = window.__frames(); return [await window.__film.stop(), n]; });
  const bytes = Buffer.from(data, "base64");
  writeFileSync(`${out}/${name}.${size.includes("webm") ? "webm" : size.includes("mp4") ? "mp4" : "mkv"}`, bytes);
  console.log(`${name}: ${size}, ${(bytes.length / 1048576).toFixed(1)} MB, ${Math.round(frames / scene.long)} frames a second`);
  await context.close();
}
await browser.close();
