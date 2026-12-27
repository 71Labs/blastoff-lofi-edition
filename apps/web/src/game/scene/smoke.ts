/** Pooled smoke, flame, dust and spark puffs (SmokeField): cars, bursts, landings, boss effects. */
import { BufferAttribute, Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, type Vector3 } from "three";
import { LAMP_GAIN } from "./light";

const SMOKE_VERTEX = /* glsl */ `
  attribute vec4 aCenter;
  attribute vec4 aColor;
  attribute float aGround;
  varying vec2 vUv;
  varying float vLift;
  varying vec4 vColor;
  varying float vShade;
  void main() {
    vec4 mv = modelViewMatrix * vec4(aCenter.xyz, 1.0);
    // Face the camera: the quad spreads in view space.
    mv.xy += position.xy * aCenter.w;
    gl_Position = projectionMatrix * mv;
    vUv = position.xy;
    vColor = aColor;
    // How far over its ground this corner is, in puffs (world up, seen from the camera).
    vLift = min((aCenter.y - aGround) / max(aCenter.w, 1e-3), 9.0) + dot(viewMatrix[1].xy, position.xy);
    // Each puff's lumps sit a little differently (its size is its own, and fixed for its life's start).
    vShade = fract(aCenter.w * 3.7);
  }
`;

const SMOKE_FRAGMENT = /* glsl */ `
  #include <sunward>
  uniform float uLampGain;
  varying vec2 vUv;
  varying vec4 vColor;
  varying float vShade;
  varying float vLift;
  void main() {
    float r = length(vUv);
    // A billow: thick in the middle, torn to wisps at the rim, no two alike.
    vec2 q = vUv + 0.16 * vec2(sin(vUv.y * 6.0 + vShade * 40.0), cos(vUv.x * 7.0 + vShade * 23.0));
    float lumps = 0.5 + 0.25 * sin(q.x * 8.0 + vShade * 17.0) + 0.25 * sin(q.y * 9.0 - vShade * 31.0);
    float a = (1.0 - smoothstep(0.38, 1.0, r + (lumps - 0.5) * 0.5)) * vColor.a;
    // It thins out before the edge of its square and where it meets the ground: either would cut it off in a straight line.
    a *= smoothstep(1.0, 0.72, max(abs(vUv.x), abs(vUv.y))) * smoothstep(0.0, 0.55, vLift);
    if (a < 0.01) discard;
    // Round to the sun: gold on its side, blue on the other. Flames light themselves.
    vec3 bulge = vec3(vUv + (lumps - 0.5) * 0.5, sqrt(max(0.0, 1.0 - r * r)));
    float sun = smoothstep(-0.5, 0.9, dot(normalize(bulge), (viewMatrix * vec4(SUNWARD, 0.0)).xyz));
    float fire = smoothstep(0.3, 0.6, vColor.r - vColor.b);
    vec3 lit = mix(mix(vec3(0.62, 0.76, 1.0), vec3(1.55, 1.42, 1.22), sun), vec3(uLampGain * (0.7 + 0.5 * (1.0 - r))), fire);
    gl_FragColor = vec4(vColor.rgb * lit, a);
    #include <colorspace_fragment>
  }
`;

/** Per puff: x y z, vx vy vz, age, life, size from, size to, r g b, alpha, how it moves (MOTION), and the ground under it (NO_GROUND: none). */
const STRIDE = 16;
const NO_GROUND = -1e6;
/** A puff on the ground rests on it: its middle stays this much of its size up, or the ground would cut it off flat. */
const REST = 0.78;
/** Smoke and flame rise as they slow; dust drifts and settles; sparks fall. */
const MOTION = { rise: 0, settle: 1, fall: 2 } as const;
/** Smoke greys: pale enough to read on the ground, dark enough to read on the bright sky. */
const SMOKE_PALE = new Color("#8b93a3");
const SMOKE_DARK = new Color("#23262f");
const FLAME_COLORS = [new Color("#ffd36a"), new Color("#ff8a2b"), new Color("#ff5a1f")];
/** Spray off the tyres: powder snow. */
const DUST_COLORS = [new Color("#ffffff"), new Color("#eaf3ff"), new Color("#dbe9fb")];
/** Sparks: white-hot to orange. */
const SPARK_COLORS = [new Color("#fff3c4"), new Color("#ffd36a"), new Color("#ffa53a")];

/**
 * Pooled smoke, flame, dust and spark puffs: camera-facing soft discs in one instanced,
 * alpha-blended draw call. Smoke rises and spreads as it fades; flames are short and bright;
 * tyre dust drifts back and settles; sparks fly out and fall. Nothing allocates per frame.
 */
export class SmokeField {
  readonly mesh: Mesh;
  reducedMotion = false;
  private live = 0;
  private seed = 1;
  private readonly geometry: InstancedBufferGeometry;
  private readonly material: ShaderMaterial;
  private readonly aCenter: InstancedBufferAttribute;
  private readonly aColor: InstancedBufferAttribute;
  private readonly aGround: InstancedBufferAttribute;
  private readonly data: Float32Array;
  private readonly mix = new Color();

