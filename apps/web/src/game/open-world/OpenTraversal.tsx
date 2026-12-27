"use client";
/**
 * The moving parts of chapter 1's traversal (the still ones are in the greybox, greybox.ts):
 *
 *   lift cars   one InstancedMesh (a car per lift): a grated floor with yellow edges, corner
 *               posts and a frame up its far side (where the guide rails are), at the walker's
 *               drawn position of each car (between the sim's last two ticks, as you are).
 *   trolleys    one InstancedMesh (a trolley per zipline): parked on the cable at its start; the
 *               one you ride runs along the cable over your hands, and goes back when you're off.
 *   pad puff    an ice-blue ring that bursts out of a jump pad as it throws you (the walker's log).
 *
 * Three draw calls at most (two always, the puff for half a second), whatever the island holds.
 */
import { useFrame } from "@react-three/fiber";
import type { campaign } from "@lofi/game-core";
import { useMemo } from "react";
import { Color, CylinderGeometry, DoubleSide, Euler, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, Vector3 } from "three";
import { MeshBuilder, cylinder, xf } from "@/game/scene/builder";
import { PAINT, boxIn } from "./greybox";
import type { OpenSettings } from "./settings";
import { cablePoint, liftLanding } from "./traversal-view";
import { useOwned } from "./use-owned";
import type { OpenWalker } from "./walker";
import { glow } from "../scene/glow";

/** After the sim (-2) and the hero (-0.5), before the camera (-0.25). */
const TRAVERSAL_FRAME_PRIORITY = -0.4;
const MM = 0.001;
/** The trolley's grip hangs this far under the cable (m); the hero reaches up to it. */
export const TROLLEY_GRIP_DROP = 0.42;
/** The puff: how long it lasts (s) and how wide it grows (m, from the pad's rim). */
const PUFF_SECONDS = 0.5;
const PUFF_GROW = 1.6;

const IDENTITY = new Matrix4();

/** A lift car, its floor's top at y = 0, `w` x `d` m; the frame on its far (-z) side. */
function carGeometry(w: number, d: number) {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, -0.125, 0, w, 0.25, d, PAINT.grating);
  // Yellow edges round the floor.
  for (const side of [-1, 1]) {
    boxIn(b, IDENTITY, (side * (w - 0.08)) / 2, 0.012, 0, 0.08, 0.025, d, PAINT.yellow);
    boxIn(b, IDENTITY, 0, 0.012, (side * (d - 0.08)) / 2, w, 0.025, 0.08, PAINT.yellow);
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) boxIn(b, IDENTITY, (sx * (w - 0.1)) / 2, 0.55, (sz * (d - 0.1)) / 2, 0.08, 1.1, 0.08, PAINT.yellow);
  // The frame that rides the guide rails: two uprights and a head bar, a rail at hip height.
  for (const sx of [-1, 1]) boxIn(b, IDENTITY, (sx * (w - 0.1)) / 2, 1.25, -(d - 0.1) / 2, 0.12, 2.5, 0.12, PAINT.steelDark);
  boxIn(b, IDENTITY, 0, 2.5, -(d - 0.1) / 2, w, 0.14, 0.14, PAINT.steelDark);
  boxIn(b, IDENTITY, 0, 1.05, -(d - 0.1) / 2, w, 0.06, 0.06, PAINT.yellow);
  // A small control box on one upright.
  boxIn(b, IDENTITY, (w - 0.1) / 2 - 0.2, 1.2, -(d - 0.1) / 2 + 0.12, 0.22, 0.32, 0.12, PAINT.steel);
  return b.build();
}

/** A trolley on the cable (the cable along +z through its middle), its grip TROLLEY_GRIP_DROP under it. */
function trolleyGeometry() {
  const b = new MeshBuilder();
  boxIn(b, IDENTITY, 0, 0.02, 0, 0.16, 0.24, 0.46, PAINT.steelDark);
  for (const z of [-0.13, 0.13]) b.add(cylinder(10), xf(IDENTITY, { p: [0, 0.07, z], r: [0, 0, Math.PI / 2], s: [0.075, 0.2, 0.075] }), PAINT.steel);
  boxIn(b, IDENTITY, 0, -0.1 - (TROLLEY_GRIP_DROP - 0.1) / 2, 0, 0.05, TROLLEY_GRIP_DROP - 0.1, 0.05, PAINT.steelDark);
  b.add(cylinder(8), xf(IDENTITY, { p: [0, -TROLLEY_GRIP_DROP, 0], r: [0, 0, Math.PI / 2], s: [0.035, 0.46, 0.035] }), PAINT.ice);
  return b.build();
}

const position = new Vector3();
const quaternion = new Quaternion();
const scale = new Vector3(1, 1, 1);
const euler = new Euler(0, 0, 0, "YXZ");
const matrix = new Matrix4();
const at = { x: 0, y: 0, z: 0 };
const feetAt = { x: 0, y: 0, z: 0 };
const ahead = { x: 0, y: 0, z: 0 };

