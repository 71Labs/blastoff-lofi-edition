"use client";
/**
 * The trials' rings (game-core campaign/trials.ts; Nima's "Nine Lives"):
 *
 *   start      a glowing ring on the ground at each course's start marker with a soft beam over
 *              it, while that course isn't running
 *   next       the checkpoint to go through next: an upright ice-blue ring at the body's middle
 *              height, facing along the leg into it, pulsing (the finish in gold); the one after
 *              it shows faint, so you can see where the course goes
 *   passed     a ring you go through bursts out and fades (half a second)
 *
 * A driving course (Juniper's) is the same at road scale: its start ring lies round the stretch of
 * road a car stops in (DRIVE_TRIAL_RULES.startReachMilli) under a wider beam, and its gates stand
 * on the road as big as the checkpoint's radius allows (gateRadius), their foot on the tarmac.
 *
 * One instanced additive draw for the rings' glow, one for the beams, and one plain (opaque) draw
 * for the solid core of the next ring and the finish, so they read blue and gold on a bright sky
 * (additive light over a sunset washes out to white): nothing else, whatever the course holds.
 */
import { lamp } from "@/game/scene/light";
import { useFrame } from "@react-three/fiber";
import { campaign } from "@lofi/game-core";
import { useMemo } from "react";
import { BufferAttribute, Color, CylinderGeometry, DoubleSide, DynamicDrawUsage, Euler, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, TorusGeometry, Vector3 } from "three";
import { PAINT } from "./greybox";
import { useOwned } from "./use-owned";
import type { OpenWalker } from "./walker";
import { glow } from "../scene/glow";

/** After the sim (-2), before the camera (-0.25). */
const TRIALS_FRAME_PRIORITY = -0.4;
const MM = 0.001;
/** An upright ring's radius (m) and how high its centre rides over the checkpoint (m: a body's middle). */
const RING_RADIUS = 2;
const RING_LIFT = 1.15;
/** The start marker's ring (lying flat, m) and its beam (m tall). */
const START_RADIUS = 1.4;
const BEAM_HEIGHT = 7;
/** A passed ring bursts out over this long (s) to this size. */
const BURST_SECONDS = 0.5;
const BURST_GROW = 1.8;
const MAX_RINGS = 10;

const NEXT = new Color(PAINT.ice);
const FINISH = new Color("#ffd54a");
const START = new Color("#ffd23f");

const position = new Vector3();
const quaternion = new Quaternion();
const scale = new Vector3();
const euler = new Euler(0, 0, 0, "YXZ");
const matrix = new Matrix4();
const tint = new Color();

/** A driving gate's ring radius (m) for a checkpoint of `radius` mm: most of it, standing on the road. */
function gateRadius(radius: number): number {
  return Math.max(RING_RADIUS, Math.min(4.6, (radius / 1000) * 0.55));
}

/** A course's start ring (m, lying flat): a driving course's is the ring a car stops in. */
function startRadius(course: Pick<campaign.TrialCourse, "drive">): number {
  return course.drive ? campaign.DRIVE_TRIAL_RULES.startReachMilli / 1000 : START_RADIUS;
}

/** The yaw (radians, a model facing +z) of the leg into checkpoint i: from the one before (or the start). */
function legYaw(course: campaign.TrialCourse, i: number): number {
  const to = course.checkpoints[i]!;
  const from = i > 0 ? course.checkpoints[i - 1]! : course.start;
  return Math.atan2(to.x - from.x, to.z - from.z);
}

