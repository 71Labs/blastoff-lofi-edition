/**
 * Chapter 1, "The Silent Beacon": the Undercroft, a secret route from the north-west sea caves'
 * heights down into the inlet between them and the plaza's western plateau, and up under the
 * Launch Plaza's cliffs to a hidden chamber. In metres, x east and -z north; water at 0.
 *
 *   the sea cave       on the heights' east rim over the inlet's head: two rock walls running out
 *                      to the cliff edge, closed inland by cracked rock (door-undercroft-crack: a
 *                      barrel's blast opens it for good; two fuel barrels stand by it). A crack and
 *                      a glow through it are drawn as hints.
 *   the zipline        from the rim inside the cave, a short line down onto a basalt column in the
 *                      inlet (the column's top: the hidden valve that powers the lift; a glow).
 *   the landing        swim in (the inlet is open to the sea): a jetty at the inlet's head with a
 *                      ladder up out of the water; a rock step (a ledge: grab it and climb) onto
 *                      the shelf where the lift waits.
 *   the lift           from the shelf (4 m) up the cliff to the chamber (16 m); dead until the
 *                      valve is turned (its lamps come on with it).
 *   the chamber        a ledge under the plaza plateau's rim, rock walls behind and west of it:
 *                      Momo's golden tin, Tashi's audio log, a ladder up to a loft and the
 *                      hatch: up through it is the Rocket Dock's back ramp (one way: from the ramp
 *                      the hatch is bolted below, so it's never a way round the dock's seal).
 *   discovery          standing in the chamber the first time: "undercroft-found", a "discovery".
 *
 * Nothing on the column climbs out of the water: the valve is reached by the zipline from behind
 * the cracked rock, so the barrels are the way in and the jetty the way back.
 */
import { aimToward } from "../../../open-world/imath";
import { type Area, boxArea, rectArea } from "../../../open-world/colliders";
import type { Effect } from "../../interactables";
import type { DiscoveryDef, DoorDef, HintDef, LeverDef, LightDef, LiftPowerDef, LogDef, PropDef, SpecialDef } from "../../objects";
import type { BlockKind, CampaignStructure, StructureDef } from "../../structures";
import type { DeckDef, LadderDef, LedgeDef, LiftDef, ZiplineDef } from "../../traversal";

const m = (metres: number): number => Math.round(metres * 1000);
const rect = (minX: number, maxX: number, minZ: number, maxZ: number): Area => rectArea(m(minX), m(maxX), m(minZ), m(maxZ));

export const CH1_UNDERCROFT_FLAGS = {
  /** The cracked rock's link: a blast sets it, the wall is open for good. */
  wall: "undercroft-wall-blown",
  /** The hidden valve on the column: the lift's power (and the chamber's lamps). */
  valve: "undercroft-valve",
  /** The chamber found (the discovery). */
  found: "undercroft-found",
  /** Up through the hatch at least once. */
  hatch: "undercroft-hatch",
  /** Momo's golden tin opened. */
  tin: "golden-tin",
} as const;

export const CH1_UNDERCROFT_IDS = {
  door: "door-undercroft-crack",
  valve: "valve-undercroft",
  lift: "lift-undercroft",
  zip: "zip-undercroft",
  ladderLanding: "ladder-undercroft-landing",
  ladderHatch: "ladder-undercroft-hatch",
  ledge: "ledge-undercroft-step",
  tin: "tin-golden",
  log: "log-undercroft-tashi",
  hatch: "hatch-undercroft",
  rampHatch: "hatch-dock-ramp",
  discovery: "undercroft",
  column: "wild:rock-3",
  backWall: "wild:rock-5",
} as const;

/** The places (metres): the zipline's start inside the cave, the column, the landing, the chamber, the loft, where the hatch comes out. */
export const CH1_UNDERCROFT = {
  caveDoor: { x: -237, z0: -337, z1: -332 },
  zipStart: { x: -228.6, z: -334.5 },
  column: { x: -205, z: -347, size: 5, top: 9 },
  landing: { minX: -205, maxX: -199, minZ: -337, maxZ: -333.9, y: 1.5 },
  shelf: { minX: -205.5, maxX: -199, minZ: -333.4, maxZ: -330.6, y: 4 },
  chamberW: { minX: -211.5, maxX: -208.5, minZ: -333.4, maxZ: -330.6 },
  chamberS: { minX: -210.5, maxX: -202, minZ: -330.6, maxZ: -327 },
  chamberY: 16,
  loft: { minX: -207, maxX: -202, minZ: -328.4, maxZ: -327, y: 19.5 },
  /** On the Rocket Dock's back (north) ramp, outside the dock's north seal. */
  rampHatch: { x: 2.6, z: -358.5 },
  rampArrive: { x: 0.6, z: -360 },
} as const;

