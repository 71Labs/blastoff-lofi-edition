/**
 * Chapter 1, "The Silent Beacon": the layout: buildings and props at their kinds' footprints
 * (campaign/structures.ts ARCHETYPES, which the models fit), scaled where the story needs it
 * bigger (the rocket is 75 m tall, its gantry to match), plus blocks for the rest: container stacks, the 40 m crane, the 35 m relay mast, the 25 m
 * lighthouse, sea stacks, pump sheds, the plaza's walls and Blast Gate.
 *
 * Authored in metres (x east, -z north). Every structure here must place (the chapter's test
 * checks that none is skipped): off the roads, apart from each other, on dry, even ground.
 */
import type { CampaignStructureKind, BlockKind, Facing, StructureDef } from "../../structures";
import { ARCHETYPES } from "../../structures";
import type { StructureKind as IslandKind } from "../../buildings";
import type { Ch1DistrictId } from "./districts";
import { outpostStructures } from "./outposts";
import { undercroftStructures } from "./undercroft";

const m = (metres: number): number => Math.round(metres * 1000);

interface Opt {
  /** Facing (quarter turns: 0 +z south, 1 +x east, 2 -z north, 3 -x west). */
  f?: Facing;
  /** Variant (style pick; houses 0-3 are house-a..d). */
  v?: number;
  /** Overrides of the archetype's size (m). */
  w?: number;
  d?: number;
  h?: number;
  /** Uniform scale of the archetype. */
  scale?: number;
  /** A climbable's ladder face (default: its facing). */
  ladder?: Facing;
  /** Base over the ground (m), for overhead pieces. */
  lift?: number;
  shape?: "box" | "cylinder";
  solid?: boolean;
}

type D = Ch1DistrictId | null;

/** A the island archetype. */
function S(kind: IslandKind, district: D, x: number, z: number, o: Opt = {}): StructureDef {
  const arch = ARCHETYPES[kind];
  const k = o.scale ?? 1;
  const def: StructureDef = {
    kind,
    district,
    x: m(x),
    z: m(z),
    w: o.w !== undefined ? m(o.w) : Math.round(arch.w * k),
    d: o.d !== undefined ? m(o.d) : Math.round(arch.d * k),
    h: o.h !== undefined ? m(o.h) : Math.round(arch.h * k),
    facing: o.f ?? 0,
    variant: o.v ?? 0,
    shape: o.shape ?? arch.shape,
    solid: o.solid ?? arch.solid,
  };
  if (arch.climbable) def.ladder = o.ladder ?? o.f ?? 0;
  if (o.lift !== undefined) def.lift = m(o.lift);
  return def;
}

/** A block, w x d x h metres. */
function B(block: BlockKind, district: D, x: number, z: number, w: number, d: number, h: number, o: Opt = {}): StructureDef {
  const kind: CampaignStructureKind = "block";
  const def: StructureDef = {
    kind,
    block,
    district,
    x: m(x),
    z: m(z),
    w: m(w),
    d: m(d),
    h: m(h),
    facing: o.f ?? 0,
    variant: o.v ?? 0,
    shape: o.shape ?? "box",
    solid: o.solid ?? true,
  };
  if (o.lift !== undefined) def.lift = m(o.lift);
  return def;
}

/* ------------------------------------------------------------------ Thaw Cove */

