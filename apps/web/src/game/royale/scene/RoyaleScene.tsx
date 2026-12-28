"use client";

/**
 * The royale match in 3D: one Canvas with the island (royale/world, drawn by the open world's kit),
 * the cars, all twenty yetis, the floor loot, the blizzard, shot tracers and hit flashes, and the
 * chase camera on you (behind your car while you drive).
 *
 * Frame order (useFrame priorities): your input (-2), the loop's ticks (-1), the cars (-0.75),
 * the entrants (-0.5; drivers sit in their cars as drawn), the camera (-0.25, with a jolt when
 * you're hit, and a bigger one when a car rams you, you ram someone or your car crashes; aimed
 * in it pulls over the shoulder and zooms, the sniper's scope puts it at your eye; your shots
 * kick it on a spring, by the gun, never under reduced motion), then the loot, the blizzard and
 * the effects (0; they also hand your hits' screen positions to the HUD), and the finished picture
 * (1). The camera writes the view's ray (before its kick) for your next frame's input: the rival
 * under the crosshair. Paused, the canvas only redraws on demand.
 *
 * Everything builds a part at a time behind the loading screen (Stages) and is shown at once
 * (Reveal), its shaders compiled.
 */
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { royale } from "@lofi/game-core";
import { PerspectiveCamera, type InstancedMesh } from "three";
import { GameplayPixelBudget } from "../../battle/GameplayPixelBudget";
import { ContextRecoveryGuard } from "../../battle/ContextRecoveryGuard";
import { ReleaseSharedGpu } from "../../battle/ReleaseSceneGpu";
import { chaseFov } from "../../battle/chase-camera";
import { RecoilKick, Spring } from "../../battle/gun-feel";
import type { ManualController } from "../../input";
import { OpenFoliage } from "../../open-world/OpenFoliage";
import { OpenStructures } from "../../open-world/OpenStructures";
import { OpenSea, OpenTerrain } from "../../open-world/OpenTerrain";
import { IslandSky } from "../../open-world/Sky";
import { Reveal, Stages } from "../../open-world/Stages";
import { ISLAND_FINISH, ISLAND_LIGHT } from "../../open-world/look";
import { EASED, easedNow } from "../../open-world/settings";
import type { OpenQuality } from "../../open-world/use-open-quality";
import { CullRegistry } from "../../scene/culled-instances";
import { FOLIAGE_FOCUS, makeSharedUniforms } from "../../scene/foliage-material";
import { FinishView } from "../../scene/FinishView";
import { setLight } from "../../scene/light";
import { seeEverything } from "../../scene/mirror";
import "../../three-console";
import { reportLoad } from "../../ui/load-progress";
import type { GunInput } from "../session/gun-input";
import type { RoyaleLoop } from "../session/royale-loop";
import { DRIVE_LOOK_HOLD, driveFollow } from "../session/royale-logic";
import { FrozenFalls, IslandCull, RoyaleRocks, Runway } from "../world/RoyaleIsland";
import { useRoyaleIsland, type IslandData } from "../world/island";
import { RoyaleCamera, climbFollowOffset, type RoyaleCameraInput } from "./royale-camera";
import { RoyaleControls, type SharedAimRay } from "./RoyaleControls";
import { RoyaleEffects } from "./RoyaleEffects";
import { WindStreaks } from "./WindStreaks";
import { RoyaleEntrants } from "./RoyaleEntrants";
import { RoyaleLoot } from "./RoyaleLoot";
import { RoyaleStorm } from "./RoyaleStorm";
import { RoyaleVehicles } from "./RoyaleVehicles";
import type { EntrantsRuntime } from "./entrants-runtime";
import type { VehiclesRuntime } from "./vehicles-runtime";

/** What the probe last measured (also on <html data-royale-*> for headless runs). */
export interface RoyaleStats {
  fps: number;
  calls: number;
  triangles: number;
}

export interface RoyaleSceneProps {
  loop: RoyaleLoop;
  controller: ManualController;
  /** The guns' own controls (aim in, the wheel, the touch buttons). */
  gun: GunInput;
  graphics: OpenQuality;
  reducedMotion: boolean;
  /** Paused: the canvas redraws only on demand. */
  paused: boolean;
  /** The island and everyone on it are in and the first frames are drawn. */
  onReady(): void;
  onContextLost(): void;
  onContextStalled(): void;
  /** Twice a second. */
  onStats?(stats: RoyaleStats): void;
}

