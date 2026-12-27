/**
 * Sizes, timings and clip ranges for the battle characters. Pure data: no React, no
 * three.js, so the logic that reads it can be unit-tested (see anim-logic.test.mts).
 */

/** Skinned height of every roster GLB with its 0.01 Armature scale (see the roster README). */
export const NATIVE_HEIGHT = 1.2;

/**
 * Display height of every character in world metres (about 1.9x native).
 *
 * Portrait phones are width-bound (the lanes are 16 m apart), so a native 1.2 m character
 * is only about 14 CSS px tall on a 390x844 screen.
 * At 2.3 m it's about 27 px: big enough to read the silhouette and the pose, still small
 * enough that three agents sharing a node (fanned out by up to FAN_MAX_OFFSET) don't
 * swallow a lane. Each model is measured on load and scaled to this height, so the whole
 * roster reads at one size.
 */
export const DISPLAY_HEIGHT = 2.3;

/**
 * Chest height above the feet (metres): where an aimed pulse leaves the shooter and lands
 * on its victim (the tracers), and the height the chase camera's aim line runs at.
 */
export const CHEST_HEIGHT = 1.35;

/** Team ring decal under the feet (outer radius, metres). */
export const RING_RADIUS = 1.05;
/** The ring sits this far above the surface to avoid z-fighting with the floor. */
export const RING_LIFT = 0.04;

/**
 * Overhead portrait badge (the character's HUD portrait in a team-shaped frame, with a
 * pointer at the head). The pointer's tip sits PORTRAIT_GAP above the head. The badge is
 * PORTRAIT_SIZE metres across, held between PORTRAIT_MIN_PX and PORTRAIT_MAX_PX CSS
 * pixels on screen: the full-arena view of a portrait phone shows about 11.7 px per metre,
 * so the minimum wins there (a 1.9 m badge); a close-up would show it too big, so the
 * maximum caps it. It fades out while the camera is closer than PORTRAIT_FADE_FAR, and is
 * gone at PORTRAIT_FADE_NEAR (a close-up shows the face itself).
 */
export const PORTRAIT_GAP = 0.12;
export const PORTRAIT_SIZE = 1.5;
export const PORTRAIT_MIN_PX = 22;
export const PORTRAIT_MAX_PX = 46;
export const PORTRAIT_FADE_NEAR = 11;
export const PORTRAIT_FADE_FAR = 16;

/**
 * Carried fuel row: it stacks above the portrait badge. CARRY_ROW_GAP is the gap from the
 * badge's top to the row's cells; cell scale (fuel_cell.glb is 0.45 m tall) and spacing.
 */
export const CARRY_ROW_GAP = 0.35;
export const CARRIED_CELL_SCALE = 1.45;
export const CARRY_ROW_SPACING = 0.5;
/** Count badge beside the carried row (about 12 px on a portrait phone). */
export const BADGE_SIZE = 1;

/** Loose fuel cells on the ground: scale (0.9 m tall) and hover height. */
export const LOOSE_CELL_SCALE = 2;
export const LOOSE_CELL_HOVER = 0.25;
export const LOOSE_CELL_POOL = 12;

/**
 * Agents closer than this (metres, same level) push apart visually: two ring radii, so
 * the 2.3 m bodies stop overlapping once their team rings touch.
 */
export const FAN_RADIUS = RING_RADIUS * 2;
/** Largest visual offset from the gameplay position (metres). */
export const FAN_MAX_OFFSET = 1;
/** How fast offsets ease in and out (1/s). */
export const FAN_RATE = 6;
/**
 * Fastest an offset may change (m/s): about half a run, so a body never visibly skates or
 * lurches when the pushes around it change at once (a crowd forming, a pair passing).
 */
export const FAN_MAX_SPEED = 4.5;

/** How fast a character turns toward its heading (1/s, exponential). */
export const TURN_RATE = 12;

/**
 * Ground speed (m/s) at which the run clip plays at 1x. The clip covers roughly 3.8 m per
 * cycle at display height; agents move at 8.4 m/s, so they run at about 1.7x.
 */
export const RUN_CLIP_SPEED = 5;
export const RUN_TIME_SCALE_MIN = 0.75;
export const RUN_TIME_SCALE_MAX = 1.7;

/** After a knockdown the victim lies at the landing node this long before getting up (s). */
export const GET_UP_DELAY = 0.4;
/** Knockdown fall: slide across the deck to its edge, then drop into the gap (s). */
export const FALL_SLIDE_SECONDS = 0.28;
export const FALL_HOP_HEIGHT = 0.6;
/** Scale-in when the victim reappears at the landing node, or when a model swaps in (s). */
export const POP_SECONDS = 0.28;

