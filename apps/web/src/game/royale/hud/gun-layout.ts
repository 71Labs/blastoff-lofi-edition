/**
 * Where the phone's buttons sit round Fire (RoyaleTouchControls). Pure, so the layout is tested:
 * each box's centre from Fire's centre (CSS px, y down) and its size, one layout per orientation.
 *
 *   sideways   Jump on Fire's left, Aim between them, Reload over Fire; the gun in hand (tap it for
 *              the next one) left of Jump, the abilities you hold over it
 *   upright    the same corner, with the abilities in a column over Reload and the gun beside them
 *
 * "Get in" and "Take" appear over Aim. Nothing overlaps with every button showing, and upright
 * everything stays right of the stick's half of the screen.
 */
import { ARC_GAP, FIRE_SIZE } from "../../ui/hud/manual-model";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const round = (size: number, x: number, y: number): Box => ({ x, y, width: size, height: size });

export interface TouchLayout {
  jump: Box;
  aim: Box;
  reload: Box;
  /** "Get in" beside a car, "Take" beside a gun. */
  use: Box;
  /** The gun in hand and its snow; a tap takes the next gun. */
  gun: Box;
  /** The abilities you hold, first to last. */
  abilities: readonly [Box, Box, Box];
}

export type Orientation = "portrait" | "landscape";

const JUMP = round(64, -(FIRE_SIZE / 2 + ARC_GAP + 32), 0);
const AIM = round(64, -78, -78);
const RELOAD = round(52, 0, -112);
const USE = round(64, -78, -150);
const ABILITY = 52;

export const TOUCH_LAYOUT: Readonly<Record<Orientation, TouchLayout>> = {
  portrait: {
    jump: JUMP,
    aim: AIM,
    reload: RELOAD,
    use: USE,
    gun: { x: -90, y: -220, width: 108, height: 56 },
    abilities: [round(ABILITY, 0, -176), round(ABILITY, 0, -240), round(ABILITY, 0, -304)],
  },
  landscape: {
    jump: JUMP,
    aim: AIM,
    reload: RELOAD,
    use: USE,
    gun: { x: -213, y: 16, width: 150, height: 56 },
    abilities: [round(ABILITY, -164, -50), round(ABILITY, -228, -50), round(ABILITY, -292, -50)],
  },
};

/** The least gap between any two of them, px. */
export const BUTTON_MARGIN = 8;

/** Upright on a 390 px phone, how far left of Fire's centre the stick's half ends: 45% of the screen from its edge, Fire's centre 68 px in from the other. */
export const STICK_ZONE_X = -(322 - 0.45 * 390);
