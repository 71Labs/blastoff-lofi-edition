/**
 * Snow in the air and where it lands. Everything here is pooled and instanced, and nothing
 * allocates per frame.
 *
 * - SnowRounds: each shot's packed snowball, flown along the sim's own path from the gun's muzzle.
 * - PowderField: soft clouds of powder (a round's trail, the blast at a muzzle, a burst).
 * - ChunkField: lumps thrown off a burst; they fall, land and melt.
 * - SplatField: what sticks, on the ground, a wall or a yeti, until it melts.
 */
import {
  BufferAttribute,
  DynamicDrawUsage,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type BufferGeometry,
} from "three";

const FORWARD = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);
const GRAVITY = 9.8;
const m = new Matrix4();
const p = new Vector3();
const s = new Vector3();
const d = new Vector3();
const q = new Quaternion();
const spin = new Quaternion();

const hash = (n: number): number => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};
const between = (a: number, b: number): number => a + Math.random() * (b - a);

/** Packed snow: a ball pressed by hand. */
function lump(detail: number, rough: number, seed: number): BufferGeometry {
  const geometry = new IcosahedronGeometry(1, detail);
  const at = geometry.getAttribute("position");
  for (let i = 0; i < at.count; i += 1) {
    p.fromBufferAttribute(at, i);
    const k = 1 + rough * (Math.sin(p.x * 3.1 + seed) * Math.sin(p.y * 3.7 + seed * 2) + 0.6 * Math.sin(p.z * 6.3 + seed * 3) * Math.sin(p.x * 5.9));
    at.setXYZ(i, p.x * k, p.y * k, p.z * k);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function snowMaterial(name: string, glow: number): MeshStandardMaterial {
  return new MeshStandardMaterial({ name, color: "#f4f9ff", roughness: 0.82, metalness: 0, emissive: "#bcd9ff", emissiveIntensity: glow });
}

function pool(name: string, geometry: BufferGeometry, material: MeshStandardMaterial, capacity: number): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, capacity);
  mesh.name = name;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  return mesh;
}

function show(mesh: InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
  if (count > 0) mesh.instanceMatrix.needsUpdate = true;
}

/* ------------------------------------------------------------------ rounds */

export interface Round {
  id: number;
  who: number;
  gun: number;
  /** Ticks since it left. */
  age: number;
  /** Where it left the shooter's eye (m), how fast (m a tick), and where the muzzle was from there. */
  readonly from: Vector3;
  readonly velocity: Vector3;
  readonly muzzle: Vector3;
  readonly at: Vector3;
  readonly was: Vector3;
  radius: number;
  /** The tick it bursts, counted from when it left, and where. */
  ends: number;
  readonly end: Vector3;
}

/** The muzzle's own line joins the sim's over this many metres. */
const JOIN_METRES = 9;
/** A round nothing ever stopped is dropped after this many ticks. */
const ROUND_TICKS = 150;

export class SnowRounds {
  readonly mesh: InstancedMesh;
  readonly live: Round[] = [];
  private readonly spare: Round[] = [];
  private readonly geometry = lump(2, 0.13, 1);
  private readonly material = snowMaterial("royale-snow-round", 0.5);

  constructor(
    private readonly gravity: number,
    private readonly capacity = 128,
  ) {
    this.mesh = pool("royale-snow-rounds", this.geometry, this.material, capacity);
    this.mesh.castShadow = true;
  }

  fire(id: number, who: number, gun: number, radius: number, from: { x: number; y: number; z: number }, velocity: { x: number; y: number; z: number }, muzzle: Vector3 | null): void {
    if (this.live.length >= this.capacity) return;
    const round = this.spare.pop() ?? { id: 0, who: 0, gun: 0, age: 0, from: new Vector3(), velocity: new Vector3(), muzzle: new Vector3(), at: new Vector3(), was: new Vector3(), radius: 0, ends: 0, end: new Vector3() };
    round.id = id;
    round.who = who;
    round.gun = gun;
    round.age = 0;
    round.radius = radius;
    round.ends = Number.POSITIVE_INFINITY;
    round.from.copy(from as Vector3);
    round.velocity.copy(velocity as Vector3);
    if (muzzle) round.muzzle.copy(muzzle).sub(round.from);
    else round.muzzle.set(0, 0, 0);
    round.at.copy(round.from).add(round.muzzle);
    round.was.copy(round.at);
    this.live.push(round);
  }

