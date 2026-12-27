"use client";
/**
 * What moves in the open world's air, in two instanced draws with nothing allocated per frame:
 *
 *   puffs   soft camera-facing puffs from one shader: cold air off the cracked ice and the Pump
 *           Station's vents' steam (white, quick), and the mist
 *           banks hanging round Signal Hill's flanks (big, faint, drifting; they thin out as the
 *           camera comes into them), so the hill stands up out of a layer of haze
 *   gulls   seabirds wheeling over the coast: each circles its flock's middle with a slow bob
 *           and flapping wings (all in the vertex shader)
 *
 * Without ambient motion (the low tier) the puffs and the gulls hold still.
 */
import { useFrame } from "@react-three/fiber";
import { useMemo } from "react";
import {
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
} from "three";
import type { Dressing } from "./dressing";
import type { OpenSettings } from "./settings";
import { useOwned } from "./use-owned";

const PUFF_VERTEX = /* glsl */ `
attribute vec3 aOrigin;
attribute vec4 aParams; // phase (0..1), life (s), size (m), rise (m over a life)
attribute vec4 aTint;   // rgb, opacity
attribute vec3 aDrift;  // wind x, z (m/s), growth
attribute vec2 aShape;  // stretch across and up (mist banks are wide and flat)
uniform float uTime;
varying vec2 vUv;
varying vec4 vTint;
varying float vShade;
varying float vMist;
#include <fog_pars_vertex>
void main() {
  float life = aParams.y;
  float t = fract(uTime / life + aParams.x);
  vec3 p = aOrigin + vec3(aDrift.x * t * life, aParams.w * t, aDrift.y * t * life);
  p.x += sin(t * 6.2831 + aParams.x * 40.0) * 0.25 * aParams.z;
  float size = aParams.z * mix(1.0 - aDrift.z, 1.0, sqrt(t));
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  mvPosition.xy += position.xy * size * aShape;
  gl_Position = projectionMatrix * mvPosition;
  vUv = uv;
  float fade = smoothstep(0.0, 0.18, t) * (1.0 - smoothstep(0.5, 1.0, t));
  fade = mix(fade, smoothstep(0.0, 0.25, t) * (1.0 - smoothstep(0.75, 1.0, t)), step(30.0, life));
  // Big puffs (mist) thin out as the camera comes into them.
  float near = smoothstep(aParams.z * 0.35, aParams.z * 0.9, -mvPosition.z);
  vTint = vec4(aTint.rgb, aTint.a * fade * near);
  vShade = 0.85 + 0.15 * position.y;
  vMist = step(30.0, life);
  #include <fog_vertex>
}`;

