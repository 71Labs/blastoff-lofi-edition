"use client";
/**
 * The open world viewer's camera, and its benchmark.
 *
 * Free fly: W/A/S/D or the arrows to move, drag to look, Shift to go fast, Q/E down and up. It
 * never goes under 1.5 m over the ground. `?at=x,y,z,yaw[,pitch]` starts it there.
 *
 * `?bench=flythrough`: the camera rides the scripted flight (flight.ts) instead; each frame it
 * records the frame time and the last frame's draw calls and triangles (renderer.info), and
 * long tasks (PerformanceObserver), and at the end puts the result on `window.__owBench`.
 *
 * Every frame it also writes the point the sun's shadow box should follow (`focus`): the ground
 * a little ahead of the camera.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { Vector3 } from "three";
import type { campaign } from "@lofi/game-core";
import { BenchRecorder, buildFlythrough, groundAt, lookToward, viewDirection, type BenchResult, type View } from "./flight";

declare global {
  interface Window {
    __owBench?: BenchResult & { done: true };
    __owBenchProgress?: number;
    __owStats?: { calls: number; tris: number; fps: number; x: number; y: number; z: number };
  }
}

type Chapter = Pick<campaign.ChapterWorld, "world" | "districts">;

const SPEED = 24;
const FAST = 4;
const LOOK_RATE = 0.0035;

export interface CameraProps {
  chapter: Chapter;
  start: View;
  bench: boolean;
  tier: string;
  /** Written every frame: where the shadow box goes (m). */
  focus: { x: number; z: number };
  /** Stats for the overlay, written every frame. */
  stats: { calls: number; tris: number; frameMs: number; x: number; y: number; z: number };
}

export function OpenCamera({ chapter, start, bench, tier, focus, stats }: CameraProps) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const field = chapter.world.field;
  const view = useRef({ ...start });
  const keys = useRef(new Set<string>());
  const flight = useMemo(() => (bench ? buildFlythrough(chapter) : null), [bench, chapter]);
  const run = useRef<{ t0: number; last: number; recorder: BenchRecorder; warm: number; done: boolean; tasks: { count: number; ms: number } } | null>(null);

  // Keys and drag-to-look (not while the benchmark flies).
  useEffect(() => {
    if (bench) return;
    const held = keys.current;
    const down = (e: KeyboardEvent) => {
      held.add(e.code);
      if (e.code.startsWith("Arrow")) e.preventDefault();
    };
    const up = (e: KeyboardEvent) => held.delete(e.code);
    const blur = () => held.clear();
    const element = gl.domElement;
    let drag: { x: number; y: number; id: number } | null = null;
    const press = (e: PointerEvent) => {
      drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
      element.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return;
      view.current.yaw += (e.clientX - drag.x) * LOOK_RATE * (180 / Math.PI);
      view.current.pitch = Math.max(-85, Math.min(85, view.current.pitch - (e.clientY - drag.y) * LOOK_RATE * (180 / Math.PI)));
      drag.x = e.clientX;
      drag.y = e.clientY;
    };
    const release = (e: PointerEvent) => {
      if (drag?.id === e.pointerId) drag = null;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    element.addEventListener("pointerdown", press);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", release);
    element.addEventListener("pointercancel", release);
    element.style.touchAction = "none";
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
      element.removeEventListener("pointerdown", press);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", release);
      element.removeEventListener("pointercancel", release);
    };
  }, [bench, gl]);

  // Long tasks while the benchmark runs.
  useEffect(() => {
    if (!bench || typeof PerformanceObserver === "undefined") return;
    let observer: PerformanceObserver | null = null;
    try {
      observer = new PerformanceObserver((list) => {
        const r = run.current;
        if (!r || r.done) return;
        for (const entry of list.getEntries()) {
          r.tasks.count += 1;
          r.tasks.ms += entry.duration;
        }
      });
      observer.observe({ type: "longtask", buffered: false });
    } catch {
      // Long tasks aren't reported in this browser; the frame times still are.
    }
    return () => observer?.disconnect();
  }, [bench]);

  const target = useMemo(() => new Vector3(), []);
  useFrame((_, delta) => {
    const info = gl.info.render;
    // renderer.info still holds the last frame's numbers (it resets as the next render starts).
    stats.calls = info.calls;
    stats.tris = info.triangles;
    stats.frameMs = delta * 1000;

    if (flight) {
      const now = performance.now();
      run.current ??= { t0: now, last: now, recorder: new BenchRecorder(), warm: 0, done: false, tasks: { count: 0, ms: 0 } };
      const r = run.current;
      const t = (now - r.t0) / 1000;
      const p = flight.sample(Math.min(t, flight.duration));
      camera.position.set(p.x, p.y, p.z);
      camera.lookAt(p.lx, p.ly, p.lz);
      if (!r.done) {
        // The first frames are still uploading; the rest count.
        if (r.warm < 20) r.warm += 1;
        else r.recorder.frame(now - r.last, info.calls, info.triangles, [p.x, p.y, p.z]);
        window.__owBenchProgress = Math.min(1, t / flight.duration);
        if (t >= flight.duration) {
          r.done = true;
          window.__owBench = { ...r.recorder.result(tier, t, r.tasks), done: true };
        }
      }
      r.last = now;
    } else {
      const v = view.current;
      const held = keys.current;
      const fast = held.has("ShiftLeft") || held.has("ShiftRight") ? FAST : 1;
      const step = SPEED * fast * Math.min(delta, 0.1);
      const forward = (held.has("KeyW") || held.has("ArrowUp") ? 1 : 0) - (held.has("KeyS") || held.has("ArrowDown") ? 1 : 0);
      const right = (held.has("KeyD") || held.has("ArrowRight") ? 1 : 0) - (held.has("KeyA") || held.has("ArrowLeft") ? 1 : 0);
      const rise = (held.has("KeyE") ? 1 : 0) - (held.has("KeyQ") ? 1 : 0);
      const [dx, dy, dz] = viewDirection(v.yaw, v.pitch);
      const yaw = (v.yaw * Math.PI) / 180;
      v.x += (dx * forward + Math.cos(yaw) * right) * step;
      v.y += (dy * forward + rise) * step;
      v.z += (dz * forward + Math.sin(yaw) * right) * step;
      v.y = Math.max(v.y, groundAt(field, v.x, v.z) + 1.5);
      camera.position.set(v.x, v.y, v.z);
      target.set(v.x + dx, v.y + dy, v.z + dz);
      camera.lookAt(target);
    }

    // The shadow box: on the ground a little ahead of the camera.
    const pos = camera.position;
    camera.getWorldDirection(target);
    const flat = Math.hypot(target.x, target.z) || 1;
    const ahead = Math.min(40, Math.max(8, pos.y - groundAt(field, pos.x, pos.z)));
    focus.x = pos.x + (target.x / flat) * ahead;
    focus.z = pos.z + (target.z / flat) * ahead;
    stats.x = pos.x;
    stats.y = pos.y;
    stats.z = pos.z;
  }, -1);

  return null;
}

/** The camera's starting view: `?at=` if given, else over Thaw Cove's sea looking at the rocket. */
export function defaultView(): View {
  const from = { x: 410, y: 70, z: 520 };
  const rocket = { x: 0, y: 60, z: -410 };
  return { ...from, ...lookToward(from, rocket) };
}
