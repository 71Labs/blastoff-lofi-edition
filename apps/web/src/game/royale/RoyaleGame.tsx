"use client";

/**
 * One Royale match: you and nineteen others drop onto the island, find guns that shoot snow, keep
 * inside the blizzard and try to be the last one standing. Owns the match (session/royale-loop.ts)
 * and your controls, and puts the 3D scene under the HUD.
 *
 * - It waits behind the drop screen until "Drop in" (on a computer that click also takes the mouse).
 *   Picking a landing spot or a yeti there rebuilds the waiting match with the same seed.
 * - Escape, P, the pause button, the tab going away or the pad disconnecting pause it, and the whole
 *   map (M, or the minimap) stops the clock while it's open: you only play the computer.
 * - Out, or the last one in: a moment later the results. "Play again" starts a new match on the same
 *   canvas, landing where you picked last.
 *
 * `?seed=` replays a match, `?tier=low|medium|high` picks the graphics. In development window.__royale
 * drives the match for scripts. It reads window and WebGL: load it with ssr off (RoyaleApp.tsx).
 */
import { royale } from "@lofi/game-core";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { finishRanked, isRanked, prepareRanked, recordMatch, takeRankedSeed, useAccount } from "../account";
import { SceneErrorBoundary, SceneFailurePanel, type SceneFailureKind } from "../battle/SceneFailure";
import { ContextRecoveryBudget } from "../battle/context-recovery";
import type { CharacterId } from "../contracts";
import { ManualController, onPadChange, onPadMenu, releasePointerLock, requestBattlePointerLock, stopRumble } from "../input";
import { useOpenQuality } from "../open-world/use-open-quality";
import { useReducedMotion } from "../session";
import { enableGraphicsSafety } from "../session/graphics-budget";
import { GameplaySurface } from "../ui/GameplaySurface";
import { useInputMode } from "../ui/hud/use-manual";
import { reportLoad } from "../ui/load-progress";
import { RoyaleHud } from "./hud/RoyaleHud";
import { landingPoints, type LandingPoint } from "./hud/map-model";
import { RoyaleResults, royaleMatchResult, type RoyaleMatchResult } from "./results";
import RoyaleScene, { type RoyaleStats } from "./scene/RoyaleScene";
import { GunInput } from "./session/gun-input";
import { readRoyalePick, saveRoyalePick } from "./session/royale-characters";
import { ROYALE_KEY_BINDINGS, randomRoyaleSeed, vehicleYaw } from "./session/royale-logic";
import { RoyaleLoop } from "./session/royale-loop";

/** Knocked out, the results wait this long (the knockdown plays first); a win, a little less. ms. */
const RESULTS_DELAY_OUT_MS = 1600;
const RESULTS_DELAY_OVER_MS = 900;

/** The view starts looking a little down at the island from the rocket. */
const START_PITCH = -0.32;

function parseSeed(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const seed = Number(value);
  return Number.isSafeInteger(seed) ? seed >>> 0 : null;
}

/** The view's yaw for a new match: from the rocket toward where you'll land. */
function aimAtLanding(controller: ManualController, loop: RoyaleLoop): void {
  const me = loop.player;
  controller.yaw = Math.atan2(me.landX, me.landZ);
  controller.pitch = START_PITCH;
}

export interface RoyaleDevHook {
  loop: RoyaleLoop;
  /** Your controller (its yaw and pitch are the view). */
  controller: ManualController;
  /** The guns' own controls (aim in, reload, switch), as the touch buttons press them. */
  gun: GunInput;
  start(): void;
  pause(): void;
  resume(): void;
  fastForward(ticks: number): number;
  setAutopilot(difficulty: "easy" | "medium" | "hard" | null): void;
  setTimeScale(scale: number): void;
  /** Put you at (x, z) metres on whatever is there, ground, deck or water (false where nobody can be, or while you drive). */
  teleport(x: number, z: number): boolean;
  /** The match's cars (metres): its kind, where each is, its world yaw, health, driver (an entrant index or null) and whether it's wrecked. */
  vehicles(): { id: number; kind: string; x: number; y: number; z: number; yaw: number; heading: number; speed: number; health: number; driver: number | null; wrecked: boolean }[];
  /** The island's ladders (metres): where each stands, the way its face looks, its foot and top heights, and its head on the top. */
  ladders(): { id: string; kind: string; x: number; z: number; facing: number; bottom: number; top: number; headX: number; headZ: number }[];
  /** Put a loaded gun in your hands: a class ("pistol", "smg", "assault", "shotgun", "sniper") and a rarity 0..3, with a full reserve. */
  give(gun: string, tier?: number): boolean;
  /** Pick a landing spot (a world().dropPoints index) or null for the crowd, as the drop map does. */
  pickLanding(index: number | null): void;
  openMap(): void;
  closeMap(): void;
  stats: RoyaleStats | null;
  sceneReady: boolean;
}

