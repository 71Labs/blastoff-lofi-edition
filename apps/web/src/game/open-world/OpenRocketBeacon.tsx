"use client";
/**
 * The rocket's beacon, restored (game-core's CH1_BEACON_FLAG, set by "Restore the beacon" at the
 * gantry's top): a gold column up from the rocket's nose and a gold beam sweeping round the
 * island from it, like the lighthouse's. It fades in over a second and a half when the flag is
 * set (and is simply on in a save that has it). In the chapter's ending (story.endingAt) the
 * sweep turns faster and the light is brighter. Under reduced motion it holds still. Two
 * additive draws, nothing allocated per frame.
 *
 * Its lamp reads from anywhere on the island: a glow at the nose (a soft halo that keeps a few
 * pixels across however far you are, through the haze), pulsing red while the beacon is out and
 * steady gold once it's restored. Two more additive sprites.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { campaign, openWorld } from "@lofi/game-core";
import { useEffect, useMemo } from "react";
import { BufferAttribute, Color, ConeGeometry, CylinderGeometry, DataTexture, DoubleSide, Group, Mesh, MeshBasicMaterial, RGBAFormat, Sprite, SpriteMaterial, type BufferGeometry } from "three";
import type { StoryRuntime } from "./story-runtime";
import type { OpenWalker } from "./walker";
import { glow } from "../scene/glow";

/** The rocket's nose over its foot (m): the beacon's lamp sits just under it. */
export const ROCKET_HEIGHT = 75;
const LAMP_DROP = 3;
const GOLD = new Color("#ffc94f");
/** The sweep's pace (radians a second), faster in the ending; the fade-in (s). */
const SWEEP = 0.45;
const SWEEP_ENDING = 1.1;
const FADE_IN = 1.5;

/** Vertex colours fading from `base` at one end of the geometry's y to black at the other (additive: to nothing). */
function fadeAlongY(g: BufferGeometry, from: number, to: number, strength: number): BufferGeometry {
  const pos = g.getAttribute("position");
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 1) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) - from) / (to - from)));
    const k = (1 - t) * (1 - t) * strength;
    colors[i * 3] = GOLD.r * k;
    colors[i * 3 + 1] = GOLD.g * k;
    colors[i * 3 + 2] = GOLD.b * k;
  }
  g.setAttribute("color", new BufferAttribute(colors, 3));
  return g;
}

const RED = new Color("#ff2a1f");

/** A soft round glow (white centre, fading out), as a DataTexture. */
function haloTexture(): DataTexture {
  const n = 64;
  const px = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const d = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / (n / 2);
      const a = Math.max(0, 1 - d) ** 2.2;
      const i = (y * n + x) * 4;
      px[i] = px[i + 1] = px[i + 2] = 255;
      px[i + 3] = Math.round(a * 255);
    }
  }
  const t = new DataTexture(px, n, n, RGBAFormat);
  t.needsUpdate = true;
  return t;
}

