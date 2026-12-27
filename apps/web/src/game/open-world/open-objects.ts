/**
 * Chapter 1's world objects as drawn (game-core campaign/objects.ts: the sim's state, read every
 * frame from the walker). Outside React (OpenObjects mounts it).
 *
 *   solid       one BatchedMesh (multi-draw: one draw call): the doors and gates (a door swings
 *               on its hinge, a gate's two leaves swing the same way, the Blast Gate's striped
 *               slab rises out of the road when shut and sinks when open, following doorOpen),
 *               lever housings and arms (thrown from back to forward as the flag goes on), the
 *               Pump Station's valves (the wheel turns with the hold and goes green once open),
 *               the crates (greybox, like the island's: wood and bands; gone when broken), the fuel
 *               barrels (red; knocked over when lit, gone when blown), Momo's caches (a blue
 *               tin with a white paw stencil; the lid opens once searched), the audio-log consoles,
 *               the six beacons' masts, the floodlights' housings, and the splinters a broken
 *               crate throws. Late in the chapter (special-art.ts): the sea cave's cracked rock
 *               (standing whole until a blast brings it down in chunks and dust, a heap of rubble
 *               after), the Undercroft's cave lamps' brackets, Momo's golden tin (its lid
 *               opens once taken), the hatches (the chamber's in the rock, its lid swinging up once
 *               you've gone through; the Rocket Dock ramp's bolted), the outposts' flag poles with
 *               their supply tins and furled flags, and the airstrip fence's open gate leaf and
 *               fallen panel.
 *   glow        one BatchedMesh, unlit: the beacons' lamps (dim blue, gold once lit), the consoles'
 *               screens (cyan until heard), the lights' lenses (on or off by their flags), each
 *               lift's power lamp (red without power, green with), the signal fragments (cyan
 *               shards turning and bobbing) and the scrap a crate drops (gold glints spinning
 *               where it lies, flying into you when you walk over them); the hairline cracks of a
 *               crack hint (a warm glow breathing faintly while the secret is shut), the cave
 *               lamps' bulbs (warm once the valve powers them), the dark way behind a hatch.
 *   flags       the crew flags' cloth (special-art FlagCloth): one instanced draw, climbing the
 *               pole and unfurling with the hold, fluttering once up (vertex shader).
 *   fence       the airstrip fence's chain-link: one alpha-tested draw.
 *   beams       one additive BatchedMesh: a lit beacon's gold column, the Blast Gate floodlights'
 *               cones, the lighthouse lamp's sweeping beam.
 *   halos       soft additive camera-facing glows (one instanced draw): round the fragments, the
 *               lit lamps and lenses, a lit barrel's sputtering fuse, a blast's flash and fireball,
 *               a secret's hints (the crack's seep, the valve's glow: faint, slow, there to find),
 *               the golden tin's glint.
 *   smoke       the island's SmokeField: a blast's flames, dark cloud and sparks, a fuse's sparks, a
 *               broken crate's dust.
 *   scorch      a dark blob under every blown barrel (until a rest at a beacon puts it back).
 *
 * Eight draw calls at most, whatever the island holds. Small things past the props' draw distance
 * are left out; the beacons and the lights draw across the island.
 */
import { lamp } from "@/game/scene/light";
import { campaign, openWorld } from "@lofi/game-core";
import {
  BatchedMesh,
  BufferAttribute,
  CircleGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type BufferGeometry,
  type Material,
} from "three";
import { MeshBuilder, box, cone, cylinder, sphere, torus, xf } from "@/game/scene/builder";
import { blobTexture } from "@/game/scene/blob";
import { SmokeField } from "@/game/scene/smoke";
import { PAINT, boxIn, columnIn } from "./greybox";
import {
  crackedRocks,
  doorLeaves,
  doorRate,
  flagRaise,
  handles,
  hatchOpen,
  hintPulse,
  leafPose,
  leverAngle,
  mountFacing,
  smooth,
  specials,
  stepToward,
  valveTurn,
  wallDistance,
  wallLamps,
  type CrackedRock,
  type DoorLeaf,
  type Handle,
  type LeafPose,
  type Special,
} from "./objects-view";
import { drapedRunway, fenceFrameGeometry, fenceLayout } from "./outpost-art";
import {
  FLAG_POLE,
  FlagCloth,
  LAMP_OUT,
  TIN,
  WALL_HATCH,
  boltedHatchGeometry,
  caveLampGeometry,
  chainLinkGeometry,
  chainLinkTexture,
  crackGeometry,
  crackedRockGeometry,
  flagPoleGeometry,
  furledFlagGeometry,
  gapFramesGeometry,
  hatchHoleGeometry,
  rockChunkGeometry,
  rubbleGeometry,
  tinBodyGeometry,
  tinLidGeometry,
  wallHatchFrameGeometry,
  wallHatchLidGeometry,
} from "./special-art";
import type { OpenSettings } from "./settings";
import { facingOf, liftLanding } from "./traversal-view";
import type { OpenWalker } from "./walker";
import { glow } from "../scene/glow";

type Chapter = campaign.ChapterWorld;

const MM = 0.001;
const IDENTITY = new Matrix4();
/** Scrap drops drawn at most (3 glints each), and glints flying into you at once. */
const MAX_DROPS = 64;
const GLINTS_PER_DROP = 3;
const MAX_FLYERS = 24;
const FLY_SECONDS = 0.35;
/** Splinters from broken crates in flight at once, and how long each lasts (s). */
const MAX_DEBRIS = 48;
const DEBRIS_SECONDS = 1.3;
const MAX_HALOS = 160;
/** A barrel tips over this fast when lit (s). */
const TIP_SECONDS = 0.28;
/** A cache's lid opens this far (radians) once searched. */
const LID_OPEN = (105 * Math.PI) / 180;

/** Rock chunks from a cracked wall in flight at once, and how long each lasts (s). */
const MAX_CHUNKS = 18;
const CHUNK_SECONDS = 2.6;
/** A hatch's lid swings up this far (radians) once open. */
const HATCH_OPEN = (100 * Math.PI) / 180;
/** The crew flags stream this way (rotation.y: the sea breeze), each a little off it. */
const WIND_YAW = 0.6;
/** A crew flag climbs its pole at this share a second toward where the hold has it (and slides back down if let go). */
const FLAG_RATE = 1.6;
const CRACK_GLOW = new Color("#ffb04a");
const SEEP = new Color("#ff9a3c");
const CAVE_LAMP_ON = new Color("#ffe48a");
const CAVE_LAMP_OFF = new Color("#1b264e");
const HOLE = new Color("#090f24");
const TIN_GLINT = new Color("#ffdc6b");

const BLUE_TIN = "#2d6cb4";
const BLUE_TIN_DARK = "#1f4f86";
const CONSOLE = "#31406c";

const LAMP_UNLIT = new Color("#0e1a40");
const LAMP_LIT = new Color("#ffd54d");
const SCREEN_NEW = new Color("#57dcff");
const SCREEN_HEARD = new Color("#1b3440");
const LENS_ON = new Color("#e8ecf6");
const LENS_OFF = new Color("#1e2a53");
const POWER_OFF = new Color("#ff3f2a");
const POWER_ON = new Color("#4fecc1");
const SHARD = new Color("#7af4ff");
const GLINT = new Color("#ffe48a");
const VALVE_SHUT = new Color("#fe1900");
const VALVE_OPEN = new Color("#43aec0");
const LEVER_OFF = new Color("#fe1900");
const LEVER_ON = new Color("#43aec0");
const WHITE = new Color(1, 1, 1);
const BEAM_GOLD = new Color("#ffdc6a");
const FLOOD_WARM = new Color("#eaeef7");
const LIGHTHOUSE = new Color("#eff3f9");

/* ------------------------------------------------------------------ geometry (each built once, origin at its foot unless said) */

function crateGeometry(size: number): BufferGeometry {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, size / 2, 0, size, size, size, PAINT.wood);
  boxIn(b, IDENTITY, 0, size / 2, 0, size + 0.04, size * 0.16, size + 0.04, PAINT.woodDark);
  boxIn(b, IDENTITY, 0, size - 0.05, 0, size + 0.04, 0.1, size + 0.04, PAINT.woodDark);
  boxIn(b, IDENTITY, 0, 0.05, 0, size + 0.04, 0.1, size + 0.04, PAINT.woodDark);
  return b.build();
}

function barrelGeometry(r: number, h: number): BufferGeometry {
  const b = new MeshBuilder();
  columnIn(b, IDENTITY, 0, 0, 0, h, r, r, 16, PAINT.red);
  for (const y of [0.04, h * 0.33, h * 0.66, h - 0.04]) columnIn(b, IDENTITY, 0, 0, y - 0.035, y + 0.035, r + 0.015, r + 0.015, 16, "#f51800");
  columnIn(b, IDENTITY, 0, 0, h * 0.45, h * 0.55, r + 0.008, r + 0.008, 16, PAINT.white);
  columnIn(b, IDENTITY, r * 0.45, 0, h, h + 0.05, 0.06, 0.06, 8, PAINT.steelDark);
  return b.build();
}

/** A white paw on a face: a pad and four toes (flat discs), facing +z in the frame. */
function paw(b: MeshBuilder, frame: Matrix4, s: number): void {
  const disc = (x: number, y: number, r: number, sy = 1) => b.add(cylinder(12), xf(frame, { p: [x * s, y * s, 0], r: [Math.PI / 2, 0, 0], s: [r * s, 0.012, r * s * sy] }), PAINT.white);
  disc(0, -0.05, 0.09, 0.85);
  disc(-0.105, 0.065, 0.04);
  disc(-0.04, 0.115, 0.042);
  disc(0.04, 0.115, 0.042);
  disc(0.105, 0.065, 0.04);
}

const CACHE = { w: 0.72, h: 0.42, d: 0.5, lid: 0.08 };

function cacheBodyGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, CACHE.h / 2, 0, CACHE.w, CACHE.h, CACHE.d, BLUE_TIN);
  boxIn(b, IDENTITY, 0, 0.03, 0, CACHE.w + 0.03, 0.06, CACHE.d + 0.03, BLUE_TIN_DARK);
  // Handles at the ends, and the paw on the front.
  for (const side of [-1, 1]) boxIn(b, IDENTITY, side * (CACHE.w / 2 + 0.03), CACHE.h * 0.6, 0, 0.05, 0.05, 0.22, PAINT.steelDark);
  paw(b, xf(IDENTITY, { p: [0, CACHE.h * 0.5, CACHE.d / 2 + 0.007] }), 0.9);
  return b.build();
}

