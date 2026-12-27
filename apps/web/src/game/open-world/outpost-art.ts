/**
 * The old airstrip by the airstrip-fence outpost (game-core chapters/ch1/outposts.ts): its runway
 * and its broken fence.
 *
 *   runway   a strip of old asphalt (mottled, sun-bleached in patches, cracked) with its markings
 *            worn half away: broken edge lines, centre-line dashes with gaps, the threshold bars at
 *            each end and the aiming blocks, a few skid marks where wheels touched down. No text.
 *   fence    a tall run of "barrier" (2 m or more, long) is a chain-link fence: steel posts every
 *            3 m or so, each on the ground where it stands, with a top rail and a bottom wire;
 *            the mesh between them, a gate leaf left swung open in the first gap and a panel
 *            fallen flat in the next.
 *
 * The runway is a decal on ground that isn't level, so both are laid on the terrain (`ground`)
 * and drawn by the objects (open-objects.ts: static pieces of its solid batch, the chain-link its
 * own alpha-tested draw); the greybox leaves them out. Built once; nothing here moves.
 */
import type { campaign } from "@lofi/game-core";
import { Color, Matrix4, PlaneGeometry, Quaternion, Vector3, type BufferGeometry } from "three";
import { MeshBuilder, box, frameAt, xf } from "@/game/scene/builder";
import { hash2 } from "./terrain-surface";

const MM = 0.001;

const ASPHALT = new Color("#4a4946");
const ASPHALT_PALE = new Color("#67645e");
const ASPHALT_DARK = new Color("#3a3937");
const PAINT_WORN = new Color("#a19d93");
const SKID = new Color("#2e2d2b");
const STEEL = "#7d8389";
const STEEL_DARK = "#4c5156";

const scratch = new Color();

/* ------------------------------------------------------------------ the runway */

/** Old asphalt's colour at a world point: mottled by the metre, sun-bleached in broad patches. */
function asphaltAt(x: number, z: number): Color {
  const fine = hash2(Math.round(x * 1.3), Math.round(z * 1.3), 41);
  const broad = hash2(Math.round(x / 7), Math.round(z / 7), 43);
  scratch.copy(ASPHALT).lerp(fine < 0.5 ? ASPHALT_DARK : ASPHALT_PALE, Math.abs(fine - 0.5) * 1.4);
  if (broad > 0.55) scratch.lerp(ASPHALT_PALE, (broad - 0.55) * 1.6);
  return scratch;
}

/**
 * A runway decal in its frame (the structure's foot; its length along local z): the strip, its
 * worn markings and skid marks, its cracks.
 */
