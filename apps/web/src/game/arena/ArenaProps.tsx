"use client";

/**
 * The arena's props. Rockets, pads and spawners are downloaded: a draw call each for the rockets, one
 * for all the pads and one for the spawners. Everything else is built in code (props-art.ts) and
 * stands in one mesh.
 *
 * - Core (every tier): rockets, launch plinths and deposit pads tinted per team, fuel spawners,
 *   lanterns and team flags. These react to the match: pads and rockets charge up with the team's
 *   score and flash on deposits, spawners flare when a cell appears, a lantern flashes when a
 *   knocked-down agent lands beside it, and the winner's rocket launches during the outro. One
 *   extra mesh (glow.ts) lights the gameplay spots: each deposit ring glows in its team colour and
 *   pulses faster as its carrier with fuel comes home, and each spawner shows a mint beam while a
 *   cell waits (only a dim halo while it respawns). Pulses run on medium and up; low and reduced
 *   motion hold steady glows (cues.ts).
 * - Decor ("full" density only): crates, ice, the campfire, snow walls, cairns, on non-walkable slots.
 *
 * Per-frame work changes a few uniforms and one group transform per rocket; no React state.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import {
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
  type MeshLambertMaterial,
  type MeshStandardMaterial,
  type Object3D,
  type Texture,
} from "three";
import type { NodeId, TeamId } from "@lofi/game-core";
import { useModel } from "../actors/use-model";
import type { BattleEvent } from "../contracts";
import { useBattleEvents, useRenderFrameRef } from "../session";
import { TEAM_COLORS } from "../world/palette";
import { ARENA_ANCHORS, setRocketLift, type RocketAnchor } from "./anchors";
import { LOADED_MODELS, modelUrl, standStill, type ArenaSettings, type BuiltModelId, type EnvModelId, type LoadedModelId } from "./config";
import {
  advancePhase,
  carrierProximity,
  depositGlow,
  depositPulseHz,
  nearestCarrierDistance,
  pulseWave,
  spawnerGlow,
  type GlowLevels,
} from "./cues";
import { GLOW_SLOT, makeArenaGlow, type ArenaGlow } from "./glow";
import { convertPropMaterial, patchInstanceLights, patchMaskedEmissive } from "./materials";
import { breathe, emptyLaunchPose, flare, padGlow, rocketGlow, rocketLaunchPose, scoreCharge } from "./motion";
import { ARENA_PLACEMENTS, type PropPlacement } from "./placements";
import { makePropMaterial, standingProps } from "./props-art";
import { castMoving, castStill } from "./still-shadows";

/** Same array identity everywhere: useLoader caches by the whole URL list. */
export const ARENA_MODEL_URLS: string[] = LOADED_MODELS.map(modelUrl);

/* ----------------------------------------------------------------- sources */

interface SourceMesh {
  geometry: BufferGeometry;
  material: Material;
  /** The mesh's transform inside the GLB (dequantisation scale and origin offset). */
  matrix: Matrix4;
}

type Sources = Partial<Record<LoadedModelId, SourceMesh>>;

function sourceMesh(scene: Object3D): SourceMesh | null {
  scene.updateMatrixWorld(true);
  const meshes: Mesh[] = [];
  scene.traverse((object) => {
    if ((object as Mesh).isMesh) meshes.push(object as Mesh);
  });
  const mesh = meshes[0];
  if (!mesh) return null;
  const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  if (!material) return null;
  return { geometry: mesh.geometry, material, matrix: mesh.matrixWorld.clone() };
}

function useSources(): Sources {
  const gltfs = useModel(ARENA_MODEL_URLS);
  return useMemo(() => {
    const out: Sources = {};
    LOADED_MODELS.forEach((id, i) => {
      const gltf = gltfs[i];
      const source = gltf ? sourceMesh(gltf.scene) : null;
      if (source) out[id] = source;
    });
    return out;
  }, [gltfs]);
}

/* ----------------------------------------------------------------- batches */

type PropMaterialType = MeshLambertMaterial | MeshStandardMaterial;

interface Batch {
  key: string;
  mesh: InstancedMesh;
  material: PropMaterialType;
  created: Texture[];
}

const UP = new Vector3(0, 1, 0);
const IDENTITY = new Matrix4();
const LOADED: ReadonlySet<EnvModelId> = new Set(LOADED_MODELS);

function placementMatrix(p: PropPlacement, base: Matrix4, includeTransform: boolean): Matrix4 {
  const m = new Matrix4();
  const scale = new Vector3(p.scale[0], p.scale[1], p.scale[2]);
  if (includeTransform) {
    m.compose(new Vector3(p.position.x, p.position.y, p.position.z), new Quaternion().setFromAxisAngle(UP, p.yaw), scale);
  } else {
    m.makeScale(scale.x, scale.y, scale.z);
  }
  return m.multiply(base);
}

