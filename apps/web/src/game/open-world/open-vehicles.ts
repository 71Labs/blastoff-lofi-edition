/**
 * Chapter 1's vehicles as drawn, outside React (OpenVehicles calls update once a frame, after
 * the sim and before the hero, so a driver sits in the car as it's drawn this frame):
 *
 * - Cars: the island's models (scene/vehicle-assets.tsx: fitted to the sim's sizes, which the
 *   campaign keeps), instanced per kind twice, near and far (past NEAR_DISTANCE per tier): a draw
 *   call per kind and band in view, 14 cars in two to six calls. Drawn between the walker's
 *   ticks, standing on the terrain as vehicleAttitude says (pitched and rolled with the slope),
 *   leaning out of a turn and back under acceleration (vehicle-visuals.ts), on its springs.
 * - Wheels: the near models' wheels turn. Each wheel's triangles (inside its tyre's outline, in
 *   its band at the car's side: WHEEL_HUBS, measured on the models) carry their hub in an
 *   attribute, and the car material's vertex shader spins them about the axle by the car's
 *   rolled distance and turns the front ones with the steer (per-instance angles). The tread's
 *   outer ring stays put, the rim and sidewall turn: that's what reads as rolling.
 * - Damage: under 40% health the engine smokes; a wreck is charred (WRECK_TINT), slumps and
 *   sinks on burst tyres, goes up in a burst on its "wreck" event and keeps a wisp going.
 *   A "crash" or "ram" kicks up grit (and sparks off another car).
 * - Boats: the island's boat model, fitted to the sim's boat, sat in the water to its draft, bobbing
 *   a little (more at speed, nose up as it planes), a foam wake laid on the water behind it.
 * - Blob shadows under the cars where the sun casts none (low and medium).
 *
 * `seat(i)` is where vehicle i's driver goes as drawn this frame, `driver(i)` how big and where
 * the hands reach, `pose(i)` its drawn base and yaw (the camera follows it).
 */
