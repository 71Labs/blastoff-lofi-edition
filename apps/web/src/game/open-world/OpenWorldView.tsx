"use client";
/**
 * The open world (/world).
 *
 * The island from game-core (campaign.buildChapter1()): its terrain in LOD chunks
 * (OpenTerrain), the sea, chapter 1's photographed sky, sun and haze (IslandSky), its
 * structures (OpenStructures: the island's models plus the greybox) and its plants (OpenFoliage).
 *
 * By default you walk it as Lofi (OpenPlay: the 60 Hz walker, the shared controller, the
 * chase camera; OpenHud; OpenPause; OpenBeacon). `?view=fly` is the free-fly camera instead
 * (OpenCamera).
 *
 * The island is saved (open-save.ts: game-core's save in localStorage, per owner) when you
 * light or rest at a beacon, take loot for good (a cache, a fragment, an audio log), move a door
 * or a lever, every minute of play, and when you pause or leave; it's restored on the way in.
 * Restart chapter (the pause menu) clears it. Falling (state.player.dead):
 * the view slows (OpenPlay) while the knockdown plays, dims, and the "You fell" card offers
 * "Respawn at <beacon>" (the one you rested at last, or the crash site): campaign.respawnAtBeacon
 * (full health and flasks, the fights you were in reset), then a save. Escape and the pause
 * menu still work over it (the card steps aside while paused; travelling from there respawns
 * you first). A pad's Options pauses as Escape does (its touchpad opens the map, as M does), and
 * the pad being played disconnecting pauses too; pausing, the fall's card and leaving stop its
 * rumble. The sound (audio/soundscape.ts, run by OpenPlay) ducks under the menus and the cards and
 * stops when you leave.
 *
 * Phones and weak devices: "auto" quality is low on a phone (device.ts openTier;
 * settings.ts says what low trades). The Canvas runs on its own loop (FrameDriver): every display
 * frame, or with the battery saver (the pause menu's "Cap at 30 fps", on by default on phones)
 * about 30 a second, and about 15 while a menu or a card is up. The pixel budget
 * (GameplayPixelBudget, its frame budget aiming for the cap's pace) trades resolution for frame
 * rate. A GPU reset (ContextRecoveryGuard): nothing moves, "Restoring the island with lighter
 * graphics…", the same canvas comes back at the recovery preset, or a new one is built, or
 * after two tries the failure panel (the graphics telemetry's "story" scene reports each). A
 * phone held upright suspends play behind OpenRotate's prompt. The vehicles' models and the
 * everywhere sounds load after the island first draws (first-load download).
 *
 * The story: the crew at their spots (OpenCrew, in OpenPlay), the dialogue sheet
 * while a conversation is open (OpenDialogue: the HUD dims, the music ducks, the mouse is let
 * go; the pad stays the game's, OpenPlay reads it for the conversation), the quest tracker,
 * the compass and the world marker (OpenStoryHud), the journal (the pause menu's second tab),
 * the workbench (OpenWorkbench, on its "workbench-open" event: the game waits under it) and the
 * chapter's end: on "chapter-complete" the closing shot (OpenPlay: the camera out to the rocket,
 * its beacon sweeping gold), a line of Tashi's message on the sheet, then the victory card
 * (OpenChapterEnd: Keep exploring, or back to the chapters); a press during the shot skips to
 * the card.
 *
 * The side activities and the map: Juniper's trials and Drift's fishing on the HUD
 * (OpenSideHud: the trial panel and finish card, the reel's meter, the catch card), the lore and
 * skin cards Boulder's turn-ins put up once the conversation closes (RevealDialog: the game waits
 * under it), the minimap in the HUD's slot and the full map (OpenMap: M, a pad's touchpad or a tap
 * on the minimap; the game waits under it; fast travel to a lit beacon from it).
 *
 * Query parameters:
 *   ?tier=low|medium|high      the quality tier (default: the player's setting; "auto" is low on phones)
 *   ?at=x,y,z,yaw[,pitch]       start there (metres; degrees, yaw 0 looks north); on foot, y is
 *                               ignored (you stand on the ground there)
 *   ?view=fly                   the free-fly camera
 *   ?bench=flythrough           fly the scripted route and put the numbers on window.__owBench
 *   ?debug=1                    on foot: a readout of fps, draw calls, where you are, speed
 *   ?hud=0                      no overlay (for captures)
 * window.__owReady turns true once everything has loaded and drawn; on foot (development
 * builds, or any build with ?debug=1), window.__owPlay is the play runtime (the walker, the
 * controller, the vehicles, travel()).
 */