function makeBatch(key: string, source: SourceMesh, placements: readonly PropPlacement[], settings: ArenaSettings, includeTransform = true): Batch {
  const { material, created } = convertPropMaterial(source.material, settings);
  const mesh = new InstancedMesh(source.geometry, material, placements.length);
  mesh.name = key;
  placements.forEach((p, i) => mesh.setMatrixAt(i, placementMatrix(p, source.matrix, includeTransform)));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.castShadow = settings.shadows;
  mesh.receiveShadow = settings.shadows;
  standStill(mesh);
  return { key, mesh, material, created };
}

function disposeBatches(batches: readonly Batch[]): void {
  for (const b of batches) {
    b.mesh.dispose();
    b.material.dispose();
    for (const t of b.created) t.dispose();
  }
}

/* -------------------------------------------------------------- core props */

interface RocketRig {
  team: TeamId;
  group: Group;
  batch: Batch;
  anchor: RocketAnchor;
}

interface CoreSet {
  all: Batch[];
  mounts: Object3D[];
  rockets: RocketRig[];
  /** Each pad's and plinth's light: its team's tint, as bright as the team is charged. */
  pads: { team: TeamId; light: Color }[];
  /** `slot`: the spawner's index in ARENA_ANCHORS.spawners (its glow slots). */
  spawners: { node: NodeId; light: Color; slot: number }[];
  /** `light`: its place in `lights`. */
  beacons: { node: NodeId; light: number }[];
  /** How bright each lantern and the campfire burn; the first is what never changes. */
  lights: Float32Array;
  /** The campfire's place in `lights`, or -1. */
  fire: number;
  /** What the spawners' own paint glows with. */
  spawnerTint: Color;
  /** Deposit ring and spawner glows (one draw call); slot order follows ARENA_ANCHORS.spawners. */
  glow: ArenaGlow;
  dispose(): void;
}

const TINTS = [new Color(TEAM_COLORS[0]), new Color(TEAM_COLORS[1])] as const;
/** What glows and never changes: the flags' trim, a crate's lamp. */
const STEADY_LIGHT = 0.8;

function buildCore(sources: Sources, settings: ArenaSettings): CoreSet {
  const core = ARENA_PLACEMENTS.filter((p) => p.tier === "core");
  const all: Batch[] = [];
  const glow = makeArenaGlow();
  const mounts: Object3D[] = [standStill(glow.mesh)];
  const rockets: RocketRig[] = [];

  for (const team of [0, 1] as const) {
    // Rocket: instance holds only its scale; the group carries position, yaw and launch motion.
    const rocket = core.find((p) => p.role === "rocket" && p.team === team);
    const source = rocket ? sources[rocket.model as LoadedModelId] : undefined;
    if (!rocket || !source) continue;
    const batch = makeBatch(`rocket-${team}`, source, [rocket], settings, false);
    batch.material.emissive.copy(TINTS[team]);
    batch.material.emissiveIntensity = rocketGlow(0, 0);
    const group = new Group();
    group.name = `rocket-rig-${team}`;
    group.position.set(rocket.position.x, rocket.position.y, rocket.position.z);
    group.rotation.y = rocket.yaw;
    group.add(batch.mesh);
    all.push(batch);
    mounts.push(group);
    rockets.push({ team, group, batch, anchor: ARENA_ANCHORS.rockets[team] });
  }

  // Deposit pads and launch plinths share a material; each has its team's light.
  const padSpots = core.filter((p) => (p.role === "deposit-pad" || p.role === "launch-pad") && p.team !== null);
  const pads = padSpots.map((p) => ({ team: p.team!, light: new Color() }));
  if (sources.pad_deposit && pads.length > 0) {
    const batch = makeBatch("pads", sources.pad_deposit, padSpots, settings);
    patchMaskedEmissive(batch.material);
    patchInstanceLights(batch.material, pads.map((p) => p.light));
    all.push(batch);
    mounts.push(batch.mesh);
  }

  const spawnerSpots = core.filter((p) => p.role === "spawner" && p.node !== null);
  const spawners = spawnerSpots.map((p) => ({ node: p.node!, light: new Color(), slot: ARENA_ANCHORS.spawners.findIndex((a) => a.node === p.node) }));
  const spawnerTint = new Color();
  if (sources.fuel_spawner && spawners.length > 0) {
    const batch = makeBatch("spawners", sources.fuel_spawner, spawnerSpots, settings);
    spawnerTint.copy(batch.material.emissive);
    patchInstanceLights(batch.material, spawners.map((s) => s.light));
    all.push(batch);
    mounts.push(batch.mesh);
  }

  // Everything built in code stands in one mesh. Lanterns and the fire burn with a light of their own.
  const lights: number[] = [STEADY_LIGHT];
  const beacons: CoreSet["beacons"] = [];
  let fire = -1;
  const standing = ARENA_PLACEMENTS.filter((p) => !LOADED.has(p.model) && (p.tier === "core" || settings.decor === "full")).map((p) => {
    let light = 0;
    if (p.role === "beacon" && p.node !== null) {
      light = lights.push(0.55) - 1;
      beacons.push({ node: p.node, light });
    } else if (p.model === "console") {
      if (fire < 0) fire = lights.push(STEADY_LIGHT) - 1;
      light = fire;
    }
    return { id: p.model as BuiltModelId, matrix: placementMatrix(p, IDENTITY, true), light };
  });
  const levels = Float32Array.from(lights);
  const geometry = standingProps(standing);
  const material = makePropMaterial(levels);
  if (geometry) {
    const mesh = new Mesh(geometry, material);
    mesh.name = "props";
    mesh.castShadow = mesh.receiveShadow = settings.shadows;
    mounts.push(standStill(mesh));
  }

  const dispose = () => {
    disposeBatches(all);
    glow.dispose();
    geometry?.dispose();
    material.dispose();
  };
  return { all, mounts, rockets, pads, spawners, beacons, lights: levels, fire, spawnerTint, glow, dispose };
}

