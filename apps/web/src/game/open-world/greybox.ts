/**
 * The open world's greybox: everything chapter 1 places that has no model yet, merged into
 * one vertex-coloured geometry per material (so a handful of draw calls for all of it):
 *
 *   blocks       container stacks, the crane and its boom, the relay mast and antenna, the
 *                lighthouse, sea stacks, pump sheds, fuel pumps, Blast Gate, walls, the cracked
 *                wreck and its debris (campaign structures.ts BlockKind)
 *   procedural   the island's kinds drawn without a model: crates, flags, overhead pipes, launch pads
 *   piers        the deck and its pilings
 *   ladders      every climbable's ladder, from its foot to its top
 *   traversal    what chapter 1's traversal adds (traversal.ts): its own ladders, the decks
 *                (grated steel on the mast rings, the catwalk, the cab and the landing; planks on
 *                the sea stacks; rock shelves), yellow ledge strips, zipline cables with their
 *                anchor posts, jump pads (a disc with a glowing ice-blue bolt aimed where it throws
 *                you) and the lifts' guide rails. The moving parts (lift cars, trolleys, the
 *                pad puff) are OpenTraversal's.
 *
 * Built once (three geometry, no React). The colours are neutral concrete, steel and container
 * paint; the lit parts (the lighthouse's lamp room, the crane's cab, the mast's
 * light) go in `glow`. The signature pieces (the cracked ice, the relay dish, the container crane,
 * the lighthouse, the container stacks) are landmark-art.ts's.
 */
import { campaign } from "@lofi/game-core";
import { BufferGeometry, Color, CylinderGeometry, Matrix4, Quaternion, Shape, ShapeGeometry, Vector2, Vector3 } from "three";
import { MeshBuilder, box, cylinder, frameAt, xf, type Paint } from "@/game/scene/builder";
import { cairn } from "@/game/scene/camp";
import { ladderWallInset, modelIdFor } from "@/game/scene/structure-models";
import { hash2 } from "./terrain-surface";
import { cablePoint, liftLanding } from "./traversal-view";
import { isFence } from "./outpost-art";
import { rockBlock, undercroftDeck } from "./undercroft-art";
import { containerStack, craneBoom, craneTower, lighthouseArt, crackedIce, relayDish } from "./landmark-art";

type Chapter = Pick<campaign.ChapterWorld, "structures" | "climbs" | "piers" | "traversal">;
type Structure = campaign.CampaignStructure;

export interface Greybox {
  matte: BufferGeometry;
  metal: BufferGeometry;
  glow: BufferGeometry;
}

const MM = 0.001;

export const PAINT = {
  concrete: "#8a98be",
  concreteDark: "#596996",
  concretePale: "#acb8d7",
  steel: "#485783",
  steelDark: "#2b3964",
  yellow: "#ffc300",
  black: "#172149",
  white: "#d6dded",
  red: "#f51800",
  wood: "#9c5e33",
  woodDark: "#714425",
  rock: "#3f4e7a",
  rockDark: "#26335e",
  rockTop: "#495985",
  scorch: "#25325d",
  lantern: "#ffe590",
  /** Ice blue: the jump pads' bolts and rims, the trolleys' grips. */
  ice: "#7cc4ff",
  iceDeep: "#2c479c",
  grating: "#3a4875",
  plank: "#b76e3c",
} as const;

const FLAGS = ["#4f9ff0", "#ffd23f", "#ff6b5b", "#f4f9ff"] as const;

/** A box from a to b (world metres), `thick` across, into the builder. */
function beam(b: MeshBuilder, a: Vector3, c: Vector3, thick: number, paint: string): void {
  const dir = c.clone().sub(a);
  const len = dir.length();
  if (len < 1e-6) return;
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize());
  const m = new Matrix4().compose(a.clone().add(c).multiplyScalar(0.5), q, new Vector3(thick, len, thick));
  b.add(box(), m, paint);
}