function runwayArt(b: MeshBuilder, frame: Matrix4, s: campaign.CampaignStructure): void {
  const odd = s.facing % 2 === 1;
  const W = (odd ? s.d : s.w) * MM;
  const L = (odd ? s.w : s.d) * MM;
  const top = s.h * MM;
  const seed = Math.round(s.x / 1000) * 31 + Math.round(s.z / 1000);
  const rand = (i: number, j: number) => hash2(i + seed, j * 7 + seed, 53);
  // The strip's edges: a low skirt in metre pieces (so each follows the ground once draped; one
  // slab under it all would cut through the sheet where the ground curves).
  const edge = ASPHALT_DARK.getStyle();
  for (let z = -L / 2; z < L / 2 - 1e-6; z += 1) for (const side of [-1, 1]) b.add(box(), xf(frame, { p: [side * (W / 2 - 0.04), top - 0.12, z + 0.5], s: [0.08, 0.26, 1.02] }), edge);
  for (let x = -W / 2; x < W / 2 - 1e-6; x += 1) for (const end of [-1, 1]) b.add(box(), xf(frame, { p: [x + 0.5, top - 0.12, end * (L / 2 - 0.04)], s: [1.02, 0.26, 0.08] }), edge);
  const sheet = new PlaneGeometry(W, L, Math.max(2, Math.round(W)), Math.max(2, Math.round(L)));
  sheet.rotateX(-Math.PI / 2);
  b.add(sheet, xf(frame, { p: [0, top + 0.004, 0] }), (p) => asphaltAt(p.x, p.z));
  sheet.dispose();
  // Over the sheet by more than a long mark's flat top can sag under it once draped.
  const y = top + 0.035;
  const mark = (x: number, z: number, w: number, l: number, fade: number, colour = PAINT_WORN, turn = 0) => {
    // Worn paint: the asphalt showing through by `fade`.
    const c = asphaltAt(0, z).clone().lerp(colour, fade);
    b.add(box(), xf(frame, { p: [x, y, z], r: [0, turn, 0], s: [w, 0.012, l] }), c.getStyle());
  };
  // Edge lines, in pieces, some worn away.
  for (const side of [-1, 1]) {
    for (let z = -L / 2 + 1; z < L / 2 - 1; z += 4) {
      const k = rand(Math.round(z), side + 3);
      if (k < 0.18) continue;
      const len = 2.2 + 1.7 * rand(Math.round(z) + 9, side);
      mark(side * (W / 2 - 0.55), z + len / 2, 0.22, len, 0.35 + 0.3 * k);
    }
  }
  // The centre line: dashes, a few gone.
  for (let z = -L / 2 + 10; z < L / 2 - 10; z += 7) {
    const k = rand(Math.round(z) + 40, 1);
    if (k < 0.22) continue;
    mark(0, z + 1.8, 0.3, 3.6 - 1.2 * (1 - k), 0.3 + 0.35 * k);
  }
  // Threshold bars at each end, each in worn pieces.
  for (const end of [-1, 1]) {
    for (let i = 0; i < 6; i += 1) {
      const x = -W / 2 + 1.5 + i * ((W - 3) / 5);
      for (let p = 0; p < 3; p += 1) {
        const k = rand(i * 3 + p, end + 7);
        if (k < 0.2) continue;
        mark(x, end * (L / 2 - 2.2 - p * 1.25), 0.5, 1.1 * (0.6 + 0.4 * k), 0.4 + 0.35 * k);
      }
    }
    // The aiming blocks, fainter.
    for (const side of [-1, 1]) mark(side * 2.4, end * (L / 2 - 13), 0.8, 5, 0.25 + 0.1 * rand(side, end));
    // Skid marks where wheels came down: dark streaks, a little askew.
    for (let k = 0; k < 4; k += 1) {
      const r = rand(k + 20, end);
      const len = 5 + 6 * r;
      mark((k % 2 === 0 ? -1 : 1) * (1.2 + 0.5 * r), end * (L / 2 - 17 - 4 * k - len / 2), 0.28, len, 0.55, SKID, (r - 0.5) * 0.06);
    }
  }
  // Cracks: dark jagged lines across, short pieces each turned a little.
  for (let c = 0; c < Math.round(L / 9); c += 1) {
    let x = -W / 2 + 0.4 + rand(c, 61) * (W * 0.4);
    let z = -L / 2 + 4 + rand(c, 67) * (L - 8);
    const heading = (rand(c, 71) - 0.5) * 1.2;
    const pieces = 3 + Math.floor(rand(c, 73) * 5);
    for (let k = 0; k < pieces; k += 1) {
      const a = heading + (rand(c * 11 + k, 79) - 0.5) * 1.1;
      const len = 0.5 + 0.6 * rand(c + k, 83);
      const dx = Math.cos(a) * len;
      const dz = Math.sin(a) * len;
      mark(x + dx / 2, z + dz / 2, len, 0.05, 0.75, ASPHALT_DARK, -a);
      x += dx;
      z += dz;
      if (Math.abs(x) > W / 2 - 0.3) break;
    }
  }
}

/** The runway draped over the ground under it (its local art laid on the terrain, a hair above it): world-space geometry for the objects' solid batch. */
export function drapedRunway(s: campaign.CampaignStructure, ground: (x: number, z: number) => number): BufferGeometry {
  const b = new MeshBuilder();
  const base = s.y * MM;
  runwayArt(b, frameAt(s.x * MM, base, s.z * MM, (s.facing * Math.PI) / 2), s);
  const g = b.build();
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i += 1) pos.setY(i, pos.getY(i) - base + ground(pos.getX(i), pos.getZ(i)) + 0.03);
  g.computeBoundingSphere();
  return g;
}

