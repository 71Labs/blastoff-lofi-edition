/**
 * The open world's foes as drawn (game-core campaign/foes.ts: state.foes, read every frame from
 * the walker, drawn between its 60 Hz ticks). Outside React (OpenFoes mounts it).
 *
 *   solid      one BatchedMesh (one draw call), its parts built in ice-parts.ts: the golems, eleven
 *              rigid parts each, posed procedurally per mode (foes-view.ts sentryPose). The
 *              Bulwarks: the golem CRUSHER_SCALE bigger behind a slab of ice (it flashes and throws
 *              sparks on a "block", cracks in two halves that fall away on a "guard-break", grows
 *              back when the guard mends), embers in its back (boss-view.ts crusherPose: the
 *              lowered-shoulder charge; snow off its feet, a sixth draw). The bosses' bodies are
 *              open-bosses.ts's; their telegraphs and shadows are drawn here. The wisps: an eye in
 *              a crystal with four knots of shards wheeling round it, bobbing, banking into their
 *              flight, nose down and labouring in the dip (droneAttitude). A hit flashes the parts
 *              (an emissive flash from the instance's colour); a fallen foe fades out dithered. In
 *              the engine a golem is a "sentry", a Bulwark a "crusher", a wisp a "drone".
 *   glow       one BatchedMesh, unlit: each golem's eyes, core and blade's edge (brighter as it
 *              winds up, dim slumped), a Bulwark's embers (flaring on a "weak-spot" hit), each
 *              wisp's eye; the bolts in flight (coral; gold once Rally sends one back).
 *   decals     one instanced draw on the ground: a soft shadow under every foe, the telegraphs
 *              from game-core's foeVolume (a sentry's arc filling out from it over its tell, a
 *              drone's circle filling in over its bolt's; lanes for what comes later), flashing
 *              when the swing or the bolt goes live, the shock ring of a stagger or a bolt.
 *   marks      one instanced draw over the foes: hp pips over the foe you're locked on to, one
 *              hit in the last few seconds or a hurt one near you (foes-view pipsShown; never a
 *              dormant one or a Bulwark, which has its bar), and the "Alerted" glyph popping up
 *              over one that's turned to you.
 *   fx         one additive instanced draw: hit sparks, a stagger's burst, the visor's flare at
 *              a tell, a drone's charge and muzzle flash, the bolt's glow and trail, a fallen
 *              foe's last sparks, a cleared camp's scrap flying into you.
 *
 * Six draw calls at most, whatever's on screen (MAX_SENTRIES, MAX_CRUSHERS and MAX_DRONES drawn, nearest
 * first). Heavy hits, a combo's finishing light and perfect dodges hold the view for a hitstop (walker.holdView): the
 * sim runs on, the foes and the effects hold their frame.
 */
import { lamp } from "@/game/scene/light";
import { campaign, openWorld } from "@lofi/game-core";
import {
  BatchedMesh,
  BufferAttribute,
  Color,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  ShaderMaterial,
  Vector3,
  Vector4,
  type BufferGeometry,
  type Material,
} from "three";
import { SmokeField } from "@/game/scene/smoke";
import { BOSS_DEAD_SECONDS, BOSS_LOOK, HALF_FWD, HALF_OUT, crusherPose, halfFlight } from "./boss-view";
import {
  ALERT_SECONDS,
  BOLT_FLIGHT_TICKS,
  DEAD_SECONDS,
  RUN_OVER,
  FLASH_SECONDS,
  alertGlyph,
  droneAttitude,
  droneFallHeight,
  freshSentryPose,
  hitstopFor,
  isFinisher,
  hpPips,
  modeProgress,
  sentryPose,
  pipsShown,
  type DroneAttitude,
  type DroneInput,
  type SentryPose,
  type SentryPoseInput,
} from "./foes-view";
import type { OpenSettings } from "./settings";
import { FOE_STRIDE, type FoePose, type OpenWalker } from "./walker";
import { glow } from "../scene/glow";
import { PLATE, bulwark, golem, wisp } from "./ice-parts";

type Chapter = campaign.ChapterWorld;

const MM = 0.001;
const IDENTITY = new Matrix4();
/** Drawn at once, nearest first. */
const MAX_SENTRIES = 16;
const MAX_DRONES = 8;
const MAX_BOLTS = 8;
const MAX_DECALS = 64;
const MAX_MARKS = 32;
const MAX_FX = 480;
/** Hp pips over foes this near (m). */
const PIPS_RANGE = 45;

/* ------------------------------------------------------------------ the look */

const CORAL = "#ff604f";

const CORAL_GLOW = new Color(CORAL);
const EYE_RED = new Color("#ff341e");
const BOLT_CORAL = new Color("#ff7d6f");
const BOLT_GOLD = new Color("#ffd54a");
const SPARK_WHITE = new Color("#f3f6fc");
const SPARK_CORAL = new Color("#ff877a");
const SPARK_HOT = new Color("#ffd5d0");
const GLINT = new Color("#ffe48a");
const FLASH_TINT = new Color("#ffdad6");
const SHADOW = new Color("#070b1c");

/** The sentry's skeleton (m, from its feet; a model facing +z, its left +x): a chunky toy, ~2.1 m to its crest. */
const SK = {
  hipX: 0.15,
  hipY: 0.95,
  thigh: 0.45,
  waistY: 1.0,
  shoulderX: 0.4,
  shoulderY: 0.6,
  neckY: 0.68,
  upper: 0.32,
};

/** A Bulwark is the sentry's skeleton drawn this much bigger (about 2.7 m to its crest). */
const CRUSHER_SCALE = 1.28;
const MAX_CRUSHERS = 4;
/** The fuel pack's amber, a guard break's plate halves falling and lying (s), the plate coming back (s). */
const FUEL = new Color("#ffce2e");
const BREAK_SECONDS = 2.6;
const PLATE_BACK_SECONDS = 0.35;

/** A drone's parts (m, from its centre, before DRONE_SCALE). */
const DR = { arm: 0.4, rotorY: 0.1, eyeZ: 0.33, muzzleY: -0.2 };
/** A drone is drawn this much bigger than it's built (about 1.2 m across its rotors: it reads at its 9 m standoff). */
const DRONE_SCALE = 1.3;

/* ------------------------------------------------------------------ materials */

export const BAYER_GLSL = /* glsl */ `
  float foeBayer( vec2 p ) {
    ivec2 q = ivec2( mod( floor( p ), 4.0 ) );
    int i = q.x + q.y * 4;
    float b[16] = float[16]( 0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0 );
    return ( b[i] + 0.5 ) / 16.0;
  }
`;

/**
 * The parts' material: the vertex colours lit; the instance's colour is no colour but (fade,
 * flash): fade under 1 dithers it out, flash adds a pale emissive.
 */
function solidMaterial(settings: OpenSettings): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ name: "open-foes", vertexColors: true, roughness: 0.7, metalness: 0, envMapIntensity: settings.envIntensity * 0.8 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uFlash = { value: FLASH_TINT.clone().multiplyScalar(1.15) };
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vFx;").replace(
      "#include <color_vertex>",
      /* glsl */ `
      #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
        vColor = vec4( 1.0 );
      #endif
      #ifdef USE_COLOR
        vColor.rgb *= color;
      #endif
      #ifdef USE_BATCHING_COLOR
        vFx = getBatchingColor( getIndirectIndex( gl_DrawID ) ).xy;
      #else
        vFx = vec2( 1.0, 0.0 );
      #endif
      `,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec2 vFx;\nuniform vec3 uFlash;\n${BAYER_GLSL}`)
      .replace("#include <color_fragment>", "#include <color_fragment>\nif ( vFx.x < 0.999 && foeBayer( gl_FragCoord.xy ) > vFx.x ) discard;")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += uFlash * vFx.y;");
  };
  m.customProgramCacheKey = () => "open-foes-solid-v1";
  return m;
}

/** The glow parts' material: unlit, the instance's colour its light (rgb) and fade (alpha, dithered). */
export function glowMaterial(): MeshBasicMaterial {
  const m = lamp(new MeshBasicMaterial({ name: "open-foes-glow", vertexColors: true, toneMapped: false }));
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${BAYER_GLSL}`)
      .replace("#include <color_fragment>", "#include <color_fragment>\nif ( diffuseColor.a < 0.999 && foeBayer( gl_FragCoord.xy ) > diffuseColor.a ) discard;\ndiffuseColor.a = 1.0;");
  };
  m.customProgramCacheKey = () => "open-foes-glow-v1";
  return m;
}

/* ------------------------------------------------------------------ decals */

/** Shapes the decal shader draws. */
const DECAL = { shadow: 0, arc: 1, circle: 2, lane: 3, ring: 4 } as const;

const DECAL_VERTEX = /* glsl */ `
  attribute vec4 aPos;    // x y z, radius
  attribute vec4 aDir;    // yaw, the ground's normal x and z, shape
  attribute vec4 aParam;  // cone (half-angle; a lane's half-width share), fill, flash, alpha
  attribute vec3 aColor;
  varying vec2 vUv;
  varying vec4 vParam;
  varying vec3 vColor;
  varying float vShape;
  varying float vRadius;
  void main() {
    float c = cos( aDir.x );
    float s = sin( aDir.x );
    // The quad's local (x, z) turned by yaw (rotation.y), on the plane through the centre with the ground's normal.
    vec2 local = position.xy * aPos.w;
    float ox = local.x * c + local.y * s;
    float oz = -local.x * s + local.y * c;
    float ny = sqrt( max( 0.05, 1.0 - aDir.y * aDir.y - aDir.z * aDir.z ) );
    float oy = -( aDir.y * ox + aDir.z * oz ) / ny;
    vec3 world = aPos.xyz + vec3( ox, oy + 0.05, oz );
    gl_Position = projectionMatrix * viewMatrix * vec4( world, 1.0 );
    vUv = position.xy;
    vParam = aParam;
    vColor = aColor;
    vShape = aDir.w;
    vRadius = aPos.w;
  }
`;