function crashBeach(): StructureDef[] {
  const cb: D = "crash-beach";
  return [
    // The ice Lofi thawed out of, split open, and the pieces it shed.
    B("wreck", cb, 312, 368, 9, 5, 4, { f: 1 }),
    B("debris", cb, 322, 356, 3, 2, 1.5),
    B("debris", cb, 300, 380, 2.5, 2, 1.2, { f: 1 }),
    B("debris", cb, 326, 378, 2, 2, 1),
    // Stilt huts with their porches to the cove; lifeguard towers on the shore.
    S("hut", cb, 338, 350, { f: 1, v: 0 }),
    S("hut", cb, 352, 338, { f: 1, v: 2 }),
    S("hut", cb, 290, 388, { f: 0, v: 3 }),
    S("hut", cb, 306, 396, { f: 0, v: 1 }),
    S("lifeguard", cb, 330, 372, { f: 1 }),
    S("lifeguard", cb, 318, 390, { f: 0 }),
    S("cairn", cb, 316, 380, { v: 0 }),
    S("cairn", cb, 340, 358, { v: 1 }),
    S("cairn", cb, 300, 372, { v: 2 }),
    S("boat", cb, 372, 395, { f: 1 }),
    S("boat", cb, 388, 410, { v: 1 }),
    S("shed", cb, 270, 352, { f: 0 }),
    S("crate", cb, 318, 342, { v: 1 }),
    S("crate", cb, 326, 346, { h: 1.2, v: 2 }),
    S("barrels", cb, 312, 352, { v: 0 }),
    S("flag", cb, 300, 358, { v: 0 }),
    S("flag", cb, 284, 340, { v: 1 }),
    S("lamp", cb, 288, 344),
    S("lamp", cb, 296, 368),
  ];
}

/** The pier into Meltwater Cove's lagoon (a deck; its top is set over the beach where it starts). */
export const CH1_PIERS: readonly { id: string; a: { x: number; z: number }; b: { x: number; z: number }; halfWidth: number }[] = [
  { id: "cove-pier", a: { x: m(334), z: m(377) }, b: { x: m(360), z: m(392) }, halfWidth: m(1.6) },
];

/* ------------------------------------------------------------------ Motor Pool */

function motorPool(): StructureDef[] {
  const mp: D = "motor-pool";
  return [
    // Garages east of the Coast Road, doors to it.
    S("hangar", mp, 349, 14, { f: 3 }),
    S("hangar", mp, 349, 34, { f: 3 }),
    S("hangar", mp, 349, 56, { f: 3 }),
    S("tower", mp, 362, 74, { f: 0, ladder: 0 }),
    S("windsock", mp, 366, 2),
    // West of it: fuel tanks, the pumps between them, sheds.
    S("tank", mp, 300, 12, { ladder: 2, v: 0 }),
    S("tank", mp, 296, 70, { ladder: 3, v: 1 }),
    S("shed", mp, 281, 8, { f: 0 }),
    S("shed", mp, 281, 62, { f: 2, v: 1 }),
    B("fuel-pump", mp, 300, 30, 1.2, 2.4, 2),
    B("fuel-pump", mp, 300, 42, 1.2, 2.4, 2),
    S("barrels", mp, 310, 8, { v: 1 }),
    S("barrels", mp, 290, 52, { v: 2 }),
    S("barrels", mp, 312, 78, { v: 0 }),
    S("crate", mp, 288, 24, { v: 0 }),
    S("crate", mp, 274, 48, { h: 1.2, v: 2 }),
    S("crate", mp, 312, 58, { v: 1 }),
    S("lamp", mp, 314, 0),
    S("lamp", mp, 315, 30),
    S("lamp", mp, 316, 60),
    S("lamp", mp, 336, 25),
    S("lamp", mp, 336, 46),
    S("lamp", mp, 338, 70),
  ];
}

/* ------------------------------------------------------------------ Container Yard */

