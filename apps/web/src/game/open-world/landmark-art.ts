/**
 * Chapter 1's signature pieces, built in code for the greybox's merged meshes (greybox.ts calls
 * these for their blocks; the colliders stay the sim's, so everything here keeps to the block's
 * footprint or hangs where nothing walks):
 *
 *   the cracked ice     the block Lofi thawed out of, split open, its hollow still glowing
 *   the relay dish      a 4 m dish on an arm off the Signal Hill mast's top, turned to the rocket,
 *                       its feed on three struts, a red aviation light over the mast
 *   the container crane the lattice tower braced on every face, an operator's cab off its east
 *                       side (lit), an A-frame head with ties out to the boom's tip and the
 *                       counter-jib's, the counter-jib and its weights over the south apron, a
 *                       trolley out on the boom with a container hanging from its spreader
 *   the lighthouse      red and white bands on a tapering tower, a door and small windows, a
 *                       gallery with its railing, the glazed lamp room (lit) and a red dome
 *   container stacks    corrugated sides, door ends with locking bars, paint varied by box
 *
 * Self-contained (its own colours, three's math only) so greybox.ts can import it.
 */
import { campaign } from "@lofi/game-core";
import { BufferGeometry, Color, LatheGeometry, Matrix4, Quaternion, SphereGeometry, Vector2, Vector3 } from "three";
import { MeshBuilder, box, cone, cylinder, sphere, torus, xf, type Paint } from "@/game/scene/builder";

type Structure = campaign.CampaignStructure;
export interface LandmarkOut {
  matte: MeshBuilder;
  metal: MeshBuilder;
  glow: MeshBuilder;
}

const MM = 0.001;

const C = {
  white: "#d6dded",
  offWhite: "#c5cee4",
  red: "#f51800",
  redDeep: "#f51800",
  yellow: "#ffc300",
  steel: "#485783",
  steelDark: "#2b3964",
  black: "#172149",
  concrete: "#8a98be",
  concreteDark: "#596996",
  scorch: "#1b2750",
  soot: "#25325d",
  sand: "#a4b1d2",
  sandDark: "#c17643",
  glass: "#1d2851",
  lamp: "#ffe590",
  warm: "#ffdc6b",
  coralGlow: "#fa1800",
  coral: "#ff422e",
  cream: "#e2e7f3",
} as const;

/** Container paint: rust, blue, green, orange, grey, maroon, teal and one bright red. */
const CONTAINERS = ["#f51800", "#2f5c86", "#2d7985", "#ba703d", "#7383ac", "#7b2f2a", "#2c6d6e", "#ff2f19", "#99a6c9", "#45607a"] as const;

const UP = new Vector3(0, 1, 0);
const scratch = new Color();

