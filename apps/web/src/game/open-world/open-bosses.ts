/**
 * The open world's bosses as drawn (game-core campaign/bosses.ts: state.bosses over state.foes,
 * read every frame from the walker, drawn between its 60 Hz ticks), and their arenas' furniture.
 * Outside React (OpenBosses mounts it). Their bodies are built in ice-parts.ts; the Bulwarks are
 * open-foes.ts's (a heavier golem); the telegraphs (arcs, lanes, circles) and the bosses' shadows
 * are open-foes.ts's decals. In the engine the Frostwarden is "dockwarden", the Frosttusk
 * "haulback", a boulder a "container".
 *
 *   solid   one BatchedMesh (one draw call), lit: the Frostwarden (torso, head, upper arms,
 *           forearms and legs posed per move, boss-view.ts wardenPose; the vein of ice down its
 *           back, torn in phase 2), the Frosttusk (one body, four legs that walk with the ground
 *           it covers, the boulder on its tusks), the boulders it throws (hanging high over their
 *           circles, falling, standing while the sim keeps them, sinking when they go), the Rocket
 *           Dock's vent grates and its two seals (posts and a header across each ramp's foot; a
 *           hazard-striped steel shutter that drops when the fight is on and rolls up after). A
 *           hit flashes the parts; an overheated Frosttusk's edges glow red-hot; the boss you're
 *           locked on to gets a rim light; a fallen boss fades out dithered, and the Frosttusk
 *           goes see-through while the camera is inside it.
 *   glow    one BatchedMesh, unlit: the Frostwarden's core, eyes and three runes (its armour pips:
 *           lit while the relay feed holds them), the Frosttusk's eyes and the cracks along its
 *           spine (red-hot when it overheats), the vent grates' inserts heating up over a tell,
 *           the seals' warning lamps and the light along a shut shutter.
 *   smoke   the island's SmokeField: steam, fire, dust (charges, wheels, landings, slams), smoke.
 *   fx      one additive draw: sparks, glows, the vents' columns, the armour's shimmer, a sweep's
 *           trail.
 *
 * Four draw calls at most.
 */
import { campaign } from "@lofi/game-core";
import { Color, Group, Matrix4, MeshStandardMaterial, Quaternion, Vector3, Vector4, Euler, type BufferGeometry, type Material } from "three";
import { MeshBuilder, box, cylinder, roundedBox, sphere, xf, type Paint } from "@/game/scene/builder";
import { SmokeField } from "@/game/scene/smoke";
import {
  BOSS_DEAD_SECONDS,
  HOIST_CARRY,
  bossModeTicks,
  bossProgress,
  containerDrop,
  containerSink,
  freshWardenPose,
  haulbackPose,
  sealShutter,
  wardenPose,
  type FrosttuskInput,
  type FrosttuskPose,
  type WardenInput,
  type WardenPose,
} from "./boss-view";
import { BAYER_GLSL, Batch, FX_IDLE, FxField, glowMaterial, joint } from "./open-foes";
import { TUSKER, tusker, warden } from "./ice-parts";
import type { OpenSettings } from "./settings";
import type { FoePose, OpenWalker } from "./walker";

type Chapter = campaign.ChapterWorld;

const MM = 0.001;
const IDENTITY = new Matrix4();

/* ------------------------------------------------------------------ the look */

/** The dock's own ironwork (the vents, the seals). */
const ARMOR = "#293661";
const ARMOR_HI = "#374672";
const FRAME = "#111a3e";
const TRIM = "#51618e";
const CORAL = "#ff604f";
const HAZARD_Y = "#ffc710";
const HAZARD_K = "#131d43";
const CONCRETE_DARK = "#293762";
/** The boulders come in this many shapes. */
const BOULDERS = 3;

const WHITE = "#fafcff";
/** Their eyes and the Frostwarden's core. */
const CORE = new Color("#ff6c5c");
const RELAY = new Color("#ffcac4");
const RELAY_OFF = new Color("#1a254e");
const LAMP = new Color("#ffce2e");
const HEAT = new Color("#ff321c");
const CORAL_GLOW = new Color(CORAL);
const FIRE = [new Color("#ffdc6a"), new Color("#ff8a2b"), new Color("#ff5a1f")];
const STEAM = new Color("#dde3f0");
const STEAM_DIM = new Color("#a4b1d2");
const DUST = new Color("#afbcd9");
const SMOKE_DARK = new Color("#24315b");
const SPARK_WHITE = new Color("#f4f7fc");
const SPARK_HOT = new Color("#ffd447");
const SHIMMER = new Color("#ffddd9");
/** The rim light on the boss you're locked on to (a pale coral). */
const LOCK_RIM = new Color("#ffccc7").multiplyScalar(0.75);
const CLANK = new Color("#7b8ab2");

/** Diagonal hazard stripes (yellow and black) by position. */
function hazard(width = 0.32): Paint {
  return stripes(HAZARD_Y, HAZARD_K, width);
}

/** Diagonal stripes of two colours by position. */
function stripes(a: string, b: string, width = 0.32): Paint {
  const ca = new Color(a);
  const cb = new Color(b);
  return (p) => (((((p.x + p.y + p.z * 0.5) / width) % 2) + 2) % 2 < 1 ? ca : cb);
}

/* ------------------------------------------------------------------ builders */

function rb(b: MeshBuilder, x: number, y: number, z: number, w: number, h: number, d: number, paint: Paint, r = 0.05, rot: [number, number, number] = [0, 0, 0]): void {
  b.add(roundedBox(w, h, d, Math.min(r, w / 2.2, h / 2.2, d / 2.2), 1), xf(IDENTITY, { p: [x, y, z], r: rot }), paint);
}

function bx(b: MeshBuilder, x: number, y: number, z: number, w: number, h: number, d: number, paint: Paint, rot: [number, number, number] = [0, 0, 0]): void {
  b.add(box(), xf(IDENTITY, { p: [x, y, z], r: rot, s: [w, h, d] }), paint);
}

function col(b: MeshBuilder, x: number, y: number, z: number, radius: number, h: number, paint: Paint, segments = 12, rot: [number, number, number] = [0, 0, 0]): void {
  b.add(cylinder(segments), xf(IDENTITY, { p: [x, y, z], r: rot, s: [radius, h, radius] }), paint);
}

/* ---------------- the Frostwarden (model units: the story guardian's; WARDEN_SCALE to metres) */

/** The Frostwarden is the story guardian's model at this scale (about 6.1 m to its crest). */
const WARDEN_SCALE = 0.88;
/** Its frames (model units): the waist over its feet, the hips, the shoulders and neck over the waist, the elbow under the shoulder, a leg's length. */
const WK = { waist: 2.6, hipX: 1, hipY: 2.7, shoulderX: 2, shoulderY: 2.3, neckY: 3.45, neckZ: 0.25, elbow: 1.6, leg: 2.7 };
/** Where (waist frame) the relay plates sit, the core, the fuel line's tear, the back stacks. */
const RELAY_PLATES: readonly [number, number, number][] = [
  [-0.85, 2.58, 1.15],
  [0, 2.66, 1.15],
  [0.85, 2.58, 1.15],
];
const CORE_AT: [number, number, number] = [0, 1.6, 1.42];
const TEAR_AT: [number, number, number] = [1.45, 0.45, -1.35];
const STACKS: readonly [number, number, number][] = [
  [-0.75, 3.1, -1.05],
  [0.75, 3.1, -1.05],
];

/** The Frosttusk's bulk (m): half its width and length, its shoulders' height. */
const BULK = { x: 2.3, z: 2.55, top: 6 } as const;
/** The boulders it throws are this big (m). */
const BOULDER = 2.6;

/* ---------------- the vents, the seals */

/** A vent grate set in the dock's floor (radius 1.1 m). */
function grateGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  b.add(cylinder(24, 1, 1, true), xf(IDENTITY, { p: [0, 0.03, 0], s: [1.15, 0.08, 1.15] }), FRAME);
  b.add(cylinder(24), xf(IDENTITY, { p: [0, 0.035, 0], s: [1.22, 0.04, 1.22] }), CONCRETE_DARK);
  for (let k = -3; k <= 3; k += 1) {
    const half = Math.sqrt(Math.max(0, 1.1 * 1.1 - (k * 0.28) ** 2));
    bx(b, k * 0.28, 0.075, 0, 0.07, 0.05, half * 2, TRIM);
  }
  bx(b, 0, 0.08, 0, 2.1, 0.05, 0.08, TRIM);
  return b.build();
}

/** The glowing insert under a grate's bars. */
function grateGlow(): BufferGeometry {
  const b = new MeshBuilder();
  b.add(cylinder(24), xf(IDENTITY, { p: [0, 0.055, 0], s: [1.05, 0.02, 1.05] }), WHITE);
  return b.build();
}

