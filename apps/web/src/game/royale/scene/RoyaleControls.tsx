"use client";

/**
 * Your controls in the Royale, on 3v3's input layer (game/input): one ManualController wired to the
 * canvas (pointer lock, keys, touch, a pad) and the guns' own buttons (GunInput). Each frame, before
 * the match moves, they go to it: at the wheel the stick drives; otherwise you walk, and your gun is
 * laid on whatever is under the crosshair (session/aim-point.ts), with the help and the speeds you
 * chose (session/aim-settings.ts).
 *
 * While the match waits, is paused or over, or a dialog is open, everything is let go. Mount it
 * inside the Canvas; it draws nothing.
 */
import { ladderInput } from "./climb-input";
import { royale } from "@lofi/game-core";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { attachController, getManualController, pollPads, setManualController, type ManualController } from "../../input";
import type { RoyaleLoop } from "../session/royale-loop";
import { setGunInput, type GunInput } from "../session/gun-input";
import { takeAim, type AimRay, type Obstacle, type Rival } from "../session/aim-point";
import { getAimSettings } from "../session/aim-settings";
import { royaleAim16, royaleDriveInput, royaleFrameInput, withGunControls } from "../session/royale-logic";

/** Before the loop ticker (-1): this frame's ticks see this frame's input. */
export const INPUT_FRAME_PRIORITY = -2;
/** Unarmed, or with a sniper, the crosshair looks this far (m). */
const UNARMED_RANGE = 12;
const FURTHEST = 150;
/** The view slows this much as the crosshair crosses a rival, by the help you chose. */
const STICKY = { off: 1, light: 0.72, strong: 0.5 } as const;
/** A car in the way, as a post this wide and high against its own size. */
const CAR_WIDTH = 1.35;

/** The view's ray this frame (the camera rig writes it before the draw; `valid` once it has). */
export type SharedAimRay = AimRay & { valid: boolean };

function dialogOpen(): boolean {
  return document.querySelector("dialog[open]") !== null;
}

export function RoyaleControls({ loop, controller, gun, aimRay }: { loop: RoyaleLoop; controller: ManualController; gun: GunInput; aimRay: SharedAimRay }) {
  const canvas = useThree((state) => state.gl.domElement);
  const scratch = useMemo(
    () => ({
      rivals: [] as Rival[],
      cars: [] as Obstacle[],
      eye: { x: 0, y: 0, z: 0 },
      block: (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
        const mm = (v: number) => Math.round(v * 1000);
        const hit = royale.snowBlock(royale.royaleSpace(), mm(ax), mm(ay), mm(az), mm(bx), mm(by), mm(bz));
        return hit ? { x: hit.x * 0.001, y: hit.y * 0.001, z: hit.z * 0.001 } : null;
      },
    }),
    [],
  );

  useEffect(() => {
    setManualController(controller);
    setGunInput(gun);
    const enabled = () => loop.status === "live" && !loop.paused && !dialogOpen();
    const detach = attachController(controller, canvas, { enabled });
    const detachGun = gun.attach(canvas, enabled);
    return () => {
      detach();
      detachGun();
      if (getManualController() === controller) setManualController(null);
      setGunInput(null);
    };
  }, [controller, gun, canvas, loop]);

  useFrame((_, delta) => {
    if (loop.status !== "live" || loop.paused || dialogOpen()) {
      controller.releaseAll();
      gun.releaseAll();
      loop.releaseInput();
      return;
    }
    // One active pad for both (the one that last had input): a second pad never fires.
    const settings = getAimSettings();
    const inHand = loop.player.weapons[loop.player.slot];
    const zoom = inHand ? loop.state.rules.weapons[royale.WEAPON_CLASSES[inHand.gun]!].zoomPermille / 1000 : 1;
    controller.invertY = settings.invertY;
    // Aimed in, it turns slower, and slower again the closer the sight brings things.
    controller.lookScale = settings.look * (gun.aiming ? settings.aimedLook * Math.min(1, zoom * 1.25) : 1) * (gun.onTarget ? STICKY[settings.help] : 1);
    const pad = pollPads();
    controller.pollPad(pad, delta);
    gun.pollPad(pad);
    const me = loop.player;
    if (me.stage === "ground" && me.vehicle >= 0) {
      // At the wheel: the stick is the throttle and the steer, relative to the car (not the
      // camera, so the view never follows the stick round); G (or Get out) is the use button.
      const frame = royaleFrameInput(controller.read());
      loop.setInput(royaleDriveInput(controller.stick(), frame.buttons, frame.aim));
      gun.take(me.weapons, me.slot, null);
      gun.rangeMetres = null;
      gun.onTarget = false;
      gun.point.valid = false;
      return;
    }
    const climbing = me.climbing;
    if (climbing < 0) controller.followMove(delta);
    const input = royaleFrameInput(controller.read());
    if (climbing >= 0) {
      const ladder = royale.world().climbs[climbing]?.ladder;
      if (ladder) ladderInput(input, controller.stick().y, ladder.facing);
    }

    const state = loop.state;
    const held = royale.heldWeapon(state, me);
    let rise: number | null = null;
    let yaw = controller.yaw;
    gun.point.valid = me.stage === "ground" && aimRay.valid;
    if (gun.point.valid) {
      const { rivals, cars, eye } = scratch;
      const { prev, curr } = loop;
      rivals.length = 0;
      cars.length = 0;
      for (const b of state.bodies) {
        if (b === me || b.stage !== "ground" || b.vehicle >= 0) continue;
        const k = b.index * 3;
        rivals.push({ x: b.x * 0.001, y: b.y * 0.001, z: b.z * 0.001, vx: (curr[k]! - prev[k]!) * 0.001, vz: (curr[k + 2]! - prev[k + 2]!) * 0.001 });
      }
      for (const c of state.vehicles) {
        const shape = royale.vehicleShape(state.rules, c);
        cars.push({ x: c.x * 0.001, y: c.y * 0.001, z: c.z * 0.001, radius: shape.radius * 0.001 * CAR_WIDTH, height: shape.height * 0.001 });
      }
      eye.x = me.x * 0.001;
      eye.y = (me.y + state.rules.eyeHeightMilli) * 0.001;
      eye.z = me.z * 0.001;
      const range = held ? Math.min(FURTHEST, held.rules.rangeMilli * 0.001) : UNARMED_RANGE;
      const aim = takeAim({ ray: aimRay, eye, rivals, cars, range, gun: held?.weapon.gun ?? royale.PISTOL, rules: state.rules, help: settings.help, thumbs: controller.aimAssisted(), aimedIn: gun.aiming, block: scratch.block });
      yaw = aim.yaw;
      rise = aim.rise;
      gun.point.yaw = aim.yaw;
      gun.point.pitch = aim.pitch;
      gun.onTarget = aim.rival >= 0;
      gun.rangeMetres = aim.distance;
    } else gun.onTarget = false;
    const aim = royaleAim16(yaw);
    input.aim = aim.aim;
    if (aim.fine) input.fine = aim.fine;
    loop.setInput(withGunControls(input, gun.take(me.weapons, me.slot, rise)));
  }, INPUT_FRAME_PRIORITY);

  return null;
}
