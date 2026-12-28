"use client";

/** Snow streaming past as you fall from the rocket: the faster you drop, the longer and brighter it streaks. */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { BufferAttribute, BufferGeometry, DynamicDrawUsage, LineBasicMaterial, LineSegments } from "three";
import type { RoyaleLoop } from "../session/royale-loop";

const COUNT = 260;
/** They fill a box this far round the lens (m). */
const REACH = 9;
/** A streak is as long as the air moves in this time (s). */
const EXPOSURE = 0.045;

export function WindStreaks({ loop }: { loop: RoyaleLoop }) {
  const wind = useMemo(() => {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(COUNT * 6), 3).setUsage(DynamicDrawUsage));
    const material = new LineBasicMaterial({ color: "#f3f9ff", transparent: true, opacity: 0, depthWrite: false, fog: false });
    const lines = new LineSegments(geometry, material);
    lines.name = "royale-wind";
    lines.frustumCulled = false;
    lines.visible = false;
    const flakes = Float32Array.from({ length: COUNT * 3 }, () => (Math.random() - 0.5) * 2 * REACH);
    return { geometry, material, lines, flakes, strength: 0 };
  }, []);
  useEffect(
    () => () => {
      wind.geometry.dispose();
      wind.material.dispose();
    },
    [wind],
  );
  useFrame(({ camera }, delta) => {
    const me = loop.player;
    const hz = loop.state.rules.simHz * 0.001;
    const falling = me.stage === "glide" && loop.status === "live";
    const i = loop.playerIndex * 3;
    const vx = falling ? (loop.curr[i]! - loop.prev[i]!) * hz : 0;
    const vz = falling ? (loop.curr[i + 2]! - loop.prev[i + 2]!) * hz : 0;
    const vy = falling ? me.vy * hz : 0;
    const dt = loop.paused ? 0 : Math.min(delta, 0.05);
    wind.strength += (Math.max(0, Math.min(1, (-vy - 2) / 9)) - wind.strength) * (1 - Math.exp(-dt * 5));
    wind.lines.visible = wind.strength > 0.02;
    if (!wind.lines.visible) return;
    wind.material.opacity = 0.16 + 0.5 * wind.strength;
    const at = wind.geometry.getAttribute("position") as BufferAttribute;
    const wrap = (v: number, c: number) => c + ((((v - c + REACH) % (2 * REACH)) + 2 * REACH) % (2 * REACH)) - REACH;
    const { x, y, z } = camera.position;
    const f = wind.flakes;
    for (let k = 0; k < COUNT; k += 1) {
      const o = k * 3;
      f[o] = wrap(f[o]!, x);
      f[o + 1] = wrap(f[o + 1]!, y);
      f[o + 2] = wrap(f[o + 2]!, z);
      at.setXYZ(k * 2, f[o]!, f[o + 1]!, f[o + 2]!);
      at.setXYZ(k * 2 + 1, f[o]! - vx * EXPOSURE, f[o + 1]! - vy * EXPOSURE, f[o + 2]! - vz * EXPOSURE);
    }
    at.needsUpdate = true;
  });
  return <primitive object={wind.lines} />;
}
