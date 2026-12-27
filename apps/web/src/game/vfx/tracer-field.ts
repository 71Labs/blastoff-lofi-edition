/**
 * Shot tracers for aimed pulses: pooled, camera-facing ribbons in one
 * instanced, additive draw call. Each runs from the shooter's chest to its target (or the
 * end of its range): a bright head races out along it, the line behind it glows brighter
 * toward the head with a white-hot core, then the whole line fades (vfx-logic.ts
 * tracerHead / tracerAlpha). Reduced motion: no travelling head, a fainter still line.
 *
 * Nothing allocates per frame.
 */
import {
  BufferAttribute,
  type Color,
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
} from "three";
import type { WorldVec3 } from "../contracts";
import { TRACER_TAIL, tracerAlpha, tracerHead } from "./vfx-logic";
import { glow } from "../scene/glow";

const VERTEX = /* glsl */ `
  attribute vec3 aFrom;
  attribute vec3 aTo;
  attribute vec4 aColor;
  attribute vec4 aShape;
  varying vec2 vUv;
  varying vec4 vColor;
  varying vec4 vShape;
  void main() {
    vec3 p = mix(aFrom, aTo, position.x);
    vec3 axis = aTo - aFrom;
    // Turn the ribbon to face the camera around its own axis.
    vec3 side = cross(axis, cameraPosition - p);
    float len = length(side);
    side = len > 1e-5 ? side / len : vec3(0.0, 1.0, 0.0);
    p += side * position.y * aShape.x;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    vUv = position.xy;
    vColor = aColor;
    vShape = aShape;
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying vec4 vColor;
  varying vec4 vShape;
  void main() {
    float head = vShape.y;
    if (vUv.x > head) discard;
    float tail = max(vShape.z, 1e-3);
    float ramp = clamp((vUv.x - (head - tail)) / tail, 0.0, 1.0);
    float across = 1.0 - abs(vUv.y);
    float core = smoothstep(0.55, 1.0, across);
    float a = (across * across * 0.75 + core * 0.5) * mix(0.3, 1.0, ramp) * vColor.a;
    if (a < 0.004) discard;
    gl_FragColor = vec4(mix(vColor.rgb, vec3(1.0), core * vShape.w), a);
    #include <colorspace_fragment>
  }
`;

/** Per tracer: from xyz, to xyz, life, age, width, core, r g b, alpha. */
const STRIDE = 14;

export class TracerField {
  readonly mesh: Mesh;
  readonly capacity: number;
  reducedMotion = false;
  private live = 0;
  private readonly geometry: InstancedBufferGeometry;
  private readonly material: ShaderMaterial;
  private readonly aFrom: InstancedBufferAttribute;
  private readonly aTo: InstancedBufferAttribute;
  private readonly aColor: InstancedBufferAttribute;
  private readonly aShape: InstancedBufferAttribute;
  private readonly data: Float32Array;

  constructor(capacity: number) {
    this.capacity = Math.max(1, Math.floor(capacity));
    const n = this.capacity;
    this.geometry = new InstancedBufferGeometry();
    // A quad: x runs along the line (0..1), y across it (-1..1).
    this.geometry.setAttribute("position", new BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.aFrom = new InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage);
    this.aTo = new InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage);
    this.aColor = new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage);
    this.aShape = new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("aFrom", this.aFrom);
    this.geometry.setAttribute("aTo", this.aTo);
    this.geometry.setAttribute("aColor", this.aColor);
    this.geometry.setAttribute("aShape", this.aShape);
    this.geometry.instanceCount = 0;
    this.material = glow(new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
            side: DoubleSide,
    }));
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = "vfx-tracers";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    this.mesh.visible = false;
    this.data = new Float32Array(n * STRIDE);
  }

  /** Adds a tracer (when the pool is full, the one in the first slot gives way). */
  emit(from: WorldVec3, to: WorldVec3, color: Color, life: number, width: number, alpha: number, core: number): void {
    if (!(life > 0)) return;
    if (this.live >= this.capacity) this.remove(0);
    const o = this.live * STRIDE;
    const d = this.data;
    d[o] = from.x;
    d[o + 1] = from.y;
    d[o + 2] = from.z;
    d[o + 3] = to.x;
    d[o + 4] = to.y;
    d[o + 5] = to.z;
    d[o + 6] = life;
    d[o + 7] = 0;
    d[o + 8] = width;
    d[o + 9] = core;
    d[o + 10] = color.r;
    d[o + 11] = color.g;
    d[o + 12] = color.b;
    d[o + 13] = alpha;
    this.live += 1;
  }

  clear(): void {
    this.live = 0;
    this.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  update(dt: number): void {
    const d = this.data;
    const from = this.aFrom.array as Float32Array;
    const to = this.aTo.array as Float32Array;
    const color = this.aColor.array as Float32Array;
    const shape = this.aShape.array as Float32Array;
    let i = 0;
    while (i < this.live) {
      const o = i * STRIDE;
      const age = d[o + 7]! + dt;
      d[o + 7] = age;
      const life = d[o + 6]!;
      if (age >= life) {
        this.remove(i);
        continue;
      }
      const t = age / life;
      for (let k = 0; k < 3; k += 1) {
        from[i * 3 + k] = d[o + k]!;
        to[i * 3 + k] = d[o + 3 + k]!;
      }
      // Reduced motion: thinner too.
      shape[i * 4] = d[o + 8]! * (this.reducedMotion ? 0.7 : 1);
      shape[i * 4 + 1] = tracerHead(t, this.reducedMotion);
      shape[i * 4 + 2] = TRACER_TAIL;
      shape[i * 4 + 3] = d[o + 9]!;
      color[i * 4] = d[o + 10]!;
      color[i * 4 + 1] = d[o + 11]!;
      color[i * 4 + 2] = d[o + 12]!;
      color[i * 4 + 3] = d[o + 13]! * tracerAlpha(t, this.reducedMotion);
      i += 1;
    }
    this.geometry.instanceCount = this.live;
    this.mesh.visible = this.live > 0;
    flag(this.aFrom, this.live * 3);
    flag(this.aTo, this.live * 3);
    flag(this.aColor, this.live * 4);
    flag(this.aShape, this.live * 4);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }

  /** Swap-remove tracer `i`. */
  private remove(i: number): void {
    const o = i * STRIDE;
    const last = (this.live - 1) * STRIDE;
    if (o !== last) this.data.copyWithin(o, last, last + STRIDE);
    this.live -= 1;
  }
}

function flag(attribute: InstancedBufferAttribute, count: number): void {
  attribute.clearUpdateRanges();
  if (count > 0) attribute.addUpdateRange(0, count);
  attribute.needsUpdate = true;
}