/** The lid, its hinge at the origin along x, the lid out along +z. */
function cacheLidGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, CACHE.lid / 2, CACHE.d / 2, CACHE.w + 0.04, CACHE.lid, CACHE.d + 0.04, BLUE_TIN_DARK);
  paw(b, xf(IDENTITY, { p: [0, CACHE.lid + 0.007, CACHE.d / 2], r: [-Math.PI / 2, 0, 0] }), 1.2);
  return b.build();
}

/** An audio-log console: a post and a sloped desk facing +z (its screen is the glow mesh's). */
function consoleGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, 0.05, 0, 0.6, 0.1, 0.45, PAINT.concreteDark);
  boxIn(b, IDENTITY, 0, 0.5, -0.04, 0.32, 0.9, 0.24, CONSOLE);
  boxIn(b, IDENTITY, 0, 1.0, 0.02, 0.56, 0.12, 0.42, CONSOLE, [0.45, 0, 0]);
  boxIn(b, IDENTITY, 0.2, 1.08, 0.12, 0.06, 0.04, 0.06, PAINT.yellow, [0.45, 0, 0]);
  return b.build();
}

/** Where a console's screen sits on its desk (local), and its tilt. */
const SCREEN_AT = { y: 1.075, z: 0.04, tilt: 0.45 - Math.PI / 2 };

function screenGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, 0, 0, 0.42, 0.02, 0.28, "#fafcff");
  return b.build();
}

const LEVER = { pivot: 1.0, out: 0.14 };

function leverBaseGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, 0.06, 0, 0.5, 0.12, 0.4, PAINT.concreteDark);
  columnIn(b, IDENTITY, 0, -0.06, 0.1, 0.8, 0.06, 0.06, 8, PAINT.steelDark);
  boxIn(b, IDENTITY, 0, LEVER.pivot - 0.05, 0, 0.36, 0.42, 0.22, PAINT.yellow);
  boxIn(b, IDENTITY, 0, LEVER.pivot - 0.05, 0.115, 0.06, 0.34, 0.02, PAINT.black);
  return b.build();
}

/** The arm from its pivot (the origin) up, its knob on top. */
function leverArmGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  b.add(cylinder(8), xf(IDENTITY, { p: [0, 0, 0], r: [0, 0, Math.PI / 2], s: [0.05, 0.12, 0.05] }), "#cfd7e9");
  columnIn(b, IDENTITY, 0, 0, 0, 0.5, 0.025, 0.025, 8, "#bcc6df");
  b.add(sphere(1), xf(IDENTITY, { p: [0, 0.54, 0], s: 0.075 }), "#fafcff");
  return b.build();
}

const VALVE = { y: 0.95, out: 0.2 };

function valveBodyGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  columnIn(b, IDENTITY, 0, -0.15, -0.1, VALVE.y, 0.1, 0.1, 12, PAINT.steel);
  b.add(cylinder(12), xf(IDENTITY, { p: [0, VALVE.y, -0.15 + 0.25], r: [Math.PI / 2, 0, 0], s: [0.1, 0.5, 0.1] }), PAINT.steel);
  b.add(cylinder(12), xf(IDENTITY, { p: [0, VALVE.y, -0.12], r: [Math.PI / 2, 0, 0], s: [0.16, 0.06, 0.16] }), PAINT.steelDark);
  b.add(cylinder(10), xf(IDENTITY, { p: [0, VALVE.y, VALVE.out - 0.05], r: [Math.PI / 2, 0, 0], s: [0.04, 0.1, 0.04] }), PAINT.steelDark);
  return b.build();
}

/** The wheel in the xy plane (facing +z) round the origin. */
function valveWheelGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  b.add(torus(0.26, 0.032, 6, 20), IDENTITY, "#fafcff");
  for (let k = 0; k < 3; k += 1) boxIn(b, IDENTITY, 0, 0, 0, 0.5, 0.035, 0.03, "#e0e5f2", [0, 0, (k * Math.PI) / 3]);
  b.add(cylinder(10), xf(IDENTITY, { r: [Math.PI / 2, 0, 0], s: [0.06, 0.06, 0.06] }), "#fafcff");
  return b.build();
}

/** A leaf from its hinge (origin) along +x, w wide, h tall; a door (a framed steel panel), a gate (a frame of bars). */
function leafGeometry(leaf: DoorLeaf): BufferGeometry {
  const b = new MeshBuilder();
  const { w, h } = leaf;
  const t = 0.12;
  if (leaf.style === "blast-gate") {
    // The slab: yellow and black stripes over steel ribs, a lip on top.
    const n = Math.max(4, Math.round(w / 1.2));
    for (let k = 0; k < n; k += 1) boxIn(b, IDENTITY, (w / n) * (k + 0.5), h / 2, 0, w / n, h, 0.5, k % 2 === 0 ? PAINT.yellow : PAINT.black);
    for (const y of [h * 0.25, h * 0.5, h * 0.75]) boxIn(b, IDENTITY, w / 2, y, 0, w, 0.3, 0.62, PAINT.steelDark);
    boxIn(b, IDENTITY, w / 2, h - 0.12, 0, w + 0.1, 0.24, 0.7, PAINT.steel);
    return b.build();
  }
  const frame = (paint: string) => {
    boxIn(b, IDENTITY, 0.05, h / 2, 0, 0.1, h, t, paint);
    boxIn(b, IDENTITY, w - 0.05, h / 2, 0, 0.1, h, t, paint);
    boxIn(b, IDENTITY, w / 2, h - 0.05, 0, w, 0.1, t, paint);
    boxIn(b, IDENTITY, w / 2, 0.08, 0, w, 0.12, t, paint);
  };
  if (leaf.style === "door") {
    boxIn(b, IDENTITY, w / 2, h / 2, 0, w - 0.1, h - 0.1, t * 0.6, PAINT.steel);
    frame(PAINT.steelDark);
    boxIn(b, IDENTITY, w / 2, h * 0.5, 0, w * 0.86, 0.12, t * 0.9, PAINT.yellow);
    boxIn(b, IDENTITY, w - 0.28, h * 0.45, t * 0.5, 0.06, 0.24, 0.08, PAINT.black);
    return b.build();
  }
  frame(PAINT.steelDark);
  const bars = Math.max(3, Math.round(w / 0.28));
  for (let k = 1; k < bars; k += 1) boxIn(b, IDENTITY, (w / bars) * k, h / 2, 0, 0.045, h - 0.15, 0.045, PAINT.steel);
  boxIn(b, IDENTITY, w / 2, h * 0.55, 0, w, 0.08, t * 0.8, PAINT.yellow);
  // A diagonal brace from the hinge's foot to the far top.
  const len = Math.hypot(w - 0.2, h - 0.3);
  boxIn(b, IDENTITY, w / 2, h / 2, 0, len, 0.07, 0.06, PAINT.steelDark, [0, 0, Math.atan2(h - 0.3, w - 0.2)]);
  return b.build();
}

/** The slot the Blast Gate sinks into: a steel strip across the road, the slab's width. */
function slotGeometry(w: number): BufferGeometry {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, w / 2, 0.02, 0, w + 0.4, 0.06, 0.9, PAINT.steelDark);
  for (let x = 0.5; x < w; x += 1.4) boxIn(b, IDENTITY, x, 0.055, 0, 0.6, 0.02, 0.92, PAINT.yellow);
  return b.build();
}

const BEACON_LAMP_Y = 3.15;
/** The sim hangs a lone light this far over what it stands on (m). */
const POST_LAMP_Y = 3;

function beaconBaseGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, 0.2, 0, 1.4, 0.4, 1.4, PAINT.concrete);
  boxIn(b, IDENTITY, 0, 0.42, 0, 1.1, 0.06, 1.1, PAINT.yellow);
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const) {
    const a = new Vector3(sx * 0.42, 0.4, sz * 0.42);
    const c = new Vector3(sx * 0.12, 2.75, sz * 0.12);
    const dir = c.clone().sub(a);
    const len = dir.length();
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize());
    b.add(box(), new Matrix4().compose(a.clone().add(c).multiplyScalar(0.5), q, new Vector3(0.08, len, 0.08)), PAINT.steelDark);
  }
  for (const y of [1.2, 2.0]) boxIn(b, IDENTITY, 0, y, 0, 0.62 - (y - 1.2) * 0.28, 0.06, 0.62 - (y - 1.2) * 0.28, PAINT.steel);
  columnIn(b, IDENTITY, 0, 0, 2.7, 2.85, 0.32, 0.32, 12, PAINT.steelDark);
  // A cage round the lamp.
  for (let k = 0; k < 4; k += 1) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    boxIn(b, IDENTITY, Math.cos(a) * 0.36, BEACON_LAMP_Y, Math.sin(a) * 0.36, 0.04, 0.62, 0.04, PAINT.steelDark);
  }
  b.add(cone(12), xf(IDENTITY, { p: [0, BEACON_LAMP_Y + 0.42, 0], s: [0.46, 0.2, 0.46] }), PAINT.steelDark);
  return b.build();
}

/** What holds up a light that stands alone (the pier's), its lamp at the origin: a post on the planks, a cage and a cap with snow on it. */
function lampPostGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  const foot = -POST_LAMP_Y;
  boxIn(b, IDENTITY, 0, foot + 0.09, 0, 0.5, 0.18, 0.5, PAINT.steelDark);
  columnIn(b, IDENTITY, 0, 0, foot + 0.18, -0.34, 0.07, 0.055, 8, PAINT.steelDark);
  boxIn(b, IDENTITY, 0, foot + 1.2, 0, 0.2, 0.1, 0.2, PAINT.yellow);
  columnIn(b, IDENTITY, 0, 0, -0.38, -0.27, 0.16, 0.3, 10, PAINT.steelDark);
  for (let k = 0; k < 4; k += 1) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    boxIn(b, IDENTITY, Math.cos(a) * 0.33, 0, Math.sin(a) * 0.33, 0.04, 0.6, 0.04, PAINT.steelDark);
  }
  b.add(cone(10), xf(IDENTITY, { p: [0, 0.4, 0], s: [0.46, 0.2, 0.46] }), PAINT.steelDark);
  b.add(cone(10), xf(IDENTITY, { p: [0, 0.45, 0], s: [0.4, 0.16, 0.4] }), PAINT.white);
  return b.build();
}

/** A floodlight's head, its lens (glow) facing +z. */
function floodHousingGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, 0.18, 0, 0.12, 0.36, 0.12, PAINT.steelDark);
  boxIn(b, IDENTITY, 0, 0.5, 0, 0.7, 0.42, 0.34, PAINT.steelDark);
  return b.build();
}

function debrisGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, 0, 0, 0.36, 0.06, 0.12, PAINT.wood);
  boxIn(b, IDENTITY, 0.1, 0.035, 0, 0.1, 0.012, 0.12, PAINT.woodDark);
  return b.build();
}

