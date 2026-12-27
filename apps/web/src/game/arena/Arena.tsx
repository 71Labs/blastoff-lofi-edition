"use client";

/**
 * The battle arena, "the Frozen Lake": everything static in the 3v3 scene, built from ARENA_LAYOUT.
 *
 *   ArenaSky           screen-space sky: the painted mountains, by view direction
 *   ArenaLights        hemisphere, a low warm sun (shadows on medium and high), a cool fill and
 *                      a back light that turns with the camera
 *   ArenaSurroundings  the frozen lake the floor stands in, ice cliffs, a frozen waterfall, pines
 *                      and the yetis' camp on the far bank: 2 draw calls (3 on high)
 *   ArenaKit           packed-snow floor, plank ramps, ice walls and pillars, icicles, timber
 *                      railings (seven merged meshes)
 *   ArenaProps         rockets, pads, spawners, lanterns, flags, deposit and spawner glows (react
 *                      to the match); with "full" decor, crates, ice blocks, a campfire, snow walls
 *   ArenaDressing      snow-heaped boxes of pines and ice, poles strung with prayer flags, timber
 *                      gantries, team flags, string lights, birds, falling snow and rocket steam
 *
 * Nothing here goes through React state per frame.
 *
 * The battle's camera reads the rockets and the tier's settings from here too.
 */
import { useLoader } from "@react-three/fiber";
import { Suspense, useMemo } from "react";
import { TextureLoader } from "three";
import { preloadModel } from "../actors/use-model";
import type { ArenaProps } from "../contracts";
import { useReducedMotion } from "../session";
import { ArenaKit, KIT_TEXTURE_URLS } from "./ArenaKit";
import { ArenaDressing } from "./ArenaDressing";
import { ARENA_MODEL_URLS, ArenaProps as Props } from "./ArenaProps";
import { ArenaLights, ArenaSky, makeBackdropUniforms } from "./ArenaSky";
import { ArenaSurroundings } from "./ArenaSurroundings";
import { ARENA_COLORS, arenaSettings } from "./config";
import { ARENA_HAZE, ARENA_LIGHT } from "./look";

export { getRocketLift } from "./anchors";
export { arenaSettings } from "./config";

export function Arena({ quality }: ArenaProps) {
  const settings = useMemo(() => arenaSettings(quality), [quality]);
  const reducedMotion = useReducedMotion();
  const backdrop = useMemo(() => makeBackdropUniforms(), []);

  return (
    <>
      <color attach="background" args={[ARENA_COLORS.clear]} />
      {/* The air (scene/light.ts reads its density; the colours are in look.ts). */}
      <fogExp2 attach="fog" args={[ARENA_LIGHT.haze, ARENA_HAZE]} />
      <ArenaSky settings={settings} uniforms={backdrop} />
      <ArenaLights settings={settings} />
      <ArenaSurroundings settings={settings} backdrop={backdrop} still={reducedMotion} />
      <Suspense fallback={null}>
        <ArenaKit settings={settings} />
        <Props settings={settings} reducedMotion={reducedMotion} />
      </Suspense>
      {/* Built in code: these load nothing, so they never suspend. */}
      <ArenaDressing settings={settings} reducedMotion={reducedMotion} />
    </>
  );
}

let preloaded = false;

/**
 * Starts downloading the arena's GLBs and kit textures (about half a megabyte) so the
 * arena appears with the first battle frame. Safe to call more than once. Runs by itself
 * when this module is imported in a browser, which happens when preloadBattle() warms the
 * battle chunk on the squad screen.
 */
function preloadArena(): void {
  if (preloaded || typeof window === "undefined") return;
  preloaded = true;
  try {
    preloadModel(ARENA_MODEL_URLS);
    useLoader.preload(TextureLoader, KIT_TEXTURE_URLS);
  } catch (error) {
    // Preloading is an optimisation; the arena still loads on mount.
    preloaded = false;
    console.warn("Arena preload skipped", error);
  }
}

preloadArena();