export function OpenTrials({ walker, reducedMotion }: { walker: OpenWalker; reducedMotion: boolean }) {
  const courses = walker.chapter.trials;
  const parts = useMemo(() => {
    const ringGeometry = new TorusGeometry(1, 0.1, 8, 48);
    const ringMaterial = glow(new MeshBasicMaterial({ name: "open-trial-rings", color: 0xffffff, transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true, toneMapped: false }));
    const rings = new InstancedMesh(ringGeometry, ringMaterial, MAX_RINGS);
    rings.name = "open-trial-rings";
    rings.instanceMatrix.setUsage(DynamicDrawUsage);
    rings.frustumCulled = false;
    rings.renderOrder = 6;
    rings.setColorAt(0, NEXT);
    rings.instanceColor?.setUsage(DynamicDrawUsage);
    rings.count = 0;
    const coreGeometry = new TorusGeometry(1, 0.045, 6, 48);
    const coreMaterial = lamp(new MeshBasicMaterial({ name: "open-trial-cores", color: 0xffffff, toneMapped: false }));
    const cores = new InstancedMesh(coreGeometry, coreMaterial, MAX_RINGS);
    cores.name = "open-trial-cores";
    cores.instanceMatrix.setUsage(DynamicDrawUsage);
    cores.frustumCulled = false;
    cores.setColorAt(0, NEXT);
    cores.instanceColor?.setUsage(DynamicDrawUsage);
    cores.count = 0;
    const beamGeometry = new CylinderGeometry(1, 1, 1, 24, 1, true);
    beamGeometry.translate(0, 0.5, 0);
    // It fades out toward the top.
    const up = beamGeometry.getAttribute("position");
    beamGeometry.setAttribute("color", new BufferAttribute(Float32Array.from({ length: up.count * 4 }, (_, i) => (i % 4 === 3 ? (1 - up.getY(i >> 2)) ** 1.5 : 1)), 4));
    const beamMaterial = glow(new MeshBasicMaterial({ name: "open-trial-beams", color: 0xffffff, vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true, toneMapped: false }));
    const beams = new InstancedMesh(beamGeometry, beamMaterial, Math.max(1, courses.length));
    beams.name = "open-trial-beams";
    beams.instanceMatrix.setUsage(DynamicDrawUsage);
    beams.frustumCulled = false;
    beams.renderOrder = 6;
    beams.setColorAt(0, START);
    beams.instanceColor?.setUsage(DynamicDrawUsage);
    beams.count = 0;
    return { rings, ringGeometry, ringMaterial, cores, coreGeometry, coreMaterial, beams, beamGeometry, beamMaterial, time: 0, burst: { index: -1, course: -1, age: Number.POSITIVE_INFINITY }, seen: -1 };
  }, [courses.length]);
  useOwned(
    parts,
    () => {},
    (p) => {
      p.ringGeometry.dispose();
      p.ringMaterial.dispose();
      p.rings.dispose();
      p.coreGeometry.dispose();
      p.coreMaterial.dispose();
      p.cores.dispose();
      p.beamGeometry.dispose();
      p.beamMaterial.dispose();
      p.beams.dispose();
    },
  );

  useFrame((_, delta) => {
    const p = parts;
    const dt = walker.paused ? 0 : Math.min(0.1, Math.max(0, delta));
    p.time += dt;
    const trial = walker.state.trial;
    // A checkpoint just passed bursts.
    for (const e of walker.log) {
      if (e.tick <= p.seen) continue;
      if (e.kind === "trial-checkpoint") p.burst = { index: e.index, course: e.target ?? trial.id, age: 0 };
    }
    if (walker.log.length > 0) p.seen = walker.log[walker.log.length - 1]!.tick;
    p.burst.age += dt;

    let rings = 0;
    let cores = 0;
    let beams = 0;
    const pulse = reducedMotion ? 1 : 0.82 + 0.18 * Math.sin(p.time * 5);
    const place = (course: campaign.TrialCourse, i: number, size: number, color: Color, strength: number, core = false) => {
      const c = course.checkpoints[i]!;
      // A driving gate stands on the road (its foot just under the tarmac); a ring on foot rides at the body's middle.
      const r = course.drive ? gateRadius(c.radius) : RING_RADIUS;
      position.set(c.x * MM, c.y * MM + (course.drive ? r * 0.92 : RING_LIFT), c.z * MM);
      euler.set(0, legYaw(course, i), 0);
      quaternion.setFromEuler(euler);
      scale.setScalar(r * size);
      matrix.compose(position, quaternion, scale);
      p.rings.setMatrixAt(rings, matrix);
      p.rings.setColorAt(rings, tint.copy(color).multiplyScalar(strength));
      rings += 1;
      if (core && cores < MAX_RINGS) {
        p.cores.setMatrixAt(cores, matrix);
        p.cores.setColorAt(cores, color);
        cores += 1;
      }
    };
    courses.forEach((course, k) => {
      const running = trial.active && trial.id === k;
      if (running) {
        const last = course.checkpoints.length - 1;
        if (trial.next <= last) place(course, trial.next, reducedMotion ? 1 : 0.97 + 0.03 * pulse, trial.next === last ? FINISH : NEXT, 0.8 * pulse, true);
        if (trial.next + 1 <= last) place(course, trial.next + 1, 0.85, trial.next + 1 === last ? FINISH : NEXT, 0.3);
      } else {
        // The start marker: a ring on the ground and a beam over it.
        const s = course.start;
        position.set(s.x * MM, s.y * MM + 0.06, s.z * MM);
        euler.set(Math.PI / 2, 0, 0);
        quaternion.setFromEuler(euler);
        const sr = startRadius(course);
        scale.setScalar(sr * (reducedMotion ? 1 : 1 + 0.06 * Math.sin(p.time * 3)));
        matrix.compose(position, quaternion, scale);
        p.rings.setMatrixAt(rings, matrix);
        p.rings.setColorAt(rings, tint.copy(START).multiplyScalar(1.1));
        rings += 1;
        quaternion.identity();
        scale.set(sr * 0.8, course.drive ? BEAM_HEIGHT * 2 : BEAM_HEIGHT, sr * 0.8);
        matrix.compose(position, quaternion, scale);
        p.beams.setMatrixAt(beams, matrix);
        p.beams.setColorAt(beams, tint.copy(START).multiplyScalar(course.drive ? 0.14 : 0.3));
        beams += 1;
      }
      // The ring just passed bursts out and fades.
      if (p.burst.course === k && p.burst.age < BURST_SECONDS && p.burst.index >= 0 && p.burst.index < course.checkpoints.length && rings < MAX_RINGS) {
        const t = p.burst.age / BURST_SECONDS;
        place(course, p.burst.index, 1 + (BURST_GROW - 1) * t, p.burst.index === course.checkpoints.length - 1 ? FINISH : NEXT, 1.1 * (1 - t) * (1 - t));
      }
    });
    p.rings.count = rings;
    p.rings.visible = rings > 0;
    p.rings.instanceMatrix.needsUpdate = true;
    if (p.rings.instanceColor) p.rings.instanceColor.needsUpdate = true;
    p.cores.count = cores;
    p.cores.visible = cores > 0;
    p.cores.instanceMatrix.needsUpdate = true;
    if (p.cores.instanceColor) p.cores.instanceColor.needsUpdate = true;
    p.beams.count = beams;
    p.beams.visible = beams > 0;
    p.beams.instanceMatrix.needsUpdate = true;
    if (p.beams.instanceColor) p.beams.instanceColor.needsUpdate = true;
  }, TRIALS_FRAME_PRIORITY);

  return (
    <>
      <primitive object={parts.rings} />
      <primitive object={parts.cores} />
      <primitive object={parts.beams} />
    </>
  );
}
