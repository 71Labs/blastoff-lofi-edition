/**
 * Buildings and props every chapter builds from: their kinds, footprints, standable tops and
 * ladders, and the heights their decks stand at (the models are fitted to these).
 */
import { floorDiv, lengthMilli } from "../open-world/imath";

export interface RectMilli {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** What a structure is. The web has a model or built geometry for each. */
export type StructureKind =
  | "rocket"
  | "gantry"
  | "plaza"
  | "launch-pad"
  | "lamp"
  | "flag"
  | "house"
  | "stall"
  | "fountain"
  | "crate"
  | "hut"
  | "cairn"
  | "boat"
  | "lifeguard"
  | "hangar"
  | "tower"
  | "plane"
  | "runway"
  | "helipad"
  | "windsock"
  | "tank"
  | "stack"
  | "pipe"
  | "shed"
  | "lookout"
  | "apron"
  | "barrels";

/**
 * A building or prop. Its footprint is the axis-aligned w x d box (or, for a cylinder, the
 * circle of diameter w) centred on (x, z). `facing` is in quarter turns: 0 faces +z (south),
 * 1 faces +x (east), 2 faces -z, 3 faces -x. Solid structures block movement; the rest are
 * dressing you walk through or over (decals, lamps, pipes overhead).
 */
export interface Structure {
  id: string;
  kind: StructureKind;
  shape: "box" | "cylinder";
  x: number;
  z: number;
  /** Base height: the terrain under the centre (water level for a boat). */
  y: number;
  w: number;
  d: number;
  h: number;
  facing: 0 | 1 | 2 | 3;
  solid: boolean;
  /** Style pick (colour scheme), 0..7. */
  variant: number;
}

/**
 * A standable top of a structure (a deck or a roof): the area a body's centre may stand in
 * (its rim is the edge rule: the structure's own footprint keeps you from walking off), at
 * height `y`. A box (w x d, axis-aligned) or a circle of diameter w, centred on (x, z).
 */
export interface ClimbTop {
  shape: "box" | "cylinder";
  x: number;
  z: number;
  w: number;
  d: number;
  y: number;
}

/**
 * A ladder up a structure's outside face to its top. The rails stand LADDER_STANDOFF_MILLI
 * off the face; a climbing body hangs with its centre at (x, z), a body's radius further out.
 */
export interface Ladder {
  /** The way the face looks (outward), quarter turns like Structure.facing: 0 +z, 1 +x, 2 -z, 3 -x. */
  facing: 0 | 1 | 2 | 3;
  /** The middle of the face at the ladder (mm). */
  faceX: number;
  faceZ: number;
  /** Where a climbing body's centre is (mm). */
  x: number;
  z: number;
  /** The ground at its foot and the top's surface (mm). */
  bottom: number;
  top: number;
  /** Where you step onto the top at its head (just inside the top's edge), mm. */
  topX: number;
  topZ: number;
  /** Half the rails' spacing (mm). */
  halfWidth: number;
}

/**
 * A structure you can climb: its ladder and the top it leads to. Inside the footprint the
 * structure is solid only up to the top, plus `blocks` (a hut's walls, the lifeguard tower's cabin) up to its full height:
 * a body on the top stands over its own footprint, and sight passes over the top.
 */
export interface Climb {
  id: string;
  /** The structure (Structure.id) and its index in the chapter's structures. */
  structure: string;
  structureIndex: number;
  top: ClimbTop;
  blocks: RectMilli[];
  ladder: Ladder;
}

/** A ladder's rails stand this far off the face, mm; a climbing body hangs a body's radius further out. */
export const LADDER_STANDOFF_MILLI = 120;
/** Half a ladder's rail spacing, mm. */
export const LADDER_HALF_WIDTH_MILLI = 350;
/** The deck or platform height over the base of the kinds that aren't climbed to their very top, mm. */
export const HUT_DECK_MILLI = 1500;
export const LOOKOUT_DECK_MILLI = 3400;
export const LIFEGUARD_DECK_MILLI = 2500;
/** A hut's porch: this deep along its front, the walls behind it. */
export const HUT_PORCH_MILLI = 1900;
/** The lifeguard tower's cabin: its front wall this far in front of the tower's centre (mm), the deck before it. */
export const LIFEGUARD_CABIN_FRONT_MILLI = 50;
/** The outward unit direction of each world face (quarter turns). */
export const FACE_DIRS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

/** Whether (x, z) is in the top's area grown by `margin` (shrunk when negative). */
export function insideClimbTop(top: ClimbTop, x: number, z: number, margin = 0): boolean {
  if (top.shape === "cylinder") {
    const r = floorDiv(top.w, 2) + margin;
    return r >= 0 && lengthMilli(x - top.x, z - top.z) <= r;
  }
  return Math.abs(x - top.x) <= floorDiv(top.w, 2) + margin && Math.abs(z - top.z) <= floorDiv(top.d, 2) + margin;
}
