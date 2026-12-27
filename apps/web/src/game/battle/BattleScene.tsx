"use client";

/**
 * The 3D battle: one Canvas composing <Arena/>, <Actors/>, <Vfx/> and the camera rig.
 * Loaded with next/dynamic (ssr: false) from BattleScreen, so three.js stays out of the
 * menu bundle.
 */
import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { Component, Suspense, use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  DefaultLoadingManager,
  PerspectiveCamera,
  TextureLoader,
} from "three";
import { Actors, FUEL_CELL_URL } from "../actors/Actors";
import { Arena, arenaSettings, getRocketLift } from "../arena/Arena";
import { EASE_STEPS, UNMIRRORED_GROUP } from "../arena/config";
import { ARENA_EXPOSURE, ARENA_LIGHT } from "../arena/look";
import { readyShaders } from "../scene/FinishView";
import type { FinishSettings } from "../scene/finish";
import { setLight } from "../scene/light";
import { seeEverything } from "../scene/mirror";
import { dressingSolids } from "../arena/dressing";
import { KIT_TEXTURE_URLS, arenaKit } from "../arena/ArenaKit";
import { ARENA_MODEL_URLS } from "../arena/ArenaProps";
import { ARENA_PLACEMENTS, MODEL_HEIGHT } from "../arena/placements";
import { ACTOR_DISPLAY } from "../actors/display";
import type { Orientation, QualityPreset, QualityTier, RenderFrame, Squad, ViewInsets } from "../contracts";
import { clearModel, preloadModel, useModel } from "../actors/use-model";
import { YETI_URL } from "../actors/yeti";
import {
  QUALITY_PRESETS,
  SCENE_STALL_MS,
  extendSceneWait,
  getActiveLoop,
  markSceneDrawn,
  markSceneReady,
  renderFrameRef,
  resolveQualityTier,
  useBattleEvents,
  useGameStore,
  useQualityPreset,
  useReducedMotion,
} from "../session";
import "../three-console";
import { reportLoad } from "../ui/load-progress";
import { Vfx } from "../vfx/Vfx";
import { getManualController } from "../input";
import { DEFAULT_INSETS, PLAY_REGION, cameraPose, orientationFor } from "../world/coords";
import { CameraDirector, Smoothed, createDirectorFrame, type DirectorFrame } from "./camera-director";
import { CameraShake, FpsProbe, shakeTraumaFor } from "./camera-fx";
import { CHASE_TUNING, ChaseCamera, chaseColliders, chaseFov, createChaseInput, type ChaseInput } from "./chase-camera";
import { BattlePicture, MarkerProjector } from "./FeelLayer";
import { RecoilKick } from "./gun-feel";
import { ManualControls } from "./ManualControls";
import { GameplayPixelBudget } from "./GameplayPixelBudget";
import { gameplayDpr, graphicsSafetyEnabled, pixelBudgetFor } from "../session/graphics-budget";
import { ContextRecoveryGuard } from "./ContextRecoveryGuard";
import { ReleaseSharedGpu } from "./ReleaseSceneGpu";
import { battleLeft, prepareAhead, prepareBattle } from "./prepare";

export interface BattleSceneProps {
  /** BattleSetup.id: the scene reports itself ready for this battle. */
  setupId: number;
  squads: [Squad, Squad];
  onContextLost?(): void;
  onContextStalled?(): void;
  onDrawn?(): void;
}

/**
 * Errors (no WebGL, a failed download, a context that never came back) are thrown to the
 * boundary in BattleScreen, which stops the battle and offers a retry.
 */
