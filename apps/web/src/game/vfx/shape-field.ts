/**
 * Pooled additive shapes, one instanced draw call per field:
 * - "ring": flat rings on the ground that expand and fade (pulses, shockwaves, pops);
 * - "beam": open vertical cylinders that fade upward (respawn, deposit, ignition).
 */
import {
  Color,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
} from "three";
import { ringRadius, shapeAlpha } from "./vfx-logic";
import { glow } from "../scene/glow";

export type ShapeKind = "ring" | "beam";

export interface ShapeSpec {
  x: number;
  y: number;
  z: number;
  delay: number;
  life: number;
  /** Radius at birth and at death (rings expand; beams usually keep r0 = r1). */
  radius0: number;
  radius1: number;
  /** Ring band width, or beam height (metres). */
  thickness: number;
  height: number;
  /** Soft fill inside a ring (0..1). */
  glow: number;
  color: Color;
  alpha: number;
}

const RING_VERTEX = /* glsl */ `
  attribute vec3 aCenter;
  attribute vec4 aShape;
  attribute vec4 aColor;
  varying vec2 vP;
  varying vec4 vShape;
  varying vec4 vColor;
  void main() {
    vec3 world = aCenter + vec3(position.x * aShape.x, 0.0, -position.y * aShape.x);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
    vP = position.xy;
    vShape = aShape;
    vColor = aColor;
  }
`;

const RING_FRAGMENT = /* glsl */ `
  varying vec2 vP;
  varying vec4 vShape;
  varying vec4 vColor;
  void main() {
    float d = length(vP);
    if (d > 1.0) discard;
    float radius = max(vShape.x, 0.001);
    float inner = 1.0 - min(1.0, vShape.y / radius);
    float aa = 0.03;
    float band = smoothstep(inner - aa, inner + aa, d) * (1.0 - smoothstep(1.0 - aa, 1.0, d));
    float fill = vShape.z * (1.0 - d) * 0.5;
    float a = clamp(band + fill, 0.0, 1.0) * vColor.a;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor.rgb, a);
    #include <colorspace_fragment>
  }
`;

const BEAM_VERTEX = /* glsl */ `
  attribute vec3 aCenter;
  attribute vec4 aShape;
  attribute vec4 aColor;
  varying float vHeight;
  varying vec4 vColor;
  void main() {
    vec3 world = aCenter + vec3(position.x * aShape.x, position.y * aShape.w, position.z * aShape.x);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
    vHeight = position.y;
    vColor = aColor;
  }
`;

const BEAM_FRAGMENT = /* glsl */ `
  varying float vHeight;
  varying vec4 vColor;
  void main() {
    float a = pow(clamp(1.0 - vHeight, 0.0, 1.0), 1.6) * vColor.a;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor.rgb, a);
    #include <colorspace_fragment>
  }
`;

export class ShapeField {
  readonly mesh: Mesh;
  readonly capacity: number;
  readonly spec: ShapeSpec = defaultSpec();
  reducedMotion = false;
  private live = 0;
  private readonly geometry: InstancedBufferGeometry;
  private readonly material: ShaderMaterial;
  private readonly aCenter: InstancedBufferAttribute;
  private readonly aShape: InstancedBufferAttribute;
  private readonly aColor: InstancedBufferAttribute;
  /** Per shape: x y z delay life r0 r1 thickness height glow r g b alpha age. */
  private readonly data: Float32Array;

