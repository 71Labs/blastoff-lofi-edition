/**
 * The deck's gameplay glows in one draw call: each team's deposit ring (a halo on the floor
 * and a low light fence in the team colour) and each fuel spawner (a mint halo, plus a beam
 * while a cell waits on it). One merged mesh with a tiny shader; the per-frame work is a
 * handful of uniform floats, which ArenaCoreProps sets from the rules in cues.ts.
 *
 * Every vertex names a "slot" (a uniform level) and carries its colour and shape alpha. The
 * output is premultiplied light: it adds its colour and only partly covers the floor, so a
 * glow tints what's under it instead of painting over it.
 *
 * No React; the caller disposes what `makeArenaGlow` returns.
 */
import { CustomBlending, DoubleSide, Float32BufferAttribute, BufferGeometry, Mesh, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial } from "three";
import { LAMP_GAIN } from "../scene/light";
import type { TeamId } from "@lofi/game-core";
import { TEAM_COLORS } from "../world/palette";
import { ARENA_ANCHORS } from "./anchors";
import { ARENA_COLORS } from "./config";
import { hexToLinear, worldSlabs } from "./kit";

/** Uniform slots: a halo and an upright part per deposit ring, then per spawner. */
export const GLOW_SLOT = {
  padHalo: (team: TeamId): number => team * 2,
  padFence: (team: TeamId): number => team * 2 + 1,
  spawnerHalo: (index: number): number => 4 + index * 2,
  spawnerBeam: (index: number): number => 5 + index * 2,
} as const;

export const GLOW_SHAPE = {
  /** Deposit ring: halo from just inside the pad's rim out to `haloOuter`; fence at `fenceRadius`. */
  padHaloInner: 1.42,
  padHaloPeak: 1.62,
  padHaloOuter: 2.55,
  padFenceRadius: 1.58,
  padFenceHeight: 0.85,
  /** Fuel spawner: halo, a bright core beam and a soft outer sleeve. */
  spawnerHaloInner: 0.95,
  spawnerHaloPeak: 1.15,
  spawnerHaloOuter: 2.05,
  beamRadius: 0.42,
  beamHeight: 3.6,
  sleeveRadius: 0.8,
  sleeveHeight: 2.2,
  /** Lift over the floor so the halos never z-fight it (they don't write depth). */
  lift: 0.035,
  segments: 48,
} as const;

interface GlowBuffers {
  positions: number[];
  tints: number[];
  slots: number[];
  /** 1 on upright parts (fences, beams), which fade out when the camera comes close. */
  uprights: number[];
  indices: number[];
}

type RGB = readonly [number, number, number];

function vertex(b: GlowBuffers, x: number, y: number, z: number, color: RGB, alpha: number, slot: number, upright = 0): number {
  b.positions.push(x, y, z);
  b.tints.push(color[0], color[1], color[2], alpha);
  b.slots.push(slot);
  b.uprights.push(upright);
  return b.positions.length / 3 - 1;
}

/**
 * Metres of walkable floor around (x, z) on the slab at height `y` (to its nearest side),
 * so a halo never spills past the edge into the air (the deck is only 3 m wide).
 */
function floorRoom(x: number, y: number, z: number): number {
  let room = Number.POSITIVE_INFINITY;
  for (const s of worldSlabs()) {
    if (Math.abs(s.top - y) > 0.05 || x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
    room = Math.min(room, x - s.minX, s.maxX - x, z - s.minZ, s.maxZ - z);
  }
  return room;
}

/** A flat ring on the floor from `radii[0]` outward, with `alphas` at each radius. */
function halo(b: GlowBuffers, cx: number, y: number, cz: number, radii: readonly number[], alphas: readonly number[], color: RGB, slot: number): void {
  const n = GLOW_SHAPE.segments;
  const rings: number[][] = radii.map((r, k) => {
    const row: number[] = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      row.push(vertex(b, cx + Math.cos(a) * r, y, cz + Math.sin(a) * r, color, alphas[k]!, slot));
    }
    return row;
  });
  for (let k = 0; k + 1 < rings.length; k++) {
    const inner = rings[k]!;
    const outer = rings[k + 1]!;
    for (let i = 0; i < n; i++) b.indices.push(inner[i]!, outer[i]!, outer[i + 1]!, inner[i]!, outer[i + 1]!, inner[i + 1]!);
  }
}

/** An open upright cylinder, `alpha` at its foot fading to nothing at its top. */
function column(b: GlowBuffers, cx: number, y: number, cz: number, radius: number, height: number, alpha: number, color: RGB, slot: number, segments = 24): void {
  const foot: number[] = [];
  const top: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const x = cx + Math.cos(a) * radius;
    const z = cz + Math.sin(a) * radius;
    foot.push(vertex(b, x, y, z, color, alpha, slot, 1));
    top.push(vertex(b, x, y + height, z, color, 0, slot, 1));
  }
  for (let i = 0; i < segments; i++) b.indices.push(foot[i]!, top[i]!, top[i + 1]!, foot[i]!, top[i + 1]!, foot[i + 1]!);
}

