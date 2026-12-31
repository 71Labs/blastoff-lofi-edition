"use client";

/**
 * The six battle agents, their team markers and every fuel cell.
 *
 * - Each agent is its character's yeti (yeti.ts) with its own AnimationMixer, scaled to
 *   DISPLAY_HEIGHT. While the model loads, or if it fails to, a tinted capsule stands in.
 * - Animation follows each ActorFrame: idle, run (speed-matched), carrying (run legs +
 *   carry arms), deposit, hit, the knockdown fall and get-up, pickup and ramp-hop
 *   overlays, and victory/defeat at the end.
 * - Each character wears an overhead portrait badge (its HUD portrait). Team identity
 *   doesn't rely on colour: solid vs dashed ring decal, rounded-square vs round badge.
 *   Carried fuel floats above the badge with a count badge.
 *
 * Per-frame work happens in one useFrame (ActorsRuntime.update), never in React state.
 */
import { useFrame } from "@react-three/fiber";
import { Component, Suspense, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { Group } from "three";
import type { ActorsProps, CharacterId, QualityPreset } from "../contracts";
import { getCharacter } from "../data/roster";
import { dressedAs, useLookStore } from "../look/look-store";
import { ART } from "../ui/art-manifest";
import { useBattleEvents, useReducedMotion, useRenderFrameRef } from "../session";
import type { ActorController } from "./actor-controller";
import { ActorsRuntime } from "./actors-runtime";
import { SkinnedBody, StandInBody } from "./bodies";
import { characterTemplate } from "./character-clips";
import { FuelLayer } from "./fuel-layer";
import { TeamOverlays } from "./overlays";
import { useModel } from "./use-model";
import { YETI_URL, yetiScene } from "./yeti";
import { asset } from "@/game/asset";

export const FUEL_CELL_URL = asset("/models/arena/fuel_cell.glb");

/** Runs after the loop ticker (-1) and before default-priority callbacks such as Vfx. */
const ACTORS_FRAME_PRIORITY = -0.5;

export function Actors({ quality, squads }: ActorsProps) {
  const [runtime] = useState(() => new ActorsRuntime());
  const frameRef = useRenderFrameRef();
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    runtime.reducedMotion = reducedMotion;
  }, [runtime, reducedMotion]);
  useEffect(() => () => runtime.dispose(), [runtime]);

  useBattleEvents((event) => runtime.onEvent(event));
  useFrame((state) => runtime.update(frameRef.current, state.camera, state.size.height, state.size.width), ACTORS_FRAME_PRIORITY);

  return (
    <group name="actors">
      {runtime.controllers.map((controller) => {
        const characterId = squads[controller.team].lineup[(controller.index % 3) as 0 | 1 | 2];
        return (
          <ActorSlot
            key={`${controller.index}-${characterId}`}
            controller={controller}
            characterId={characterId}
            quality={quality}
          />
        );
      })}
      <Overlays runtime={runtime} squads={squads} />
      <Suspense fallback={null}>
        <FuelCells runtime={runtime} />
      </Suspense>
    </group>
  );
}

interface SlotProps {
  controller: ActorController;
  characterId: CharacterId;
  quality: QualityPreset;
}

function ActorSlot({ controller, characterId, quality }: SlotProps) {
  const character = getCharacter(characterId);
  // Loading or failed: a tinted capsule; the portrait badge overhead still names them.
  const standIn = <StandIn controller={controller} color={character.accent} castShadow={quality.shadows} />;
  return (
    <>
      <primitive object={controller.group} />
      <RigBoundary fallback={standIn} label={character.name}>
        <Suspense fallback={standIn}>
          <SkinnedRig controller={controller} characterId={characterId} quality={quality} />
        </Suspense>
      </RigBoundary>
    </>
  );
}

function SkinnedRig({ controller, characterId, quality }: SlotProps) {
  const gltf = useModel(YETI_URL);
  const shadows = quality.shadows;
  // Only your own crew wears what you've earned.
  const dress = useLookStore((s) => (controller.team === 0 ? s.dress : null));
  useLayoutEffect(() => {
    const body = new SkinnedBody(yetiScene(gltf.scene, characterId, dress), characterTemplate(gltf.scene, gltf.animations), controller.index, shadows);
    controller.attach(body, true);
    return () => {
      controller.detach(body);
      body.dispose();
    };
  }, [gltf, controller, characterId, dress, shadows]);
  return null;
}

interface StandInProps {
  controller: ActorController;
  color: string;
  castShadow: boolean;
}

function StandIn({ controller, color, castShadow }: StandInProps) {
  useLayoutEffect(() => {
    const body = new StandInBody(color, castShadow);
    controller.attach(body, false);
    return () => {
      controller.detach(body);
      body.dispose();
    };
  }, [controller, color, castShadow]);
  return null;
}

function Overlays({ runtime, squads }: { runtime: ActorsRuntime; squads: ActorsProps["squads"] }) {
  const [group] = useState(() => new Group());
  const [overlays, setOverlays] = useState<TeamOverlays | null>(null);
  const dress = useLookStore((s) => s.dress);
  // One string, so the portraits redraw only when a lineup really changes.
  const portraitKey = runtime.controllers
    .map((controller) => ART.badges[dressedAs(squads[controller.team].lineup[(controller.index % 3) as 0 | 1 | 2], controller.team === 0 ? dress : null)])
    .join("|");
  useLayoutEffect(() => {
    const created = new TeamOverlays();
    group.add(created.root);
    runtime.overlays = created;
    setOverlays(created);
    return () => {
      if (runtime.overlays === created) runtime.overlays = null;
      group.remove(created.root);
      created.dispose();
    };
  }, [group, runtime]);
  useLayoutEffect(() => {
    overlays?.setPortraits(portraitKey.split("|").map((url) => url || null));
  }, [overlays, portraitKey]);
  return <primitive object={group} />;
}

function FuelCells({ runtime }: { runtime: ActorsRuntime }) {
  const gltf = useModel(FUEL_CELL_URL);
  const [group] = useState(() => new Group());
  useLayoutEffect(() => {
    const layer = new FuelLayer(gltf.scene);
    group.add(layer.root);
    runtime.fuel = layer;
    return () => {
      if (runtime.fuel === layer) runtime.fuel = null;
      group.remove(layer.root);
      layer.dispose();
    };
  }, [gltf, group, runtime]);
  return <primitive object={group} />;
}

/** A model that fails to load twice (use-model.ts) falls back to the stand-in instead of taking down the scene. */
class RigBoundary extends Component<{ fallback: ReactNode; label: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.warn(`Couldn't load the 3D model for ${this.props.label}; showing a stand-in.`, error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