/** A unit box placed in a frame: centre (x, y, z), size (w, h, d), local m. */
export function boxIn(b: MeshBuilder, frame: Matrix4, x: number, y: number, z: number, w: number, h: number, d: number, paint: Paint, r: [number, number, number] = [0, 0, 0]): void {
  b.add(box(), xf(frame, { p: [x, y, z], r, s: [w, h, d] }), paint);
}

/** A cylinder standing in a frame from y0 to y1, radius r0 at the bottom and r1 at the top. */
export function columnIn(b: MeshBuilder, frame: Matrix4, x: number, z: number, y0: number, y1: number, r0: number, r1: number, segments: number, paint: string): void {
  const k = r1 / r0;
  b.add(cylinder(segments, k, 1), xf(frame, { p: [x, (y0 + y1) / 2, z], s: [r0, y1 - y0, r0] }), paint);
}

/** A rock pillar: a jittered, tapering column, its foot buried. */
function seaStack(b: MeshBuilder, frame: Matrix4, s: Structure): void {
  const r = (s.w * MM) / 2;
  const h = s.h * MM;
  const g = new CylinderGeometry(0.62, 1, 1, 9, 5);
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const j = 0.78 + 0.44 * hash2(Math.round(x * 50) + Math.round(y * 10) * 7, Math.round(z * 50), s.variant + 5);
    pos.setXYZ(i, x * j, y, z * j);
  }
  g.computeVertexNormals();
  const paint = (p: Vector3) => {
    const t = Math.min(1, Math.max(0, (p.y - (s.y * MM - 3)) / (h + 3)));
    return mixColour(PAINT.rockDark, PAINT.rockTop, t);
  };
  b.add(g, xf(frame, { p: [0, (h - 4) / 2, 0], s: [r, h + 4, r] }), paint);
  g.dispose();
}

const scratch = new Color();
function mixColour(a: string, c: string, t: number): Color {
  return scratch.set(a).lerp(new Color(c), Math.min(1, Math.max(0, t)));
}

