/**
 * Chapter 1, "The Silent Beacon": traversal. What you climb, hang from, ride and bounce off,
 * placed on the landmarks (campaign/traversal.ts resolves it; sim.ts runs it):
 *
 *   Signal Hill   the relay mast: a lift to its first ring (12 m up), a ladder to the second
 *                 (24 m), a ladder to its top; yellow edges round the rings; three ziplines from
 *                 the second ring (down to the Pump Station, the Crew Quarters, West Bay); a pad
 *                 onto the lookout.
 *   Pump Station  a catwalk over the tank tops with a lift, a ladder and yellow edges; a pad onto
 *                 it; a zipline from it toward the Crew Quarters.
 *   Container Yd  the crane: a lift and a ladder to its cab deck, a zipline from it to Crash
 *                 Beach; yellow edges on the low container stacks; pads onto the high ones.
 *   Launch Plaza  the gantry's lift to its top (62 m); yellow edges on the Blast Gate walls, a pad
 *                 onto the east wall and a zipline from it; a pad out of the Rocket Dock.
 *   Lighthouse    a ladder to its top, a zipline from it to the tallest sea stack, a zipline on to
 *                 the next stack (each with a ladder up from its islet); a pad onto the keeper's roof.
 *   North cliffs  rock shelves out over the drop (by the Sea Caves, and east of the plaza) with
 *                 yellow edges.
 *   The rest      pads onto a hangar roof (Motor Pool), a house roof (Crew Quarters), along the
 *                 sand (Thaw Cove).
 *   Undercroft    (undercroft.ts) a short zipline from the sea cave onto a basalt column, a ladder
 *                 out of the water onto the jetty, the step's ledge, the lift up to the chamber,
 *                 a ladder to its loft; their decks.
 *
 * Authored from the placed structures (so a structure that moves takes its traversal with it),
 * in metres, x east and -z north.
 */
import { type Area, boxArea, circleArea, rectArea } from "../../../open-world/colliders";
import type { CampaignStructure, Facing } from "../../structures";
import type { DeckDef, LadderDef, LedgeDef, LiftDef, PadDef, TraversalDefs, ZiplineDef } from "../../traversal";
import { undercroftTraversal } from "./undercroft";

const m = (metres: number): number => Math.round(metres * 1000);

/** What the traversal is placed on: the chapter's placed structures (and the terrain, for the Undercroft's zipline). */
export interface Ch1TraversalContext {
  structures: readonly CampaignStructure[];
  heightAt: (x: number, z: number) => number;
}

function find(ctx: Ch1TraversalContext, id: string): CampaignStructure {
  const s = ctx.structures.find((x) => x.id === id);
  if (!s) throw new Error(`chapter 1 traversal: no structure ${id}`);
  return s;
}

/** A structure's top (mm). */
const topOf = (s: CampaignStructure): number => s.y + s.h;

/** A box from metres. */
const rect = (minX: number, maxX: number, minZ: number, maxZ: number): Area => rectArea(m(minX), m(maxX), m(minZ), m(maxZ));

/**
 * A deck round a square column (x, z, half-width `post` m): four strips out to `half` m, keeping a
 * body's radius and a margin (0.4 m) off the column.
 */
function ring(id: string, x: number, z: number, post: number, half: number, y: number): DeckDef[] {
  const k = post + 0.4;
  return [
    { id: `${id}-n`, area: rect(x - half, x + half, z - half, z - k), y },
    { id: `${id}-s`, area: rect(x - half, x + half, z + k, z + half), y },
    { id: `${id}-w`, area: rect(x - half, x - k, z - k, z + k), y },
    { id: `${id}-e`, area: rect(x + k, x + half, z - k, z + k), y },
  ];
}

/** A ledge along x (from x0 to x1 at z) or along z (from z0 to z1 at x), its face looking `facing`. */
function edgeX(id: string, x0: number, x1: number, z: number, y: number, facing: Facing): LedgeDef {
  return { id, a: { x: m(x0), z: m(z) }, b: { x: m(x1), z: m(z) }, y, facing };
}

function edgeZ(id: string, x: number, z0: number, z1: number, y: number, facing: Facing): LedgeDef {
  return { id, a: { x: m(x), z: m(z0) }, b: { x: m(x), z: m(z1) }, y, facing };
}