declare global {
  interface Window {
    __royale?: RoyaleDevHook;
  }
}

export default function RoyaleGame() {
  const params = useSearchParams();
  const router = useRouter();
  const fixedSeed = useMemo(() => parseSeed(params.get("seed")), [params]);
  const showStats = params.get("stats") === "1" || process.env.NODE_ENV !== "production";
  const graphics = useOpenQuality(params);
  const reducedMotion = useReducedMotion();
  const mode = useInputMode();

  const [character, setCharacter] = useState<CharacterId>(() => readRoyalePick());
  const characterRef = useRef(character);
  characterRef.current = character;
  const pickCharacter = useCallback((id: CharacterId) => {
    setCharacter(id);
    saveRoyalePick(id);
  }, []);

  const [loop, setLoop] = useState(() => new RoyaleLoop({ seed: fixedSeed ?? randomRoyaleSeed(), character }));
  const [controller] = useState(() => {
    const created = new ManualController({ keyBindings: ROYALE_KEY_BINDINGS }, 0);
    aimAtLanding(created, loop);
    return created;
  });
  const [gun] = useState(() => new GunInput());
  const [sceneReady, setSceneReady] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [landing, setLanding] = useState<LandingPoint | null>(null);
  const mapOpenRef = useRef(false);
  const [failure, setFailure] = useState<SceneFailureKind | null>(null);
  const [sceneKey, setSceneKey] = useState(0);
  const [restoring, setRestoring] = useState(false);
  const [recoveries] = useState(() => new ContextRecoveryBudget());
  const stats = useRef<RoyaleStats | null>(null);
  const loopRef = useRef(loop);
  loopRef.current = loop;
  const pauseOpenRef = useRef(false);
  const desktop = mode === "desktop";

  const goHome = useCallback(() => router.push("/hub"), [router]);

  const start = useCallback(() => {
    const current = loopRef.current;
    if (!sceneReady || current.status !== "ready") return;
    current.start();
    if (desktop) requestBattlePointerLock();
  }, [sceneReady, desktop]);

  const pause = useCallback(() => {
    const current = loopRef.current;
    // Knocked out, there's nothing to pause: the end card is up. The full map already holds it.
    if (current.status !== "live" || current.player.stage === "out" || pauseOpenRef.current || mapOpenRef.current) return;
    pauseOpenRef.current = true;
    current.setPaused(true);
    stopRumble();
    releasePointerLock();
    setPauseOpen(true);
  }, []);

  const resume = useCallback(() => {
    if (!pauseOpenRef.current) return;
    pauseOpenRef.current = false;
    loopRef.current.setPaused(false);
    setPauseOpen(false);
    if (desktop) requestBattlePointerLock();
  }, [desktop]);

  /** Swaps in a new waiting match (the scene and the HUD follow the loop). */
  const replaceLoop = useCallback(
    (next: RoyaleLoop) => {
      controller.releaseAll();
      gun.releaseAll();
      aimAtLanding(controller, next);
      loopRef.current.dispose();
      loopRef.current = next;
      setLoop(next);
    },
    [controller, gun],
  );

  const playAgain = useCallback(() => {
    pauseOpenRef.current = false;
    mapOpenRef.current = false;
    setPauseOpen(false);
    setMapOpen(false);
    replaceLoop(new RoyaleLoop({ seed: takeRankedSeed("royale") ?? randomRoyaleSeed(), drop: landing?.index ?? null, character: characterRef.current }));
  }, [replaceLoop, landing]);

  /** The drop map's pick: rebuild the waiting match with your landing (same seed). */
  const pickLanding = useCallback(
    (point: LandingPoint | null) => {
      setLanding(point);
      const current = loopRef.current;
      if (current.status !== "ready" || current.drop === (point?.index ?? null)) return;
      replaceLoop(new RoyaleLoop({ seed: current.seed, drop: point?.index ?? null, character: characterRef.current }));
    },
    [replaceLoop],
  );

  // Signed in, the waiting match becomes a ranked one: the server's seed, before you drop.
  const accountId = useAccount().account?.id;
  useEffect(() => {
    if (!accountId || fixedSeed !== null) return;
    void prepareRanked("royale").then(() => {
      const current = loopRef.current;
      if (current !== loop || current.status !== "ready" || isRanked(current.seed)) return;
      const seed = takeRankedSeed("royale");
      if (seed !== null) replaceLoop(new RoyaleLoop({ seed, drop: current.drop, character: characterRef.current }));
    });
  }, [accountId, fixedSeed, loop, replaceLoop]);

  // Another yeti picked on the drop screen: rebuild the waiting match with that character.
  useEffect(() => {
    const current = loopRef.current;
    if (current.status !== "ready" || current.characters[current.playerIndex] === character) return;
    replaceLoop(new RoyaleLoop({ seed: current.seed, drop: current.drop, character }));
  }, [character, replaceLoop]);

  const openMap = useCallback(() => {
    const current = loopRef.current;
    if (current.status !== "live" || current.player.stage === "out" || pauseOpenRef.current || mapOpenRef.current) return;
    mapOpenRef.current = true;
    current.setPaused(true);
    stopRumble();
    releasePointerLock();
    setMapOpen(true);
  }, []);

  const closeMap = useCallback(() => {
    if (!mapOpenRef.current) return;
    mapOpenRef.current = false;
    loopRef.current.setPaused(false);
    setMapOpen(false);
    if (desktop) requestBattlePointerLock();
  }, [desktop]);

  // Pause on Escape (the pointer lock letting go), P, and the tab going to the background.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      if (document.querySelector("dialog[open]")) return;
      if (event.key === "Escape" || event.key === "p" || event.key === "P") {
        if (loopRef.current.status === "live") {
          event.preventDefault();
          pause();
        }
      } else if (event.key === "m" || event.key === "M") {
        if (loopRef.current.status === "live") {
          event.preventDefault();
          openMap();
        }
      }
    };
    let locked = false;
    const onLockChange = () => {
      const now = document.pointerLockElement !== null;
      // Letting go of the lock for the full map isn't a pause.
      if (locked && !now && !mapOpenRef.current) pause();
      locked = now;
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") pause();
    };
    // A pad: Options pauses, the touchpad opens the full map (and closes it again).
    const offMenu = onPadMenu((press) => {
      if (press === "map" && mapOpenRef.current) {
        closeMap();
        return;
      }
      if (document.querySelector("dialog[open]") || loopRef.current.status !== "live") return;
      if (press === "pause") pause();
      else openMap();
    });
    // The pad being played went: pause (pause() keeps to a live match).
    const offPads = onPadChange((change) => {
      if (change.type === "disconnected" && change.wasActive) pause();
    });
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerlockchange", onLockChange);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      offMenu();
      offPads();
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerlockchange", onLockChange);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [pause, openMap, closeMap]);

  // Leaving the match stops the pad's rumble.
  useEffect(() => () => stopRumble(), []);

  // Knocked out, or the match over: give the mouse back, then (after the knockdown) the
  // results, taken from the bodies as they stand and added to your record once.
  const [ending, setEnding] = useState<{ loop: RoyaleLoop; result: RoyaleMatchResult } | null>(null);
  useEffect(() => {
    let timer = 0;
    let done = false;
    const check = () => {
      const hud = loop.getHud();
      const out = hud.stage === "out";
      if (done || (!out && hud.status !== "over")) return;
      done = true;
      releasePointerLock();
      timer = window.setTimeout(
        () => {
          // The results card: the knockout's rumble has had its moment.
          stopRumble();
          const result = royaleMatchResult(loop.state, loop.characters);
          const place = result.placements[loop.playerIndex];
          if (place) recordMatch("royale", { place, knockouts: result.knockouts[loop.playerIndex] ?? 0, seed: result.seed });
          if (place) finishRanked(result.seed, { drop: loop.drop }, loop.inputs);
          setEnding({ loop, result });
        },
        out ? RESULTS_DELAY_OUT_MS : RESULTS_DELAY_OVER_MS,
      );
    };
    const off = loop.subscribe(check);
    check();
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [loop]);
  const results = ending?.loop === loop ? ending : null;

  // Dev builds: a handle for the headless run.
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    window.__royale = {
      loop,
      controller,
      gun,
      start,
      pause,
      resume,
      fastForward: (ticks) => loop.fastForward(ticks),
      setAutopilot: (difficulty) => loop.setAutopilot(difficulty),
      setTimeScale: (scale) => {
        loop.timeScale = Math.max(0.1, Math.min(32, scale));
      },
      teleport: (x, z) => loop.teleport(x, z),
      give: (cls, tier = 0) => {
        const index = royale.WEAPON_CLASSES.indexOf(cls as royale.WeaponClass);
        if (index < 0 || loop.player.stage !== "ground") return false;
        royale.giveWeapon(loop.state, loop.player, index, Math.max(0, Math.min(3, Math.round(tier))));
        return true;
      },
      vehicles: () =>
        loop.state.vehicles.map((v) => ({
          id: v.id,
          kind: v.kind,
          x: v.x / 1000,
          y: v.y / 1000,
          z: v.z / 1000,
          yaw: vehicleYaw(v.heading),
          heading: v.heading,
          speed: (v.speed * loop.state.rules.simHz) / 1000,
          health: v.health,
          driver: v.driver,
          wrecked: v.wreckedTick !== null,
        })),
      ladders: () =>
        royale.world().climbs.map((c) => ({
          id: c.id,
          kind: royale.world().structures[c.structureIndex]!.kind,
          x: c.ladder.x / 1000,
          z: c.ladder.z / 1000,
          facing: c.ladder.facing,
          bottom: c.ladder.bottom / 1000,
          top: c.ladder.top / 1000,
          headX: c.ladder.topX / 1000,
          headZ: c.ladder.topZ / 1000,
        })),
      pickLanding: (index) => pickLanding(index === null ? null : (landingPoints(royale.world())[index] ?? null)),
      openMap,
      closeMap,
      get stats() {
        return stats.current;
      },
      sceneReady,
    };
    return () => {
      if (window.__royale?.loop === loop) delete window.__royale;
    };
  }, [loop, controller, gun, start, pause, resume, sceneReady, pickLanding, openMap, closeMap]);

  const onContextLost = useCallback(() => {
    recoveries.lost(performance.now());
    loopRef.current.setBlocked(true);
    controller.releaseAll(); gun.releaseAll();
    enableGraphicsSafety();
    setSceneReady(false); setRestoring(true);
  }, [recoveries, controller, gun]);
  const onContextStalled = useCallback(() => {
    if (!recoveries.retry()) { setRestoring(false); setFailure("lost"); return; }
    setSceneKey(key => key + 1);
  }, [recoveries]);
  const onReady = useCallback(() => {
    loopRef.current.setBlocked(false);
    recoveries.drawn(performance.now());
    setSceneReady(true); setRestoring(false);
    reportLoad("royale", 1);
  }, [recoveries]);
  useEffect(() => {
    if (!failure) return;
    loopRef.current.setBlocked(true);
    // What went wrong is under the loading screen.
    reportLoad("royale", 1);
  }, [failure]);
  const onStats = useCallback((sample: RoyaleStats) => {
    stats.current = sample;
  }, []);

  return (
    <GameplaySurface className="relative h-dvh w-full overflow-hidden bg-surface-scene">
      <section aria-label="The island" data-graphics={failure ? "failed" : restoring ? "recovering" : "ready"} data-scene-attempt={sceneKey} className="absolute inset-0">
        {failure === null ? (
          <SceneErrorBoundary key={sceneKey} onError={setFailure}>
            <RoyaleScene
              loop={loop}
              controller={controller}
              gun={gun}
              graphics={graphics}
              reducedMotion={reducedMotion}
              paused={pauseOpen || mapOpen}
              onReady={onReady}
              onContextLost={onContextLost}
              onContextStalled={onContextStalled}
              onStats={showStats ? onStats : undefined}
            />
          </SceneErrorBoundary>
        ) : null}
      </section>
      <RoyaleHud
        loop={loop}
        controller={controller}
        gun={gun}
        mode={mode}
        motion={reducedMotion ? "reduce" : "full"}
        sceneReady={sceneReady}
        pauseOpen={pauseOpen}
        mapOpen={mapOpen}
        resultsOpen={results !== null}
        landing={landing}
        onPickLanding={pickLanding}
        character={character}
        onCharacter={pickCharacter}
        onStart={start}
        onPause={pause}
        onResume={resume}
        onLeave={goHome}
        onOpenMap={openMap}
        onCloseMap={closeMap}
      />
      {results ? (
        <RoyaleResults result={results.result} playerId={loop.playerIndex} onPlayAgain={playAgain} onHome={goHome} />
      ) : null}
      {restoring && !failure ? (
        <p role="status" className="pointer-events-none absolute inset-x-4 top-24 mx-auto max-w-sm rounded-2xl border-3 border-ink bg-surface-panel p-4 text-center font-bold">
          Restoring the island with lighter graphics…
        </p>
      ) : null}
      {failure !== null ? (
        <SceneFailurePanel
          kind={failure}
          onRetry={() => {
            if (failure === "chunk") {
              window.location.reload();
              return;
            }
            if (failure === "lost" || failure === "webgl") { enableGraphicsSafety(); setRestoring(true); }
            recoveries.reset();
            setFailure(null);
            setSceneReady(false);
            setSceneKey((key) => key + 1);
          }}
          onLeave={goHome}
        />
      ) : null}
    </GameplaySurface>
  );
}
