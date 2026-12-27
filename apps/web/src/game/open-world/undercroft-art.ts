/**
 * The Undercroft's static art for the greybox (greybox.ts calls in here): natural rock and the
 * secret route's decks, in the traversal kit's own paints.
 *
 *   rock     a "rock" block (game-core structures.ts: the sea cave's two walls, the basalt column,
 *            the step under the shelf, the chamber's back and west walls): a low-poly chunk of the
 *            cliff's rock, flat shaded, its sides bulging out (never in, so the collider is always
 *            covered), its top level (a deck may stand on it), its foot buried, darker low down
 *            with faint strata.
 *   decks    the jetty at the inlet's head (planks on pilings down to the sea floor, a ladder's
 *            rails are the traversal kit's), the chamber's floor (a thick slab of the same rock),
 *            the column's top (nothing: the rock's own top), the loft (the kit's grating).
 *
 * Built once with the rest of the greybox; nothing here moves.
 */
import type { campaign } from "@lofi/game-core";
import { BoxGeometry, Color, type Matrix4, type BufferGeometry } from "three";
import type { MeshBuilder, Paint } from "@/game/scene/builder";
import { hash2 } from "./terrain-surface";

const MM = 0.001;

/** Rock paints (the greybox's: dark at the foot, its top lighter). */
const ROCK_DARK = new Color("#3c3732");
const ROCK_MID = new Color("#5f5850");
const ROCK_TOP = new Color("#7a7064");
const PLANK = "#9a7650";
const PLANK_DARK = "#5e442a";

/** Rock's sides bulge out by up to this (m). */
const BULGE = 0.45;
/** Its foot goes this far under its base (m). */
const BURY = 1.5;

const scratch = new Color();

/**
 * A rock block's geometry in its own frame (its foot's middle at the origin, `w` x `h` x `d` m):
 * a subdivided box whose side vertices are pushed out by a hash of where they are (so the faces'
 * shared corners move together), then flat shaded.
 */
export function rockGeometry(w: number, h: number, d: number, seed: number, bulge = BULGE): BufferGeometry {
  const seg = (len: number) => Math.max(2, Math.min(14, Math.round(len / 1.6)));
  const g = new BoxGeometry(w, h + BURY, d, seg(w), seg(h + BURY), seg(d));
  g.translate(0, (h + BURY) / 2 - BURY, 0);
  const pos = g.getAttribute("position");
  const hx = w / 2;
  const hz = d / 2;
  const eps = 1e-3;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const kx = Math.round(x * 20);
    const ky = Math.round(y * 20);
    const kz = Math.round(z * 20);
    const n = hash2(kx * 7 + ky, kz * 13 - ky, seed);
    const m = hash2(kx - kz, ky * 3 + kx, seed + 17);
    const onTop = y > h - eps;
    // The top's rim tucks in a touch less than the sides bulge (the walking surface stays whole).
    const out = (onTop ? 0.25 : 1) * bulge * (0.2 + 0.8 * n);
    let px = x;
    let pz = z;
    if (Math.abs(Math.abs(x) - hx) < eps) px = x + Math.sign(x) * out;
    if (Math.abs(Math.abs(z) - hz) < eps) pz = z + Math.sign(z) * out;
    // The sides wander up and down a little (not the top, not the buried foot).
    const py = onTop || y < -BURY + eps ? y : y + (m - 0.5) * 0.5;
    pos.setXYZ(i, px, py, pz);
  }
  const flat = g.toNonIndexed();
  g.dispose();
  flat.computeVertexNormals();
  return flat;
}

/** Rock's paint at a world point: dark low down, lighter toward the top, faint strata. */
export function rockPaint(base: number, top: number): (p: { x: number; y: number; z: number }) => Color {
  return (p) => {
    const t = Math.min(1, Math.max(0, (p.y - base) / Math.max(1, top - base)));
    const band = hash2(Math.round(p.y * 1.4), 3, 11) * 0.22 - 0.11;
    scratch.copy(ROCK_DARK).lerp(ROCK_MID, Math.min(1, t * 1.6)).lerp(ROCK_TOP, Math.max(0, t - 0.6) / 0.4);
    return scratch.multiplyScalar(1 + band);
  };
}

/** A "rock" block into the builder (its frame: the structure's foot, turned). */
export function rockBlock(b: MeshBuilder, frame: Matrix4, s: campaign.CampaignStructure): void {
  const w = s.w * MM;
  const h = s.h * MM;
  const d = s.d * MM;
  const g = rockGeometry(w, h, d, Math.abs(Math.round(s.x / 997 + s.z / 991)));
  b.add(g, frame, rockPaint(s.y * MM - BURY, s.y * MM + h));
  g.dispose();
}

/**
 * One of the Undercroft's decks, drawn its own way: true when it was (the caller draws the rest
 * the kit's way). The jetty: planks on pilings; the chamber: a rock slab; the column's top: none.
 */
export function undercroftDeck(out: { matte: MeshBuilder; metal: MeshBuilder }, d: campaign.TraversalDeck, box: (b: MeshBuilder, x: number, y: number, z: number, w: number, h: number, dd: number, paint: Paint) => void): boolean {
  if (!d.id.startsWith("undercroft-") || d.area.shape !== "box") return false;
  const a = d.area;
  const y = d.y * MM;
  const w = (a.maxX - a.minX) * MM;
  const dd = (a.maxZ - a.minZ) * MM;
  const cx = ((a.minX + a.maxX) / 2) * MM;
  const cz = ((a.minZ + a.maxZ) / 2) * MM;
  if (d.id === "undercroft-column-top") return true;
  if (d.id === "undercroft-landing") {
    // A jetty: planks across it on two bearers, pilings down into the water.
    box(out.matte, cx, y - 0.12, cz, w, 0.24, dd, PLANK);
    for (let x = -w / 2 + 0.3; x < w / 2; x += 0.6) box(out.matte, cx + x, y - 0.005, cz, 0.04, 0.02, dd - 0.06, PLANK_DARK);
    for (const z of [-dd / 2 + 0.25, dd / 2 - 0.25]) box(out.matte, cx, y - 0.32, cz + z, w, 0.2, 0.2, PLANK_DARK);
    for (let x = -w / 2 + 0.3; x <= w / 2 - 0.29; x += (w - 0.6) / 3) {
      for (const z of [-dd / 2 + 0.25, dd / 2 - 0.25]) box(out.matte, cx + x, y - 3.4, cz + z, 0.26, 6.2, 0.26, PLANK_DARK);
    }
    return true;
  }
  if (d.id.startsWith("undercroft-chamber")) {
    // The chamber's floor: a thick slab of the cliff's rock (its top the walking surface).
    box(out.matte, cx, y - 1.5, cz, w, 3, dd, rockPaint(y - 3, y + 2));
    return true;
  }
  return false;
}