import { AIM_VECTORS, campaign } from "@lofi/game-core";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import type { InstancedMesh } from "three";
import { ContextRecoveryGuard } from "@/game/battle/ContextRecoveryGuard";
import { ContextRecoveryBudget } from "@/game/battle/context-recovery";
import { GameplayPixelBudget } from "@/game/battle/GameplayPixelBudget";
import { ReleaseSharedGpu } from "@/game/battle/ReleaseSceneGpu";
import { SceneErrorBoundary, SceneFailurePanel, type SceneFailureKind } from "@/game/battle/SceneFailure";
import type { QualityPreset, QualitySetting } from "@/game/contracts";
import { CullRegistry, CullView } from "@/game/scene/culled-instances";
import { makeSharedUniforms } from "@/game/scene/foliage-material";
import { QUALITY_PRESETS, useGameStore, useReducedMotion } from "@/game/session";
import { enableGraphicsSafety, graphicsSafetyEnabled, subscribeGraphicsSafety } from "@/game/session/graphics-budget";
import { RECOVERY_QUALITY } from "@/game/session/quality";
import { ManualController, onPadChange, onPadMenu, releasePointerLock, stopRumble, usePadGameplay } from "@/game/input";
import { useInputMode } from "@/game/ui/hud/use-manual";
import { cx } from "@/game/ui/cx";
import { reportLoad } from "@/game/ui/load-progress";
import ui from "@/game/ui/ui.module.css";
import "@/game/three-console";
import { FinishView } from "@/game/scene/FinishView";
import { setLight } from "@/game/scene/light";
import { leaveOutOfMirrors, seeEverything } from "@/game/scene/mirror";
import { IslandSky } from "./Sky";
import { ISLAND_FINISH, ISLAND_LIGHT, ISLAND_LOOK, type WorldLook } from "./look";
import { OpenCamera, defaultView } from "./OpenCamera";
import { OpenFoliage } from "./OpenFoliage";
import { OpenStructures } from "./OpenStructures";
import { OpenDressing } from "./OpenProps";
import { OpenSea, OpenTerrain } from "./OpenTerrain";
import { EASED, easedNow, openSettings, type OpenSettings } from "./settings";
import { parseAt, type View } from "./flight";
import { useIsland, type WorldData } from "./island";
import { Reveal, Stages } from "./Stages";
import { OpenChaseCamera } from "./open-chase";
import { OpenBeacon } from "./OpenBeacon";
import { FELL_CARD_ATTR, OpenFell } from "./OpenFell";
import { fellPlace } from "./combat-view";
import { OpenHud } from "./OpenHud";
import { OpenPause } from "./OpenPause";
import { OPEN_KEY_BINDINGS, OPEN_MOUSE_BINDINGS, OpenPlay, type PlayRuntime } from "./OpenPlay";
import { SAVE_EVENTS, ToastQueue, canFastTravel, travelBeacons, type TravelBeacon } from "./objects-view";
import { browserStorage, clearOpenSave, loadOpenSave, writeOpenSave, type LoadedSave } from "./open-save";
import { facingOf } from "./traversal-view";
import { OpenWalker, districtAt, travelSpots } from "./walker";
import { OpenSoundscape } from "@/game/open-world/audio/soundscape";
import { useOpenAudio } from "@/game/open-world/audio/use-open-audio";
import { CAP_FRAME_MS, IDLE_FRAME_MS, frameDue, isPhone, openTier, useFrameCap } from "./device";
import { usePortraitPhone } from "./OpenRotate";
import { OpenDialogue, type ShownLine } from "./OpenDialogue";
import { Compass, QuestTracker, StoryLayer } from "./OpenStoryHud";
import { OpenWorkbench } from "./OpenWorkbench";
import { OpenChapterEnd } from "./OpenChapterEnd";
import { journalOf, type JournalData } from "./OpenJournal";
import { RevealDialog, useRevealCards } from "./OpenSideHud";
import { FullMap, Minimap } from "./OpenMap";
import { freshStoryRuntime } from "./story-runtime";
import { ENDING } from "./story-view";

declare global {
  interface Window {
    __owReady?: boolean;
    __owPlay?: PlayRuntime;
  }
}

const FAR = 1600;
/** Frames that draw every instanced set once before the view counts as ready. */
const WARM_FRAMES = 3;

interface Live {
  calls: number;
  tris: number;
  frameMs: number;
  x: number;
  y: number;
  z: number;
}

function Scene({ data, settings, look, focus, onReady, children }: { data: WorldData; settings: OpenSettings; look: WorldLook; focus: { x: number; z: number }; onReady: () => void; children: (onBuilt: () => void) => ReactNode }) {
  /** The island's own parts are up; then the play's (the hero, foes, objects) are too; then it's all been shown. */
  const [phase, setPhase] = useState<"building" | "built" | "shown">("building");
  const onBuilt = useCallback(() => setPhase("built"), []);
  const onShown = useCallback(() => setPhase("shown"), []);
  const onStage = useCallback((share: number) => reportLoad("world", 0.5 + 0.36 * share), []);
  const onReveal = useCallback((share: number) => reportLoad("world", 0.88 + 0.1 * share), []);
  const sets = useMemo(() => new CullRegistry(), []);
  const view = useMemo(() => new CullView(), []);
  const shared = useMemo(makeSharedUniforms, []);
  const warm = useRef(0);
  // After the camera (priority -1): what each set draws this frame, from this frame's view.
  useFrame((state) => {
    if (settings.ambientMotion) shared.uTime.value = state.clock.elapsedTime;
    view.update(state.camera);
    sets.update(view);
    // The first frames draw every instanced set (one instance each), so their programs, and
    // their shadow's, compile behind the loading screen rather than mid-flight.
    if (phase === "shown" && warm.current < WARM_FRAMES) {
      warm.current += 1;
      state.scene.traverse((object) => {
        const mesh = object as InstancedMesh;
        if (mesh.isInstancedMesh && !mesh.visible) {
          mesh.visible = true;
          mesh.count = 1;
        }
      });
    }
  });
  return (
    <>
      <IslandSky look={look} focus={focus} panorama={settings.panorama} reflections={settings.reflections} shadows={settings.shadows} shadowSize={settings.shadowMapSize || 1024} sets={sets} settled={phase === "shown"} />
      <Reveal built={phase !== "building"} finish={settings.finish} onShown={onShown} onShare={onReveal}>
        <Stages onShare={onStage}>
      <OpenTerrain chunks={data.chunks} surface={data.surface} field={data.chapter.world.field} level={data.chapter.world.waterMilli / 1000} settings={settings} sets={sets} />
      <OpenSea level={data.chapter.world.waterMilli / 1000} color={look.water.deep} settings={settings} field={data.chapter.world.field} />
      <OpenStructures chapter={data.chapter} settings={settings} sets={sets} places={data.places} focus={focus} later={phase === "shown"} />
      <OpenFoliage plants={data.plants} settings={settings} shared={shared} sets={sets} />
      <group ref={(g) => { if (g) leaveOutOfMirrors(g); }}>
        <OpenDressing chapter={data.chapter} surface={data.surface} settings={settings} sets={sets} />
      </group>
      {children(onBuilt)}
        </Stages>
      </Reveal>
      {phase === "shown" ? <Drawn onReady={onReady} /> : null}
    </>
  );
}