const U = CH1_UNDERCROFT;

function rock(x: number, z: number, w: number, d: number, top: number, block: BlockKind = "rock"): StructureDef {
  return { kind: "block", block, district: null, x: m(x), z: m(z), w: m(w), d: m(d), h: m(top), facing: 0, variant: 0, shape: "box", solid: true, rock: true, top: m(top) };
}

/** The Undercroft's rock: the cave's two walls, the column, the step under the shelf, the chamber's back and west walls (each on whatever ground is under it). */
export function undercroftStructures(): StructureDef[] {
  return [
    rock(-232, -337.5, 12, 1, 32.5),
    rock(-228.5, -331.5, 19, 1, 32.5),
    rock(U.column.x, U.column.z, U.column.size, U.column.size, U.column.top),
    rock(-202, -332, 6, 2.8, U.shelf.y),
    rock(-206, -326.1, 12, 1, 25),
    rock(-212.9, -331.3, 1, 5.4, 25),
  ];
}

function find(structures: readonly CampaignStructure[], id: string): CampaignStructure {
  const s = structures.find((x) => x.id === id);
  if (!s) throw new Error(`chapter 1 undercroft: no structure ${id}`);
  return s;
}

export interface UndercroftTraversalContext {
  structures: readonly CampaignStructure[];
  /** The terrain's height at (x, z) mm (the zipline starts on it). */
  heightAt: (x: number, z: number) => number;
}

/** Its decks, ladders, the step's ledge, the zipline and the lift. */
export function undercroftTraversal(ctx: UndercroftTraversalContext): { decks: DeckDef[]; ladders: LadderDef[]; ledges: LedgeDef[]; ziplines: ZiplineDef[]; lifts: LiftDef[] } {
  const col = find(ctx.structures, CH1_UNDERCROFT_IDS.column);
  const colTop = col.y + col.h;
  const cy = m(U.chamberY);
  const l = U.landing;
  const sh = U.shelf;
  const lo = U.loft;
  const decks: DeckDef[] = [
    { id: "undercroft-landing", area: rect(l.minX, l.maxX, l.minZ, l.maxZ), y: m(l.y) },
    { id: "undercroft-shelf", area: rect(sh.minX, sh.maxX, sh.minZ, sh.maxZ), y: m(sh.y) },
    { id: "undercroft-chamber-w", area: rect(U.chamberW.minX, U.chamberW.maxX, U.chamberW.minZ, U.chamberW.maxZ), y: cy },
    { id: "undercroft-chamber-s", area: rect(U.chamberS.minX, U.chamberS.maxX, U.chamberS.minZ, U.chamberS.maxZ), y: cy },
    { id: "undercroft-loft", area: rect(lo.minX, lo.maxX, lo.minZ, lo.maxZ), y: m(lo.y) },
    { id: "undercroft-column-top", area: boxArea(col.x, col.z, col.w - m(0.6), col.d - m(0.6)), y: colTop },
  ];
  const ladders: LadderDef[] = [
    // Up out of the water onto the jetty (its foot a swimmer's feet).
    { id: CH1_UNDERCROFT_IDS.ladderLanding, structure: null, facing: 2, faceX: m(-202), faceZ: m(l.minZ), bottom: -1000, top: m(l.y), topX: m(-202), topZ: m(l.minZ + 0.6) },
    // Up the chamber's back wall to the loft (the hatch).
    { id: CH1_UNDERCROFT_IDS.ladderHatch, structure: CH1_UNDERCROFT_IDS.backWall, facing: 2, faceX: m(-203.5), faceZ: m(-326.6), bottom: cy, top: m(lo.y), topX: m(-203.5), topZ: m(-327.7) },
  ];
  const ledges: LedgeDef[] = [{ id: CH1_UNDERCROFT_IDS.ledge, a: { x: m(-204.6), z: m(sh.minZ) }, b: { x: m(-199.4), z: m(sh.minZ) }, y: m(sh.y), facing: 2 }];
  const zs = U.zipStart;
  const ziplines: ZiplineDef[] = [
    {
      id: CH1_UNDERCROFT_IDS.zip,
      from: { x: m(zs.x), y: ctx.heightAt(m(zs.x), m(zs.z)), z: m(zs.z) },
      to: { x: col.x - m(0.8), y: colTop, z: col.z + m(0.7) },
      sag: m(1),
    },
  ];
  const lifts: LiftDef[] = [{ id: CH1_UNDERCROFT_IDS.lift, area: rect(-208.5, -205.5, sh.minZ, sh.maxZ), bottom: m(sh.y), top: cy, auto: false }];
  return { decks, ladders, ledges, ziplines, lifts };
}