function containerYard(): StructureDef[] {
  const cy: D = "container-yard";
  const out: StructureDef[] = [];
  // Stacks of 40 ft containers two wide, 1-3 high, in rows either side of Launch Avenue.
  const cols = [10, 26, 42, 78, 94, 110];
  const rows = [183, 194, 205, 216, 227, 238];
  rows.forEach((z, r) => {
    cols.forEach((x, c) => {
      if ((r * 7 + c * 5) % 11 === 3) return; // a gap here and there
      const tiers = 1 + ((r * 2 + c) % 3);
      out.push(B("containers", cy, x, z, 12.2, 5, 2.6 * tiers, { v: (r + 3 * c) % 4 }));
    });
  });
  out.push(
    // The crane over the east stacks, its boom overhead.
    B("crane", cy, 95, 255, 6, 6, 40),
    B("crane-boom", cy, 95, 230, 4, 44, 3, { lift: 36, solid: false }),
    S("tower", cy, 20, 255, { f: 0, ladder: 0 }),
    S("shed", cy, 60, 256, { f: 2 }),
    S("barrels", cy, 32, 250, { v: 1 }),
    S("barrels", cy, 104, 246, { v: 2 }),
    S("crate", cy, 8, 250, { v: 0 }),
    S("crate", cy, 112, 252, { v: 1 }),
    S("crate", cy, 112, 260, { h: 1.2, v: 2 }),
    S("lamp", cy, 50, 186),
    S("lamp", cy, 69.5, 186),
    S("lamp", cy, 50, 210),
    S("lamp", cy, 69.5, 210),
    S("lamp", cy, 40, 262),
    S("lamp", cy, 80, 262),
  );
  return out;
}

/* ------------------------------------------------------------------ Crew Quarters */

function crewQuarters(): StructureDef[] {
  const cq: D = "crew-quarters";
  return [
    // Houses along Launch Avenue (north and south of the crossroads), facing it...
    S("house", cq, 47.9, -43.7, { f: 3, v: 0 }),
    S("house", cq, 24.3, -39.5, { f: 1, v: 1 }),
    S("house", cq, 45.4, -57.5, { f: 3, v: 2, h: 7 }),
    S("house", cq, 21.8, -53.3, { f: 1, v: 3 }),
    S("house", cq, 54.6, 0.4, { f: 3, v: 1, h: 7 }),
    S("house", cq, 30.8, 3.3, { f: 1, v: 2 }),
    S("house", cq, 56.2, 14.3, { f: 3, v: 3 }),
    S("house", cq, 32.4, 17.2, { f: 1, v: 0, h: 7.5 }),
    // ...and along the Pipeline Road.
    S("house", cq, 74.2, -22.3, { f: 0, v: 2 }),
    S("house", cq, 67.2, 0.7, { f: 2, v: 0 }),
    S("house", cq, 11.7, -35.6, { f: 0, v: 3, h: 7 }),
    S("house", cq, 8.7, -11.8, { f: 2, v: 1 }),
    S("house", cq, -2.1, -37.4, { f: 0, v: 0 }),
    S("house", cq, -5.1, -13.6, { f: 2, v: 2, h: 7 }),
    // The square: a fountain and market stalls.
    S("fountain", cq, 62, -40),
    S("stall", cq, 62, -32.5, { f: 2, v: 0 }),
    S("stall", cq, 69, -40, { f: 3, v: 1 }),
    S("stall", cq, 55, -40, { f: 1, v: 0 }),
    S("shed", cq, 15, 12, { f: 0, v: 1 }),
    S("crate", cq, 75, -45, { v: 1 }),
    S("crate", cq, 5, -48, { h: 1.2, v: 2 }),
    S("barrels", cq, 68, -52, { v: 0 }),
    S("barrels", cq, 15, 24, { v: 1 }),
    S("flag", cq, 50, -30, { v: 0 }),
    S("flag", cq, 30, -10, { v: 1 }),
    S("lamp", cq, 44.7, -33.1),
    S("lamp", cq, 31, -30.5),
    S("lamp", cq, 41.5, -50.8),
    S("lamp", cq, 27.7, -48.2),
    S("lamp", cq, 48.4, -8.9),
    S("lamp", cq, 34.5, -7.3),
    S("lamp", cq, 50.5, 8.9),
    S("lamp", cq, 36.6, 10.6),
  ];
}

/* ------------------------------------------------------------------ Signal Hill */