/** Flare bookkeeping. Events mark flares pending; the next frame stamps them with the loop clock. */
interface FxState {
  pendingDeposit: [boolean, boolean];
  depositStart: [number, number];
  pendingSpawn: Set<NodeId>;
  spawnStart: Map<NodeId, number>;
  pendingKnock: Set<NodeId>;
  knockStart: Map<NodeId, number>;
  launchTeam: TeamId | null;
  launchStart: number;
  lastTime: number;
  /** Each deposit ring's pulse phase (0..1), advanced at a rate set by its nearest carrier. */
  padPhase: [number, number];
  /** Scratch for the glow rules (no allocation per frame). */
  levels: GlowLevels;
}

function createFx(): FxState {
  return {
    pendingDeposit: [false, false],
    depositStart: [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY],
    pendingSpawn: new Set(),
    spawnStart: new Map(),
    pendingKnock: new Set(),
    knockStart: new Map(),
    launchTeam: null,
    launchStart: 0,
    lastTime: 0,
    padPhase: [0, 0.5],
    levels: { halo: 0, column: 0 },
  };
}

function resetFx(fx: FxState): void {
  fx.depositStart[0] = Number.NEGATIVE_INFINITY;
  fx.depositStart[1] = Number.NEGATIVE_INFINITY;
  fx.spawnStart.clear();
  fx.knockStart.clear();
  fx.launchTeam = null;
}

const DEPOSIT_FLARE_SECONDS = 0.7;
const SPAWN_FLARE_SECONDS = 1.1;
const KNOCK_FLARE_SECONDS = 2.9;