export default function BattleScene({ setupId, squads, onContextLost, onContextStalled, onDrawn }: BattleSceneProps) {
  const quality = useQualityPreset();
  const { finish } = arenaSettings(quality);
  // Context attributes are immutable. Quality changes must not replace a healthy canvas.
  // (The finish smooths its own edges. The light goes into the shaders before anything is compiled.)
  const [glOptions] = useState(() => {
    setLight(ARENA_LIGHT);
    return { antialias: quality.antialias && !finish, powerPreference: "high-performance" as const };
  });
  const recovering = graphicsSafetyEnabled();
  const initialDpr = useRef<number | null>(null);
  initialDpr.current ??= gameplayDpr(window.innerWidth, window.innerHeight, window.devicePixelRatio, quality.maxDpr, recovering, pixelBudgetFor(quality.tier));
  // Nothing changes on screen while paused, so don't redraw it 60 times a second.
  const paused = useGameStore((s) => s.hud?.paused ?? false);
  // Nothing draws behind the loading screen: a frame before the shaders are built would stop to build
  // them one by one. (The battle can stop waiting for the scene first; then it draws what there is.)
  const [ready, setReady] = useState(false);
  const waiting = useGameStore((s) => s.hud?.loading ?? true);
  const onReady = useCallback(() => setReady(true), []);
  useEffect(() => battleLeft, []);
  const playerTeam = useGameStore((s) => s.battle?.playerTeam ?? 0);
  if (!hasWebGL()) throw new Error("WebGL is not available on this device");
  return (
    // Keep the renderer stable through quality and fullscreen changes.
    <Canvas
      frameloop={!ready && waiting ? "never" : paused ? "demand" : "always"}
      dpr={initialDpr.current}
      gl={glOptions}
      shadows={quality.shadows ? "percentage" : false}
      camera={{ fov: 34, near: 0.5, far: 300, position: [0, 40, 40] }}
      style={{ touchAction: "none" }}
      onCreated={({ camera }) => seeEverything(camera)}
    >
      <Exposure value={finish ? ARENA_EXPOSURE.full : ARENA_EXPOSURE.low} />
      <GameplayPixelBudget maxDpr={quality.maxDpr} tier={quality.tier} recovering={recovering} easing={quality.shadows ? EASE_STEPS : 0} />
      <ReleaseSharedGpu />
      <ManualControls playerTeam={playerTeam} />
      <LoopTicker />
      <ContextLossGuard setupId={setupId} onLost={onContextLost} onStalled={onContextStalled} onDrawn={onDrawn} />
      <CameraRig />
      <SceneContent quality={quality} squads={squads} />
      <SceneReady setupId={setupId} quality={quality} squads={squads} finish={finish} onReady={onReady} onDrawn={onDrawn} />
      <BattlePicture settings={finish} />
      {/* Where the HUD's edge markers point. */}
      <MarkerProjector />
    </Canvas>
  );
}

/** How bright the picture is. The quality can change mid-battle (a GPU reset drops it to low), so it follows. */
function Exposure({ value }: { value: number }) {
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  useLayoutEffect(() => {
    gl.toneMappingExposure = value;
    invalidate();
  }, [gl, invalidate, value]);
  return null;
}

function SceneContent({ quality, squads }: { quality: QualityPreset; squads: [Squad, Squad] }) {
  const reducedMotion = useReducedMotion();
  return (
    <>
      <Suspense fallback={null}>
        <Prepared quality={quality} squads={squads}>
          <Arena quality={quality} />
        </Prepared>
      </Suspense>
      <group name={UNMIRRORED_GROUP}>
        <Suspense fallback={null}>
          <Prepared quality={quality} squads={squads}>
            <Actors quality={quality} squads={squads} />
          </Prepared>
        </Suspense>
        <Vfx quality={quality} reducedMotion={reducedMotion} />
      </group>
    </>
  );
}


/** Holds its children until their heavy pieces are made, a few at a time (prepare.ts). */
function Prepared({ quality, squads, children }: { quality: QualityPreset; squads: [Squad, Squad]; children?: ReactNode }) {
  use(prepareBattle(quality, squads.flatMap((squad) => squad.lineup)));
  return children;
}

let webglAvailable: boolean | null = null;

/** One throwaway context, checked once: R3F can't report a failed context to a boundary. */
function hasWebGL(): boolean {
  if (webglAvailable !== null) return webglAvailable;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    webglAvailable = gl !== null;
  } catch {
    webglAvailable = false;
  }
  return webglAvailable;
}

