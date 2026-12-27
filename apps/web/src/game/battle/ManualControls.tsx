"use client";

/**
 * The player's controls in the scene: one ManualController per battle, wired to the canvas
 * and registered for the chase camera and the touch overlay. Every frame, before the match
 * loop advances, it hands the controller's state to the loop (MatchLoop.setInput). While a
 * dialog is open (the pause menu) every key and button is let go, so the character you drive
 * stands still.
 *
 * Renders nothing; mount it inside the Canvas.
 */
import { BUTTON, abilityCode } from "@lofi/game-core";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import type { TeamId } from "../contracts";
import { ManualController, attachController, getManualController, pollPads, setManualController } from "../input";
import { getActiveLoop } from "../session";
import { assistedAimYaw } from "../input/assist";
import { aimFromWorldYaw, worldYawFromAim } from "../input/mapping";
import { teamForwardYaw } from "../world/coords";

const FREEZE_CODE = abilityCode("freeze");

/** Runs before LoopTicker (-1), so this frame's steps see this frame's input. */
const INPUT_FRAME_PRIORITY = -2;

/** The page's dialogs: a live list, so asking every frame doesn't search the page every frame. */
let dialogs: HTMLCollectionOf<HTMLDialogElement> | null = null;

function dialogOpen(): boolean {
  dialogs ??= document.getElementsByTagName("dialog");
  for (let i = 0; i < dialogs.length; i += 1) if (dialogs[i]!.open) return true;
  return false;
}

export function ManualControls({ playerTeam }: { playerTeam: TeamId }) {
  const canvas = useThree((state) => state.gl.domElement);
  // Team 0 starts looking at the rival base.
  const controller = useMemo(() => new ManualController({}, teamForwardYaw(playerTeam)), [playerTeam]);

  useEffect(() => {
    setManualController(controller);
    const detach = attachController(controller, canvas, {
      enabled: () => {
        const status = getActiveLoop()?.status;
        return (status === "intro" || status === "live") && !dialogOpen();
      },
    });
    return () => {
      detach();
      if (getManualController() === controller) setManualController(null);
    };
  }, [controller, canvas]);

  useFrame((_, delta) => {
    const loop = getActiveLoop();
    if (!loop) return;
    if (dialogOpen()) {
      controller.releaseAll();
      loop.releaseInput();
      return;
    }
    // The page's active pad (the one that last had input; a PlayStation pad's raw layout remapped).
    controller.pollPad(pollPads(), delta);
    controller.followMove(delta);
    const input = controller.read();
    // Touch and pad: Fire (or Freeze) snaps the aim to the nearest standing rival in a
    // 35° cone within 7 m. The snapped aim is the input's.
    if (controller.aimAssisted() && ((input.buttons & BUTTON.fire) !== 0 || input.ability === FREEZE_CODE)) {
      const actors = loop.frame.actors;
      const own = actors.find((actor) => actor.controlled);
      if (own) {
        const rivals = actors.filter((actor) => actor.team !== loop.setup.playerTeam && !actor.knocked).map((actor) => ({ x: actor.position.x, z: actor.position.z }));
        const yaw = assistedAimYaw(worldYawFromAim(input.aim), { x: own.position.x, z: own.position.z }, rivals);
        if (yaw !== null) input.aim = aimFromWorldYaw(yaw);
      }
    }
    loop.setInput(input);
  }, INPUT_FRAME_PRIORITY);

  return null;
}
