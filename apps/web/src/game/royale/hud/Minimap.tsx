"use client";

/**
 * The minimap, top right: the island round you, north up, with the safe circle, the next one, the
 * cars and you. Outside the circle an arrow on its rim points the way back. A tap (or M) opens the
 * whole map. It moves every frame from the match itself, by style writes, never a React render.
 */
import { useEffect, useRef } from "react";
import type { ManualController } from "../../input";
import { cx } from "../../ui/cx";
import type { RoyaleLoop } from "../session/royale-loop";
import { interpolateBody, interpolateVehicle } from "../session/royale-logic";
import { IslandPicture, MAP_SEA, MapCarGlyph, circleStyle } from "./IslandMap";
import { MAP_HALF, MAP_SIZE, pointerDegrees, wayBack } from "./map-model";
import { ArrowGlyph } from "./glyphs";
import styles from "./royale-hud.module.css";

/** How much of the island the window shows across (metres): on the ground, and gliding from the rocket. */
export const MINIMAP_SPAN = 96;
export const MINIMAP_GLIDE_SPAN = 170;
/** Car markers it keeps ready (a match has rules.vehicleCount, 8). */
const MINIMAP_CARS = 12;

export function Minimap({ loop, controller, onOpen }: { loop: RoyaleLoop; controller: ManualController; onOpen(): void }) {
  const frame = useRef<HTMLSpanElement>(null);
  const layer = useRef<HTMLSpanElement>(null);
  const safe = useRef<HTMLSpanElement>(null);
  const next = useRef<HTMLSpanElement>(null);
  const pin = useRef<HTMLSpanElement>(null);
  const you = useRef<HTMLSpanElement>(null);
  const arrow = useRef<HTMLSpanElement>(null);
  const cars = useRef<(HTMLSpanElement | null)[]>([]);
  const loopRef = useRef(loop);
  loopRef.current = loop;

  useEffect(() => {
    let raf = 0;
    let side = frame.current?.clientWidth ?? 0;
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => (side = frame.current?.clientWidth ?? side)) : null;
    if (frame.current) observer?.observe(frame.current);
    const at = { x: 0, y: 0, z: 0 };
    const carAt = { x: 0, y: 0, z: 0, yaw: 0 };
    const last = { layer: "", size: -1, safe: "", next: "", pin: "", you: "", arrow: "", outside: -1, cars: [] as string[] };

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const current = loopRef.current;
      const state = current.state;
      const me = current.player;
      if (side <= 0 || !layer.current) return;
      interpolateBody(current.prev, current.curr, current.playerIndex, current.alpha, at);
      const gliding = me.stage === "glide";
      const span = gliding ? MINIMAP_GLIDE_SPAN : MINIMAP_SPAN;
      const perMetre = side / span;
      const size = Math.round(MAP_SIZE * perMetre);
      if (size !== last.size) {
        last.size = size;
        layer.current.style.width = `${size}px`;
        layer.current.style.height = `${size}px`;
      }
      const tx = (side / 2 - (at.x + MAP_HALF) * perMetre).toFixed(1);
      const tz = (side / 2 - (at.z + MAP_HALF) * perMetre).toFixed(1);
      const move = `translate3d(${tx}px, ${tz}px, 0)`;
      if (move !== last.layer) {
        last.layer = move;
        layer.current.style.transform = move;
      }

      const storm = state.storm;
      const circle = { x: storm.x * 0.001, z: storm.z * 0.001, radius: storm.radius * 0.001 };
      const safeKey = `${storm.x},${storm.z},${storm.radius}`;
      if (safe.current && safeKey !== last.safe) {
        last.safe = safeKey;
        safe.current.style.display = storm.radius > 0 ? "block" : "none";
        Object.assign(safe.current.style, circleStyle(circle));
      }
      const target = state.storm.circles[Math.min(storm.phase, storm.circles.length - 1)]!;
      const showNext = storm.stage !== "closed" && target.radius > 0 && target.radius < storm.radius - 500;
      const nextKey = showNext ? `${target.x},${target.z},${target.radius}` : "none";
      if (next.current && nextKey !== last.next) {
        last.next = nextKey;
        next.current.style.display = showNext ? "block" : "none";
        if (showNext) Object.assign(next.current.style, circleStyle({ x: target.x * 0.001, z: target.z * 0.001, radius: target.radius * 0.001 }));
      }
      const pinKey = gliding ? `${me.landX},${me.landZ}` : "none";
      if (pin.current && pinKey !== last.pin) {
        last.pin = pinKey;
        pin.current.style.display = gliding ? "block" : "none";
        if (gliding) Object.assign(pin.current.style, { left: `${((me.landX * 0.001 + MAP_HALF) / MAP_SIZE) * 100}%`, top: `${((me.landZ * 0.001 + MAP_HALF) / MAP_SIZE) * 100}%` });
      }
      // The cars (not the one you drive: you're its pointer), drawn between ticks like you.
      const vehicles = state.vehicles;
      for (let k = 0; k < cars.current.length; k += 1) {
        const element = cars.current[k];
        if (!element) continue;
        const car = vehicles[k];
        let key = "none";
        if (car && !gliding && car.driver !== current.playerIndex) {
          interpolateVehicle(current.vehiclePrev, current.vehicleCurr, k, current.alpha, carAt);
          const u = (((carAt.x + MAP_HALF) / MAP_SIZE) * 100).toFixed(2);
          const v = (((carAt.z + MAP_HALF) / MAP_SIZE) * 100).toFixed(2);
          key = `${u},${v},${pointerDegrees(carAt.yaw).toFixed(0)},${car.wreckedTick !== null ? 1 : 0}`;
          if (key !== last.cars[k]) {
            element.style.display = "block";
            element.style.left = `${u}%`;
            element.style.top = `${v}%`;
            element.style.rotate = `${pointerDegrees(carAt.yaw).toFixed(0)}deg`;
            if (car.wreckedTick !== null) element.dataset.wrecked = "";
            else delete element.dataset.wrecked;
          }
        } else if (key !== last.cars[k]) {
          element.style.display = "none";
        }
        last.cars[k] = key;
      }

      const turn = `${pointerDegrees(controller.yaw).toFixed(1)}deg`;
      if (you.current && turn !== last.you) {
        last.you = turn;
        you.current.style.rotate = turn;
      }

      // Outside the safe circle (on the island, still in): the way back and how far.
      const guide = wayBack(at.x, at.z, circle);
      const outside = me.stage === "ground" && guide.outside && storm.radius > 0 ? 1 : 0;
      if (outside !== last.outside) {
        last.outside = outside;
        if (arrow.current) arrow.current.style.display = outside ? "block" : "none";
      }
      if (outside) {
        const way = `${guide.degrees.toFixed(0)}deg`;
        if (way !== last.arrow) {
          last.arrow = way;
          if (arrow.current) arrow.current.style.rotate = way;
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
    };
  }, [controller]);

  return (
    <button type="button" onClick={onOpen} aria-label="Open the map" aria-keyshortcuts="M" className={styles.minimap}>
      <span ref={frame} aria-hidden="true" style={MAP_SEA} className={styles.minimapFrame}>
        <span ref={layer} className={styles.mapLayer}>
          <IslandPicture />
          <span ref={safe} className={styles.mapSafe} />
          <span ref={next} className={styles.mapNext} style={{ display: "none" }} />
          <span ref={pin} className={styles.minimapPin} style={{ display: "none" }} />
          {Array.from({ length: MINIMAP_CARS }, (_, k) => (
            <span
              key={k}
              ref={(element) => {
                cars.current[k] = element;
              }}
              className={styles.mapCar}
              style={{ display: "none" }}
            >
              <MapCarGlyph />
            </span>
          ))}
        </span>
        <span ref={you} className={cx(styles.mapYou, styles.minimapYou)}>
          <ArrowGlyph className="size-full" />
        </span>
        <span ref={arrow} className={styles.minimapWay} style={{ display: "none" }} />
      </span>
    </button>
  );
}