const DECAL_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying vec4 vParam;
  varying vec3 vColor;
  varying float vShape;
  varying float vRadius;
  float band( float d, float w ) {
    float aa = fwidth( d ) * 1.2;
    return 1.0 - smoothstep( w - aa, w + aa, abs( d ) );
  }
  void main() {
    vec2 p = vUv;
    float r = length( p );
    float fill = vParam.y;
    float flash = vParam.z;
    float alpha = vParam.w;
    float a = 0.0;
    vec3 col = vColor;
    // Edge widths in units of the radius (about 6 cm whatever its size).
    float edge = 0.06 / max( 0.5, vRadius );
    if ( vShape < 0.5 ) {
      a = ( 1.0 - smoothstep( 0.15, 1.0, r ) ) * 0.55;
    } else if ( vShape < 1.5 ) {
      // An arc: the sector within cone of +y (forward), out to the radius.
      float ang = abs( atan( p.x, p.y ) );
      float cone = vParam.x;
      float aa = fwidth( ang ) * 1.5 + 0.002;
      float inside = ( 1.0 - smoothstep( cone - aa, cone + aa, ang ) ) * ( 1.0 - smoothstep( 1.0 - fwidth( r ) * 1.5, 1.0, r ) );
      float rim = max( band( r - 1.0 + edge, edge ), band( ( ang - cone ) * r, edge ) ) * inside;
      float filled = ( 1.0 - smoothstep( fill - 0.02, fill, r ) ) * inside;
      float front = band( r - fill, edge * 1.4 ) * inside * step( 0.02, fill ) * step( fill, 0.99 );
      a = inside * 0.16 + filled * 0.34 + rim * 0.75 + front * 0.6;
      a = max( a, inside * flash );
      col = mix( col, vec3( 1.0, 0.92, 0.96 ), flash * 0.75 );
    } else if ( vShape < 2.5 ) {
      // A circle: its ring, filling in from the middle.
      float inside = 1.0 - smoothstep( 1.0 - fwidth( r ) * 1.5, 1.0, r );
      float rim = band( r - 1.0 + edge * 1.5, edge * 1.5 ) * inside;
      float filled = ( 1.0 - smoothstep( fill - 0.03, fill, r ) ) * inside;
      float cross = ( band( p.x, edge * 0.6 ) + band( p.y, edge * 0.6 ) ) * step( r, 0.22 );
      a = inside * 0.14 + filled * 0.36 + rim * 0.8 + cross * 0.7;
      a = max( a, inside * flash );
      col = mix( col, vec3( 1.0, 0.92, 0.96 ), flash * 0.75 );
    } else if ( vShape < 3.5 ) {
      // A lane: forward from the centre, the cone param its half-width share.
      float w = vParam.x;
      float inside = step( abs( p.x ), w ) * step( 0.0, p.y ) * step( p.y, 1.0 );
      float rim = max( band( abs( p.x ) - w, edge ), band( p.y - 1.0, edge ) ) * step( 0.0, p.y ) * step( abs( p.x ), w + edge );
      float filled = step( p.y, fill ) * inside;
      a = inside * 0.16 + filled * 0.34 + rim * 0.75;
      a = max( a, inside * flash );
      col = mix( col, vec3( 1.0, 0.92, 0.96 ), flash * 0.75 );
    } else {
      // A shock ring: a band at the fill's radius.
      a = band( r - fill, 0.06 + 0.1 * ( 1.0 - fill ) ) * ( 1.0 - smoothstep( 0.98, 1.0, r ) );
    }
    a *= alpha;
    if ( a < 0.004 ) discard;
    gl_FragColor = vec4( col, a );
    #include <colorspace_fragment>
  }
`;

class Decals {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly pos: InstancedBufferAttribute;
  private readonly dir: InstancedBufferAttribute;
  private readonly param: InstancedBufferAttribute;
  private readonly color: InstancedBufferAttribute;
  private n = 0;

  constructor(readonly capacity: number) {
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    // Wound to face up once the quad's (x, y) lies along the ground's (x, z).
    this.geometry.setIndex([0, 2, 1, 0, 3, 2]);
    const attr = (size: number) => new InstancedBufferAttribute(new Float32Array(capacity * size), size).setUsage(DynamicDrawUsage);
    this.pos = attr(4);
    this.dir = attr(4);
    this.param = attr(4);
    this.color = attr(3);
    this.geometry.setAttribute("aPos", this.pos);
    this.geometry.setAttribute("aDir", this.dir);
    this.geometry.setAttribute("aParam", this.param);
    this.geometry.setAttribute("aColor", this.color);
    this.geometry.instanceCount = 0;
    this.material = new ShaderMaterial({ name: "open-foes-decals", vertexShader: DECAL_VERTEX, fragmentShader: DECAL_FRAGMENT, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = "open-foes-decals";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
  }

  get count(): number {
    return this.n;
  }

  begin(): void {
    this.n = 0;
  }

  add(shape: number, x: number, y: number, z: number, radius: number, yaw: number, nx: number, nz: number, cone: number, fill: number, flash: number, alpha: number, color: Color): void {
    if (this.n >= this.capacity || alpha <= 0.003) return;
    const o = this.n * 4;
    const P = this.pos.array as Float32Array;
    const D = this.dir.array as Float32Array;
    const Q = this.param.array as Float32Array;
    const C = this.color.array as Float32Array;
    P[o] = x;
    P[o + 1] = y;
    P[o + 2] = z;
    P[o + 3] = radius;
    D[o] = yaw;
    D[o + 1] = nx;
    D[o + 2] = nz;
    D[o + 3] = shape;
    Q[o] = cone;
    Q[o + 1] = fill;
    Q[o + 2] = flash;
    Q[o + 3] = alpha;
    C[this.n * 3] = color.r;
    C[this.n * 3 + 1] = color.g;
    C[this.n * 3 + 2] = color.b;
    this.n += 1;
  }

  end(): void {
    this.geometry.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n === 0) return;
    for (const [a, size] of [
      [this.pos, 4],
      [this.dir, 4],
      [this.param, 4],
      [this.color, 3],
    ] as const) {
      a.addUpdateRange(0, this.n * size);
      a.needsUpdate = true;
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/* ------------------------------------------------------------------ marks over the foes */

const MARK_VERTEX = /* glsl */ `
  attribute vec4 aCenter; // x y z, height (m)
  attribute vec4 aParam;  // kind (0 pips, 1 alert), pips, lit, alpha
  attribute float aWidth;
  varying vec2 vUv;
  varying vec4 vParam;
  varying vec2 vSize;
  void main() {
    vec4 mv = modelViewMatrix * vec4( aCenter.xyz, 1.0 );
    vec2 size = vec2( aWidth, aCenter.w );
    mv.xy += position.xy * size * 0.5;
    gl_Position = projectionMatrix * mv;
    vUv = position.xy;
    vParam = aParam;
    vSize = size;
  }
`;

const MARK_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying vec4 vParam;
  varying vec2 vSize;
  float box( vec2 p, vec2 b, float r ) {
    vec2 q = abs( p ) - b + r;
    return length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ) - r;
  }
  void main() {
    vec4 outc = vec4( 0.0 );
    if ( vParam.x < 0.5 ) {
      // Pips: n cells across, the first lit ones coral, the rest dark; a dark outline round each.
      float n = vParam.y;
      float lit = vParam.z;
      vec2 p = vUv * vSize * 0.5;
      float gap = vSize.y * 0.35;
      float cell = ( vSize.x - gap * ( n - 1.0 ) ) / n;
      float x = p.x + vSize.x * 0.5;
      float i = floor( x / ( cell + gap ) );
      float cx = x - i * ( cell + gap ) - cell * 0.5;
      float d = box( vec2( cx, p.y ), vec2( cell * 0.5, vSize.y * 0.5 ), vSize.y * 0.3 );
      float aa = fwidth( d );
      float body = 1.0 - smoothstep( -aa, aa, d );
      float inner = 1.0 - smoothstep( -aa, aa, d + vSize.y * 0.16 );
      vec3 on = mix( vec3( 1.0, 0.147, 0.105 ), vec3( 1.0, 0.56, 0.45 ), smoothstep( -0.2, 1.0, p.y / ( vSize.y * 0.5 ) ) );
      vec3 off = vec3( 0.03, 0.05, 0.13 );
      vec3 fillc = i < lit ? on : off;
      float fillA = i < lit ? 1.0 : 0.55;
      outc = vec4( mix( vec3( 0.002, 0.004, 0.012 ), fillc, inner ), body * mix( 0.9, fillA, inner ) );
      if ( i >= n ) outc.a = 0.0;
    } else {
      // The "Alerted" glyph: a coral disc with a dark rim, a white "!".
      vec2 p = vUv;
      float r = length( p );
      float aa = fwidth( r ) * 1.2;
      float disc = 1.0 - smoothstep( 1.0 - aa, 1.0, r );
      float rim = smoothstep( 0.8 - aa, 0.8, r );
      float bar = box( p - vec2( 0.0, 0.16 ), vec2( 0.11, 0.36 ), 0.1 );
      float dot = length( p - vec2( 0.0, -0.42 ) ) - 0.12;
      float mark = 1.0 - smoothstep( -fwidth( bar ), fwidth( bar ), min( bar, dot ) );
      vec3 c = mix( vec3( 1.0, 0.147, 0.105 ), vec3( 0.002, 0.004, 0.012 ), rim );
      c = mix( c, vec3( 1.0 ), mark );
      outc = vec4( c, disc );
    }
    outc.a *= vParam.w;
    if ( outc.a < 0.01 ) discard;
    gl_FragColor = outc;
    #include <colorspace_fragment>
  }
`;

class Marks {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly center: InstancedBufferAttribute;
  private readonly param: InstancedBufferAttribute;
  private readonly width: InstancedBufferAttribute;
  private n = 0;

  constructor(readonly capacity: number) {
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.center = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.param = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.width = new InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("aCenter", this.center);
    this.geometry.setAttribute("aParam", this.param);
    this.geometry.setAttribute("aWidth", this.width);
    this.geometry.instanceCount = 0;
    this.material = new ShaderMaterial({ name: "open-foes-marks", vertexShader: MARK_VERTEX, fragmentShader: MARK_FRAGMENT, transparent: true, depthWrite: false });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = "open-foes-marks";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.visible = false;
  }

  get count(): number {
    return this.n;
  }

  begin(): void {
    this.n = 0;
  }

  add(kind: number, x: number, y: number, z: number, width: number, height: number, pips: number, lit: number, alpha: number): void {
    if (this.n >= this.capacity || alpha <= 0.01) return;
    const o = this.n * 4;
    const C = this.center.array as Float32Array;
    const P = this.param.array as Float32Array;
    C[o] = x;
    C[o + 1] = y;
    C[o + 2] = z;
    C[o + 3] = height;
    P[o] = kind;
    P[o + 1] = pips;
    P[o + 2] = lit;
    P[o + 3] = alpha;
    (this.width.array as Float32Array)[this.n] = width;
    this.n += 1;
  }