function hash(a: number, b: number, salt: number): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(salt | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function bx(b: MeshBuilder, frame: Matrix4, x: number, y: number, z: number, w: number, h: number, d: number, paint: Paint, r: [number, number, number] = [0, 0, 0]): void {
  b.add(box(), xf(frame, { p: [x, y, z], r, s: [w, h, d] }), paint);
}

function col(b: MeshBuilder, frame: Matrix4, x: number, z: number, y0: number, y1: number, r0: number, r1: number, segments: number, paint: Paint): void {
  b.add(cylinder(segments, r1 / r0, 1), xf(frame, { p: [x, (y0 + y1) / 2, z], s: [r0, y1 - y0, r0] }), paint);
}

/** A bar from a to c in the frame (square, `thick` across; round with `segments`). */
function rod(b: MeshBuilder, frame: Matrix4, a: readonly number[], c: readonly number[], thick: number, paint: Paint, segments = 0): void {
  const from = new Vector3(a[0], a[1], a[2]);
  const to = new Vector3(c[0], c[1], c[2]);
  const dir = to.clone().sub(from);
  const len = dir.length();
  if (len < 1e-5) return;
  const q = new Quaternion().setFromUnitVectors(UP, dir.normalize());
  const m = new Matrix4().compose(from.add(to).multiplyScalar(0.5), q, new Vector3(segments ? thick / 2 : thick, len, segments ? thick / 2 : thick));
  b.add(segments ? cylinder(segments) : box(), new Matrix4().multiplyMatrices(frame, m), paint);
}

const mix = (a: string, c: string, t: number): Color => scratch.set(a).lerp(new Color(c), Math.min(1, Math.max(0, t)));

/** A parabolic dish (closed, a little thick) of radius r and focal length f, its axis +y, its vertex at the origin. */
function dishGeometry(r: number, f: number, segments: number): BufferGeometry {
  const pts: Vector2[] = [];
  const steps = 5;
  for (let i = 0; i <= steps; i += 1) {
    const x = (r * i) / steps;
    pts.push(new Vector2(Math.max(0.001, x), (x * x) / (4 * f)));
  }
  const rim = (r * r) / (4 * f);
  pts.push(new Vector2(r + 0.06, rim - 0.04));
  for (let i = steps; i >= 0; i -= 1) {
    const x = (r * i) / steps;
    pts.push(new Vector2(Math.max(0.001, x * 0.98), (x * x) / (4 * f) - 0.12));
  }
  const g = new LatheGeometry(pts, segments);
  g.computeVertexNormals();
  return g;
}

/** The ice Lofi slept in, split open: shards leaning round a hollow that still glows, and what it threw out. */
export function crackedIce(out: LandmarkOut, frame: Matrix4, s: Structure): void {
  const { matte, metal, glow } = out;
  const base = s.y * MM;
  const ice: Paint = (p) => mix("#5f9fe0", "#e4f5ff", (p.y - base) / 3.4);
  // Meltwater under it, and a glow in the hollow (its opening faces local +z, where the staff is).
  metal.add(cylinder(9), xf(frame, { p: [0, 0.03, 0.4], s: [5.6, 0.05, 4.2] }), "#a9dcff");
  glow.add(sphere(1), xf(frame, { p: [0, 1, -0.3], s: [1.5, 1.1, 0.8] }), "#5fb8e8");
  // The block's walls: tall at the back, low toward the opening.
  for (let k = 0; k < 9; k += 1) {
    const a = Math.PI * (1.02 + (k / 8) * 0.96);
    const back = Math.sin((k / 8) * Math.PI);
    const h = 1.5 + 2.6 * back + 0.7 * hash(k, 1, 71);
    const lean = 0.16 + 0.2 * hash(k, 2, 73);
    metal.add(cylinder(5, 0.35, 1), xf(frame, { p: [Math.cos(a) * 3.1, h / 2 - 0.2, Math.sin(a) * 1.9 + 0.5], r: [Math.sin(a) * lean, hash(k, 3, 79) * 2, -Math.cos(a) * lean], s: [1.15 + 0.4 * back, h, 0.95 + 0.3 * back] }), ice);
  }
  // Snow heaped against it, and chips thrown out across the ground.
  for (let k = 0; k < 6; k += 1) {
    const a = Math.PI * (1.05 + (k / 5) * 0.9);
    matte.add(sphere(1), xf(frame, { p: [Math.cos(a) * 4.2, 0.02, Math.sin(a) * 2.9 + 0.4], r: [0, -a, 0], s: [0.9, 0.4 + 0.2 * hash(k, 4, 83), 1.5] }), "#f4f9ff");
  }
  for (let k = 0; k < 11; k += 1) {
    const a = hash(k, 5, 89) * Math.PI * 2;
    const far = 5 + 3.4 * hash(k, 6, 97);
    const size = 0.22 + 0.4 * hash(k, 7, 101);
    metal.add(cylinder(5, 0.3, 1), xf(frame, { p: [Math.cos(a) * far, size * 0.35, Math.sin(a) * far * 0.8], r: [hash(k, 8, 103) * 1.4, a, 0.5], s: [size, size * 2.2, size * 0.8] }), ice);
  }
}

/* ------------------------------------------------------------------ the relay dish */

/** The relay dish on its arm off the mast's top (h m up), toward the rocket; a red light over the mast. */
export function relayDish(out: LandmarkOut, frame: Matrix4, s: Structure, h: number): void {
  const { metal, glow } = out;
  const rocket = campaign.CH1_ROCKET_AT;
  const toward = new Vector3((rocket.x - s.x) * MM, 0, (rocket.z - s.z) * MM).normalize();
  const arm = 2.7;
  const at = new Vector3(toward.x * arm, h + 1.9, toward.z * arm);
  const axis = new Vector3(toward.x, 0.22, toward.z).normalize();
  const q = new Quaternion().setFromUnitVectors(UP, axis);
  const dishFrame = new Matrix4().multiplyMatrices(frame, new Matrix4().compose(at, q, new Vector3(1, 1, 1)));
  const r = 2.0;
  const f = 1.25;
  const dish = dishGeometry(r, f, 20);
  metal.add(dish, dishFrame, (p, n) => scratch.set(C.offWhite).multiplyScalar(0.92 + 0.08 * n.y));
  dish.dispose();
  metal.add(torus(r + 0.03, 0.05, 4, 24), xf(dishFrame, { p: [0, (r * r) / (4 * f), 0], r: [Math.PI / 2, 0, 0] }), C.steel);
  // The feed at the focus on three struts.
  for (let k = 0; k < 3; k += 1) {
    const a = (k / 3) * Math.PI * 2;
    rod(metal, dishFrame, [Math.cos(a) * r * 0.92, (r * r * 0.85) / (4 * f), Math.sin(a) * r * 0.92], [0, f, 0], 0.05, C.steel);
  }
  col(metal, dishFrame, 0, 0, f - 0.15, f + 0.35, 0.14, 0.1, 8, C.steelDark);
  // Its yoke back to the mast's top corners.
  const back = new Vector3(0, -0.4, 0).applyMatrix4(new Matrix4().compose(at, q, new Vector3(1, 1, 1)));
  const side = new Vector3(-toward.z, 0, toward.x);
  for (const sd of [-1, 1]) {
    const foot = [toward.x * 0.5 + side.x * 0.45 * sd, h + 0.1, toward.z * 0.5 + side.z * 0.45 * sd];
    rod(metal, frame, foot, [back.x, back.y, back.z], 0.12, C.steelDark);
  }
  col(metal, dishFrame, 0, 0, -0.55, 0.02, 0.32, 0.32, 8, C.steelDark);
  // The aviation light on the mast's pole.
  glow.add(sphere(1), xf(frame, { p: [0, h + 4.3, 0], s: [0.22, 0.22, 0.22] }), "#ff4430");
}

/* ------------------------------------------------------------------ the container crane */

/** The tower (w x w, h tall): braced legs, the deck slab, the cab, the A-frame head, the counter-jib. */
export function craneTower(out: LandmarkOut, frame: Matrix4, s: Structure): void {
  const { matte, metal, glow } = out;
  const w = s.w * MM;
  const h = s.h * MM;
  const half = w / 2 - 0.35;
  for (const [x, z] of [[-half, -half], [half, -half], [-half, half], [half, half]] as const) bx(metal, frame, x, h / 2, z, 0.6, h, 0.6, C.yellow);
  // Girts every 5 m and an X across each face between them.
  const faces: [number, number, number, number][] = [
    [-half, -half, half, -half],
    [half, -half, half, half],
    [half, half, -half, half],
    [-half, half, -half, -half],
  ];
  for (let y = 4; y < h - 2; y += 5) {
    for (const [ax, az, cx, cz] of faces) {
      rod(metal, frame, [ax, y, az], [cx, y, cz], 0.28, C.yellow);
      const y1 = Math.min(h - 2, y + 5);
      rod(metal, frame, [ax, y, az], [cx, y1, cz], 0.14, C.yellow);
      rod(metal, frame, [cx, y, cz], [ax, y1, az], 0.14, C.yellow);
    }
  }
  bx(metal, frame, 0, h - 1, 0, w + 0.4, 2, w + 0.4, C.yellow);
  bx(metal, frame, 0, h - 2.05, 0, w + 0.5, 0.12, w + 0.5, C.steelDark);
  // The operator's cab off the east side under the deck, its glass toward the boom (north), lit.
  const cab = { x: w / 2 + 1.6, y: h - 3.6 };
  bx(matte, frame, cab.x, cab.y, -0.6, 2.6, 2.6, 3.0, C.white);
  bx(matte, frame, cab.x, cab.y + 1.38, -0.6, 2.8, 0.16, 3.2, C.steelDark);
  bx(glow, frame, cab.x, cab.y + 0.2, -2.11, 2.2, 1.3, 0.04, C.warm);
  bx(glow, frame, cab.x + 1.31, cab.y + 0.2, -0.6, 0.04, 1.3, 2.4, C.warm);
  for (const x of [-0.6, 0.6]) bx(matte, frame, cab.x + x, cab.y + 0.2, -2.13, 0.08, 1.35, 0.06, C.steelDark);
  rod(metal, frame, [w / 2 + 0.2, h - 2.2, -1.8], [cab.x - 1.0, cab.y - 1.3, -1.6], 0.16, C.steelDark);
  rod(metal, frame, [w / 2 + 0.2, h - 2.2, 0.6], [cab.x - 1.0, cab.y - 1.3, 0.6], 0.16, C.steelDark);
  // The A-frame head over the deck (its feet on the corners, its apex 9 m up).
  const apex = [0, h + 9, 0];
  for (const [x, z] of [[-half, -half], [half, -half], [-half, half], [half, half]] as const) rod(metal, frame, [x, h, z], apex, 0.26, C.yellow);
  col(metal, frame, 0, 0, h + 8.8, h + 9.6, 0.32, 0.2, 8, C.steelDark);
  glow.add(sphere(1), xf(frame, { p: [0, h + 9.8, 0], s: [0.2, 0.2, 0.2] }), "#ff4430");
  // The counter-jib out over the south apron, 3 m over the deck, its weights at the end.
  const jib = { y: h + 3, len: 15 };
  for (const x of [-1.1, 1.1]) rod(metal, frame, [x, jib.y, half], [x, jib.y, half + jib.len], 0.32, C.yellow);
  rod(metal, frame, [0, jib.y + 1.4, half], [0, jib.y + 1.4, half + jib.len - 2], 0.24, C.yellow);
  for (let z = half + 1.5; z < half + jib.len; z += 2.5) {
    rod(metal, frame, [-1.1, jib.y, z], [1.1, jib.y, z], 0.16, C.yellow);
    rod(metal, frame, [-1.1, jib.y, z], [0, jib.y + 1.4, z + 1.2], 0.12, C.yellow);
    rod(metal, frame, [1.1, jib.y, z], [0, jib.y + 1.4, z + 1.2], 0.12, C.yellow);
  }
  for (let k = 0; k < 3; k += 1) bx(matte, frame, 0, jib.y - 1.1, half + jib.len - 1 - k * 1.25, 2.8, 2.0, 1.15, () => mix(C.concrete, C.concreteDark, (k % 2) * 0.5));
  bx(metal, frame, 0, jib.y + 0.6, half + 4, 2.0, 1.4, 2.6, C.white);
  // Ties from the apex to the counter-jib's end and (out over the boom) its tip.
  rod(metal, frame, apex, [0, jib.y + 1.4, half + jib.len - 2], 0.07, C.steelDark, 6);
  rod(metal, frame, apex, [-0.6, h - 1, -half - 0.2], 0.07, C.steelDark, 6);
  rod(metal, frame, apex, [0.6, h - 1, -half - 0.2], 0.07, C.steelDark, 6);
}

/** The boom (a truss along local z, w across, d long, h deep, `lift` over the ground at the tower's foot): its ties, its trolley and the load it holds. */
export function craneBoom(out: LandmarkOut, frame: Matrix4, s: Structure, tower: { h: number; w: number } = { h: 40, w: 6 }): void {
  const { metal, matte } = out;
  const w = s.w * MM;
  const d = s.d * MM;
  const h = s.h * MM;
  const half = w / 2 - 0.3;
  metal.add(box(), xf(frame, { p: [-half, 0.25, 0], s: [0.45, 0.45, d] }), C.yellow);
  metal.add(box(), xf(frame, { p: [half, 0.25, 0], s: [0.45, 0.45, d] }), C.yellow);
  metal.add(box(), xf(frame, { p: [0, h - 0.25, 0], s: [0.45, 0.45, d] }), C.yellow);
  for (let z = -d / 2 + 2; z < d / 2; z += 4) {
    bx(metal, frame, 0, 0.25, z, w - 0.6, 0.25, 0.25, C.yellow);
    rod(metal, frame, [-half, 0.25, z], [0, h - 0.25, z + 2], 0.2, C.yellow);
    rod(metal, frame, [half, 0.25, z], [0, h - 0.25, z + 2], 0.2, C.yellow);
    rod(metal, frame, [-half, 0.25, z + 4], [0, h - 0.25, z + 2], 0.2, C.yellow);
    rod(metal, frame, [half, 0.25, z + 4], [0, h - 0.25, z + 2], 0.2, C.yellow);
  }
  // The ties from the tower's head land on the boom's tip (the far end, -z).
  // The tower stands at the boom's near end (+z); its head is 9 m over its top.
  const apex = [0, tower.h + 9 - s.lift * MM, d / 2 + tower.w / 2];
  for (const x of [-half, half]) rod(metal, frame, apex, [x, h, -d / 2 + 1], 0.07, C.steelDark, 6);
  // The trolley a third of the way out, its cables down to a spreader holding a container.
  const tz = -d * 0.12;
  bx(metal, frame, 0, -0.2, tz, w - 0.2, 0.5, 2.4, C.steelDark);
  const drop = 13;
  for (const x of [-0.5, 0.5]) for (const z of [-0.8, 0.8]) rod(metal, frame, [x, -0.45, tz + z], [x * 2.4, -drop + 0.3, tz + z * 1.2], 0.035, C.black, 4);
  bx(metal, frame, 0, -drop, tz, 2.6, 0.5, 12.4, C.yellow);
  const box40 = -drop - 1.6;
  bx(matte, frame, 0, box40, tz, 2.44, 2.6, 12.2, (p) => (Math.floor((p.z - frame.elements[14]!) * 3.2) % 2 === 0 ? scratch.set(C.coral) : mix(C.coral, C.redDeep, 0.25)));
  bx(matte, frame, 0, box40, tz + 6.12, 2.3, 2.45, 0.06, C.steelDark);
}

/* ------------------------------------------------------------------ the lighthouse */

export function lighthouseArt(out: LandmarkOut, frame: Matrix4, s: Structure): void {
  const { matte, metal, glow } = out;
  const r = (s.w * MM) / 2;
  const h = s.h * MM;
  const tower = h * 0.74;
  const radius = (t: number) => r + (r * 0.7 - r) * t;
  // Its plinth and a door at the foot.
  col(matte, frame, 0, 0, -0.6, 0.7, r * 1.22, r * 1.18, 20, C.concreteDark);
  const bands = 6;
  for (let k = 0; k < bands; k += 1) {
    const t0 = k / bands;
    const t1 = (k + 1) / bands;
    col(matte, frame, 0, 0, 0.7 + (tower - 0.7) * t0, 0.7 + (tower - 0.7) * t1, radius(t0), radius(t1), 20, k % 2 === 0 ? C.white : C.red);
  }
  bx(matte, frame, 0, 1.6, radius(0) - 0.02, 1.1, 1.9, 0.3, C.steelDark);
  bx(matte, frame, 0, 2.62, radius(0) + 0.05, 1.5, 0.18, 0.5, C.white);
  // Windows up the tower, a different side each time.
  for (let k = 0; k < 4; k += 1) {
    const t = (k + 0.6) / 5;
    const y = 0.7 + (tower - 0.7) * t;
    const a = k * 1.9 + 0.4;
    const rr = radius(t) - 0.04;
    bx(matte, frame, Math.sin(a) * rr, y, Math.cos(a) * rr, 0.55, 0.9, 0.2, C.glass, [0, a, 0]);
    bx(glow, frame, Math.sin(a) * (rr + 0.02), y - 0.05, Math.cos(a) * (rr + 0.02), 0.4, 0.7, 0.18, C.warm, [0, a, 0]);
  }
  // The gallery: its floor, brackets and railing.
  const g = radius(1);
  col(metal, frame, 0, 0, tower - 0.1, tower + 0.25, g + 0.95, g + 0.95, 24, C.steelDark);
  col(metal, frame, 0, 0, tower - 0.9, tower - 0.1, g * 0.95, g + 0.8, 24, C.white);
  for (let k = 0; k < 20; k += 1) {
    const a = (k / 20) * Math.PI * 2;
    col(metal, frame, Math.cos(a) * (g + 0.85), Math.sin(a) * (g + 0.85), tower + 0.25, tower + 1.25, 0.035, 0.035, 4, C.steelDark);
  }
  metal.add(torus(g + 0.85, 0.04, 4, 32), xf(frame, { p: [0, tower + 1.22, 0], r: [Math.PI / 2, 0, 0] }), C.steelDark);
  metal.add(torus(g + 0.85, 0.03, 4, 32), xf(frame, { p: [0, tower + 0.75, 0], r: [Math.PI / 2, 0, 0] }), C.steelDark);
  // The lamp room: glazing (lit) between mullions, then the red dome, its vent and rod.
  const lr = g * 0.78;
  const top = h - 2.6;
  col(metal, frame, 0, 0, tower + 0.25, tower + 0.9, lr + 0.08, lr + 0.08, 16, C.red);
  col(glow, frame, 0, 0, tower + 0.9, top, lr, lr, 16, C.lamp);
  for (let k = 0; k < 8; k += 1) {
    const a = (k / 8) * Math.PI * 2;
    col(metal, frame, Math.cos(a) * (lr + 0.03), Math.sin(a) * (lr + 0.03), tower + 0.9, top, 0.05, 0.05, 4, C.steelDark);
  }
  col(metal, frame, 0, 0, top, top + 0.22, lr + 0.25, lr + 0.25, 16, C.steelDark);
  const dome = new SphereGeometry(1, 16, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  matte.add(dome, xf(frame, { p: [0, top + 0.2, 0], s: [lr + 0.15, 1.5, lr + 0.15] }), C.red);
  dome.dispose();
  matte.add(sphere(1), xf(frame, { p: [0, top + 1.85, 0], s: [0.3, 0.3, 0.3] }), C.black);
  col(metal, frame, 0, 0, top + 2.0, h + 0.6, 0.03, 0.02, 4, C.steelDark);
  // The keeper's hut at its foot.
  bx(matte, frame, r + 2.6, 1.6, 0, 4, 3.2, 4.5, C.white);
  matte.add(cone(4), xf(frame, { p: [r + 2.6, 3.95, 0], r: [0, Math.PI / 4, 0], s: [3.4, 1.4, 3.4] }), C.red);
  bx(matte, frame, r + 4.62, 1.2, 0.8, 0.06, 2.0, 0.9, C.steelDark);
  bx(glow, frame, r + 4.62, 1.9, -1.0, 0.05, 0.8, 0.8, C.warm);
}

/* ------------------------------------------------------------------ container stacks */

/** A stack (w long along x, rows deep along z, tiers high): every box its own paint, ribs, doors and bars. */
export function containerStack(out: LandmarkOut, frame: Matrix4, s: Structure): void {
  const { matte, metal } = out;
  const w = s.w * MM;
  const d = s.d * MM;
  const h = s.h * MM;
  const tiers = Math.max(1, Math.round(h / 2.6));
  const rows = Math.max(1, Math.round(d / 2.5));
  const rowD = d / rows;
  for (let t = 0; t < tiers; t += 1) {
    for (let r = 0; r < rows; r += 1) {
      const pick = hash(s.x + t * 31, s.z + r * 17, s.variant + 3);
      const paint = CONTAINERS[Math.floor(pick * CONTAINERS.length)]!;
      const shade = mix(paint, "#070b1c", 0.18).getStyle();
      const z = -d / 2 + rowD * (r + 0.5);
      // A box a few cm off true, as stacked by a crane.
      const dx = (hash(s.x + t, s.z + r, 41) - 0.5) * 0.12;
      const y = t * 2.6 + 1.29;
      matte.add(box(), xf(frame, { p: [dx, y, z], s: [w - 0.06, 2.56, rowD - 0.12] }), paint);
      // Ribs down the stack's outer sides only (the rows hide the inner ones from view).
      const sides = rows === 1 ? [-1, 1] : r === 0 ? [-1] : r === rows - 1 ? [1] : [];
      for (const side of sides) {
        for (let k = 0; k < 4; k += 1) {
          const x = dx - w / 2 + 1.2 + ((w - 2.4) * k) / 3;
          matte.add(box(), xf(frame, { p: [x, y, z + side * (rowD / 2 - 0.05)], s: [1.1, 2.3, 0.05] }), shade);
        }
      }
      // The door end (+x): darker, with its locking bars.
      matte.add(box(), xf(frame, { p: [dx + w / 2 - 0.05, y, z], s: [0.08, 2.48, rowD - 0.18] }), shade);
      for (const o of [-0.45, 0.45]) metal.add(box(), xf(frame, { p: [dx + w / 2 + 0.01, y, z + o * (rowD / 2.4)], s: [0.05, 2.3, 0.05] }), C.steel);
    }
  }
}