  constructor(
    readonly kind: ShapeKind,
    capacity: number,
  ) {
    this.capacity = Math.max(1, Math.floor(capacity));
    const n = this.capacity;
    const base =
      kind === "ring" ? new PlaneGeometry(2, 2) : new CylinderGeometry(1, 1, 1, 20, 1, true).translate(0, 0.5, 0);
    this.geometry = new InstancedBufferGeometry();
    this.geometry.index = base.index;
    this.geometry.setAttribute("position", base.getAttribute("position"));
    this.aCenter = new InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage);
    this.aShape = new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage);
    this.aColor = new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("aCenter", this.aCenter);
    this.geometry.setAttribute("aShape", this.aShape);
    this.geometry.setAttribute("aColor", this.aColor);
    this.geometry.instanceCount = 0;
    base.dispose();

    this.material = glow(new ShaderMaterial({
      vertexShader: kind === "ring" ? RING_VERTEX : BEAM_VERTEX,
      fragmentShader: kind === "ring" ? RING_FRAGMENT : BEAM_FRAGMENT,
      transparent: true,
      depthWrite: false,
            side: DoubleSide,
    }));
    if (kind === "ring") {
      this.material.polygonOffset = true;
      this.material.polygonOffsetFactor = -3;
      this.material.polygonOffsetUnits = -3;
    }
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = `vfx-${kind}s`;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = kind === "ring" ? 1 : 9;
    this.data = new Float32Array(n * STRIDE);
  }

  /** Adds a shape from `spec` (dropped when full), then resets `spec`. */
  emit(): boolean {
    const s = this.spec;
    const ok = this.live < this.capacity && s.life > 0;
    if (ok) {
      const o = this.live * STRIDE;
      const d = this.data;
      d[o] = s.x;
      d[o + 1] = s.y;
      d[o + 2] = s.z;
      d[o + 3] = s.delay;
      d[o + 4] = s.life;
      d[o + 5] = s.radius0;
      d[o + 6] = s.radius1;
      d[o + 7] = s.thickness;
      d[o + 8] = s.height;
      d[o + 9] = s.glow;
      d[o + 10] = s.color.r;
      d[o + 11] = s.color.g;
      d[o + 12] = s.color.b;
      d[o + 13] = s.alpha;
      d[o + 14] = -Math.max(0, s.delay);
      this.live += 1;
    }
    resetSpec(s);
    return ok;
  }

  clear(): void {
    this.live = 0;
    this.geometry.instanceCount = 0;
  }

  update(dt: number): void {
    const d = this.data;
    const center = this.aCenter.array as Float32Array;
    const shape = this.aShape.array as Float32Array;
    const color = this.aColor.array as Float32Array;
    let i = 0;
    while (i < this.live) {
      const o = i * STRIDE;
      const age = d[o + 14]! + dt;
      d[o + 14] = age;
      const life = d[o + 4]!;
      if (age >= life) {
        // Swap-remove.
        const last = (this.live - 1) * STRIDE;
        if (o !== last) d.copyWithin(o, last, last + STRIDE);
        this.live -= 1;
        continue;
      }
      const t = age / life;
      const alpha = age < 0 ? 0 : d[o + 13]! * shapeAlpha(t);
      const radius = this.kind === "ring" ? ringRadius(t, d[o + 5]!, d[o + 6]!, this.reducedMotion) : d[o + 5]! + (d[o + 6]! - d[o + 5]!) * Math.max(0, t);
      center[i * 3] = d[o]!;
      center[i * 3 + 1] = d[o + 1]!;
      center[i * 3 + 2] = d[o + 2]!;
      shape[i * 4] = radius;
      shape[i * 4 + 1] = d[o + 7]!;
      shape[i * 4 + 2] = d[o + 9]!;
      shape[i * 4 + 3] = d[o + 8]!;
      color[i * 4] = d[o + 10]!;
      color[i * 4 + 1] = d[o + 11]!;
      color[i * 4 + 2] = d[o + 12]!;
      color[i * 4 + 3] = alpha;
      i += 1;
    }
    this.geometry.instanceCount = this.live;
    this.mesh.visible = this.live > 0;
    flag(this.aCenter, this.live * 3);
    flag(this.aShape, this.live * 4);
    flag(this.aColor, this.live * 4);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

const STRIDE = 15;

function flag(attribute: InstancedBufferAttribute, count: number): void {
  attribute.clearUpdateRanges();
  if (count > 0) attribute.addUpdateRange(0, count);
  attribute.needsUpdate = true;
}

function defaultSpec(): ShapeSpec {
  return {
    x: 0,
    y: 0,
    z: 0,
    delay: 0,
    life: 0.5,
    radius0: 0.3,
    radius1: 1.5,
    thickness: 0.2,
    height: 3,
    glow: 0,
    color: new Color(1, 1, 1),
    alpha: 1,
  };
}

function resetSpec(spec: ShapeSpec): void {
  spec.x = 0;
  spec.y = 0;
  spec.z = 0;
  spec.delay = 0;
  spec.life = 0.5;
  spec.radius0 = 0.3;
  spec.radius1 = 1.5;
  spec.thickness = 0.2;
  spec.height = 3;
  spec.glow = 0;
  spec.color.setRGB(1, 1, 1);
  spec.alpha = 1;
}
