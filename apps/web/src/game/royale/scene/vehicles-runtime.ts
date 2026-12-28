/**
 * The match's cars on the island, outside React (RoyaleVehicles calls update from one useFrame,
 * before the entrants, so a driver sits in the car as drawn this frame):
 *
 * - Every car wears its kind's realistic model (royale-cars.ts, scene/vehicle-assets.tsx), fitted
 *   to the sim's length, width and height, drawn between the sim's ticks (royale-logic
 *   interpolateVehicle). Each kind is instanced twice: its near model, and its far copy past
 *   CAR_NEAR_DISTANCE (per tier). All ten cars cost a draw call per kind and distance band in
 *   view (two to six in a match), plus one for the blob shadows and one for the smoke and dust.
 *   A car out of view (its kind's bounding sphere) or past the tier's view distance isn't drawn.
 * - The wheels are part of each model, so the life is in the body: it rolls out of a turn and
 *   pitches as it speeds up or brakes (vehicle-visuals.ts; visual only, a few degrees), bounces
 *   a little on its springs over bumps, buzzes on the road, and the back tyres kick up dust.
 *   Under reduced motion it leans half as far, doesn't buzz and kicks up less.
 * - Damage: under 40% of its kind's health the engine smokes, harder and darker toward a wreck.
 *   A wreck turns charred and slumps on its burst tyres; it goes up in a short burst of flame
 *   and smoke on its "wreck" event, then keeps a thin wisp going.
 * - Rams and crashes: a "crash" throws sparks where the cars met, a "ram" a puff of dust where
 *   the car hit the body (the hit itself flashes in RoyaleEffects).
 *
 * `display` publishes each car as drawn (its base and turn), seat() where its driver sits and
 * driver() how big it's drawn and where its hands go, for the entrants and the camera.
 *
 * Owner: Royale client.
 */
import { royale } from "@lofi/game-core";
import {
  BufferAttribute,
  CircleGeometry,
  Color,
  DynamicDrawUsage,
  Euler,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  ShaderMaterial,
  Sphere,
  Vector3,
  type BufferGeometry,
  type Camera,
  type Texture,
  type Material,
} from "three";
import type { QualityTier } from "../../contracts";
import type { RoyaleLoop } from "../session/royale-loop";
import { interpolateVehicle } from "../session/royale-logic";
import { blobTexture } from "../../scene/blob";
import { SmokeField } from "../../scene/smoke";
import { disposeCarModels, type CarModels } from "../../scene/vehicle-assets";
import { VIEW_DISTANCE } from "./entrants-runtime";
import { CAR_NEAR_DISTANCE, VEHICLE_KINDS, royaleCar, turnRate, type RoyaleCar, type VehicleKind } from "./royale-cars";
import {
  WRECK_SINK,
  WRECK_TINT,
  carTint,
  dustRate,
  easeLean,
  leanTarget,
  smokeDarkness,
  smokeRate,
  stepBounce,
  wreckSlump,
  type Bounce,
} from "../../scene/vehicle-visuals";

/** Most cars drawn (the match has rules.vehicleCount, 10), and of one kind. */
const MAX_CARS = 16;
/** The road buzz: up and down this far (m) at full speed. */
const BUZZ = 0.008;
/** Cars stay drawn this much further out than bodies (m): they're bigger. */
const CAR_VIEW_EXTRA = 20;

const MM = 0.001;

export interface VehicleDisplay {
  /** The car's base as drawn (the ground under its centre), metres, and its world yaw. */
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  yaw: Float32Array;
  /** The body's lean (radians): the driver leans with it. */
  roll: Float32Array;
  pitch: Float32Array;
  count: number;
}

/** How a car's driver is drawn: its scale and the seat rig's hand goal (RoyaleCar). */
export interface DriverPose {
  scale: number;
  hands: { y: number; z: number };
}

/** One kind's two instanced meshes. */
interface KindMeshes {
  near: InstancedMesh;
  far: InstancedMesh;
}

export class VehiclesRuntime {
  readonly root = new Group();
  readonly display: VehicleDisplay;
  reducedMotion = false;
  tier: QualityTier = "medium";

  private readonly models: CarModels;
  private readonly meshes: Record<VehicleKind, KindMeshes>;
  private readonly shadows: InstancedMesh;
  private readonly shadowGeometry: CircleGeometry;
  private readonly shadowMaterial: MeshBasicMaterial;
  private readonly shadowTexture: Texture;
  readonly smoke: SmokeField;