/* glow */

function lampGeometry(r: number, detail = 1): BufferGeometry {
  const b = new MeshBuilder();
  b.add(sphere(detail), xf(IDENTITY, { s: r }), "#fafcff");
  return b.build();
}

function lensGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  b.add(cylinder(14), xf(IDENTITY, { r: [Math.PI / 2, 0, 0], s: [0.28, 0.04, 0.17] }), "#fafcff");
  return b.build();
}

function shardGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  b.add(sphere(0), xf(IDENTITY, { s: [0.13, 0.32, 0.13] }), "#fafcff");
  b.add(sphere(0), xf(IDENTITY, { p: [0.12, -0.08, 0.04], r: [0.3, 0.6, 0.5], s: [0.06, 0.16, 0.06] }), "#d8fbff");
  return b.build();
}

function glintGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  b.add(sphere(0), xf(IDENTITY, { s: [0.07, 0.1, 0.07] }), "#fafcff");
  boxIn(b, IDENTITY, 0, 0, 0, 0.14, 0.03, 0.05, "#aebad9", [0.4, 0.8, 0]);
  return b.build();
}

/* beams: vertex colour fades to black (additive: to nothing) along the beam */

/** A column `h` tall from the origin up, bright at its foot, gone at its top. */
function columnBeamGeometry(r: number, h: number): BufferGeometry {
  const b = new MeshBuilder();
  b.add(cylinder(16, 1, 1, true), xf(IDENTITY, { p: [0, h / 2, 0], s: [r, h, r] }), (p) => {
    const k = Math.max(0, 1 - p.y / h);
    return new Color(k * k * 0.55, k * k * 0.55, k * k * 0.55);
  });
  b.add(cylinder(16, 1, 1, true), xf(IDENTITY, { p: [0, h * 0.2, 0], s: [r * 0.4, h * 0.4, r * 0.4] }), (p) => {
    const k = Math.max(0, 1 - p.y / (h * 0.4));
    return new Color(k * 0.7, k * 0.7, k * 0.7);
  });
  return b.build();
}

/** A cone from its apex (the origin) along +z, `len` long, `r` wide at its end, bright at the apex. */
function coneBeamGeometry(r: number, len: number, strength: number): BufferGeometry {
  const b = new MeshBuilder();
  b.add(cylinder(18, 0.02, 1, true), xf(IDENTITY, { p: [0, 0, len / 2], r: [-Math.PI / 2, 0, 0], s: [r, len, r] }), (p) => {
    const k = Math.max(0, 1 - p.z / len);
    return new Color(k * k * strength, k * k * strength, k * k * strength);
  });
  return b.build();
}

/* ------------------------------------------------------------------ halos */

const HALO_VERTEX = /* glsl */ `
  attribute vec4 aCenter;
  attribute vec4 aColor;
  varying vec2 vUv;
  varying vec4 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(aCenter.xyz, 1.0);
    mv.xy += position.xy * aCenter.w;
    gl_Position = projectionMatrix * mv;
    vUv = position.xy;
    vColor = aColor;
  }
`;

const HALO_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying vec4 vColor;
  void main() {
    float r = length(vUv);
    float a = 1.0 - smoothstep(0.0, 1.0, r);
    a = a * a * vColor.a;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor.rgb, a);
    #include <colorspace_fragment>
  }
