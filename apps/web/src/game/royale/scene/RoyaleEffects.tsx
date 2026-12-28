"use client";

/**
 * What a match's events look like (loop.frameEvents, read once a frame): the snow every shot sends
 * (snow-fx.ts) from its muzzle to where it bursts and sticks, spent cases, a frost on a frozen yeti,
 * the powder thrown up by a landing, a crash or a yeti going down, and your damage numbers.
 */
import { royale } from "@lofi/game-core";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { Vector3, type Camera } from "three";
import { emitDamagePop } from "../hud/damage-bus";
import type { RoyaleLoop } from "../session/royale-loop";
import type { EntrantsRuntime } from "./entrants-runtime";
import { CasingField } from "./gun-effects";
import { buildCasing } from "./gun-models";
import { ChunkField, PowderField, SnowRounds, SplatField, type Carrier, type Round } from "./snow-fx";
import { surfaceNormal } from "./surface-normal";

const MM = 0.001;
/**
 * Each gun's snow (WEAPON_CLASSES order): the round's radius (m), the blast at the muzzle, how big it
 * bursts, and when its case flies after the shot (s) and how big that is.
 */
const SNOW = [
  { radius: 0.07, blast: 0.8, burst: 0.8, eject: 0, casing: 1 },
  { radius: 0.058, blast: 0.6, burst: 0.65, eject: 0, casing: 1 },
  { radius: 0.075, blast: 0.9, burst: 0.9, eject: 0, casing: 1.15 },
  { radius: 0.05, blast: 1.9, burst: 0.55, eject: 0.3, casing: 1.9 },
  { radius: 0.095, blast: 2.1, burst: 1.7, eject: 0.5, casing: 1.6 },
] as const;
/** Cases fly only from guns within this of the camera (m); a trail and a burst are full only within these. */
const CASE_NEAR = 22;
const TRAIL_NEAR = 60;
const BURST_NEAR = 75;
/** A case leaves its port at about this speed (m/s). */
const CASE_SPEED = 2.2;
/** Snow stays where it lands this long, and on a yeti this long (s). */
const SPLAT_SECONDS = 16;
const STUCK_SECONDS = 4;
/** A yeti's fur stands this far off its middle (m). */
const FUR_RADIUS = 0.46;