function block(s: Structure, frame: Matrix4, out: { matte: MeshBuilder; metal: MeshBuilder; glow: MeshBuilder }): void {
  const w = s.w * MM;
  const d = s.d * MM;
  const h = s.h * MM;
  const { matte, metal } = out;
  switch (s.block) {
    case "containers":
      containerStack(out, frame, s);
      break;
    case "crane":
      craneTower(out, frame, s);
      break;
    case "crane-boom":
      craneBoom(out, frame, s);
      break;
    case "relay-mast": {
      const base = w / 2 - 0.2;
      const top = 0.45;
      const at = (y: number) => base + (top - base) * (y / h);
      const corner = (sx: number, sz: number, y: number) => new Vector3(sx * at(y), y, sz * at(y)).applyMatrix4(frame);
      const bands = 7;
      for (let k = 0; k < bands; k += 1) {
        const y0 = (h * k) / bands;
        const y1 = (h * (k + 1)) / bands;
        const paint = k % 2 === 0 ? PAINT.red : PAINT.white;
        for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) beam(metal, corner(sx, sz, y0), corner(sx, sz, y1), 0.28, paint);
        for (const [a, c] of [[[-1, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]] as const) {
          beam(metal, corner(a[0], a[1], y1), corner(c[0], c[1], y1), 0.16, paint);
          beam(metal, corner(a[0], a[1], y0), corner(c[0], c[1], y1), 0.1, PAINT.steel);
        }
      }
      // Dishes and the warning light.
      columnIn(metal, frame, 0, 0, h, h + 4, 0.12, 0.08, 6, PAINT.white);
      relayDish(out, frame, s, h);
      b2Dish(metal, frame, 0.9, h * 0.72, 0, 1.3);
      b2Dish(metal, frame, -0.8, h * 0.55, 0.3, 1.0);
      break;
    }
    case "antenna": {
      columnIn(metal, frame, 0, 0, 0, h, 0.14, 0.08, 6, PAINT.steel);
      for (let k = 1; k <= 3; k += 1) boxIn(metal, frame, 0, h * (0.55 + 0.13 * k), 0, 1.6 - 0.3 * k, 0.08, 0.08, PAINT.steel);
      boxIn(matte, frame, 0, 0.6, 0, 1.2, 1.2, 1.2, PAINT.concreteDark);
      break;
    }
    case "lighthouse":
      lighthouseArt(out, frame, s);
      break;
    case "sea-stack":
      seaStack(matte, frame, s);
      break;
    case "pump-shed": {
      const walls = [PAINT.concretePale, PAINT.concrete, "#96a4c7"][s.variant % 3]!;
      boxIn(matte, frame, 0, (h - 0.35) / 2, 0, w, h - 0.35, d, walls);
      boxIn(metal, frame, 0, h - 0.17, 0, w + 0.6, 0.35, d + 0.6, PAINT.steel);
      boxIn(metal, frame, -w / 4, 1.2, d / 2 + 0.03, 1.8, 2.4, 0.08, PAINT.steelDark);
      // A pipe out of its side, down into the ground.
      metal.add(cylinder(8), xf(frame, { p: [w / 2 + 0.8, 1.4, 0], r: [Math.PI / 2, 0, 0], s: [0.35, d * 0.9, 0.35] }), PAINT.steel);
      boxIn(metal, frame, w / 2 + 0.4, 1.4, d / 4, 0.8, 0.5, 0.5, PAINT.steel);
      break;
    }
    case "fuel-pump":
      boxIn(matte, frame, 0, 0.1, 0, w + 0.6, 0.2, d + 0.6, PAINT.concreteDark);
      boxIn(matte, frame, 0, h * 0.42 + 0.2, 0, w, h * 0.84, d, PAINT.red);
      boxIn(matte, frame, 0, h * 0.92 + 0.2, 0, w, h * 0.16, d, PAINT.white);
      break;
    case "gate-pillar":
      boxIn(matte, frame, 0, (h - 1) / 2, 0, w, h - 1, d, PAINT.concrete);
      boxIn(metal, frame, 0, h - 0.5, 0, w + 0.2, 1, d + 0.2, PAINT.steelDark);
      break;
    case "gate-beam": {
      const segments = Math.max(2, Math.round(w / 1.5));
      for (let k = 0; k < segments; k += 1) boxIn(metal, frame, -w / 2 + (w / segments) * (k + 0.5), h / 2, 0, w / segments, h, d, k % 2 === 0 ? PAINT.yellow : PAINT.black);
      break;
    }
    case "wall":
      boxIn(matte, frame, 0, (h - 0.25) / 2, 0, w, h - 0.25, d, PAINT.concrete);
      boxIn(matte, frame, 0, h - 0.12, 0, w + 0.15, 0.25, d + 0.25, PAINT.concretePale);
      break;
    case "barrier":
      // A tall run of barrier is a chain-link fence: laid on the ground by the objects (outpost-art.ts).
      if (!isFence(s)) boxIn(matte, frame, 0, h / 2, 0, w, h, d, PAINT.concretePale);
      break;
    case "rock":
      rockBlock(matte, frame, s);
      break;
    case "wreck":
      crackedIce(out, frame, s);
      break;
    case "debris":
      for (let k = 0; k < 3; k += 1) {
        const r0 = hash2(s.x, s.z + k, 7);
        const r1 = hash2(s.x + k, s.z, 9);
        boxIn(k === 0 ? metal : matte, frame, (r0 - 0.5) * w * 0.6, h * (0.25 + 0.2 * r1), (r1 - 0.5) * d * 0.6, w * (0.4 + 0.3 * r0), h * 0.45, d * (0.25 + 0.3 * r1), k === 1 ? "#e4f5ff" : "#8cc4f2", [r1 * 0.6, r0 * 3, r0 * 0.5]);
      }
      break;
    default:
      boxIn(matte, frame, 0, h / 2, 0, w, h, d, PAINT.concrete);
  }
}