/* ------------------------------------------------------------------ the fence */

/** A barrier this tall (mm) and this long or longer is a chain-link fence. */
const FENCE_MIN_H = 2000;
const FENCE_MIN_LEN = 8000;
/** Posts about this far apart (m). */
const POST_SPACING = 3;
/** Two runs this near end to end (m) leave a gap between them (a gate, a fallen panel). */
const GAP_MIN = 2;
const GAP_MAX = 8;

export function isFence(s: Pick<campaign.CampaignStructure, "kind" | "block" | "w" | "d" | "h">): boolean {
  return s.kind === "block" && s.block === "barrier" && s.h >= FENCE_MIN_H && Math.max(s.w, s.d) >= FENCE_MIN_LEN;
}

export interface FencePost {
  x: number;
  z: number;
  /** The ground at its foot (m). */
  y: number;
}

export interface FenceRun {
  /** Its posts in order along it (m), on the ground where each stands, and how tall it is. */
  posts: FencePost[];
  h: number;
}

export interface FenceGap {
  /** The gap's ends (m) on the line: the gate's hinge at `a`, the panel's foot along it; the ground at `a`. */
  ax: number;
  az: number;
  bx: number;
  bz: number;
  y: number;
  h: number;
  /** A gate left swung open, or a panel fallen flat. */
  kind: "gate" | "fallen";
}

export interface FenceLayout {
  runs: FenceRun[];
  gaps: FenceGap[];
}

/** The posts along a run (m from its start), the ends included. */
function fencePosts(length: number): number[] {
  const n = Math.max(1, Math.round(length / POST_SPACING));
  return Array.from({ length: n + 1 }, (_, k) => (length * k) / n);
}

/**
 * The fences (each tall barrier's run, its posts on the ground where they stand: `ground` m at a
 * point, the structure's own foot without it) and the gaps between runs end to end: the first a
 * gate left open, the next a panel fallen flat, and so on.
 */
export function fenceLayout(structures: readonly campaign.CampaignStructure[], ground?: (x: number, z: number) => number): FenceLayout {
  const ends = structures.filter(isFence).map((s) => {
    const alongZ = s.facing % 2 === 1 ? s.w > s.d : s.d >= s.w;
    const half = (Math.max(s.w, s.d) * MM) / 2;
    const x = s.x * MM;
    const z = s.z * MM;
    const [ax, az, bx, bz] = alongZ ? [x, z - half, x, z + half] : [x - half, z, x + half, z];
    return { ax, az, bx, bz, y: s.y * MM, h: s.h * MM };
  });
  const at = (x: number, z: number, y: number) => (ground ? ground(x, z) : y);
  const runs: FenceRun[] = ends.map((r) => {
    const len = Math.hypot(r.bx - r.ax, r.bz - r.az);
    const posts = fencePosts(len).map((t) => {
      const x = r.ax + ((r.bx - r.ax) * t) / len;
      const z = r.az + ((r.bz - r.az) * t) / len;
      return { x, z, y: at(x, z, r.y) };
    });
    return { posts, h: r.h };
  });
  const gaps: FenceGap[] = [];
  const used = new Set<number>();
  ends.forEach((r, i) => {
    const len = Math.hypot(r.bx - r.ax, r.bz - r.az);
    const ux = (r.bx - r.ax) / len;
    const uz = (r.bz - r.az) / len;
    ends.forEach((o, j) => {
      if (i === j || used.has(j)) return;
      // o starts where r ends (on the same line, a short way on).
      const gx = o.ax - r.bx;
      const gz = o.az - r.bz;
      const along = Math.hypot(gx, gz);
      if (along < GAP_MIN || along > GAP_MAX || Math.abs(gx * uz - gz * ux) > 0.2 || gx * ux + gz * uz <= 0) return;
      used.add(j);
      gaps.push({ ax: r.bx, az: r.bz, bx: o.ax, bz: o.az, y: at(r.bx, r.bz, r.y), h: Math.min(r.h, o.h), kind: gaps.length % 2 === 0 ? "gate" : "fallen" });
    });
  });
  return { runs, gaps };
}