  /** Per car: its lean, last sim speed and the tick it was read, its acceleration, smoke and dust owed, when it was wrecked (loop time), its springs and the ground's last height and climb under it. */
  private readonly roll = new Float32Array(MAX_CARS);
  private readonly pitch = new Float32Array(MAX_CARS);
  private readonly lastSpeed = new Float32Array(MAX_CARS);
  private readonly accel = new Float32Array(MAX_CARS);
  private readonly smokeOwed = new Float32Array(MAX_CARS);
  private readonly dustOwed = new Float32Array(MAX_CARS);
  private readonly wreckedAt = new Float32Array(MAX_CARS);
  private readonly bounces: Bounce[] = Array.from({ length: MAX_CARS }, () => ({ offset: 0, velocity: 0 }));
  private readonly groundY = new Float32Array(MAX_CARS);
  private readonly groundClimb = new Float32Array(MAX_CARS);
  /** Each car's kind's layout as of this frame (null: no such car). */
  private readonly layouts: (RoyaleCar | null)[] = Array.from({ length: MAX_CARS }, () => null);
  private lastTick = -1;
  private lastTime = 0;
  private loop: RoyaleLoop | null = null;

  private readonly frustum = new Frustum();
  private readonly projScreen = new Matrix4();
  private readonly sphere = new Sphere(new Vector3(), 1);
  private readonly drawn = { x: 0, y: 0, z: 0, yaw: 0 };
  private readonly base = new Matrix4();
  private readonly body = new Matrix4();
  private readonly local = new Matrix4();
  private readonly shadow = new Matrix4();
  private readonly quaternion = new Quaternion();
  private readonly euler = new Euler(0, 0, 0, "YXZ");
  private readonly position = new Vector3();
  private readonly scale = new Vector3(1, 1, 1);
  private readonly point = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  private readonly wreckColor = new Color(WRECK_TINT);
  private readonly tints: Color[] = Array.from({ length: MAX_CARS }, (_, i) => new Color(carTint(i)));
  /** The body matrices of this frame by car (for seat()), and whether each was placed. */
  private readonly bodies: Matrix4[] = Array.from({ length: MAX_CARS }, () => new Matrix4());
  private readonly placed = new Uint8Array(MAX_CARS);
  private readonly counts = { near: new Int32Array(VEHICLE_KINDS.length), far: new Int32Array(VEHICLE_KINDS.length) };