function ladder(id: string, structure: string | null, facing: Facing, faceX: number, faceZ: number, top: number, topX: number, topZ: number, bottom?: number): LadderDef {
  const def: LadderDef = { id, structure, facing, faceX: m(faceX), faceZ: m(faceZ), top, topX: m(topX), topZ: m(topZ) };
  if (bottom !== undefined) def.bottom = bottom;
  return def;
}

function zip(id: string, fx: number, fz: number, fy: number, tx: number, tz: number, sag: number, ty?: number): ZiplineDef {
  const def: ZiplineDef = { id, from: { x: m(fx), y: fy, z: m(fz) }, to: { x: m(tx), z: m(tz) }, sag: m(sag) };
  if (ty !== undefined) def.to.y = ty;
  return def;
}

function pad(id: string, x: number, z: number, tx: number, tz: number, apex: number, ty?: number): PadDef {
  const def: PadDef = { id, x: m(x), z: m(z), to: { x: m(tx), z: m(tz) }, apex: m(apex) };
  if (ty !== undefined) def.to.y = ty;
  return def;
}

function lift(id: string, area: Area, top: number, auto: boolean, speed?: number): LiftDef {
  const def: LiftDef = { id, area, top, auto };
  if (speed !== undefined) def.speed = m(speed);
  return def;
}

