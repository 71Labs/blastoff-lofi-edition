/**
 * Pooled camera-facing particles in ONE draw call. State lives in typed arrays (no
 * per-frame allocation); live particles stay packed at the front so the GPU draws exactly
 * `live` instances. Premultiplied blending lets additive sparks (opaque = 0) and solid
 * confetti or smoke (opaque = 1) share one material.
 *
 * Emit by filling `spec` (a reusable scratch object) and calling emit().
 */
import { LAMP_GAIN } from "../scene/light";
import {
  AddEquation,
  Color,
  CustomBlending,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
} from "three";
import { ACTOR_DISPLAY } from "../actors/display";
import { particleAlpha } from "./vfx-logic";

export const SHAPE = { dot: 0, sparkle: 1, confetti: 2, puff: 3 } as const;
export type ParticleShape = (typeof SHAPE)[keyof typeof SHAPE];

export interface ParticleSpec {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Seconds before it appears (it waits in place, invisible). */
  delay: number;
  life: number;
  size0: number;
  size1: number;
  color: Color;
  alpha: number;
  /** Vertical acceleration (m/s², negative pulls down). */
  gravity: number;
  /** Velocity damping per second. */
  drag: number;
  /** Sprite rotation (radians); for orbiting particles, the starting orbit angle. */
  rotation: number;
  spin: number;
  shape: ParticleShape;
  /** 0 = additive glow, 1 = solid (confetti, smoke). */
  opaque: number;
  /** Orbit an actor (index into ACTOR_DISPLAY) instead of flying; -1 = free. */
  anchor: number;
  orbitRadius: number;
  orbitSpeed: number;
  /** Orbit height above the actor's feet, from orbitHeight0 to orbitHeight1 over life. */
  orbitHeight0: number;
  orbitHeight1: number;
}

const VERTEX = /* glsl */ `
  attribute vec3 aPos;
  attribute vec4 aColor;
  attribute vec4 aMisc;
  varying vec2 vUv;
  varying vec4 vColor;
  varying float vShape;
  varying float vOpaque;
  void main() {
    vec4 mv = modelViewMatrix * vec4(aPos, 1.0);
    float c = cos(aMisc.y);
    float s = sin(aMisc.y);
    vec2 corner = position.xy;
    mv.xy += vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y) * aMisc.x;
    gl_Position = projectionMatrix * mv;
    vUv = position.xy * 2.0;
    vColor = aColor;
    vShape = aMisc.z;
    vOpaque = aMisc.w;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform float uLampGain;
  varying vec2 vUv;
  varying vec4 vColor;
  varying float vShape;
  varying float vOpaque;
  void main() {
    vec2 p = vUv;
    float d = length(p);
    float a;
    if (vShape < 0.5) {
      a = 1.0 - smoothstep(0.0, 1.0, d);
      a *= a;
    } else if (vShape < 1.5) {
      float rays = max(0.0, 1.0 - abs(p.x) * 5.0) * max(0.0, 1.0 - abs(p.y))
        + max(0.0, 1.0 - abs(p.y) * 5.0) * max(0.0, 1.0 - abs(p.x));
      float core = 1.0 - smoothstep(0.0, 0.45, d);
      a = clamp(rays + core, 0.0, 1.0);
    } else if (vShape < 2.5) {
      a = step(abs(p.x), 0.9) * step(abs(p.y), 0.5);
    } else {
      a = 1.0 - smoothstep(0.3, 1.0, d);
    }
    a *= vColor.a;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor.rgb * a, a * vOpaque);
    #include <colorspace_fragment>
    gl_FragColor.rgb *= mix(uLampGain, 1.0, vOpaque);
  }
`;

export class ParticleField {
  readonly mesh: Mesh;
  readonly capacity: number;
  /** Fill this, then call emit(). Reset to defaults after every emit. */
  readonly spec: ParticleSpec = defaultSpec();
  private live = 0;
  private readonly geometry: InstancedBufferGeometry;
  private readonly material: ShaderMaterial;
  private readonly aPos: InstancedBufferAttribute;
  private readonly aColor: InstancedBufferAttribute;
  private readonly aMisc: InstancedBufferAttribute;
  // Simulation state, structure of arrays.
  private readonly px: Float32Array;
  private readonly py: Float32Array;
  private readonly pz: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly vz: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly s0: Float32Array;
  private readonly s1: Float32Array;
  private readonly cr: Float32Array;
  private readonly cg: Float32Array;
  private readonly cb: Float32Array;
  private readonly a0: Float32Array;
  private readonly grav: Float32Array;
  private readonly drag: Float32Array;
  private readonly rot: Float32Array;
  private readonly spin: Float32Array;
  private readonly shape: Float32Array;
  private readonly opaque: Float32Array;
  private readonly anchor: Int8Array;
  private readonly orbitR: Float32Array;
  private readonly orbitW: Float32Array;
  private readonly orbitH0: Float32Array;
  private readonly orbitH1: Float32Array;