export function OpenTraversal({ chapter, walker, settings }: { chapter: Pick<campaign.ChapterWorld, "traversal">; walker: OpenWalker; settings: OpenSettings }) {
  const tr = chapter.traversal;
  const parts = useMemo(() => {
    const material = new MeshStandardMaterial({ name: "open-traversal", vertexColors: true, roughness: 0.5, metalness: 0.35, envMapIntensity: settings.envIntensity });
    const first = tr.lifts[0];
    const size = first && first.area.shape === "box" ? { w: (first.area.maxX - first.area.minX) * MM, d: (first.area.maxZ - first.area.minZ) * MM } : { w: 3, d: 3 };
    const cars = new InstancedMesh(carGeometry(size.w, size.d), material, Math.max(1, tr.lifts.length));
    cars.name = "open-lift-cars";
    cars.count = tr.lifts.length;
    // Each car turned so its open side faces its top landing, scaled to its own floor.
    const carFrames = tr.lifts.map((lift) => {
      const to = liftLanding(lift, tr.decks);
      const area = lift.area;
      const w = area.shape === "box" ? (area.maxX - area.minX) * MM : size.w;
      const d = area.shape === "box" ? (area.maxZ - area.minZ) * MM : size.d;
      const c = area.shape === "box" ? { x: ((area.minX + area.maxX) / 2) * MM, z: ((area.minZ + area.maxZ) / 2) * MM } : { x: area.x * MM, z: area.z * MM };
      // Local +z toward the landing; across it is the car's width.
      const yaw = Math.atan2(to.x, to.z);
      const across = to.x === 0 ? w : d;
      const along = to.x === 0 ? d : w;
      return { x: c.x, z: c.z, yaw, sx: across / size.w, sz: along / size.d };
    });
    const trolleys = new InstancedMesh(trolleyGeometry(), material, Math.max(1, tr.ziplines.length));
    trolleys.name = "open-trolleys";
    trolleys.count = tr.ziplines.length;
    for (const mesh of [cars, trolleys]) {
      // Their instances move: the bounds would go stale, and there are only a handful.
      mesh.frustumCulled = false;
      mesh.castShadow = settings.shadows;
      mesh.receiveShadow = settings.shadows;
    }
    const puffGeometry = new CylinderGeometry(1, 1, 0.7, 28, 1, true);
    puffGeometry.translate(0, 0.35, 0);
    const puffMaterial = glow(new MeshBasicMaterial({ name: "open-pad-puff", color: new Color(PAINT.ice), transparent: true, opacity: 0, depthWrite: false, side: DoubleSide, forceSinglePass: true, toneMapped: false }), 0.3);
    const puff = new Mesh(puffGeometry, puffMaterial);
    puff.name = "open-pad-puff";
    puff.visible = false;
    puff.frustumCulled = false;
    return { material, cars, carFrames, trolleys, puff, puffMaterial, puffGeometry, puffTick: -1, puffAge: Number.POSITIVE_INFINITY, puffPad: -1, ridden: -1 };
  }, [tr, settings]);

  useOwned(
    parts,
    () => {},
    (p) => {
      p.cars.geometry.dispose();
      p.trolleys.geometry.dispose();
      p.cars.dispose();
      p.trolleys.dispose();
      p.material.dispose();
      p.puffGeometry.dispose();
      p.puffMaterial.dispose();
    },
  );

  useFrame((_, delta) => {
    const p = parts;
    // The cars.
    tr.lifts.forEach((lift, i) => {
      const f = p.carFrames[i]!;
      position.set(f.x, (lift.bottom + walker.liftDrawn(i)) * MM, f.z);
      quaternion.setFromEuler(euler.set(0, f.yaw, 0));
      scale.set(f.sx, 1, f.sz);
      p.cars.setMatrixAt(i, matrix.compose(position, quaternion, scale));
    });
    p.cars.instanceMatrix.needsUpdate = true;

    // The trolleys: parked at their starts, the one you ride over your hands.
    const player = walker.state.player;
    const riding = player.mode === "zipline" && player.modeData.kind === "zipline" ? player.modeData.line : -1;
    const feet = walker.drawn(feetAt);
    tr.ziplines.forEach((line, i) => {
      scale.set(1, 1, 1);
      if (i === riding) {
        // Over the drawn feet: the cable runs zipCableOverMilli over a rider's feet all along.
        position.set(feet.x, feet.y + tr.rules.zipCableOverMilli * MM, feet.z);
      } else {
        cablePoint(line, 0, tr.rules, ahead);
        position.set(ahead.x, ahead.y, ahead.z);
      }
      // Along the cable, pitched to its slope here.
      const s = i === riding && player.modeData.kind === "zipline" ? player.modeData.s : 0;
      cablePoint(line, s - 400, tr.rules, at);
      cablePoint(line, s + 400, tr.rules, ahead);
      const yaw = Math.atan2(ahead.x - at.x, ahead.z - at.z);
      const pitch = -Math.atan2(ahead.y - at.y, Math.hypot(ahead.x - at.x, ahead.z - at.z));
      quaternion.setFromEuler(euler.set(pitch, yaw, 0));
      p.trolleys.setMatrixAt(i, matrix.compose(position, quaternion, scale));
    });
    p.trolleys.instanceMatrix.needsUpdate = true;

    // The puff, on a pad's launch.
    for (const e of walker.log) {
      if (e.kind === "pad-launch" && e.tick > p.puffTick) {
        p.puffTick = e.tick;
        p.puffAge = 0;
        p.puffPad = e.index;
      }
    }
    const pad = tr.pads[p.puffPad];
    if (pad && p.puffAge < PUFF_SECONDS) {
      if (!walker.paused) p.puffAge += Math.min(delta, 0.1);
      const k = Math.min(1, p.puffAge / PUFF_SECONDS);
      const r = pad.radius * MM + PUFF_GROW * (1 - (1 - k) * (1 - k));
      p.puff.visible = k < 1;
      p.puff.position.set(pad.x * MM, pad.y * MM + 0.05, pad.z * MM);
      p.puff.scale.set(r, 0.4 + 1.4 * k, r);
      p.puffMaterial.opacity = 0.85 * (1 - k);
    } else {
      p.puff.visible = false;
    }
  }, TRAVERSAL_FRAME_PRIORITY);

  return (
    <>
      <primitive object={parts.cars} />
      <primitive object={parts.trolleys} />
      <primitive object={parts.puff} />
    </>
  );
}