/** Chapter 1's traversal on its placed structures (the Undercroft's after the rest of each kind). */
export function ch1TraversalDefs(ctx: Ch1TraversalContext): TraversalDefs {
  const decks: DeckDef[] = [];
  const ladders: LadderDef[] = [];
  const ledges: LedgeDef[] = [];
  const ziplines: ZiplineDef[] = [];
  const pads: PadDef[] = [];
  const lifts: LiftDef[] = [];

  /* ---------------------------------------------------------------- Signal Hill: the relay mast */
  const mast = find(ctx, "signal-hill:relay-mast-1");
  const mx = mast.x / 1000;
  const mz = mast.z / 1000;
  const ringA = mast.y + m(12);
  const ringB = mast.y + m(24);
  const mastTop = topOf(mast);
  const post = mast.w / 2000;
  decks.push(...ring("mast-ring-1", mx, mz, post, 5, ringA), ...ring("mast-ring-2", mx, mz, post, 5, ringB));
  decks.push({ id: "mast-top", area: boxArea(mast.x, mast.z, mast.w - m(0.6), mast.d - m(0.6)), y: mastTop });
  // The lift runs up the south side to the first ring; ladders up the north face to the second
  // and up the west face to the top.
  lifts.push(lift("lift-relay-mast", rect(mx - 1.5, mx + 1.5, mz + 5, mz + 8), ringA, false));
  ladders.push(ladder("ladder-mast-ring-2", mast.id, 2, mx, mz - post, ringB, mx, mz - post - 0.47, ringA));
  ladders.push(ladder("ladder-mast-top", mast.id, 3, mx - post, mz, mastTop, mx - post + 0.6, mz, ringB));
  ledges.push(
    edgeZ("ledge-mast-ring-1-w", mx - 5, mz - 4.6, mz + 4.6, ringA, 3),
    edgeZ("ledge-mast-ring-1-e", mx + 5, mz - 4.6, mz + 4.6, ringA, 1),
    edgeX("ledge-mast-ring-2-n", mx - 4.6, mx + 4.6, mz - 5, ringB, 2),
    edgeX("ledge-mast-ring-2-s", mx - 4.6, mx + 4.6, mz + 5, ringB, 0),
  );
  ziplines.push(
    zip("zip-signal-pump", mx + 3.8, mz - 4.2, ringB, -150, -168, 3),
    zip("zip-signal-crew", mx + 3.8, mz + 1, ringB, -4, -25, 4),
    zip("zip-signal-westbay", mx - 3.5, mz + 3.5, ringB, -315, 107, 1),
  );
  const lookout = find(ctx, "signal-hill:lookout-1");
  pads.push(pad("pad-signal-lookout", lookout.x / 1000 - 10, lookout.z / 1000, lookout.x / 1000, lookout.z / 1000, 5, lookout.y + m(3.4)));

  /* ---------------------------------------------------------------- Pump Station: the catwalk */
  const tankS = find(ctx, "pump-station:tank-1");
  const tankN = find(ctx, "pump-station:tank-2");
  const catwalkY = topOf(tankS);
  const cx = tankS.x / 1000;
  decks.push({ id: "pump-catwalk", area: rect(cx - 1, cx + 1, tankS.z / 1000 + 3.5, tankN.z / 1000 - 3.5), y: catwalkY });
  lifts.push(lift("lift-pump-catwalk", rect(cx + 1, cx + 4, -195, -192), catwalkY, true));
  ladders.push(ladder("ladder-pump-catwalk", null, 3, cx - 1, -206, catwalkY, cx - 0.4, -206));
  ledges.push(edgeZ("ledge-pump-catwalk-w", cx - 1, -219, -186, catwalkY, 3), edgeZ("ledge-pump-catwalk-e", cx + 1, -219, -197, catwalkY, 1));
  pads.push(pad("pad-pump-catwalk", cx - 11, -196, cx, -197, 10.5, catwalkY));
  ziplines.push(zip("zip-pump-crew", cx, -190, catwalkY, -45, -115, 1));

  /* ---------------------------------------------------------------- Container Yard: the crane, the stacks */
  const crane = find(ctx, "container-yard:crane-1");
  const kx = crane.x / 1000;
  const kz = crane.z / 1000;
  const cab = topOf(crane);
  const kh = crane.w / 2000;
  decks.push({ id: "crane-cab-deck", area: rect(kx - kh - 0.4, kx + kh, kz - kh, kz + kh), y: cab });
  lifts.push(lift("lift-crane", rect(kx - kh - 3.4, kx - kh - 0.4, kz - 1.5, kz + 1.5), cab, false));
  ladders.push(ladder("ladder-crane", crane.id, 0, kx, kz + kh, cab, kx, kz + kh - 0.6));
  ziplines.push(zip("zip-crane-beach", kx + kh - 0.5, kz + 0.5, cab, 262, 328, 4));
  const stack = (x: number, z: number): CampaignStructure => containerAt(ctx, x, z);
  for (const [id, x, z, facing] of [
    ["ledge-containers-1", 10, 183, 0],
    ["ledge-containers-2", 78, 183, 0],
    ["ledge-containers-3", 42, 205, 0],
    ["ledge-containers-4", 94, 194, 2],
  ] as const) {
    const s = stack(x, z);
    const hw = s.w / 2000 - 0.4;
    const ez = facing === 0 ? z + s.d / 2000 : z - s.d / 2000;
    ledges.push(edgeX(id, x - hw, x + hw, ez, topOf(s), facing));
  }
  pads.push(pad("pad-containers-1", 54, 194, 44.5, 194, 6.5, topOf(stack(42, 194))));
  pads.push(pad("pad-containers-2", 66, 227, 75.5, 227, 9, topOf(stack(78, 227))));

  /* ---------------------------------------------------------------- Launch Plaza: the gantry, the Blast Gate, the dock */
  const gantry = find(ctx, "launch-plaza:gantry-1");
  const gx = gantry.x / 1000;
  const gz = gantry.z / 1000;
  const gh = gantry.w / 2000;
  const gTop = topOf(gantry);
  // The car runs up the gantry's south face; at the top a landing bridges it to the gantry's deck.
  lifts.push(lift("lift-gantry", rect(gx - 1.5, gx + 1.5, gz + gh + 0.4, gz + gh + 3.4), gTop, true, 6));
  decks.push({ id: "gantry-landing", area: rect(gx - 1.5, gx + 1.5, gz + gh - 0.1, gz + gh + 0.4), y: gTop });
  for (const [id, wall] of [
    ["blast-gate-w", "launch-plaza:wall-1"],
    ["blast-gate-e", "launch-plaza:wall-2"],
  ] as const) {
    const s = find(ctx, wall);
    const x0 = (s.x - s.w / 2) / 1000 + 0.4;
    const x1 = (s.x + s.w / 2) / 1000 - 0.4;
    const z = s.z / 1000;
    const hd = s.d / 2000;
    ledges.push(edgeX(`ledge-${id}-n`, x0, x1, z - hd, topOf(s), 2), edgeX(`ledge-${id}-s`, x0, x1, z + hd, topOf(s), 0));
  }
  const gateE = find(ctx, "launch-plaza:wall-2");
  pads.push(pad("pad-blast-gate", 40, gateE.z / 1000 - 10, 40, gateE.z / 1000, 5.5, topOf(gateE)));
  ziplines.push(zip("zip-blast-gate", 46, gateE.z / 1000, topOf(gateE), 72, -150, 1.5));
  pads.push(pad("pad-rocket-dock", -8, -343, -8, -353, 5.5));

  /* ---------------------------------------------------------------- Lighthouse and the sea stacks */
  const light = find(ctx, "lighthouse:lighthouse-1");
  const lx = light.x / 1000;
  const lz = light.z / 1000;
  const lTop = topOf(light);
  const lr = light.w / 2000;
  decks.push({ id: "lighthouse-top", area: circleArea(light.x, light.z, light.w / 2 - m(0.5)), y: lTop });
  ladders.push(ladder("ladder-lighthouse", light.id, 0, lx, lz + lr, lTop, lx, lz + lr - 0.6));
  const seaTall = find(ctx, "wild:sea-stack-3");
  const seaNext = find(ctx, "wild:sea-stack-1");
  for (const s of [seaTall, seaNext]) decks.push({ id: `${s.id.replace("wild:", "")}-top`, area: boxArea(s.x, s.z, s.w - m(0.6), s.d - m(0.6)), y: topOf(s) });
  const t3 = { x: seaTall.x / 1000, z: seaTall.z / 1000, h: seaTall.w / 2000 };
  const t1 = { x: seaNext.x / 1000, z: seaNext.z / 1000, h: seaNext.w / 2000 };
  ladders.push(ladder("ladder-sea-stack-3", seaTall.id, 0, t3.x, t3.z + t3.h, topOf(seaTall), t3.x, t3.z + t3.h - 0.6));
  ladders.push(ladder("ladder-sea-stack-1", seaNext.id, 3, t1.x - t1.h, t1.z, topOf(seaNext), t1.x - t1.h + 0.6, t1.z));
  ziplines.push(zip("zip-lighthouse-stack", lx + 1, lz - 2.7, lTop, t3.x + 0.5, t3.z + 1.5, 2, topOf(seaTall)));
  ziplines.push(zip("zip-sea-stacks", t3.x + t3.h - 1, t3.z + t3.h - 1, topOf(seaTall), t1.x - t1.h + 1.5, t1.z - 1.5, 0.6, topOf(seaNext)));
  const keeper = find(ctx, "lighthouse:house-1");
  pads.push(pad("pad-lighthouse-roof", keeper.x / 1000 + 10, keeper.z / 1000, keeper.x / 1000 + 0.5, keeper.z / 1000, 8, topOf(keeper)));

  /* ---------------------------------------------------------------- the north cliffs: rock shelves out over the drop */
  // Each shelf starts on the cliff top (level with it) and juts out past the lip to where the
  // cliff has fallen away under a hanging body.
  for (const [id, x0, x1, zIn, zEdge, y] of [
    ["sea-caves", -314, -304, -356, -362.05, 31.4],
    ["north-cliffs", 124, 132, -354, -359.3, 26],
  ] as const) {
    decks.push({ id: `${id}-shelf`, area: rect(x0, x1, zEdge, zIn), y: m(y) });
    ledges.push(edgeX(`ledge-${id}`, x0 + 0.4, x1 - 0.4, zEdge, m(y), 2));
  }

  /* ---------------------------------------------------------------- pads elsewhere */
  const hangar = find(ctx, "motor-pool:hangar-2");
  pads.push(pad("pad-motor-hangar", 331, hangar.z / 1000 - 3, 342, hangar.z / 1000 - 3, 10.5, topOf(hangar)));
  const house = find(ctx, "crew-quarters:house-5");
  pads.push(pad("pad-crew-roof", house.x / 1000 - 10.6, house.z / 1000, house.x / 1000, house.z / 1000, 8.5, topOf(house)));
  pads.push(pad("pad-crash-beach", 276, 364, 268, 371, 4));

  /* ---------------------------------------------------------------- the Undercroft (undercroft.ts) */
  const u = undercroftTraversal({ structures: ctx.structures, heightAt: ctx.heightAt });
  decks.push(...u.decks);
  ladders.push(...u.ladders);
  ledges.push(...u.ledges);
  ziplines.push(...u.ziplines);
  lifts.push(...u.lifts);

  return { decks, ladders, ledges, ziplines, pads, lifts };
}

/** The container stack at (x, z) metres. */
function containerAt(ctx: Ch1TraversalContext, x: number, z: number): CampaignStructure {
  const s = ctx.structures.find((c) => c.block === "containers" && c.x === m(x) && c.z === m(z));
  if (!s) throw new Error(`chapter 1 traversal: no container stack at (${x}, ${z})`);
  return s;
}