/** A small dish antenna on the mast. */
function b2Dish(b: MeshBuilder, frame: Matrix4, x: number, y: number, z: number, size: number): void {
  b.add(cylinder(10, 1, 0.35), xf(frame, { p: [x, y, z], r: [0, 0, Math.PI / 2], s: [size, 0.4, size] }), PAINT.white);
}

/** Weathered planks, light to dark. */
const PLANKS = ["#a86a3c", "#9c5e33", "#b57746", "#8f5630", "#a3683f"] as const;

/** A supply crate: planks in a frame braced corner to corner, steel at its corners and snow on its lid. */
function supplyCrate(out: { matte: MeshBuilder; metal: MeshBuilder }, frame: Matrix4, w: number, h: number, d: number, variant: number): void {
  const { matte, metal } = out;
  const post = Math.min(0.2, h * 0.14);
  const part = (geo: BufferGeometry, f: Matrix4, p: [number, number, number], s: [number, number, number], paint: string, tilt = 0) => matte.add(geo, xf(f, { p, r: [0, 0, tilt], s }), paint);
  // Dark inside, so the gaps between the planks read as gaps.
  part(OPEN_BELOW, frame, [0, h / 2, 0], [w - 0.1, h - 0.02, d - 0.1], "#3a2417");
  const rows = Math.max(3, Math.round(h / 0.45));
  const tall = (h - 0.06) / rows;
  for (let i = 0; i < rows; i += 1) part(SIDES, frame, [0, 0.03 + tall * (i + 0.5), 0], [w - 0.04, tall - 0.035, d - 0.04], PLANKS[(i * 2 + variant) % PLANKS.length]!);
  // One post a corner serves both the faces it stands between.
  for (const x of [-1, 1]) for (const z of [-1, 1]) part(SIDES, frame, [(x * (w - post + 0.07)) / 2, h / 2, (z * (d - post + 0.07)) / 2], [post, h, post], PAINT.woodDark);
  for (let side = 0; side < 4; side += 1) {
    const [across, deep] = side % 2 ? [d, w] : [w, d];
    const face = new Matrix4().multiplyMatrices(frame, new Matrix4().makeRotationY((side * Math.PI) / 2));
    const run = across - post * 2;
    const rise = h - post * 2;
    for (const y of [post / 2, h - post / 2]) part(RAIL, face, [0, y, deep / 2], [across, post, 0.07], PAINT.woodDark);
    part(RAIL, face, [0, h / 2, deep / 2], [Math.hypot(run, rise), post * 0.8, 0.05], "#7d4d2a", Math.atan2(rise, run) * (variant % 2 ? 1 : -1));
  }
  const cap = post * 1.25;
  for (const x of [-1, 1]) for (const z of [-1, 1]) boxIn(metal, frame, (x * (w - cap + 0.1)) / 2, h - cap / 2, (z * (d - cap + 0.1)) / 2, cap, cap, cap, PAINT.steelDark);
  // What's settled on the lid: a wide low bed and a smaller heap, off centre.
  matte.add(BED, xf(frame, { p: [0, h + 0.04, 0], r: [0, 0.3 + variant, 0], s: [w * 0.5, 0.1, d * 0.5] }), SETTLED);
  matte.add(HEAP, xf(frame, { p: [w * 0.08, h + 0.12, -d * 0.06], r: [0, 1 + variant, 0], s: [w * 0.33, 0.1, d * 0.31] }), SETTLED);
}
/** A shape without the faces nobody can see: `keep` says which stay, by the way they face. The island is drawn whole, so every one counts. */
function trimmed(geo: BufferGeometry, keep: (nx: number, ny: number, nz: number) => boolean): BufferGeometry {
  const cut = geo.clone();
  const n = cut.getAttribute("normal");
  const index = cut.index!;
  const left: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const v = index.getX(i);
    if (keep(n.getX(v), n.getY(v), n.getZ(v))) left.push(v, index.getX(i + 1), index.getX(i + 2));
  }
  cut.setIndex(left);
  return cut;
}
const SIDES = trimmed(box(), (_, y) => Math.abs(y) < 0.5);
const OPEN_BELOW = trimmed(box(), (_, y) => y > -0.5);
/** The front, top and bottom of a rail fixed to a wall behind it. */
const RAIL = trimmed(box(), (x, _, z) => Math.abs(x) < 0.5 && z > -0.5);
const BED = trimmed(cylinder(9, 0.86, 1), (_, y) => y > -0.5);
const HEAP = trimmed(cylinder(7, 0.6, 1), (_, y) => y > -0.5);
const SETTLED = "#eef5ff";