function signalHill(): StructureDef[] {
  const sh: D = "signal-hill";
  return [
    B("relay-mast", sh, -246, -10, 4, 4, 35),
    B("antenna", sh, -230, -8, 1, 1, 10),
    S("shed", sh, -252, -26, { f: 1 }),
    S("lookout", sh, -226, -10, { ladder: 1 }),
    S("barrels", sh, -254, -14, { v: 1 }),
    S("crate", sh, -250, -34, { v: 0 }),
    S("lamp", sh, -244, -30),
    S("lamp", sh, -232, -16),
  ];
}

/* ------------------------------------------------------------------ Pump Station */

function pumpStation(): StructureDef[] {
  const ps: D = "pump-station";
  return [
    B("pump-shed", ps, -170, -185, 10, 7, 5),
    B("pump-shed", ps, -170, -216, 10, 7, 5, { v: 1 }),
    B("pump-shed", ps, -170, -230, 10, 7, 5, { v: 2 }),
    S("shed", ps, -181, -200, { f: 1 }),
    S("tank", ps, -125, -225, { ladder: 1, v: 0 }),
    S("tank", ps, -125, -180, { ladder: 1, v: 2 }),
    S("stack", ps, -182, -170),
    S("stack", ps, -182, -238),
    // The pipes run overhead from the pump sheds over the track to the tanks.
    S("pipe", ps, -148, -183, { w: 36, d: 1, h: 5.5 }),
    S("pipe", ps, -148, -222, { w: 36, d: 1, h: 5.5, v: 1 }),
    S("crate", ps, -158, -225, { v: 0 }),
    S("crate", ps, -180, -176, { h: 1.2, v: 1 }),
    S("barrels", ps, -150, -228, { v: 2 }),
    S("barrels", ps, -125, -200, { v: 0 }),
    S("barrels", ps, -168, -200, { v: 1 }),
    S("lamp", ps, -136, -190),
    S("lamp", ps, -158, -210),
  ];
}

/* ------------------------------------------------------------------ Launch Plaza */

function launchPlaza(): StructureDef[] {
  const lp: D = "launch-plaza";
  const ROCKET = 75 / 24; // the rocket's kind is 24 m tall; the gantry scales with it
  return [
    // Blast Gate: two pillars and a beam over Launch Avenue, walls either side.
    B("gate-pillar", lp, -9, -244, 3, 3, 10),
    B("gate-pillar", lp, 9, -244, 3, 3, 10),
    B("gate-beam", lp, 0, -244, 21, 2, 2, { lift: 8, solid: false }),
    B("wall", lp, -33, -244, 42, 1.2, 4),
    B("wall", lp, 33, -244, 42, 1.2, 4),
    S("lookout", lp, -18, -239, { ladder: 0 }),
    S("lookout", lp, 18, -239, { ladder: 0 }),
    // The plaza's walls: the east one leaves a gap where the Coast Road comes in, the west one
    // where the pipeline track does.
    B("wall", lp, 57, -353, 1.2, 154, 4),
    B("wall", lp, -57, -268, 1.2, 44, 4),
    B("wall", lp, -57, -370, 1.2, 120, 4),
    // The rocket and its gantry (ladder up its back) on the headland.
    S("rocket", lp, 0, -410, { scale: ROCKET }),
    S("gantry", lp, 17.5, -410, { scale: ROCKET, f: 3, ladder: 1 }),
    S("launch-pad", lp, -30, -395, { v: 0 }),
    S("launch-pad", lp, 30, -395, { v: 1 }),
    S("launch-pad", lp, -30, -425, { v: 2 }),
    S("launch-pad", lp, 30, -425, { v: 3 }),
    S("tower", lp, -38, -400, { ladder: 1 }),
    S("hangar", lp, -36, -280, { f: 0 }),
    S("tank", lp, 40, -290, { ladder: 1, v: 0 }),
    S("tank", lp, 40, -312, { ladder: 1, v: 1 }),
    S("stack", lp, 44, -335),
    // The Rocket Dock's cover, down on its floor.
    S("crate", lp, -11, -338, { v: 0 }),
    S("crate", lp, 11, -322, { v: 1 }),
    S("crate", lp, -11, -322, { v: 2 }),
    S("crate", lp, 11, -338, { h: 1.2, v: 0 }),
    B("barrier", lp, 0, -330, 6, 1.2, 1.2),
    S("barrels", lp, -8, -316, { v: 1 }),
    S("barrels", lp, 8, -316, { v: 2 }),
    // Round the plaza.
    S("crate", lp, -30, -320, { v: 1 }),
    S("crate", lp, 30, -340, { v: 2 }),
    S("crate", lp, -25, -360, { h: 1.2, v: 0 }),
    S("crate", lp, 25, -300, { v: 0 }),
    S("barrels", lp, -30, -300, { v: 0 }),
    S("barrels", lp, 30, -365, { v: 1 }),
    S("lamp", lp, -8, -270),
    S("lamp", lp, 8, -270),
    S("lamp", lp, -8, -290),
    S("lamp", lp, 8, -290),
    S("lamp", lp, -22, -330),
    S("lamp", lp, 22, -330),
    S("lamp", lp, -8, -375),
    S("lamp", lp, 8, -375),
    S("flag", lp, -12, -250, { v: 0 }),
    S("flag", lp, 12, -250, { v: 1 }),
    S("flag", lp, -14, -420, { v: 1 }),
    S("flag", lp, 14, -422, { v: 0 }),
  ];
}