/** Short hop when an agent steps onto a ramp or off it (s, metres). */
export const HOP_SECONDS = 0.44;
export const HOP_HEIGHT = 0.35;
export const HOP_COOLDOWN = 0.8;
/** Vertical speed (m/s) that counts as climbing: ramps climb at about 2.8 m/s. */
export const CLIMB_SPEED = 1;
/** Vertical speed below which an agent counts as level. */
export const LEVEL_SPEED = 0.3;

/**
 * The character you drive (see anim-logic.ts combatStance):
 * - below STANCE_MOVING_SPEED (m/s) it stands and turns to its aim;
 * - its chest twists toward the aim by up to TWIST_MAX (radians), spread over the spine;
 * - moving more than BACKPEDAL_ENTER off its aim it back-pedals, until back within BACKPEDAL_EXIT;
 * - higher than AIR_HEIGHT (m) above the ground it plays the jump poses;
 * - a shot kicks the upper body back (FIRE_KICK_LEAN radians at the peak) over FIRE_KICK_SECONDS;
 * - it turns AIM_TURN_RATE (1/s) toward its stance, faster than the crew's TURN_RATE, so the
 *   body keeps up with a mouse.
 */
export const STANCE_MOVING_SPEED = 0.3;
export const TWIST_MAX = (55 * Math.PI) / 180;
export const BACKPEDAL_ENTER = (115 * Math.PI) / 180;
export const BACKPEDAL_EXIT = (80 * Math.PI) / 180;
export const AIR_HEIGHT = 0.05;
export const FIRE_KICK_ATTACK = 0.04;
export const FIRE_KICK_SECONDS = 0.24;
export const FIRE_KICK_LEAN = 0.07;
export const AIM_TURN_RATE = 20;
/** A jump shorter than this (s) lands without the landing crouch (a step down a kerb). */
export const LAND_MIN_AIR = 0.12;

/**
 * Sub-ranges of the Meshy clips (seconds in the source clip). pickup (7.2 s) and victory
 * (9.4 s) are long, so only their useful parts play. Measured from the hip curves:
 * - pickup: bends from 0.7 s, lowest at 1.5 s, upright again at 2.4 s.
 * - victory: the cheering jumps run from 0.6 s to 2.8 s.
 * - jump: crouch ends at 0.35 s, peak at 0.8 s, landed by 1.4 s.
 * - knockdown: thrown back from 0.2 s, flat on the ground at 1.05 s, lies still after.
 * - hit: the recoil is in the first 0.9 s.
 */
export const CLIP_RANGES = {
  scoop: { source: "pickup", from: 0.7, to: 2.4 },
  defeat: { source: "pickup", from: 0.7, to: 1.55 },
  victory: { source: "victory", from: 0.6, to: 2.8 },
  hop: { source: "jump", from: 0.35, to: 1.4 },
  fall: { source: "knockdown", from: 0, to: 1.2 },
  hit: { source: "hit", from: 0, to: 0.9 },
  /** The jump: take-off to the peak, the hang and drop, and the landing crouch. */
  jumpRise: { source: "jump", from: 0.35, to: 0.8 },
  jumpFall: { source: "jump", from: 0.8, to: 1.05 },
  land: { source: "jump", from: 1.05, to: 1.4 },
} as const;

/** Playback speeds that fit each sub-range to its gameplay window. */
export const TIME_SCALES = {
  /** 1.7 s of scoop per 1 s deposit. */
  deposit: 1.7,
  /** 1.7 s of scoop in SCOOP_SECONDS. */
  scoop: 1.7 / 0.5,
  /** 1.05 s of jump in HOP_SECONDS. */
  hop: 1.05 / 0.44,
  /** 1.2 s of knockdown in the 0.9 s knocked window. */
  fall: 1.2 / 0.9,
  /** 0.9 s of hit recoil in 0.5 s (the stun is 0.4 s). */
  hit: 1.8,
  victory: 1,
  defeat: 0.8,
  /** A jump rises for about 0.25 s: 0.45 s of take-off in 0.25 s, then the peak holds. */
  jumpRise: 0.45 / 0.25,
  /** 0.25 s of hang and drop over the 0.25 s fall. */
  jumpFall: 1,
  /** 0.35 s of landing crouch in about 0.25 s. */
  land: 0.35 / 0.25,
} as const;

/** Blend weights for the one-shot overlays (the mixer normalises: 1.5 over a base of 1 is 60%). */
export const OVERLAY_WEIGHTS = { scoop: 1.5, hop: 1.2, land: 1.1 } as const;

/** Bones driven by the carry clip on top of run or idle (arms hold the load). */
export const CARRY_BONES: readonly string[] = [
  "LeftShoulder",
  "LeftArm",
  "LeftForeArm",
  "LeftHand",
  "RightShoulder",
  "RightArm",
  "RightForeArm",
  "RightHand",
];