/** The island's kinds drawn without a model. */
function procedural(s: Structure, frame: Matrix4, out: { matte: MeshBuilder; metal: MeshBuilder }): void {
  const w = s.w * MM;
  const d = s.d * MM;
  const h = s.h * MM;
  switch (s.kind) {
    case "crate":
      supplyCrate(out, frame, w, h, d, s.variant);
      break;
    case "cairn":
      cairn(out.matte, frame, h + 0.4, w * 0.8);
      break;
    case "flag":
      columnIn(out.metal, frame, 0, 0, 0, h, 0.07, 0.05, 6, PAINT.white);
      boxIn(out.matte, frame, 0.95, h - 0.75, 0, 1.8, 1.1, 0.04, FLAGS[s.variant % FLAGS.length]!);
      break;
    case "pipe": {
      const y = h - 0.6;
      out.metal.add(cylinder(10), xf(frame, { p: [0, y, 0], r: [0, 0, Math.PI / 2], s: [0.45, w, 0.45] }), PAINT.steel);
      for (let x = -w / 2 + 1; x <= w / 2 - 1; x += 5) boxIn(out.metal, frame, x, y / 2, 0, 0.25, y, 0.25, PAINT.steelDark);
      break;
    }
    case "launch-pad":
      columnIn(out.matte, frame, 0, 0, -0.3, h, w / 2, w / 2, 20, PAINT.concreteDark);
      columnIn(out.matte, frame, 0, 0, h, h + 0.02, w / 2 - 0.25, w / 2 - 0.25, 20, PAINT.yellow);
      columnIn(out.matte, frame, 0, 0, h + 0.02, h + 0.04, w / 2 - 0.6, w / 2 - 0.6, 20, PAINT.concreteDark);
      break;
    case "plaza":
    case "helipad":
      columnIn(out.matte, frame, 0, 0, -0.3, h, w / 2, w / 2, 32, PAINT.concrete);
      break;
    case "runway":
      // Old asphalt laid over the ground by the objects (outpost-art.ts drapedRunway).
      break;
    case "apron":
      boxIn(out.matte, frame, 0, (h - 0.3) / 2, 0, w, h + 0.3, d, PAINT.concreteDark);
      break;
    default:
      boxIn(out.matte, frame, 0, h / 2, 0, w, h, d, PAINT.concrete);
  }
}

/** A ladder: two rails from its foot to its top and rungs between, a hand off the wall. */
function ladder(b: MeshBuilder, l: campaign.TraversalLadder | campaign.Climb["ladder"], inset: number): void {
  const ox = (l.x - l.faceX) * MM;
  const oz = (l.z - l.faceZ) * MM;
  const len = Math.hypot(ox, oz) || 1;
  const nx = ox / len;
  const nz = oz / len;
  // Along the wall.
  const tx = -nz;
  const tz = nx;
  const half = l.halfWidth * MM;
  const off = 0.12 - inset;
  const fx = l.faceX * MM + nx * off;
  const fz = l.faceZ * MM + nz * off;
  const y0 = l.bottom * MM;
  const y1 = l.top * MM + 0.9;
  for (const side of [-1, 1]) {
    const a = new Vector3(fx + tx * half * side, y0, fz + tz * half * side);
    beam(b, a, new Vector3(a.x, y1, a.z), 0.07, PAINT.steel);
  }
  for (let y = y0 + 0.3; y < y1 - 0.5; y += 0.35) beam(b, new Vector3(fx - tx * half, y, fz - tz * half), new Vector3(fx + tx * half, y, fz + tz * half), 0.045, PAINT.steel);
}