/** The fences' posts, top rails and bottom wires (world space), each post on its own ground. */
export function fenceFrameGeometry(layout: FenceLayout): BufferGeometry {
  const b = new MeshBuilder();
  for (const r of layout.runs) {
    r.posts.forEach((p, k) => {
      b.add(box(), xf(IDENTITY, { p: [p.x, p.y + (r.h - 0.3) / 2, p.z], s: [0.09, r.h + 0.3, 0.09] }), STEEL_DARK);
      if (k === 0 || k === r.posts.length - 1) b.add(box(), xf(IDENTITY, { p: [p.x, p.y + 0.05, p.z], s: [0.4, 0.2, 0.4] }), "#8f897d");
      const q = r.posts[k + 1];
      if (!q) return;
      beamBetween(b, p.x, p.y + r.h - 0.04, p.z, q.x, q.y + r.h - 0.04, q.z, 0.06, STEEL);
      beamBetween(b, p.x, p.y + 0.12, p.z, q.x, q.y + 0.12, q.z, 0.025, STEEL_DARK);
    });
  }
  return b.build();
}

const IDENTITY = new Matrix4();
const BEAM_A = new Vector3();
const BEAM_B = new Vector3();
const BEAM_Q = new Quaternion();

function beamBetween(b: MeshBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, thick: number, paint: string): void {
  BEAM_A.set(ax, ay, az);
  BEAM_B.set(bx, by, bz).sub(BEAM_A);
  const len = BEAM_B.length();
  BEAM_Q.setFromUnitVectors(UP, BEAM_B.normalize());
  b.add(box(), new Matrix4().compose(BEAM_A.addScaledVector(BEAM_B, len / 2), BEAM_Q, new Vector3(thick, len, thick)), paint);
}

/** A frame of tubes `w` wide and `h` tall in the builder, from (0,0,0) along local +x, standing in local y (a gate leaf, a fallen panel). */
export function panelFrame(b: MeshBuilder, frame: Matrix4, w: number, h: number): void {
  const tube = (x: number, y: number, sx: number, sy: number) => b.add(box(), xf(frame, { p: [x, y, 0], s: [sx, sy, 0.06] }), STEEL);
  tube(0.03, h / 2, 0.06, h);
  tube(w - 0.03, h / 2, 0.06, h);
  tube(w / 2, h - 0.03, w, 0.06);
  tube(w / 2, 0.08, w, 0.06);
  // A diagonal brace.
  const len = Math.hypot(w - 0.1, h - 0.2);
  b.add(box(), xf(frame, { p: [w / 2, h / 2, 0], r: [0, 0, Math.atan2(h - 0.2, w - 0.1)], s: [len, 0.045, 0.045] }), STEEL_DARK);
}

/** Where a gap's leaf or panel lies (a matrix whose local +x runs along it from its hinge, local y up its height). */
export function gapFrame(g: FenceGap, out: Matrix4): Matrix4 {
  const dx = g.bx - g.ax;
  const dz = g.bz - g.az;
  const along = Math.atan2(-dz, dx);
  if (g.kind === "gate") {
    // Swung open 110 degrees on its hinge, to the right of the line.
    QUAT.setFromAxisAngle(UP, along - (110 * Math.PI) / 180);
    return out.compose(AT.set(g.ax, g.y, g.az), QUAT, ONE);
  }
  // Fallen flat (face up) across the gap, a little askew, a hand off the ground on its own frame.
  QUAT.setFromAxisAngle(UP, along + 0.12).multiply(TILT.setFromAxisAngle(X, -Math.PI / 2 + 0.05));
  return out.compose(AT.set(g.ax + dx * 0.05, g.y + 0.06, g.az + dz * 0.05), QUAT, ONE);
}

const QUAT = new Quaternion();
const TILT = new Quaternion();
const AT = new Vector3();
const ONE = new Vector3(1, 1, 1);
const UP = new Vector3(0, 1, 0);
const X = new Vector3(1, 0, 0);