export function ArenaProps({ settings, reducedMotion }: { settings: ArenaSettings; reducedMotion: boolean }) {
  const sources = useSources();
  const core = useMemo(() => buildCore(sources, settings), [sources, settings]);
  useEffect(() => () => core.dispose(), [core]);
  useLayoutEffect(() => {
    if (!settings.shadows) return;
    const casters: Object3D[] = [];
    for (const mount of core.mounts) mount.traverse((o) => o.castShadow && casters.push(o));
    return castStill(casters);
  }, [core, settings.shadows]);

  const frameRef = useRenderFrameRef();
  const [fx] = useState(createFx);
  const [pose] = useState(emptyLaunchPose);

  useBattleEvents((event: BattleEvent) => {
    const state = fx;
    if (event.kind === "deposit") state.pendingDeposit[event.team] = true;
    else if (event.kind === "spawn") state.pendingSpawn.add(event.node);
    else if (event.kind === "knockdown") state.pendingKnock.add(event.to);
  });

  useFrame(() => {
    const state = fx;
    const frame = frameRef.current;
    const t = frame.time;
    // A new battle restarts the loop clock: forget the old flares and launch.
    if (t + 0.5 < state.lastTime) resetFx(state);
    // Loop seconds since the last frame (0 while paused), for the pulse phases.
    const dt = Math.min(0.1, Math.max(0, t - state.lastTime));
    state.lastTime = t;

    for (const team of [0, 1] as const) {
      if (state.pendingDeposit[team]) {
        state.depositStart[team] = t;
        state.pendingDeposit[team] = false;
      }
    }
    for (const node of state.pendingSpawn) state.spawnStart.set(node, t);
    state.pendingSpawn.clear();
    for (const node of state.pendingKnock) state.knockStart.set(node, t);
    state.pendingKnock.clear();

    // The winner's rocket launches when the sim finishes with a winner (the `launch` event
    // arrives in the same tick; deriving it from the frame also covers a late mount).
    const winner: TeamId | null = frame.outcome === "team0" ? 0 : frame.outcome === "team1" ? 1 : null;
    if (frame.status === "intro" || frame.status === "live") state.launchTeam = null;
    else if (winner !== null && state.launchTeam === null) {
      state.launchTeam = winner;
      state.launchStart = t;
    }

    // Animated glows on medium and up; low and reduced motion hold steady glows instead.
    const ambient = settings.ambientMotion && !reducedMotion;
    const levels = core.glow.levels;
    const glow = state.levels;
    for (const rig of core.rockets) {
      const team = rig.team;
      const launching = state.launchTeam === team;
      const seconds = launching ? t - state.launchStart : -1;
      const p = rocketLaunchPose(seconds, reducedMotion, pose);
      const charge = scoreCharge(frame.deposited[team], frame.fuelToWin);
      setRocketLift(team, p.lift);
      rig.group.position.set(rig.anchor.base.x + p.shakeX, rig.anchor.base.y + p.lift, rig.anchor.base.z + p.shakeZ);
      rig.group.rotation.y = rig.anchor.yaw + p.wobble;
      castMoving(rig.batch.mesh, launching);
      rig.batch.material.emissiveIntensity = rocketGlow(charge, p.engine);

      // The deposit ring pulses faster as this team's nearest carrier with fuel comes home.
      const pad = ARENA_ANCHORS.pads[team];
      const distance = nearestCarrierDistance(frame.actors, team, pad.centre.x, pad.centre.z);
      state.padPhase[team] = advancePhase(state.padPhase[team], dt, depositPulseHz(distance));
      const wave = pulseWave(state.padPhase[team]);
      const kick = flare(t - state.depositStart[team], DEPOSIT_FLARE_SECONDS);
      depositGlow(carrierProximity(distance), wave, ambient, glow);
      levels[GLOW_SLOT.padHalo(team)] = glow.halo + 1.2 * kick + 0.6 * p.engine;
      levels[GLOW_SLOT.padFence(team)] = glow.column + 1.2 * kick + 0.6 * p.engine;
      const bright = padGlow(charge, kick, p.engine) * (ambient ? 0.85 + 0.3 * wave : 1);
      for (const pads of core.pads) if (pads.team === team) pads.light.copy(TINTS[team]).multiplyScalar(bright);
    }

    const spawnWave = breathe(t, 2.4);
    for (const { node, light, slot } of core.spawners) {
      let armed = false;
      for (let i = 0; i < frame.fuel.length; i++) {
        if (frame.fuel[i]!.node === node) {
          armed = true;
          break;
        }
      }
      const pulse = ambient ? 0.18 * spawnWave : 0;
      const kick = flare(t - (state.spawnStart.get(node) ?? Number.NEGATIVE_INFINITY), SPAWN_FLARE_SECONDS);
      // Bright with a cell waiting on it, clearly dimmer while it respawns.
      light.copy(core.spawnerTint).multiplyScalar((armed ? 1.5 : 0.45) + pulse + 2.4 * kick);
      if (slot < 0) continue;
      spawnerGlow(armed, spawnWave, kick, ambient, glow);
      levels[GLOW_SLOT.spawnerHalo(slot)] = glow.halo;
      levels[GLOW_SLOT.spawnerBeam(slot)] = glow.column;
    }

    for (const { node, light } of core.beacons) {
      const age = t - (state.knockStart.get(node) ?? Number.NEGATIVE_INFINITY);
      const kick = flare(age, KNOCK_FLARE_SECONDS);
      // A blinking warning while the knocked-down agent recovers (steady with reduced motion).
      const blink = reducedMotion ? 1 : Math.sin(age * 14) > 0 ? 1 : 0.35;
      core.lights[light] = 0.55 + 3.2 * kick * blink;
    }
    if (ambient && core.fire >= 0) core.lights[core.fire] = 1 + 0.16 * Math.sin(t * 7.3) + 0.1 * Math.sin(t * 17.9);
  });

  return (
    <group name="arena-props">
      {core.mounts.map((object) => (
        <primitive key={object.uuid} object={object} />
      ))}
    </group>
  );
}