export function buildGreybox(ch: Chapter): Greybox {
  const out = { matte: new MeshBuilder(), metal: new MeshBuilder(), glow: new MeshBuilder() };
  for (const s of ch.structures) {
    const frame = frameAt(s.x * MM, s.y * MM, s.z * MM, (s.facing * Math.PI) / 2);
    if (s.kind === "block") block(s, frame, out);
    else if (!modelIdFor({ kind: s.kind, variant: s.variant })) procedural(s, frame, out);
  }
  for (const p of ch.piers) {
    const a = new Vector3(p.a.x * MM, p.a.y * MM, p.a.z * MM);
    const c = new Vector3(p.b.x * MM, p.b.y * MM, p.b.z * MM);
    const dir = c.clone().sub(a);
    const len = dir.length();
    const yaw = Math.atan2(dir.x, dir.z);
    const frame = frameAt(a.x, a.y, a.z, yaw);
    const w = (p.halfWidth * MM) * 2;
    boxIn(out.matte, frame, 0, -0.14, len / 2, w, 0.28, len + 0.4, PAINT.wood);
    for (let z = 0.4; z <= len; z += 3.5) {
      for (const x of [-w / 2 + 0.15, w / 2 - 0.15]) columnIn(out.matte, frame, x, z, -4.5, -0.1, 0.16, 0.16, 6, PAINT.woodDark);
    }
  }
  const kindOf = new Map(ch.structures.map((s, i) => [i, s.kind]));
  for (const climb of ch.climbs) {
    const kind = kindOf.get(climb.structureIndex);
    ladder(out.metal, climb.ladder, kind && kind !== "block" ? ladderWallInset(kind) : 0);
  }
  traversalArt(ch, out);
  return { matte: out.matte.build(), metal: out.metal.build(), glow: out.glow.build() };
}

/* ------------------------------------------------------------------ traversal */

const WORLD = new Matrix4();
/** Ledge strips: a brighter yellow than the crane's, so they read as "grab here". */
const LEDGE_YELLOW = "#ffc70e";
/** How far the anchor posts stand past a zipline's ends (m). */
const ZIP_POST_OUT = 0.7;
/** A lift's guide rails rise this far over its top floor (m). */
const LIFT_HEAD = 2.8;

type Out = { matte: MeshBuilder; metal: MeshBuilder; glow: MeshBuilder };

/** A deck: grated steel (with girders under a catwalk), planks on a sea stack, or a rock shelf. */
function deckArt(out: Out, d: campaign.TraversalDeck): void {
  if (undercroftDeck(out, d, (b, x, y, z, w, h, dd, paint) => boxIn(b, WORLD, x, y, z, w, h, dd, paint))) return;
  const y = d.y * MM;
  if (d.area.shape === "cylinder") {
    const r = d.area.radius * MM;
    columnIn(out.metal, WORLD, d.area.x * MM, d.area.z * MM, y - 0.2, y, r, r, 24, PAINT.grating);
    columnIn(out.metal, WORLD, d.area.x * MM, d.area.z * MM, y - 0.45, y - 0.2, r * 0.7, r * 0.96, 24, PAINT.steelDark);
    return;
  }
  const a = d.area;
  const w = (a.maxX - a.minX) * MM;
  const dd = (a.maxZ - a.minZ) * MM;
  const cx = ((a.minX + a.maxX) / 2) * MM;
  const cz = ((a.minZ + a.maxZ) / 2) * MM;
  if (d.id.endsWith("-shelf")) {
    // A slab of the cliff's rock, thick, its underside a little narrower.
    boxIn(out.matte, WORLD, cx, y - 0.7, cz, w, 1.4, dd, (p) => mixColour(PAINT.rockDark, PAINT.rockTop, (p.y - (y - 1.4)) / 1.4));
    return;
  }
  if (d.id.startsWith("sea-stack")) {
    boxIn(out.matte, WORLD, cx, y - 0.12, cz, w, 0.24, dd, PAINT.plank);
    for (let x = -w / 2 + 0.6; x < w / 2; x += 1.2) boxIn(out.matte, WORLD, cx + x, y - 0.005, cz, 0.06, 0.02, dd - 0.1, PAINT.woodDark);
    return;
  }
  boxIn(out.metal, WORLD, cx, y - 0.09, cz, w, 0.18, dd, PAINT.grating);
  // A frame round the grating, and girders under a long run.
  boxIn(out.metal, WORLD, cx, y - 0.14, cz, w + 0.08, 0.12, dd + 0.08, PAINT.steelDark);
  if (Math.max(w, dd) > 6) {
    const along = w > dd;
    for (const side of [-1, 1]) {
      const ox = along ? 0 : (side * (w - 0.2)) / 2;
      const oz = along ? (side * (dd - 0.2)) / 2 : 0;
      boxIn(out.metal, WORLD, cx + ox, y - 0.45, cz + oz, along ? w : 0.18, 0.5, along ? 0.18 : dd, PAINT.steel);
    }
  }
}