export interface UndercroftObjectContext {
  structures: readonly CampaignStructure[];
  standY: (x: number, z: number) => number;
}

/** Its cracked rock and barrels, the valve and the lift's power, the tin, the log, the hatches, the discovery, the hints and the lamps. */
export function undercroftObjects(ctx: UndercroftObjectContext): {
  doors: DoorDef[];
  levers: LeverDef[];
  barrels: PropDef[];
  logs: LogDef[];
  specials: SpecialDef[];
  discoveries: DiscoveryDef[];
  hints: HintDef[];
  liftPower: LiftPowerDef[];
  lights: LightDef[];
} {
  const F = CH1_UNDERCROFT_FLAGS;
  const I = CH1_UNDERCROFT_IDS;
  const col = find(ctx.structures, I.column);
  const colTop = col.y + col.h;
  const cy = m(U.chamberY);
  const d = U.caveDoor;
  const doorY = ctx.standY(m(d.x), m((d.z0 + d.z1) / 2));
  const arrive = U.rampArrive;
  const up: Effect[] = [
    { kind: "setFlag", flag: F.hatch },
    { kind: "teleport", x: m(arrive.x), y: ctx.standY(m(arrive.x), m(arrive.z)), z: m(arrive.z) },
    { kind: "message", text: "Up through the hatch: the Rocket Dock's back ramp." },
  ];
  return {
    doors: [
      {
        id: I.door,
        district: null,
        a: { x: m(d.x), z: m(d.z0) },
        b: { x: m(d.x), z: m(d.z1) },
        h: m(4.5),
        style: "cracked",
        link: F.wall,
        blast: true,
        lockedPrompt: "Cracked rock. A blast might bring it down",
      },
    ],
    levers: [{ id: I.valve, kind: "valve", district: null, x: m(-204), z: m(-348.2), y: colTop, flag: F.valve, prompt: "Turn the valve", holdTicks: 60 }],
    barrels: [
      { id: "barrel-undercroft-1", district: null, x: m(-239.6), z: m(-335.2) },
      { id: "barrel-undercroft-2", district: null, x: m(-239.7), z: m(-333.6) },
    ],
    logs: [{ id: I.log, district: null, x: m(-209.5), z: m(-328.6), y: cy, title: "Tashi, under the plaza" }],
    specials: [
      {
        id: I.tin,
        kind: "tin",
        district: null,
        x: m(-211),
        z: m(-333),
        y: cy,
        prompt: "Open the golden tin",
        holdTicks: 45,
        once: true,
        effects: [
          { kind: "give", item: "scrap", n: 75 },
          { kind: "setFlag", flag: F.tin },
          { kind: "message", text: "Momo's golden tin: 75 scrap, and a paw stamped in gold." },
        ],
      },
      { id: I.hatch, kind: "hatch", district: null, x: m(-206.4), z: m(-327.7), y: m(U.loft.y), prompt: "Climb up through the hatch", effects: up },
      {
        id: I.rampHatch,
        kind: "hatch",
        district: "launch-plaza",
        x: m(U.rampHatch.x),
        z: m(U.rampHatch.z),
        prompt: "Open the hatch",
        lockedPrompt: "Bolted from below",
        link: F.hatch,
        effects: [],
      },
    ],
    discoveries: [{ id: I.discovery, name: "The Undercroft", minX: m(U.chamberW.minX), maxX: m(U.chamberS.maxX), minZ: m(U.chamberW.minZ), maxZ: m(U.chamberS.maxZ), minY: cy - m(1), maxY: m(U.loft.y) + m(1), flag: F.found }],
    hints: [
      { id: "hint-undercroft-crack", kind: "crack", at: I.door, x: m(d.x - 0.2), y: doorY + m(2), z: m((d.z0 + d.z1) / 2), w: m(3.6), h: m(3), yaw: aimToward(-1, 0) },
      { id: "hint-undercroft-glow", kind: "glow", at: I.door, x: m(d.x + 0.5), y: doorY + m(1.2), z: m((d.z0 + d.z1) / 2), w: m(1.5), h: 0, yaw: aimToward(-1, 0) },
      { id: "hint-undercroft-valve", kind: "glow", at: I.valve, x: m(-204), y: colTop + m(1.5), z: m(-348.2), w: m(2.5), h: 0, yaw: 0 },
    ],
    liftPower: [{ lift: I.lift, flag: F.valve }],
    lights: [{ id: "undercroft-lamps", flag: F.valve, x: m(-206), y: cy + m(2.5), z: m(-330) }],
  };
}