/* ------------------------------------------------------------------ Lighthouse */

function lighthouse(): StructureDef[] {
  const lh: D = "lighthouse";
  return [
    B("lighthouse", lh, 338, -340, 7, 7, 25, { shape: "cylinder" }),
    S("house", lh, 318, -340, { f: 0, v: 2 }),
    S("shed", lh, 340, -320, { f: 1, v: 1 }),
    S("barrels", lh, 326, -326, { v: 0 }),
    S("crate", lh, 330, -350, { v: 1 }),
    S("lamp", lh, 326, -332),
    S("flag", lh, 334, -326, { v: 0 }),
    // Sea stacks on the islets below.
    B("sea-stack", null, 398, -362, 9, 9, 18),
    B("sea-stack", null, 418, -298, 8, 8, 14, { v: 1 }),
    B("sea-stack", null, 362, -394, 10, 10, 22, { v: 2 }),
    B("sea-stack", null, 436, -240, 7, 7, 12, { v: 3 }),
  ];
}

/* ------------------------------------------------------------------ the rest of the island */

function wild(): StructureDef[] {
  return [
    // West Bay: fishing huts on the beach, a boat in the bay.
    S("hut", null, -340, 100, { f: 3, v: 2 }),
    S("hut", null, -338, 140, { f: 3, v: 0 }),
    S("boat", null, -378, 118, { f: 1, v: 1 }),
    S("cairn", null, -338, 124, { v: 1 }),
    S("lifeguard", null, -348, 160, { f: 3 }),
    S("crate", null, -332, 118, { v: 2 }),
    // A lookout on the cliffs over the sea caves.
    S("lookout", null, -330, -352, { ladder: 0, v: 1 }),
    // The south beach.
    S("lifeguard", null, -40, 401, { f: 0 }),
    S("cairn", null, -52, 402, { v: 0 }),
    S("cairn", null, -28, 402, { v: 2 }),
    // A shed at the foot of Signal Hill.
    S("shed", null, -110, 8, { f: 1 }),
  ];
}

/** Chapter 1's structures, in placing order (the Undercroft's rock and the outposts' dressing last). */
export function ch1StructureDefs(): StructureDef[] {
  return [
    ...launchPlaza(),
    ...crashBeach(),
    ...motorPool(),
    ...containerYard(),
    ...crewQuarters(),
    ...signalHill(),
    ...pumpStation(),
    ...lighthouse(),
    ...wild(),
    ...undercroftStructures(),
    ...outpostStructures(),
  ];
}