  end(): void {
    this.geometry.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n === 0) return;
    this.center.addUpdateRange(0, this.n * 4);
    this.center.needsUpdate = true;
    this.param.addUpdateRange(0, this.n * 4);
    this.param.needsUpdate = true;
    this.width.addUpdateRange(0, this.n);
    this.width.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/* ------------------------------------------------------------------ effects */

const FX_VERTEX = /* glsl */ `
  attribute vec4 aCenter;
  attribute vec4 aColor;
  varying vec2 vUv;
  varying vec4 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4( aCenter.xyz, 1.0 );
    mv.xy += position.xy * aCenter.w;
    gl_Position = projectionMatrix * mv;
    vUv = position.xy;
    vColor = aColor;
  }
`;

const FX_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying vec4 vColor;
  void main() {
    float r = length( vUv );
    float a = 1.0 - smoothstep( 0.0, 1.0, r );
    a = a * a * vColor.a;
    // A hot white core.
    vec3 c = mix( vColor.rgb, vec3( 1.0 ), ( 1.0 - smoothstep( 0.0, 0.35, r ) ) * 0.6 );
    if ( a < 0.004 ) discard;
    gl_FragColor = vec4( c, a );
    #include <colorspace_fragment>
  }
`;

/** Per particle: x y z, vx vy vz, age, life, size from, size to, r g b, alpha, gravity, drag, homing (0 free, 1 into the target). */
const FXS = 17;

/**
 * Additive camera-facing glows: particles that fly, fall and fade (sparks, bursts, the bolt's
 * trail, scrap homing into you) and glows that last one frame (a bolt's light, a charge). One
 * instanced draw; nothing allocates per frame.
 */
export class FxField {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: ShaderMaterial;
  private readonly center: InstancedBufferAttribute;
  private readonly color: InstancedBufferAttribute;
  private readonly data: Float32Array;
  private live = 0;
  private drawn = 0;
  private seed = 7;
  /** The share of each burst of sparks kept, and of the pool in use (settings.particles: half on the low tier). */
  keep = 1;

  constructor(readonly capacity: number) {
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.center = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.color = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("aCenter", this.center);
    this.geometry.setAttribute("aColor", this.color);
    this.geometry.instanceCount = 0;
    this.material = glow(new ShaderMaterial({ name: "open-foes-fx", vertexShader: FX_VERTEX, fragmentShader: FX_FRAGMENT, transparent: true, depthWrite: false, }));
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = "open-foes-fx";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
    this.mesh.visible = false;
    this.data = new Float32Array(capacity * FXS);
  }

  get count(): number {
    return this.drawn;
  }

  random(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  /** A particle (it lives `life` s). */
  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size0: number, size1: number, color: Color, alpha: number, gravity = 0, drag = 1.5, homing = 0): void {
    if (this.live >= (this.keep < 1 ? Math.ceil(this.capacity * this.keep) : this.capacity)) return;
    const d = this.data;
    const o = this.live * FXS;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = vx;
    d[o + 4] = vy;
    d[o + 5] = vz;
    d[o + 6] = 0;
    d[o + 7] = life;
    d[o + 8] = size0;
    d[o + 9] = size1;
    d[o + 10] = color.r;
    d[o + 11] = color.g;
    d[o + 12] = color.b;
    d[o + 13] = alpha;
    d[o + 14] = gravity;
    d[o + 15] = drag;
    d[o + 16] = homing;
    this.live += 1;
  }

  /** `count` sparks flying out of (x, y, z): fast, falling. */
  sparks(x: number, y: number, z: number, count: number, speed: number, a: Color, b: Color): void {
    const n = this.keep < 1 ? Math.max(1, Math.round(count * this.keep)) : count;
    for (let k = 0; k < n; k += 1) {
      const t = this.random() * Math.PI * 2;
      const up = this.random() * 0.9 + 0.2;
      const s = speed * (0.5 + this.random() * 0.7);
      this.spawn(x, y, z, Math.cos(t) * s, up * s, Math.sin(t) * s, 0.22 + this.random() * 0.25, 0.12, 0.03, this.random() > 0.5 ? a : b, 1, 14, 2.5);
    }
  }

  /** Steps the particles (`dt` s; 0 holds them where they are), homing ones toward (tx, ty, tz); then the frame's glows go after them (begin). */
  step(dt: number, tx: number, ty: number, tz: number): void {
    const d = this.data;
    const C = this.center.array as Float32Array;
    const K = this.color.array as Float32Array;
    let i = 0;
    while (i < this.live) {
      const o = i * FXS;
      const age = d[o + 6]! + dt;
      if (age >= d[o + 7]!) {
        // Swap the last one in.
        const last = (this.live - 1) * FXS;
        for (let k = 0; k < FXS; k += 1) d[o + k] = d[last + k]!;
        this.live -= 1;
        continue;
      }
      d[o + 6] = age;
      const t = age / d[o + 7]!;
      if (d[o + 16]! > 0) {
        // Homing: out on its own way at first, then pulled in harder and harder.
        const pull = t * t * 26 * dt;
        d[o + 3] = d[o + 3]! * Math.exp(-3 * dt) + (tx - d[o]!) * pull * 4;
        d[o + 4] = d[o + 4]! * Math.exp(-3 * dt) + (ty - d[o + 1]!) * pull * 4;
        d[o + 5] = d[o + 5]! * Math.exp(-3 * dt) + (tz - d[o + 2]!) * pull * 4;
        if (t > 0.92) {
          d[o] = tx;
          d[o + 1] = ty;
          d[o + 2] = tz;
        }
      } else {
        const drag = Math.exp(-d[o + 15]! * dt);
        d[o + 3] = d[o + 3]! * drag;
        d[o + 4] = d[o + 4]! * drag - d[o + 14]! * dt;
        d[o + 5] = d[o + 5]! * drag;
      }
      d[o] = d[o]! + d[o + 3]! * dt;
      d[o + 1] = d[o + 1]! + d[o + 4]! * dt;
      d[o + 2] = d[o + 2]! + d[o + 5]! * dt;
      const c = i * 4;
      C[c] = d[o]!;
      C[c + 1] = d[o + 1]!;
      C[c + 2] = d[o + 2]!;
      C[c + 3] = d[o + 8]! + (d[o + 9]! - d[o + 8]!) * t;
      K[c] = d[o + 10]!;
      K[c + 1] = d[o + 11]!;
      K[c + 2] = d[o + 12]!;
      K[c + 3] = d[o + 13]! * (1 - t * t);
      i += 1;
    }
    this.drawn = this.live;
  }

  /** A glow for this frame only (after step). */
  glow(x: number, y: number, z: number, size: number, color: Color, alpha: number): void {
    if (this.drawn >= this.capacity || alpha <= 0.003) return;
    const c = this.drawn * 4;
    const C = this.center.array as Float32Array;
    const K = this.color.array as Float32Array;
    C[c] = x;
    C[c + 1] = y;
    C[c + 2] = z;
    C[c + 3] = size;
    K[c] = color.r;
    K[c + 1] = color.g;
    K[c + 2] = color.b;
    K[c + 3] = alpha;
    this.drawn += 1;
  }

  end(): void {
    this.geometry.instanceCount = this.drawn;
    this.mesh.visible = this.drawn > 0;
    if (this.drawn === 0) return;
    this.center.addUpdateRange(0, this.drawn * 4);
    this.center.needsUpdate = true;
    this.color.addUpdateRange(0, this.drawn * 4);
    this.color.needsUpdate = true;
  }

  clear(): void {
    this.live = 0;
    this.drawn = 0;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/* ------------------------------------------------------------------ batching */

export class Batch {
  readonly mesh: BatchedMesh;
  private readonly ids = new Map<BufferGeometry, number>();

  constructor(name: string, geometries: readonly { g: BufferGeometry; n: number }[], material: Material) {
    const instances = geometries.reduce((sum, x) => sum + x.n, 0);
    const vertices = geometries.reduce((sum, x) => sum + x.g.getAttribute("position").count, 0);
    const indices = geometries.reduce((sum, x) => sum + (x.g.getIndex()?.count ?? 0), 0);
    this.mesh = new BatchedMesh(Math.max(1, instances), Math.max(3, vertices), Math.max(3, indices), material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.perObjectFrustumCulled = true;
    this.mesh.sortObjects = false;
    for (const { g } of geometries) this.ids.set(g, this.mesh.addGeometry(g));
  }

  add(geometry: BufferGeometry): number {
    const id = this.mesh.addInstance(this.ids.get(geometry)!);
    this.mesh.setMatrixAt(id, IDENTITY);
    this.mesh.setColorAt(id, FX_IDLE);
    this.mesh.setVisibleAt(id, false);
    return id;
  }
}

/** A solid part's (fade, flash): drawn, not flashing. */
export const FX_IDLE = new Vector4(1, 0, 0, 1);

/* ------------------------------------------------------------------ per foe, the client's own */

interface FoeView {
  /** The mode it was drawn in last, and when (this.time) it began. */
  mode: campaign.FoeMode;
  since: number;
  /** When it was last hit (flash), fell (-1: alive), was alerted (-1: never), swung or fired (the decal's flash). */
  hitAt: number;
  deadAt: number;
  alertAt: number;
  swingAt: number;
  /** Its drawn pose last frame (for speed and the walk cycle), the walk cycle, its smoothed velocity (m/s, world). */
  px: number;
  py: number;
  pz: number;
  gait: number;
  vx: number;
  vz: number;
  speed: number;
  /** Where it fell from (a drone: its height over the floor then). */
  fallFrom: number;
  /** The last telegraph drawn (to fade out after the swing): shape 0 none. */
  vol: campaign.FoeVolume | null;
  volAt: number;
  /** This tell's bolt has left the drone (its muzzle flash shown). */
  launched: boolean;
  seed: number;
  /** A Bulwark: when its plate last blocked, broke (and where its halves started), came back; its fuel pack last took a hit; its guard was broken last frame; dust last kicked up. */
  blockAt: number;
  breakAt: number;
  backAt: number;
  weakAt: number;
  broken: boolean;
  /** The animation LOD's last pose (a far foe's, kept for the frames it isn't posed). */
  pose: SentryPose | null;
  dustAt: number;
  bx: number;
  by: number;
  bz: number;
  byaw: number;
  /** The plate's halves that have hit the ground since it broke (bits 1 and 2). */
  landed: number;
}

function freshView(i: number): FoeView {
  return { mode: "idle", since: 0, hitAt: -10, deadAt: -1, alertAt: -10, swingAt: -10, px: 0, py: 0, pz: 0, gait: 0, vx: 0, vz: 0, speed: 0, fallFrom: 0, vol: null, volAt: -10, launched: false, seed: ((i * 0.61803) % 1 + 1) % 1, blockAt: -10, breakAt: -10, backAt: -10, weakAt: -10, broken: false, dustAt: -10, bx: 0, by: 0, bz: 0, byaw: 0, landed: 0, pose: null };
}


interface SentrySlot {
  parts: number[];
  visor: number;
  core: number;
  clamp: number;
}

interface BulwarkSlot extends SentrySlot {
  plate: number;
  halves: [number, number];
  fuel: number;
}

interface DroneSlot {
  body: number;
  rotors: number[];
  eye: number;
}

/** A bolt Rally sent back: from the circle up to the drone, gold. */
interface Reflected {
  foe: number;
  x: number;
  y: number;
  z: number;
  age: number;
}

const m0 = new Matrix4();
const m1 = new Matrix4();
const m2 = new Matrix4();
const mRoot = new Matrix4();
const mWaist = new Matrix4();
const mTorso = new Matrix4();
const mArm = new Matrix4();
const mLeg = new Matrix4();
const q = new Quaternion();
const e = new Euler();
const v = new Vector3();
const s1 = new Vector3(1, 1, 1);
const s2 = new Vector3(1, 1, 1);
const dustAt = new Vector3();
const clamp01 = (k: number): number => (k < 0 ? 0 : k > 1 ? 1 : k);
const smooth01 = (k: number): number => {
  const t = clamp01(k);
  return t * t * (3 - 2 * t);
};
const v4 = new Vector4();
const dir = new Vector3();
const FORWARD = new Vector3(0, 0, 1);
const tint = new Color();
const pose: FoePose = { x: 0, y: 0, z: 0, yaw: 0 };
const feet = { x: 0, y: 0, z: 0 };

/** parent × T(x, y, z) × R(euler XYZ order given) into out. */
export function joint(out: Matrix4, parent: Matrix4, x: number, y: number, z: number, rx: number, ry: number, rz: number, order: "XYZ" | "YXZ" | "ZXY" = "YXZ"): Matrix4 {
  q.setFromEuler(e.set(rx, ry, rz, order));
  m0.compose(v.set(x, y, z), q, s1);
  return out.multiplyMatrices(parent, m0);
}

export class OpenFoesRuntime {
  readonly root = new Group();
  reducedMotion = false;
  private readonly chapter: Chapter;
  private readonly ec: campaign.EncountersCtx | null;
  private readonly cx: campaign.CombatCtx;
  private readonly materials: Material[] = [];
  private readonly geometries: BufferGeometry[] = [];
  private readonly solid: Batch;
  private readonly glow: Batch;
  private readonly decals = new Decals(MAX_DECALS);
  private readonly marks = new Marks(MAX_MARKS);
  private readonly fx = new FxField(MAX_FX);
  private readonly sentries: SentrySlot[];
  private readonly crushers: BulwarkSlot[];
  /** Dust off a Bulwark's charge (the island's SmokeField). */
  private readonly smoke = new SmokeField(160);
  /** Per foe: its record in state.bosses (-1 none), for the state it was made for. */
  private recordOf: Int32Array = new Int32Array(0);
  private readonly drones: DroneSlot[];
  private readonly bolts: number[];
  private readonly range: number;
  private views: FoeView[] = [];
  private state: campaign.CampaignWorldState | null = null;
  private seenSeq = 0;
  private time = 0;
  private readonly reflected: Reflected[] = [];
  /** Shock rings spreading on the ground (a stagger, a bolt landing). */
  private readonly shocks: { x: number; y: number; z: number; radius: number; age: number }[] = [];
  /** Where the last foe of each encounter fell (its reward bursts out there). */
  private readonly lastDown = new Map<number, { x: number; y: number; z: number }>();
  private readonly order: number[] = [];
  private readonly dist: Float64Array;
  private readonly sp: SentryPose = freshSentryPose();
  private readonly spIn: SentryPoseInput = { mode: "idle", progress: 0, modeTime: 0, swing: 0, gait: 0, speed: 0, time: 0, seed: 0, deadTime: 0 };
  private readonly da: DroneAttitude = { bob: 0, pitch: 0, roll: 0, spin: 0, eye: 0, fade: 1 };
  private readonly daIn: DroneInput = { mode: "idle", progress: 0, time: 0, seed: 0, forward: 0, left: 0, deadTime: 0 };
  /** The animation LOD: foes past this far (m) are posed every other frame (0: every frame), and the frames counted for it. */
  private readonly animLod: number;
  private frame = 0;
  /** Draw calls this frame (at most five). */
  drawCalls = 0;
  /** Foes drawn this frame (sentries, drones). */

  constructor(chapter: Chapter, settings: OpenSettings) {
    this.chapter = chapter;
    this.ec = campaign.encountersCtxOf(chapter);
    this.cx = campaign.combatCtxOf(chapter);
    this.range = Math.max(90, settings.cull.prop.drawDistance * 1.1);
    this.dist = new Float64Array(Math.max(1, chapter.encounters?.spawns.length ?? 1));
    this.animLod = settings.animLodDistance;
    this.fx.keep = settings.particles;

    const G = {
      pelvis: golem.pelvis(),
      torso: golem.torso(),
      head: golem.head(),
      upper: golem.upper(),
      foreL: golem.foreL(),
      foreR: golem.foreR(),
      thigh: golem.thigh(),
      shin: golem.shin(),
      droneBody: wisp.body(),
      rotor: wisp.shards(),
      visor: golem.eyes(),
      core: golem.core(),
      clamp: golem.edge(),
      eye: wisp.eye(),
      bolt: wisp.bolt(),
      crTorso: bulwark.torso(),
      crUpper: bulwark.upper(),
      plate: bulwark.plate(0),
      plateR: bulwark.plate(-1),
      plateL: bulwark.plate(1),
      fuel: bulwark.embers(),
    };
    this.geometries.push(...Object.values(G));
    const solid = solidMaterial(settings);
    const glow = glowMaterial();
    this.materials.push(solid, glow);
    const S = MAX_SENTRIES;
    const D = MAX_DRONES;
    const C = MAX_CRUSHERS;
    this.solid = new Batch(
      "open-foes",
      [
        { g: G.pelvis, n: S + C },
        { g: G.torso, n: S },
        { g: G.head, n: S + C },
        { g: G.upper, n: S * 2 },
        { g: G.foreL, n: S + C },
        { g: G.foreR, n: S + C },
        { g: G.thigh, n: (S + C) * 2 },
        { g: G.shin, n: (S + C) * 2 },
        { g: G.droneBody, n: D },
        { g: G.rotor, n: D * 4 },
        { g: G.crTorso, n: C },
        { g: G.crUpper, n: C * 2 },
        { g: G.plate, n: C },
        { g: G.plateL, n: C },
        { g: G.plateR, n: C },
      ],
      solid,
    );
    this.solid.mesh.castShadow = settings.shadows;
    this.solid.mesh.receiveShadow = settings.shadows;
    this.glow = new Batch(
      "open-foes-glow",
      [
        { g: G.visor, n: S + C },
        { g: G.core, n: S + C },
        { g: G.clamp, n: S + C },
        { g: G.eye, n: D },
        { g: G.bolt, n: MAX_BOLTS },
        { g: G.fuel, n: C },
      ],
      glow,
    );
    this.sentries = Array.from({ length: S }, () => ({
      // pelvis, torso, head, upper L, fore L, upper R, fore R, thigh L, shin L, thigh R, shin R
      parts: [G.pelvis, G.torso, G.head, G.upper, G.foreL, G.upper, G.foreR, G.thigh, G.shin, G.thigh, G.shin].map((g) => this.solid.add(g)),
      visor: this.glow.add(G.visor),
      core: this.glow.add(G.core),
      clamp: this.glow.add(G.clamp),
    }));
    this.crushers = Array.from({ length: C }, () => ({
      parts: [G.pelvis, G.crTorso, G.head, G.crUpper, G.foreL, G.crUpper, G.foreR, G.thigh, G.shin, G.thigh, G.shin].map((g) => this.solid.add(g)),
      visor: this.glow.add(G.visor),
      core: this.glow.add(G.core),
      clamp: this.glow.add(G.clamp),
      plate: this.solid.add(G.plate),
      halves: [this.solid.add(G.plateL), this.solid.add(G.plateR)] as [number, number],
      fuel: this.glow.add(G.fuel),
    }));
    this.drones = Array.from({ length: D }, () => ({ body: this.solid.add(G.droneBody), rotors: [0, 1, 2, 3].map(() => this.solid.add(G.rotor)), eye: this.glow.add(G.eye) }));
    this.bolts = Array.from({ length: MAX_BOLTS }, () => this.glow.add(G.bolt));
    this.root.name = "open-foes";
    this.root.add(this.solid.mesh, this.glow.mesh, this.decals.mesh, this.marks.mesh, this.fx.mesh, this.smoke.mesh);
  }

  /**
   * One frame: the foes' events since the last (flashes, sparks, bursts, deaths, the alert,
   * the hitstop), then every foe in range posed between the sim's ticks, the telegraphs, the
   * marks and the effects. Held (a hitstop), nothing moves.
   */
  update(walker: OpenWalker, camera: { x: number; y: number; z: number }, delta: number): void {
    const dt = Math.min(0.1, Math.max(0, delta));
    const state = walker.state;
    const held = walker.viewHeld;
    const live = !walker.paused && !held;
    if (this.state !== state || this.views.length !== state.foes.length) {
      // A new state (a save restored, a restart): no effects carried into it.
      this.state = state;
      this.views = state.foes.map((_, i) => freshView(i));
      this.seenSeq = walker.seq;
      this.reflected.length = 0;
      this.fx.clear();
      this.smoke.clear();
      this.recordOf = new Int32Array(state.foes.length).fill(-1);
      (state.bosses ?? []).forEach((r, k) => {
        if (r.foe >= 0 && r.foe < state.foes.length) this.recordOf[r.foe] = k;
      });
      for (let i = 0; i < state.foes.length; i += 1) {
        walker.foeDrawn(i, pose);
        const fv = this.views[i]!;
        fv.px = pose.x;
        fv.py = pose.y;
        fv.pz = pose.z;
        fv.mode = state.foes[i]!.mode;
      }
    }
    if (live) this.time += dt;
    this.frame += 1;
    this.events(walker);
    if (held) {
      // The hitstop: everything stays as it was drawn.
      return;
    }
    const time = this.time;
    const ec = this.ec;
    const foes = state.foes;
    walker.drawn(feet);

    // Which foes: present (or fallen not long since), in range, nearest first.
    this.order.length = 0;
    for (let i = 0; i < foes.length; i += 1) {
      const f = foes[i]!;
      const fv = this.views[i]!;
      const big = f.kind === "haulback" || f.kind === "dockwarden";
      const shown = f.mode === "dead" ? fv.deadAt >= 0 && time - fv.deadAt < (big ? BOSS_DEAD_SECONDS : DEAD_SECONDS) : ec !== null && campaign.foePresent(ec, state, i);
      if (!shown) continue;
      walker.foeDrawn(i, pose);
      const d = (pose.x - camera.x) * (pose.x - camera.x) + (pose.z - camera.z) * (pose.z - camera.z);
      if (d > this.range * this.range) continue;
      this.dist[i] = d;
      this.order.push(i);
    }
    this.order.sort((a, b) => this.dist[a]! - this.dist[b]!);

    const solid = this.solid.mesh;
    const glow = this.glow.mesh;
    this.decals.begin();
    this.marks.begin();
    this.fx.step(live ? dt : 0, feet.x, feet.y + 1.1, feet.z);
    this.smoke.reducedMotion = this.reducedMotion;
    if (live) this.smoke.update(dt);
    let ns = 0;
    let nc = 0;
    let nd = 0;
    let nb = 0;
    for (const i of this.order) {
      const f = foes[i]!;
      const fv = this.views[i]!;
      walker.foeDrawn(i, pose);
      // Mode changes (the client's clock for each), speed and the walk cycle from how it's drawn moving.
      if (f.mode !== fv.mode) {
        if (f.mode === "alert") fv.alertAt = time;
        if (f.mode === "tell") fv.launched = false;
        if (fv.mode === "dead" && f.mode !== "dead") fv.deadAt = -1;
        fv.mode = f.mode;
        fv.since = time;
      }
      const mx = pose.x - fv.px;
      const mz = pose.z - fv.pz;
      const moved = Math.hypot(mx, mz);
      if (dt > 0 && moved < 3) {
        const k = 1 - Math.exp(-10 * dt);
        fv.vx += (mx / dt - fv.vx) * k;
        fv.vz += (mz / dt - fv.vz) * k;
        fv.speed = Math.hypot(fv.vx, fv.vz);
        // A walk's cycle (two steps) covers 1.4 m, a run's 2.4 m.
        fv.gait += (moved / (fv.speed > RUN_OVER ? 2.4 : 1.4)) * Math.PI * 2;
      }
      fv.px = pose.x;
      fv.py = pose.y;
      fv.pz = pose.z;
      const progress = modeProgress(f, this.cx.foeTicks, this.ec?.ticks.alert);
      const flash = Math.max(0, 1 - (time - fv.hitAt) / FLASH_SECONDS);
      const dead = f.mode === "dead";
      const deadTime = dead && fv.deadAt >= 0 ? time - fv.deadAt : 0;

      if (f.kind === "sentry") {
        if (ns >= this.sentries.length) continue;
        const slot = this.sentries[ns]!;
        ns += 1;
        const inp = this.spIn;
        inp.mode = f.mode;
        inp.progress = progress;
        inp.modeTime = time - fv.since;
        inp.swing = f.swing;
        inp.gait = fv.gait;
        inp.speed = fv.speed;
        inp.time = time + fv.seed * 10;
        inp.seed = fv.seed;
        inp.deadTime = deadTime;
        const sp = this.lodPose(i, fv, sentryPose, inp);
        if (this.reducedMotion && dead) sp.rootPitch = -Math.PI / 2;
        this.poseSentry(slot, pose, sp, flash);
        // Its shadow, and the visor's halo while it winds up.
        this.decals.add(DECAL.shadow, pose.x, pose.y, pose.z, 0.62, 0, 0, 0, 0, 0, 0, 0.75 * sp.fade, SHADOW);
        if (f.mode === "tell" && progress > 0.1) {
          v.set(0, SK.neckY + 0.22, 0.28).applyMatrix4(mTorso);
          this.fx.glow(v.x, v.y, v.z, 0.32 + 0.28 * progress, CORAL_GLOW, 0.35 + 0.45 * progress);
        }
      } else if (f.kind === "crusher") {
        if (nc >= this.crushers.length) continue;
        const slot = this.crushers[nc]!;
        nc += 1;
        this.drawBulwark(slot, i, f, fv, progress, flash, deadTime, live, dt);
      } else if (f.kind === "haulback" || f.kind === "dockwarden") {
        // A boss (open-bosses.ts draws it): its soft shadow.
        const fade = dead ? Math.max(0, 1 - Math.max(0, deadTime - (BOSS_DEAD_SECONDS - 1))) : 1;
        this.decals.add(DECAL.shadow, pose.x, pose.y, pose.z, f.kind === "haulback" ? 4.2 : 2.6, 0, 0, 0, 0, 0, 0, 0.7 * fade, SHADOW);
      } else if (f.kind === "drone") {
        if (nd >= this.drones.length) continue;
        const slot = this.drones[nd]!;
        nd += 1;
        const inp = this.daIn;
        inp.mode = f.mode;
        inp.progress = progress;
        inp.time = time;
        inp.seed = fv.seed;
        const c = Math.cos(pose.yaw);
        const s = Math.sin(pose.yaw);
        inp.forward = fv.vx * s + fv.vz * c;
        inp.left = fv.vx * c - fv.vz * s;
        inp.deadTime = deadTime;
        const at = droneAttitude(inp, this.da);
        let y = pose.y + at.bob;
        if (dead) y = pose.y + droneFallHeight(fv.fallFrom, deadTime) + 0.12;
        this.poseDrone(slot, pose.x, y, pose.z, pose.yaw, at, flash, time + fv.seed * 3);
        const floor = Math.max(openWorld.standY(walker.world, Math.round(pose.x / MM), Math.round(pose.z / MM)), walker.world.waterMilli) * MM;
        const high = Math.max(0, y - floor);
        this.decals.add(DECAL.shadow, pose.x, floor, pose.z, 0.55 + high * 0.06, 0, 0, 0, 0, 0, 0, 0.7 * at.fade * Math.max(0.25, 1 - high / 9), SHADOW);
        // The eye's halo; a charge building under it while it tells; the bolt in flight.
        v.set(0, -0.01, DR.eyeZ + 0.04);
        this.droneLocal(v, pose.x, y, pose.z, pose.yaw, at);
        this.fx.glow(v.x, v.y, v.z, 0.22 + 0.12 * Math.min(3, at.eye), EYE_RED, Math.min(1, 0.25 * at.eye) * at.fade);
        if (f.mode === "tell") {
          v.set(0, DR.muzzleY - 0.06, 0.04);
          this.droneLocal(v, pose.x, y, pose.z, pose.yaw, at);
          this.fx.glow(v.x, v.y, v.z, 0.18 + 0.4 * progress, BOLT_CORAL, 0.3 + 0.6 * progress);
          const left = f.timer - walker.alpha;
          if (left <= BOLT_FLIGHT_TICKS && nb < this.bolts.length) {
            const t = Math.max(0, Math.min(1, 1 - left / BOLT_FLIGHT_TICKS));
            if (!fv.launched) {
              fv.launched = true;
              this.fx.spawn(v.x, v.y, v.z, 0, 0, 0, 0.1, 1.3, 1.5, BOLT_CORAL, 1);
              this.fx.sparks(v.x, v.y, v.z, this.reducedMotion ? 3 : 7, 4, SPARK_CORAL, SPARK_WHITE);
            }
            const tx = f.boltX * MM;
            const ty = f.boltY * MM + 0.25;
            const tz = f.boltZ * MM;
            nb = this.drawBolt(nb, v.x + (tx - v.x) * t, v.y + (ty - v.y) * t, v.z + (tz - v.z) * t, tx - v.x, ty - v.y, tz - v.z, BOLT_CORAL, live);
          }
        }
      }

      // The telegraph: its volume while it tells or swings, fading out after.
      const vol = dead ? null : campaign.foeVolume(this.cx, state, i);
      if (vol) {
        fv.vol = vol;
        fv.volAt = time;
      }
      const after = time - fv.volAt;
      let shownVol = vol ?? (fv.vol && after < 0.3 ? fv.vol : null);
      // The Frosttusk's containers have landed: they stand on their circles, no need to mark them.
      if (shownVol && f.kind === "haulback" && shownVol.shape === "circles" && shownVol.live) shownVol = null;
      if (shownVol) {
        const live2 = shownVol.live || time - fv.swingAt < 0.18;
        const fill = vol ? (vol.live ? 1 : progress) : 1;
        const flashK = live2 ? 1 - Math.min(1, (time - fv.swingAt) / 0.25) : 0;
        const fade = vol ? 1 : 1 - after / 0.3;
        this.telegraph(walker, shownVol, fill, Math.max(flashK, shownVol.live ? 0.85 : 0), fade);
      } else if (fv.vol && after >= 0.3) fv.vol = null;

      // Marks: pips over a foe in a fight (the bosses have their bar), the alert glyph.
      if (f.kind === "haulback" || f.kind === "dockwarden") continue;
      const head = pose.y + BOSS_LOOK[f.kind].head;
      const away = Math.hypot(pose.x - feet.x, pose.z - feet.z);
      if (!dead && away < PIPS_RANGE && pipsShown(f, state.player.lock === i, time - fv.hitAt, away)) {
        const { n, lit } = hpPips(f.hp, f.maxHp);
        this.marks.add(0, pose.x, head, pose.z, n * 0.13, 0.075, n, lit, 0.95);
      }
      // The glyph keeps a readable size far off (about 0.45 m near, growing past 10 m).
      const glyph = dead ? null : alertGlyph(time - fv.alertAt);
      if (glyph) {
        const size = Math.max(0.45, Math.sqrt(this.dist[i]!) * 0.045) * glyph.scale;
        this.marks.add(1, pose.x, head + 0.12 + size * 0.6, pose.z, size, size, 0, 0, glyph.alpha);
      }
    }
    for (let k = ns; k < this.sentries.length; k += 1) this.hideSentry(this.sentries[k]!);
    for (let k = nc; k < this.crushers.length; k += 1) this.hideBulwark(this.crushers[k]!);
    for (let k = nd; k < this.drones.length; k += 1) this.hideDrone(this.drones[k]!);

    // Bolts Rally sent back: gold, from the circle up to the drone.
    for (let r = this.reflected.length - 1; r >= 0; r -= 1) {
      const b = this.reflected[r]!;
      if (live) b.age += dt;
      const t = b.age / 0.16;
      const f = foes[b.foe];
      if (t >= 1 || !f) {
        if (f) {
          walker.foeDrawn(b.foe, pose);
          this.fx.sparks(pose.x, pose.y, pose.z, this.reducedMotion ? 4 : 12, 5, BOLT_GOLD, SPARK_WHITE);
          this.fx.spawn(pose.x, pose.y, pose.z, 0, 0, 0, 0.14, 1.6, 2, BOLT_GOLD, 1);
        }
        this.reflected.splice(r, 1);
        continue;
      }
      walker.foeDrawn(b.foe, pose);
      nb = this.drawBolt(nb, b.x + (pose.x - b.x) * t, b.y + (pose.y - b.y) * t, b.z + (pose.z - b.z) * t, pose.x - b.x, pose.y - b.y, pose.z - b.z, BOLT_GOLD, live);
    }
    for (let k = nb; k < this.bolts.length; k += 1) glow.setVisibleAt(this.bolts[k]!, false);

    // Shock rings.
    for (let r = this.shocks.length - 1; r >= 0; r -= 1) {
      const k = this.shocks[r]!;
      if (live) k.age += dt;
      const t = k.age / 0.35;
      if (t >= 1) {
        this.shocks.splice(r, 1);
        continue;
      }
      this.decals.add(DECAL.ring, k.x, k.y, k.z, k.radius, 0, 0, 0, 0, 1 - (1 - t) * (1 - t), 0, 1 - t, CORAL_GLOW);
    }

    this.decals.end();
    this.marks.end();
    this.fx.end();
    solid.visible = ns + nc + nd > 0;
    glow.visible = ns + nc + nd + nb > 0;
    this.drawCalls = (solid.visible ? 1 : 0) + (glow.visible ? 1 : 0) + (this.decals.count > 0 ? 1 : 0) + (this.marks.count > 0 ? 1 : 0) + (this.fx.count > 0 ? 1 : 0) + (this.smoke.count > 0 ? 1 : 0);
  }

  /** The foes' events since the last frame. */
  private events(walker: OpenWalker): void {
    const state = walker.state;
    let heavyTick = -1;
    let finisherTick = -1;
    for (const ev of walker.log) {
      if (ev.seq <= this.seenSeq) continue;
      if (ev.kind === "strike") {
        if (ev.id === "heavy") heavyTick = ev.tick;
        else if (isFinisher(ev.amount ?? 0, this.cx.rules)) finisherTick = ev.tick;
        continue;
      }
      if (ev.kind === "reflect") heavyTick = ev.tick;
      const heavy = heavyTick === ev.tick;
      const finisher = !heavy && finisherTick === ev.tick;
      const stop = hitstopFor(ev, heavy, finisher);
      if (stop > 0) walker.holdView(stop);
      const fv = ev.index >= 0 ? this.views[ev.index] : undefined;
      const f = ev.index >= 0 ? state.foes[ev.index] : undefined;
      switch (ev.kind) {
        case "foe-hit": {
          if (!fv || !f) break;
          fv.hitAt = this.time;
          walker.foeDrawn(ev.index, pose);
          this.hitPoint(walker, f.kind, pose, v);
          const n = this.reducedMotion ? 4 : heavy ? 18 : finisher ? 13 : 9;
          // On a big body the flash stays a spark's size, so the body still reads through it.
          const g = f.kind === "sentry" || f.kind === "drone" ? 1 : 0.6;
          this.fx.sparks(v.x, v.y, v.z, n, heavy ? 7 : 5, SPARK_WHITE, SPARK_CORAL);
          this.fx.spawn(v.x, v.y, v.z, 0, 0, 0, 0.16, (heavy ? 1.4 : 0.8) * g, (heavy ? 2.1 : 1.2) * g, SPARK_HOT, 0.7);
          break;
        }
        case "foe-stagger": {
          if (!fv || !f) break;
          walker.foeDrawn(ev.index, pose);
          const y = pose.y + 1.2;
          this.fx.spawn(pose.x, y, pose.z, 0, 0, 0, 0.3, 1, 2.6, CORAL_GLOW, 0.6);
          this.fx.sparks(pose.x, y, pose.z, this.reducedMotion ? 5 : 16, 6.5, SPARK_CORAL, SPARK_HOT);
          // A ring of glints round it, flying out level.
          for (let k = 0; k < (this.reducedMotion ? 4 : 10); k += 1) {
            const a = (k / 10) * Math.PI * 2;
            this.fx.spawn(pose.x, y - 0.4, pose.z, Math.cos(a) * 6, 0.4, Math.sin(a) * 6, 0.32, 0.2, 0.05, SPARK_CORAL, 1, 0, 4);
          }
          this.shock(pose.x, pose.y, pose.z, 2.4);
          break;
        }
        case "foe-down": {
          if (!fv || !f) break;
          fv.deadAt = this.time;
          walker.foeDrawn(ev.index, pose);
          fv.fallFrom = f.kind === "drone" ? Math.max(0, fv.py - f.y * MM) : 0;
          // A drone falls from where it was drawn (the sim puts it on the floor at once).
          if (f.kind === "drone") {
            const o = ev.index * FOE_STRIDE;
            walker.foePrev[o + 1] = walker.foeCurr[o + 1] = f.y * MM;
          }
          const y = f.kind === "drone" ? fv.py : pose.y + BOSS_LOOK[f.kind].chest * 0.9;
          this.fx.sparks(pose.x, y, pose.z, this.reducedMotion ? 5 : 14, 5, SPARK_CORAL, SPARK_WHITE);
          this.lastDown.set(f.encounter, { x: pose.x, y: f.kind === "drone" ? fv.py : pose.y + Math.min(2, BOSS_LOOK[f.kind].chest * 0.8), z: pose.z });
          break;
        }
        case "foe-swing":
          if (fv) fv.swingAt = this.time;
          break;
        case "block": {
          // The guard plate takes it: sparks off its face, the plate flashes.
          if (!fv || !f) break;
          fv.blockAt = this.time;
          walker.foeDrawn(ev.index, pose);
          this.platePoint(pose, v);
          this.fx.sparks(v.x, v.y, v.z, this.reducedMotion ? 5 : 14, 6, SPARK_WHITE, SPARK_HOT);
          this.fx.spawn(v.x, v.y, v.z, 0, 0, 0, 0.1, 0.5, 0.9, SPARK_HOT, 0.6);
          break;
        }
        case "guard-break": {
          // The plate cracks and falls away in two halves (it comes back when the guard does).
          if (!fv || !f) break;
          fv.breakAt = this.time;
          fv.broken = true;
          fv.landed = 0;
          walker.foeDrawn(ev.index, pose);
          this.platePoint(pose, v);
          fv.bx = v.x;
          fv.by = v.y;
          fv.bz = v.z;
          fv.byaw = pose.yaw;
          this.fx.sparks(v.x, v.y, v.z, this.reducedMotion ? 6 : 16, 7.5, SPARK_WHITE, SPARK_CORAL);
          this.shock(pose.x, pose.y, pose.z, 2.8);
          break;
        }
        case "weak-spot": {
          // A hit on the fuel pack: it flares, amber sparks off its back.
          if (!fv || !f) break;
          fv.weakAt = this.time;
          walker.foeDrawn(ev.index, pose);
          const s = CRUSHER_SCALE;
          const x = pose.x - Math.sin(pose.yaw) * 0.5 * s;
          const z = pose.z - Math.cos(pose.yaw) * 0.5 * s;
          const y = pose.y + (SK.waistY + 0.42) * s;
          this.fx.sparks(x, y, z, this.reducedMotion ? 5 : 16, 6, FUEL, SPARK_WHITE);
          this.fx.spawn(x, y, z, 0, 0, 0, 0.3, 0.9, 2.2, FUEL, 0.9);
          break;
        }
        case "bolt": {
          if (!fv || !f) break;
          fv.swingAt = this.time;
          const x = f.boltX * MM;
          const y = f.boltY * MM;
          const z = f.boltZ * MM;
          this.fx.spawn(x, y + 0.4, z, 0, 0, 0, 0.12, 2.2, 2.4, BOLT_CORAL, 1);
          this.fx.spawn(x, y + 0.3, z, 0, 0, 0, 0.22, 1.5, 3, BOLT_CORAL, 0.9);
          this.fx.sparks(x, y + 0.2, z, this.reducedMotion ? 5 : 14, 6, SPARK_CORAL, SPARK_WHITE);
          this.shock(x, y, z, 2.2);
          break;
        }
        case "reflect": {
          if (!f) break;
          this.reflected.push({ foe: ev.index, x: f.boltX * MM, y: f.boltY * MM + 0.8, z: f.boltZ * MM, age: 0 });
          break;
        }
        case "perfect-dodge": {
          walker.drawn(feet);
          this.fx.spawn(feet.x, feet.y + 1, feet.z, 0, 0, 0, 0.35, 1, 3.4, SPARK_WHITE, 0.7);
          for (let k = 0; k < (this.reducedMotion ? 4 : 12); k += 1) {
            const a = (k / 12) * Math.PI * 2;
            this.fx.spawn(feet.x, feet.y + 0.9, feet.z, Math.cos(a) * 4.5, 1.2, Math.sin(a) * 4.5, 0.4, 0.16, 0.04, SPARK_WHITE, 1, 0, 3);
          }
          break;
        }
        case "player-hurt": {
          walker.drawn(feet);
          this.fx.sparks(feet.x, feet.y + 1.1, feet.z, this.reducedMotion ? 3 : 8, 4.5, SPARK_CORAL, SPARK_WHITE);
          break;
        }
        case "encounter-alert": {
          const ce = this.chapter.encounters;
          if (!ce) break;
          const first = ce.first[ev.index] ?? 0;
          const count = ce.count[ev.index] ?? 0;
          for (let i = first; i < first + count; i += 1) {
            const g = state.foes[i];
            const gv = this.views[i];
            if (g && gv && g.mode !== "dead" && this.time - gv.alertAt > ALERT_SECONDS) gv.alertAt = this.time;
          }
          break;
        }
        case "encounter-cleared": {
          // The camp's reward: its scrap bursts out where the last one fell and flies into you.
          const at = this.lastDown.get(ev.index);
          const ce = this.chapter.encounters?.defs[ev.index];
          const x = at?.x ?? (ce ? ce.x * MM : feet.x);
          const y = at?.y ?? feet.y + 1;
          const z = at?.z ?? (ce ? ce.z * MM : feet.z);
          const n = Math.min(this.reducedMotion ? 6 : 16, 4 + Math.round((ev.amount ?? 10) / 4));
          for (let k = 0; k < n; k += 1) {
            const a = (k / n) * Math.PI * 2 + this.fx.random();
            const out = 2 + this.fx.random() * 2.5;
            this.fx.spawn(x, y, z, Math.cos(a) * out, 3.5 + this.fx.random() * 2.5, Math.sin(a) * out, 0.95 + k * 0.03, 0.22, 0.12, GLINT, 1, 0, 0, 1);
          }
          this.fx.spawn(x, y, z, 0, 0, 0, 0.45, 1, 2.6, GLINT, 0.8);
          break;
        }
        default:
          break;
      }
    }
    this.seenSeq = walker.seq;
  }

  /**
   * The animation LOD: a foe past animLod (from the camera) is posed every other frame (its
   * pose kept from the last one in between, half of them on each frame); a near one every frame.
   */
  private lodPose(i: number, fv: FoeView, pose: (inp: SentryPoseInput, out: SentryPose) => SentryPose, inp: SentryPoseInput): SentryPose {
    const far = this.animLod > 0 && this.dist[i]! > this.animLod * this.animLod;
    if (!far) return pose(inp, this.sp);
    if (fv.pose && (this.frame + i) % 2 === 1) return Object.assign(this.sp, fv.pose);
    const sp = pose(inp, this.sp);
    fv.pose = Object.assign(fv.pose ?? freshSentryPose(), sp);
    return sp;
  }

  /** A shock ring on the ground, spreading out from (x, y, z) to `radius` over 0.35 s (drawn as fx-timed decals). */
  private shock(x: number, y: number, z: number, radius: number): void {
    this.shocks.push({ x, y, z, radius, age: 0 });
  }

  /** A telegraph decal for `vol` (the client's afterglow when `after` is set). */
  private telegraph(walker: OpenWalker, vol: campaign.FoeVolume, fill: number, flash: number, fade: number): void {
    if (vol.shape === "circles") {
      // Falling containers or vents: one circle decal each.
      for (const c of vol.circles) this.telegraph(walker, { shape: "circle", x: c.x, y: c.y, z: c.z, radius: c.radius, live: vol.live }, fill, flash, fade);
      return;
    }
    const x = vol.x * MM;
    const y = vol.y * MM;
    const z = vol.z * MM;
    const [nx, nz] = this.groundNormal(walker, vol.x, vol.y, vol.z);
    if (vol.shape === "arc") {
      const cone = (vol.cone / 256) * Math.PI * 2;
      this.decals.add(DECAL.arc, x, y, z, vol.reach * MM, (vol.aim * Math.PI * 2) / 256, nx, nz, Math.min(Math.PI, cone), Math.max(0.04, fill), flash, fade, CORAL_GLOW);
    } else if (vol.shape === "lane") {
      // A charge: from (x, z) to (ex, ez), its half-width as a share of the length.
      const length = Math.max(1, vol.length);
      const yaw = Math.atan2(vol.ex - vol.x, vol.ez - vol.z);
      this.decals.add(DECAL.lane, x, y, z, length * MM, yaw, nx, nz, Math.min(1, vol.halfWidth / length), Math.max(0.04, fill), flash, fade, CORAL_GLOW);
    } else {
      this.decals.add(DECAL.circle, x, y, z, vol.radius * MM, 0, nx, nz, 0, Math.max(0.04, fill), flash, fade, CORAL_GLOW);
    }
  }

  /** The ground's slope under a decal (its normal's x and z), from the footing round it; flat where that steps (a deck's edge). */
  private groundNormal(walker: OpenWalker, x: number, y: number, z: number): [number, number] {
    const w = walker.world;
    const d = 1200;
    const hx0 = openWorld.standY(w, x - d, z);
    const hx1 = openWorld.standY(w, x + d, z);
    const hz0 = openWorld.standY(w, x, z - d);
    const hz1 = openWorld.standY(w, x, z + d);
    if (Math.max(Math.abs(hx0 - y), Math.abs(hx1 - y), Math.abs(hz0 - y), Math.abs(hz1 - y)) > 600) return [0, 0];
    const gx = (hx1 - hx0) / (2 * d);
    const gz = (hz1 - hz0) / (2 * d);
    const len = Math.hypot(gx, 1, gz);
    return [-gx / len, -gz / len];
  }

  /** The bolt's glowing body at (x, y, z) flying along (dx, dy, dz), its light and trail; returns the next bolt slot. */
  private drawBolt(nb: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, color: Color, live: boolean): number {
    if (nb >= this.bolts.length) return nb;
    const glow = this.glow.mesh;
    const id = this.bolts[nb]!;
    const len = Math.hypot(dx, dy, dz) || 1;
    q.setFromUnitVectors(FORWARD, dir.set(dx / len, dy / len, dz / len));
    glow.setMatrixAt(id, m1.compose(v.set(x, y, z), q, s1));
    glow.setColorAt(id, v4.set(color.r * 2, color.g * 2, color.b * 2, 1));
    glow.setVisibleAt(id, true);
    this.fx.glow(x, y, z, 0.9, color, 0.9);
    if (live) this.fx.spawn(x, y, z, 0, 0, 0, 0.22, 0.32, 0.05, color, 0.8, 0, 0);
    return nb + 1;
  }

  /** A local point on a drone (posed as drawn) into the world, in place. */
  private droneLocal(p: Vector3, x: number, y: number, z: number, yaw: number, at: DroneAttitude): void {
    q.setFromEuler(e.set(at.pitch, yaw, at.roll, "YXZ"));
    p.multiplyScalar(DRONE_SCALE).applyQuaternion(q);
    p.x += x;
    p.y += y;
    p.z += z;
  }

  /** A Bulwark: posed as a heavier sentry, its guard plate (whole, broken in two falling halves, coming back), its fuel pack, the charge's dust. */
  private drawBulwark(slot: BulwarkSlot, i: number, f: campaign.FoeState, fv: FoeView, progress: number, flash: number, deadTime: number, live: boolean, dt: number): void {
    const time = this.time;
    const state = this.state!;
    const inp = this.spIn;
    inp.mode = f.mode;
    inp.progress = progress;
    inp.modeTime = time - fv.since;
    inp.swing = 0;
    inp.gait = fv.gait;
    inp.speed = fv.speed;
    inp.time = time + fv.seed * 10;
    inp.seed = fv.seed;
    inp.deadTime = deadTime;
    const sp = this.lodPose(i, fv, crusherPose, inp);
    if (this.reducedMotion && f.mode === "dead") sp.rootPitch = -Math.PI / 2;
    this.poseSentry(slot, pose, sp, flash, CRUSHER_SCALE);
    const solid = this.solid.mesh;
    const glow = this.glow.mesh;
    const S = CRUSHER_SCALE;
    this.decals.add(DECAL.shadow, pose.x, pose.y, pose.z, 0.95, 0, 0, 0, 0, 0, 0, 0.75 * sp.fade, SHADOW);
    if (f.mode === "tell" && progress > 0.1) {
      v.set(0, SK.neckY + 0.22, 0.28).applyMatrix4(mTorso);
      this.fx.glow(v.x, v.y, v.z, 0.4 + 0.35 * progress, CORAL_GLOW, 0.35 + 0.45 * progress);
    }
    // The guard: the sim's record says whether it's broken (a heavy or a blast broke it).
    const k = this.recordOf[i] ?? -1;
    const r = k >= 0 ? state.bosses[k] : undefined;
    const broken = r !== undefined && r.guard > 0 && f.mode !== "dead";
    if (broken && !fv.broken) {
      // Broken without the event seen (a barrel's blast): it falls away all the same.
      fv.broken = true;
      fv.breakAt = time;
      fv.landed = 0;
      this.platePoint(pose, v);
      fv.bx = v.x;
      fv.by = v.y;
      fv.bz = v.z;
      fv.byaw = pose.yaw;
    } else if (!broken && fv.broken) {
      fv.broken = false;
      fv.backAt = time;
    }
    const on = sp.fade > 0.01;
    if (!broken && on) {
      // Whole; coming back it drops into place from above with a flash.
      const back = clamp01((time - fv.backAt) / PLATE_BACK_SECONDS);
      const blockFlash = Math.max(0, 1 - (time - fv.blockAt) / 0.18);
      joint(m1, mTorso, 0, (1 - back) * (1 - back) * 0.5, 0, 0, 0, 0);
      solid.setMatrixAt(slot.plate, m1);
      solid.setColorAt(slot.plate, v4.set(sp.fade, Math.max(flash, blockFlash * 0.3, (1 - back) * 0.6), 0, 1));
      solid.setVisibleAt(slot.plate, true);
    } else solid.setVisibleAt(slot.plate, false);
    // The halves: thrown up and off to the sides, tumbling, hot along the crack, bouncing
    // once with a puff of grit, lying a moment, then gone.
    const since = time - fv.breakAt;
    const halfFade = 1 - smooth01((since - (BREAK_SECONDS - 0.6)) / 0.6);
    for (let h = 0; h < 2; h += 1) {
      const id = slot.halves[h]!;
      if (since >= BREAK_SECONDS || fv.breakAt < 0) {
        solid.setVisibleAt(id, false);
        continue;
      }
      const side = h === 0 ? 1 : -1;
      const t = Math.max(0, since);
      const c = Math.cos(fv.byaw);
      const sn = Math.sin(fv.byaw);
      const floor = pose.y + 0.06;
      const fl = halfFlight(t, fv.by - floor);
      const out = HALF_OUT * fl.travel;
      const fwd = HALF_FWD * fl.travel;
      const y = floor + fl.y;
      const x = fv.bx + side * (c * (0.18 + out)) + sn * fwd;
      const z = fv.bz - side * (sn * (0.18 + out)) + c * fwd;
      q.setFromEuler(e.set(-fl.tumble, fv.byaw + side * fl.tumble * 0.35, side * fl.tumble * 0.4, "YXZ"));
      m2.compose(v.set(x, y, z), q, s2.setScalar(S));
      m1.makeTranslation((-side * PLATE.w) / 4, -PLATE.y, -PLATE.z);
      m2.multiply(m1);
      solid.setMatrixAt(id, m2);
      // Hot off the break: a pale flash fading over its flight.
      solid.setColorAt(id, v4.set(halfFade, 0.85 * Math.max(0, 1 - t / 0.35), 0, 1));
      solid.setVisibleAt(id, halfFade > 0.01);
      if (!fl.down) {
        this.fx.glow(x, y + 0.1, z, 0.55, CORAL_GLOW, 0.55 * (1 - t / fl.landAt) + 0.15);
        if (live && dt > 0 && !this.reducedMotion && this.smoke.rand() < 0.5) this.fx.spawn(x, y, z, 0, 0, 0, 0.18, 0.18, 0.04, SPARK_CORAL, 0.9);
      } else if ((fv.landed & (1 << h)) === 0) {
        fv.landed |= 1 << h;
        if (live) {
          dustAt.set(x, floor + 0.2, z);
          this.smoke.impact(dustAt, this.reducedMotion ? 2 : 5);
          this.fx.sparks(x, floor + 0.1, z, this.reducedMotion ? 2 : 6, 4, SPARK_WHITE, SPARK_HOT);
        }
      }
    }
    // The fuel pack: a slow amber pulse, flaring when a hit lands there.
    const weak = Math.max(0, 1 - (time - fv.weakAt) / 0.5);
    const glowK = 0.85 + 0.2 * Math.sin(time * 3.2 + fv.seed * 6) + weak * 2.6;
    glow.setMatrixAt(slot.fuel, mTorso);
    glow.setColorAt(slot.fuel, v4.set(FUEL.r * glowK, FUEL.g * glowK, FUEL.b * glowK, sp.fade));
    glow.setVisibleAt(slot.fuel, on);
    if (weak > 0.05 || f.mode === "recover") {
      v.set(0, 0.42, -0.42).applyMatrix4(mTorso);
      this.fx.glow(v.x, v.y, v.z, 0.5 + weak * 0.9, FUEL, 0.25 + weak * 0.6);
    }
    // The charge's dust: a trail off its feet, and the pawing foot's scuffs in the tell.
    if (live && dt > 0) {
      if (f.mode === "active" && time - fv.dustAt > 0.025) {
        // A trail off both feet, thick enough to read over the 0.25 s it takes.
        fv.dustAt = time;
        for (const foot of [-1, 1]) {
          dustAt.set(pose.x + Math.cos(pose.yaw) * foot * 0.32 * S, pose.y, pose.z - Math.sin(pose.yaw) * foot * 0.32 * S);
          this.smoke.dust(dustAt, Math.max(6, fv.speed), pose.yaw, 2.2);
        }
        if (!this.reducedMotion && this.smoke.rand() < 0.5) this.fx.sparks(pose.x, pose.y + 0.15, pose.z, 2, 3.5, SPARK_WHITE, SPARK_HOT);
      } else if (f.mode === "recover" && time - fv.since < 0.3 && time - fv.dustAt > 0.06) {
        // Skidding to a stop.
        fv.dustAt = time;
        dustAt.set(pose.x + Math.sin(pose.yaw) * 0.5, pose.y + 0.25, pose.z + Math.cos(pose.yaw) * 0.5);
        this.smoke.impact(dustAt, this.reducedMotion ? 1 : 3);
      } else if (f.mode === "tell" && progress > 0.25 && progress < 0.9 && time - fv.dustAt > 0.16) {
        fv.dustAt = time;
        dustAt.set(pose.x - Math.sin(pose.yaw) * 0.4 - Math.cos(pose.yaw) * 0.25 * S, pose.y + 0.05, pose.z - Math.cos(pose.yaw) * 0.4 + Math.sin(pose.yaw) * 0.25 * S);
        this.smoke.impact(dustAt, this.reducedMotion ? 1 : 2);
      }
    }
  }

  /** Where a Bulwark's guard plate is (world, roughly: its chest's front). */
  private platePoint(at: FoePose, out: Vector3): Vector3 {
    const S = CRUSHER_SCALE;
    return out.set(at.x + Math.sin(at.yaw) * 0.48 * S, at.y + (SK.waistY - 0.07 + PLATE.y) * S, at.z + Math.cos(at.yaw) * 0.48 * S);
  }

  /** Where a strike on foe `kind` at `at` lands (world): its chest; a big body's side toward you, at your strike's height. */
  private hitPoint(walker: OpenWalker, kind: campaign.FoeKind, at: FoePose, out: Vector3): Vector3 {
    if (kind === "drone") return out.set(at.x, at.y, at.z);
    if (kind !== "haulback" && kind !== "dockwarden") return out.set(at.x, at.y + BOSS_LOOK[kind].chest * 0.85, at.z);
    walker.drawn(feet);
    const dx = feet.x - at.x;
    const dz = feet.z - at.z;
    const len = Math.hypot(dx, dz) || 1;
    const r = Math.min(len * 0.9, kind === "haulback" ? 2.6 : 1.3);
    return out.set(at.x + (dx / len) * r, feet.y + 1.25, at.z + (dz / len) * r);
  }

  private hideBulwark(slot: BulwarkSlot): void {
    this.hideSentry(slot);
    this.solid.mesh.setVisibleAt(slot.plate, false);
    this.solid.mesh.setVisibleAt(slot.halves[0], false);
    this.solid.mesh.setVisibleAt(slot.halves[1], false);
    this.glow.mesh.setVisibleAt(slot.fuel, false);
  }

  private poseSentry(slot: SentrySlot, at: FoePose, p: SentryPose, flash: number, scale = 1): void {
    const solid = this.solid.mesh;
    const glow = this.glow.mesh;
    // The body: about its feet, along its facing.
    q.setFromEuler(e.set(0, at.yaw, 0, "YXZ"));
    mRoot.compose(v.set(at.x, at.y, at.z), q, s2.setScalar(scale));
    joint(mRoot, mRoot, 0, 0, p.rootForward, p.rootPitch, 0, 0);
    const waist = SK.waistY - p.rootDrop;
    joint(mWaist, mRoot, 0, waist, 0, 0, p.spineYaw * 0.3, 0);
    joint(mTorso, mRoot, 0, waist, 0, p.spinePitch, p.spineYaw, p.spineRoll);
    const parts = slot.parts;
    const fx = v4.set(p.fade, flash, 0, 1);
    const set = (k: number, m: Matrix4) => {
      const id = parts[k]!;
      solid.setMatrixAt(id, m);
      solid.setColorAt(id, fx);
      solid.setVisibleAt(id, p.fade > 0.01);
    };
    set(0, mWaist);
    set(1, mTorso);
    joint(m1, mTorso, 0, SK.neckY, 0.02, p.headPitch, p.headYaw, 0);
    set(2, m1);
    glow.setMatrixAt(slot.visor, m1);
    // The arms: pitch then roll out, the elbow.
    joint(mArm, mTorso, SK.shoulderX, SK.shoulderY, 0, p.shoulderL, 0, p.rollL, "ZXY");
    set(3, mArm);
    joint(m2, mArm, 0, -SK.upper, 0, p.elbowL, 0, 0);
    set(4, m2);
    joint(mArm, mTorso, -SK.shoulderX, SK.shoulderY, 0, p.shoulderR, 0, p.rollR, "ZXY");
    set(5, mArm);
    joint(m2, mArm, 0, -SK.upper, 0, p.elbowR, 0, 0);
    set(6, m2);
    glow.setMatrixAt(slot.clamp, m2);
    // The legs.
    joint(mLeg, mRoot, SK.hipX, SK.hipY - p.rootDrop, 0, p.hipL, 0, 0.03);
    set(7, mLeg);
    joint(m2, mLeg, 0, -SK.thigh, 0, p.kneeL, 0, 0);
    set(8, m2);
    joint(mLeg, mRoot, -SK.hipX, SK.hipY - p.rootDrop, 0, p.hipR, 0, -0.03);
    set(9, mLeg);
    joint(m2, mLeg, 0, -SK.thigh, 0, p.kneeR, 0, 0);
    set(10, m2);
    glow.setMatrixAt(slot.core, mTorso);
    const fade = p.fade;
    const on = fade > 0.01;
    const lit = (id: number, base: Color, k: number) => {
      glow.setColorAt(id, v4.set(base.r * k, base.g * k, base.b * k, fade));
      glow.setVisibleAt(id, on);
    };
    lit(slot.visor, CORAL_GLOW, p.visor + flash * 1.5);
    lit(slot.core, CORAL_GLOW, 0.6 + p.visor * 0.5 + flash);
    lit(slot.clamp, CORAL_GLOW, p.clamp);
  }

  private poseDrone(slot: DroneSlot, x: number, y: number, z: number, yaw: number, at: DroneAttitude, flash: number, time: number): void {
    const solid = this.solid.mesh;
    const glow = this.glow.mesh;
    q.setFromEuler(e.set(at.pitch, yaw, at.roll, "YXZ"));
    mRoot.compose(v.set(x, y, z), q, s1.setScalar(DRONE_SCALE));
    s1.setScalar(1);
    const fx = v4.set(at.fade, flash, 0, 1);
    const on = at.fade > 0.01;
    solid.setMatrixAt(slot.body, mRoot);
    solid.setColorAt(slot.body, fx);
    solid.setVisibleAt(slot.body, on);
    slot.rotors.forEach((id, k) => {
      const sx = k < 2 ? -1 : 1;
      const sz = k % 2 === 0 ? -1 : 1;
      const spin = this.reducedMotion ? k : time * at.spin * Math.PI * 2 * (k % 2 === 0 ? 1 : -1);
      joint(m1, mRoot, sx * DR.arm, DR.rotorY, sz * DR.arm, 0, spin, 0);
      solid.setMatrixAt(id, m1);
      solid.setColorAt(id, fx);
      solid.setVisibleAt(id, on);
    });
    glow.setMatrixAt(slot.eye, mRoot);
    const k = at.eye + flash;
    tint.copy(EYE_RED).multiplyScalar(k);
    glow.setColorAt(slot.eye, v4.set(tint.r, tint.g, tint.b, at.fade));
    glow.setVisibleAt(slot.eye, on);
  }

  private hideSentry(slot: SentrySlot): void {
    for (const id of slot.parts) this.solid.mesh.setVisibleAt(id, false);
    this.glow.mesh.setVisibleAt(slot.visor, false);
    this.glow.mesh.setVisibleAt(slot.core, false);
    this.glow.mesh.setVisibleAt(slot.clamp, false);
  }

  private hideDrone(slot: DroneSlot): void {
    this.solid.mesh.setVisibleAt(slot.body, false);
    for (const id of slot.rotors) this.solid.mesh.setVisibleAt(id, false);
    this.glow.mesh.setVisibleAt(slot.eye, false);
  }

  dispose(): void {
    this.solid.mesh.dispose();
    this.glow.mesh.dispose();
    this.decals.dispose();
    this.marks.dispose();
    this.fx.dispose();
    this.smoke.dispose();
    for (const material of this.materials) material.dispose();
    for (const geometry of this.geometries) geometry.dispose();
  }
}