/** A ledge's yellow strip along its edge, a hair proud of the face. */
function ledgeArt(out: Out, l: campaign.TraversalLedge): void {
  const y = l.y * MM;
  const len = l.length * MM;
  const cx = ((l.ax + l.bx) / 2) * MM + l.nx * 0.04;
  const cz = ((l.az + l.bz) / 2) * MM + l.nz * 0.04;
  const alongX = l.tx !== 0;
  boxIn(out.matte, WORLD, cx, y - 0.07, cz, alongX ? len : 0.14, 0.14, alongX ? 0.14 : len, LEDGE_YELLOW);
}

const cableAt = { x: 0, y: 0, z: 0 };

/** A zipline: its sagging cable between two anchor posts standing just past its ends. */
function ziplineArt(out: Out, z: campaign.TraversalZipline, rules: Readonly<campaign.TraversalRules>): void {
  const L = z.length;
  const out0 = -ZIP_POST_OUT * 1000;
  const out1 = L + ZIP_POST_OUT * 1000;
  const segments = Math.max(12, Math.round((L * MM) / 4));
  let prev = new Vector3(...point(z, out0, rules));
  for (let k = 1; k <= segments + 2; k += 1) {
    // The two short level runs out to the posts, then the curve between the ends.
    const s = k === 1 ? 0 : k === segments + 2 ? out1 : (L * (k - 1)) / segments;
    const next = new Vector3(...point(z, s, rules));
    beam(out.metal, prev, next, 0.045, PAINT.steelDark);
    prev = next;
  }
  for (const [s, floor] of [
    [out0, z.a.y],
    [out1, z.b.y],
  ] as const) {
    const [x, y, zz] = point(z, s, rules);
    const base = floor * MM;
    columnIn(out.metal, WORLD, x, zz, base - 0.3, y + 0.35, 0.1, 0.1, 8, PAINT.steel);
    boxIn(out.metal, WORLD, x, y + 0.1, zz, 0.32, 0.18, 0.32, PAINT.steelDark);
    boxIn(out.matte, WORLD, x, base + 0.05, zz, 0.7, 0.1, 0.7, PAINT.concreteDark);
  }
}

function point(z: campaign.TraversalZipline, s: number, rules: Readonly<campaign.TraversalRules>): [number, number, number] {
  cablePoint(z, s, rules, cableAt);
  return [cableAt.x, cableAt.y, cableAt.z];
}

/** A lightning bolt pointing +y, about 1.3 units tall. */
const BOLT: readonly (readonly [number, number])[] = [
  [0.1, 0.66],
  [-0.3, 0.02],
  [-0.04, 0.02],
  [-0.16, -0.66],
  [0.3, 0.06],
  [0.04, 0.06],
  [0.22, 0.66],
];

let boltGeometry: BufferGeometry | null = null;
function bolt(): BufferGeometry {
  if (!boltGeometry) {
    const shape = new Shape(BOLT.map(([x, y]) => new Vector2(x, y)));
    boltGeometry = new ShapeGeometry(shape);
    // Flat on the ground, the bolt's point toward -z.
    boltGeometry.rotateX(-Math.PI / 2);
  }
  return boltGeometry;
}