/** Calls onReady once the scene has drawn a few frames (everything has loaded and compiled by then). */
function Drawn({ onReady }: { onReady: () => void }) {
  const frames = useRef(0);
  useFrame(() => {
    frames.current += 1;
    if (frames.current === WARM_FRAMES + 5) onReady();
  });
  return null;
}

function nearestDistrict(chapter: campaign.ChapterWorld, x: number, z: number): string {
  return districtAt(chapter, x, z) ?? "Open country";
}

/** The view's yaw (input/mapping.ts convention) for a `?at=` yaw in degrees (0 looks north, 90 east). */
function viewYawFromDegrees(degrees: number): number {
  return Math.PI - (degrees * Math.PI) / 180;
}

/** A new game faces the rocket from the start. */
function startYaw(chapter: campaign.ChapterWorld): number {
  const aim = AIM_VECTORS[chapter.spawns.start.aim] ?? [0, -4096];
  return Math.atan2(aim[0], aim[1]);
}

/** The play runtime: you where the save left you (or at the start, or `?at=`), facing the way you did (the rocket, the `?at=` yaw). */
function createPlay(chapter: campaign.ChapterWorld, at: View | null, loaded: LoadedSave): PlayRuntime {
  const start = chapter.spawns.start;
  const walker = new OpenWalker(chapter, at ? at.x : start.x / 1000, at ? at.z : start.z / 1000, loaded.state);
  if (at) walker.teleport(at.x, at.z);
  const yaw = at ? viewYawFromDegrees(at.yaw) : loaded.note === "restored" ? facingOf(walker.body.yaw) : startYaw(chapter);
  const controller = new ManualController({ keyBindings: OPEN_KEY_BINDINGS, mouseBindings: OPEN_MOUSE_BINDINGS }, yaw);
  controller.pitch = -0.12;
  const spots = travelSpots(chapter);
  const runtime: PlayRuntime = {
    walker,
    controller,
    camera: new OpenChaseCamera(chapter.world, undefined, chapter.traversal),
    vehicles: { current: null },
    objects: { current: null },
    foes: { current: null },
    bosses: { current: null },
    audio: new OpenSoundscape(chapter),
    spots,
    paused: false,
    frozen: false,
    suspended: false,
    toasts: new ToastQueue(),
    reticle: { current: null },
    story: freshStoryRuntime(),
    outHold: 0,
    parked: -1,
    stats: { calls: 0, tris: 0, frameMs: 16.7, x: walker.curr.x, y: walker.curr.y, z: walker.curr.z, speed: 0, mode: walker.mode, kmh: 0, health: 0, vehicle: "", vehicleCalls: 0, objectCalls: 0, foeCalls: 0, bossCalls: 0, crewCalls: 0, crewSkinned: 0, textures: 0, geometries: 0, dpr: 1, tier: "", capped: false, frames: 0 },
    travel(index) {
      const spot = spots[index];
      if (!spot) return;
      // Fallen: back on your feet first.
      if (walker.state.player.dead) walker.respawn();
      walker.teleport(spot.x, spot.z);
      controller.yaw = spot.yaw;
      controller.pitch = -0.12;
      runtime.stats.x = walker.curr.x;
      runtime.stats.y = walker.curr.y;
      runtime.stats.z = walker.curr.z;
    },
  };
  return runtime;
}

/** Whose save the island is: there are no accounts, so everyone's is this one, in their own browser. */
const DEFAULT_OWNER = "local-playtest";

export default function OpenWorldView({ owner = DEFAULT_OWNER }: { owner?: string }) {
  // Before the first shader is built.
  useState(() => setLight(ISLAND_LIGHT));
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const bench = params.get("bench") === "flythrough";
  const fly = bench || params.get("view") === "fly";
  const { quality } = useOpenQuality(params);
  const data = useIsland((chapter) => {
    // Where you start, and every lit beacon: you can travel to those straight away.
    const { state } = loadOpenSave(chapter, owner, browserStorage());
    const metres = (at: { x: number; z: number }) => ({ x: at.x / 1000, z: at.z / 1000 });
    const start = parseAt(params.get("at")) ?? (fly ? defaultView() : metres(state.player.body));
    return { places: [start, ...travelBeacons(chapter, state).map((b) => metres(chapter.objects.beacons[b.index]!.spot))], cull: openSettings(quality).cull };
  });
  // The code's here; the building starts (island.ts reports the rest, then the scene).
  useEffect(() => reportLoad("world", 0.14), []);
  if (!data) return <main className="fixed inset-0 bg-surface-scene" />;
  return fly ? <FlyView params={params} bench={bench} data={data} /> : <WalkView params={params} owner={owner} data={data} />;
}

/**
 * The island's quality: after a GPU reset the lighter recovery preset; else `?tier=`, the
 * player's setting, and on "auto" low on a phone (device.ts openTier) or the GPU's tier.
 */
function useOpenQuality(params: URLSearchParams): { quality: QualityPreset; phone: boolean; recovering: boolean } {
  const setting = useGameStore((s) => s.settings.quality);
  const detected = useGameStore((s) => s.detectedQuality);
  const recovering = useSyncExternalStore(subscribeGraphicsSafety, graphicsSafetyEnabled, () => false);
  const phone = useMemo(isPhone, []);
  const tier = openTier(params.get("tier"), setting, detected, phone);
  return { quality: recovering ? RECOVERY_QUALITY : QUALITY_PRESETS[tier], phone, recovering };
}

function useWorld(params: URLSearchParams, data: WorldData) {
  const { quality, phone, recovering } = useOpenQuality(params);
  const settings = useMemo(() => openSettings(quality), [quality]);
  const look = useMemo<WorldLook>(
    // (Without the finish nothing adds snap or glow to the picture, so it's exposed a little brighter.)
    () => ({ ...ISLAND_LOOK, fogDensity: settings.fogDensity, exposure: ISLAND_LOOK.exposure * (settings.finish ? 1 : 1.18) }),
    [settings.fogDensity, settings.finish],
  );
  return { quality, settings, look, data, phone, recovering };
}