/** Makes what it can of the next battle, for the quality it would start with. */
export function warmBattle(): void {
  const { settings, detectedQuality } = useGameStore.getState();
  prepareAhead(QUALITY_PRESETS[resolveQualityTier(settings.quality, detectedQuality)]);
  preloadModel(YETI_URL);
}

/**
 * Drops cached arena downloads (failed ones included, which the loader cache would
 * otherwise rethrow) and the WebGL check, so "Try again" really tries again. Call with
 * the scene unmounted.
 */
export function clearSceneAssets(): void {
  webglAvailable = null;
  clearModel(ARENA_MODEL_URLS);
  clearModel(FUEL_CELL_URL);
  clearModel(YETI_URL);
  useLoader.clear(TextureLoader, KIT_TEXTURE_URLS);
}

/**
 * Holds the intro countdown until the arena kit, the core props, the fuel cell and every
 * character have loaded and their shaders are built, then releases it after two rendered
 * frames. Each load uses exactly its owner's loader
 * arguments, so the cache entries are shared and nothing downloads twice. An arena failure
 * releases the hold too (the owners show their own fallbacks or errors); a failed rig only
 * stops being waited for (SkipOnError). On a slow connection the hold lasts while
 * downloads keep landing (HoldWhileLoading).
 */
function SceneReady({ setupId, quality, squads, finish, onReady, onDrawn }: { setupId: number; quality: QualityPreset; squads: [Squad, Squad]; finish: FinishSettings | null; onReady(): void; onDrawn?: () => void }) {
  return (
    <ReleaseOnError setupId={setupId}>
      <HoldWhileLoading setupId={setupId} />
      <Suspense fallback={null}>
        <ArenaAssets />
        <SkipOnError>
          <RigAsset />
        </SkipOnError>
        <Prepared quality={quality} squads={squads}>
          <BuildShaders finish={finish} onReady={onReady} />
          <ReleaseAfterFrames setupId={setupId} onDrawn={onDrawn} />
        </Prepared>
      </Suspense>
    </ReleaseOnError>
  );
}

/**
 * Every finished download restarts the intro's wait (SCENE_STALL_MS), so a slow but
 * working connection gets its rigs before "3, 2, 1" and only a stall starts without them.
 * useGLTF and useLoader report to three's DefaultLoadingManager (their loaders' default).
 */
function HoldWhileLoading({ setupId }: { setupId: number }) {
  useEffect(() => {
    const manager = DefaultLoadingManager;
    const previous = manager.onProgress;
    const onProgress = (url: string, loaded: number, total: number) => {
      previous?.(url, loaded, total);
      extendSceneWait(setupId, SCENE_STALL_MS);
      reportLoad("battle", 0.3 + (0.55 * loaded) / Math.max(1, total));
    };
    // The chunk is here and loading has begun: from now on only a stall ends the wait.
    extendSceneWait(setupId, SCENE_STALL_MS);
    reportLoad("battle", 0.3);
    manager.onProgress = onProgress;
    return () => {
      if (manager.onProgress === onProgress) manager.onProgress = previous;
    };
  }, [setupId]);
  return null;
}

function ArenaAssets() {
  useModel(ARENA_MODEL_URLS);
  useModel(FUEL_CELL_URL);
  useLoader(TextureLoader, KIT_TEXTURE_URLS);
  return null;
}

function RigAsset() {
  useModel(YETI_URL);
  return null;
}

/** Shaders that take longer than this to build are finished by the first frames that need them. */
const SHADER_WAIT_MS = 6000;

const nextFrame = () => new Promise((done) => requestAnimationFrame(done));

/**
 * Has every shader in the scene built before anything is drawn, off the main thread where the
 * browser can: what's on show and what starts hidden (the effect fields, shields and carry
 * badges), so nothing hitches when it first appears.
 */
function BuildShaders({ finish, onReady }: { finish: FinishSettings | null; onReady(): void }) {
  const get = useThree((s) => s.get);
  useEffect(() => {
    let over = false;
    const open = () => {
      if (!over) onReady();
      over = true;
    };
    const late = setTimeout(open, SHADER_WAIT_MS);
    void (async () => {
      // The arena waits for the same downloads, and is in the scene a moment after them.
      await nextFrame();
      await nextFrame();
      if (over) return;
      reportLoad("battle", 0.92);
      const { gl, scene, camera } = get();
      if (!gl.getContext().isContextLost()) await readyShaders(gl, scene, camera, finish);
      open();
    })();
    return () => {
      over = true;
      clearTimeout(late);
    };
  }, [get, finish, onReady]);
  return null;
}