/** A jump pad: a dark disc with a glowing ice-blue rim and bolt, aimed where it throws you. */
function padArt(out: Out, p: campaign.TraversalPad): void {
  const x = p.x * MM;
  const y = p.y * MM;
  const z = p.z * MM;
  const r = p.radius * MM;
  columnIn(out.matte, WORLD, x, z, y - 0.3, y + 0.06, r + 0.12, r + 0.05, 28, PAINT.steelDark);
  columnIn(out.glow, WORLD, x, z, y + 0.06, y + 0.075, r, r, 28, PAINT.ice);
  columnIn(out.matte, WORLD, x, z, y + 0.075, y + 0.085, r - 0.14, r - 0.14, 28, PAINT.black);
  const dx = p.to.x - p.x;
  const dz = p.to.z - p.z;
  const yaw = Math.atan2(-dx, -dz);
  out.glow.add(bolt(), xf(WORLD, { p: [x, y + 0.095, z], r: [0, yaw, 0], s: [r * 0.95, 1, r * 0.95] }), PAINT.ice);
}

/** A lift's shaft: a plinth at its foot and two guide rails up its far side to a head beam. */
function liftArt(out: Out, lift: campaign.TraversalLift, decks: readonly campaign.TraversalDeck[]): void {
  if (lift.area.shape !== "box") return;
  const a = lift.area;
  const cx = (a.minX + a.maxX) / 2;
  const cz = (a.minZ + a.maxZ) / 2;
  const hx = ((a.maxX - a.minX) / 2) * MM;
  const hz = ((a.maxZ - a.minZ) / 2) * MM;
  // The landing at the top: the rails go on the far side.
  const { x: toX, z: toZ } = liftLanding(lift, decks);
  const bottom = lift.bottom * MM;
  const top = lift.top * MM;
  const x = cx * MM;
  const z = cz * MM;
  boxIn(out.matte, WORLD, x, bottom - 0.6, z, hx * 2 + 0.5, 0.8, hz * 2 + 0.5, PAINT.concreteDark);
  const fx = x - toX * (hx + 0.12);
  const fz = z - toZ * (hz + 0.12);
  // Across the far side.
  const sx = toX === 0 ? hx - 0.1 : 0;
  const sz = toX === 0 ? 0 : hz - 0.1;
  for (const side of [-1, 1]) boxIn(out.metal, WORLD, fx + sx * side, (bottom - 0.3 + top + LIFT_HEAD) / 2, fz + sz * side, 0.18, top + LIFT_HEAD - bottom + 0.3, 0.18, PAINT.yellow);
  boxIn(out.metal, WORLD, fx, top + LIFT_HEAD, fz, toX === 0 ? hx * 2 : 0.24, 0.3, toX === 0 ? 0.24 : hz * 2, PAINT.yellow);
  boxIn(out.metal, WORLD, fx, top + LIFT_HEAD - 0.35, fz, 0.5, 0.4, 0.5, PAINT.steelDark);
}

/** Everything chapter 1's traversal adds that never moves (see the header). */
function traversalArt(ch: Chapter, out: Out): void {
  const tr = ch.traversal;
  const kindOf = new Map(ch.structures.map((s) => [s.id, s.kind]));
  for (const l of tr.ladders) {
    if (l.climb !== null) continue;
    const kind = l.structure ? kindOf.get(l.structure) : undefined;
    ladder(out.metal, l, kind && kind !== "block" ? ladderWallInset(kind) : 0);
  }
  for (const d of tr.decks) deckArt(out, d);
  for (const l of tr.ledges) ledgeArt(out, l);
  for (const z of tr.ziplines) ziplineArt(out, z, tr.rules);
  for (const p of tr.pads) padArt(out, p);
  for (const lift of tr.lifts) liftArt(out, lift, tr.decks);
}