/** The merged glow geometry for the current anchors (pure buffers; also used by tests). */
export function glowBuffers(): GlowBuffers & { slotCount: number } {
  const b: GlowBuffers = { positions: [], tints: [], slots: [], uprights: [], indices: [] };
  const s = GLOW_SHAPE;
  // Radii for a halo that stays on its floor: squeezed toward its inner edge when the
  // floor runs out (the deck spawner).
  const fit = (x: number, y: number, z: number, inner: number, peak: number, outer: number): number[] => {
    const room = Math.max(inner + 0.2, floorRoom(x, y, z));
    const o = Math.min(outer, room);
    return [inner, Math.min(peak, inner + (o - inner) * 0.4), o];
  };
  for (const team of [0, 1] as const) {
    const pad = ARENA_ANCHORS.pads[team];
    const color = hexToLinear(TEAM_COLORS[team]);
    const floor = ARENA_ANCHORS.groundY;
    const radii = fit(pad.centre.x, floor, pad.centre.z, s.padHaloInner, s.padHaloPeak, s.padHaloOuter);
    halo(b, pad.centre.x, floor + s.lift, pad.centre.z, radii, [0.5, 0.78, 0], color, GLOW_SLOT.padHalo(team));
    column(b, pad.centre.x, floor + 0.02, pad.centre.z, s.padFenceRadius, s.padFenceHeight, 0.6, color, GLOW_SLOT.padFence(team), s.segments);
  }
  const mint = hexToLinear(ARENA_COLORS.fuelGlow);
  ARENA_ANCHORS.spawners.forEach((spawner, i) => {
    const floor = spawner.centre.y;
    const radii = fit(spawner.centre.x, floor, spawner.centre.z, s.spawnerHaloInner, s.spawnerHaloPeak, s.spawnerHaloOuter);
    halo(b, spawner.centre.x, floor + s.lift, spawner.centre.z, radii, [0.4, 0.6, 0], mint, GLOW_SLOT.spawnerHalo(i));
    column(b, spawner.centre.x, floor + 0.02, spawner.centre.z, s.beamRadius, s.beamHeight, 0.55, mint, GLOW_SLOT.spawnerBeam(i));
    column(b, spawner.centre.x, floor + 0.02, spawner.centre.z, s.sleeveRadius, s.sleeveHeight, 0.22, mint, GLOW_SLOT.spawnerBeam(i));
  });
  return { ...b, slotCount: 4 + ARENA_ANCHORS.spawners.length * 2 };
}

/**
 * Upright parts fade out between these camera distances (metres): a beam the third-person
 * camera stands beside stops veiling the view, while distant ones stay as markers.
 */
const NEAR_FADE = [4, 14] as const;

const VERTEX = /* glsl */ `
attribute vec4 tint;
attribute float slot;
attribute float upright;
uniform float levels[SLOT_COUNT];
varying vec4 vTint;
varying float vUpright;
void main() {
  vec4 world = modelMatrix * vec4( position, 1.0 );
  float near = smoothstep( ${NEAR_FADE[0].toFixed(1)}, ${NEAR_FADE[1].toFixed(1)}, distance( world.xyz, cameraPosition ) );
  vTint = vec4( tint.rgb, tint.a * levels[ int( slot + 0.5 ) ] * mix( 1.0, near, upright ) );
  vUpright = upright;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FRAGMENT = /* glsl */ `
uniform float uLampGain;
varying vec4 vTint;
varying float vUpright;
void main() {
  float a = clamp( vTint.a, 0.0, 1.0 );
  gl_FragColor = vec4( vTint.rgb * mix( 1.0, uLampGain, 0.4 ), 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // Premultiplied light: add the colour and cover part of what's behind it. Halos cover
  // most of the bright snow so the team colour (not the white under it) sets their hue;
  // beams and fences cover less and read as light against the sky.
  gl_FragColor = vec4( gl_FragColor.rgb * a, a * mix( 0.97, 0.78, vUpright ) );
}
`;

export interface ArenaGlow {
  mesh: Mesh;
  /** One level per slot (GLOW_SLOT); 0 hides that part. Write, then the next frame draws it. */
  levels: Float32Array;
  dispose(): void;
}

export function makeArenaGlow(): ArenaGlow {
  const data = glowBuffers();
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(data.positions, 3));
  geometry.setAttribute("tint", new Float32BufferAttribute(data.tints, 4));
  geometry.setAttribute("slot", new Float32BufferAttribute(data.slots, 1));
  geometry.setAttribute("upright", new Float32BufferAttribute(data.uprights, 1));
  geometry.setIndex(data.indices);
  geometry.computeBoundingSphere();
  const levels = new Float32Array(data.slotCount);
  const material = new ShaderMaterial({
    name: "arena-glow",
    defines: { SLOT_COUNT: data.slotCount },
    uniforms: { levels: { value: levels }, uLampGain: LAMP_GAIN },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = "arena-glow";
  // Transparent order: after the floor decals (-3) so a halo lights the paint under it, and
  // before the actors' team rings (-1) and the effects, so it never washes them out.
  mesh.renderOrder = -2;
  return {
    mesh,
    levels,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
