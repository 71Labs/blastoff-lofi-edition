"use client";

/**
 * Render-only game feel inside the battle Canvas:
 *
 * - Hit-stop: on a knockdown you land or take, the picture holds for HIT_STOP_MS after the
 *   impact frame (hit-stop.ts). BattlePicture draws the scene, through the tier's finish if it
 *   has one, and skips those frames. The sim, the clock and the HUD never stop. Off with reduced
 *   motion.
 * - Edge markers: projects your rocket's pad (while you carry fuel) and the nearest loose
 *   fuel out of view into ui/hud/edge-markers' frame, for the HUD's EdgeMarkers to draw.
 *
 * Nothing here allocates per frame.
 */
import { baseOf } from "@lofi/game-core";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { Vector3 } from "three";
import { ACTOR_DISPLAY } from "../actors/display";
import { ARENA_FINISH } from "../arena/look";
import { FinishView } from "../scene/FinishView";
import type { FinishSettings } from "../scene/finish";
import type { RenderFrame, WorldVec3 } from "../contracts";
import { getActiveLoop, renderFrameRef, useBattleEvents, useGameStore, useReducedMotion } from "../session";
import {
  FUEL_MARKERS,
  FUEL_MARKER_LIFT,
  FUEL_MARKER_RADIUS,
  HOME_MARKER_LIFT,
  NearestPicker,
  createEdgeBox,
  hideMarkers,
  markerBox,
  markerFrame,
  markersWanted,
  placeMarker,
  publishMarkers,
} from "../ui/hud/edge-markers";
import { CARRY_LIMIT, HIT_STOP_MS, hitStopFor } from "../ui/hud/feel-model";
import { nodeToWorld } from "../world/coords";
import { HitStop } from "./hit-stop";

/** Runs after the camera rig (-0.25) has placed this frame's camera, before the draw. */
const MARKER_PRIORITY = 0;
/** Within this ground distance of the pad you're banking: no marker. */
const ON_PAD_METRES = 2.5;

/** The scene, held for a beat on your knockdowns. */
export function BattlePicture({ settings }: { settings: FinishSettings | null }) {
  const reducedMotion = useReducedMotion();
  const stop = useMemo(() => new HitStop(), []);
  const holds = !reducedMotion;

  useEffect(() => {
    stop.enabled = holds;
    if (!holds) stop.reset();
  }, [stop, holds]);

  useBattleEvents((event) => {
    if (event.kind !== "knockdown") return;
    const loop = getActiveLoop();
    if (!loop) return;
    if (hitStopFor(event, { playerTeam: loop.setup.playerTeam, controlledSlot: loop.controlledSlot })) stop.trigger(performance.now(), HIT_STOP_MS);
  });

  return <FinishView settings={settings} look={ARENA_FINISH} hold={stop} />;
}

/** The actor the player drives (team * 3 + slot), or -1. */
function controlledIndex(frame: RenderFrame): number {
  for (let i = 0; i < frame.actors.length; i += 1) if (frame.actors[i]!.controlled) return i;
  return -1;
}

export function MarkerProjector() {
  const camera = useThree((state) => state.camera);
  const width = useThree((state) => state.size.width);
  const height = useThree((state) => state.size.height);
  const playerTeam = useGameStore((state) => state.battle?.playerTeam ?? 0);
  const scratch = useMemo(
    () => ({
      view: new Vector3(),
      box: createEdgeBox(),
      pad: { x: 0, y: 0, z: 0 } as WorldVec3,
      picker: new NearestPicker(FUEL_MARKERS),
    }),
    [],
  );

  useEffect(() => {
    nodeToWorld(baseOf(playerTeam), scratch.pad);
  }, [playerTeam, scratch]);

  useEffect(() => {
    markerBox(width, height, scratch.box);
  }, [width, height, scratch]);

  // Nothing points anywhere once the battle scene goes.
  useEffect(
    () => () => {
      hideMarkers(markerFrame);
      publishMarkers();
    },
    [],
  );

  useFrame(() => {
    if (!markersWanted()) return;
    const frame = renderFrameRef.current;
    const index = frame.status === "live" ? controlledIndex(frame) : -1;
    const actor = index >= 0 ? frame.actors[index] : undefined;
    if (!actor || actor.knocked) {
      hideMarkers(markerFrame);
      publishMarkers();
      return;
    }
    const drawn = ACTOR_DISPLAY.visible[index] === 1;
    const px = drawn ? ACTOR_DISPLAY.x[index]! : actor.position.x;
    const pz = drawn ? ACTOR_DISPLAY.z[index]! : actor.position.z;
    camera.updateMatrixWorld();
    const view = camera.matrixWorldInverse;
    const p00 = camera.projectionMatrix.elements[0]!;
    const p11 = camera.projectionMatrix.elements[5]!;
    const { box, pad, picker } = scratch;
    const v = scratch.view;

    // Your pad, while you carry fuel and aren't standing on it.
    const home = markerFrame.home;
    const padDistance = Math.hypot(pad.x - px, pad.z - pz);
    home.visible = actor.carrying > 0 && padDistance > ON_PAD_METRES;
    if (home.visible) {
      v.set(pad.x, pad.y + HOME_MARKER_LIFT, pad.z).applyMatrix4(view);
      placeMarker(v.x, v.y, v.z, p00, p11, width, height, box, home);
      home.distance = padDistance;
    }

    // The nearest loose fuel out of view, while you have room to carry it.
    picker.reset();
    if (actor.carrying < CARRY_LIMIT) {
      for (let i = 0; i < frame.fuel.length; i += 1) {
        const cell = frame.fuel[i]!;
        const distance = Math.hypot(cell.position.x - px, cell.position.z - pz);
        if (distance > FUEL_MARKER_RADIUS) continue;
        v.set(cell.position.x, cell.position.y + FUEL_MARKER_LIFT, cell.position.z).applyMatrix4(view);
        if (onScreen(v.x, v.y, v.z, p00, p11)) continue;
        picker.offer(i, distance);
      }
    }
    for (let k = 0; k < FUEL_MARKERS; k += 1) {
      const slot = markerFrame.fuel[k]!;
      slot.visible = k < picker.size;
      if (!slot.visible) continue;
      const cell = frame.fuel[picker.index[k]!]!;
      v.set(cell.position.x, cell.position.y + FUEL_MARKER_LIFT, cell.position.z).applyMatrix4(view);
      placeMarker(v.x, v.y, v.z, p00, p11, width, height, box, slot);
      slot.distance = picker.distance[k]!;
    }
    publishMarkers();
  }, MARKER_PRIORITY);

  return null;
}

/** In front of the camera and on screen (a little in from the edges): the cell itself shows, so no marker. */
function onScreen(vx: number, vy: number, vz: number, p00: number, p11: number): boolean {
  if (vz >= -0.05) return false;
  const sx = ((vx * p00) / -vz + 1) * 0.5;
  const sy = (1 - (vy * p11) / -vz) * 0.5;
  return sx >= 0.04 && sx <= 0.96 && sy >= 0.06 && sy <= 0.96;
}