  constructor(readonly capacity: number) {
    this.geometry = new InstancedBufferGeometry();
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.aCenter = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.aColor = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.aGround = new InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("aCenter", this.aCenter);
    this.geometry.setAttribute("aColor", this.aColor);
    this.geometry.setAttribute("aGround", this.aGround);
    this.geometry.instanceCount = 0;
    this.material = new ShaderMaterial({ name: "smoke", vertexShader: SMOKE_VERTEX, fragmentShader: SMOKE_FRAGMENT, uniforms: { uLampGain: LAMP_GAIN }, transparent: true, depthWrite: false });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = "smoke";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.mesh.visible = false;
    this.data = new Float32Array(capacity * STRIDE);
  }

  get count(): number {
    return this.live;
  }

  /** Engine smoke at `at` (world m): `dark` 0 pale .. 1 black; it trails behind a car doing `speed` m/s along `yaw`. */
  puff(at: Vector3, dark: number, speed: number, yaw: number): void {
    const back = -Math.min(4, Math.abs(speed)) * 0.35 * Math.sign(speed);
    this.mix.copy(SMOKE_PALE).lerp(SMOKE_DARK, Math.max(0, Math.min(1, dark)));
    const size = 0.24 + this.random() * 0.1;
    this.add(at.x + this.jitter(0.15), at.y, at.z + this.jitter(0.15), Math.sin(yaw) * back + this.jitter(0.3), 1.2 + this.random() * 0.5, Math.cos(yaw) * back + this.jitter(0.3), 1.5 + this.random() * 0.8, size, size * 3.2 + dark * 0.3, this.mix, 0.62 + dark * 0.3, MOTION.rise);
  }

  /**
   * A burst's flame: `k` 0..1 spreads them round. The core ones (`core`) billow up out of the
   * car; the rest fly out low and fast and are gone in a blink.
   */
  flame(at: Vector3, k: number, core: boolean): void {
    const a = k * Math.PI * 2 + this.random() * 0.6;
    const color = FLAME_COLORS[Math.floor(this.random() * FLAME_COLORS.length)]!;
    if (core) {
      const r = this.random() * 0.7;
      this.add(at.x + Math.sin(a) * r, at.y + 0.6 + this.random() * 0.5, at.z + Math.cos(a) * r, this.jitter(0.6), 2.4 + this.random() * 1.6, this.jitter(0.6), 0.55 + this.random() * 0.35, 0.45, 1.05 + this.random() * 0.35, color, 1, MOTION.rise);
      return;
    }
    const out = 3 + this.random() * 2.5;
    this.add(at.x + Math.sin(a) * 0.7, at.y + 0.5 + this.random() * 0.4, at.z + Math.cos(a) * 0.7, Math.sin(a) * out, 1 + this.random() * 2, Math.cos(a) * out, 0.3 + this.random() * 0.2, 0.28, 0.55, color, 1, MOTION.rise);
  }

  /** Tyre dust at `at` (on the ground): it drifts back from a car doing `speed` m/s along `yaw`, and settles. `scale` grows it (the truck's big tyres). */
  dust(at: Vector3, speed: number, yaw: number, scale = 1): void {
    const back = -Math.sign(speed) * Math.min(6, Math.abs(speed)) * 0.25;
    const color = DUST_COLORS[Math.floor(this.random() * DUST_COLORS.length)]!;
    const size = (0.22 + this.random() * 0.12) * scale;
    this.add(at.x + this.jitter(0.12), at.y + 0.12 * scale, at.z + this.jitter(0.12), Math.sin(yaw) * back + this.jitter(0.5), 0.5 + this.random() * 0.5, Math.cos(yaw) * back + this.jitter(0.5), 0.7 + this.random() * 0.5, size, size * 3.4, color, 0.5, MOTION.settle, at.y);
  }

  /** A spark from two cars meeting at `at`: `k` 0..1 spreads them round; they fly out fast and fall. */
  spark(at: Vector3, k: number): void {
    const a = k * Math.PI * 2 + this.random() * 0.9;
    const out = 4 + this.random() * 5;
    const color = SPARK_COLORS[Math.floor(this.random() * SPARK_COLORS.length)]!;
    this.add(at.x, at.y, at.z, Math.sin(a) * out, 2 + this.random() * 4, Math.cos(a) * out, 0.25 + this.random() * 0.25, 0.12, 0.04, color, 1, MOTION.fall);
  }

  /** A puff of grit where something hit: `count` small dust clouds bursting out. */
  impact(at: Vector3, count: number): void {
    for (let k = 0; k < count; k += 1) {
      const a = (k / count) * Math.PI * 2 + this.random();
      const color = DUST_COLORS[Math.floor(this.random() * DUST_COLORS.length)]!;
      this.add(at.x, at.y - 0.3, at.z, Math.sin(a) * 2.2, 0.8 + this.random(), Math.cos(a) * 2.2, 0.5 + this.random() * 0.3, 0.25, 0.9, color, 0.7, MOTION.settle);
    }
  }