  constructor(capacity: number) {
    this.capacity = Math.max(1, Math.floor(capacity));
    const n = this.capacity;
    this.geometry = new InstancedBufferGeometry();
    this.geometry.setAttribute(
      "position",
      new Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3),
    );
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.aPos = new InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage);
    this.aColor = new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage);
    this.aMisc = new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("aPos", this.aPos);
    this.geometry.setAttribute("aColor", this.aColor);
    this.geometry.setAttribute("aMisc", this.aMisc);
    this.geometry.instanceCount = 0;

    this.material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uLampGain: LAMP_GAIN },
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = "vfx-particles";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;

    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.pz = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.age = new Float32Array(n);
    this.life = new Float32Array(n);
    this.s0 = new Float32Array(n);
    this.s1 = new Float32Array(n);
    this.cr = new Float32Array(n);
    this.cg = new Float32Array(n);
    this.cb = new Float32Array(n);
    this.a0 = new Float32Array(n);
    this.grav = new Float32Array(n);
    this.drag = new Float32Array(n);
    this.rot = new Float32Array(n);
    this.spin = new Float32Array(n);
    this.shape = new Float32Array(n);
    this.opaque = new Float32Array(n);
    this.anchor = new Int8Array(n);
    this.orbitR = new Float32Array(n);
    this.orbitW = new Float32Array(n);
    this.orbitH0 = new Float32Array(n);
    this.orbitH1 = new Float32Array(n);
  }

  get free(): number {
    return this.capacity - this.live;
  }

  /** Adds a particle from `spec` (dropped when the pool is full), then resets `spec`. */
  emit(): boolean {
    const s = this.spec;
    const ok = this.live < this.capacity && s.life > 0;
    if (ok) {
      const i = this.live;
      this.live += 1;
      this.px[i] = s.x;
      this.py[i] = s.y;
      this.pz[i] = s.z;
      this.vx[i] = s.vx;
      this.vy[i] = s.vy;
      this.vz[i] = s.vz;
      this.age[i] = -Math.max(0, s.delay);
      this.life[i] = s.life;
      this.s0[i] = s.size0;
      this.s1[i] = s.size1;
      this.cr[i] = s.color.r;
      this.cg[i] = s.color.g;
      this.cb[i] = s.color.b;
      this.a0[i] = s.alpha;
      this.grav[i] = s.gravity;
      this.drag[i] = s.drag;
      this.rot[i] = s.rotation;
      this.spin[i] = s.spin;
      this.shape[i] = s.shape;
      this.opaque[i] = s.opaque;
      this.anchor[i] = s.anchor;
      this.orbitR[i] = s.orbitRadius;
      this.orbitW[i] = s.orbitSpeed;
      this.orbitH0[i] = s.orbitHeight0;
      this.orbitH1[i] = s.orbitHeight1;
    }
    resetSpec(s);
    return ok;
  }

  clear(): void {
    this.live = 0;
    this.geometry.instanceCount = 0;
  }

  update(dt: number): void {
    let i = 0;
    while (i < this.live) {
      const age = this.age[i]! + dt;
      this.age[i] = age;
      const life = this.life[i]!;
      if (age >= life) {
        this.kill(i);
        continue;
      }
      if (age < 0) {
        // Waiting for its delay: keep it invisible.
        this.write(i, 0, 0);
        i += 1;
        continue;
      }
      const t = age / life;
      const anchor = this.anchor[i]!;
      if (anchor >= 0) {
        // For orbiting particles `rotation` is the starting angle.
        const angle = this.rot[i]! + this.orbitW[i]! * age;
        const h = this.orbitH0[i]! + (this.orbitH1[i]! - this.orbitH0[i]!) * t * t;
        this.px[i] = ACTOR_DISPLAY.x[anchor]! + Math.cos(angle) * this.orbitR[i]!;
        this.py[i] = ACTOR_DISPLAY.y[anchor]! + h;
        this.pz[i] = ACTOR_DISPLAY.z[anchor]! + Math.sin(angle) * this.orbitR[i]!;
      } else {
        this.vy[i] = this.vy[i]! + this.grav[i]! * dt;
        const damping = Math.exp(-this.drag[i]! * dt);
        this.vx[i] = this.vx[i]! * damping;
        this.vy[i] = this.vy[i]! * damping;
        this.vz[i] = this.vz[i]! * damping;
        this.px[i] = this.px[i]! + this.vx[i]! * dt;
        this.py[i] = this.py[i]! + this.vy[i]! * dt;
        this.pz[i] = this.pz[i]! + this.vz[i]! * dt;
        this.rot[i] = this.rot[i]! + this.spin[i]! * dt;
      }
      const size = this.s0[i]! + (this.s1[i]! - this.s0[i]!) * t;
      this.write(i, size, this.a0[i]! * particleAlpha(t));
      i += 1;
    }
    this.geometry.instanceCount = this.live;
    this.mesh.visible = this.live > 0;
    this.flag(this.aPos, 3);
    this.flag(this.aColor, 4);
    this.flag(this.aMisc, 4);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }

  private write(i: number, size: number, alpha: number): void {
    const pos = this.aPos.array as Float32Array;
    const color = this.aColor.array as Float32Array;
    const misc = this.aMisc.array as Float32Array;
    pos[i * 3] = this.px[i]!;
    pos[i * 3 + 1] = this.py[i]!;
    pos[i * 3 + 2] = this.pz[i]!;
    color[i * 4] = this.cr[i]!;
    color[i * 4 + 1] = this.cg[i]!;
    color[i * 4 + 2] = this.cb[i]!;
    color[i * 4 + 3] = alpha;
    misc[i * 4] = size;
    misc[i * 4 + 1] = this.anchor[i]! >= 0 ? 0 : this.rot[i]!;
    misc[i * 4 + 2] = this.shape[i]!;
    misc[i * 4 + 3] = this.opaque[i]!;
  }

  /** Swap-remove: move the last live particle into slot i. */
  private kill(i: number): void {
    const last = this.live - 1;
    if (i !== last) this.copy(last, i);
    this.live = last;
  }

  private copy(from: number, to: number): void {
    this.px[to] = this.px[from]!;
    this.py[to] = this.py[from]!;
    this.pz[to] = this.pz[from]!;
    this.vx[to] = this.vx[from]!;
    this.vy[to] = this.vy[from]!;
    this.vz[to] = this.vz[from]!;
    this.age[to] = this.age[from]!;
    this.life[to] = this.life[from]!;
    this.s0[to] = this.s0[from]!;
    this.s1[to] = this.s1[from]!;
    this.cr[to] = this.cr[from]!;
    this.cg[to] = this.cg[from]!;
    this.cb[to] = this.cb[from]!;
    this.a0[to] = this.a0[from]!;
    this.grav[to] = this.grav[from]!;
    this.drag[to] = this.drag[from]!;
    this.rot[to] = this.rot[from]!;
    this.spin[to] = this.spin[from]!;
    this.shape[to] = this.shape[from]!;
    this.opaque[to] = this.opaque[from]!;
    this.anchor[to] = this.anchor[from]!;
    this.orbitR[to] = this.orbitR[from]!;
    this.orbitW[to] = this.orbitW[from]!;
    this.orbitH0[to] = this.orbitH0[from]!;
    this.orbitH1[to] = this.orbitH1[from]!;
  }

  private flag(attribute: InstancedBufferAttribute, width: number): void {
    attribute.clearUpdateRanges();
    if (this.live > 0) attribute.addUpdateRange(0, this.live * width);
    attribute.needsUpdate = true;
  }
}