const CAMERA_FRAME_PRIORITY = -0.25;
const FAR = 1800;
/** Where you can be as it opens: on the rocket. Its buildings come in full first. */
const OPENING = [{ x: 0, z: 0 }] as const;
/** Frames that draw every instanced set once behind the loading screen, so nothing compiles mid-match; then a few to settle. */
const WARM_FRAMES = 3;
const SETTLE_FRAMES = 5;

export default function RoyaleScene(props: RoyaleSceneProps) {
  // Before the first shader is built.
  useState(() => setLight(ISLAND_LIGHT));
  const data = useRoyaleIsland();
  const { settings, quality } = props.graphics;
  // The context stays the same through quality changes (a GPU reset brings back this one).
  const [gl] = useState(() => ({ antialias: quality.antialias && !settings.finish, alpha: false, powerPreference: "high-performance" as const }));
  if (!data) return null;
  return (
    <Canvas
      frameloop={props.paused ? "demand" : "always"}
      dpr={1}
      shadows={settings.shadows ? "percentage" : false}
      gl={gl}
      camera={{ fov: 62, near: 0.2, far: FAR, position: [0, 72, 12] }}
      onCreated={({ camera }) => seeEverything(camera)}
      style={{ position: "absolute", inset: 0, touchAction: "none" }}
    >
      <ReleaseSharedGpu />
      <FinishView settings={settings.finish} look={ISLAND_FINISH} extras={easedNow} />
      <GameplayPixelBudget maxDpr={settings.maxDpr} tier={quality.tier} budget={settings.pixelBudget} recovering={props.graphics.recovering} measuring={!props.paused} easing={settings.finish ? EASED.length - 1 : 0} />
      <Match {...props} data={data} />
      {props.onStats ? <StatsProbe onStats={props.onStats} /> : null}
    </Canvas>
  );
}

function Match({ loop, controller, gun, graphics, reducedMotion, data, onReady, onContextLost, onContextStalled }: RoyaleSceneProps & { data: IslandData }) {
  const { settings, look } = graphics;
  /** Building behind the loading screen; everything built, its shaders compiling; shown. */
  const [phase, setPhase] = useState<"building" | "built" | "shown">("building");
  const onBuilt = useCallback(() => setPhase("built"), []);
  const onShown = useCallback(() => setPhase("shown"), []);
  const onStage = useCallback((share: number) => reportLoad("royale", 0.45 + 0.4 * share), []);
  const onReveal = useCallback((share: number) => reportLoad("royale", 0.86 + 0.12 * share), []);
  const sets = useMemo(() => new CullRegistry(), []);
  const shared = useMemo(makeSharedUniforms, []);
  const focus = useMemo(() => ({ x: 0, z: 0 }), []);
  const runtimeRef = useRef<EntrantsRuntime | null>(null);
  const vehiclesRef = useRef<VehiclesRuntime | null>(null);
  const aimRay = useMemo<SharedAimRay>(() => ({ ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: 1, valid: false }), []);
  const playerAim = useCallback(() => (loop.status === "live" && loop.player.stage === "ground" && loop.player.vehicle < 0 && gun.point.valid ? gun.point : null), [loop, gun]);
  const level = data.world.waterLevelMilli / 1000;
  return (
    <>
      <ContextRecoveryGuard onLost={onContextLost} onStalled={onContextStalled} onDrawn={onReady} />
      <RoyaleControls loop={loop} controller={controller} gun={gun} aimRay={aimRay} />
      <LoopTicker loop={loop} />
      <CameraRig loop={loop} controller={controller} runtimeRef={runtimeRef} vehiclesRef={vehiclesRef} reducedMotion={reducedMotion} aimRay={aimRay} focus={focus} />
      <Suspense fallback={null}>
        <IslandSky look={look} focus={focus} panorama={settings.panorama} reflections={settings.reflections} shadows={settings.shadows} shadowSize={settings.shadowMapSize || 1024} sets={sets} settled={phase === "shown"} />
        <Reveal built={phase !== "building"} finish={settings.finish} onShown={onShown} onShare={onReveal}>
          <Stages onDone={onBuilt} onShare={onStage}>
            <OpenTerrain chunks={data.chunks} surface={data.surface} field={data.field} level={level} settings={settings} sets={sets} />
            <OpenSea level={level} color={look.water.deep} settings={settings} field={data.field} />
            <OpenStructures chapter={data.chapter} settings={settings} sets={sets} places={OPENING} focus={focus} later={phase === "shown"} />
            <OpenFoliage plants={data.plants} settings={settings} shared={shared} sets={sets} />
            <RoyaleRocks data={data} settings={settings} shared={shared} sets={sets} />
            <FrozenFalls data={data} settings={settings} />
            <Runway data={data} settings={settings} />
            <RoyaleVehicles loop={loop} tier={settings.tier} shadows={settings.shadows} reducedMotion={reducedMotion} runtimeRef={vehiclesRef} />
            <RoyaleEntrants loop={loop} tier={settings.tier} shadows={settings.shadows} reducedMotion={reducedMotion} runtimeRef={runtimeRef} vehiclesRef={vehiclesRef} playerAim={playerAim} />
            <RoyaleLoot loop={loop} reducedMotion={reducedMotion} tier={settings.tier} />
            <RoyaleStorm loop={loop} reducedMotion={reducedMotion} />
            <RoyaleEffects loop={loop} runtimeRef={runtimeRef} reducedMotion={reducedMotion} />
            {reducedMotion ? null : <WindStreaks loop={loop} />}
          </Stages>
        </Reveal>
        <IslandCull sets={sets} shared={shared} moving={settings.ambientMotion && !reducedMotion} />
        {phase === "shown" ? <Warm onReady={onReady} /> : null}
      </Suspense>
    </>
  );
}