/** A seal's frame (its centre on the floor at the origin, across x): two posts, a header with the shutter's drum. */
const SEAL = { half: 6, top: 6.6, post: 0.7 };

function sealFrame(): BufferGeometry {
  const b = new MeshBuilder();
  for (const sx of [-1, 1]) {
    rb(b, sx * (SEAL.half + SEAL.post / 2), (SEAL.top + 0.9) / 2, 0, SEAL.post, SEAL.top + 0.9, 1.3, ARMOR, 0.06);
    bx(b, sx * (SEAL.half + 0.02), SEAL.top / 2, 0, 0.06, SEAL.top, 0.5, FRAME);
    bx(b, sx * (SEAL.half + SEAL.post / 2), 1.0, 0, SEAL.post + 0.04, 1.6, 1.34, hazard(0.3));
  }
  rb(b, 0, SEAL.top + 0.45, 0, 2 * SEAL.half + 2 * SEAL.post, 0.9, 1.4, ARMOR_HI, 0.06);
  rb(b, 0, SEAL.top + 0.45, 0.71, 2 * SEAL.half, 0.1, 0.03, CORAL, 0.01);
  col(b, 0, SEAL.top + 0.35, 0, 0.42, 2 * SEAL.half, FRAME, 14, [0, 0, Math.PI / 2]);
  return b.build();
}

/** The shutter's slab: 1 m tall (scaled to its drop), corrugated, from its top at the origin down. */
function sealSlab(): BufferGeometry {
  const b = new MeshBuilder();
  const w = 2 * SEAL.half;
  bx(b, 0, -0.5, 0, w, 1, 0.12, TRIM);
  for (let k = 0; k < 40; k += 1) bx(b, -w / 2 + 0.15 + k * 0.3, -0.5, 0, 0.12, 1, 0.2, ARMOR_HI);
  return b.build();
}

/** Its bottom bar: chevrons in hazard yellow and black, the floor seal under it. */
function sealBar(): BufferGeometry {
  const b = new MeshBuilder();
  const w = 2 * SEAL.half;
  bx(b, 0, 0.32, 0, w, 0.52, 0.32, hazard(0.45));
  bx(b, 0, 0.03, 0, w, 0.06, 0.36, FRAME);
  return b.build();
}

function lampGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  b.add(sphere(1), xf(IDENTITY, { s: [0.22, 0.22, 0.22] }), WHITE);
  return b.build();
}

function stripGeometry(): BufferGeometry {
  const b = new MeshBuilder();
  bx(b, 0, 0.62, 0, 2 * SEAL.half - 0.2, 0.08, 0.36, WHITE);
  return b.build();
}

/* ------------------------------------------------------------------ materials */

/**
 * The parts' material: the vertex colours lit; the instance's colour is no colour but (fade,
 * flash, heat, 1 - rim): fade under 1 dithers it out, flash adds a pale emissive, heat a red-hot
 * glow along the edges and silhouette only (the Frosttusk overheated keeps its paint), and a rim
 * under 1 a pale coral rim light (the boss you're locked on to).
 */