  /** The sim says round `id` burst at `at`, `ticks` after it left. Returns it. */
  burst(id: number, ticks: number, at: { x: number; y: number; z: number }): Round | null {
    for (const round of this.live) {
      if (round.id !== id) continue;
      round.ends = Math.max(0.05, ticks);
      round.end.copy(at as Vector3);
      return round;
    }
    return null;
  }

  /** Flies them `ticks` on. `trail` is told each stretch flown, `landed` each one that got where it was going. */
  update(ticks: number, trail: (round: Round) => void, landed: (round: Round) => void): void {
    let count = 0;
    for (let i = this.live.length - 1; i >= 0; i -= 1) {
      const round = this.live[i]!;
      round.was.copy(round.at);
      round.age += ticks;
      const done = round.age >= round.ends;
      this.place(round, Math.min(round.age, round.ends), round.at);
      if (round.at.distanceToSquared(round.was) > 1e-6) trail(round);
      if (done) landed(round);
      if (done || round.age > ROUND_TICKS) {
        this.live.splice(i, 1);
        this.spare.push(round);
        continue;
      }
      d.subVectors(round.at, round.was);
      if (d.lengthSq() < 1e-8) d.copy(round.velocity);
      q.setFromUnitVectors(FORWARD, d.normalize()).multiply(spin.setFromAxisAngle(FORWARD, round.age * 1.7 + round.id));
      s.set(round.radius, round.radius, round.radius * 1.55);
      this.mesh.setMatrixAt(count, m.compose(round.at, q, s));
      count += 1;
    }
    show(this.mesh, count);
  }

  /** Where the sim has it `age` ticks out: a tick moves it, then it falls faster. */
  private place(round: Round, age: number, out: Vector3): void {
    const n = Math.floor(age);
    const drop = (k: number) => (this.gravity * k * (k - 1)) / 2;
    const fall = drop(n) + (drop(n + 1) - drop(n)) * (age - n);
    out.copy(round.from).addScaledVector(round.velocity, age);
    out.y -= fall;
    // It lands exactly where the sim says, coming in over its last tick.
    const last = age - (round.ends - 1);
    if (last > 0) out.lerp(round.end, Math.min(1, last));
    // It leaves the muzzle, not the eye.
    const flown = age * round.velocity.length();
    const join = Math.max(0, 1 - flown / JOIN_METRES) * (last > 0 ? Math.max(0, 1 - last) : 1);
    out.addScaledVector(round.muzzle, join);
  }