/** Draws every instanced set once (one instance each) so its programs, and their shadow's, compile now; then says it's ready. */
function Warm({ onReady }: { onReady(): void }) {
  const frames = useRef(0);
  const invalidate = useThree((s) => s.invalidate);
  useFrame(({ scene }) => {
    frames.current += 1;
    if (frames.current <= WARM_FRAMES) {
      scene.traverse((object) => {
        const mesh = object as InstancedMesh;
        if (mesh.isInstancedMesh && !mesh.visible) {
          mesh.visible = true;
          mesh.count = 1;
        }
      });
    }
    if (frames.current === WARM_FRAMES + SETTLE_FRAMES) onReady();
    else if (frames.current < WARM_FRAMES + SETTLE_FRAMES) invalidate();
  });
  return null;
}

/** Advances the match before anything else draws this frame. */
function LoopTicker({ loop }: { loop: RoyaleLoop }) {
  useFrame(() => loop.advance(performance.now()), -1);
  return null;
}

/** Where on your character plants must not cover: about chest height (m). */
const FOCUS_CHEST_HEIGHT = 1.2;
/** Aiming in and out, the lens zooms this fast (s). */
const ZOOM_TIME = 0.07;
/** Falling, the lens opens this much at a full dive, and the wind shakes the view this far (m). */
const FALL_WIDEN = 1.24;
const FALL_BUFFET = 0.05;
/** The sink that counts as a full dive (m/s). */
const FULL_DIVE = 11;
/** Landing, the view drops this far for each m/s (m) and springs back at this stiffness. */
const LANDING_DIP = 0.055;
const LANDING_STIFFNESS = 130;
/** How hard each gun class's shot kicks the camera (RecoilKick strength; WEAPON_CLASSES order). */
const CAMERA_KICK = [0.75, 0.32, 0.5, 1.5, 2.2] as const;

