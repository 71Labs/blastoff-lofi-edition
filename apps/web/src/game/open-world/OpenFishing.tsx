"use client";
/**
 * Fishing in the world (game-core campaign/fishing.ts; Drift's): with a line out, the rod in
 * Lofi's hands (rod-pose.ts: drawn through his right fist as OpenHero posed it this frame, the
 * butt in his left; from a boat, over its side), the line from its tip to the float, and the float:
 *
 *   cast    the float flies from the tip in an arc to where it lands (side-view castLanding: toward
 *           the shoal, 4 to 9 m out), a splash ring where it hits
 *   wait    it bobs on the water
 *   bite    it's pulled under with a splash (the sound and the pad's tug are the soundscape's and
 *           the rumble's): the cue to hook it
 *   reel    it jerks about and comes in as the fish does (the progress), the line taut; a run
 *           pulls it back out with a splash
 *
 * A catch or a lost fish: a last splash, and the line is gone. One small draw each for the rod,
 * the line, the float and the splash rings; nothing at all without a line out.
 */
import { useFrame } from "@react-three/fiber";
import { campaign } from "@lofi/game-core";
import { useMemo } from "react";
import { BufferAttribute, BufferGeometry, Color, CylinderGeometry, DoubleSide, Line, LineBasicMaterial, Mesh, MeshBasicMaterial, MeshStandardMaterial, RingGeometry, SphereGeometry, Vector3 } from "three";
import { PAINT } from "./greybox";
import { castArc, castLanding } from "./side-view";
import { facingOf } from "./traversal-view";
import { ROD, heldRod, rodDirection, rodElevation, rodEnds, rodGoals } from "./rod-pose";
import { useOwned } from "./use-owned";
import type { OpenVehiclesRuntime } from "./open-vehicles";
import type { OpenWalker } from "./walker";
import { glow } from "../scene/glow";

/** After the sim (-2) and the hero (-0.5), before the camera (-0.25). */
const FISHING_FRAME_PRIORITY = -0.35;
const MM = 0.001;
/** The line's points (a sagging curve from the tip to the float). */
const LINE_POINTS = 18;
/** The splash rings: how many at once, how long one lasts (s), how wide it grows (m). */
const SPLASHES = 4;
const SPLASH_SECONDS = 0.9;
const SPLASH_GROW = 1.6;

const scratchTip = new Vector3();
const scratchGrip = new Vector3();
const scratchButt = new Vector3();
const scratchFloat = { x: 0, y: 0, z: 0 };
const up = new Vector3(0, 1, 0);
const dir = new Vector3();