/** The lamp at the nose: a halo in the world (big near) and one a fixed few pixels on screen (seen from anywhere). */
function useRocketLamp(walker: OpenWalker, story: StoryRuntime, reducedMotion: boolean) {
  const parent = useThree((s) => s.scene);
  const lamp = useMemo(() => {
    const map = haloTexture();
    const near = glow(new SpriteMaterial({ map, color: RED, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
    const far = glow(new SpriteMaterial({ map, color: RED, transparent: true, depthWrite: false, fog: false, toneMapped: false, sizeAttenuation: false }));
    const world = new Sprite(near);
    world.scale.setScalar(9);
    const screen = new Sprite(far);
    screen.scale.setScalar(0.03);
    const group = new Group();
    group.name = "open-rocket-lamp";
    group.add(world, screen);
    return { group, map, near, far, world, screen };
  }, []);
  useEffect(() => {
    const rocket = campaign.CH1_ROCKET_AT;
    const foot = openWorld.standY(walker.world, rocket.x, rocket.z) / 1000;
    lamp.group.position.set(rocket.x / 1000, foot + ROCKET_HEIGHT + 0.6, rocket.z / 1000);
    parent.add(lamp.group);
    return () => {
      lamp.group.removeFromParent();
      lamp.map.dispose();
      lamp.near.dispose();
      lamp.far.dispose();
    };
  }, [parent, lamp, walker]);
  useFrame((state) => {
    const lit = walker.state.flags.includes(campaign.CH1_BEACON_FLAG);
    const t = state.clock.elapsedTime;
    // Out: a slow red pulse (a steady glow under reduced motion). Restored: steady gold.
    const pulse = lit || reducedMotion ? 1 : 0.55 + 0.45 * Math.max(0, Math.sin(t * 2.4)) ** 2;
    const colour = lit ? GOLD : RED;
    lamp.near.color.copy(colour);
    lamp.far.color.copy(colour);
    lamp.near.opacity = (lit ? 0.9 : 0.85) * pulse;
    lamp.far.opacity = pulse;
    lamp.world.scale.setScalar((lit ? 12 : 9) * (0.8 + 0.2 * pulse) * (story.endingAt >= 0 ? 1.3 : 1));
  });
}

export function OpenRocketBeacon({ walker, story, reducedMotion }: { walker: OpenWalker; story: StoryRuntime; reducedMotion: boolean }) {
  useRocketLamp(walker, story, reducedMotion);
  const parent = useThree((s) => s.scene);
  const parts = useMemo(() => {
    const group = new Group();
    group.name = "open-rocket-beacon";
    group.visible = false;
    const material = glow(new MeshBasicMaterial({ name: "rocket-beacon", vertexColors: true, transparent: true, opacity: 0, depthWrite: false, side: DoubleSide, forceSinglePass: true, toneMapped: false, fog: false }));
    // The column: up from the lamp, 180 m, fading.
    const column = new Mesh(fadeAlongY(new CylinderGeometry(1.1, 0.5, 180, 16, 1, true).translate(0, 90, 0), 0, 180, 0.6), material);
    // The beam: a cone lying along +z from the lamp, 240 m long, fading out to its far end.
    const coneGeo = new ConeGeometry(10, 240, 20, 4, true);
    coneGeo.translate(0, -120, 0);
    fadeAlongY(coneGeo, 0, -240, 0.32);
    coneGeo.rotateX(-Math.PI / 2);
    const beam = new Mesh(coneGeo, material);
    const sweep = new Group();
    sweep.add(beam);
    // Tipped a touch down, so it lands across the island.
    beam.rotation.x = 0.06;
    group.add(column, sweep);
    return { group, material, column, sweep };
  }, []);
  useEffect(() => {
    const rocket = campaign.CH1_ROCKET_AT;
    const foot = openWorld.standY(walker.world, rocket.x, rocket.z) / 1000;
    parts.group.position.set(rocket.x / 1000, foot + ROCKET_HEIGHT - LAMP_DROP, rocket.z / 1000);
    parent.add(parts.group);
    return () => {
      parts.group.removeFromParent();
      parts.column.geometry.dispose();
      (parts.sweep.children[0] as Mesh).geometry.dispose();
      parts.material.dispose();
    };
  }, [parent, parts, walker]);
  const fade = useMemo(() => ({ on: 0, angle: 0 }), []);
  useFrame((_, delta) => {
    const dt = Math.min(0.1, Math.max(0, delta));
    const lit = walker.state.flags.includes(campaign.CH1_BEACON_FLAG);
    fade.on = lit ? (reducedMotion ? 1 : Math.min(1, fade.on + dt / FADE_IN)) : 0;
    parts.group.visible = fade.on > 0;
    if (!parts.group.visible) return;
    const ending = story.endingAt >= 0;
    if (!reducedMotion && !walker.paused) fade.angle += dt * (ending ? SWEEP_ENDING : SWEEP);
    parts.sweep.rotation.y = fade.angle;
    parts.material.opacity = fade.on * (ending ? 0.9 : 0.65);
  });
  return null;
}