function ReleaseAfterFrames({ setupId, onDrawn }: { setupId: number; onDrawn?: () => void }) {
  const frames = useRef(0);
  const invalidate = useThree((s) => s.invalidate);
  useFrame(({ gl }) => {
    if (gl.getContext().isContextLost()) return;
    frames.current += 1;
    if (frames.current === 1) invalidate();
    // Also lifts the block a failed scene left, once "Try again" has drawn a new one.
    if (frames.current === 2) { markSceneDrawn(setupId); onDrawn?.(); }
  });
  return null;
}

/** Restore in place when possible, otherwise ask the screen for a lighter renderer. */
function ContextLossGuard({ setupId, onLost, onStalled, onDrawn }: { setupId:number;onLost?:()=>void;onStalled?:()=>void;onDrawn?:()=>void }) {
  return <ContextRecoveryGuard
    onLost={() => {
      const loop = getActiveLoop();
      if (loop?.setup.id === setupId) { loop.setBlocked(true); loop.releaseInput(); }
      getManualController()?.releaseAll();
      onLost?.();
    }}
    onStalled={() => onStalled?.()}
    onDrawn={() => { markSceneDrawn(setupId); onDrawn?.(); }}
  />;
}

class ReleaseOnError extends Component<{ setupId: number; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(): void {
    markSceneReady(this.props.setupId);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * One character rig that fails to load stops counting toward the hold (its slot shows the
 * portrait stand-in) without releasing it: the others may still be downloading.
 */
class SkipOnError extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Advances the match loop before anything else renders this frame (negative priority
 * runs first without taking over rendering). The page's clock in useMatchSession takes
 * over if this canvas stops drawing, so the HUD keeps running.
 */
function LoopTicker() {
  useFrame(() => {
    getActiveLoop()?.advance(performance.now(), "scene");
  }, -1);
  return null;
}

type HudInsets = Pick<ViewInsets, "top" | "bottom">;

/** Screen fractions the BattleHud covers until it's measured (see measureHudInsets). */
const HUD_INSETS: Record<Orientation, HudInsets> = {
  // Header (score bar and rival row) and footer (crew cards and commands).
  portrait: { top: 0.17, bottom: 0.22 },
  landscape: { top: 0.18, bottom: 0.23 },
};
/** Air kept between the HUD and the characters, CSS px. */
const HUD_AIR_PX = 8;
/** How often the HUD is measured again (a rival's command or a status line can add a row). */
const HUD_MEASURE_SECONDS = 0.5;

/**
 * The screen fractions of `canvas` that the BattleHud's header (score bar, rival row) and
 * footer (crew cards, commands) cover, plus a little air; null while the HUD isn't drawn.
 * Measured because they change with the screen size, the orientation and the HUD's layout.
 */
function measureHudInsets(canvas: HTMLCanvasElement): HudInsets | null {
  const header = document.querySelector('section[aria-label="Score"]')?.closest("header");
  const footer = document.querySelector('section[aria-label="Commands"]')?.closest("footer");
  const view = canvas.getBoundingClientRect();
  if (!header || !footer || view.height < 1) return null;
  const top = header.getBoundingClientRect().bottom - view.top + HUD_AIR_PX;
  const bottom = view.bottom - footer.getBoundingClientRect().top + HUD_AIR_PX;
  const fraction = (px: number) => Math.min(0.45, Math.max(0, px / view.height));
  return { top: fraction(top), bottom: fraction(bottom) };
}

/**
 * Runs after the actors publish where they're drawn (-0.5) and before the default-priority
 * effects, so billboards and trails see this frame's camera.
 */
const CAMERA_FRAME_PRIORITY = -0.25;

/** The Canvas camera's near plane (the director's wide shots); the chase camera moves it in. */
const WIDE_NEAR = 0.5;
/** Smoothing (s) of the cross-fade between the director and the chase camera: settles in about 0.6 s. */
const CHASE_BLEND_TIME = 0.28;

/** The chase camera with the arena's solids for its collision (built once per scene). */
function createChaseCamera(): ChaseCamera {
  const kit = arenaKit();
  const props = ARENA_PLACEMENTS.filter((p) => p.role !== "rocket").map((p) => ({
    x: p.position.x,
    y: p.position.y,
    z: p.position.z,
    radius: p.footprint,
    height: MODEL_HEIGHT[p.model] * p.scale[1],
  }));
  // The deck dressing's gantries and pine trunks stand outside the railings: the arm swings
  // round them too.
  return new ChaseCamera(chaseColliders({ slabs: kit.slabs, columns: kit.columns, props: [...props, ...dressingSolids()] }));
}

/**
 * Points the camera. With the action camera on, the director (camera-director.ts) follows
 * the player's crew and pushes in on key moves; off, it holds the fixed wide shot that fits
 * the arena to the viewport (team 0 at the bottom in portrait, on the right in landscape).
 *
 * From the last second of the countdown until the outro, the
 * over-the-shoulder chase camera (chase-camera.ts) follows the character you drive, faded
 * in from the director's shot (a cut under reduced motion). The director keeps the intro
 * and the outro, and its close-ups stay off during live play.
 *
 * Adds a subtle event shake (off with reduced motion) and runs the one-time FPS probe that
 * refines the "auto" quality tier for later battles. Your own shots kick the chase camera
 * (gun-feel.ts RecoilKick: up a touch, rolled and turned a hair to alternating sides, settled
 * in about 0.2 s), turned on after it's pointed and scaled by how far the chase camera has
 * blended in; it's only the view (the aim comes from the controller), and off with reduced
 * motion.
 */
function CameraRig() {
  const camera = useThree((state) => state.camera);
  const canvas = useThree((state) => state.gl.domElement);
  const width = useThree((state) => state.size.width);
  const height = useThree((state) => state.size.height);
  // The HUD as last measured for this size; it only grows, so the framing never pumps
  // when a row comes and goes.
  const [hud, setHud] = useState<HudInsets | null>(null);
  const measuredFor = useRef("");
  const sinceMeasure = useRef(HUD_MEASURE_SECONDS);
  const reducedMotion = useReducedMotion();
  const actionCamera = useGameStore((s) => s.settings.actionCamera);
  const playerTeam = useGameStore((s) => s.battle?.playerTeam ?? 0);
  const shake = useMemo(() => new CameraShake(), []);
  const director = useMemo(() => new CameraDirector(), []);
  const input = useMemo(() => createDirectorFrame(), []);
  const chase = useMemo(() => createChaseCamera(), []);
  const chaseInput = useMemo(() => createChaseInput(), []);
  const blend = useMemo(() => new Smoothed(0), []);
  const recoil = useMemo(() => new RecoilKick(), []);
  /** The countdown reached its last second (or play began): the chase camera may take over. */
  const chaseArmed = useRef(false);
  /** The director's field of view for this viewport (cameraPose), and the lens last applied. */
  const wideFov = useRef(34);
  const lens = useRef({ fov: 0, near: 0 });
  const probe = useMemo(() => {
    const state = useGameStore.getState();
    if (state.qualityProbed || state.settings.quality !== "auto") return null;
    return new FpsProbe(state.detectedQuality);
  }, []);
  const probedTier = useRef<QualityTier | null>(null);

  // The probed tier applies from the next battle: a tier change remounts the Canvas (a
  // new WebGL context), which mid-battle is a black frame, a freeze and a camera jump.
  useEffect(() => {
    const result = probedTier;
    return () => {
      if (result.current) useGameStore.getState().applyProbedQuality(result.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return;
    const orientation = orientationFor(width, height);
    const aspect = width / Math.max(1, height);
    const fresh = measuredFor.current === `${width}x${height}`;
    // A new size: measure the HUD again on the next frame.
    if (!fresh) sinceMeasure.current = HUD_MEASURE_SECONDS;
    const measured = hud && fresh ? hud : HUD_INSETS[orientation];
    const insets = { ...DEFAULT_INSETS[orientation], ...measured };
    const pose = cameraPose(orientation, aspect, insets);
    camera.fov = pose.fov;
    wideFov.current = pose.fov;
    lens.current.fov = 0;
    camera.position.set(...pose.position);
    camera.lookAt(...pose.target);
    camera.updateProjectionMatrix();
    director.setViewport({ wide: pose, aspect, insets, region: PLAY_REGION });
  }, [camera, width, height, director, hud]);

  useEffect(() => {
    shake.enabled = !reducedMotion;
    recoil.enabled = !reducedMotion;
    chase.gentle = reducedMotion;
    director.gentle = reducedMotion;
    director.enabled = actionCamera;
    director.playerTeam = playerTeam;
  }, [shake, recoil, chase, director, reducedMotion, actionCamera, playerTeam]);

  useBattleEvents((event) => {
    shake.add(shakeTraumaFor(event, playerTeam));
    director.onEvent(event);
    if ((event.kind === "countdown" && event.value <= 1) || event.kind === "go") chaseArmed.current = true;
    // Your own shot kicks the view.
    if (event.kind === "shot" && event.team * 3 + event.slot === controlledIndex(renderFrameRef.current)) recoil.fire();
  });

  useFrame((_, delta) => {
    sinceMeasure.current += delta;
    if (sinceMeasure.current >= HUD_MEASURE_SECONDS) {
      sinceMeasure.current = 0;
      const next = measureHudInsets(canvas);
      const size = `${width}x${height}`;
      const current = measuredFor.current === size ? hud : null;
      // Refit when the HUD grows by more than a pixel (or on the first reading at this size).
      const pixel = 1 / Math.max(1, height);
      if (next && (!current || next.top > current.top + pixel || next.bottom > current.bottom + pixel)) {
        measuredFor.current = size;
        setHud({ top: Math.max(next.top, current?.top ?? 0), bottom: Math.max(next.bottom, current?.bottom ?? 0) });
      }
    }
    const frame = renderFrameRef.current;
    // A new battle starts with the director's intro.
    if (frame.status === "intro" && frame.time < 0.5) chaseArmed.current = false;
    // The chase camera has the screen during live play: no close-ups.
    director.closeups = frame.status !== "live";
    fillDirectorFrame(input, frame);
    const { position, target } = director.update(delta, input);

    // Follow the character you drive, from the countdown's last second to the outro.
    const index = controlledIndex(frame);
    const wantChase = index >= 0 && (frame.status === "live" || (frame.status === "intro" && chaseArmed.current));
    if (wantChase || blend.value > 1e-3) {
      fillChaseInput(chaseInput, frame, index);
      chase.update(delta, chaseInput);
    }
    const goal = wantChase && chase.ready ? 1 : 0;
    if (reducedMotion) blend.snap(goal);
    else blend.step(goal, CHASE_BLEND_TIME, Math.min(delta, 0.1));
    if (goal === 0 && blend.value < 1e-3) {
      blend.snap(0);
      chase.reset();
    }
    const w = smoothstep01(blend.value);
    const px = position.x + (chase.position.x - position.x) * w;
    const py = position.y + (chase.position.y - position.y) * w;
    const pz = position.z + (chase.position.z - position.z) * w;
    const tx = target.x + (chase.target.x - target.x) * w;
    const ty = target.y + (chase.target.y - target.y) * w;
    const tz = target.z + (chase.target.z - target.z) * w;
    const [x, y, z] = shake.update(delta);
    // Shake translates position and look target together, so the view never rolls.
    camera.position.set(px + x, py + y, pz + z);
    camera.lookAt(tx + x, ty + y, tz + z);
    // The recoil kick turns the pointed camera in its own frame (lookAt sets it afresh each frame).
    const kick = recoil.update(Math.min(delta, 0.1));
    // window.__arenaCam = {x, y, z, tx, ty, tz} holds the camera there (captures).
    const held = (window as { __arenaCam?: { x: number; y: number; z: number; tx: number; ty: number; tz: number } }).__arenaCam;
    if (held) {
      camera.position.set(held.x, held.y, held.z);
      camera.lookAt(held.tx, held.ty, held.tz);
      return;
    }
    if (w > 1e-3 && (kick.pitch !== 0 || kick.roll !== 0 || kick.yaw !== 0)) {
      camera.rotateY(kick.yaw * w);
      camera.rotateX(kick.pitch * w);
      camera.rotateZ(kick.roll * w);
    }
    if (camera instanceof PerspectiveCamera) {
      const fov = wideFov.current + (chaseFov(width, height) - wideFov.current) * w;
      const near = w > 0.5 ? CHASE_TUNING.near : WIDE_NEAR;
      if (Math.abs(fov - lens.current.fov) > 1e-3 || near !== lens.current.near) {
        lens.current.fov = fov;
        lens.current.near = near;
        camera.fov = fov;
        camera.near = near;
        camera.updateProjectionMatrix();
      }
    }
    if (probe && !probe.finished && renderFrameRef.current.status === "live") {
      const tier = probe.push(delta);
      // A tier change remounts the Canvas (antialias is fixed per context); it happens once.
      if (tier) probedTier.current = tier;
    }
  }, CAMERA_FRAME_PRIORITY);

  return null;
}

function smoothstep01(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}

/** The actor the player drives (team * 3 + slot), or -1. */
function controlledIndex(frame: RenderFrame): number {
  for (let i = 0; i < frame.actors.length; i += 1) if (frame.actors[i]!.controlled) return i;
  return -1;
}

/**
 * Copies what the chase camera follows, without allocating: where the controlled actor is
 * drawn (held while it falls after a knockdown) and the controller's view.
 */
function fillChaseInput(out: ChaseInput, frame: RenderFrame, index: number): void {
  const actor = index >= 0 ? frame.actors[index] : undefined;
  out.index = actor ? index : -1;
  out.visible = !!actor && !actor.knocked;
  if (actor) {
    const drawn = ACTOR_DISPLAY.visible[index] === 1;
    out.x = drawn ? ACTOR_DISPLAY.x[index]! : actor.position.x;
    out.y = drawn ? ACTOR_DISPLAY.y[index]! : actor.position.y;
    out.z = drawn ? ACTOR_DISPLAY.z[index]! : actor.position.z;
    out.ground = out.y - actor.height;
  }
  const controller = getManualController();
  out.yaw = controller ? controller.yaw : (actor?.aimYaw ?? out.yaw);
  out.pitch = controller ? controller.pitch : 0;
}

/**
 * Copies what the director needs from this frame, without allocating: where each actor is
 * drawn (ACTOR_DISPLAY, falling back to the sim position before the rigs load), the
 * clock, scores and the rockets' launch climb.
 */
function fillDirectorFrame(out: DirectorFrame, frame: RenderFrame): void {
  out.status = frame.status;
  out.time = frame.time;
  out.phase = frame.phase;
  out.outcome = frame.outcome;
  out.scores[0] = frame.deposited[0];
  out.scores[1] = frame.deposited[1];
  out.fuelToWin = frame.fuelToWin;
  out.secondsLeft = useGameStore.getState().hud?.secondsLeft ?? 90;
  for (let i = 0; i < out.actors.length; i += 1) {
    const slot = out.actors[i]!;
    const actor = frame.actors[i];
    if (ACTOR_DISPLAY.visible[i]) {
      slot.x = ACTOR_DISPLAY.x[i]!;
      slot.y = ACTOR_DISPLAY.y[i]!;
      slot.z = ACTOR_DISPLAY.z[i]!;
      slot.visible = true;
    } else if (actor && !actor.knocked) {
      slot.x = actor.position.x;
      slot.y = actor.position.y;
      slot.z = actor.position.z;
      slot.visible = true;
    } else {
      slot.visible = false;
    }
    slot.carrying = actor?.carrying ?? 0;
  }
  out.rocketLift[0] = getRocketLift(0);
  out.rocketLift[1] = getRocketLift(1);
}