export function OpenFishing({ walker, vehicles, reducedMotion }: { walker: OpenWalker; vehicles: { current: OpenVehiclesRuntime | null }; reducedMotion: boolean }) {
  const fishing = walker.chapter.fishing;
  const parts = useMemo(() => {
    const rodGeometry = new CylinderGeometry(0.012, 0.028, 1, 6, 1);
    rodGeometry.translate(0, 0.5, 0);
    const rodMaterial = new MeshStandardMaterial({ name: "open-fishing-rod", color: new Color("#202c55"), roughness: 0.6 });
    const rod = new Mesh(rodGeometry, rodMaterial);
    rod.name = "open-fishing-rod";
    rod.visible = false;
    rod.frustumCulled = false;
    const lineGeometry = new BufferGeometry();
    lineGeometry.setAttribute("position", new BufferAttribute(new Float32Array(LINE_POINTS * 3), 3));
    const lineMaterial = new LineBasicMaterial({ name: "open-fishing-line", color: new Color("#e2e7f3"), transparent: true, opacity: 0.85 });
    const line = new Line(lineGeometry, lineMaterial);
    line.name = "open-fishing-line";
    line.visible = false;
    line.frustumCulled = false;
    const floatGeometry = new SphereGeometry(0.11, 14, 10);
    const floatMaterial = new MeshStandardMaterial({ name: "open-fishing-float", color: new Color(PAINT.ice), emissive: new Color(PAINT.ice), emissiveIntensity: 0.45, roughness: 0.4 });
    const float = new Mesh(floatGeometry, floatMaterial);
    float.name = "open-fishing-float";
    float.visible = false;
    const capGeometry = new SphereGeometry(0.075, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    const capMaterial = new MeshStandardMaterial({ name: "open-fishing-cap", color: new Color("#e2e7f3"), roughness: 0.5 });
    const cap = new Mesh(capGeometry, capMaterial);
    cap.position.y = 0.07;
    float.add(cap);
    const splashGeometry = new RingGeometry(0.75, 1, 32, 1);
    splashGeometry.rotateX(-Math.PI / 2);
    const splashMaterials = Array.from({ length: SPLASHES }, () => glow(new MeshBasicMaterial({ name: "open-fishing-splash", color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: DoubleSide, toneMapped: false }), 0));
    const splashes = splashMaterials.map((m) => {
      const mesh = new Mesh(splashGeometry, m);
      mesh.name = "open-fishing-splash";
      mesh.visible = false;
      mesh.renderOrder = 7;
      return mesh;
    });
    return {
      rod,
      rodGeometry,
      rodMaterial,
      line,
      lineGeometry,
      lineMaterial,
      float,
      floatGeometry,
      floatMaterial,
      capGeometry,
      capMaterial,
      splashes,
      splashGeometry,
      splashMaterials,
      ages: new Float64Array(SPLASHES).fill(Number.POSITIVE_INFINITY),
      sizes: new Float64Array(SPLASHES).fill(1),
      next: 0,
      seen: walker.seq,
      time: 0,
      /** Where the float lands for the line out now (m), and the last float drawn (a final splash goes there). */
      land: { x: 0, y: 0, z: 0 },
      cast: -1,
      last: { x: 0, y: 0, z: 0, on: false },
    };
  }, [walker]);
  useOwned(
    parts,
    () => {},
    (p) => {
      p.rodGeometry.dispose();
      p.rodMaterial.dispose();
      p.lineGeometry.dispose();
      p.lineMaterial.dispose();
      p.floatGeometry.dispose();
      p.floatMaterial.dispose();
      p.capGeometry.dispose();
      p.capMaterial.dispose();
      p.splashGeometry.dispose();
      for (const m of p.splashMaterials) m.dispose();
    },
  );

  useFrame((_, delta) => {
    const p = parts;
    const dt = walker.paused ? 0 : Math.min(0.1, Math.max(0, delta));
    p.time += dt;
    const state = walker.state;
    const f = state.side?.fishing ?? null;
    const splash = (x: number, y: number, z: number, size: number) => {
      const k = p.next;
      p.next = (p.next + 1) % SPLASHES;
      p.ages[k] = 0;
      p.sizes[k] = size;
      p.splashes[k]!.position.set(x, y + 0.07, z);
    };
    // The events: a splash where the float is (it landed, a bite, a run, the catch).
    for (const e of walker.log) {
      if (e.seq <= p.seen) continue;
      if (!p.last.on) continue;
      if (e.kind === "fish-land") splash(p.land.x, p.land.y, p.land.z, 0.7);
      if (e.kind === "fish-bite") splash(p.last.x, p.land.y, p.last.z, 1.3);
      if (e.kind === "fish-run") splash(p.last.x, p.land.y, p.last.z, 1);
      if (e.kind === "fish-catch" || e.kind === "fish-lost") splash(p.last.x, p.land.y, p.last.z, e.kind === "fish-catch" ? 1.6 : 0.9);
    }
    p.seen = walker.seq;
    for (let k = 0; k < SPLASHES; k += 1) {
      p.ages[k]! += dt;
      const t = p.ages[k]! / SPLASH_SECONDS;
      const mesh = p.splashes[k]!;
      mesh.visible = t < 1;
      if (t >= 1) continue;
      const r = (0.25 + (SPLASH_GROW - 0.25) * Math.sqrt(t)) * p.sizes[k]!;
      mesh.scale.set(r, 1, r);
      p.splashMaterials[k]!.opacity = 0.8 * (1 - t) * (1 - t);
    }

    const on = f !== null && fishing !== undefined;
    p.rod.visible = on;
    p.line.visible = on;
    p.float.visible = on;
    p.last.on = on;
    if (!on || !fishing) {
      p.cast = -1;
      return;
    }
    // The rod: from the grip (in front of you, to your right) up and out over the water.
    const car = f.vehicle;
    const feet = walker.drawn(scratchFeet);
    let facing = facingOf(walker.body.yaw);
    let lift = 0;
    if (car >= 0) {
      const pose = vehicles.current?.pose(car) ?? walker.vehicleDrawn(car, scratchPose);
      facing = pose.yaw;
      feet.x = pose.x;
      feet.y = pose.y;
      feet.z = pose.z;
      lift = 0.55;
    }
    const shoal = fishing.shoals[f.shoal]!;
    const waterY = shoal.y * MM;
    if (p.cast !== f.castTick) {
      p.cast = f.castTick;
      Object.assign(p.land, castLanding(feet, { x: shoal.x * MM, z: shoal.z * MM }, facing, waterY));
    }
    // The rod through Lofi's right fist as he holds it this frame; without him (not drawn yet), where his hands would be.
    const held = heldRod(walker);
    let scale = 1;
    if (held.on) {
      scratchGrip.copy(held.grip);
      dir.copy(held.dir);
      scale = held.scale;
      held.on = false;
    } else {
      rodDirection(facing, rodElevation(f, state.tick, walker.alpha, fishing.rules.castTicks), dir);
      rodGoals({ x: feet.x, y: feet.y + lift, z: feet.z }, facing, 1, dir, scratchGrip, scratchButt);
    }
    rodEnds(scratchGrip, dir, scale, scratchButt, scratchTip);
    p.rod.position.copy(scratchButt);
    p.rod.quaternion.setFromUnitVectors(up, dir);
    p.rod.scale.set(1, ROD.length, 1);
    // The float: in flight, then on the water where it landed, coming in as the fish does.
    const ticks = state.tick - f.castTick;
    const flight = fishing.rules.castTicks;
    const bob = reducedMotion ? 0 : Math.sin(p.time * 3.1) * 0.03;
    if (f.phase === "cast" && ticks < flight) {
      castArc(scratchTip, p.land, (ticks + walker.alpha) / flight, 2.5, scratchFloat);
    } else {
      const progress = f.phase === "reel" ? Math.min(1, f.progress / campaign.FISH_PROGRESS) : 0;
      // Reeled in to about a metre and a half off the tip's foot.
      const k = progress * 0.82;
      scratchFloat.x = p.land.x + (scratchTip.x - p.land.x) * k;
      scratchFloat.z = p.land.z + (scratchTip.z - p.land.z) * k;
      scratchFloat.y = waterY + bob;
      if (f.phase === "bite") scratchFloat.y = waterY - 0.12 + (reducedMotion ? 0 : Math.sin(p.time * 22) * 0.04);
      if (f.phase === "reel" && !reducedMotion) {
        // It jerks about under the fish, harder while it runs.
        const sp = fishing.species[f.species];
        const running = sp ? campaign.fishRunning(sp, state.tick - f.hookTick) : false;
        const a = running ? 0.22 : 0.08;
        scratchFloat.x += Math.sin(p.time * 9.3) * a;
        scratchFloat.z += Math.cos(p.time * 7.7) * a;
        scratchFloat.y = waterY - (running ? 0.08 : 0.02) + Math.sin(p.time * 13) * 0.025;
      }
    }
    p.float.position.set(scratchFloat.x, scratchFloat.y, scratchFloat.z);
    p.last.x = scratchFloat.x;
    p.last.y = scratchFloat.y;
    p.last.z = scratchFloat.z;
    // The line: tip to float, sagging when slack, taut on the reel.
    const sag = f.phase === "reel" ? 0.05 : f.phase === "cast" ? 0.15 : 0.6;
    const pos = p.lineGeometry.getAttribute("position") as BufferAttribute;
    const arr = pos.array as Float32Array;
    for (let i = 0; i < LINE_POINTS; i += 1) {
      const t = i / (LINE_POINTS - 1);
      arr[i * 3] = scratchTip.x + (scratchFloat.x - scratchTip.x) * t;
      arr[i * 3 + 1] = scratchTip.y + (scratchFloat.y + 0.1 - scratchTip.y) * t - 4 * sag * t * (1 - t);
      arr[i * 3 + 2] = scratchTip.z + (scratchFloat.z - scratchTip.z) * t;
    }
    pos.needsUpdate = true;
  }, FISHING_FRAME_PRIORITY);

  if (!fishing) return null;
  return (
    <>
      <primitive object={parts.rod} />
      <primitive object={parts.line} />
      <primitive object={parts.float} />
      {parts.splashes.map((s, k) => (
        <primitive key={k} object={s} />
      ))}
    </>
  );
}

const scratchFeet = { x: 0, y: 0, z: 0 };
const scratchPose = { x: 0, y: 0, z: 0, yaw: 0 };