`;

/** Soft additive glows, rebuilt every frame (begin, add..., end): one instanced draw. */
class HaloField {
  readonly mesh: Mesh;
  private readonly geometry: InstancedBufferGeometry;
  private readonly material: ShaderMaterial;
  private readonly center: InstancedBufferAttribute;
  private readonly color: InstancedBufferAttribute;
  private n = 0;

  constructor(readonly capacity: number) {
    this.geometry = new InstancedBufferGeometry();
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.center = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.color = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("aCenter", this.center);
    this.geometry.setAttribute("aColor", this.color);
    this.geometry.instanceCount = 0;
    this.material = glow(new ShaderMaterial({ vertexShader: HALO_VERTEX, fragmentShader: HALO_FRAGMENT, transparent: true, depthWrite: false, }));
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = "open-object-halos";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    this.mesh.visible = false;
  }

  get count(): number {
    return this.n;
  }

  begin(): void {
    this.n = 0;
  }

  add(x: number, y: number, z: number, size: number, color: Color, alpha: number): void {
    if (this.n >= this.capacity || alpha <= 0.002 || size <= 0) return;
    const c = this.center.array as Float32Array;
    const k = this.color.array as Float32Array;
    const o = this.n * 4;
    c[o] = x;
    c[o + 1] = y;
    c[o + 2] = z;
    c[o + 3] = size;
    k[o] = color.r;
    k[o + 1] = color.g;
    k[o + 2] = color.b;
    k[o + 3] = alpha;
    this.n += 1;
  }

  end(): void {
    this.geometry.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n === 0) return;
    this.center.addUpdateRange(0, this.n * 4);
    this.center.needsUpdate = true;
    this.color.addUpdateRange(0, this.n * 4);
    this.color.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/* ------------------------------------------------------------------ batching */

/** A BatchedMesh built from a list of geometries and the instances of each. */
class Batch {
  readonly mesh: BatchedMesh;
  private readonly ids = new Map<BufferGeometry, number>();

  constructor(name: string, geometries: readonly BufferGeometry[], instances: number, material: Material) {
    const vertices = geometries.reduce((sum, g) => sum + g.getAttribute("position").count, 0);
    const indices = geometries.reduce((sum, g) => sum + (g.getIndex()?.count ?? 0), 0);
    this.mesh = new BatchedMesh(Math.max(1, instances), Math.max(3, vertices), Math.max(3, indices), material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.perObjectFrustumCulled = true;
    this.mesh.sortObjects = false;
    for (const g of geometries) this.ids.set(g, this.mesh.addGeometry(g));
  }

  /** A new instance of `geometry` (added in the constructor), at `matrix`, white. */
  add(geometry: BufferGeometry, matrix: Matrix4 = IDENTITY): number {
    const id = this.mesh.addInstance(this.ids.get(geometry)!);
    this.mesh.setMatrixAt(id, matrix);
    this.mesh.setColorAt(id, WHITE);
    return id;
  }
}

/* ------------------------------------------------------------------ the runtime */

type LightKind = "flood" | "lighthouse" | "mast" | "lamp" | "cave";
const lightKind = (id: string): LightKind => (id.startsWith("floodlight") ? "flood" : id.includes("lighthouse") ? "lighthouse" : id.includes("mast") ? "mast" : id.includes("undercroft") ? "cave" : "lamp");
/** The lights that come with something to hold them (the others are on a structure's top, or on a cave's walls). */
const HOUSED: ReadonlySet<LightKind> = new Set<LightKind>(["flood", "lamp"]);

const q = new Quaternion();
const e = new Euler(0, 0, 0, "YXZ");
const v = new Vector3();
const s1 = new Vector3(1, 1, 1);
const m = new Matrix4();
const m2 = new Matrix4();
const pose: LeafPose = { x: 0, y: 0, z: 0, yaw: 0 };
const tint = new Color();
const at = new Vector3();
const at2 = new Vector3();
const q2 = new Quaternion();
const FLASH = new Color("#eff3f9");
const FIREBALL = new Color("#ff7a26");
const FUSE = new Color("#ffd447");
const SHARD_HALO = new Color("#3fd8ff");
const LAMP_HALO = new Color("#ffd23d");
const MAST_RED = new Color("#ff4430");

/** Places a model at (x, y, z) turned `yaw` about +y. */
function placeAt(out: Matrix4, x: number, y: number, z: number, yaw: number, scale = 1): Matrix4 {
  q.setFromEuler(e.set(0, yaw, 0));
  return out.compose(v.set(x, y, z), q, s1.setScalar(scale));
}

function hash(k: number, salt: number): number {
  const x = Math.sin(k * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

interface Debris {
  inst: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  spin: number;
  axis: number;
  age: number;
  live: boolean;
}

interface Blast {
  x: number;
  y: number;
  z: number;
  age: number;
}

interface Flyer {
  inst: number;
  from: Vector3;
  age: number;
  live: boolean;
}

interface Chunk {
  inst: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  floor: number;
  spin: number;
  axis: number;
  age: number;
  live: boolean;
}

interface Rock {
  rock: CrackedRock;
  body: number;
  rubble: number;
  standing: boolean;
}

interface Hint {
  def: campaign.HintDef;
  /** Where it's drawn (m: on its rock's face for a crack at a cracked wall) and its glow's size. */
  x: number;
  y: number;
  z: number;
  size: number;
  /** Its crack (glow batch), -1 for a glow. */
  crack: number;
  /** What opens it: a door (index) or an interactable (index), -1 none. */
  door: number;
  interactable: number;
  phase: number;
}

interface Spec {
  sp: Special;
  /** The solid pieces: a tin's body and lid, a hatch's frame and lid, a flag's pole and furled roll. */
  a: number;
  b: number;
  /** A wall hatch's dark way through (glow), -1 none. */
  hole: number;
  /** Where its moving part pivots (a lid's hinge; a flag's foot) and its drawn state (open, raised). */
  frame: Matrix4;
  drawn: number;
}

export class OpenObjectsRuntime {
  readonly root = new Group();
  reducedMotion = false;
  private readonly objects: campaign.ChapterObjects;
  private readonly materials: Material[] = [];
  private readonly geometries: BufferGeometry[] = [];
  private readonly solid: Batch;
  private readonly glow: Batch;
  private readonly beams: Batch;
  private readonly halos = new HaloField(MAX_HALOS);
  private readonly smoke = new SmokeField(260);
  private readonly scorch: InstancedMesh;
  private readonly scorchMaterial: MeshBasicMaterial;
  private readonly cull: number;

  private readonly leaves: DoorLeaf[];
  private readonly leafInst: number[];
  private readonly doorDrawn: Float32Array;
  private readonly handles: Handle[];
  private readonly handleArm: number[];
  private readonly handleBase: number[];
  private readonly handleDrawn: Float32Array;
  private readonly handleTurn: Float32Array;
  private readonly crateInst: number[];
  private readonly barrelInst: number[];
  private readonly barrelLitAt: Float32Array;
  private readonly caches: { interactable: number; x: number; y: number; z: number; yaw: number; body: number; lid: number; open: number }[];
  private readonly consoles: { interactable: number; x: number; y: number; z: number; yaw: number; body: number; screen: number }[];
  private readonly beacons: { interactable: number; x: number; y: number; z: number; base: number; lamp: number; beam: number; glow: number }[];
  private readonly lights: { def: campaign.LightDef; x: number; y: number; z: number; yaw: number; housing: number; lens: number; cone: number; kind: LightKind }[];
  private readonly liftLamps: { inst: number; frame: { x: number; z: number; yaw: number; lx: number; lz: number }; bottom: number }[];
  private readonly shards: number[];
  private readonly glints: number[];
  private readonly flyers: Flyer[];
  private readonly debris: Debris[];
  private readonly blasts: Blast[] = [];
  private readonly rocks: Rock[];
  private readonly chunks: Chunk[];
  private readonly chunkGeometries: BufferGeometry[];
  private readonly hints: Hint[];
  private readonly caveLamps: { light: number; inst: number; bulb: number; x: number; y: number; z: number }[] = [];
  private readonly specs: Spec[];
  private readonly flags: FlagCloth;
  private readonly fence: Mesh | null;
  private readonly drawnDrops = new Set<campaign.Drop>();
  private readonly dropFeet = new Vector3();
  /** Lit fuses this frame: x, y, z, flicker. */
  private readonly fuses: number[] = [];
  private seenSeq = 0;
  private state: campaign.CampaignWorldState | null = null;
  private time = 0;
  private sparkOwed = 0;

  constructor(chapter: Chapter, settings: OpenSettings) {
    const o = chapter.objects;
    this.objects = o;
    this.cull = Math.max(110, settings.cull.prop.drawDistance * 1.4);
    const r = o.rules;

    // The geometry, once each (the leaves and the Blast Gate's slot at their own sizes).
    const G = {
      crate: crateGeometry(r.crateSizeMilli * MM),
      barrel: barrelGeometry(r.barrelRadiusMilli * MM, r.barrelHeightMilli * MM),
      cacheBody: cacheBodyGeometry(),
      cacheLid: cacheLidGeometry(),
      console: consoleGeometry(),
      leverBase: leverBaseGeometry(),
      leverArm: leverArmGeometry(),
      valveBody: valveBodyGeometry(),
      valveWheel: valveWheelGeometry(),
      beaconBase: beaconBaseGeometry(),
      flood: floodHousingGeometry(),
      lampPost: lampPostGeometry(),
      debris: debrisGeometry(),
      lamp: lampGeometry(0.3),
      liftLamp: lampGeometry(0.08, 0),
      screen: screenGeometry(),
      lens: lensGeometry(),
      shard: shardGeometry(),
      glint: glintGeometry(),
      beam: columnBeamGeometry(0.42, 70),
      floodCone: coneBeamGeometry(4.2, 16, 0.42),
      lighthouseBeam: coneBeamGeometry(3.5, 34, 0.5),
      tinBody: tinBodyGeometry(),
      tinLid: tinLidGeometry(),
      hatchFrame: wallHatchFrameGeometry(),
      hatchLid: wallHatchLidGeometry(),
      hatchHole: hatchHoleGeometry(),
      hatchBolted: boltedHatchGeometry(),
      flagPole: flagPoleGeometry(),
      furled: furledFlagGeometry(),
      caveLamp: caveLampGeometry(),
      caveBulb: lampGeometry(0.075, 1),
    };
    this.leaves = doorLeaves(o);
    const leafGeometries = this.leaves.map(leafGeometry);
    const slab = this.leaves.find((l) => l.style === "blast-gate");
    const slot = slab ? slotGeometry(slab.w) : null;
    this.geometries.push(...Object.values(G), ...leafGeometries, ...(slot ? [slot] : []));

    const caches = o.interactables.map((it, i) => ({ it, i })).filter(({ it }) => it.kind === "cache");
    const logs = o.interactables.map((it, i) => ({ it, i })).filter(({ it }) => it.kind === "log");
    this.handles = handles(chapter);
    const housed = o.lights.filter((l) => HOUSED.has(lightKind(l.id)));

    // The late objects' own pieces: each cracked wall and its rubble, each crack hint's cracks, the
    // rock chunks a wall comes down in, the specials, the cave lamps on their walls, the fence.
    const rockList = crackedRocks(o);
    const rockGeometries = rockList.map((r) => ({ body: crackedRockGeometry(r.w, r.h, r.d, r.door + 3), rubble: rubbleGeometry(r.w, r.door + 7) }));
    const crackGeometries = o.hints.map((h, k) => (h.kind === "crack" ? crackGeometry(h.w * MM, h.h * MM, k + 11) : null));
    this.chunkGeometries = [rockChunkGeometry(0.55, 1), rockChunkGeometry(0.75, 2), rockChunkGeometry(0.95, 3)];
    const specialList = specials(chapter);
    const caveDefs = o.lights.map((def, i) => ({ def, i })).filter(({ def }) => def.id.includes("undercroft"));
    const lampSpots = caveDefs.flatMap(({ def, i }) => wallLamps(chapter.world, def.x, def.y, def.z).map((l) => ({ light: i, ...l })));
    // The old airstrip: its runway and its fence laid on the ground (it isn't level there).
    const ground = (x: number, z: number) => openWorld.heightAt(chapter.world.field, Math.round(x * 1000), Math.round(z * 1000)) * MM;
    const fences = fenceLayout(chapter.structures, ground);
    const gapFrames = gapFramesGeometry(fences);
    const statics = [...(gapFrames ? [gapFrames] : []), ...(fences.runs.length > 0 ? [fenceFrameGeometry(fences)] : []), ...chapter.structures.filter((x) => x.kind === "runway").map((x) => drapedRunway(x, ground))];
    const late = [...rockGeometries.flatMap((g) => [g.body, g.rubble]), ...crackGeometries.filter((g): g is BufferGeometry => g !== null), ...this.chunkGeometries, ...statics];
    this.geometries.push(...late);

    // Materials.
    const solidMaterial = new MeshStandardMaterial({ name: "open-objects", vertexColors: true, roughness: 0.62, metalness: 0.18, envMapIntensity: settings.envIntensity });
    const glowMaterial = lamp(new MeshBasicMaterial({ name: "open-objects-glow", vertexColors: true, toneMapped: false }), 0.8);
    const beamMaterial = glow(new MeshBasicMaterial({ name: "open-objects-beams", vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true, toneMapped: false }));
    this.materials.push(solidMaterial, glowMaterial, beamMaterial);

    const solidCount =
      this.leaves.length +
      (slot ? 1 : 0) +
      this.handles.length * 2 +
      o.crates.length +
      o.barrels.length +
      caches.length * 2 +
      logs.length +
      o.beacons.length +
      housed.length +
      MAX_DEBRIS +
      rockList.length * 2 +
      MAX_CHUNKS +
      specialList.length * 2 +
      lampSpots.length +
      statics.length;
    const solidGeometries = [
      G.crate,
      G.barrel,
      G.cacheBody,
      G.cacheLid,
      G.console,
      G.leverBase,
      G.leverArm,
      G.valveBody,
      G.valveWheel,
      G.beaconBase,
      G.flood,
      G.lampPost,
      G.debris,
      G.tinBody,
      G.tinLid,
      G.hatchFrame,
      G.hatchLid,
      G.hatchBolted,
      G.flagPole,
      G.furled,
      G.caveLamp,
      ...this.chunkGeometries,
      ...rockGeometries.flatMap((g) => [g.body, g.rubble]),
      ...statics,
    ];
    this.solid = new Batch("open-objects", [...solidGeometries, ...leafGeometries, ...(slot ? [slot] : [])], solidCount, solidMaterial);
    this.solid.mesh.castShadow = settings.shadows;
    this.solid.mesh.receiveShadow = settings.shadows;
    const glowCount =
      o.beacons.length + logs.length + o.lights.length + chapter.traversal.lifts.length + o.fragments.length + MAX_DROPS * GLINTS_PER_DROP + MAX_FLYERS + o.hints.length + lampSpots.length + specialList.length;
    this.glow = new Batch("open-objects-glow", [G.lamp, G.liftLamp, G.screen, G.lens, G.shard, G.glint, G.caveBulb, G.hatchHole, ...crackGeometries.filter((g): g is BufferGeometry => g !== null)], glowCount, glowMaterial);
    this.beams = new Batch("open-objects-beams", [G.beam, G.floodCone, G.lighthouseBeam], o.beacons.length + o.lights.length, beamMaterial);
    this.beams.mesh.renderOrder = 6;

    // Doors.
    this.leafInst = this.leaves.map((leaf, k) => this.solid.add(leafGeometries[k]!));
    if (slab && slot) this.solid.add(slot, placeAt(m, slab.x, slab.y - 0.03, slab.z, slab.yaw));
    this.doorDrawn = new Float32Array(o.doors.length);
    o.doors.forEach((d, i) => {
      this.doorDrawn[i] = campaign.doorOpen(d, null) ? 1 : 0;
    });

    // Levers and valves.
    this.handleBase = this.handles.map((h) => this.solid.add(h.kind === "valve" ? G.valveBody : G.leverBase, placeAt(m, h.x, h.y, h.z, h.yaw)));
    this.handleArm = this.handles.map((h) => this.solid.add(h.kind === "valve" ? G.valveWheel : G.leverArm));
    this.handleDrawn = new Float32Array(this.handles.length);
    this.handleTurn = new Float32Array(this.handles.length);

    // Crates and barrels.
    this.crateInst = o.crates.map((c) => this.solid.add(G.crate, placeAt(m, c.x * MM, c.y * MM, c.z * MM, 0)));
    this.barrelInst = o.barrels.map((c) => this.solid.add(G.barrel, placeAt(m, c.x * MM, c.y * MM, c.z * MM, hash(c.x, c.z) * Math.PI * 2)));
    this.barrelLitAt = new Float32Array(o.barrels.length).fill(-1);

    // Caches and consoles, their backs to a wall where there is one.
    const face = (p: { x: number; y: number; z: number }, k: number) => mountFacing(chapter.world, p.x, p.z, p.y, 1.4) ?? hash(k, 3) * Math.PI * 2;
    this.caches = caches.map(({ it, i }) => {
      const yaw = face(it.pos, i);
      const x = it.pos.x * MM;
      const y = it.pos.y * MM;
      const z = it.pos.z * MM;
      return { interactable: i, x, y, z, yaw, body: this.solid.add(G.cacheBody, placeAt(m, x, y, z, yaw)), lid: this.solid.add(G.cacheLid), open: 0 };
    });
    this.consoles = logs.map(({ it, i }) => {
      const yaw = face(it.pos, i);
      const x = it.pos.x * MM;
      const y = it.pos.y * MM;
      const z = it.pos.z * MM;
      const body = this.solid.add(G.console, placeAt(m, x, y, z, yaw));
      placeAt(m, x, y, z, yaw).multiply(m2.compose(v.set(0, SCREEN_AT.y, SCREEN_AT.z), q.setFromEuler(e.set(SCREEN_AT.tilt + Math.PI / 2, 0, 0)), s1.set(1, 1, 1)));
      return { interactable: i, x, y, z, yaw, body, screen: this.glow.add(G.screen, m) };
    });

    // Beacons: the mast, its lamp and (lit) its gold column.
    this.beacons = o.beacons.map((b) => {
      const x = b.at.x * MM;
      const y = b.at.y * MM;
      const z = b.at.z * MM;
      return {
        interactable: b.interactable,
        x,
        y,
        z,
        base: this.solid.add(G.beaconBase, placeAt(m, x, y, z, 0)),
        lamp: this.glow.add(G.lamp, placeAt(m, x, y + BEACON_LAMP_Y, z, 0)),
        beam: this.beams.add(G.beam, placeAt(m, x, y + BEACON_LAMP_Y, z, 0)),
        glow: 0,
      };
    });

    // Lights: the Blast Gate's floodlights (a head on each pillar, aimed at the gate), the lighthouse lamp, the mast's and the pier's lights.
    const gate = o.doors.find((d) => d.style === "blast-gate");
    const gateAt = gate ? { x: ((gate.a.x + gate.b.x) / 2) * MM, y: gate.y * MM, z: ((gate.a.z + gate.b.z) / 2) * MM } : null;
    this.lights = o.lights.map((def) => {
      const x = def.x * MM;
      const y = def.y * MM;
      const z = def.z * MM;
      const kind = lightKind(def.id);
      // A floodlight looks across the avenue at the gate, from just in front of its pillar.
      const yaw = gateAt && kind === "flood" ? Math.atan2(gateAt.x - x, gateAt.z + 14 - z) : 0;
      const housing = HOUSED.has(kind) ? this.solid.add(kind === "flood" ? G.flood : G.lampPost, placeAt(m, x, y, z, yaw)) : -1;
      const lensAt = kind === "flood" ? placeAt(m, x, y, z, yaw).multiply(m2.makeTranslation(0, 0.5, 0.18)) : placeAt(m, x, y, z, 0);
      // A cave's light is its lamps on the walls (below), not one lens.
      const lens = kind === "cave" ? -1 : this.glow.add(kind === "flood" ? G.lens : G.lamp, lensAt);
      let coneInst = -1;
      if (kind === "flood") coneInst = this.beams.add(G.floodCone, m.copy(lensAt).multiply(m2.makeRotationX(0.5)));
      else if (kind === "lighthouse") coneInst = this.beams.add(G.lighthouseBeam, placeAt(m, x, y, z, 0));
      return { def, x, y, z, yaw, housing, lens, cone: coneInst, kind };
    });

    // Each lift's power lamp on its car's control box (OpenTraversal's car frame).
    const tr = chapter.traversal;
    const first = tr.lifts[0];
    const size = first && first.area.shape === "box" ? { w: (first.area.maxX - first.area.minX) * MM, d: (first.area.maxZ - first.area.minZ) * MM } : { w: 3, d: 3 };
    this.liftLamps = tr.lifts.map((lift) => {
      const to = liftLanding(lift, tr.decks);
      const area = lift.area;
      const w = area.shape === "box" ? (area.maxX - area.minX) * MM : size.w;
      const d = area.shape === "box" ? (area.maxZ - area.minZ) * MM : size.d;
      const c = area.shape === "box" ? { x: ((area.minX + area.maxX) / 2) * MM, z: ((area.minZ + area.maxZ) / 2) * MM } : { x: area.x * MM, z: area.z * MM };
      const yaw = Math.atan2(to.x, to.z);
      const across = to.x === 0 ? w : d;
      const along = to.x === 0 ? d : w;
      const lx = ((size.w - 0.1) / 2 - 0.2) * (across / size.w);
      const lz = (-(size.d - 0.1) / 2 + 0.12) * (along / size.d);
      return { inst: this.glow.add(G.liftLamp), frame: { x: c.x, z: c.z, yaw, lx, lz }, bottom: lift.bottom * MM };
    });

    // The cave lamps: a bracket on the wall, its bulb (dark until the valve powers it).
    for (const l of lampSpots) {
      const inst = this.solid.add(G.caveLamp, placeAt(m, l.x, l.y, l.z, l.yaw));
      const bx = l.x + Math.sin(l.yaw) * LAMP_OUT;
      const bz = l.z + Math.cos(l.yaw) * LAMP_OUT;
      this.caveLamps.push({ light: l.light, inst, bulb: this.glow.add(G.caveBulb, placeAt(m, bx, l.y, bz, 0)), x: bx, y: l.y, z: bz });
    }

    // Cracked walls: standing, or their rubble once they've come down.
    this.rocks = rockList.map((rock, k) => {
      const body = this.solid.add(rockGeometries[k]!.body, placeAt(m, rock.x, rock.y, rock.z, rock.yaw));
      const rubble = this.solid.add(rockGeometries[k]!.rubble, placeAt(m, rock.x, rock.y, rock.z, rock.yaw));
      this.solid.mesh.setVisibleAt(rubble, false);
      return { rock, body, rubble, standing: true };
    });
    this.chunks = Array.from({ length: MAX_CHUNKS }, (_, k) => ({ inst: this.solid.add(this.chunkGeometries[k % 3]!), x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, floor: 0, spin: 0, axis: 0, age: 0, live: false }));
    for (const c of this.chunks) this.solid.mesh.setVisibleAt(c.inst, false);

    // Hints: a crack lies on its cracked wall's face (the side it looks out of), a glow seeps from there too; others where they're set.
    this.hints = o.hints.map((def, k) => {
      const doorIndex = o.doors.findIndex((d) => d.id === def.at);
      const rock = this.rocks.find((r) => r.rock.door === doorIndex)?.rock;
      const look = facingOf(def.yaw);
      let x = def.x * MM;
      let z = def.z * MM;
      if (rock) {
        // Out from the wall's middle to its face on the side the hint looks out of.
        const nx = Math.sin(rock.yaw);
        const nz = Math.cos(rock.yaw);
        const side = Math.sin(look) * nx + Math.cos(look) * nz >= 0 ? 1 : -1;
        const out = rock.d / 2 + 0.14;
        const along = (x - rock.x) * Math.cos(rock.yaw) - (z - rock.z) * Math.sin(rock.yaw);
        x = rock.x + Math.cos(rock.yaw) * along + nx * side * out;
        z = rock.z - Math.sin(rock.yaw) * along + nz * side * out;
      }
      const y = def.y * MM;
      const geometry = crackGeometries[k];
      const crack = geometry ? this.glow.add(geometry, placeAt(m, x, y, z, look)) : -1;
      if (crack >= 0) this.glow.mesh.setColorAt(crack, CRACK_GLOW);
      return { def, x, y, z, size: def.kind === "glow" ? def.w * MM : Math.max(def.w, def.h) * MM * 0.45, crack, door: doorIndex, interactable: o.interactables.findIndex((it) => it.id === def.at), phase: k * 1.7 };
    });

    // The specials: the golden tin, the hatches, the crew flags' poles.
    this.specs = specialList.map((sp) => {
      const frame = new Matrix4();
      if (sp.kind === "tin") {
        const a = this.solid.add(G.tinBody, placeAt(m, sp.x, sp.y, sp.z, sp.yaw));
        frame.copy(placeAt(m, sp.x, sp.y, sp.z, sp.yaw)).multiply(m2.makeTranslation(0, TIN.h, -TIN.d / 2));
        return { sp, a, b: this.solid.add(G.tinLid, frame), hole: -1, frame, drawn: 0 };
      }
      if (sp.kind === "hatch" && sp.bolted) {
        // Flush in the floor: laid on the ground's slope there (a ramp), not level through it.
        const at = (dx: number, dz: number) => openWorld.standY(chapter.world, Math.round((sp.x + dx) * 1000), Math.round((sp.z + dz) * 1000)) * MM;
        const sx = (at(0.6, 0) - at(-0.6, 0)) / 1.2;
        const sz = (at(0, 0.6) - at(0, -0.6)) / 1.2;
        q.setFromUnitVectors(v.set(0, 1, 0), at2.set(-sx, 1, -sz).normalize()).multiply(q2.setFromEuler(e.set(0, sp.yaw, 0)));
        frame.compose(v.set(sp.x, at(0, 0), sp.z), q, s1.set(1, 1, 1));
        return { sp, a: this.solid.add(G.hatchBolted, frame), b: -1, hole: -1, frame, drawn: 0 };
      }
      if (sp.kind === "hatch") {
        // Set in the wall behind where you stand to use it (its collar runs back into the rock).
        const it = o.interactables[sp.interactable]!;
        const back = (wallDistance(chapter.world, it.pos.x, it.pos.z, it.pos.y, sp.yaw, 2.5) ?? 0.6) - 0.3;
        const hx = sp.x - Math.sin(sp.yaw) * back;
        const hz = sp.z - Math.cos(sp.yaw) * back;
        const a = this.solid.add(G.hatchFrame, placeAt(m, hx, sp.y, hz, sp.yaw));
        const hole = this.glow.add(G.hatchHole, placeAt(m, hx, sp.y, hz, sp.yaw));
        this.glow.mesh.setColorAt(hole, HOLE);
        frame.copy(placeAt(m, hx, sp.y, hz, sp.yaw)).multiply(m2.makeTranslation(0, WALL_HATCH.sill + WALL_HATCH.h, 0));
        return { sp, a, b: this.solid.add(G.hatchLid, frame), hole, frame, drawn: 0 };
      }
      // A crew flag: its pole, the flag furled at its foot on the downwind side.
      const yaw = WIND_YAW + (hash(sp.x, sp.z) - 0.5) * 0.5;
      frame.copy(placeAt(m, sp.x, sp.y, sp.z, yaw));
      const a = this.solid.add(G.flagPole, frame);
      const b = this.solid.add(G.furled, m.copy(frame).multiply(m2.makeTranslation(0.11, FLAG_POLE.foot + 0.55, 0)));
      return { sp, a, b, hole: -1, frame, drawn: 0 };
    });
    this.flags = new FlagCloth(this.specs.filter((x) => x.sp.kind === "crew-flag").length, settings.envIntensity);

    // The airstrip fence: its chain-link (alpha-tested, both sides), the open gate leaf's and the fallen panel's frames.
    for (const g of statics) this.solid.add(g);
    if (fences.runs.length > 0) {
      const linkGeometry = chainLinkGeometry(fences);
      const linkMaterial = new MeshStandardMaterial({ name: "open-objects-chain-link", map: chainLinkTexture(), alphaTest: 0.45, side: DoubleSide, roughness: 0.45, metalness: 0.45, envMapIntensity: settings.envIntensity });
      this.geometries.push(linkGeometry);
      this.materials.push(linkMaterial);
      this.fence = new Mesh(linkGeometry, linkMaterial);
      this.fence.name = "open-objects-chain-link";
      this.fence.castShadow = false;
      this.fence.receiveShadow = settings.shadows;
    } else {
      this.fence = null;
    }

    // Fragments, scrap glints, the glints flying into you, the splinters.
    this.shards = o.fragments.map(() => this.glow.add(G.shard));
    this.glints = Array.from({ length: MAX_DROPS * GLINTS_PER_DROP }, () => this.glow.add(G.glint));
    this.flyers = Array.from({ length: MAX_FLYERS }, () => ({ inst: this.glow.add(G.glint), from: new Vector3(), age: 0, live: false }));
    for (const f of this.flyers) this.glow.mesh.setVisibleAt(f.inst, false);
    this.debris = Array.from({ length: MAX_DEBRIS }, () => ({ inst: this.solid.add(G.debris), x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, axis: 0, age: 0, live: false }));
    for (const d of this.debris) this.solid.mesh.setVisibleAt(d.inst, false);
    for (const g of this.glints) this.glow.mesh.setVisibleAt(g, false);
    this.glints.forEach((g) => this.glow.mesh.setColorAt(g, GLINT));
    this.flyers.forEach((f) => this.glow.mesh.setColorAt(f.inst, GLINT));
    this.shards.forEach((s) => this.glow.mesh.setColorAt(s, SHARD));

    // Scorch under blown barrels.
    const scorchGeometry = new CircleGeometry(1, 20);
    scorchGeometry.rotateX(-Math.PI / 2);
    this.geometries.push(scorchGeometry);
    this.scorchMaterial = new MeshBasicMaterial({ name: "open-objects-scorch", map: blobTexture(), color: new Color("#0e1533"), transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.materials.push(this.scorchMaterial);
    this.scorch = new InstancedMesh(scorchGeometry, this.scorchMaterial, Math.max(1, o.barrels.length));
    this.scorch.name = "open-objects-scorch";
    this.scorch.frustumCulled = false;
    this.scorch.count = 0;
    this.scorch.visible = false;
    this.scorch.renderOrder = 2;

    this.root.name = "open-objects";
    this.root.add(this.solid.mesh, this.glow.mesh, this.beams.mesh, this.halos.mesh, this.smoke.mesh, this.scorch, this.flags.mesh);
    if (this.fence) this.root.add(this.fence);
  }

  /** Draw calls the objects took this frame (at most). */
  get drawCalls(): number {
    return (
      2 +
      (this.beams.mesh.visible ? 1 : 0) +
      (this.halos.count > 0 ? 1 : 0) +
      (this.smoke.count > 0 ? 1 : 0) +
      (this.scorch.count > 0 ? 1 : 0) +
      (this.flags.mesh.visible ? 1 : 0) +
      (this.fenceNear ? 1 : 0)
    );
  }

  /** The fence near enough to be drawn this frame (for the stats). */
  private fenceNear = false;

  update(walker: OpenWalker, camera: { x: number; y: number; z: number }, delta: number): void {
    const dt = Math.min(0.1, Math.max(0, delta));
    const live = !walker.paused;
    if (live) this.time += dt;
    const time = this.time;
    const state = walker.state;
    const o = this.objects;
    const pr = state.props;
    const solid = this.solid.mesh;
    const glow = this.glow.mesh;
    const beams = this.beams.mesh;
    const reduced = this.reducedMotion;
    const fresh = this.state !== state;
    if (fresh) {
      // A new state (a save restored, a restart): no animation into it, no flying scrap.
      this.state = state;
      this.drawnDrops.clear();
      for (const d of pr.drops) this.drawnDrops.add(d);
      o.doors.forEach((d, i) => {
        this.doorDrawn[i] = campaign.doorOpen(d, state) ? 1 : 0;
      });
      this.barrelLitAt.fill(-1);
      this.seenSeq = walker.seq;
      for (const r of this.rocks) r.standing = !this.rockDown(r, state);
      for (const c of this.chunks) {
        c.live = false;
        solid.setVisibleAt(c.inst, false);
      }
    }
    const near = (x: number, z: number, range = this.cull) => (x - camera.x) * (x - camera.x) + (z - camera.z) * (z - camera.z) <= range * range;

    // What happened since last frame.
    for (const ev of walker.log) {
      if (ev.seq <= this.seenSeq) continue;
      if (ev.kind === "crate-break") this.burst(ev.index);
      else if (ev.kind === "explode") this.blast(ev.index);
      else if (ev.kind === "barrel-ignite") this.barrelLitAt[ev.index] = time;
    }
    this.seenSeq = walker.seq;

    // Doors.
    o.doors.forEach((d, i) => {
      const want = campaign.doorOpen(d, state) ? 1 : 0;
      const k = reduced ? want : stepToward(this.doorDrawn[i]!, want, doorRate(d.style), live ? dt : 0);
      this.doorDrawn[i] = k;
    });
    this.leaves.forEach((leaf, k) => {
      const inst = this.leafInst[k]!;
      const shown = this.doorDrawn[leaf.door]!;
      const visible = near(leaf.x, leaf.z, this.cull * 1.5) && !(leaf.swing === 0 && shown >= 1);
      solid.setVisibleAt(inst, visible);
      if (!visible) return;
      leafPose(leaf, smooth(shown), pose);
      solid.setMatrixAt(inst, placeAt(m, pose.x, pose.y, pose.z, pose.yaw));
    });

    // Levers and valves.
    this.handles.forEach((h, k) => {
      const visible = near(h.x, h.z);
      solid.setVisibleAt(this.handleBase[k]!, visible);
      solid.setVisibleAt(this.handleArm[k]!, visible);
      if (!visible) return;
      const on = pr.used[h.interactable] === 1 ? 1 : 0;
      placeAt(m, h.x, h.y, h.z, h.yaw);
      if (h.kind === "lever") {
        this.handleDrawn[k] = reduced ? on : stepToward(this.handleDrawn[k]!, on, 3, live ? dt : 0);
        m.multiply(m2.makeTranslation(0, LEVER.pivot, LEVER.out)).multiply(m2.makeRotationX(leverAngle(this.handleDrawn[k]!)));
        solid.setColorAt(this.handleArm[k]!, tint.copy(LEVER_OFF).lerp(LEVER_ON, this.handleDrawn[k]!));
      } else {
        const want = valveTurn(state, o, h.interactable);
        this.handleTurn[k] = reduced ? want : this.handleTurn[k]! + (want - this.handleTurn[k]!) * (1 - Math.exp(-14 * dt));
        m.multiply(m2.makeTranslation(0, VALVE.y, VALVE.out)).multiply(m2.makeRotationZ(-this.handleTurn[k]!));
        solid.setColorAt(this.handleArm[k]!, on ? VALVE_OPEN : VALVE_SHUT);
      }
      solid.setMatrixAt(this.handleArm[k]!, m);
    });

    // Crates: standing ones drawn.
    o.crates.forEach((c, k) => solid.setVisibleAt(this.crateInst[k]!, pr.crates[k] === 0 && near(c.x * MM, c.z * MM)));

    // Barrels: standing; lit (knocked over, the fuse sputtering at its top); blown (gone, a scorch under it).
    let scorches = 0;
    const rad = o.rules.barrelRadiusMilli * MM;
    const tall = o.rules.barrelHeightMilli * MM;
    o.barrels.forEach((c, k) => {
      const n = pr.barrels[k]!;
      const x = c.x * MM;
      const y = c.y * MM;
      const z = c.z * MM;
      const inst = this.barrelInst[k]!;
      if (n < 0) {
        solid.setVisibleAt(inst, false);
        this.scorch.setMatrixAt(scorches, m.compose(v.set(x, y + 0.04, z), q.identity(), s1.set(2.3, 1, 2.3)));
        scorches += 1;
        return;
      }
      solid.setVisibleAt(inst, near(x, z));
      if (n === 0) {
        if (this.barrelLitAt[k]! >= 0) {
          this.barrelLitAt[k] = -1;
          solid.setMatrixAt(inst, placeAt(m, x, y, z, hash(c.x, c.z) * Math.PI * 2));
        }
        return;
      }
      // Lit: tip over (away from you, more or less: a hashed way), the fuse at its top end.
      if (this.barrelLitAt[k]! < 0) this.barrelLitAt[k] = time - TIP_SECONDS;
      const tip = reduced ? 1 : smooth((time - this.barrelLitAt[k]!) / TIP_SECONDS);
      const dir = hash(c.z, c.x) * Math.PI * 2;
      const a = (Math.PI / 2) * tip;
      q.setFromEuler(e.set(a, dir, 0, "YXZ"));
      solid.setMatrixAt(inst, m.compose(v.set(x, y + rad * Math.sin(a), z), q, s1.set(1, 1, 1)));
      at.set(0, tall, 0).applyQuaternion(q).add(v);
      if (live) {
        const flicker = 0.55 + 0.45 * Math.abs(Math.sin(time * 37 + k * 1.7)) * (0.6 + 0.4 * hash(Math.floor(time * 30), k));
        this.fuses.push(at.x, at.y + 0.05, at.z, flicker);
        this.sparkOwed += dt * (reduced ? 10 : 26);
        while (this.sparkOwed >= 1) {
          this.sparkOwed -= 1;
          this.smoke.spark(at, Math.random());
        }
      }
    });
    this.scorch.count = scorches;
    this.scorch.visible = scorches > 0;
    if (scorches > 0) this.scorch.instanceMatrix.needsUpdate = true;

    // Caches: the lid opens once searched; consoles' screens dim once heard.
    for (const c of this.caches) {
      const visible = near(c.x, c.z);
      solid.setVisibleAt(c.body, visible);
      solid.setVisibleAt(c.lid, visible);
      if (!visible) continue;
      const want = pr.used[c.interactable] === 1 ? 1 : 0;
      const held = state.hold.target === c.interactable ? Math.min(1, state.hold.ticks / Math.max(1, o.interactables[c.interactable]!.holdTicks ?? 1)) * 0.12 : 0;
      c.open = reduced ? want : stepToward(c.open, Math.max(want, held), 2.6, live ? dt : 0);
      placeAt(m, c.x, c.y, c.z, c.yaw).multiply(m2.makeTranslation(0, CACHE.h, -CACHE.d / 2)).multiply(m2.makeRotationX(-LID_OPEN * smooth(c.open)));
      solid.setMatrixAt(c.lid, m);
    }
    for (const c of this.consoles) {
      const visible = near(c.x, c.z);
      solid.setVisibleAt(c.body, visible);
      glow.setVisibleAt(c.screen, visible);
      if (!visible) continue;
      const heard = pr.used[c.interactable] === 1;
      const pulse = heard ? 1 : 0.75 + 0.25 * Math.sin(time * 3 + c.x);
      glow.setColorAt(c.screen, tint.copy(heard ? SCREEN_HEARD : SCREEN_NEW).multiplyScalar(pulse));
    }

    // Halos this frame (rebuilt).
    this.halos.begin();
    for (let i = 0; i < this.fuses.length; i += 4) this.halos.add(this.fuses[i]!, this.fuses[i + 1]!, this.fuses[i + 2]!, 0.55 * this.fuses[i + 3]!, FUSE, 0.9 * this.fuses[i + 3]!);
    this.fuses.length = 0;

    // Beacons.
    let beamsOn = 0;
    for (const b of this.beacons) {
      const lit = pr.used[b.interactable] === 1;
      b.glow = reduced ? (lit ? 1 : 0) : stepToward(b.glow, lit ? 1 : 0, 1.2, live ? dt : 0);
      glow.setColorAt(b.lamp, tint.copy(LAMP_UNLIT).lerp(LAMP_LIT, b.glow));
      beams.setVisibleAt(b.beam, b.glow > 0.01);
      if (b.glow > 0.01) {
        beamsOn += 1;
        beams.setColorAt(b.beam, tint.copy(BEAM_GOLD).multiplyScalar(b.glow * (reduced ? 1 : 0.88 + 0.12 * Math.sin(time * 2 + b.x))));
        this.halos.add(b.x, b.y + BEACON_LAMP_Y, b.z, 2.2, LAMP_HALO, 0.8 * b.glow);
      } else {
        // Unlit: a dim red ember that breathes.
        this.halos.add(b.x, b.y + BEACON_LAMP_Y, b.z, 0.9, MAST_RED, 0.18 + (reduced ? 0 : 0.08 * Math.sin(time * 1.6 + b.z)));
      }
    }

    // Lights by their flags.
    for (const l of this.lights) {
      const on = campaign.hasFlag(state.flags, l.def.flag);
      if (l.kind === "cave") continue;
      glow.setColorAt(l.lens, l.kind === "mast" ? (on ? MAST_RED : LENS_OFF) : on ? LENS_ON : LENS_OFF);
      if (l.cone >= 0) {
        beams.setVisibleAt(l.cone, on);
        if (on) {
          beamsOn += 1;
          if (l.kind === "lighthouse") {
            // The lamp's beam sweeps round (still under reduced motion: it points out to sea).
            beams.setMatrixAt(l.cone, placeAt(m, l.x, l.y, l.z, reduced ? Math.PI * 0.75 : time * 0.6));
            beams.setColorAt(l.cone, LIGHTHOUSE);
          } else {
            beams.setColorAt(l.cone, FLOOD_WARM);
          }
        }
      }
      if (on) {
        const blink = l.kind === "mast" && !reduced ? (Math.sin(time * 3.2) > 0 ? 1 : 0.25) : 1;
        this.halos.add(l.x, l.y + (l.kind === "flood" ? 0.5 : 0), l.z, l.kind === "lighthouse" ? 3 : l.kind === "flood" ? 0.85 : 1, l.kind === "mast" ? MAST_RED : LENS_ON, (l.kind === "flood" ? 0.55 : 0.7) * blink);
      }
    }
    beams.visible = beamsOn > 0;

    this.updateLate(state, camera, time, live ? dt : 0, fresh, near);

    // Lifts' power lamps, riding their cars.
    this.liftLamps.forEach((l, i) => {
      const f = l.frame;
      const floor = l.bottom + walker.liftDrawn(i) * MM;
      const cos = Math.cos(f.yaw);
      const sin = Math.sin(f.yaw);
      // The car's local (lx, lz) turned by its yaw (rotation.y).
      const x = f.x + f.lx * cos + f.lz * sin;
      const z = f.z - f.lx * sin + f.lz * cos;
      const visible = near(x, z);
      glow.setVisibleAt(l.inst, visible);
      if (!visible) return;
      const powered = campaign.liftPowered(o, state, i);
      glow.setMatrixAt(l.inst, placeAt(m, x, floor + 1.45, z, 0));
      const blink = powered || reduced ? 1 : Math.sin(time * 5) > 0 ? 1 : 0.2;
      glow.setColorAt(l.inst, tint.copy(powered ? POWER_ON : POWER_OFF).multiplyScalar(blink));
    });

    // Fragments: turning, bobbing, a soft cyan glow.
    o.fragments.forEach((f, k) => {
      const inst = this.shards[k]!;
      const x = f.x * MM;
      const z = f.z * MM;
      const visible = pr.fragments[k] === 0 && near(x, z, this.cull * 1.3);
      glow.setVisibleAt(inst, visible);
      if (!visible) return;
      const bob = reduced ? 0 : Math.sin(time * 2.1 + k) * 0.12;
      const y = f.y * MM + 1.0 + bob;
      glow.setMatrixAt(inst, placeAt(m, x, y, z, reduced ? k : time * 1.7 + k));
      this.halos.add(x, y, z, 1.1, SHARD_HALO, 0.55 + (reduced ? 0 : 0.15 * Math.sin(time * 3 + k)));
    });

    // Scrap lying where crates broke: three glints each; one gone (picked up) flies into you.
    const feet = walker.drawn(this.dropFeet);
    const drops = pr.drops;
    for (const d of this.drawnDrops) {
      if (drops.includes(d)) continue;
      this.drawnDrops.delete(d);
      if (!fresh) this.fly(d);
    }
    let g = 0;
    for (const d of drops) {
      this.drawnDrops.add(d);
      const x = d.x * MM;
      const y = d.y * MM;
      const z = d.z * MM;
      if (g + GLINTS_PER_DROP > this.glints.length || !near(x, z)) continue;
      for (let n = 0; n < GLINTS_PER_DROP; n += 1) {
        const a = (reduced ? 0 : time * 2.4) + n * ((Math.PI * 2) / GLINTS_PER_DROP) + x;
        const gy = y + 0.32 + (reduced ? 0 : 0.07 * Math.sin(time * 4 + n * 2));
        const inst = this.glints[g]!;
        glow.setVisibleAt(inst, true);
        glow.setMatrixAt(inst, placeAt(m, x + Math.cos(a) * 0.28, gy, z + Math.sin(a) * 0.28, reduced ? 0 : time * 5 + n));
        g += 1;
      }
      this.halos.add(x, y + 0.35, z, 0.75, GLINT, 0.35 + (reduced ? 0 : 0.15 * Math.sin(time * 6 + x)));
    }
    for (; g < this.glints.length; g += 1) glow.setVisibleAt(this.glints[g]!, false);
    for (const f of this.flyers) {
      if (!f.live) continue;
      if (live) f.age += dt;
      const t = Math.min(1, f.age / FLY_SECONDS);
      if (t >= 1) {
        f.live = false;
        glow.setVisibleAt(f.inst, false);
        continue;
      }
      const k = t * t;
      const x = f.from.x + (feet.x - f.from.x) * k;
      const z = f.from.z + (feet.z - f.from.z) * k;
      const y = f.from.y + (feet.y + 1.1 - f.from.y) * k + Math.sin(Math.PI * t) * 0.7;
      glow.setMatrixAt(f.inst, placeAt(m, x, y, z, time * 9, 1 - 0.5 * t));
      this.halos.add(x, y, z, 0.45, GLINT, 0.7 * (1 - t));
    }

    // Splinters.
    for (const d of this.debris) {
      if (!d.live) continue;
      if (live) {
        d.age += dt;
        d.vy -= 9.8 * dt;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.z += d.vz * dt;
      }
      const t = d.age / DEBRIS_SECONDS;
      if (t >= 1) {
        d.live = false;
        solid.setVisibleAt(d.inst, false);
        continue;
      }
      q.setFromEuler(e.set(d.age * d.spin, d.axis, d.age * d.spin * 0.6));
      const scale = t < 0.75 ? 1 : 1 - (t - 0.75) / 0.25;
      solid.setMatrixAt(d.inst, m.compose(v.set(d.x, d.y, d.z), q, s1.setScalar(Math.max(0.01, scale))));
    }

    // Blasts: a flash and a fireball.
    for (let i = this.blasts.length - 1; i >= 0; i -= 1) {
      const b = this.blasts[i]!;
      if (live) b.age += dt;
      if (b.age > 0.7) {
        this.blasts.splice(i, 1);
        continue;
      }
      if (b.age < 0.16) this.halos.add(b.x, b.y + 1, b.z, 9 + 6 * b.age, FLASH, 1 - b.age / 0.16);
      const k = Math.min(1, b.age / 0.7);
      this.halos.add(b.x, b.y + 1 + k * 1.5, b.z, 2.5 + 4 * (1 - (1 - k) * (1 - k)), FIREBALL, 0.95 * (1 - k));
    }

    this.halos.end();
    this.smoke.reducedMotion = reduced;
    if (live) this.smoke.update(dt);
  }

  /** A cracked wall is down: its door open, or its link flag set (a blast reached it; the door opens as the objects settle). */
  private rockDown(r: Rock, state: campaign.CampaignWorldState): boolean {
    const d = this.objects.doors[r.rock.door]!;
    return campaign.doorOpen(d, state) || (d.link !== null && campaign.hasFlag(state.flags, d.link));
  }

  /** The late objects each frame: the cracked walls and their fall, the hints, the cave lamps, the specials and the crew flags. */
  private updateLate(state: campaign.CampaignWorldState, camera: { x: number; y: number; z: number }, time: number, dt: number, fresh: boolean, near: (x: number, z: number, range?: number) => boolean): void {
    const o = this.objects;
    const pr = state.props;
    const solid = this.solid.mesh;
    const glow = this.glow.mesh;
    const reduced = this.reducedMotion;

    // Cracked walls: standing until a blast brings them down (chunks and dust), rubble after.
    for (const r of this.rocks) {
      const down = this.rockDown(r, state);
      if (down && r.standing && !fresh) this.crumble(r.rock);
      r.standing = !down;
      const visible = near(r.rock.x, r.rock.z, this.cull * 1.5);
      solid.setVisibleAt(r.body, visible && r.standing);
      solid.setVisibleAt(r.rubble, visible && !r.standing);
    }
    for (const c of this.chunks) {
      if (!c.live) continue;
      c.age += dt;
      if (c.y > c.floor || c.vy > 0) {
        c.vy -= 9.8 * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.z += c.vz * dt;
        if (c.y <= c.floor && c.vy < 0) {
          // A bounce, then it settles.
          c.y = c.floor;
          c.vy = Math.abs(c.vy) > 2.5 ? -c.vy * 0.3 : 0;
          c.vx *= 0.45;
          c.vz *= 0.45;
          c.spin *= 0.4;
        }
      }
      const t = c.age / CHUNK_SECONDS;
      if (t >= 1) {
        c.live = false;
        solid.setVisibleAt(c.inst, false);
        continue;
      }
      q.setFromEuler(e.set(c.age * c.spin, c.axis, c.age * c.spin * 0.7));
      // Settled ones sink into the rubble as they go.
      const scale = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
      solid.setMatrixAt(c.inst, m.compose(v.set(c.x, c.y - (1 - scale) * 0.3, c.z), q, s1.setScalar(Math.max(0.01, scale))));
    }

    // Hints: while their secret is shut, a faint warm breathing (the crack's lines and a seep along them, the glows).
    for (const h of this.hints) {
      const shut = h.door >= 0 ? this.rocks.some((r) => r.rock.door === h.door && r.standing) : h.interactable < 0 || pr.used[h.interactable] !== 1;
      const shown = shut && near(h.x, h.z, 90);
      if (h.crack >= 0) glow.setVisibleAt(h.crack, shown);
      if (!shown) continue;
      const pulse = reduced ? 0.7 : hintPulse(time, h.phase);
      if (h.crack >= 0) {
        glow.setColorAt(h.crack, tint.copy(CRACK_GLOW).multiplyScalar(0.55 + 0.45 * pulse));
        this.halos.add(h.x, h.y, h.z, h.size, SEEP, 0.16 * pulse);
      } else {
        this.halos.add(h.x, h.y, h.z, h.size, SEEP, 0.34 * pulse);
      }
    }

    // Cave lamps: warm once their light's flag is set (the valve), a soft halo each.
    for (const l of this.caveLamps) {
      const visible = near(l.x, l.z);
      solid.setVisibleAt(l.inst, visible);
      glow.setVisibleAt(l.bulb, visible);
      if (!visible) continue;
      const on = campaign.hasFlag(state.flags, this.lights[l.light]!.def.flag);
      const flicker = on && !reduced ? 0.92 + 0.08 * Math.sin(time * 13 + l.x * 3) * Math.sin(time * 7.3 + l.z) : 1;
      glow.setColorAt(l.bulb, on ? tint.copy(CAVE_LAMP_ON).multiplyScalar(flicker) : CAVE_LAMP_OFF);
      if (on) {
        this.halos.add(l.x, l.y, l.z, 0.7, LAMP_HALO, 0.75 * flicker);
        this.halos.add(l.x, l.y - 0.4, l.z, 2.6, LAMP_HALO, 0.14 * flicker);
      }
    }

    // The specials.
    let flags = 0;
    for (const x of this.specs) {
      const sp = x.sp;
      const visible = near(sp.x, sp.z);
      solid.setVisibleAt(x.a, visible);
      if (x.hole >= 0) glow.setVisibleAt(x.hole, visible);
      if (sp.kind === "crew-flag") {
        const want = flagRaise(state, o, sp.interactable);
        x.drawn = reduced || fresh ? want : stepToward(x.drawn, want, FLAG_RATE, dt);
        const k = x.drawn;
        // Furled at the foot until it starts up; the cloth climbs and opens out as it goes.
        solid.setVisibleAt(x.b, visible && k < 0.08);
        if (!visible || k < 0.02) continue;
        const top = FLAG_POLE.foot + 1.1 + (FLAG_POLE.h - 0.08 - FLAG_POLE.foot - 1.1) * smooth(k);
        m.copy(x.frame).multiply(m2.makeTranslation(0.05, top, 0)).multiply(m2.makeScale(0.18 + 0.82 * smooth(k), 0.5 + 0.5 * smooth(k), 1));
        this.flags.set(flags, m, reduced ? 0 : 0.25 + 0.75 * k * k, hash(sp.x, sp.z) * 6.28);
        flags += 1;
        continue;
      }
      if (x.b < 0) continue;
      solid.setVisibleAt(x.b, visible);
      if (!visible) continue;
      if (sp.kind === "tin") {
        const it = o.interactables[sp.interactable]!;
        const want = pr.used[sp.interactable] === 1 ? 1 : 0;
        const held = state.hold.target === sp.interactable ? Math.min(1, state.hold.ticks / Math.max(1, it.holdTicks ?? 1)) * 0.12 : 0;
        x.drawn = reduced || fresh ? Math.max(want, held) : stepToward(x.drawn, Math.max(want, held), 2.2, dt);
        solid.setMatrixAt(x.b, m.copy(x.frame).multiply(m2.makeRotationX(-LID_OPEN * smooth(x.drawn))));
        // Unopened, a slow gold glint on its lid.
        if (want === 0) this.halos.add(sp.x, sp.y + TIN.h + 0.15, sp.z, 0.55, TIN_GLINT, reduced ? 0.25 : 0.12 + 0.18 * hintPulse(time * 1.3, sp.x));
      } else {
        const want = hatchOpen(state, o, sp) ? 1 : 0;
        x.drawn = reduced || fresh ? want : stepToward(x.drawn, want, 1.2, dt);
        solid.setMatrixAt(x.b, m.copy(x.frame).multiply(m2.makeRotationX(-HATCH_OPEN * smooth(x.drawn))));
      }
    }
    this.flags.clock = time;
    this.flags.end(flags);
    this.fenceNear = this.fence !== null && near(this.fence.geometry.boundingSphere!.center.x, this.fence.geometry.boundingSphere!.center.z, this.cull + this.fence.geometry.boundingSphere!.radius);
    if (this.fence) this.fence.visible = this.fenceNear;
    void camera;
  }

  /** A cracked wall came down: chunks tumble out both ways, dust and a dark cloud. */
  private crumble(r: CrackedRock): void {
    const red = this.reducedMotion;
    const nx = Math.sin(r.yaw);
    const nz = Math.cos(r.yaw);
    const ux = Math.cos(r.yaw);
    const uz = -Math.sin(r.yaw);
    let n = 0;
    for (const c of this.chunks) {
      if (c.live) continue;
      const k = n;
      const along = (hash(k, 3) - 0.5) * r.w;
      const up = 0.4 + hash(k, 5) * (r.h - 0.6);
      const side = hash(k, 7) < 0.5 ? -1 : 1;
      const out = 1.2 + hash(k, 9) * 3.2;
      Object.assign(c, {
        x: r.x + ux * along,
        y: r.y + up,
        z: r.z + uz * along,
        vx: nx * side * out + ux * (hash(k, 11) - 0.5) * 2,
        vy: 1 + hash(k, 13) * 3,
        vz: nz * side * out + uz * (hash(k, 11) - 0.5) * 2,
        floor: r.y + 0.15,
        spin: 3 + hash(k, 17) * 7,
        axis: hash(k, 19) * 6.28,
        age: hash(k, 23) * 0.15,
        live: true,
      });
      this.solid.mesh.setVisibleAt(c.inst, true);
      n += 1;
      if (n >= (red ? 6 : MAX_CHUNKS)) break;
    }
    for (let i = 0; i < (red ? 3 : 8); i += 1) {
      at.set(r.x + ux * (hash(i, 29) - 0.5) * r.w, r.y + 0.3 + hash(i, 31) * r.h * 0.7, r.z + uz * (hash(i, 29) - 0.5) * r.w);
      this.smoke.impact(at, red ? 2 : 5);
    }
    for (let i = 0; i < (red ? 2 : 5); i += 1) {
      at.set(r.x + ux * (hash(i, 37) - 0.5) * r.w * 0.8, r.y + 0.5, r.z + uz * (hash(i, 37) - 0.5) * r.w * 0.8);
      this.smoke.cloud(at, i / 5);
    }
  }

  /** A crate broke: splinters fly, dust bursts. */
  private burst(k: number): void {
    const c = this.objects.crates[k];
    if (!c) return;
    const x = c.x * MM;
    const y = c.y * MM + 0.5;
    const z = c.z * MM;
    at.set(x, y, z);
    this.smoke.impact(at, this.reducedMotion ? 3 : 7);
    let spawned = 0;
    for (const d of this.debris) {
      if (d.live) continue;
      const a = hash(k, spawned) * Math.PI * 2;
      const out = 2.2 + hash(spawned, k) * 2.5;
      Object.assign(d, { x, y, z, vx: Math.cos(a) * out, vy: 2.5 + hash(k + spawned, 7) * 3.5, vz: Math.sin(a) * out, spin: 6 + hash(spawned, 11) * 10, axis: a, age: 0, live: true });
      this.solid.mesh.setVisibleAt(d.inst, true);
      spawned += 1;
      if (spawned >= (this.reducedMotion ? 4 : 9)) break;
    }
  }

  /** A barrel blew: flames, a dark cloud, sparks, a flash and a fireball. */
  private blast(k: number): void {
    const c = this.objects.barrels[k];
    if (!c) return;
    const x = c.x * MM;
    const y = c.y * MM;
    const z = c.z * MM;
    at.set(x, y, z);
    const r = this.reducedMotion;
    const cores = r ? 3 : 7;
    for (let i = 0; i < cores; i += 1) this.smoke.flame(at, i / cores, true);
    for (let i = 0; i < (r ? 5 : 12); i += 1) this.smoke.flame(at, i / 12, false);
    for (let i = 0; i < (r ? 2 : 5); i += 1) this.smoke.cloud(at, i / 5);
    at.y += 0.6;
    for (let i = 0; i < (r ? 5 : 14); i += 1) this.smoke.spark(at, i / 14);
    this.blasts.push({ x, y, z, age: 0 });
  }

  /** Scrap picked up: its glints fly into you. */
  private fly(d: campaign.Drop): void {
    let n = 0;
    for (const f of this.flyers) {
      if (f.live) continue;
      f.live = true;
      f.age = n * 0.05;
      f.from.set(d.x * MM + Math.cos(n * 2.1) * 0.28, d.y * MM + 0.32, d.z * MM + Math.sin(n * 2.1) * 0.28);
      this.glow.mesh.setVisibleAt(f.inst, true);
      n += 1;
      if (n >= GLINTS_PER_DROP) break;
    }
  }

  dispose(): void {
    this.solid.mesh.dispose();
    this.glow.mesh.dispose();
    this.beams.mesh.dispose();
    this.halos.dispose();
    this.smoke.dispose();
    this.scorch.dispose();
    this.scorchMaterial.map?.dispose();
    this.flags.dispose();
    (this.fence?.material as MeshStandardMaterial | undefined)?.map?.dispose();
    for (const material of this.materials) material.dispose();
    for (const geometry of this.geometries) geometry.dispose();
  }
}