/** How the view is paced and kept alive: the frame cap, a still view, a GPU reset's recovery. */
interface Pacing {
  /** The battery saver: about 30 frames a second. */
  capped: boolean;
  /** A menu or a card is up: the view is still, so about 15 frames a second (and the frame budget stops judging). */
  idle: boolean;
  onContextLost: () => void;
  onContextStalled: () => void;
  onContextDrawn: () => void;
}

const NO_GUARD = () => {};
/** The story's events a save follows too: a quest begun or moved on, an upgrade, a skin. */
const STORY_SAVE_EVENTS: ReadonlySet<campaign.WorldEventKind> = new Set<campaign.WorldEventKind>(["quest-start", "quest-stage", "quest-complete", "upgrade", "cosmetic", "cosmetic-equip", "dialogue-end"]);
const UNPACED: Pacing = { capped: false, idle: false, onContextLost: NO_GUARD, onContextStalled: NO_GUARD, onContextDrawn: NO_GUARD };

/**
 * Drives the Canvas (frameloop "never"): a frame every display frame, or with the battery saver
 * on about 30 a second (a 60, 90 or 120 Hz screen alike), or about 15 while the view is still.
 */
function FrameDriver({ capped, idle }: { capped: boolean; idle: boolean }) {
  const advance = useThree((s) => s.advance);
  const clock = useThree((s) => s.clock);
  const interval = idle ? IDLE_FRAME_MS : capped ? CAP_FRAME_MS : 0;
  useEffect(() => {
    let frame = 0;
    let last = Number.NEGATIVE_INFINITY;
    // The first frame's time step is one display frame, not the time since the page opened.
    clock.elapsedTime = performance.now() / 1000 - 1 / 60;
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      if (!frameDue(now, last, interval)) return;
      last = now;
      advance(now / 1000);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [advance, clock, interval]);
  return null;
}

function WorldCanvas({
  quality,
  settings,
  look,
  data,
  recovering,
  focus,
  start,
  pacing = UNPACED,
  onReady,
  children,
}: ReturnType<typeof useWorld> & { focus: { x: number; z: number }; start: { x: number; y: number; z: number }; pacing?: Pacing; onReady: () => void; children: (onBuilt: () => void) => ReactNode }) {
  // The context stays the same through quality changes (a GPU reset brings back this one).
  const [gl] = useState(() => ({ antialias: quality.antialias && !settings.finish, alpha: false, powerPreference: "high-performance" as const }));
  return (
    <Canvas
      camera={{ fov: 55, near: 0.5, far: FAR, position: [start.x, start.y, start.z] }}
      onCreated={({ camera }) => seeEverything(camera)}
      dpr={1}
      frameloop="never"
      shadows={settings.shadows ? "percentage" : false}
      gl={gl}
      style={{ position: "absolute", inset: 0, touchAction: "none" }}
    >
      <ReleaseSharedGpu />
      <FinishView settings={settings.finish} look={ISLAND_FINISH} extras={easedNow} />
      <FrameDriver capped={pacing.capped} idle={pacing.idle} />
      <GameplayPixelBudget maxDpr={settings.maxDpr} tier={quality.tier} budget={settings.pixelBudget} recovering={recovering} targetFps={pacing.capped ? 30 : 60} measuring={!pacing.idle} easing={settings.finish ? EASED.length - 1 : 0} />
      <ContextRecoveryGuard onLost={pacing.onContextLost} onStalled={pacing.onContextStalled} onDrawn={pacing.onContextDrawn} />
      <Suspense fallback={null}>
        <Scene data={data} settings={settings} look={look} focus={focus} onReady={onReady}>
          {children}
        </Scene>
      </Suspense>
    </Canvas>
  );
}

/** How long a save waits after what it follows (a chain of events saves once), and the timed save's period (ms of play). */
const SAVE_DELAY_MS = 400;
const AUTOSAVE_MS = 60_000;
/** Falling: the slow motion before the dim, and the dim (ms). */
const FALL_SLOW_MS = 1100;
const FADE_MS = 650;

/** Tashi's line the ending plays on the sheet (his recording's last), found in the chapter's dialogue. */
function endingLine(chapter: campaign.ChapterWorld): ShownLine | null {
  const st = chapter.story;
  if (!st) return null;
  const i = st.dialogue.lineIndex["tashi-replay:1"];
  const line = i === undefined ? undefined : st.dialogue.lines[i];
  if (!line) return null;
  const who = st.speakers[line.speaker];
  return { key: `ending:${line.id}`, speaker: line.speaker, name: who?.name ?? line.speaker, characterId: who?.characterId ?? null, text: line.text, via: line.via };
}

/** The chapter's end: none, the closing shot (and Tashi's line), the card. */
type EndingPhase = "none" | "shot" | "message" | "card";

/** On foot: you, the chase camera, the HUD, the pause menu and the beacon's; the save. */
function WalkView({ params, owner, data }: { params: URLSearchParams; owner: string; data: WorldData }) {
  const world = useWorld(params, data);
  const { settings } = world;
  const qualitySetting = useGameStore((s) => s.settings.quality);
  const updateSettings = useGameStore((s) => s.updateSettings);
  const [capped, setCapped] = useFrameCap(world.phone);
  const portrait = usePortraitPhone();
  const chapter = data.chapter;
  const at = useMemo(() => parseAt(params.get("at")), [params]);
  const storage = useMemo(browserStorage, []);
  const loaded = useMemo(() => loadOpenSave(chapter, owner, storage), [chapter, owner, storage]);
  const play = useMemo(() => createPlay(chapter, at, loaded), [chapter, at, loaded]);
  const focus = useMemo(() => ({ x: play.walker.curr.x, z: play.walker.curr.z }), [play]);
  const start = useMemo(() => ({ x: play.walker.curr.x, y: play.walker.curr.y + 3, z: play.walker.curr.z + 6 }), [play]);
  const hud = params.get("hud") !== "0";
  const debug = params.get("debug") === "1";
  const mode = useInputMode();
  const reduced = useReducedMotion();
  const [ready, setReady] = useState(false);
  const [paused, setPaused] = useState(false);
  const [beacon, setBeacon] = useState<{ index: number; lit: boolean } | null>(null);
  const [lit, setLit] = useState<readonly TravelBeacon[]>(() => travelBeacons(chapter, play.walker.state));
  const [fading, setFading] = useState(false);
  /** Fallen: the card is up (after the slow motion and the dim). */
  const [fell, setFell] = useState(false);
  /** The story: a conversation open, the workbench's sheet, the chapter's end, the journal (read when the menu opens). */
  const [talking, setTalking] = useState(false);
  const [workbench, setWorkbench] = useState(false);
  const [ending, setEnding] = useState<EndingPhase>("none");
  const [journal, setJournal] = useState<JournalData | null>(null);
  const tashiLine = useMemo(() => endingLine(chapter), [chapter]);
  // A GPU reset: the view restores itself (lighter graphics), else it's rebuilt (a new canvas),
  // else the panel offers a retry. Nothing moves meanwhile.
  const [failure, setFailure] = useState<SceneFailureKind | null>(null);
  const [sceneKey, setSceneKey] = useState(0);
  const [restoring, setRestoring] = useState(false);
  const [recoveries] = useState(() => new ContextRecoveryBudget());
  const onContextLost = useCallback(() => {
    recoveries.lost(performance.now());
    play.controller.releaseAll();
    play.walker.release();
    stopRumble();
    enableGraphicsSafety();
    setRestoring(true);
  }, [recoveries, play]);
  const onContextStalled = useCallback(() => {
    if (!recoveries.retry()) {
      setRestoring(false);
      setFailure("lost");
      return;
    }
    setSceneKey((key) => key + 1);
  }, [recoveries]);
  const onContextDrawn = useCallback(() => {
    recoveries.drawn(performance.now());
    setRestoring(false);
  }, [recoveries]);
  const onReady = useCallback(() => {
    setReady(true);
    reportLoad("world", 1);
    // A rebuilt canvas drew: the recovery is over.
    onContextDrawn();
  }, [onContextDrawn]);
  // It failed before it was drawn: the panel, not the loading screen.
  useEffect(() => {
    if (failure) reportLoad("world", 1);
  }, [failure]);
  const retry = useCallback(() => {
    if (failure === "chunk") {
      window.location.reload();
      return;
    }
    if (failure === "lost" || failure === "webgl") {
      enableGraphicsSafety();
      setRestoring(true);
    }
    recoveries.reset();
    setFailure(null);
    setSceneKey((key) => key + 1);
  }, [failure, recoveries]);
  // Upright on a phone, restoring the view, or the view failed: nothing moves (no menu needed).
  const suspended = portrait || restoring || failure !== null;
  // The game waits behind the loading screen too.
  const held = suspended || !ready;
  useEffect(() => {
    play.suspended = held;
    if (held) {
      play.controller.releaseAll();
      play.walker.release();
    }
  }, [play, held]);
  useEffect(() => {
    play.stats.tier = settings.tier;
    play.stats.capped = capped;
  }, [play, settings.tier, capped]);
  /** The full map (M, a pad's touchpad, a tap on the minimap): the game waits under it. */
  const [mapOpen, setMapOpen] = useState(false);
  // A lore entry or a skin (Boulder's turn-ins): its card once nothing else is up; the game waits under it.
  const reveal = useRevealCards(play, !ready || paused || beacon !== null || fell || suspended || workbench || ending !== "none" || mapOpen);
  const revealing = reveal.card !== null;
  const idle = paused || beacon !== null || fell || suspended || workbench || ending === "card" || revealing || mapOpen;
  const pacing = useMemo<Pacing>(() => ({ capped, idle, onContextLost, onContextStalled, onContextDrawn }), [capped, idle, onContextLost, onContextStalled, onContextDrawn]);
  // The pad is the hero's while you play; the menus' (PadMenuNavigator) while one is up.
  // (A conversation keeps it: OpenPlay reads the pad for the answers.)
  usePadGameplay(ready && !paused && beacon === null && !fading && !fell && !suspended && !workbench && ending !== "card" && !revealing && !mapOpen);
  // The island's sound: ducked under the menus, the cards and the rotate prompt.
  useOpenAudio(play.audio, ready, paused || beacon !== null || fell || suspended || workbench || ending === "card" || revealing || mapOpen, process.env.NODE_ENV !== "production" || debug);
  // A conversation: the music sits under it and the mouse is let go (to click the answers).
  const onTalking = useCallback(
    (on: boolean) => {
      setTalking(on);
      play.audio.setTalking(on);
      if (on) {
        stopRumble();
        releasePointerLock();
      }
    },
    [play],
  );
  // Fewer voices on the low tier.
  useEffect(() => play.audio.setVoiceScale(settings.voices), [play, settings.voices]);
  // HRTF panning only on the high tier (it costs a convolver per voice).
  useEffect(() => play.audio.setHrtf(settings.tier === "high"), [play, settings.tier]);

  /** Writes the island's save; a "Saved" toast unless quiet. */
  const save = useCallback(
    (quiet: boolean) => {
      const ok = writeOpenSave(chapter, owner, play.walker.state, loaded.progress, storage);
      if (ok && !quiet) play.toasts.push("Saved", performance.now());
      return ok;
    },
    [chapter, owner, play, loaded, storage],
  );

  const pause = useCallback(() => {
    play.paused = true;
    stopRumble();
    play.controller.releaseAll();
    play.walker.release();
    releasePointerLock();
    save(true);
    setLit(travelBeacons(chapter, play.walker.state));
    setJournal(journalOf(chapter, play.walker.state));
    setPaused(true);
  }, [play, save, chapter]);
  const resume = useCallback(() => {
    play.paused = false;
    setPaused(false);
  }, [play]);
  const onPointerLock = useCallback(
    (locked: boolean) => {
      // Esc lets go of the mouse: that's a pause (not when the fall's card, a conversation, a sheet or the ending took the mouse back).
      const story = play.walker.state.dialogue !== null || play.story.endingAt >= 0 || document.querySelector("dialog[open]") !== null;
      if (!locked && !play.paused && window.__owReady && !play.walker.state.player.dead && !story) pause();
    },
    [play, pause],
  );
  /** Fast travel to lit beacon k, facing it. */
  const fastTravel = useCallback(
    (k: number) => {
      if (play.walker.state.player.dead) play.walker.respawn();
      if (!play.walker.fastTravel(k)) return false;
      play.controller.yaw = facingOf(play.walker.body.yaw);
      play.controller.pitch = -0.12;
      play.stats.x = play.walker.curr.x;
      play.stats.y = play.walker.curr.y;
      play.stats.z = play.walker.curr.z;
      return true;
    },
    [play],
  );
  const openMap = useCallback(() => {
    stopRumble();
    play.controller.releaseAll();
    play.walker.release();
    releasePointerLock();
    setMapOpen(true);
  }, [play]);
  const closeMap = useCallback(() => setMapOpen(false), []);
  const restart = useCallback(() => {
    clearOpenSave(owner, storage);
    play.walker.load(campaign.createWorldState(chapter));
    play.controller.yaw = startYaw(chapter);
    play.controller.pitch = -0.12;
    play.stats.x = play.walker.curr.x;
    play.stats.y = play.walker.curr.y;
    play.stats.z = play.walker.curr.z;
    play.toasts.push("Chapter restarted", performance.now());
    setLit([]);
    play.story.endingAt = -1;
    setEnding("none");
    setWorkbench(false);
    resume();
  }, [owner, storage, play, chapter, resume]);

  useEffect(() => {
    if (!ready) return;
    window.__owReady = true;
    // What waited for the island to draw: the sounds heard everywhere (the vehicles: OpenPlay's `later`).
    play.audio.preloadEssentials();
    // Development builds, or ?debug=1 (a production build's perf runs): the runtime for scripts.
    if (process.env.NODE_ENV !== "production" || debug) {
      window.__owPlay = play;
      // And game-core's campaign (captures and perf scripts set the story up with it).
      (window as { __owCampaign?: unknown }).__owCampaign = campaign;
    }
    if (loaded.note === "corrupt") play.toasts.push("Your save couldn’t be read, so the island starts fresh", performance.now());
    if (loaded.note === "blocked") play.toasts.push("Saving is off in this browser", performance.now());
    // Escape (or a pad's Options or touchpad) pauses, over the fall's card too.
    const canPause = () => {
      const open = document.querySelector("dialog[open]");
      return !play.paused && (open === null || open.querySelector(`[${FELL_CARD_ATTR}]`) !== null);
    };
    // M (or a pad's touchpad) opens the full map while you play (not in a conversation, the ending, a menu or fallen).
    const canMap = () => !play.paused && document.querySelector("dialog[open]") === null && play.walker.state.dialogue === null && play.story.endingAt < 0 && !play.walker.state.player.dead;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Escape" && !e.repeat && canPause()) {
        e.preventDefault();
        pause();
      }
      if (e.code === "KeyM" && !e.repeat && !e.defaultPrevented && !e.altKey && !e.metaKey && !e.ctrlKey && canMap()) {
        e.preventDefault();
        openMap();
      }
    };
    const offMenu = onPadMenu((press) => {
      // The touchpad again (the map open) closes it.
      if (press === "map" && document.querySelector("dialog[open] [aria-roledescription='map']")) setMapOpen(false);
      else if (press === "map" && canMap()) openMap();
      else if (press === "pause" && canPause()) pause();
    });
    // The pad being played went: pause, so nobody's left running.
    const offPads = onPadChange((change) => {
      if (change.type === "disconnected" && change.wasActive && !play.paused) pause();
    });
    const onHidden = () => {
      if (document.visibilityState === "hidden" && !play.paused) pause();
      else if (document.visibilityState === "hidden") save(true);
    };
    const onBlur = () => {
      if (!play.paused) pause();
    };
    const onLeave = () => save(true);
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("blur", onBlur);
    window.addEventListener("pagehide", onLeave);
    return () => {
      offMenu();
      offPads();
      stopRumble();
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("pagehide", onLeave);
      if (window.__owPlay === play) window.__owPlay = undefined;
    };
  }, [ready, play, pause, save, loaded, debug, openMap]);

  // The sim's events: a save after what's worth one (and every minute of play), the beacon's
  // dialog after a rest; a fall: the slow motion (OpenPlay), then the dim and the card.
  useEffect(() => {
    if (!ready) return;
    const walker = () => play.walker;
    let seen = walker().seq;
    let due = -1;
    /** The save due follows only the story's events (a quest, a conversation, an upgrade): it says nothing. */
    let dueQuiet = true;
    let played = 0;
    let last = performance.now();
    let fallenAt = -1;
    let cardUp = false;
    const timer = window.setInterval(() => {
      const now = performance.now();
      const w = walker();
      let restedAt = -1;
      let litNow = false;
      let bench = false;
      let complete = false;
      for (const e of w.log) {
        if (e.seq <= seen) continue;
        if ((SAVE_EVENTS.has(e.kind) || STORY_SAVE_EVENTS.has(e.kind)) && due < 0) due = now + SAVE_DELAY_MS;
        if (SAVE_EVENTS.has(e.kind)) dueQuiet = false;
        if (e.kind === "rest") restedAt = e.index;
        if (e.kind === "beacon-lit") litNow = true;
        if (e.kind === "workbench-open") bench = true;
        if (e.kind === "chapter-complete") complete = true;
      }
      // The workbench's sheet (the game waits under it), and the chapter's end.
      if (bench) {
        releasePointerLock();
        setWorkbench(true);
      }
      if (complete && play.story.endingAt < 0) {
        play.story.endingAt = now;
        stopRumble();
        releasePointerLock();
        setEnding("shot");
      }
      seen = w.seq;
      if (!play.paused && !w.paused) played += now - last;
      last = now;
      if (due >= 0 && now >= due) {
        due = -1;
        played = 0;
        save(dueQuiet);
        dueQuiet = true;
      } else if (played >= AUTOSAVE_MS) {
        played = 0;
        save(false);
      }
      if (restedAt >= 0) {
        setLit(travelBeacons(chapter, w.state));
        setBeacon({ index: restedAt, lit: litNow });
      }
      // Fallen: no input; after the slow motion the view dims and the card comes up.
      const dead = w.state.player.dead;
      if (dead && fallenAt < 0) {
        fallenAt = now;
        play.frozen = true;
      }
      if (dead && !play.paused) {
        const since = now - fallenAt;
        if (since >= (reduced ? 0 : FALL_SLOW_MS)) setFading(true);
        if (!cardUp && since >= (reduced ? 0 : FALL_SLOW_MS + FADE_MS)) {
          cardUp = true;
          stopRumble();
          releasePointerLock();
          setFell(true);
        }
      }
      // Up again (a respawn, a restart, a travel from the pause menu): the card goes, the view comes back.
      if (!dead && fallenAt >= 0) {
        fallenAt = -1;
        cardUp = false;
        setFell(false);
        play.frozen = false;
        setFading(false);
      }
    }, 120);
    return () => {
      window.clearInterval(timer);
      play.frozen = false;
    };
  }, [ready, play, save, chapter, reduced]);

  // The ending: the closing shot, Tashi's line on the sheet, then the card; a press skips to the card.
  useEffect(() => {
    if (ending !== "shot" && ending !== "message") return undefined;
    const at = play.story.endingAt;
    const left = (s: number) => Math.max(0, at + s * 1000 - performance.now());
    const timers = [
      window.setTimeout(() => setEnding((p) => (p === "shot" ? "message" : p)), reduced ? 0 : left(ENDING.message)),
      window.setTimeout(() => setEnding("card"), reduced ? 1500 : left(ENDING.card)),
    ];
    const skip = (e: KeyboardEvent | PointerEvent) => {
      if (e instanceof KeyboardEvent && (e.repeat || e.code === "Escape")) return;
      if (performance.now() - at < 800) return;
      setEnding("card");
    };
    window.addEventListener("keydown", skip);
    window.addEventListener("pointerdown", skip);
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      window.removeEventListener("keydown", skip);
      window.removeEventListener("pointerdown", skip);
    };
  }, [ending, play, reduced]);
  useEffect(() => {
    if (ending === "card") save(true);
  }, [ending, save]);
  // The workbench: the camera turns to Lofi while its sheet is up.
  useEffect(() => {
    play.story.bench = workbench;
  }, [play, workbench]);
  const closeWorkbench = useCallback(() => setWorkbench(false), []);
  /** Keep exploring: the card goes, the camera comes back to you, free roam goes on. */
  const keepExploring = useCallback(() => {
    play.story.endingAt = -1;
    setEnding("none");
  }, [play]);

  /** "Respawn at <beacon>": up at the beacon you rested at last (the fights you were in reset), saved, and the view fades back in. */
  const respawn = useCallback(() => {
    const w = play.walker;
    w.respawn();
    play.controller.yaw = facingOf(w.body.yaw);
    play.controller.pitch = -0.12;
    play.stats.x = w.curr.x;
    play.stats.y = w.curr.y;
    play.stats.z = w.curr.z;
    save(true);
    play.toasts.push(w.state.respawn >= 0 ? `Back at the ${fellPlace(chapter, w.state)} beacon` : "Back at the crash site", performance.now());
    setFell(false);
  }, [play, save, chapter]);
  const place = fellPlace(chapter, play.walker.state);

  const beaconName = beacon ? (lit.find((b) => b.index === beacon.index)?.name ?? chapter.objects.beacons[beacon.index]?.name ?? "") : "";
  return (
    <main className="fixed inset-0 bg-surface-scene" data-graphics={failure ? "failed" : restoring ? "recovering" : "ready"} data-scene-attempt={sceneKey}>
      {failure === null ? (
        <SceneErrorBoundary key={sceneKey} onError={setFailure}>
          <WorldCanvas {...world} focus={focus} start={start} pacing={pacing} onReady={onReady}>
            {(onBuilt) => <OpenPlay runtime={play} settings={settings} focus={focus} castShadow={settings.shadows} blob={!settings.shadows} reducedMotion={reduced} onPointerLock={onPointerLock} later={ready} onBuilt={onBuilt} />}
          </WorldCanvas>
        </SceneErrorBoundary>
      ) : null}
      {hud && ready ? (
        <OpenHud
          runtime={play}
          chapter={chapter}
          tier={settings.tier}
          mode={mode}
          motion={reduced ? "reduce" : "full"}
          live={!paused && beacon === null && !fading && !fell && !suspended && !talking && !workbench && ending === "none" && !revealing && !mapOpen}
          debug={debug}
          onPause={pause}
          talking={talking || ending === "shot" || ending === "message"}
          tracker={<QuestTracker runtime={play} />}
          minimap={<Minimap hires={settings.tier !== "low"} runtime={play} onOpen={openMap} />}
          compass={<Compass runtime={play} />}
          layer={<StoryLayer runtime={play} touch={mode === "touch"} />}
        />
      ) : null}
      {hud && ready ? <OpenDialogue runtime={play} mode={mode} reduced={reduced} ending={ending === "message" ? tashiLine : null} onTalking={onTalking} /> : null}
      {restoring && failure === null ? (
        <p role="status" className={cx(ui.panelOverlay, "pointer-events-none absolute inset-x-4 top-20 mx-auto w-fit max-w-sm rounded-2xl px-4 py-3 text-center text-sm font-semibold text-pretty text-text-primary")}>
          Restoring the island with lighter graphics…
        </p>
      ) : null}
      {failure !== null ? <SceneFailurePanel kind={failure} onRetry={retry} onLeave={() => (window.location.href = "/")} /> : null}
      <div aria-hidden="true" className={cx("pointer-events-none absolute inset-0 bg-surface-scene", fading ? (fell ? "opacity-40" : "opacity-70") : "opacity-0", !reduced && "transition-opacity duration-[650ms] ease-out")} />
      <OpenFell open={fell && !paused} place={place} beacon={play.walker.state.respawn >= 0} onRespawn={respawn} />
      <OpenPause
        open={paused}
        spots={play.spots}
        current={paused ? districtAt(chapter, play.stats.x, play.stats.z) : null}
        beacons={lit}
        canTravel={paused && canFastTravel(play.walker.state)}
        onResume={resume}
        onTravel={(index) => {
          play.travel(index);
          resume();
        }}
        onFastTravel={(k) => {
          if (fastTravel(k)) resume();
        }}
        onLeave={() => {
          save(true);
          window.location.href = "/";
        }}
        onRestart={restart}
        quality={qualitySetting}
        tier={settings.tier}
        onQuality={(quality: QualitySetting) => updateSettings({ quality })}
        capped={capped}
        onCapped={setCapped}
        journal={journal}
      />
      <OpenWorkbench open={workbench && !paused} walker={play.walker} onClose={closeWorkbench} />
      <RevealDialog card={reveal.card} chapter={chapter} onClose={reveal.close} />
      <FullMap
        open={mapOpen && !paused}
        onClose={closeMap}
        runtime={play}
        hires={settings.tier !== "low"}
        travelBlock={mapOpen ? travelBlock(play.walker.state) : null}
        onTravel={(k) => {
          if (fastTravel(k)) setMapOpen(false);
        }}
      />
      <OpenChapterEnd
        open={ending === "card" && !paused}
        seconds={play.walker.state.tick / chapter.world.rules.tickHz}
        completion={ending === "card" ? campaign.completion(chapter, play.walker.state).percent : null}
        onKeepExploring={keepExploring}
        onLeave={() => {
          save(true);
          window.location.href = "/";
        }}
      />
      <OpenBeacon
        open={beacon !== null}
        name={beaconName}
        lit={beacon?.lit ?? false}
        beacons={lit}
        onTravel={(k) => {
          if (fastTravel(k)) setBeacon(null);
        }}
        onClose={() => setBeacon(null)}
      />
    </main>
  );
}