export function RoyaleEffects({ loop, runtimeRef, reducedMotion }: { loop: RoyaleLoop; runtimeRef: { current: EntrantsRuntime | null }; reducedMotion: boolean }) {
  const fx = useMemo(() => {
    const casing = buildCasing();
    return {
      casing,
      cases: new CasingField(casing),
      rounds: new SnowRounds(loop.state.rules.snowGravityMilli * MM),
      powder: new PowderField(),
      chunks: new ChunkField(),
      splats: new SplatField(),
      /** Cases waiting for a pump or a bolt: whose, and the loop time they go. */
      pending: [] as { who: number; at: number; scale: number }[],
      /** What each round about to burst hit, by its id. */
      hits: new Map<number, { on: string; target: number; head: boolean }>(),
      /** Where each entrant's last round burst (m): a hit on a car shows its number there. */
      ends: new Float32Array(loop.state.bodies.length * 3),
      time: 0,
      shotTick: new Map<number, number>(),
      a: new Vector3(),
      b: new Vector3(),
      c: new Vector3(),
      muzzle: new Vector3(),
    };
  }, [loop]);
  useEffect(
    () => () => {
      fx.cases.dispose();
      fx.casing.dispose();
      fx.rounds.dispose();
      fx.powder.dispose();
      fx.chunks.dispose();
      fx.splats.dispose();
    },
    [fx],
  );
  const size = useThree((state) => state.size);

  const frame = useMemo(() => {
    const { a, b, c } = fx;
    let runtime: EntrantsRuntime | null = null;
    let eye: Camera["position"] = new Vector3();

    const carrier: Carrier = (who, out) => {
      const view = runtime?.views[who];
      if (!runtime || !view || runtime.display.visible[who] === 0 || !view.group.visible) return false;
      out.x = runtime.display.x[who]!;
      out.y = runtime.display.y[who]!;
      out.z = runtime.display.z[who]!;
      out.yaw = view.facing;
      return true;
    };

    const trail = (round: Round): void => {
      if (reducedMotion) return;
      const near = eye.distanceTo(round.at);
      if (near > TRAIL_NEAR) return;
      const length = round.at.distanceTo(round.was);
      const steps = Math.min(7, Math.ceil(length / (near < 20 ? 0.55 : 1.3)));
      for (let k = 0; k < steps; k += 1) {
        a.lerpVectors(round.was, round.at, (k + Math.random()) / steps);
        b.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.35);
        fx.powder.emit(a, b, round.radius * 1.5, round.radius * 4.5, 0.34, 0.5);
      }
    };

    const landed = (round: Round): void => {
      const hit = fx.hits.get(round.id);
      fx.hits.delete(round.id);
      if (!hit || eye.distanceTo(round.at) > BURST_NEAR) return;
      const look = SNOW[round.gun] ?? SNOW[2];
      const at = a.copy(round.at);
      const back = b.copy(round.velocity).normalize().negate();
      const normal = c;
      let stuck = -1;
      if (hit.on === "body" && hit.target >= 0 && runtime) {
        // Out on the fur, on the side it came from.
        const { display } = runtime;
        normal.set(back.x, back.y * 0.4, back.z).normalize();
        at.set(display.x[hit.target]! + normal.x * FUR_RADIUS, at.y, display.z[hit.target]! + normal.z * FUR_RADIUS);
        stuck = hit.target;
      } else if (hit.on === "ground") surfaceNormal(at, back, normal);
      else normal.copy(hit.on === "water" ? UP : back);
      const big = look.burst * (hit.head ? 1.3 : 1);
      const chunks = reducedMotion ? 2 : Math.round(9 * big);
      fx.powder.burst(at, normal, reducedMotion ? 2 : Math.round(5 + 5 * big), 2.6 * big, 0.55, 0.2 * big, 0.55, 0.75);
      fx.chunks.burst(at, normal, chunks, 3.4 * Math.sqrt(big), 0.055 * big);
      if (hit.on === "ground") fx.splats.add(at, normal, 0.34 * big * (0.85 + Math.random() * 0.4), SPLAT_SECONDS);
      else if (stuck >= 0) fx.splats.add(at, normal, 0.27 * big, STUCK_SECONDS, stuck, carrier);
    };

    /** Powder and lumps thrown up round someone's feet. */
    const thump = (x: number, y: number, z: number, hard: number): void => {
      a.set(x, y + 0.12, z);
      const count = reducedMotion ? 3 : Math.round(10 + 16 * hard);
      for (let k = 0; k < count; k += 1) {
        const turn = (k / count) * Math.PI * 2 + Math.random() * 0.4;
        b.set(Math.cos(turn), 0.12 + Math.random() * 0.3, Math.sin(turn)).multiplyScalar((2.5 + 5 * hard) * (0.6 + Math.random() * 0.6));
        fx.powder.emit(a, b, 0.35 + 0.4 * hard, 0.9 + 1.1 * hard, 0.7 + 0.5 * hard, 0.7);
      }
      if (!reducedMotion) fx.chunks.burst(a, UP, Math.round(8 + 16 * hard), 3 + 3 * hard, 0.09);
    };

    const pop = (camera: Camera, at: Vector3, lift: number, amount: { shield: number; health: number; car?: number; ram?: boolean; head?: boolean }): void => {
      const screen = b.copy(at);
      screen.y += lift;
      screen.project(camera);
      if (screen.z < 1 && Math.abs(screen.x) <= 1.1 && Math.abs(screen.y) <= 1.1) emitDamagePop({ x: ((screen.x + 1) / 2) * size.width, y: ((1 - screen.y) / 2) * size.height, ...amount });
    };

    /** A case flies from entrant `who`'s port, when its gun is drawn and in view. */
    const eject = (who: number, scale: number): void => {
      if (runtime?.eject(who, a, b)) fx.cases.spawn(a, b, CASE_SPEED, scale);
    };

    return (camera: Camera): void => {
      runtime = runtimeRef.current;
      eye = camera.position;
      const { state } = loop;
      const seconds = loop.time - fx.time;
      fx.time = loop.time;
      const dt = Math.max(0, Math.min(0.1, seconds));
      const you = loop.playerIndex;
      if (runtime)
        for (const event of loop.frameEvents) {
          if (event.kind === "shot") {
            const look = SNOW[event.weapon] ?? SNOW[2];
            const muzzle = runtime.muzzle(event.who, fx.muzzle);
            a.set(event.x, event.y, event.z).multiplyScalar(MM);
            b.set(event.vx, event.vy, event.vz).multiplyScalar(MM);
            fx.rounds.fire(event.snow, event.who, event.weapon, look.radius, a, b, muzzle);
            fx.shotTick.set(event.snow, state.tick);
            if (event.pellet === 0 && muzzle && eye.distanceTo(muzzle) < BURST_NEAR) {
              // Cold gas and loose snow, out of the barrel and round its brake.
              b.normalize();
              const n = reducedMotion ? 2 : Math.round(5 + 5 * look.blast);
              fx.powder.burst(muzzle, b, n, 5.5 * look.blast, 0.22, 0.16 * look.blast, 0.32, 0.8);
              fx.powder.burst(muzzle, b, Math.round(n / 2), 1.6 * look.blast, 0.9, 0.12 * look.blast, 0.5, 0.45);
              if (!reducedMotion) fx.chunks.burst(muzzle, b, Math.round(3 * look.blast), 5, 0.022);
              if (eye.distanceTo(muzzle) < CASE_NEAR) {
                if (look.eject === 0) eject(event.who, look.casing);
                else if (fx.pending.length < 16) fx.pending.push({ who: event.who, at: loop.time + look.eject, scale: look.casing });
              }
            }
          } else if (event.kind === "splat") {
            a.set(event.x, event.y, event.z).multiplyScalar(MM);
            fx.ends.set([a.x, a.y, a.z], event.who * 3);
            const left = fx.shotTick.get(event.snow) ?? state.tick;
            fx.shotTick.delete(event.snow);
            if (fx.rounds.burst(event.snow, state.tick - left + 1, a)) fx.hits.set(event.snow, { on: event.on, target: event.target ?? -1, head: event.head === true });
          } else if (event.kind === "hit" && event.vehicle !== undefined) {
            if (event.who === you && (event.vehicleDamage ?? 0) > 0) pop(camera, a.fromArray(fx.ends, event.who * 3), 0.45, { shield: 0, health: 0, car: event.vehicleDamage ?? 0 });
          } else if (event.kind === "hit" && event.target >= 0) {
            if (event.who === you && event.target !== you) pop(camera, runtime.chest(event.target, a), 0.45, { shield: event.shield, health: event.health, ram: event.ram !== undefined, head: event.head === true });
          } else if (event.kind === "ram" || event.kind === "crash") {
            thump(event.x * MM, event.y * MM, event.z * MM, Math.max(0.2, Math.min(1, (event.speed - 130) / 390)));
          } else if (event.kind === "land") {
            const body = state.bodies[event.who]!;
            if (!body.swimming) thump(runtime.display.x[event.who]!, body.y * MM, runtime.display.z[event.who]!, Math.max(0.15, Math.min(1, event.speed / 420)));
          } else if (event.kind === "knockout") {
            const at = runtime.chest(event.victim, a);
            fx.powder.burst(c.copy(at), UP, reducedMotion ? 4 : 18, 3.5, 0.95, 0.5, 0.9, 0.8);
            if (!reducedMotion) fx.chunks.burst(c, UP, 22, 4.5, 0.1);
          } else if (event.kind === "ability" && event.ability === "freeze" && event.target !== null) {
            const at = runtime.chest(event.target, a);
            fx.powder.burst(c.copy(at), UP, reducedMotion ? 4 : 16, 3, 1, 0.45, 0.8, 0.8);
          }
        }
      for (let k = fx.pending.length - 1; k >= 0; k -= 1) {
        const job = fx.pending[k]!;
        if (loop.time < job.at) continue;
        fx.pending.splice(k, 1);
        eject(job.who, job.scale);
      }
      fx.rounds.update(dt * state.rules.simHz, trail, landed);
      fx.powder.update(dt);
      fx.chunks.update(dt, floorHeight);
      fx.splats.update(dt, carrier);
      fx.cases.update(dt, floorHeight);
    };
  }, [fx, loop, runtimeRef, reducedMotion, size]);

  useFrame(({ camera }) => frame(camera));

  return (
    <>
      <primitive object={fx.rounds.mesh} />
      <primitive object={fx.splats.mesh} />
      <primitive object={fx.chunks.mesh} />
      <primitive object={fx.powder.mesh} />
      <primitive object={fx.cases.mesh} />
    </>
  );
}

const UP = new Vector3(0, 1, 0);

/** The ground's (or the water's) height under (x, z), metres: where a case or a lump of snow lands. */
function floorHeight(x: number, z: number): number {
  const w = royale.world();
  return Math.max(royale.heightAtMilli(Math.round(x * 1000), Math.round(z * 1000), w), w.waterLevelMilli) * MM;
}