  clear(): void {
    this.spare.push(...this.live.splice(0));
    show(this.mesh, 0);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}

/* ------------------------------------------------------------------ powder */

const POWDER_VERTEX = /* glsl */ `
attribute vec4 place;
attribute vec4 look;
varying vec2 vAt;
varying vec2 vLook;
void main() {
  float c = cos(look.y), s = sin(look.y);
  vAt = position.xy * 2.0;
  vLook = vec2(look.x, look.z);
  vec4 view = viewMatrix * vec4(place.xyz, 1.0);
  view.xy += mat2(c, s, -s, c) * position.xy * place.w;
  gl_Position = projectionMatrix * view;
}`;
const POWDER_FRAGMENT = /* glsl */ `
varying vec2 vAt;
varying vec2 vLook;
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  float r = length(vAt);
  if (r > 1.0) discard;
  float n = noise(vAt * 2.6 + vLook.y) * 0.62 + noise(vAt * 6.1 + vLook.y * 1.7) * 0.38;
  float body = smoothstep(1.0, 0.1, r + (n - 0.5) * 0.75);
  float a = body * vLook.x;
  if (a < 0.004) discard;
  // Lit from above, blue where it's thick and turned away.
  vec3 colour = mix(vec3(0.66, 0.79, 0.95), vec3(1.0), smoothstep(-0.7, 0.5, vAt.y * 0.6 + n * 0.8));
  gl_FragColor = vec4(colour, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class PowderField {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material = new ShaderMaterial({ name: "royale-powder", vertexShader: POWDER_VERTEX, fragmentShader: POWDER_FRAGMENT, transparent: true, depthWrite: false });
  private readonly place: InstancedBufferAttribute;
  private readonly look: InstancedBufferAttribute;
  private readonly state: Float32Array;
  private live = 0;

  /** Per puff: x y z, vx vy vz, age, life, size, growth, alpha, roll, seed. */
  private static readonly STRIDE = 13;

  constructor(private readonly capacity = 640) {
    const quad = new PlaneGeometry(1, 1);
    this.geometry.index = quad.index;
    this.geometry.setAttribute("position", quad.getAttribute("position") as BufferAttribute);
    this.place = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.look = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("place", this.place);
    this.geometry.setAttribute("look", this.look);
    this.state = new Float32Array(capacity * PowderField.STRIDE);
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = "royale-powder";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.visible = false;
  }

  emit(at: Vector3, velocity: Vector3, size: number, growth: number, life: number, alpha: number): void {
    const i = this.live < this.capacity ? this.live++ : Math.floor(Math.random() * this.capacity);
    this.state.set([at.x, at.y, at.z, velocity.x, velocity.y, velocity.z, 0, life, size, growth, alpha, Math.random() * Math.PI * 2, Math.random() * 40], i * PowderField.STRIDE);
  }

  /** A cloud thrown out round `along`: `spread` 0 is a jet, 1 is every way. */
  burst(at: Vector3, along: Vector3, count: number, speed: number, spread: number, size: number, life: number, alpha: number): void {
    for (let k = 0; k < count; k += 1) {
      d.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2 * spread);
      d.addScaledVector(along, 1 - spread * 0.5).multiplyScalar(speed * between(0.25, 1));
      this.emit(at, d, size * between(0.6, 1.2), size * between(1.6, 3), life * between(0.65, 1.2), alpha * between(0.6, 1));
    }
  }

  update(dt: number): void {
    const { state } = this;
    const n = PowderField.STRIDE;
    const drag = Math.exp(-4.5 * dt);
    for (let i = 0; i < this.live; ) {
      const o = i * n;
      const age = state[o + 6]! + dt;
      if (age >= state[o + 7]!) {
        this.live -= 1;
        state.copyWithin(o, this.live * n, (this.live + 1) * n);
        continue;
      }
      state[o + 6] = age;
      const t = age / state[o + 7]!;
      for (let a = 0; a < 3; a += 1) {
        state[o + a] = state[o + a]! + state[o + 3 + a]! * dt;
        state[o + 3 + a] = state[o + 3 + a]! * drag;
      }
      // Powder hangs, then sinks.
      state[o + 4] = state[o + 4]! - 0.9 * dt;
      this.place.setXYZW(i, state[o]!, state[o + 1]!, state[o + 2]!, state[o + 8]! + state[o + 9]! * (1 - (1 - t) * (1 - t)));
      this.look.setXYZW(i, state[o + 10]! * Math.min(1, t * 12) * (1 - t) * (1 - t * 0.4), state[o + 11]! + t * 0.6, state[o + 12]!, 0);
      i += 1;
    }
    this.geometry.instanceCount = this.live;
    this.mesh.visible = this.live > 0;
    if (this.live > 0) this.place.needsUpdate = this.look.needsUpdate = true;
  }

  clear(): void {
    this.live = 0;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/* ------------------------------------------------------------------ chunks */

export class ChunkField {
  readonly mesh: InstancedMesh;
  private readonly geometry = lump(1, 0.3, 4);
  private readonly material = snowMaterial("royale-snow-chunk", 0.3);
  /** Per chunk: x y z, vx vy vz, size, life left, spin, landed. */
  private readonly state: Float32Array;
  private live = 0;
  private static readonly STRIDE = 10;

  constructor(private readonly capacity = 320) {
    this.mesh = pool("royale-snow-chunks", this.geometry, this.material, capacity);
    this.state = new Float32Array(capacity * ChunkField.STRIDE);
  }

  /** Lumps thrown off a surface that faces `normal`. */
  burst(at: Vector3, normal: Vector3, count: number, speed: number, size: number): void {
    for (let k = 0; k < count; k += 1) {
      const i = this.live < this.capacity ? this.live++ : Math.floor(Math.random() * this.capacity);
      d.set(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).multiplyScalar(1.7).add(normal).multiplyScalar(speed * between(0.3, 1));
      this.state.set([at.x + normal.x * 0.05, at.y + normal.y * 0.05, at.z + normal.z * 0.05, d.x, d.y, d.z, size * between(0.35, 1.1), between(0.8, 1.9), Math.random() * 9, 0], i * ChunkField.STRIDE);
    }
  }

  update(dt: number, floor: (x: number, z: number) => number): void {
    const { state } = this;
    const n = ChunkField.STRIDE;
    for (let i = 0; i < this.live; ) {
      const o = i * n;
      const left = state[o + 7]! - dt;
      if (left <= 0) {
        this.live -= 1;
        state.copyWithin(o, this.live * n, (this.live + 1) * n);
        continue;
      }
      state[o + 7] = left;
      if (state[o + 9] === 0) {
        state[o + 4] = state[o + 4]! - GRAVITY * dt;
        for (let a = 0; a < 3; a += 1) state[o + a] = state[o + a]! + state[o + 3 + a]! * dt;
        state[o + 8] = state[o + 8]! + dt * 7;
        const ground = floor(state[o]!, state[o + 2]!) + state[o + 6]! * 0.4;
        if (state[o + 1]! < ground) {
          state[o + 1] = ground;
          state[o + 9] = 1;
        }
      }
      q.setFromAxisAngle(d.set(hash(i), 0.4, hash(i + 9)).normalize(), state[o + 8]!);
      this.mesh.setMatrixAt(i, m.compose(p.set(state[o]!, state[o + 1]!, state[o + 2]!), q, s.setScalar(state[o + 6]! * Math.min(1, left * 2.5))));
      i += 1;
    }
    show(this.mesh, this.live);
  }

  clear(): void {
    this.live = 0;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}

/* ------------------------------------------------------------------ splats */

/** A burst snowball flat on a surface (z out of it): a lumpy mound with a ragged edge and loose bits. */
function splatGeometry(): BufferGeometry {
  const RINGS = 7;
  const SPOKES = 40;
  const at: number[] = [0, 0, 0.22];
  const index: number[] = [];
  const reach = (a: number) => 0.7 + 0.09 * Math.sin(a * 2 + 1) + 0.055 * Math.sin(a * 5 + 2.2) + 0.045 * Math.sin(a * 11 + 0.4) + 0.03 * Math.sin(a * 17 + 1.7);
  for (let r = 1; r <= RINGS; r += 1) {
    const t = r / RINGS;
    for (let k = 0; k < SPOKES; k += 1) {
      const a = (k / SPOKES) * Math.PI * 2;
      const radius = reach(a) * t;
      const lumps = 0.75 + 0.3 * Math.sin(a * 3 + t * 9) + 0.22 * Math.sin(a * 7 - t * 13);
      const height = 0.3 * Math.sqrt(1 - t * t) * lumps + (r === RINGS ? -0.02 : 0.02);
      at.push(Math.cos(a) * radius, Math.sin(a) * radius, height);
    }
  }
  const ring = (r: number, k: number) => 1 + (r - 1) * SPOKES + (k % SPOKES);
  for (let k = 0; k < SPOKES; k += 1) {
    index.push(0, ring(1, k), ring(1, k + 1));
    for (let r = 1; r < RINGS; r += 1) index.push(ring(r, k), ring(r + 1, k), ring(r + 1, k + 1), ring(r, k), ring(r + 1, k + 1), ring(r, k + 1));
  }
  // Drops flung clear of it.
  for (let k = 0; k < 9; k += 1) {
    const a = k * 2.4 + 0.3;
    const far = 0.88 + 0.3 * hash(k);
    const size = 0.03 + 0.05 * hash(k + 20);
    const base = at.length / 3;
    at.push(Math.cos(a) * far, Math.sin(a) * far, size * 0.8);
    for (let j = 0; j < 7; j += 1) at.push(Math.cos(a) * far + Math.cos((j / 7) * Math.PI * 2) * size, Math.sin(a) * far + Math.sin((j / 7) * Math.PI * 2) * size, -0.01);
    for (let j = 0; j < 7; j += 1) index.push(base, base + 1 + j, base + 1 + ((j + 1) % 7));
  }
  const geometry = new IcosahedronGeometry(1, 0);
  for (const name of Object.keys(geometry.attributes)) geometry.deleteAttribute(name);
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(at), 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

interface Splat {
  /** On the world, or stuck to a yeti (`who`) and carried with it: then `at` and `normal` are in its own space. */
  who: number;
  readonly at: Vector3;
  readonly normal: Vector3;
  size: number;
  age: number;
  life: number;
  roll: number;
}

/** Where a yeti is drawn and which way it faces; false once it's gone. */
export type Carrier = (who: number, out: { x: number; y: number; z: number; yaw: number }) => boolean;

const MELT_SECONDS = 1.4;

export class SplatField {
  readonly mesh: InstancedMesh;
  private readonly geometry = splatGeometry();
  private readonly material = snowMaterial("royale-snow-splat", 0.12);
  private readonly splats: Splat[] = [];
  private next = 0;
  private readonly body = { x: 0, y: 0, z: 0, yaw: 0 };

  constructor(private readonly capacity = 200) {
    this.mesh = pool("royale-snow-splats", this.geometry, this.material, capacity);
    this.mesh.receiveShadow = true;
  }

  add(at: Vector3, normal: Vector3, size: number, life: number, who = -1, carrier: Carrier | null = null): void {
    const splat = this.splats.length < this.capacity ? (this.splats[this.splats.length] = { who, at: new Vector3(), normal: new Vector3(), size, age: 0, life, roll: 0 }) : this.splats[this.next++ % this.capacity]!;
    splat.who = who;
    splat.size = size;
    splat.age = 0;
    splat.life = life;
    splat.roll = Math.random() * Math.PI * 2;
    splat.at.copy(at);
    splat.normal.copy(normal);
    if (who >= 0 && carrier?.(who, this.body)) {
      splat.at.sub(p.set(this.body.x, this.body.y, this.body.z)).applyAxisAngle(UP, -this.body.yaw);
      splat.normal.applyAxisAngle(UP, -this.body.yaw);
    }
  }

  update(dt: number, carrier: Carrier): void {
    for (let i = 0; i < this.splats.length; ) {
      const splat = this.splats[i]!;
      splat.age += dt;
      const gone = splat.age >= splat.life || (splat.who >= 0 && !carrier(splat.who, this.body));
      if (gone) {
        this.splats[i] = this.splats[this.splats.length - 1]!;
        this.splats.pop();
        continue;
      }
      p.copy(splat.at);
      d.copy(splat.normal);
      if (splat.who >= 0) {
        p.applyAxisAngle(UP, this.body.yaw);
        p.x += this.body.x;
        p.y += this.body.y;
        p.z += this.body.z;
        d.applyAxisAngle(UP, this.body.yaw);
      }
      // It spreads as it hits, then sinks as it melts.
      const spread = 1 - Math.exp(-splat.age * 26);
      const melt = Math.min(1, (splat.life - splat.age) / MELT_SECONDS);
      q.setFromUnitVectors(FORWARD, d).multiply(spin.setFromAxisAngle(FORWARD, splat.roll));
      s.set(splat.size * spread * (0.5 + 0.5 * melt), splat.size * spread * (0.5 + 0.5 * melt), splat.size * Math.max(0.02, melt) * (1.6 - 0.6 * spread));
      this.mesh.setMatrixAt(i, m.compose(p, q, s));
      i += 1;
    }
    show(this.mesh, this.splats.length);
  }

  clear(): void {
    this.splats.length = 0;
    show(this.mesh, 0);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}