function solidMaterial(settings: OpenSettings): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ name: "open-bosses", vertexColors: true, roughness: 0.7, metalness: 0, envMapIntensity: settings.envIntensity * 0.8 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uFlash = { value: new Color("#e8edf6") };
    shader.uniforms.uHeat = { value: HEAT.clone().multiplyScalar(0.9) };
    shader.uniforms.uRim = { value: LOCK_RIM.clone() };
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec4 vFx;").replace(
      "#include <color_vertex>",
      /* glsl */ `
      #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
        vColor = vec4( 1.0 );
      #endif
      #ifdef USE_COLOR
        vColor.rgb *= color;
      #endif
      #ifdef USE_BATCHING_COLOR
        vFx = getBatchingColor( getIndirectIndex( gl_DrawID ) );
      #else
        vFx = vec4( 1.0, 0.0, 0.0, 1.0 );
      #endif
      `,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec4 vFx;\nuniform vec3 uFlash;\nuniform vec3 uHeat;\nuniform vec3 uRim;\n${BAYER_GLSL}`)
      .replace("#include <color_fragment>", "#include <color_fragment>\nif ( vFx.x < 0.999 && foeBayer( gl_FragCoord.xy ) > vFx.x ) discard;")
      .replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `#include <emissivemap_fragment>
        float edge = 1.0 - abs( dot( normal, normalize( vViewPosition ) ) );
        totalEmissiveRadiance += uFlash * vFx.y;
        float edge2 = edge * edge;
        totalEmissiveRadiance += uHeat * vFx.z * ( 0.01 + 1.8 * edge2 * edge2 * edge );
        totalEmissiveRadiance += uRim * ( 1.0 - vFx.w ) * ( 0.04 + 1.1 * edge * edge );`,
      );
  };
  m.customProgramCacheKey = () => "open-bosses-solid-v4";
  return m;
}

/* ------------------------------------------------------------------ per boss, the client's own */

interface BossClient {
  mode: campaign.FoeMode;
  since: number;
  hitAt: number;
  deadAt: number;
  px: number;
  pz: number;
  gait: number;
  speed: number;
  /** Speed along its facing last frame and its change (m/s, m/s²). */
  fwd: number;
  accel: number;
  /** The wheels' turn (radians), the last dust, steam, sparks. */
  wheel: number;
  dustAt: number;
  steamAt: number;
  sparkAt: number;
  sprayAt: number;
  /** The relay plates: when each went out or came back (s), and how many were lit last frame. */
  plateAt: number[];
  lit: number;
  /** The lock's rim light (0..1, eased), and how solid it's drawn with the camera inside it (1: solid). */
  rim: number;
  solid: number;
}

function freshClient(): BossClient {
  return { mode: "idle", since: 0, hitAt: -10, deadAt: -1, px: 0, pz: 0, gait: 0, speed: 0, fwd: 0, accel: 0, wheel: 0, dustAt: -10, steamAt: -10, sparkAt: -10, sprayAt: -10, plateAt: [-10, -10, -10], lit: -1, rim: 0, solid: 1 };
}

/** The rim light's ease (per second), the Frosttusk drawn this solid with the camera inside its frame. */
const RIM_RATE = 10;
const SEE_THROUGH = 0.38;

interface WardenSlot {
  torso: number;
  head: number;
  upper: [number, number];
  fore: [number, number];
  leg: [number, number];
  hose: number;
  hoseTorn: number;
  core: number;
  visor: number;
  relay: number[];
}

interface HaulSlot {
  frame: number;
  legs: number[];
  carried: number;
  lamps: number[];
  vents: number;
}

interface SealSlot {
  frame: number;
  slab: number;
  bar: number;
  lamps: number[];
  strip: number;
}

/** A container in the pool: its colour's geometry, its instance. */
interface ContainerSlot {
  paint: number;
  id: number;
}

/** A vent column erupting (the client's: the sim's circles go at the move's end). */
interface Column {
  x: number;
  y: number;
  z: number;
  radius: number;
  age: number;
}

/** A container sinking after its "container-gone". */
interface Sinking {
  x: number;
  y: number;
  z: number;
  yaw: number;
  paint: number;
  age: number;
}

const MAX_CONTAINERS = 8;
const MAX_COLUMNS = 8;

const m0 = new Matrix4();
const m1 = new Matrix4();
const m2 = new Matrix4();
const mRoot = new Matrix4();
const mWaist = new Matrix4();
const mArm = new Matrix4();
const q = new Quaternion();
const e = new Euler();
const v = new Vector3();
const at = new Vector3();
const s1 = new Vector3(1, 1, 1);
const sS = new Vector3(1, 1, 1);
const v4 = new Vector4();
const tint = new Color();
const pose: FoePose = { x: 0, y: 0, z: 0, yaw: 0 };
const feet = { x: 0, y: 0, z: 0 };

const clamp01 = (k: number): number => (k < 0 ? 0 : k > 1 ? 1 : k);

export class OpenBossesRuntime {
  readonly root = new Group();
  reducedMotion = false;
  private readonly chapter: Chapter;
  private readonly ec: campaign.EncountersCtx | null;
  private readonly bc: campaign.BossesCtx | null;
  private readonly cx: campaign.CombatCtx;
  private readonly materials: Material[] = [];
  private readonly geometries: BufferGeometry[] = [];
  private readonly solid: Batch;
  private readonly glow: Batch;
  private readonly fx = new FxField(420);
  private readonly smoke = new SmokeField(360);
  private readonly warden: WardenSlot;
  private readonly haul: HaulSlot;
  private readonly seals: SealSlot[] = [];
  /** The seals' places (world m) and which record each belongs to. */
  private readonly sealAt: { x: number; y: number; z: number; arena: number }[] = [];
  private readonly grates: { id: number; glow: number; x: number; y: number; z: number; phase: number; arena: number }[] = [];
  private readonly containers: ContainerSlot[] = [];
  /** A glow disc for the vent where you stood. */
  private readonly spots: number[] = [];
  private readonly columns: Column[] = [];
  private readonly sinking: Sinking[] = [];
  private clients: BossClient[] = [];
  /** Per arena: sealed as last drawn, and when that changed (s). */
  private sealed: boolean[] = [];
  private sealedAt: number[] = [];
  private state: campaign.CampaignWorldState | null = null;
  private readonly cam = new Vector3();
  /** Where the Frostwarden stands as drawn this frame (NaN when it isn't), so the vents' fire and steam thin out round it. */
  private readonly wardenAt = new Vector3(Number.NaN, 0, 0);
  private dt = 0;
  private seenSeq = 0;
  private time = 0;
  private readonly wp: WardenPose = freshWardenPose();
  private readonly wIn: WardenInput = { mode: "idle", move: "none", step: 0, phase: 1, progress: 0, modeTime: 0, time: 0, gait: 0, speed: 0, deadTime: 0 };
  private readonly hp: FrosttuskPose = { hoist: HOIST_CARRY, pitch: 0, roll: 0, heat: 0, lamp: 0, sag: 0, fade: 1 };
  private readonly hIn: FrosttuskInput = { mode: "idle", move: "none", progress: 0, time: 0, speed: 0, accel: 0, deadTime: 0 };
  /** Draw calls this frame (at most four). */
  drawCalls = 0;

  constructor(chapter: Chapter, settings: OpenSettings) {
    this.chapter = chapter;
    this.fx.keep = settings.particles;
    this.ec = campaign.encountersCtxOf(chapter);
    this.bc = campaign.bossesCtxOf(chapter);
    this.cx = campaign.combatCtxOf(chapter);
    const G = {
      wTorso: warden.torso(CORE_AT, RELAY_PLATES),
      wHead: warden.head(),
      wUpperL: warden.upper(1),
      wUpperR: warden.upper(-1),
      wForeL: warden.fore(1),
      wForeR: warden.fore(-1),
      wLegL: warden.leg(WK.hipY),
      wLegR: warden.leg(WK.hipY),
      vein: warden.vein(false),
      veinTorn: warden.vein(true),
      body: tusker.body(),
      leg: tusker.leg(),
      boulders: Array.from({ length: BOULDERS }, (_, n) => tusker.boulder(n)),
      grate: grateGeometry(),
      sealFrame: sealFrame(),
      sealSlab: sealSlab(),
      sealBar: sealBar(),
      core: warden.core(CORE_AT),
      visor: warden.eyes(),
      relay: warden.rune(),
      lamp: lampGeometry(),
      spine: tusker.spine(),
      eye: tusker.eye(),
      grateGlow: grateGlow(),
      strip: stripGeometry(),
    };
    this.geometries.push(...Object.values(G).flat());
    const arenas = chapter.bosses?.arenas ?? [];
    const sealCount = arenas.reduce((n, a) => n + a.seals.length, 0);
    const grateCount = arenas.reduce((n, a) => n + a.vents.reduce((m, l) => m + l.length, 0), 0);
    const solid = solidMaterial(settings);
    const glow = glowMaterial();
    this.materials.push(solid, glow);
    this.solid = new Batch(
      "open-bosses",
      [
        { g: G.wTorso, n: 1 },
        { g: G.wHead, n: 1 },
        { g: G.wUpperL, n: 1 },
        { g: G.wUpperR, n: 1 },
        { g: G.wForeL, n: 1 },
        { g: G.wForeR, n: 1 },
        { g: G.wLegL, n: 1 },
        { g: G.wLegR, n: 1 },
        { g: G.vein, n: 1 },
        { g: G.veinTorn, n: 1 },
        { g: G.body, n: 1 },
        { g: G.leg, n: 4 },
        ...G.boulders.map((g) => ({ g, n: MAX_CONTAINERS + 1 })),
        { g: G.grate, n: Math.max(1, grateCount) },
        { g: G.sealFrame, n: Math.max(1, sealCount) },
        { g: G.sealSlab, n: Math.max(1, sealCount) },
        { g: G.sealBar, n: Math.max(1, sealCount) },
      ],
      solid,
    );
    this.solid.mesh.castShadow = settings.shadows;
    this.solid.mesh.receiveShadow = settings.shadows;
    this.glow = new Batch(
      "open-bosses-glow",
      [
        { g: G.core, n: 1 },
        { g: G.visor, n: 1 },
        { g: G.relay, n: 3 },
        { g: G.lamp, n: Math.max(1, sealCount * 2) },
        { g: G.eye, n: 2 },
        { g: G.spine, n: 1 },
        { g: G.grateGlow, n: Math.max(1, grateCount) + 2 },
        { g: G.strip, n: Math.max(1, sealCount) },
      ],
      glow,
    );
    const S = this.solid;
    const L = this.glow;
    this.warden = {
      torso: S.add(G.wTorso),
      head: S.add(G.wHead),
      upper: [S.add(G.wUpperL), S.add(G.wUpperR)],
      fore: [S.add(G.wForeL), S.add(G.wForeR)],
      leg: [S.add(G.wLegL), S.add(G.wLegR)],
      hose: S.add(G.vein),
      hoseTorn: S.add(G.veinTorn),
      core: L.add(G.core),
      visor: L.add(G.visor),
      relay: [0, 1, 2].map(() => L.add(G.relay)),
    };
    this.haul = {
      frame: S.add(G.body),
      legs: [0, 1, 2, 3].map(() => S.add(G.leg)),
      carried: S.add(G.boulders[0]!),
      lamps: [L.add(G.eye), L.add(G.eye)],
      vents: L.add(G.spine),
    };
    for (let k = 0; k < MAX_CONTAINERS; k += 1) {
      const paint = k % BOULDERS;
      this.containers.push({ paint, id: S.add(G.boulders[paint]!) });
    }
    arenas.forEach((a, ai) => {
      for (const s of a.seals) {
        const area = s.area;
        const x = area.shape === "box" ? (area.minX + area.maxX) / 2000 : 0;
        const z = area.shape === "box" ? (area.minZ + area.maxZ) / 2000 : 0;
        const y = (s.yMax - 6000) * MM;
        this.sealAt.push({ x, y, z, arena: ai });
        const slot: SealSlot = { frame: S.add(G.sealFrame), slab: S.add(G.sealSlab), bar: S.add(G.sealBar), lamps: [L.add(G.lamp), L.add(G.lamp)], strip: L.add(G.strip) };
        this.seals.push(slot);
        // The frame stands for good.
        this.solid.mesh.setMatrixAt(slot.frame, m0.makeTranslation(x, y, z));
        this.solid.mesh.setVisibleAt(slot.frame, true);
      }
      a.vents.forEach((layout, phase) => {
        for (const vt of layout) {
          const g = { id: S.add(G.grate), glow: L.add(G.grateGlow), x: vt.x * MM, y: vt.y * MM, z: vt.z * MM, phase: phase + 1, arena: ai };
          this.solid.mesh.setMatrixAt(g.id, m0.makeTranslation(g.x, g.y, g.z));
          this.solid.mesh.setVisibleAt(g.id, true);
          this.glow.mesh.setMatrixAt(g.glow, m0.makeTranslation(g.x, g.y, g.z));
          this.grates.push(g);
        }
      });
    });
    this.spots.push(L.add(G.grateGlow), L.add(G.grateGlow));
    this.root.name = "open-bosses";
    this.root.add(this.solid.mesh, this.glow.mesh, this.smoke.mesh, this.fx.mesh);
  }

  /** One frame: the bosses' events since the last, then each boss posed between the ticks, the containers, the vents, the seals and the effects. */
  update(walker: OpenWalker, camera: { x: number; y: number; z: number }, delta: number): void {
    const dt = Math.min(0.1, Math.max(0, delta));
    const state = walker.state;
    const held = walker.viewHeld;
    const live = !walker.paused && !held;
    const bosses = state.bosses ?? [];
    if (this.state !== state || this.clients.length !== bosses.length) {
      this.state = state;
      this.clients = bosses.map(() => freshClient());
      this.seenSeq = walker.seq;
      this.columns.length = 0;
      this.sinking.length = 0;
      this.fx.clear();
      this.smoke.clear();
      const arenas = this.chapter.bosses?.arenas ?? [];
      this.sealed = arenas.map(() => false);
      this.sealedAt = arenas.map(() => -10);
      bosses.forEach((r, k) => {
        const c = this.clients[k]!;
        walker.foeDrawn(r.foe, pose);
        c.px = pose.x;
        c.pz = pose.z;
        c.mode = state.foes[r.foe]?.mode ?? "idle";
        if (r.arena >= 0 && r.sealed) this.sealed[r.arena] = true;
      });
    }
    if (live) this.time += dt;
    this.cam.set(camera.x, camera.y, camera.z);
    this.dt = live ? dt : 0;
    this.events(walker);
    if (held) return;
    const time = this.time;
    walker.drawn(feet);
    this.fx.step(live ? dt : 0, feet.x, feet.y + 1.1, feet.z);
    this.smoke.reducedMotion = this.reducedMotion;
    if (live) this.smoke.update(dt);

    let giant = false;
    let haul = false;
    this.wardenAt.x = Number.NaN;
    let drawnContainers = 0;
    const range = 160;
    bosses.forEach((r, k) => {
      if (r.kind === "crusher") return;
      const f = state.foes[r.foe];
      const c = this.clients[k]!;
      if (!f) return;
      const shown = f.mode === "dead" ? c.deadAt >= 0 && time - c.deadAt < BOSS_DEAD_SECONDS : this.ec !== null && campaign.foePresent(this.ec, state, r.foe);
      walker.foeDrawn(r.foe, pose);
      const far = Math.hypot(pose.x - camera.x, pose.z - camera.z) > range;
      // Its clock, speed and walk cycle from how it's drawn moving.
      if (f.mode !== c.mode) {
        if (c.mode === "dead" && f.mode !== "dead") c.deadAt = -1;
        c.mode = f.mode;
        c.since = time;
      }
      const mx = pose.x - c.px;
      const mz = pose.z - c.pz;
      const moved = Math.hypot(mx, mz);
      if (dt > 0 && moved < 4) {
        const kk = 1 - Math.exp(-8 * dt);
        c.speed += (moved / dt - c.speed) * kk;
        const fwd = (mx * Math.sin(pose.yaw) + mz * Math.cos(pose.yaw)) / dt;
        const accel = (fwd - c.fwd) / dt;
        c.accel += (accel - c.accel) * kk;
        c.fwd += (fwd - c.fwd) * kk;
        c.gait += (moved / 3.4) * Math.PI * 2;
        c.wheel += (mx * Math.sin(pose.yaw) + mz * Math.cos(pose.yaw)) / 0.5;
      }
      c.px = pose.x;
      c.pz = pose.z;
      if (!shown || far) return;
      const t = this.bc?.t;
      const kt = this.cx.foeTicks[f.kind];
      const length = t ? bossModeTicks(f.kind, f.mode, r.move, r.step, r.phase, t, kt) : 0;
      const progress = f.mode === "alert" ? bossProgress(f.timer, this.ec?.ticks.alert ?? 30) : bossProgress(f.timer - walker.alpha, length);
      const flash = Math.max(0, 1 - (time - c.hitAt) / 0.14);
      const deadTime = f.mode === "dead" && c.deadAt >= 0 ? time - c.deadAt : 0;
      if (f.kind === "dockwarden") {
        giant = true;
        this.drawWarden(r, f, c, progress, flash, deadTime, live);
      } else if (f.kind === "haulback") {
        haul = true;
        drawnContainers = this.drawFrosttusk(r, f, c, progress, flash, deadTime, live);
      }
    });
    if (!giant) this.hideWarden();
    if (!haul) this.hideHaul();
    drawnContainers = this.drawSinking(drawnContainers, live, dt);
    // Containers left standing by a Frosttusk out of sight aren't drawn; the pool's rest hidden.
    for (let k = drawnContainers; k < this.containers.length; k += 1) this.solid.mesh.setVisibleAt(this.containers[k]!.id, false);
    this.drawVents(walker, live, dt);
    this.drawSeals(live);
    this.fx.end();
    this.solid.mesh.visible = true;
    this.glow.mesh.visible = true;
    this.drawCalls = 2 + (this.smoke.count > 0 ? 1 : 0) + (this.fx.count > 0 ? 1 : 0);
  }

  /* ---------------------------------------------------------------- events */

  private events(walker: OpenWalker): void {
    const state = walker.state;
    const bosses = state.bosses ?? [];
    for (const ev of walker.log) {
      if (ev.seq <= this.seenSeq) continue;
      const k = ev.index >= 0 ? bosses.findIndex((r) => r.foe === ev.index) : -1;
      const r = k >= 0 ? bosses[k] : undefined;
      const c = k >= 0 ? this.clients[k] : undefined;
      if (!r || !c || r.kind === "crusher") continue;
      const f = state.foes[r.foe];
      if (!f) continue;
      walker.foeDrawn(r.foe, pose);
      switch (ev.kind) {
        case "foe-hit":
          c.hitAt = this.time;
          break;
        case "foe-down": {
          c.deadAt = this.time;
          at.set(pose.x, pose.y + (f.kind === "haulback" ? 4 : 3.5), pose.z);
          this.fx.sparks(at.x, at.y, at.z, this.reducedMotion ? 8 : 30, 8, SPARK_WHITE, SPARK_HOT);
          this.fx.spawn(at.x, at.y, at.z, 0, 0, 0, 0.5, 2, 6, SPARK_HOT, 0.8);
          for (let i = 0; i < (this.reducedMotion ? 4 : 12); i += 1) this.puff(at, (this.smoke.rand() - 0.5) * 3, 1.5 + this.smoke.rand() * 2, (this.smoke.rand() - 0.5) * 3, 2.2, 0.8, 3, SMOKE_DARK, 0.8);
          break;
        }
        case "boss-immune": {
          // A dull clank: a grey puff off the plate, no sparks.
          walker.drawn(feet);
          const dx = feet.x - pose.x;
          const dz = feet.z - pose.z;
          const len = Math.hypot(dx, dz) || 1;
          at.set(pose.x + (dx / len) * 1.2, feet.y + 1.3, pose.z + (dz / len) * 1.2);
          for (let i = 0; i < 4; i += 1) this.puff(at, (dx / len) * 1.2 + (this.smoke.rand() - 0.5), 0.6 + this.smoke.rand() * 0.6, (dz / len) * 1.2 + (this.smoke.rand() - 0.5), 0.5, 0.18, 0.55, CLANK, 0.75, "settle");
          this.fx.spawn(at.x, at.y, at.z, 0, 0, 0, 0.12, 0.5, 0.8, CLANK, 0.35);
          break;
        }
        case "boss-phase": {
          // The venting burst begins: a flash and a ring of sparks (the stacks roar through the transition).
          this.fx.spawn(pose.x, pose.y + 4, pose.z, 0, 0, 0, 0.5, 3, 9, SPARK_HOT, 0.7);
          this.fx.sparks(pose.x, pose.y + 4, pose.z, this.reducedMotion ? 8 : 36, 10, SPARK_WHITE, SPARK_HOT);
          break;
        }
        case "armour-chip": {
          // A relay plate goes out: sparks off it.
          const n = Math.max(0, Math.min(2, ev.amount ?? 0));
          c.plateAt[n] = this.time;
          this.wardenPoint(r, f, RELAY_PLATES[n]!, at);
          this.fx.sparks(at.x, at.y, at.z, this.reducedMotion ? 6 : 20, 7, SHIMMER, SPARK_WHITE);
          this.fx.spawn(at.x, at.y, at.z, 0, 0, 0, 0.3, 1.2, 3, CORAL_GLOW, 0.8);
          break;
        }
        case "armour-regen": {
          const n = Math.max(0, Math.min(2, (ev.amount ?? 1) - 1));
          c.plateAt[n] = this.time;
          this.wardenPoint(r, f, RELAY_PLATES[n]!, at);
          this.fx.spawn(at.x, at.y, at.z, 0, 0, 0, 0.35, 0.6, 2.2, SHIMMER, 0.8);
          break;
        }
        case "foe-swing": {
          if (ev.text === "vents") {
            // The vents erupt: a column of steam and fire out of every circle.
            for (const cc of r.circles) {
              if (this.columns.length >= MAX_COLUMNS) this.columns.shift();
              this.columns.push({ x: cc.x * MM, y: cc.y * MM, z: cc.z * MM, radius: r.radius * MM, age: 0 });
            }
          }
          break;
        }
        case "container-land": {
          const a = this.chapter.bosses?.arenas[r.arena];
          const s = a?.sites[ev.target ?? -1];
          if (!s) break;
          at.set(s.x * MM, s.y * MM + 0.2, s.z * MM);
          for (let i = 0; i < (this.reducedMotion ? 6 : 16); i += 1) {
            const ang = (i / 16) * Math.PI * 2 + this.smoke.rand();
            this.puff(at, Math.cos(ang) * 5, 0.6 + this.smoke.rand(), Math.sin(ang) * 5, 0.9 + this.smoke.rand() * 0.4, 0.5, 1.8, DUST, 0.8, "settle");
          }
          this.fx.sparks(at.x, at.y + 0.3, at.z, this.reducedMotion ? 4 : 12, 7, SPARK_WHITE, SPARK_HOT);
          break;
        }
        case "container-gone": {
          const a = this.chapter.bosses?.arenas[r.arena];
          const s = a?.sites[ev.target ?? -1];
          if (!s) break;
          this.sinking.push({ x: s.x * MM, y: s.y * MM, z: s.z * MM, yaw: containerYaw(ev.target ?? 0), paint: (ev.target ?? 0) % BOULDERS, age: 0 });
          break;
        }
        case "overheat": {
          at.set(pose.x, pose.y + BULK.top + 1, pose.z);
          this.fx.spawn(at.x, at.y, at.z, 0, 0, 0, 0.4, 2, 5, HEAT, 0.8);
          for (let i = 0; i < (this.reducedMotion ? 4 : 10); i += 1) this.puff(at, (this.smoke.rand() - 0.5) * 3, 3 + this.smoke.rand() * 2, (this.smoke.rand() - 0.5) * 3, 1.6, 0.6, 2.6, STEAM, 0.85);
          break;
        }
        case "seal-close":
        case "seal-open":
          if (r.arena >= 0) {
            this.sealed[r.arena] = ev.kind === "seal-close";
            this.sealedAt[r.arena] = this.time;
          }
          break;
        default:
          break;
      }
    }
    this.seenSeq = walker.seq;
  }

  private puff(p: Vector3, vx: number, vy: number, vz: number, life: number, from: number, to: number, color: Color, alpha: number, motion: "rise" | "settle" | "fall" = "rise"): void {
    this.smoke.emit(p, vx, vy, vz, life, from, to, color, alpha, motion);
  }

  /* ---------------------------------------------------------------- the Frostwarden */

  private drawWarden(r: campaign.BossState, f: campaign.FoeState, c: BossClient, progress: number, flash: number, deadTime: number, live: boolean): void {
    const time = this.time;
    const inp = this.wIn;
    inp.mode = f.mode;
    inp.move = r.move;
    inp.step = r.step;
    inp.phase = r.phase;
    inp.progress = progress;
    inp.modeTime = time - c.since;
    inp.time = time;
    inp.gait = c.gait;
    inp.speed = c.speed;
    inp.deadTime = deadTime;
    const p = wardenPose(inp, this.wp);
    if (this.reducedMotion && f.mode === "dead") p.fall = 1;
    const solid = this.solid.mesh;
    const glow = this.glow.mesh;
    const S = WARDEN_SCALE;
    const W = this.warden;
    const rim = this.easeRim(r, c);
    this.wardenAt.set(pose.x, pose.y, pose.z);
    const fx = v4.set(p.fade, flash, 0, 1 - rim);
    const on = p.fade > 0.01;
    const set = (id: number, m: Matrix4) => {
      solid.setMatrixAt(id, m);
      solid.setColorAt(id, fx);
      solid.setVisibleAt(id, on);
    };
    // The root about its feet, scaled; the fall tips it over forward about its knees.
    q.setFromEuler(e.set(0, pose.yaw, 0, "YXZ"));
    mRoot.compose(v.set(pose.x, pose.y, pose.z), q, sS.setScalar(S));
    joint(mRoot, mRoot, 0, 0, p.rootForward / S, p.fall * 1.25, 0, p.rootRoll);
    // The hips drop: the rigid legs splay out (a crouch) or swing back (kneeling, dead).
    const drop = Math.min(WK.leg * 0.9, p.rootDrop / S);
    const bend = Math.acos(Math.max(-1, Math.min(1, 1 - drop / WK.leg)));
    const kneel = f.mode === "dead";
    joint(mWaist, mRoot, 0, WK.waist - drop, 0, p.lean + p.torsoPitch, p.torsoYaw, p.torsoRoll);
    set(W.torso, mWaist);
    const hoseTorn = r.phase >= 2;
    set(W.hose, mWaist);
    set(W.hoseTorn, mWaist);
    solid.setVisibleAt(W.hose, on && !hoseTorn);
    solid.setVisibleAt(W.hoseTorn, on && hoseTorn);
    joint(m1, mWaist, 0, WK.neckY, WK.neckZ, p.headPitch, p.headYaw, 0);
    set(W.head, m1);
    glow.setMatrixAt(W.visor, m1);
    for (let s = 0; s < 2; s += 1) {
      const side = s === 0 ? 1 : -1;
      const sh = s === 0 ? p.shoulderL : p.shoulderR;
      const roll = s === 0 ? p.rollL : p.rollR;
      const elbow = s === 0 ? p.elbowL : p.elbowR;
      joint(mArm, mWaist, side * WK.shoulderX, WK.shoulderY, 0, sh, 0, roll, "ZXY");
      set(W.upper[s]!, mArm);
      joint(m2, mArm, 0, -WK.elbow, 0, elbow, 0, 0);
      set(W.fore[s]!, m2);
      // The leg from the hip: its swing, splayed out by the crouch (or swung back kneeling).
      const swing = s === 0 ? p.hipL : p.hipR;
      joint(m1, mRoot, side * WK.hipX, WK.hipY - drop, 0, swing + (kneel ? bend : 0), 0, kneel ? 0 : side * bend);
      set(W.leg[s]!, m1);
    }
    // The glow: the core, the visor, the relay plates (lit while the feed holds that pip).
    glow.setMatrixAt(W.core, mWaist);
    const coreK = p.core + flash * 1.5;
    glow.setColorAt(W.core, v4.set(CORE.r * coreK, CORE.g * coreK, CORE.b * coreK, p.fade));
    glow.setVisibleAt(W.core, on);
    const visorK = p.visor + flash;
    glow.setColorAt(W.visor, v4.set(CORE.r * visorK, CORE.g * visorK, CORE.b * visorK, p.fade));
    glow.setVisibleAt(W.visor, on);
    const awake = f.mode !== "idle" && f.mode !== "dead";
    for (let n = 0; n < 3; n += 1) {
      const id = W.relay[n]!;
      const [x, y, z] = RELAY_PLATES[n]!;
      joint(m1, mWaist, x, y, z + 0.02, 0, 0, 0);
      glow.setMatrixAt(id, m1);
      const lit = n < r.armour;
      const pop = Math.max(0, 1 - (time - c.plateAt[n]!) / 0.4);
      const k = lit ? 1.4 + 0.35 * Math.sin(time * 6 + n * 2) + pop * 2.5 : 0.25 + pop * 1.5;
      tint.copy(lit || pop > 0 ? RELAY : RELAY_OFF).multiplyScalar(k);
      glow.setColorAt(id, v4.set(tint.r, tint.g, tint.b, p.fade));
      glow.setVisibleAt(id, on);
    }
    if (!on) return;
    // A halo round the core while it burns bright.
    this.wardenPoint(r, f, CORE_AT, at);
    if (p.core > 1.3) this.fx.glow(at.x, at.y, at.z, 1.2 + 0.5 * p.core, CORE, 0.12 * p.core);
    if (!live) return;
    const rand = () => this.smoke.rand();
    // The armour's shimmer: glints crawling over the plate while the relay feed holds pips.
    if (r.armour > 0 && awake) {
      const n = this.reducedMotion ? 1 : 3;
      for (let i = 0; i < n; i += 1) {
        v.set((rand() - 0.5) * 3.2, 0.2 + rand() * 3.3, (rand() - 0.3) * 2.6).applyMatrix4(mWaist);
        this.fx.spawn(v.x, v.y, v.z, 0, 0.4, 0, 0.22 + rand() * 0.15, 0.32, 0.06, SHIMMER, 0.55);
      }
      // A faint sheen over its chest.
      this.wardenPoint(r, f, [0, 2.2, 1.3], at);
      this.fx.glow(at.x, at.y, at.z, 2.6, SHIMMER, 0.05 + 0.03 * r.armour + 0.03 * Math.sin(time * 5));
    }
    // A sweep's trail behind the fist.
    if (f.mode === "active" && r.move === "sweep") {
      const s = r.step === 1 ? 0 : 1;
      const side = s === 0 ? 1 : -1;
      joint(mArm, mWaist, side * WK.shoulderX, WK.shoulderY, 0, s === 0 ? p.shoulderL : p.shoulderR, 0, s === 0 ? p.rollL : p.rollR, "ZXY");
      joint(m2, mArm, 0, -WK.elbow, 0, s === 0 ? p.elbowL : p.elbowR, 0, 0);
      v.set(0, -1.75, 0.6).applyMatrix4(m2);
      this.fx.spawn(v.x, v.y, v.z, 0, 0, 0, 0.22, 1.4, 0.3, SPARK_HOT, 0.55);
      this.fx.spawn(v.x, v.y, v.z, 0, 0, 0, 0.12, 0.6, 0.2, SPARK_WHITE, 0.7);
    }
    // The charge: dust off its feet and sparks where they scrape.
    if ((f.mode === "active" && r.move === "charge") || (f.mode === "tell" && r.move === "charge" && progress > 0.5)) {
      if (time - c.dustAt > 0.04) {
        c.dustAt = time;
        for (const side of [-1, 1]) {
          at.set(pose.x + Math.cos(pose.yaw) * side * 0.9, pose.y + 0.1, pose.z - Math.sin(pose.yaw) * side * 0.9);
          this.smoke.dust(at, f.mode === "active" ? 14 : 3, pose.yaw, 3);
        }
        if (f.mode === "active") this.fx.sparks(pose.x, pose.y + 0.2, pose.z, this.reducedMotion ? 1 : 3, 5, SPARK_WHITE, SPARK_HOT);
      }
    }
    // The vents' tell: fists up, sparks dripping off them.
    // The transition: venting, steam roaring out of its stacks, fire in bursts, sparks.
    if (f.mode === "transition" && time - c.steamAt > 0.05) {
      c.steamAt = time;
      for (const st of STACKS) {
        this.wardenPoint(r, f, st, at);
        this.puff(at, (rand() - 0.5) * 1.5, 7 + rand() * 3, (rand() - 0.5) * 1.5, 1.1 + rand() * 0.4, 0.5, 2.4, STEAM, 0.5);
        if (rand() < 0.5) this.puff(at, (rand() - 0.5) * 2, 5 + rand() * 3, (rand() - 0.5) * 2, 0.45, 0.45, 1.1, FIRE[Math.floor(rand() * 3)]!, 0.7);
      }
      this.wardenPoint(r, f, [0, 0.4, 0], at);
      if (rand() < 0.6) this.fx.sparks(at.x, at.y + 2, at.z, this.reducedMotion ? 1 : 4, 7, SPARK_WHITE, SPARK_HOT);
    }
    // Phase 2: the torn fuel line sprays fire.
    if (r.phase >= 2 && f.mode !== "dead" && time - c.sprayAt > 0.05) {
      c.sprayAt = time;
      this.wardenPoint(r, f, TEAR_AT, at);
      v.set(0.6, -0.1, -0.8).applyQuaternion(q.setFromEuler(e.set(0, pose.yaw, 0)));
      const sp = 3 + rand() * 2;
      this.puff(at, v.x * sp, 0.8 + rand(), v.z * sp, 0.35 + rand() * 0.2, 0.25, 0.75, FIRE[Math.floor(rand() * 3)]!, 1);
      if (rand() < 0.4) this.puff(at, v.x * 1.5, 1.5, v.z * 1.5, 1.2, 0.3, 1.3, SMOKE_DARK, 0.55);
      this.fx.glow(at.x, at.y, at.z, 0.9, FIRE[1]!, 0.5);
      if (rand() < 0.3) this.fx.sparks(at.x, at.y, at.z, 2, 4, SPARK_HOT, SPARK_WHITE);
    }
    // Recovering: the core sputters, a wisp from its stacks.
    if (f.mode === "recover" && time - c.steamAt > 0.25) {
      c.steamAt = time;
      this.wardenPoint(r, f, STACKS[Math.floor(rand() * 2)]!, at);
      this.puff(at, 0, 1.5, 0, 1.2, 0.3, 1.2, STEAM_DIM, 0.6);
    }
  }

  /** The lock's rim light on boss `r` this frame (eased in and out). */
  private easeRim(r: campaign.BossState, c: BossClient): number {
    const want = this.state && this.state.player.lock === r.foe && !this.state.player.dead ? 1 : 0;
    c.rim += (want - c.rim) * (this.dt > 0 ? 1 - Math.exp(-RIM_RATE * this.dt) : 0);
    return c.rim < 0.01 ? 0 : c.rim;
  }

  /** A point on the Frostwarden's torso (waist frame, model units) in the world, as last posed. */
  private wardenPoint(r: campaign.BossState, f: campaign.FoeState, local: readonly [number, number, number], out: Vector3): Vector3 {
    void r;
    void f;
    return out.set(local[0], local[1], local[2]).applyMatrix4(mWaist);
  }

  private hideWarden(): void {
    const W = this.warden;
    for (const id of [W.torso, W.head, ...W.upper, ...W.fore, ...W.leg, W.hose, W.hoseTorn]) this.solid.mesh.setVisibleAt(id, false);
    for (const id of [W.core, W.visor, ...W.relay]) this.glow.mesh.setVisibleAt(id, false);
  }

  /* ---------------------------------------------------------------- the Frosttusk */

  /** Draws the Frosttusk and its containers; returns how many containers from the pool it used. */
  private drawFrosttusk(r: campaign.BossState, f: campaign.FoeState, c: BossClient, progress: number, flash: number, deadTime: number, live: boolean): number {
    const time = this.time;
    const inp = this.hIn;
    inp.mode = f.mode;
    inp.move = r.move;
    inp.progress = progress;
    inp.time = time;
    inp.speed = c.speed;
    inp.accel = c.accel;
    inp.deadTime = deadTime;
    const p = haulbackPose(inp, this.hp);
    const solid = this.solid.mesh;
    const glow = this.glow.mesh;
    const H = this.haul;
    const on = p.fade > 0.01;
    // The camera inside its frame or right at it (under it with you, or pulled in by a wall): drawn see-through.
    const yc = Math.cos(pose.yaw);
    const ys = Math.sin(pose.yaw);
    const dx = this.cam.x - pose.x;
    const dz = this.cam.z - pose.z;
    const inside = Math.abs(dx * yc - dz * ys) < BULK.x + 1.6 && Math.abs(dx * ys + dz * yc) < BULK.z + 2.2 && this.cam.y - pose.y < BULK.top + 2;
    if (this.dt > 0) c.solid += ((inside ? SEE_THROUGH : 1) - c.solid) * (1 - Math.exp(-8 * this.dt));
    else c.solid = inside ? SEE_THROUGH : 1;
    const rim = this.easeRim(r, c);
    const fx = v4.set(p.fade * c.solid, flash, p.heat, 1 - rim);
    const set = (id: number, m: Matrix4) => {
      solid.setMatrixAt(id, m);
      solid.setColorAt(id, fx);
      solid.setVisibleAt(id, on);
    };
    q.setFromEuler(e.set(p.pitch, pose.yaw, p.roll, "YXZ"));
    mRoot.compose(v.set(pose.x, pose.y - p.sag, pose.z), q, s1);
    set(H.frame, mRoot);
    // Its legs: a slow walk, each pair of opposite corners together, still when it is.
    const stride = Math.min(1, c.speed / 3) * 0.42;
    let w = 0;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const swing = stride * Math.sin(c.wheel * 0.55 + (sx * sz > 0 ? 0 : Math.PI));
        joint(m1, mRoot, sx * TUSKER.hipX, TUSKER.hipY + p.sag, sz > 0 ? TUSKER.frontZ : TUSKER.backZ, swing, 0, 0);
        set(H.legs[w]!, m1);
        w += 1;
      }
    // The boulder on its tusks: hoisted, it goes up and out of sight, and is back when the hoist comes down.
    const toss = clamp01((HOIST_CARRY - p.hoist) / (HOIST_CARRY - 0.6));
    m0.compose(v.set(0, 3.1 + 11 * toss ** 3, 5.7), q.setFromEuler(e.set(toss * 3, 0.4, 0)), sS.setScalar(0.62 * (1 - toss ** 8)));
    m2.multiplyMatrices(mRoot, m0);
    set(H.carried, m2);
    // Its eyes, blazing through a tell; the cracks along its spine, red-hot when it overheats.
    for (let n = 0; n < 2; n += 1) {
      joint(m2, mRoot, (n === 0 ? -1 : 1) * TUSKER.eye[0], TUSKER.eye[1], TUSKER.eye[2], 0, (n === 0 ? -1 : 1) * 0.9, 0);
      glow.setMatrixAt(H.lamps[n]!, m2);
      const kk = 0.7 + p.lamp * 1.8;
      glow.setColorAt(H.lamps[n]!, v4.set(CORE.r * kk, CORE.g * kk, CORE.b * kk, p.fade));
      glow.setVisibleAt(H.lamps[n]!, on);
      if (p.lamp > 0.5 && on) {
        v.set(0, 0, 0).applyMatrix4(m2);
        this.fx.glow(v.x, v.y, v.z, 1.1, CORE, 0.4 * p.lamp);
      }
    }
    glow.setMatrixAt(H.vents, mRoot);
    const hot = 0.12 + p.heat * 2.6;
    glow.setColorAt(H.vents, v4.set(HEAT.r * hot, HEAT.g * hot * (0.6 + 0.4 * p.heat), HEAT.b * hot, p.fade));
    glow.setVisibleAt(H.vents, on);
    const rand = () => this.smoke.rand();
    if (on && live) {
      // The lane charge: dust off every bogie, grit and sparks.
      if (f.mode === "active" && r.move === "lane" && time - c.dustAt > 0.035) {
        c.dustAt = time;
        for (const sx of [-1, 1])
          for (const sz of [-1, 1]) {
            v.set(sx * BULK.x, 0.1, sz * BULK.z).applyMatrix4(mRoot);
            this.smoke.dust(v, 12, pose.yaw, 2.6);
          }
        if (rand() < 0.5) this.fx.sparks(pose.x, pose.y + 0.3, pose.z, 2, 5, SPARK_WHITE, SPARK_HOT);
      } else if (f.mode === "tell" && r.move === "lane" && progress > 0.4 && time - c.dustAt > 0.1) {
        // Wheels spinning up: grit at the back bogies.
        c.dustAt = time;
        for (const sx of [-1, 1]) {
          v.set(sx * BULK.x, 0.1, -BULK.z).applyMatrix4(mRoot);
          this.smoke.dust(v, 4, pose.yaw, 1.8);
        }
      }
      // Overheated: steam out of the engine house and down the legs, sparks spitting.
      if (p.heat > 0.05) {
        if (time - c.steamAt > 0.06) {
          c.steamAt = time;
          v.set((rand() - 0.5) * 2.4, TUSKER.crest[1], TUSKER.crest[2] + (rand() - 0.5) * 1.2).applyMatrix4(mRoot);
          this.puff(v, (rand() - 0.5) * 1.2, 2.5 + rand() * 2, (rand() - 0.5) * 1.2, 1.4, 0.5, 2.2, STEAM, 0.8 * p.heat);
          const sx = rand() < 0.5 ? -1 : 1;
          v.set(sx * 1.4, 5.6, TUSKER.crest[2] + (rand() - 0.5)).applyMatrix4(mRoot);
          this.puff(v, sx * 2, 0.6, 0, 0.9, 0.3, 1.4, STEAM_DIM, 0.6 * p.heat);
        }
        if (time - c.sparkAt > 0.13) {
          c.sparkAt = time;
          v.set((rand() < 0.5 ? -1 : 1) * BULK.x, 1 + rand() * 4.5, (rand() < 0.5 ? -1 : 1) * BULK.z).applyMatrix4(mRoot);
          this.fx.sparks(v.x, v.y, v.z, this.reducedMotion ? 2 : 6, 5, SPARK_HOT, SPARK_WHITE);
        }
        v.set(0, TUSKER.crest[1] - 0.2, TUSKER.crest[2]).applyMatrix4(mRoot);
        this.fx.glow(v.x, v.y, v.z, 3.2, HEAT, 0.3 * p.heat);
      }
      // Fallen: smoke out of the engine house.
      if (f.mode === "dead" && time - c.steamAt > 0.08) {
        c.steamAt = time;
        v.set((rand() - 0.5) * 2, TUSKER.crest[1], TUSKER.crest[2]).applyMatrix4(mRoot);
        this.puff(v, (rand() - 0.5), 2 + rand(), (rand() - 0.5), 2, 0.6, 2.6, SMOKE_DARK, 0.7 * p.fade);
      }
    }
    // The containers: hanging high over their circles and falling through the drop's tell, standing, sinking.
    let n = 0;
    const a = this.chapter.bosses?.arenas[r.arena];
    if (a) {
      if (f.mode === "tell" && r.move === "drop") {
        const h = containerDrop(progress);
        for (const site of r.sites) {
          const s = a.sites[site];
          if (!s || n >= this.containers.length) continue;
          const sway = h > 0.5 ? 0.05 * Math.sin(time * 2.3 + site) * Math.min(1, h / 8) : 0;
          n = this.placeContainer(n, site, s.x * MM, s.y * MM + h, s.z * MM, containerYaw(site), sway, 1, 0);
          // Its shadow-glint: a glow on its circle growing as it comes down.
          this.fx.glow(s.x * MM, s.y * MM + 0.2, s.z * MM, 1.4 + (18 - h) * 0.08, LAMP, 0.08 + 0.25 * clamp01(1 - h / 18));
        }
      }
      for (const cc of r.containers) {
        const s = a.sites[cc.site];
        if (!s || n >= this.containers.length) continue;
        n = this.placeContainer(n, cc.site, s.x * MM, s.y * MM, s.z * MM, containerYaw(cc.site), 0, 1, 0);
      }
    }
    return n;
  }

  /** Containers gone: sinking into the ground where they stood (pool slots from n); the next free index. */
  private drawSinking(n: number, live: boolean, dt: number): number {
    const rand = () => this.smoke.rand();
    for (let i = this.sinking.length - 1; i >= 0; i -= 1) {
      const sk = this.sinking[i]!;
      if (live) sk.age += dt;
      const { drop, fade } = containerSink(sk.age, BOULDER);
      if (fade <= 0.01) {
        this.sinking.splice(i, 1);
        continue;
      }
      if (n < this.containers.length) n = this.placeContainer(n, sk.paint, sk.x, sk.y - drop, sk.z, sk.yaw, 0, fade, 0);
      if (live && sk.age < 0.15) {
        at.set(sk.x, sk.y + 0.1, sk.z);
        this.puff(at, (rand() - 0.5) * 3, 0.5, (rand() - 0.5) * 3, 0.8, 0.5, 1.6, DUST, 0.6, "settle");
      }
    }
    return n;
  }

  /** Puts pool container n (a slot of `paint`'s colour, else any) at (x, y, z); the next free index. */
  private placeContainer(n: number, paint: number, x: number, y: number, z: number, yaw: number, sway: number, fade: number, flash: number): number {
    // The pool's slots cycle through the colours; take the next one of this colour if there is one.
    let k = n;
    const want = paint % BOULDERS;
    for (let j = n; j < this.containers.length; j += 1) {
      if (this.containers[j]!.paint === want) {
        k = j;
        break;
      }
    }
    if (k !== n) {
      const tmp = this.containers[n]!;
      this.containers[n] = this.containers[k]!;
      this.containers[k] = tmp;
    }
    const slot = this.containers[n]!;
    q.setFromEuler(e.set(sway, yaw, sway * 0.6, "YXZ"));
    m1.compose(v.set(x, y, z), q, s1);
    this.solid.mesh.setMatrixAt(slot.id, m1);
    this.solid.mesh.setColorAt(slot.id, v4.set(fade, flash, 0, 1));
    this.solid.mesh.setVisibleAt(slot.id, fade > 0.01);
    return n + 1;
  }

  private hideHaul(): void {
    const H = this.haul;
    for (const id of [H.frame, ...H.legs, H.carried]) this.solid.mesh.setVisibleAt(id, false);
    for (const id of [...H.lamps, H.vents]) this.glow.mesh.setVisibleAt(id, false);
  }

  /* ---------------------------------------------------------------- vents and seals */

  /** The Frostwarden's vents: grates heating over a tell (the circle where you stood a glowing crack), then columns of steam and fire. */
  private drawVents(walker: OpenWalker, live: boolean, dt: number): void {
    const state = walker.state;
    const glow = this.glow.mesh;
    const time = this.time;
    const rand = () => this.smoke.rand();
    // Whose tell is it (the vents' boss, telling now), and how far.
    let telling: campaign.BossState | null = null;
    let progress = 0;
    for (const r of state.bosses ?? []) {
      const f = state.foes[r.foe];
      if (!f || r.kind !== "dockwarden" || f.mode !== "tell" || r.move !== "vents") continue;
      telling = r;
      const t = this.bc?.t;
      progress = t ? bossProgress(f.timer - walker.alpha, t.ventTell) : 0;
    }
    for (const g of this.grates) {
      let heat = 0;
      if (telling) for (const c of telling.circles) if (Math.abs(c.x * MM - g.x) < 0.2 && Math.abs(c.z * MM - g.z) < 0.2) heat = progress;
      for (const col of this.columns) if (Math.abs(col.x - g.x) < 0.2 && Math.abs(col.z - g.z) < 0.2) heat = Math.max(heat, 1 - col.age / 1.2);
      const k = 0.08 + heat * 2.4 + (heat > 0.75 ? 0.6 * Math.abs(Math.sin(time * 30)) : 0);
      glow.setColorAt(g.glow, v4.set(HEAT.r * k, HEAT.g * k * (0.7 + 0.5 * heat), HEAT.b * k, 1));
      glow.setVisibleAt(g.glow, true);
      if (heat > 0.15 && live && rand() < dt * 10 * heat) {
        at.set(g.x + (rand() - 0.5) * 1.6, g.y + 0.1, g.z + (rand() - 0.5) * 1.6);
        this.puff(at, 0, 1.5 + heat * 2, 0, 0.8, 0.25, 1.1, STEAM_DIM, 0.55);
      }
      if (heat > 0.3) this.fx.glow(g.x, g.y + 0.3, g.z, 1.6 + heat, HEAT, 0.12 + 0.3 * heat);
    }
    // Circles without a grate (where you stood): a glowing crack in the floor.
    let s = 0;
    if (telling) {
      for (const c of telling.circles) {
        const x = c.x * MM;
        const z = c.z * MM;
        if (this.grates.some((g) => Math.abs(g.x - x) < 0.2 && Math.abs(g.z - z) < 0.2)) continue;
        if (s >= this.spots.length) break;
        const id = this.spots[s]!;
        s += 1;
        glow.setMatrixAt(id, m1.makeScale(0.6 + 0.4 * progress, 1, 0.6 + 0.4 * progress).setPosition(x, c.y * MM, z));
        const k = 0.3 + progress * 2.2;
        glow.setColorAt(id, v4.set(HEAT.r * k, HEAT.g * k, HEAT.b * k, 1));
        glow.setVisibleAt(id, true);
        if (live && rand() < dt * 8 * progress) {
          at.set(x + (rand() - 0.5), c.y * MM + 0.1, z + (rand() - 0.5));
          this.puff(at, 0, 2, 0, 0.7, 0.2, 0.9, STEAM_DIM, 0.5);
        }
      }
    }
    for (; s < this.spots.length; s += 1) glow.setVisibleAt(this.spots[s]!, false);
    // The columns: a roar of fire up the middle, steam billowing round it, then a lingering plume.
    for (let i = this.columns.length - 1; i >= 0; i -= 1) {
      const col = this.columns[i]!;
      if (live) col.age += dt;
      if (col.age > 1.6) {
        this.columns.splice(i, 1);
        continue;
      }
      const hot = col.age < 0.45;
      const thin = this.nearWarden(col.x, col.z, col.radius);
      at.set(col.x, col.y + 0.2, col.z);
      if (live && hot) {
        const n = this.reducedMotion ? 2 : 5;
        for (let k = 0; k < n; k += 1) {
          const a = rand() * Math.PI * 2;
          const rr = rand() * col.radius * 0.45;
          at.set(col.x + Math.cos(a) * rr, col.y + 0.2, col.z + Math.sin(a) * rr);
          this.puff(at, Math.cos(a) * 0.6, 9 + rand() * 6, Math.sin(a) * 0.6, 0.45 + rand() * 0.2, 0.5, 1.4, FIRE[Math.floor(rand() * 3)]!, thin);
        }
        for (let k = 0; k < (this.reducedMotion ? 1 : 2); k += 1) {
          const a = rand() * Math.PI * 2;
          at.set(col.x + Math.cos(a) * col.radius * 0.6, col.y + 0.3, col.z + Math.sin(a) * col.radius * 0.6);
          this.puff(at, Math.cos(a) * 1.8, 4 + rand() * 3, Math.sin(a) * 1.8, 1.1, 0.5, 1.9, STEAM, 0.55 * thin);
        }
      } else if (live && rand() < dt * 12) {
        at.set(col.x + (rand() - 0.5), col.y + 0.3, col.z + (rand() - 0.5));
        this.puff(at, 0, 2.5, 0, 1.4, 0.5, 2, STEAM_DIM, 0.55 * thin);
      }
      // The column's light: stacked glows up its height, fading.
      const k = (hot ? 1 : Math.max(0, 1 - (col.age - 0.45) / 0.5)) * (0.5 + 0.5 * thin);
      if (k > 0) for (let h = 0; h < 5; h += 1) this.fx.glow(col.x, col.y + 0.6 + h * 1.25, col.z, col.radius * (1.1 - h * 0.12), FIRE[h % 3]!, 0.32 * k * (1 - h * 0.13));
    }
  }

  /**
   * How thick the vents' fire and steam are drawn at (x, z), so the Frostwarden stays in sight in
   * its own fire: a third by it (within 2.5 m), full past 7 m; and half on the line from the
   * camera to it (a column of `radius` m in the way).
   */
  private nearWarden(x: number, z: number, radius: number): number {
    const w = this.wardenAt;
    if (Number.isNaN(w.x)) return 1;
    const byIt = 0.35 + 0.65 * clamp01((Math.hypot(x - w.x, z - w.z) - 2.5) / 4.5);
    const ux = w.x - this.cam.x;
    const uz = w.z - this.cam.z;
    const len2 = ux * ux + uz * uz || 1;
    const t = clamp01(((x - this.cam.x) * ux + (z - this.cam.z) * uz) / len2);
    const off = Math.hypot(this.cam.x + ux * t - x, this.cam.z + uz * t - z);
    const inTheWay = 0.5 + 0.5 * clamp01((off - radius) / 2.5);
    return Math.min(byIt, inTheWay);
  }

  /** The seals: the shutters drop when the fight closes the dock and roll up after; lamps blink while shut. */
  private drawSeals(live: boolean): void {
    const solid = this.solid.mesh;
    const glow = this.glow.mesh;
    const time = this.time;
    this.seals.forEach((slot, i) => {
      const s = this.sealAt[i]!;
      const sealed = this.sealed[s.arena] ?? false;
      const since = time - (this.sealedAt[s.arena] ?? -10);
      const bottom = sealShutter(sealed, Math.max(0, since), SEAL.top);
      // The slab from the header down to the bar.
      const slab = SEAL.top - bottom;
      const shown = slab > 0.05;
      m1.compose(v.set(s.x, s.y + SEAL.top, s.z), q.identity(), sS.set(1, Math.max(0.01, slab), 1));
      solid.setMatrixAt(slot.slab, m1);
      solid.setColorAt(slot.slab, FX_IDLE);
      solid.setVisibleAt(slot.slab, shown);
      solid.setMatrixAt(slot.bar, m1.makeTranslation(s.x, s.y + Math.min(SEAL.top - 0.55, bottom), s.z));
      solid.setVisibleAt(slot.bar, true);
      // The lamps on the posts: coral, blinking while shut.
      for (let n = 0; n < 2; n += 1) {
        const id = slot.lamps[n]!;
        glow.setMatrixAt(id, m1.makeTranslation(s.x + (n === 0 ? -1 : 1) * (SEAL.half + SEAL.post / 2), s.y + SEAL.top + 1.05, s.z + 0.5));
        const blink = sealed ? (Math.sin(time * 7 + n * Math.PI) > 0 ? 2.4 : 0.3) : 0.25;
        glow.setColorAt(id, v4.set(CORAL_GLOW.r * blink, CORAL_GLOW.g * blink, CORAL_GLOW.b * blink, 1));
        glow.setVisibleAt(id, true);
        if (sealed && blink > 1) {
          v.set(0, 0, 0).applyMatrix4(m1);
          this.fx.glow(v.x, v.y, v.z, 1.6, CORAL_GLOW, 0.35);
        }
      }
      // The light along the bar's foot once it's down.
      const down = sealed && bottom < 0.4;
      glow.setMatrixAt(slot.strip, m1.makeTranslation(s.x, s.y + bottom, s.z));
      const k = down ? 1.6 + 0.4 * Math.sin(time * 4) : 0;
      glow.setColorAt(slot.strip, v4.set(CORAL_GLOW.r * k, CORAL_GLOW.g * k, CORAL_GLOW.b * k, 1));
      glow.setVisibleAt(slot.strip, down);
      // The slam: dust along the floor where it hits, once.
      if (live && sealed && since >= 0.45 && since < 0.45 + 1 / 30) {
        for (let k2 = 0; k2 < (this.reducedMotion ? 4 : 12); k2 += 1) {
          at.set(s.x + (k2 / 11 - 0.5) * 2 * SEAL.half, s.y + 0.1, s.z);
          this.puff(at, 0, 0.6, (this.smoke.rand() < 0.5 ? -1 : 1) * (1.5 + this.smoke.rand() * 2), 0.9, 0.5, 1.6, DUST, 0.75, "settle");
        }
        this.fx.sparks(s.x, s.y + 0.2, s.z, this.reducedMotion ? 4 : 14, 6, SPARK_WHITE, SPARK_HOT);
      }
    });
  }

  dispose(): void {
    this.solid.mesh.dispose();
    this.glow.mesh.dispose();
    this.fx.dispose();
    this.smoke.dispose();
    for (const material of this.materials) material.dispose();
    for (const geometry of this.geometries) geometry.dispose();
  }
}

/** A container's yaw on its site: a little off square, by the site. */
function containerYaw(site: number): number {
  return (((site * 7919) % 13) / 13 - 0.5) * 0.16 + (site % 2) * (Math.PI / 2);
}