const PUFF_FRAGMENT = /* glsl */ `
varying vec2 vUv;
varying vec4 vTint;
varying float vShade;
varying float vMist;
#include <fog_pars_fragment>
void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q);
  float lobe = 0.5 + 0.5 * sin(atan(q.y, q.x) * 5.0 + vTint.r * 20.0);
  float a = (1.0 - smoothstep(0.25 + 0.15 * lobe, 1.0, r)) * vTint.a;
  // A mist bank thins toward its foot, so where it cuts into a slope there's no hard edge.
  a *= mix(1.0, smoothstep(-0.95, 0.15, q.y), vMist);
  if (a < 0.004) discard;
  gl_FragColor = vec4(vTint.rgb * vShade * 1.2, a);
  #include <fog_fragment>
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

interface Puff {
  x: number;
  y: number;
  z: number;
  phase: number;
  life: number;
  size: number;
  rise: number;
  color: string;
  opacity: number;
  windX: number;
  windZ: number;
  growth: number;
  /** Stretch across and up (1, 1 for a round puff). */
  sx?: number;
  sy?: number;
}

/** The puffs to draw: the low tier keeps half the mist banks (they're big, so they cost fill). */
function puffsOf(d: Dressing, low: boolean): Puff[] {
  const out: Puff[] = [];
  for (const p of d.plumes) {
    for (let k = 0; k < 6; k += 1) out.push({ x: p.x, y: p.y, z: p.z, phase: k / 6 + p.x * 0.013, life: 3.2, size: 1.1, rise: 4.5, color: "#f4f9ff", opacity: 0.45, windX: 0.35, windZ: -0.15, growth: 0.75 });
  }
  for (const m of low ? d.mist.filter((_, i) => i % 2 === 0) : d.mist) out.push({ x: m.x, y: m.y, z: m.z, phase: m.phase, life: 70, size: m.size, rise: 1.5, color: "#dfe9ff", opacity: 0.42, windX: 0.12, windZ: -0.05, growth: 0.15, sx: 2.2, sy: 0.6 });
  return out;
}

function puffMesh(puffs: readonly Puff[]): { mesh: Mesh; material: ShaderMaterial; geometry: InstancedBufferGeometry } {
  const quad = new PlaneGeometry(1, 1);
  const geometry = new InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute("position", quad.getAttribute("position"));
  geometry.setAttribute("uv", quad.getAttribute("uv"));
  const origin = new Float32Array(puffs.length * 3);
  const params = new Float32Array(puffs.length * 4);
  const tint = new Float32Array(puffs.length * 4);
  const drift = new Float32Array(puffs.length * 3);
  const shape = new Float32Array(puffs.length * 2);
  const c = new Color();
  puffs.forEach((p, i) => {
    origin.set([p.x, p.y, p.z], i * 3);
    params.set([p.phase % 1, p.life, p.size, p.rise], i * 4);
    c.set(p.color);
    tint.set([c.r, c.g, c.b, p.opacity], i * 4);
    drift.set([p.windX, p.windZ, p.growth], i * 3);
    shape.set([p.sx ?? 1, p.sy ?? 1], i * 2);
  });
  geometry.setAttribute("aOrigin", new InstancedBufferAttribute(origin, 3));
  geometry.setAttribute("aParams", new InstancedBufferAttribute(params, 4));
  geometry.setAttribute("aTint", new InstancedBufferAttribute(tint, 4));
  geometry.setAttribute("aDrift", new InstancedBufferAttribute(drift, 3));
  geometry.setAttribute("aShape", new InstancedBufferAttribute(shape, 2));
  geometry.instanceCount = puffs.length;
  const material = new ShaderMaterial({
    name: "open-air-puffs",
    vertexShader: PUFF_VERTEX,
    fragmentShader: PUFF_FRAGMENT,
    uniforms: UniformsUtils.merge([UniformsLib.fog, { uTime: { value: 0 } }]),
    transparent: true,
    depthWrite: false,
    fog: true,
    side: DoubleSide,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = "open-air-puffs";
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return { mesh, material, geometry };
}

/* ------------------------------------------------------------------ gulls */

/** aFlock: centre x, y, z, orbit radius; aFlight: angular speed (rad/s), phase, bob (m), flap rate. */
const GULL_VERTEX = /* glsl */ `
uniform float uTime;
attribute vec4 aFlock;
attribute vec4 aFlight;
vec3 owGull(vec3 p) {
  float a = aFlight.y + uTime * aFlight.x;
  // Wings (|x| > 0.12) flap about the body's axis.
  float flap = sin(uTime * aFlight.w + aFlight.y * 7.0);
  float span = max(0.0, abs(p.x) - 0.12);
  p.y += flap * span * 0.55;
  // Heading along the circle (its tangent), banking into the turn.
  float dir = sign(aFlight.x);
  float bank = -dir * 0.35;
  float cb = cos(bank), sb = sin(bank);
  p = vec3(p.x * cb - p.y * sb, p.x * sb + p.y * cb, p.z);
  // The nose (+z) along the circle's tangent.
  float sh = -dir * sin(a), ch = dir * cos(a);
  p = vec3(p.x * ch + p.z * sh, p.y, -p.x * sh + p.z * ch);
  vec3 centre = aFlock.xyz + vec3(cos(a) * aFlock.w, sin(uTime * 0.4 + aFlight.y * 3.0) * aFlight.z, sin(a) * aFlock.w);
  return centre + p;
}`;

function gullGeometry(): BufferGeometry {
  // A body (a thin diamond) and two swept wings, about 1.3 m across, nose to +z.
  const p: number[] = [];
  const col: number[] = [];
  const white = [0.92, 0.92, 0.9];
  const grey = [0.55, 0.57, 0.6];
  const dark = [0.18, 0.18, 0.2];
  const tri = (a: number[], b: number[], c: number[], ca: number[], cb: number[], cc: number[]) => {
    p.push(...a, ...b, ...c);
    col.push(...ca, ...cb, ...cc);
  };
  // Body.
  tri([0, 0, 0.42], [-0.09, 0, 0], [0, 0.07, -0.05], white, white, white);
  tri([0, 0, 0.42], [0, 0.07, -0.05], [0.09, 0, 0], white, white, white);
  tri([-0.09, 0, 0], [0, 0, -0.38], [0, 0.07, -0.05], white, white, white);
  tri([0.09, 0, 0], [0, 0.07, -0.05], [0, 0, -0.38], white, white, white);
  // Wings: inner then tip.
  for (const s of [-1, 1]) {
    tri([s * 0.08, 0.02, 0.12], [s * 0.38, 0.05, 0.06], [s * 0.08, 0.02, -0.1], white, grey, white);
    tri([s * 0.38, 0.05, 0.06], [s * 0.38, 0.05, -0.12], [s * 0.08, 0.02, -0.1], grey, grey, white);
    tri([s * 0.38, 0.05, 0.06], [s * 0.66, 0.02, -0.08], [s * 0.38, 0.05, -0.12], grey, dark, grey);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(p, 3));
  g.setAttribute("color", new Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

function gullMesh(flocks: Dressing["flocks"]): { mesh: InstancedMesh; material: MeshBasicMaterial; geometry: BufferGeometry; time: { value: number } } {
  const birds: { flock: number[]; flight: number[] }[] = [];
  flocks.forEach((f, fi) => {
    for (let k = 0; k < f.count; k += 1) {
      const h = Math.sin(fi * 12.9898 + k * 78.233) * 43758.5453;
      const r = h - Math.floor(h);
      const dir = (fi + k) % 3 === 0 ? -1 : 1;
      birds.push({
        flock: [f.x + (r - 0.5) * 8, f.y + r * 6, f.z + (0.5 - r) * 8, f.radius * (0.6 + 0.6 * r)],
        flight: [dir * (0.18 + 0.12 * r), k * 1.7 + fi, 1.5 + 2 * r, 5.5 + 3 * r],
      });
    }
  });
  const geometry = gullGeometry();
  const time = { value: 0 };
  const material = new MeshBasicMaterial({ name: "open-air-gulls", vertexColors: true, side: DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>\n${GULL_VERTEX}`).replace("#include <begin_vertex>", "vec3 transformed = owGull(position);");
  };
  material.customProgramCacheKey = () => "open-air-gulls-v1";
  const mesh = new InstancedMesh(geometry, material, Math.max(1, birds.length));
  mesh.name = "open-air-gulls";
  mesh.frustumCulled = false;
  const identity = new Matrix4();
  for (let i = 0; i < birds.length; i += 1) mesh.setMatrixAt(i, identity);
  mesh.count = birds.length;
  geometry.setAttribute("aFlock", new InstancedBufferAttribute(new Float32Array(birds.flatMap((b) => b.flock)), 4));
  geometry.setAttribute("aFlight", new InstancedBufferAttribute(new Float32Array(birds.flatMap((b) => b.flight)), 4));
  return { mesh, material, geometry, time };
}

export function OpenAir({ dressing, settings }: { dressing: Dressing; settings: OpenSettings }) {
  const low = settings.tier === "low";
  const air = useMemo(() => {
    const puffs = puffMesh(puffsOf(dressing, low));
    const gulls = gullMesh(dressing.flocks);
    return { puffs, gulls };
  }, [dressing, low]);
  useOwned(
    air,
    () => {},
    (a) => {
      a.puffs.geometry.dispose();
      a.puffs.material.dispose();
      a.gulls.geometry.dispose();
      a.gulls.material.dispose();
      a.gulls.mesh.dispose();
    },
  );
  useFrame((state) => {
    if (!settings.ambientMotion) return;
    const t = state.clock.elapsedTime;
    air.puffs.material.uniforms.uTime!.value = t;
    air.gulls.time.value = t;
  });
  return (
    <>
      <primitive object={air.puffs.mesh} />
      <primitive object={air.gulls.mesh} />
    </>
  );
}