function defaultSpec(): ParticleSpec {
  const spec = {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    delay: 0,
    life: 0.6,
    size0: 0.4,
    size1: 0.1,
    color: new Color(1, 1, 1),
    alpha: 1,
    gravity: 0,
    drag: 0,
    rotation: 0,
    spin: 0,
    shape: SHAPE.dot as ParticleShape,
    opaque: 0,
    anchor: -1,
    orbitRadius: 0,
    orbitSpeed: 0,
    orbitHeight0: 0,
    orbitHeight1: 0,
  };
  return spec;
}

function resetSpec(spec: ParticleSpec): void {
  spec.x = 0;
  spec.y = 0;
  spec.z = 0;
  spec.vx = 0;
  spec.vy = 0;
  spec.vz = 0;
  spec.delay = 0;
  spec.life = 0.6;
  spec.size0 = 0.4;
  spec.size1 = 0.1;
  spec.color.setRGB(1, 1, 1);
  spec.alpha = 1;
  spec.gravity = 0;
  spec.drag = 0;
  spec.rotation = 0;
  spec.spin = 0;
  spec.shape = SHAPE.dot;
  spec.opaque = 0;
  spec.anchor = -1;
  spec.orbitRadius = 0;
  spec.orbitSpeed = 0;
  spec.orbitHeight0 = 0;
  spec.orbitHeight1 = 0;
}