  /** A burst's dark cloud: rising slowly over the car, longer lived. */
  cloud(at: Vector3, k: number): void {
    const a = k * Math.PI * 2 + this.random() * 0.8;
    const out = 0.4 + this.random() * 0.8;
    this.mix.copy(SMOKE_DARK).lerp(SMOKE_PALE, this.random() * 0.3);
    this.add(at.x + Math.sin(a) * 0.6, at.y + 1.1 + this.random() * 0.8, at.z + Math.cos(a) * 0.6, Math.sin(a) * out, 1.5 + this.random() * 1.2, Math.cos(a) * out, 1.8 + this.random() * 1.2, 0.45, 1.3 + this.random() * 0.5, this.mix, 0.85, MOTION.rise);
  }

  /**
   * Any puff: at `at` with velocity (vx, vy, vz) m/s, living `life` s, growing from `from` to `to`
   * (m), its tint and alpha; it rises (smoke, steam, flame), settles (dust) or falls (sparks).
   */
  emit(at: Vector3, vx: number, vy: number, vz: number, life: number, from: number, to: number, tint: Color, alpha: number, motion: "rise" | "settle" | "fall" = "rise"): void {
    this.add(at.x, at.y, at.z, vx, vy, vz, life, from, to, tint, alpha, MOTION[motion], motion === "settle" ? at.y - 0.2 : NO_GROUND);
  }

  /** 0..1, for spreading puffs. */
  rand(): number {
    return this.random();
  }

  clear(): void {
    this.live = 0;
    this.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  update(dt: number): void {
    const d = this.data;
    const center = this.aCenter.array as Float32Array;
    const color = this.aColor.array as Float32Array;
    const ground = this.aGround.array as Float32Array;
    const drag = Math.exp(-1.6 * dt);
    let i = 0;
    while (i < this.live) {
      const o = i * STRIDE;
      const age = d[o + 6]! + dt;
      const life = d[o + 7]!;
      if (age >= life) {
        this.remove(i);
        continue;
      }
      d[o + 6] = age;
      const motion = d[o + 14]!;
      d[o + 3] = d[o + 3]! * drag;
      d[o + 5] = d[o + 5]! * drag;
      if (motion === MOTION.fall) {
        d[o + 4] = d[o + 4]! - 9.8 * dt;
      } else if (motion === MOTION.settle) {
        // Dust hangs, then sinks a little.
        d[o + 4] = d[o + 4]! * drag - 0.4 * dt;
      } else {
        // Smoke keeps rising gently as it slows.
        d[o + 4] = d[o + 4]! * drag + (1 - drag) * 0.8;
      }
      d[o] = d[o]! + d[o + 3]! * dt;
      d[o + 1] = d[o + 1]! + d[o + 4]! * dt;
      d[o + 2] = d[o + 2]! + d[o + 5]! * dt;
      const t = age / life;
      const grow = 1 - (1 - t) * (1 - t);
      const size = (d[o + 8]! + (d[o + 9]! - d[o + 8]!) * grow) * (this.reducedMotion ? 0.85 : 1);
      center[i * 4] = d[o]!;
      center[i * 4 + 1] = Math.max(d[o + 1]!, d[o + 15]! + size * REST);
      center[i * 4 + 2] = d[o + 2]!;
      center[i * 4 + 3] = size;
      ground[i] = d[o + 15]!;
      color[i * 4] = d[o + 10]!;
      color[i * 4 + 1] = d[o + 11]!;
      color[i * 4 + 2] = d[o + 12]!;
      const fadeIn = Math.min(1, t / 0.12);
      color[i * 4 + 3] = d[o + 13]! * fadeIn * (1 - t) * (1 - t * 0.4);
      i += 1;
    }
    this.geometry.instanceCount = this.live;
    this.mesh.visible = this.live > 0;
    this.aCenter.addUpdateRange(0, this.live * 4);
    this.aCenter.needsUpdate = true;
    this.aColor.addUpdateRange(0, this.live * 4);
    this.aColor.needsUpdate = true;
    this.aGround.addUpdateRange(0, this.live);
    this.aGround.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }

  private add(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, from: number, to: number, tint: Color, alpha: number, motion: number, ground = NO_GROUND): void {
    // Full: the oldest gives way.
    if (this.live >= this.capacity) this.remove(0);
    const o = this.live * STRIDE;
    const d = this.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = vx;
    d[o + 4] = vy;
    d[o + 5] = vz;
    d[o + 6] = 0;
    d[o + 7] = life;
    d[o + 8] = from;
    d[o + 9] = to;
    d[o + 10] = tint.r;
    d[o + 11] = tint.g;
    d[o + 12] = tint.b;
    d[o + 13] = alpha;
    d[o + 14] = motion;
    d[o + 15] = ground;
    this.live += 1;
  }

  private remove(i: number): void {
    const last = this.live - 1;
    if (i !== last) this.data.copyWithin(i * STRIDE, last * STRIDE, last * STRIDE + STRIDE);
    this.live = last;
  }

  /** A cheap repeatable random 0..1 (looks only). */
  private random(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  private jitter(amount: number): number {
    return (this.random() - 0.5) * 2 * amount;
  }
}