function FlyCamera({ onBuilt, ...props }: { onBuilt: () => void } & ComponentProps<typeof OpenCamera>) {
  useEffect(onBuilt, [onBuilt]);
  return <OpenCamera {...props} />;
}

/** The free-fly camera (?view=fly) and the flythrough benchmark (?bench=flythrough). */
function FlyView({ params, bench, data }: { params: URLSearchParams; bench: boolean; data: WorldData }) {
  const world = useWorld(params, data);
  const { settings } = world;
  const hud = params.get("hud") !== "0";
  const start = useMemo(() => parseAt(params.get("at")) ?? defaultView(), [params]);
  const focus = useMemo(() => ({ x: start.x, z: start.z }), [start]);
  const live = useMemo<Live>(() => ({ calls: 0, tris: 0, frameMs: 16.7, x: start.x, y: start.y, z: start.z }), [start]);
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => {
    setReady(true);
    reportLoad("world", 1);
  }, []);
  const readout = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (!ready) return;
    window.__owReady = true;
    let fps = 60;
    const timer = window.setInterval(() => {
      fps += (1000 / Math.max(1, live.frameMs) - fps) * 0.5;
      const text = `${settings.tier} · ${Math.round(fps)} fps · ${live.calls} calls · ${Math.round(live.tris / 1000)}k triangles · ${nearestDistrict(data.chapter, live.x, live.z)} (${Math.round(live.x)}, ${Math.round(live.y)}, ${Math.round(live.z)})`;
      if (readout.current) readout.current.textContent = text;
      window.__owStats = { calls: live.calls, tris: live.tris, fps: Math.round(fps), x: live.x, y: live.y, z: live.z };
    }, 250);
    return () => window.clearInterval(timer);
  }, [ready, live, settings.tier, data]);

  return (
    <main className="fixed inset-0 bg-surface-scene">
      <WorldCanvas {...world} focus={focus} start={start} onReady={onReady}>
        {(onBuilt) => <FlyCamera onBuilt={onBuilt} chapter={data.chapter} start={start} bench={bench} tier={settings.tier} focus={focus} stats={live} />}
      </WorldCanvas>
      {hud && ready ? (
        <div className="pointer-events-none absolute start-3 top-3 flex max-w-[calc(100%-1.5rem)] flex-col gap-1 rounded-lg bg-surface-overlay px-3 py-2 text-sm text-text-primary">
          <p ref={readout} className="tabular-nums [overflow-wrap:anywhere]">
            {settings.tier}
          </p>
          <p className="text-text-secondary">{bench ? "Flying the benchmark route…" : "Move with WASD or the arrows, drag to look, Shift to go fast, Q and E to go down and up."}</p>
        </div>
      ) : null}
    </main>
  );
}

/** Why fast travel can't go now (the full map says so), null when it can. */
function travelBlock(state: campaign.CampaignWorldState): string | null {
  if (canFastTravel(state)) return null;
  if (state.trial.active) return "Finish or quit the trial to travel.";
  if (state.player.mode === "drive") return "Get out to travel: fast travel goes on foot.";
  return "Stand on solid ground to travel.";
}