  /** Takes ownership of `models` (disposed with the runtime). */
  constructor(models: CarModels) {
    this.root.name = "royale-vehicles";
    this.models = models;
    this.shadowTexture = blobTexture();
    this.shadowGeometry = new CircleGeometry(1, 20);
    this.shadowGeometry.rotateX(-Math.PI / 2);
    this.shadowMaterial = new MeshBasicMaterial({
      name: "royale-car-shadow",
      map: this.shadowTexture,
      transparent: true,
      depthWrite: false,
      color: new Color("#1a0f24"),
      opacity: 0.5,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.shadows = new InstancedMesh(this.shadowGeometry, this.shadowMaterial, MAX_CARS);
    this.shadows.name = "royale-car-shadows";
    this.shadows.instanceMatrix.setUsage(DynamicDrawUsage);
    this.shadows.frustumCulled = false;
    this.shadows.renderOrder = 2;
    this.shadows.count = 0;
    this.root.add(this.shadows);
    const meshes = {} as Record<VehicleKind, KindMeshes>;
    for (const kind of VEHICLE_KINDS) {
      const model = models[kind];
      meshes[kind] = {
        near: instanced(model.near, model.material, MAX_CARS, `royale-car-${kind}`),
        far: instanced(model.far, model.material, MAX_CARS, `royale-car-${kind}-far`),
      };
      this.root.add(meshes[kind].near, meshes[kind].far);
    }
    this.meshes = meshes;
    this.smoke = new SmokeField(320);
    this.root.add(this.smoke.mesh);
    this.display = {
      x: new Float32Array(MAX_CARS),
      y: new Float32Array(MAX_CARS),
      z: new Float32Array(MAX_CARS),
      yaw: new Float32Array(MAX_CARS),
      roll: new Float32Array(MAX_CARS),
      pitch: new Float32Array(MAX_CARS),
      count: 0,
    };
  }

  /** Cast real shadows (the tiers with shadow maps). */
  set castShadows(on: boolean) {
    for (const kind of VEHICLE_KINDS) {
      this.meshes[kind].near.castShadow = on;
      this.meshes[kind].far.castShadow = on;
    }
  }

  /**
   * Where car i's driver stands (its feet-origin: under its hips on the seat) as drawn this
   * frame, metres; false when the car isn't placed yet.
   */
  seat(i: number, out: Vector3): boolean {
    const layout = i >= 0 && i < MAX_CARS && this.placed[i] ? this.layouts[i] : null;
    if (!layout) return false;
    out.set(layout.feet.x, layout.feet.y, layout.feet.z).applyMatrix4(this.bodies[i]!);
    return true;
  }

  /** How car i's driver is drawn (null: no such car yet). */
  driver(i: number): DriverPose | null {
    const layout = i >= 0 && i < MAX_CARS ? this.layouts[i] : null;
    return layout ? { scale: layout.driverScale, hands: layout.hands } : null;
  }

  /** Car i's kind as drawn (null: no such car yet): the camera's arm at the wheel. */
  layout(i: number): RoyaleCar | null {
    return i >= 0 && i < MAX_CARS ? this.layouts[i]! : null;
  }

  /** Draw calls the cars took this frame (instanced meshes with something in them), for tests and the dev hook. */
  get drawCalls(): number {
    let calls = this.shadows.count > 0 ? 1 : 0;
    for (const kind of VEHICLE_KINDS) calls += (this.meshes[kind].near.count > 0 ? 1 : 0) + (this.meshes[kind].far.count > 0 ? 1 : 0);
    return calls;
  }

  /** Draws the match's cars as of this frame. Call once a frame, after the loop advanced. */
  update(loop: RoyaleLoop, camera: Camera): void {
    const state = loop.state;
    const cars = state.vehicles;
    const n = Math.min(MAX_CARS, cars.length);
    const rules = state.rules;
    if (loop !== this.loop) {
      // A new match: forget the last one's leans, smoke and wrecks.
      this.loop = loop;
      this.lastTime = loop.time;
      this.lastTick = -1;
      this.roll.fill(0);
      this.pitch.fill(0);
      this.accel.fill(0);
      this.smokeOwed.fill(0);
      this.dustOwed.fill(0);
      this.wreckedAt.fill(-1e6);
      this.groundClimb.fill(0);
      for (const b of this.bounces) {
        b.offset = 0;
        b.velocity = 0;
      }
      this.smoke.clear();
      for (let i = 0; i < n; i += 1) {
        this.lastSpeed[i] = cars[i]!.speed;
        this.groundY[i] = cars[i]!.y * MM;
      }
    }
    for (let i = 0; i < MAX_CARS; i += 1) this.layouts[i] = i < n ? royaleCar(cars[i]!.kind) : null;
    const dt = Math.max(0, Math.min(0.1, loop.time - this.lastTime));
    this.lastTime = loop.time;
    const time = loop.time;
    const simHz = rules.simHz;
    const live = loop.status === "live";
    const motion = this.reducedMotion ? 0.5 : 1;

    // A new tick: each car's acceleration over it (m/s²), for the pitch and the dust.
    if (state.tick !== this.lastTick) {
      for (let i = 0; i < n; i += 1) {
        const speed = cars[i]!.speed;
        this.accel[i] = this.lastTick < 0 ? 0 : (speed - this.lastSpeed[i]!) * MM * simHz * simHz;
        this.lastSpeed[i] = speed;
      }
      this.lastTick = state.tick;
    }
    // This frame's wrecks go up in a burst; crashes throw sparks; rams kick up dust.
    for (const event of loop.frameEvents) {
      if (event.kind === "vehicle" && event.action === "wreck" && event.vehicle < n) {
        this.wreckedAt[event.vehicle] = time;
        this.burst(event.vehicle, loop);
      } else if (event.kind === "crash") {
        this.sparks(this.point.set(event.x * MM, event.y * MM, event.z * MM), event.speed);
      } else if (event.kind === "ram") {
        this.point.set(event.x * MM, event.y * MM, event.z * MM);
        this.smoke.impact(this.point, this.reducedMotion ? 3 : 6);
      }
    }

    camera.updateMatrixWorld();
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    const viewDistance = VIEW_DISTANCE[this.tier] + CAR_VIEW_EXTRA;
    const nearDistance = CAR_NEAR_DISTANCE[this.tier];
    this.counts.near.fill(0);
    this.counts.far.fill(0);
    let shadows = 0;
    this.display.count = n;

    for (let i = 0; i < n; i += 1) {
      const car = cars[i]!;
      const layout = this.layouts[i]!;
      const kindIndex = VEHICLE_KINDS.indexOf(car.kind);
      const maxHealth = royale.vehicleSpec(rules, car.kind).health;
      const wrecked = car.wreckedTick !== null;
      if (wrecked && this.wreckedAt[i]! < -1e5) this.wreckedAt[i] = time - 60; // wrecked before we saw it: no burst
      const p = interpolateVehicle(loop.vehiclePrev, loop.vehicleCurr, i, loop.alpha, this.drawn);
      const speed = live ? car.speed * MM * simHz : 0;

      // Lean: out of the turn and back under acceleration (eased); a wreck slumps.
      let rollTarget = 0;
      let pitchTarget = 0;
      if (wrecked) {
        const slump = wreckSlump(i);
        rollTarget = slump.roll;
        pitchTarget = slump.pitch;
      } else if (live) {
        const lean = leanTarget(speed, turnRate(rules, car.speed, car.steer, car.kind), this.accel[i]!);
        rollTarget = lean.roll * motion;
        pitchTarget = lean.pitch * motion;
      }
      this.roll[i] = easeLean(this.roll[i]!, rollTarget, dt);
      this.pitch[i] = easeLean(this.pitch[i]!, pitchTarget, dt);

      // Springs: a sudden change in how the ground climbs under it bounces the body.
      const bounce = this.bounces[i]!;
      if (dt > 0) {
        const climb = (p.y - this.groundY[i]!) / dt;
        const jolt = wrecked || this.reducedMotion ? 0 : climb - this.groundClimb[i]!;
        this.groundClimb[i] = climb;
        stepBounce(bounce, Math.abs(climb) > 30 ? 0 : jolt, dt);
      }
      this.groundY[i] = p.y;

      const buzz = wrecked || this.reducedMotion ? 0 : BUZZ * Math.min(1, Math.abs(speed) / 10) * Math.sin(time * 23 + i * 1.7);
      const sink = wrecked ? WRECK_SINK : 0;
      // The base: on the ground under the car, turned to its heading...
      this.position.set(p.x, p.y - sink, p.z);
      this.quaternion.setFromAxisAngle(this.up, p.yaw);
      this.base.compose(this.position, this.quaternion, this.scale);
      // ...and the body, leaning about the axles, on its springs, with the road's buzz.
      this.euler.set(this.pitch[i]!, 0, this.roll[i]!, "YXZ");
      this.quaternion.setFromEuler(this.euler);
      this.local.makeTranslation(0, layout.pivot + bounce.offset + buzz, 0);
      this.body.multiplyMatrices(this.base, this.local);
      this.local.makeRotationFromQuaternion(this.quaternion);
      this.body.multiply(this.local);
      this.local.makeTranslation(0, -layout.pivot, 0);
      this.body.multiply(this.local);
      this.bodies[i]!.copy(this.body);
      this.placed[i] = 1;

      const d = this.display;
      d.x[i] = p.x;
      d.y[i] = p.y - sink;
      d.z[i] = p.z;
      d.yaw[i] = p.yaw;
      d.roll[i] = this.roll[i]!;
      d.pitch[i] = this.pitch[i]!;

      // Smoke from a hurt engine, and a wreck's wisp (simulated in view or not, so it's there when you turn).
      const rate = smokeRate(car.health, maxHealth, wrecked, time - this.wreckedAt[i]!);
      if (rate > 0 && dt > 0) {
        this.smokeOwed[i] = this.smokeOwed[i]! + rate * dt * (this.reducedMotion ? 0.6 : 1);
        const dark = smokeDarkness(car.health, maxHealth, wrecked);
        while (this.smokeOwed[i]! >= 1) {
          this.smokeOwed[i] = this.smokeOwed[i]! - 1;
          this.point.set(layout.engine.x, layout.engine.y, layout.engine.z).applyMatrix4(this.body);
          this.smoke.puff(this.point, dark, speed, p.yaw);
        }
      }

      const distance = Math.hypot(p.x - camera.position.x, p.y + layout.sphereY - camera.position.y, p.z - camera.position.z);
      // Dust off the back tyres, near enough to see.
      const dust = wrecked || dt <= 0 || distance > nearDistance * 1.5 ? 0 : dustRate(speed, this.accel[i]!);
      if (dust > 0) {
        this.dustOwed[i] = this.dustOwed[i]! + dust * dt * layout.dust.length * (this.reducedMotion ? 0.4 : 1);
        let side = 0;
        while (this.dustOwed[i]! >= 1) {
          this.dustOwed[i] = this.dustOwed[i]! - 1;
          const tyre = layout.dust[side % layout.dust.length]!;
          side += 1;
          this.point.set(tyre.x, tyre.y, tyre.z).applyMatrix4(this.base);
          this.smoke.dust(this.point, speed, p.yaw, layout.kind === "truck" ? 1.5 : 1);
        }
      }

      // In view?
      this.sphere.center.set(p.x, p.y + layout.sphereY, p.z);
      this.sphere.radius = layout.radius;
      if (distance > viewDistance + layout.radius || !this.frustum.intersectsSphere(this.sphere)) continue;

      const near = distance < nearDistance;
      const mesh = near ? this.meshes[car.kind].near : this.meshes[car.kind].far;
      const counts = near ? this.counts.near : this.counts.far;
      const slot = counts[kindIndex]!;
      counts[kindIndex] = slot + 1;
      mesh.setMatrixAt(slot, this.body);
      mesh.setColorAt(slot, wrecked ? this.wreckColor : this.tints[i]!);

      this.position.set(p.x, p.y + 0.05, p.z);
      this.quaternion.setFromAxisAngle(this.up, p.yaw);
      this.point.set(layout.shadow.x, 1, layout.shadow.z);
      this.shadow.compose(this.position, this.quaternion, this.point);
      this.shadows.setMatrixAt(shadows, this.shadow);
      shadows += 1;
    }
    for (let i = n; i < MAX_CARS; i += 1) this.placed[i] = 0;

    VEHICLE_KINDS.forEach((kind, k) => {
      flush(this.meshes[kind].near, this.counts.near[k]!);
      flush(this.meshes[kind].far, this.counts.far[k]!);
    });
    this.shadows.count = shadows;
    this.shadows.instanceMatrix.needsUpdate = true;
    this.shadows.visible = shadows > 0;
    this.smoke.reducedMotion = this.reducedMotion;
    this.smoke.update(dt);
  }

  /** A car going up: flame and a dark cloud from its body, spread over its length. */
  private burst(i: number, loop: RoyaleLoop): void {
    const car = loop.state.vehicles[i];
    if (!car) return;
    const layout = royaleCar(car.kind);
    const base = this.position.set(car.x * MM, car.y * MM, car.z * MM);
    const big = Math.max(1, layout.length / 4.5);
    const cores = Math.round((this.reducedMotion ? 4 : 8) * big);
    const sparks = this.reducedMotion ? 4 : 12;
    const clouds = Math.round((this.reducedMotion ? 5 : 10) * big);
    const reach = layout.length * 0.3;
    const yaw = (car.heading * Math.PI * 2) / royale.VEHICLE_HEADING_STEPS;
    for (let k = 0; k < cores; k += 1) {
      const along = (k / Math.max(1, cores - 1) - 0.5) * 2 * reach;
      this.point.set(base.x + Math.sin(yaw) * along, base.y + layout.height * 0.3, base.z + Math.cos(yaw) * along);
      this.smoke.flame(this.point, k / cores, true);
    }
    for (let k = 0; k < sparks; k += 1) this.smoke.flame(base, k / sparks, false);
    for (let k = 0; k < clouds; k += 1) {
      const along = (k / Math.max(1, clouds - 1) - 0.5) * 2 * reach;
      this.point.set(base.x + Math.sin(yaw) * along, base.y + layout.height * 0.4, base.z + Math.cos(yaw) * along);
      this.smoke.cloud(this.point, k / clouds);
    }
  }

  /** Two cars meeting: a spray of sparks (more the harder they met) and a puff of grit. */
  private sparks(at: Vector3, speed: number): void {
    const hard = Math.max(0, Math.min(1, (speed - 130) / 400));
    const count = Math.round((this.reducedMotion ? 5 : 10) + hard * (this.reducedMotion ? 5 : 14));
    for (let k = 0; k < count; k += 1) this.smoke.spark(at, k / count);
    this.smoke.impact(at, this.reducedMotion ? 2 : 4);
  }

  dispose(): void {
    for (const kind of VEHICLE_KINDS) {
      this.meshes[kind].near.dispose();
      this.meshes[kind].far.dispose();
    }
    disposeCarModels(this.models);
    this.shadowGeometry.dispose();
    this.shadowMaterial.dispose();
    this.shadowTexture.dispose();
    this.shadows.dispose();
    this.smoke.dispose();
  }
}

function instanced(geometry: BufferGeometry, material: Material, count: number, name: string): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.name = name;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  // Placed per frame over the whole island: the view test is per car (VehiclesRuntime.update).
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.count = 0;
  mesh.visible = false;
  // Make the colour attribute now, so the first draw compiles with it.
  mesh.setColorAt(0, new Color(1, 1, 1));
  mesh.instanceColor?.setUsage(DynamicDrawUsage);
  return mesh;
}

/** A kind's mesh after this frame's placing: `count` cars in it. */
function flush(mesh: InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
  if (count === 0) return;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}