import { type campaign, openWorld } from "@lofi/game-core";
import {
  BufferAttribute,
  CircleGeometry,
  Color,
  DynamicDrawUsage,
  Euler,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Sphere,
  Vector3,
  type BufferGeometry,
  type Camera,
  type Material,
  type MeshStandardMaterial,
  type Texture,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from "three";
import type { QualityTier } from "@/game/contracts";
import { blobTexture } from "@/game/scene/blob";
import { disposeCarModels, type CarModels } from "@/game/scene/vehicle-assets";
import { VEHICLE_KINDS, type CarLayout, type VehicleKind as CarKind } from "@/game/scene/vehicle-models";
import { WRECK_SINK, WRECK_TINT, carTint, dustRate, easeLean, leanTarget, smokeDarkness, smokeRate, stepBounce, wreckSlump, type Bounce } from "@/game/scene/vehicle-visuals";
import { SmokeField } from "@/game/scene/smoke";
import type { OpenWalker, VehiclePose } from "./walker";
import { glow } from "../scene/glow";

/** After the sim (-2), before the hero (-0.5). */
export const OPEN_VEHICLES_FRAME_PRIORITY = -0.75;

const MM = 0.001;
/** Cars this near the camera (m) wear their near model (turning wheels); further, the far copy. */
const NEAR_DISTANCE: Readonly<Record<QualityTier, number>> = { low: 30, medium: 45, high: 70 };
/** Vehicles this far from the camera (m) aren't drawn. */
const DRAW_DISTANCE: Readonly<Record<QualityTier, number>> = { low: 220, medium: 320, high: 450 };
/** The front wheels turn this far at full steer (radians). */
const MAX_WHEEL_STEER = 0.48;
/** The road buzz (m) at full speed. */
const BUZZ = 0.008;
/** A boat sits this deep in the water (m), bobs this much (m, radians), more at speed. */
const BOAT_DRAFT = 0.42;
const BOB_HEAVE = 0.05;
const BOB_PITCH = 0.025;
const BOB_ROLL = 0.035;
/** At speed a boat's nose lifts this far (radians, at its top speed). */
const BOAT_PLANE = 0.06;

/**
 * Each kind's wheels, measured on its model (model metres, before the fit): the tyre's band at
 * the side (|x| from x0 to x1), its radius (its hub that high over the ground) and each axle
 * along the car (+z forward); the first axle steers. The tread's ground contacts and the tyres'
 * side profiles put them there (the truck is a 6x6).
 */
const WHEEL_HUBS: Readonly<Record<CarKind, { x0: number; x1: number; radius: number; axles: readonly number[] }>> = {
  sports: { x0: 0.7, x1: 0.96, radius: 0.37, axles: [1.33, -1.31] },
  muscle: { x0: 0.62, x1: 0.83, radius: 0.33, axles: [1.53, -1.15] },
  suv: { x0: 0.8, x1: 1.09, radius: 0.53, axles: [1.52, -1.45] },
  pickup: { x0: 0.75, x1: 0.99, radius: 0.46, axles: [1.89, -1.37] },
  truck: { x0: 0.88, x1: 1.28, radius: 0.74, axles: [2.64, -1.06, -2.46] },
};

/** A triangle turns with a wheel when every corner is inside its tyre's outline by this share of the radius. */
const WHEEL_INSIDE = 0.96;

/**
 * A non-indexed copy of a car's fitted near geometry with `aWheel` (per vertex: the hub x, y, z
 * in the car's frame, then 0 the body, 1 a rear wheel, 2 a front wheel) and the per-instance
 * `aSpin` (the roll angle, the steer angle).
 */
function wheelGeometry(source: BufferGeometry, layout: CarLayout, capacity: number): { geometry: BufferGeometry; spin: InstancedBufferAttribute; wheelTriangles: number } {
  const geometry = source.index ? source.toNonIndexed() : source.clone();
  const position = geometry.getAttribute("position");
  const hubs = WHEEL_HUBS[layout.kind];
  const fit = layout.fit;
  const wheel = new Float32Array(position.count * 4);
  const R = hubs.radius;
  const limit = R * WHEEL_INSIDE;
  let wheelTriangles = 0;
  // Which (axle, side) a vertex is inside, or -1.
  const which = (i: number): number => {
    const x = position.getX(i) / fit.x;
    const y = position.getY(i) / fit.y;
    const z = position.getZ(i) / fit.z;
    const ax = Math.abs(x);
    if (ax < hubs.x0 - 0.02 || ax > hubs.x1 + 0.03) return -1;
    for (let a = 0; a < hubs.axles.length; a += 1) {
      if (Math.hypot(z - hubs.axles[a]!, y - R) <= limit) return a * 2 + (x >= 0 ? 0 : 1);
    }
    return -1;
  };
  for (let t = 0; t < position.count; t += 3) {
    const w = which(t);
    if (w < 0 || which(t + 1) !== w || which(t + 2) !== w) continue;
    wheelTriangles += 1;
    const axle = Math.floor(w / 2);
    const side = w % 2 === 0 ? 1 : -1;
    const hx = side * ((hubs.x0 + hubs.x1) / 2) * fit.x;
    const hy = R * fit.y;
    const hz = hubs.axles[axle]! * fit.z;
    for (let k = 0; k < 3; k += 1) {
      const o = (t + k) * 4;
      wheel[o] = hx;
      wheel[o + 1] = hy;
      wheel[o + 2] = hz;
      wheel[o + 3] = axle === 0 ? 2 : 1;
    }
  }
  geometry.setAttribute("aWheel", new BufferAttribute(wheel, 4));
  const spin = new InstancedBufferAttribute(new Float32Array(capacity * 2), 2).setUsage(DynamicDrawUsage);
  geometry.setAttribute("aSpin", spin);
  geometry.computeBoundingSphere();
  return { geometry, spin, wheelTriangles };
}

const WHEEL_VERTEX_HEAD = /* glsl */ `
attribute vec4 aWheel;
attribute vec2 aSpin;
uniform float uWheelAspect;
vec3 openWheelTurn(vec3 d, bool squash) {
  // Spin about the axle (x) in the model's own proportions, then the front wheels' steer about y.
  float c = cos(aSpin.x);
  float s = sin(aSpin.x);
  float a = squash ? uWheelAspect : 1.0;
  float y = d.y / a;
  float ry = y * c - d.z * s;
  float rz = y * s + d.z * c;
  d.y = ry * a;
  d.z = rz;
  if (aWheel.w > 1.5) {
    float cs = cos(aSpin.y);
    float sn = sin(aSpin.y);
    d.xz = vec2(d.x * cs + d.z * sn, -d.x * sn + d.z * cs);
  }
  return d;
}
`;

/**
 * Adds the wheel turn to a car material's vertex shader (keeping any patch it already has: the
 * closed models' glass cut), for geometry with `aWheel` and `aSpin` (the far copies carry zeros).
 */
function patchWheelMaterial(material: MeshStandardMaterial, layout: CarLayout): void {
  // Once (React may build the runtime twice from the same models in development).
  if (material.userData.openWheels) return;
  material.userData.openWheels = true;
  const before = material.onBeforeCompile;
  const aspect = { value: layout.fit.y / layout.fit.z };
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer: WebGLRenderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.uWheelAspect = aspect;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${WHEEL_VERTEX_HEAD}`)
      .replace("#include <beginnormal_vertex>", "#include <beginnormal_vertex>\nif (aWheel.w > 0.5) objectNormal = normalize(openWheelTurn(objectNormal, false));")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nif (aWheel.w > 0.5) transformed = aWheel.xyz + openWheelTurn(transformed - aWheel.xyz, true);");
  };
  const key = material.customProgramCacheKey.bind(material);
  material.customProgramCacheKey = () => `${key()}|open-car-wheels`;
  material.needsUpdate = true;
}

/** The boat's model, fitted to the sim's boat (its base on y = 0 at the waterline before the draft), and its material. */
export interface BoatModel {
  geometry: BufferGeometry;
  material: Material;
}

interface KindMeshes {
  near: InstancedMesh;
  far: InstancedMesh;
  spin: InstancedBufferAttribute;
  layout: CarLayout;
}

const UP = new Vector3(0, 1, 0);

export class OpenVehiclesRuntime {
  readonly root = new Group();
  reducedMotion = false;
  tier: QualityTier = "medium";

  private readonly models: CarModels;
  private readonly boat: BoatModel;
  private readonly kinds: Record<CarKind, KindMeshes>;
  private readonly boats: InstancedMesh;
  private readonly shadows: InstancedMesh;
  private readonly shadowGeometry: CircleGeometry;
  private readonly shadowMaterial: MeshBasicMaterial;
  private readonly shadowTexture: Texture;
  readonly smoke: SmokeField;
  readonly wake: WakeTrail;
  private readonly count: number;
  private readonly rules: Readonly<openWorld.VehicleRules>;
  private readonly world: campaign.ChapterWorld["world"];

  /** Per vehicle: lean, springs, speed last tick, acceleration and turn rate, wheel spin and steer, smoke and dust owed, when it was wrecked. */
  private readonly roll: Float32Array;
  private readonly pitch: Float32Array;
  private readonly lastSpeed: Float32Array;
  private readonly accel: Float32Array;
  private readonly turn: Float32Array;
  private readonly spinAngle: Float32Array;
  private readonly steerAngle: Float32Array;
  private readonly smokeOwed: Float32Array;
  private readonly dustOwed: Float32Array;
  /** Whose turn it is to throw dust: the tyres take turns, a puff at a time. */
  private dustTurn = 0;
  private readonly wakeOwed: Float32Array;
  private readonly wreckedAt: Float32Array;
  private readonly groundY: Float32Array;
  private readonly groundClimb: Float32Array;
  private readonly bounces: Bounce[];
  private readonly bodies: Matrix4[];
  private readonly placed: Uint8Array;
  private readonly tints: Color[];
  private readonly drawn: VehiclePose[];
  private lastTick = -1;
  private lastLog = -1;
  private time = 0;

  private readonly frustum = new Frustum();
  private readonly projScreen = new Matrix4();
  private readonly sphere = new Sphere(new Vector3(), 1);
  private readonly base = new Matrix4();
  private readonly body = new Matrix4();
  private readonly local = new Matrix4();
  private readonly shadow = new Matrix4();
  private readonly quaternion = new Quaternion();
  private readonly euler = new Euler(0, 0, 0, "YXZ");
  private readonly position = new Vector3();
  private readonly scale = new Vector3(1, 1, 1);
  private readonly point = new Vector3();
  private readonly wreckColor = new Color(WRECK_TINT);
  private readonly counts = { near: new Int32Array(VEHICLE_KINDS.length), far: new Int32Array(VEHICLE_KINDS.length) };

  /** Takes ownership of `models` and `boat` (disposed with the runtime). */
  constructor(models: CarModels, boat: BoatModel, chapter: campaign.ChapterWorld, rules: Readonly<openWorld.VehicleRules>) {
    this.root.name = "open-vehicles";
    this.models = models;
    this.boat = boat;
    this.world = chapter.world;
    this.rules = rules;
    const count = chapter.spawns.vehicles.length;
    this.count = count;
    const capacity = Math.max(1, count);
    this.shadowTexture = blobTexture();
    this.shadowGeometry = new CircleGeometry(1, 20);
    this.shadowGeometry.rotateX(-Math.PI / 2);
    this.shadowMaterial = new MeshBasicMaterial({
      name: "open-car-shadow",
      map: this.shadowTexture,
      transparent: true,
      depthWrite: false,
      color: new Color("#131d44"),
      opacity: 0.5,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.shadows = instanced(this.shadowGeometry, this.shadowMaterial, capacity, "open-car-shadows", false);
    this.shadows.renderOrder = 2;
    this.shadows.receiveShadow = false;
    this.root.add(this.shadows);

    const kinds = {} as Record<CarKind, KindMeshes>;
    for (const kind of VEHICLE_KINDS) {
      const model = models[kind];
      // Built once per set of models (React may build the runtime twice from the same ones).
      let geometry = model.near;
      let spin = geometry.getAttribute("aSpin") as InstancedBufferAttribute | undefined;
      if (!spin) {
        const built = wheelGeometry(model.near, model.layout, capacity);
        model.near.dispose();
        (model as { near: BufferGeometry }).near = built.geometry;
        geometry = built.geometry;
        spin = built.spin;
      }
      // The far copy shares the material: zero wheels, so its wheels don't turn.
      const farPositions = model.far.getAttribute("position").count;
      model.far.setAttribute("aWheel", new BufferAttribute(new Float32Array(farPositions * 4), 4));
      patchWheelMaterial(model.material as MeshStandardMaterial, model.layout);
      kinds[kind] = {
        near: instanced(geometry, model.material, capacity, `open-car-${kind}`, true),
        far: instanced(model.far, model.material, capacity, `open-car-${kind}-far`, true),
        spin,
        layout: model.layout,
      };
      this.root.add(kinds[kind].near, kinds[kind].far);
    }
    this.kinds = kinds;
    this.boats = instanced(boat.geometry, boat.material, capacity, "open-boats", false);
    this.root.add(this.boats);
    this.smoke = new SmokeField(320);
    this.root.add(this.smoke.mesh);
    this.wake = new WakeTrail(160);
    this.root.add(this.wake.mesh);

    this.roll = new Float32Array(capacity);
    this.pitch = new Float32Array(capacity);
    this.lastSpeed = new Float32Array(capacity);
    this.accel = new Float32Array(capacity);
    this.turn = new Float32Array(capacity);
    this.spinAngle = new Float32Array(capacity);
    this.steerAngle = new Float32Array(capacity);
    this.smokeOwed = new Float32Array(capacity);
    this.dustOwed = new Float32Array(capacity);
    this.wakeOwed = new Float32Array(capacity);
    this.wreckedAt = new Float32Array(capacity).fill(-1e6);
    this.groundY = new Float32Array(capacity);
    this.groundClimb = new Float32Array(capacity);
    this.bounces = Array.from({ length: capacity }, () => ({ offset: 0, velocity: 0 }));
    this.bodies = Array.from({ length: capacity }, () => new Matrix4());
    this.placed = new Uint8Array(capacity);
    this.tints = Array.from({ length: capacity }, (_, i) => new Color(carTint(i)));
    this.drawn = Array.from({ length: capacity }, () => ({ x: 0, y: 0, z: 0, yaw: 0 }));
  }

  set castShadows(on: boolean) {
    for (const kind of VEHICLE_KINDS) {
      this.kinds[kind].near.castShadow = on;
      this.kinds[kind].far.castShadow = on;
    }
    this.boats.castShadow = on;
  }

  /** Whether vehicle i is a car this runtime has a layout for (false: a boat). */
  layout(kind: openWorld.VehicleKind): CarLayout | null {
    return kind === "boat" ? null : this.kinds[kind].layout;
  }

  /**
   * Where vehicle i's driver stands as drawn this frame (its feet-origin: under the hips on a
   * car's seat; on the deck at a boat's console), metres; false when it isn't placed yet.
   */
  seat(i: number, kind: openWorld.VehicleKind, out: Vector3): boolean {
    if (i < 0 || i >= this.count || !this.placed[i]) return false;
    const layout = this.layout(kind);
    if (layout) out.set(layout.feet.x, layout.feet.y, layout.feet.z);
    else {
      const seat = this.rules.kinds.boat;
      out.set(seat.seatLeftMilli * MM, BOAT_DRAFT * 0.5, seat.seatForwardMilli * MM);
    }
    out.applyMatrix4(this.bodies[i]!);
    return true;
  }

  /** Vehicle i's body as drawn this frame (its matrix: base, lean, slope, springs). */
  bodyMatrix(i: number): Matrix4 | null {
    return i >= 0 && i < this.count && this.placed[i] ? this.bodies[i]! : null;
  }

  /** Vehicle i's base as drawn this frame (the ground under it, its yaw). */
  pose(i: number): VehiclePose | null {
    return i >= 0 && i < this.count && this.placed[i] ? this.drawn[i]! : null;
  }

  /** Draw calls the vehicles took this frame. */
  get drawCalls(): number {
    let calls = (this.shadows.count > 0 ? 1 : 0) + (this.boats.count > 0 ? 1 : 0) + (this.smoke.count > 0 ? 1 : 0) + (this.wake.count > 0 ? 1 : 0);
    for (const kind of VEHICLE_KINDS) calls += (this.kinds[kind].near.count > 0 ? 1 : 0) + (this.kinds[kind].far.count > 0 ? 1 : 0);
    return calls;
  }

  /** Draws the vehicles as of this frame (after the walker stepped). */
  update(walker: OpenWalker, camera: Camera, delta: number, blobShadows: boolean): void {
    const state = walker.state;
    const vs = state.vehicles;
    const n = Math.min(this.count, vs.length);
    const live = !walker.paused;
    const dt = live ? Math.max(0, Math.min(0.1, delta)) : 0;
    this.time += dt;
    const time = this.time;
    const hz = walker.rules.tickHz;
    const motion = this.reducedMotion ? 0.5 : 1;

    // A new tick: each vehicle's acceleration and turn rate over it.
    if (state.tick !== this.lastTick) {
      for (let i = 0; i < n; i += 1) {
        const speed = vs[i]!.speed * MM;
        this.accel[i] = this.lastTick < 0 ? 0 : (speed - this.lastSpeed[i]!) * hz;
        this.lastSpeed[i] = speed;
        const o = i * 4;
        this.turn[i] = this.lastTick < 0 ? 0 : ((walker.vehCurr[o + 3]! - walker.vehPrev[o + 3]!) * Math.PI * 2 * hz) / 4096;
      }
      this.lastTick = state.tick;
    }
    // The events since last frame: wrecks burst, crashes and rams kick up grit.
    for (const e of walker.log) {
      if (e.tick <= this.lastLog) continue;
      if (e.kind === "wreck" && e.index < n) {
        this.wreckedAt[e.index] = time;
        this.burst(e.index, walker);
      } else if ((e.kind === "crash" || e.kind === "ram") && e.index < n) {
        const v = vs[e.index]!;
        const [hx, hz2] = openWorld.headingVector(v.heading);
        const reach = (openWorld.vehicleSpec(this.rules, v.kind).lengthMilli / 2) * MM;
        this.point.set(v.x * MM + (hx / 4096) * reach * Math.sign(this.lastSpeed[e.index]! || 1), v.y * MM + 0.8, v.z * MM + (hz2 / 4096) * reach * Math.sign(this.lastSpeed[e.index]! || 1));
        this.smoke.impact(this.point, this.reducedMotion ? 3 : 6);
        if (e.kind === "crash") for (let k = 0; k < (this.reducedMotion ? 6 : 14); k += 1) this.smoke.spark(this.point, k / 14);
      }
    }
    if (walker.log.length > 0) this.lastLog = walker.log[walker.log.length - 1]!.tick;

    camera.updateMatrixWorld();
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    const nearDistance = NEAR_DISTANCE[this.tier];
    const drawDistance = DRAW_DISTANCE[this.tier];
    this.counts.near.fill(0);
    this.counts.far.fill(0);
    let shadows = 0;
    let boats = 0;

    for (let i = 0; i < n; i += 1) {
      const v = vs[i]!;
      const spec = openWorld.vehicleSpec(this.rules, v.kind);
      const p = walker.vehicleDrawn(i, this.drawn[i]!);
      const speed = live ? v.speed * MM : 0;
      const wrecked = v.wrecked;
      if (wrecked && this.wreckedAt[i]! < -1e5) this.wreckedAt[i] = time - 60;
      const length = spec.lengthMilli * MM;
      const width = spec.widthMilli * MM;
      const height = spec.heightMilli * MM;
      const boat = spec.medium === "water";
      const layout = boat ? null : this.kinds[v.kind as CarKind].layout;

      // Lean: out of the turn and back under acceleration; a wreck slumps; a boat bobs.
      let rollTarget = 0;
      let pitchTarget = 0;
      if (wrecked) {
        const slump = wreckSlump(i);
        rollTarget = slump.roll;
        pitchTarget = slump.pitch;
      } else if (live) {
        const lean = leanTarget(speed, this.turn[i]!, this.accel[i]!);
        rollTarget = lean.roll * motion * (boat ? 2 : 1);
        pitchTarget = lean.pitch * motion;
      }
      this.roll[i] = easeLean(this.roll[i]!, rollTarget, dt);
      this.pitch[i] = easeLean(this.pitch[i]!, pitchTarget, dt);

      // The slope under it (a car), or the swell (a boat).
      let slopePitch = 0;
      let slopeRoll = 0;
      let heave = 0;
      if (boat) {
        const top = spec.topMilliPerSecond * MM;
        const pace = Math.min(1, Math.abs(speed) / top);
        const swell = (this.reducedMotion ? 0.4 : 1) * (1 + pace * 0.6);
        heave = BOB_HEAVE * swell * Math.sin(time * 1.7 + i * 2.1) - BOAT_DRAFT;
        slopePitch = BOB_PITCH * swell * Math.sin(time * 1.3 + i) - BOAT_PLANE * pace * Math.sign(speed);
        slopeRoll = BOB_ROLL * swell * Math.sin(time * 1.1 + i * 0.7);
      } else {
        const att = openWorld.vehicleAttitude(this.world, this.rules, v);
        slopePitch = -Math.atan2(att.rise * MM, length);
        slopeRoll = Math.atan2(att.leftRise * MM, width);
      }

      // Springs: a sudden change in how the ground climbs under it bounces the body.
      const bounce = this.bounces[i]!;
      if (dt > 0 && !boat) {
        const climb = (p.y - this.groundY[i]!) / dt;
        const jolt = wrecked || this.reducedMotion ? 0 : climb - this.groundClimb[i]!;
        this.groundClimb[i] = climb;
        stepBounce(bounce, Math.abs(climb) > 30 ? 0 : jolt, dt);
      }
      this.groundY[i] = p.y;
      const buzz = wrecked || boat || this.reducedMotion ? 0 : BUZZ * Math.min(1, Math.abs(speed) / 10) * Math.sin(time * 23 + i * 1.7);
      const sink = wrecked ? WRECK_SINK : 0;
      const pivot = layout ? layout.pivot : 0;

      // The base on the ground (or the water) turned to its heading; the body tilted with the
      // slope and its lean about the axles, on its springs.
      this.position.set(p.x, p.y - sink + heave, p.z);
      this.quaternion.setFromAxisAngle(UP, p.yaw);
      this.base.compose(this.position, this.quaternion, this.scale);
      this.euler.set(slopePitch + this.pitch[i]!, 0, slopeRoll + this.roll[i]!, "YXZ");
      this.quaternion.setFromEuler(this.euler);
      this.local.makeTranslation(0, pivot + bounce.offset + buzz, 0);
      this.body.multiplyMatrices(this.base, this.local);
      this.local.makeRotationFromQuaternion(this.quaternion);
      this.body.multiply(this.local);
      this.local.makeTranslation(0, -pivot, 0);
      this.body.multiply(this.local);
      this.bodies[i]!.copy(this.body);
      this.placed[i] = 1;

      // Wheels: rolled distance over the tyre's radius; the front ones toward the steer.
      if (layout && !wrecked) {
        const radius = WHEEL_HUBS[layout.kind].radius * layout.fit.y;
        this.spinAngle[i] = (this.spinAngle[i]! + (speed * dt) / radius) % (Math.PI * 2);
        const want = -(v.steer / walker.rules.stickMax) * MAX_WHEEL_STEER;
        this.steerAngle[i] = this.steerAngle[i]! + (want - this.steerAngle[i]!) * (1 - Math.exp(-14 * dt));
      }

      // Smoke from a hurt engine and a wreck's wisp (in view or not, so it's there when you turn).
      if (layout) {
        const rate = smokeRate(v.health, spec.health, wrecked, time - this.wreckedAt[i]!);
        if (rate > 0 && dt > 0) {
          this.smokeOwed[i] = this.smokeOwed[i]! + rate * dt * (this.reducedMotion ? 0.6 : 1);
          const dark = smokeDarkness(v.health, spec.health, wrecked);
          while (this.smokeOwed[i]! >= 1) {
            this.smokeOwed[i] = this.smokeOwed[i]! - 1;
            this.point.set(layout.engine.x, layout.engine.y, layout.engine.z).applyMatrix4(this.body);
            this.smoke.puff(this.point, dark, speed, p.yaw);
          }
        }
      }

      const distance = Math.hypot(p.x - camera.position.x, p.y + height / 2 - camera.position.y, p.z - camera.position.z);
      // Tyre dust (a car, near enough to see), a wake (a boat under way).
      if (layout && !wrecked && dt > 0 && distance < nearDistance * 1.5) {
        const dust = dustRate(Math.abs(speed), this.accel[i]!);
        if (dust > 0) {
          this.dustOwed[i] = this.dustOwed[i]! + dust * dt * layout.dust.length * (this.reducedMotion ? 0.4 : 1);
          while (this.dustOwed[i]! >= 1) {
            this.dustOwed[i] = this.dustOwed[i]! - 1;
            const tyre = layout.dust[this.dustTurn % layout.dust.length]!;
            this.dustTurn += 1;
            this.point.set(tyre.x, tyre.y, tyre.z).applyMatrix4(this.base);
            this.smoke.dust(this.point, speed, p.yaw, layout.kind === "truck" ? 1.5 : 1);
          }
        }
      }
      if (boat && dt > 0 && Math.abs(speed) > 0.8) {
        // A pair of foam patches off the stern a few times a second, more at speed.
        this.wakeOwed[i] = this.wakeOwed[i]! + dt * (3 + Math.abs(speed) * 0.45);
        while (this.wakeOwed[i]! >= 1) {
          this.wakeOwed[i] = this.wakeOwed[i]! - 1;
          const back = -Math.sign(speed) * length * 0.48;
          for (const side of [-1, 1]) {
            const sx = Math.cos(p.yaw) * side * width * 0.32;
            const sz = -Math.sin(p.yaw) * side * width * 0.32;
            this.point.set(p.x + Math.sin(p.yaw) * back + sx, p.y + 0.03, p.z + Math.cos(p.yaw) * back + sz);
            this.wake.add(this.point, Math.abs(speed), p.yaw, side);
          }
        }
      }

      // In view?
      this.sphere.center.set(p.x, p.y + height / 2, p.z);
      this.sphere.radius = Math.hypot(length / 2, width / 2, height / 2);
      if (distance > drawDistance + this.sphere.radius || !this.frustum.intersectsSphere(this.sphere)) continue;

      if (boat) {
        this.boats.setMatrixAt(boats, this.body);
        this.boats.setColorAt(boats, wrecked ? this.wreckColor : this.tints[i]!);
        boats += 1;
        continue;
      }
      const kindIndex = VEHICLE_KINDS.indexOf(v.kind as CarKind);
      const near = distance < nearDistance;
      const meshes = this.kinds[v.kind as CarKind];
      const mesh = near ? meshes.near : meshes.far;
      const counts = near ? this.counts.near : this.counts.far;
      const slot = counts[kindIndex]!;
      counts[kindIndex] = slot + 1;
      mesh.setMatrixAt(slot, this.body);
      mesh.setColorAt(slot, wrecked ? this.wreckColor : this.tints[i]!);
      if (near) {
        meshes.spin.setXY(slot, this.spinAngle[i]!, this.steerAngle[i]!);
      }
      if (blobShadows && layout) {
        this.position.set(p.x, p.y + 0.05, p.z);
        this.quaternion.setFromAxisAngle(UP, p.yaw);
        this.point.set(layout.shadow.x, 1, layout.shadow.z);
        this.shadow.compose(this.position, this.quaternion, this.point);
        this.shadows.setMatrixAt(shadows, this.shadow);
        shadows += 1;
      }
    }
    for (let i = n; i < this.count; i += 1) this.placed[i] = 0;

    VEHICLE_KINDS.forEach((kind, k) => {
      const meshes = this.kinds[kind];
      flush(meshes.near, this.counts.near[k]!);
      flush(meshes.far, this.counts.far[k]!);
      if (this.counts.near[k]! > 0) {
        meshes.spin.addUpdateRange(0, this.counts.near[k]! * 2);
        meshes.spin.needsUpdate = true;
      }
    });
    flush(this.boats, boats);
    this.shadows.count = shadows;
    this.shadows.instanceMatrix.needsUpdate = true;
    this.shadows.visible = shadows > 0;
    this.smoke.reducedMotion = this.reducedMotion;
    this.smoke.update(dt);
    this.wake.update(dt);
  }

  /** A vehicle going up: flame and a dark cloud spread over its length. */
  private burst(i: number, walker: OpenWalker): void {
    const v = walker.state.vehicles[i];
    if (!v) return;
    const spec = openWorld.vehicleSpec(this.rules, v.kind);
    const length = spec.lengthMilli * MM;
    const height = spec.heightMilli * MM;
    const base = new Vector3(v.x * MM, v.y * MM, v.z * MM);
    const big = Math.max(1, length / 4.5);
    const cores = Math.round((this.reducedMotion ? 4 : 8) * big);
    const clouds = Math.round((this.reducedMotion ? 5 : 10) * big);
    const reach = length * 0.3;
    const yaw = (v.heading * Math.PI * 2) / 4096;
    for (let k = 0; k < cores; k += 1) {
      const along = (k / Math.max(1, cores - 1) - 0.5) * 2 * reach;
      this.point.set(base.x + Math.sin(yaw) * along, base.y + height * 0.3, base.z + Math.cos(yaw) * along);
      this.smoke.flame(this.point, k / cores, true);
    }
    for (let k = 0; k < (this.reducedMotion ? 4 : 12); k += 1) this.smoke.flame(base, k / 12, false);
    for (let k = 0; k < clouds; k += 1) {
      const along = (k / Math.max(1, clouds - 1) - 0.5) * 2 * reach;
      this.point.set(base.x + Math.sin(yaw) * along, base.y + height * 0.4, base.z + Math.cos(yaw) * along);
      this.smoke.cloud(this.point, k / clouds);
    }
  }

  dispose(): void {
    for (const kind of VEHICLE_KINDS) {
      this.kinds[kind].near.dispose();
      this.kinds[kind].far.dispose();
    }
    disposeCarModels(this.models);
    this.boat.geometry.dispose();
    this.boat.material.dispose();
    this.boats.dispose();
    this.shadowGeometry.dispose();
    this.shadowMaterial.dispose();
    this.shadowTexture.dispose();
    this.shadows.dispose();
    this.smoke.dispose();
    this.wake.dispose();
  }
}

function instanced(geometry: BufferGeometry, material: Material, count: number, name: string, receiveShadow: boolean): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.name = name;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  // Placed per frame over the whole island: the view test is per vehicle (update).
  mesh.frustumCulled = false;
  mesh.receiveShadow = receiveShadow;
  mesh.count = 0;
  mesh.visible = false;
  mesh.setColorAt(0, new Color(1, 1, 1));
  mesh.instanceColor?.setUsage(DynamicDrawUsage);
  return mesh;
}

function flush(mesh: InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
  if (count === 0) return;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

/* -------------------------------------------------------------------- the wake */

/**
 * Foam on the water behind a boat: soft flat patches that spread out sideways and fade (one
 * instanced, additive draw call, kept faint so overlapping patches don't burn white; the oldest
 * gives way when it's full). Nothing allocates per frame.
 */
class WakeTrail {
  readonly mesh: InstancedMesh;
  private readonly geometry: PlaneGeometry;
  private readonly material: MeshBasicMaterial;
  private readonly texture: Texture;
  /** Per patch: x, y, z, drift x, drift z, age, life, size, yaw. */
  private readonly data: Float32Array;
  private live = 0;
  private readonly matrix = new Matrix4();
  private readonly position = new Vector3();
  private readonly quaternion = new Quaternion();
  private readonly scale = new Vector3();
  private readonly color = new Color();

  constructor(readonly capacity: number) {
    this.geometry = new PlaneGeometry(2, 2);
    this.geometry.rotateX(-Math.PI / 2);
    this.texture = blobTexture();
    this.material = glow(new MeshBasicMaterial({ name: "open-boat-wake", map: this.texture, color: new Color("#fafcff"), transparent: true, depthWrite: false }), 0);
    this.mesh = instanced(this.geometry, this.material, capacity, "open-boat-wake", false);
    this.mesh.renderOrder = 3;
    this.data = new Float32Array(capacity * 9);
  }

  get count(): number {
    return this.live;
  }

  /** A patch at `at` off a boat doing `speed` m/s along `yaw`, on `side` (-1 its right, 1 its left): it drifts out sideways. */
  add(at: Vector3, speed: number, yaw: number, side: number): void {
    if (this.live >= this.capacity) this.remove(0);
    const o = this.live * 9;
    const d = this.data;
    const out = 0.6 + speed * 0.06;
    d[o] = at.x;
    d[o + 1] = at.y;
    d[o + 2] = at.z;
    d[o + 3] = Math.cos(yaw) * side * out;
    d[o + 4] = -Math.sin(yaw) * side * out;
    d[o + 5] = 0;
    d[o + 6] = 1.1 + Math.min(0.9, speed * 0.06);
    d[o + 7] = 0.4 + Math.min(0.35, speed * 0.025);
    d[o + 8] = yaw;
    this.live += 1;
  }

  update(dt: number): void {
    const d = this.data;
    let i = 0;
    while (i < this.live) {
      const o = i * 9;
      const age = d[o + 5]! + dt;
      if (age >= d[o + 6]!) {
        this.remove(i);
        continue;
      }
      d[o + 5] = age;
      d[o] = d[o]! + d[o + 3]! * dt;
      d[o + 2] = d[o + 2]! + d[o + 4]! * dt;
      const t = age / d[o + 6]!;
      const size = d[o + 7]! * (1 + t * 1.8);
      this.position.set(d[o]!, d[o + 1]!, d[o + 2]!);
      this.quaternion.setFromAxisAngle(UP, d[o + 8]!);
      this.scale.set(size, 1, size * 1.5);
      this.matrix.compose(this.position, this.quaternion, this.scale);
      this.mesh.setMatrixAt(i, this.matrix);
      // Additive: fading to black fades it out.
      const fade = WAKE_BRIGHTNESS * (1 - t) * (1 - t) * Math.min(1, t * 8 + 0.2);
      this.mesh.setColorAt(i, this.color.setScalar(fade));
      i += 1;
    }
    flush(this.mesh, this.live);
  }

  private remove(i: number): void {
    const last = this.live - 1;
    if (i !== last) this.data.copyWithin(i * 9, last * 9, last * 9 + 9);
    this.live = last;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
    this.mesh.dispose();
  }
}

/** A fresh foam patch's brightness (additive: overlapping ones add up). */
const WAKE_BRIGHTNESS = 0.3;