/** The chase camera on you (royale-camera.ts), its lens fitted to the screen. */
function CameraRig({
  loop,
  controller,
  runtimeRef,
  vehiclesRef,
  reducedMotion,
  aimRay,
  focus,
}: {
  loop: RoyaleLoop;
  controller: ManualController;
  runtimeRef: { current: EntrantsRuntime | null };
  vehiclesRef: { current: VehiclesRuntime | null };
  reducedMotion: boolean;
  aimRay: SharedAimRay;
  /** Where you are (m), for the sun's shadows and the buildings' detail: written every frame. */
  focus: { x: number; z: number };
}) {
  const camera = useThree((state) => state.camera);
  const width = useThree((state) => state.size.width);
  const height = useThree((state) => state.size.height);
  const rig = useMemo(() => new RoyaleCamera(), []);
  const input = useMemo<RoyaleCameraInput>(() => ({ x: 0, y: 0, z: 0, visible: true, gliding: true, driving: false, yaw: 0, pitch: 0 }), []);
  /** At the wheel: the view as this rig last left it, and seconds since you turned it yourself. */
  const look = useMemo(() => ({ driving: false, yaw: 0, pitch: 0, since: 0, car: -1 }), []);
  const lastLoop = useRef<RoyaleLoop | null>(null);
  const recoil = useMemo(() => new RecoilKick(), []);
  /** The lens's zoom now (a share of the hip's field of view), eased toward the gun's aimed-in zoom. */
  const zoom = useRef(1);
  /** How hard the wind is blowing past (0..1), its clock, and the dip of a landing. */
  const fall = useMemo(() => ({ wind: 0, clock: 0, dip: new Spring(LANDING_STIFFNESS) }), []);

  useEffect(() => {
    rig.gentle = reducedMotion;
    recoil.enabled = !reducedMotion;
  }, [rig, recoil, reducedMotion]);

  useEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return;
    camera.fov = chaseFov(width, height) * zoom.current;
    camera.updateProjectionMatrix();
  }, [camera, width, height]);

  useFrame((_, delta) => {
    if (lastLoop.current !== loop) {
      lastLoop.current = loop;
      rig.reset();
      recoil.reset();
      look.driving = false;
    }
    const i = loop.playerIndex;
    const me = loop.player;
    const display = runtimeRef.current?.display;
    const cars = vehiclesRef.current?.display;
    const car = me.stage === "ground" ? me.vehicle : -1;
    const driving = car >= 0 && cars !== undefined && car < cars.count;
    if (driving) {
      // At the wheel: follow the car, and swing the view round behind it unless you just looked about.
      if (!look.driving) look.since = DRIVE_LOOK_HOLD;
      else if (Math.abs(controller.yaw - look.yaw) > 1e-6 || Math.abs(controller.pitch - look.pitch) > 1e-6) look.since = 0;
      else look.since += delta;
      if (loop.status === "live" && !loop.paused) driveFollow(controller, cars.yaw[car]!, delta, look.since);
      look.yaw = controller.yaw;
      look.pitch = controller.pitch;
      input.x = cars.x[car]!;
      input.y = cars.y[car]!;
      input.z = cars.z[car]!;
      const layout = vehiclesRef.current?.layout(car);
      input.driveArm = layout?.chaseArm;
      input.driveLift = layout?.chaseLift;
    } else {
      // On a ladder the camera follows from a little further out off the wall.
      const out = climbFollowOffset(me.stage === "ground" ? me.climbing : -1);
      input.x = (display ? display.x[i]! : me.x * 0.001) + out.x;
      input.y = display ? display.y[i]! : me.y * 0.001;
      input.z = (display ? display.z[i]! : me.z * 0.001) + out.z;
    }
    focus.x = input.x;
    focus.z = input.z;
    look.driving = driving;
    input.driving = driving;
    input.visible = me.stage !== "out";
    input.gliding = me.stage === "glide";
    input.yaw = controller.yaw;
    input.pitch = controller.pitch;
    // Aimed in: over the shoulder, or the sniper's scope at the eye; the lens zooms to the gun's.
    const held = me.stage === "ground" && me.vehicle < 0 ? me.weapons[me.slot] : null;
    const aimed = held !== null && held !== undefined && me.aimTicks > 0;
    const spec = held ? loop.state.rules.weapons[royale.WEAPON_CLASSES[held.gun]!] : null;
    input.aim = aimed;
    input.scope = aimed && held!.gun === royale.SNIPER;
    const wantZoom = aimed && spec ? spec.zoomPermille / 1000 : 1;
    zoom.current = reducedMotion ? wantZoom : wantZoom + (zoom.current - wantZoom) * Math.exp(-Math.min(delta, 0.1) / ZOOM_TIME);
    if (Math.abs(zoom.current - wantZoom) < 1e-3) zoom.current = wantZoom;
    const sinking = me.stage === "glide" && !reducedMotion ? Math.max(0, Math.min(1, (-me.vy * 0.001 * loop.state.rules.simHz) / FULL_DIVE)) : 0;
    fall.wind += (sinking - fall.wind) * (1 - Math.exp(-Math.min(delta, 0.1) * 3.5));
    if (camera instanceof PerspectiveCamera) {
      const fov = chaseFov(width, height) * zoom.current * (1 + (FALL_WIDEN - 1) * fall.wind * fall.wind);
      if (Math.abs(camera.fov - fov) > 1e-3) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
    }
    for (const event of loop.frameEvents) {
      // A shot your car soaks only nudges the view.
      if (event.kind === "hit" && event.target === i) rig.kick(event.vehicle !== undefined ? 0.35 : event.health > 0 ? 1 : 0.6);
      // A ram (yours, or on you) and a crash (your car, either one) jolt it hard, harder the faster.
      else if (event.kind === "ram" && (event.who === i || event.target === i)) rig.kick(1, impactShake(event.speed, event.target === i ? 3.2 : 2.4));
      else if (event.kind === "crash" && look.car >= 0 && (event.vehicle === look.car || event.other === look.car)) rig.kick(1, impactShake(event.speed, 3.6));
      else if (event.kind === "land" && event.who === i && !reducedMotion) fall.dip.velocity -= event.speed * 0.001 * loop.state.rules.simHz * LANDING_DIP * Math.sqrt(LANDING_STIFFNESS) * 2.4;
      // Your shot: the recoil kick, by the gun (a shotgun's pellets kick once).
      else if (event.kind === "shot" && event.who === i && event.pellet === 0) recoil.fire(CAMERA_KICK[event.weapon] ?? 0.5);
    }
    look.car = car;
    rig.update(delta, input);
    const step = loop.paused ? 0 : Math.min(delta, 0.1);
    fall.clock += step;
    const dip = Math.max(-0.75, fall.dip.step(step));
    const shake = FALL_BUFFET * fall.wind * fall.wind;
    camera.position.set(rig.position.x + Math.sin(fall.clock * 47) * shake, rig.position.y + dip + Math.sin(fall.clock * 61 + 1) * shake, rig.position.z + Math.sin(fall.clock * 53 + 2) * shake);
    camera.lookAt(rig.target.x, rig.target.y + dip, rig.target.z);
    // The view's ray before the kick: your next input aims along it (RoyaleControls).
    const rx = rig.target.x - rig.position.x;
    const ry = rig.target.y - rig.position.y;
    const rz = rig.target.z - rig.position.z;
    const length = Math.hypot(rx, ry, rz);
    if (length > 1e-6) {
      aimRay.ox = rig.position.x;
      aimRay.oy = rig.position.y;
      aimRay.oz = rig.position.z;
      aimRay.dx = rx / length;
      aimRay.dy = ry / length;
      aimRay.dz = rz / length;
      aimRay.valid = true;
    }
    // The recoil kick turns the pointed camera in its own frame (lookAt sets it afresh each frame).
    const kick = recoil.update(Math.min(delta, 0.1));
    if (kick.pitch !== 0 || kick.yaw !== 0 || kick.roll !== 0) {
      camera.rotateX(kick.pitch);
      camera.rotateY(kick.yaw);
      camera.rotateZ(kick.roll);
    }
    // window.__royaleCam = {x, y, z, tx, ty, tz} holds the camera there, in development (captures).
    if (process.env.NODE_ENV !== "production") {
      const hold = (window as { __royaleCam?: { x: number; y: number; z: number; tx: number; ty: number; tz: number } }).__royaleCam;
      if (hold) {
        camera.position.set(hold.x, hold.y, hold.z);
        camera.lookAt(hold.tx, hold.ty, hold.tz);
      }
    }
    // Plants and rock between the lens and your chest dissolve (scene/foliage-material.ts FOLIAGE_FOCUS).
    FOLIAGE_FOCUS.uFocus.value.set(input.x, input.y + FOCUS_CHEST_HEIGHT, input.z);
    FOLIAGE_FOCUS.uFocusOn.value = input.visible ? 1 : 0;
  }, CAMERA_FRAME_PRIORITY);
  useEffect(
    () => () => {
      FOLIAGE_FOCUS.uFocusOn.value = 0;
    },
    [],
  );
  return null;
}

/** A ram or crash's camera swing: 1.5 at the slowest that counts (130 mm a tick), `most` from 520. */
function impactShake(speed: number, most: number): number {
  const t = Math.max(0, Math.min(1, (speed - 130) / 390));
  return 1.5 + (most - 1.5) * t;
}

/** Frames per second, draw calls and triangles of the last frame, sampled twice a second. */
function StatsProbe({ onStats }: { onStats(stats: RoyaleStats): void }) {
  const sample = useRef({ start: 0, frames: 0 });
  useFrame(({ gl }) => {
    const now = performance.now();
    const w = sample.current;
    if (w.start === 0) w.start = now;
    w.frames += 1;
    const span = now - w.start;
    if (span < 500) return;
    const stats = { fps: (w.frames * 1000) / span, calls: gl.info.render.calls, triangles: gl.info.render.triangles };
    w.start = now;
    w.frames = 0;
    const root = document.documentElement.dataset;
    root.royaleFps = stats.fps.toFixed(1);
    root.royaleCalls = String(stats.calls);
    root.royaleTriangles = String(stats.triangles);
    onStats(stats);
  });
  return null;
}
