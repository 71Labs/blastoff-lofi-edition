"use client";
/** Draws the canvas's scene through the picture's finish (finish.ts) in place of the plain render. */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { HalfFloatType, WebGLRenderTarget, type Camera, type PerspectiveCamera, type Scene, type WebGLRenderer } from "three";
import { Finish, canFinish, type FinishExtras, type FinishLook, type FinishSettings } from "./finish";
import { LAMP_GAIN } from "./light";

/** How much brighter than their paint lamps burn when there's a film curve and bloom to take it. */
const LAMPS = 3.2;

/** Holds the picture still while it says no (a hit-stop). */
export interface Hold {
  shouldRender(nowMs: number): boolean;
}

/**
 * Readies every material in the scene, shown or hidden, for the way it will be drawn: the finish
 * takes plain light, the screen takes the film curve, and three builds a shader for each.
 */
export async function readyShaders(gl: WebGLRenderer, scene: Scene, camera: Camera, settings: FinishSettings | null): Promise<void> {
  const target = settings && canFinish(gl) ? new WebGLRenderTarget(1, 1, { type: HalfFloatType }) : null;
  const before = gl.getRenderTarget();
  if (target) gl.setRenderTarget(target);
  // (The shaders are asked for before this returns; only their finishing is waited for.)
  const ready = gl.compileAsync(scene, camera);
  if (target) gl.setRenderTarget(before);
  await ready.catch(() => {});
  target?.dispose();
}

/**
 * The one thing that draws the scene, so nothing draws it twice. `settings` null (the low tier), or
 * a GPU that can't: the plain render, straight to the screen. `extras` says, each frame, what the
 * finish draws of what it can do without (all of it, left out).
 */
export function FinishView({ settings, look, speed, hold, extras }: { settings: FinishSettings | null; look: FinishLook; speed?: { readonly current: number }; hold?: Hold; extras?: () => FinishExtras }) {
  const gl = useThree((s) => s.gl);
  const able = useMemo(() => canFinish(gl), [gl]);
  return settings && able ? <Finished settings={settings} look={look} speed={speed} hold={hold} extras={extras} /> : hold ? <Plain hold={hold} /> : null;
}

function Plain({ hold }: { hold: Hold }) {
  useFrame(({ gl, scene, camera }) => {
    if (hold.shouldRender(performance.now())) gl.render(scene, camera);
  }, 1);
  return null;
}

function Finished({ settings, look, speed, hold, extras }: { settings: FinishSettings; look: FinishLook; speed?: { readonly current: number }; hold?: Hold; extras?: () => FinishExtras }) {
  const gl = useThree((s) => s.gl);
  const finish = useMemo(() => new Finish(settings, look), [settings, look]);
  useEffect(() => () => finish.dispose(), [finish]);
  useEffect(() => {
    LAMP_GAIN.value = LAMPS;
    // Every pass counts toward the frame's draw calls, not just the last.
    const autoReset = gl.info.autoReset;
    gl.info.autoReset = false;
    return () => {
      LAMP_GAIN.value = 1;
      gl.info.autoReset = autoReset;
    };
  }, [gl]);
  // After the overlays read last frame's counts (the cameras' priorities), before the mirrors draw.
  useFrame(() => gl.info.reset(), -0.01);
  // Priority 1: after everything has moved, and r3f leaves the drawing to us.
  useFrame(({ scene, camera }) => {
    if (hold && !hold.shouldRender(performance.now())) return;
    finish.speed = speed?.current ?? 0;
    if (extras) finish.extras = extras();
    finish.render(gl, scene, camera as PerspectiveCamera);
  }, 1);
  return null;
}
