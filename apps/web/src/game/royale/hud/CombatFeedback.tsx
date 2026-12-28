"use client";
/**
 * What shooting and being shot look like over the scene. All of it is decorative: the bars and the
 * prompts say it in words.
 *
 *   RoyaleReticle   the aim: four lines that open with your gun's spread, a ring for its recharge
 *                   or reload, and a snow-white cross when you land one
 *   DamageNumbers   how much, floating up from where it landed (the scene places them: damage-bus.ts)
 *   HurtSplats      hit: snow splats on the edge of the screen it came from, and an arrow that keeps
 *                   pointing at whoever threw it
 *   EdgeGlow        frost creeping in while the blizzard has you, coral while your health is low
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { chaseFov } from "../../battle/chase-camera";
import type { ManualController } from "../../input";
import manual from "../../ui/hud/manual.module.css";
import { ringOffset } from "../../ui/hud/manual-model";
import { spreadGap, type RoyaleHudSnapshot } from "../session/royale-logic";
import type { RoyaleLoop } from "../session/royale-loop";
import { LOW_HEALTH } from "./Vitals";
import { setDamageSink } from "./damage-bus";
import { edgePoint, hurtAngle } from "./map-model";
import styles from "./royale-hud.module.css";

/** Runs `later` after `ms`, unless the component goes first. */
function useTimers() {
  const timers = useRef(new Set<number>());
  useEffect(() => {
    const running = timers.current;
    return () => running.forEach((timer) => window.clearTimeout(timer));
  }, []);
  return useRef((ms: number, later: () => void) => {
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      later();
    }, ms);
    timers.current.add(timer);
  }).current;
}

/* ----------------------------------------------------------------- reticle */

const RING_RADIUS = 21;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
const MARKER_MS = 260;
type Marker = "hit" | "shield" | "head" | "knockout";

function useViewport() {
  const [view, setView] = useState({ width: 1280, height: 800 });
  useEffect(() => {
    const measure = () => setView({ width: window.innerWidth, height: window.innerHeight });
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return view;
}

export function RoyaleReticle({ loop, hud }: { loop: RoyaleLoop; hud: RoyaleHudSnapshot }) {
  const [marker, setMarker] = useState<{ id: number; kind: Marker } | null>(null);
  const view = useViewport();
  const after = useTimers();
  useEffect(() => {
    let id = 0;
    return loop.onEvent((event) => {
      let kind: Marker | null = null;
      if (event.kind === "hit" && event.who === loop.playerIndex && event.target !== loop.playerIndex) kind = event.head ? "head" : event.health > 0 ? "hit" : "shield";
      else if (event.kind === "knockout" && event.by === loop.playerIndex) kind = "knockout";
      if (!kind) return;
      id += 1;
      const mine = id;
      setMarker({ id: mine, kind });
      after(MARKER_MS, () => setMarker((now) => (now?.id === mine ? null : now)));
    });
  }, [loop, after]);

  const blocked = hud.swimming || hud.climbing;
  const reloading = hud.reload !== null;
  const ready = hud.gun >= 0 && hud.fireReady >= 1 && hud.mag > 0 && !reloading && !hud.drawing && !blocked;
  const busy = reloading || hud.fireReady < 1;
  const gap = spreadGap(hud.spread, chaseFov(view.width, view.height) * hud.zoom, view.height);
  const big = marker?.kind === "knockout" || marker?.kind === "head";
  return (
    <div aria-hidden="true" className={styles.centre} data-blocked={blocked || undefined}>
      <svg viewBox="-44 -44 88 88" width={88} height={88} data-ready={ready} className={manual.reticle} style={{ "--gap": gap.toFixed(1) } as CSSProperties}>
        {busy ? (
          <>
            <circle r={RING_RADIUS} strokeWidth="3" className={manual.reticleTrack} />
            <circle
              r={RING_RADIUS}
              strokeWidth="3"
              strokeDasharray={RING_LENGTH}
              strokeDashoffset={ringOffset(hud.reload ?? hud.fireReady, RING_LENGTH)}
              transform="rotate(-90)"
              className={manual.reticleFill}
            />
          </>
        ) : null}
        <g strokeWidth="3" strokeLinecap="round" className={manual.reticleLines}>
          <circle r="0.6" />
          <path d="M0 0V-6" className={styles.spreadUp} />
          <path d="M0 0V6" className={styles.spreadDown} />
          <path d="M0 0H-6" className={styles.spreadLeft} />
          <path d="M0 0H6" className={styles.spreadRight} />
        </g>
        {marker ? (
          <g key={marker.id} data-kind={marker.kind} strokeWidth={big ? 4 : 3} strokeLinecap="round" className={`${manual.hitMarker} ${styles.marker}`}>
            <path d={big ? "M-17 -17L-8 -8M17 -17L8 -8M-17 17L-8 8M17 17L8 8" : "M-13 -13L-8 -8M13 -13L8 -8M-13 13L-8 8M13 13L8 8"} />
          </g>
        ) : null}
      </svg>
    </div>
  );
}

/* ---------------------------------------------------------- damage numbers */

const DAMAGE_MS = 900;
const MAX_NUMBERS = 8;

interface Pop {
  id: number;
  x: number;
  y: number;
  amount: number;
  kind: "health" | "shield" | "head";
}

export function DamageNumbers() {
  const [pops, setPops] = useState<readonly Pop[]>([]);
  const after = useTimers();
  useEffect(() => {
    let id = 0;
    return setDamageSink((pop) => {
      // One number a hit: what it took off them, or off the car.
      const amount = Math.round(pop.shield + pop.health + (pop.car ?? 0));
      if (amount <= 0) return;
      id += 1;
      const mine = id;
      const kind = pop.head ? "head" : pop.health > 0 ? "health" : "shield";
      setPops((shown) => [...shown, { id: mine, x: pop.x + (Math.random() - 0.5) * 28, y: pop.y, amount, kind } as const].slice(-MAX_NUMBERS));
      after(DAMAGE_MS, () => setPops((shown) => shown.filter((p) => p.id !== mine)));
    });
  }, [after]);
  return (
    <div aria-hidden="true" className={styles.numbers}>
      {pops.map((pop) => (
        <span key={pop.id} className={styles.damage} data-kind={pop.kind} style={{ insetInlineStart: pop.x, insetBlockStart: pop.y }}>
          {pop.amount}
        </span>
      ))}
    </div>
  );
}

/* --------------------------------------------------------------- being hit */

const SPLAT_MS = 1800;
const MAX_SPLATS = 5;

interface Splat {
  id: number;
  from: number;
  /** Where on the screen's edge, 0..1. */
  x: number;
  y: number;
  turn: number;
  size: number;
}

/** A thrown snowball flattened on glass: a ragged blob and what flew off it. */
const SPLAT = "M52 14c9-3 15 4 22 6s15 0 17 9-6 13-5 21 6 15-1 21-15 1-22 4-10 14-20 13-10-12-17-17-18-3-20-12 8-13 9-21-4-16 4-20 13 4 19 3 8-5 14-7Z";

export function HurtSplats({ loop, controller }: { loop: RoyaleLoop; controller: ManualController }) {
  const [splats, setSplats] = useState<readonly Splat[]>([]);
  const arrows = useRef(new Map<number, HTMLElement>());
  const live = useRef<readonly Splat[]>([]);
  live.current = splats;
  const after = useTimers();

  /** Which way on the screen entrant `from` is: 0 is ahead, clockwise. */
  const angleTo = useCallback(
    (from: number) => {
      const me = loop.player;
      const them = loop.state.bodies[from];
      return them ? hurtAngle(controller.yaw, them.x - me.x, them.z - me.z) : 0;
    },
    [loop, controller],
  );

  useEffect(() => {
    let id = 0;
    return loop.onEvent((event) => {
      if (event.kind !== "hit" || event.target !== loop.playerIndex || event.who === loop.playerIndex) return;
      id += 1;
      const mine = id;
      const at = edgePoint(angleTo(event.who) + (Math.random() - 0.5) * 0.35);
      const splat = { id: mine, from: event.who, ...at, turn: Math.random() * 360, size: 0.8 + Math.min(0.7, (event.shield + event.health) / 60) };
      setSplats((shown) => [...shown, splat].slice(-MAX_SPLATS));
      after(SPLAT_MS, () => setSplats((shown) => shown.filter((s) => s.id !== mine)));
    });
  }, [loop, after, angleTo]);

  // The arrows keep pointing at them as you both move.
  const any = splats.length > 0;
  useEffect(() => {
    if (!any) return undefined;
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      for (const splat of live.current) {
        const arrow = arrows.current.get(splat.from);
        if (arrow) arrow.style.rotate = `${angleTo(splat.from).toFixed(3)}rad`;
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [any, angleTo]);

  const shooters = [...new Map(splats.map((s) => [s.from, s])).values()];
  return (
    <div aria-hidden="true" className={styles.hurt}>
      {splats.map((s) => (
        <svg key={s.id} viewBox="0 0 100 100" focusable="false" className={styles.splat} style={{ insetInlineStart: `${s.x * 100}%`, insetBlockStart: `${s.y * 100}%`, rotate: `${s.turn}deg`, "--size": s.size } as CSSProperties}>
          <path d={SPLAT} />
          <circle cx="12" cy="26" r="4.5" />
          <circle cx="90" cy="82" r="5.5" />
          <circle cx="82" cy="8" r="3" />
          <circle cx="20" cy="88" r="3.5" />
        </svg>
      ))}
      {shooters.map((s) => (
        <span
          key={s.from}
          ref={(element) => {
            if (element) arrows.current.set(s.from, element);
            else arrows.current.delete(s.from);
          }}
          className={styles.hurtArrow}
          style={{ rotate: `${angleTo(s.from)}rad` }}
        >
          <svg key={s.id} viewBox="0 0 60 24" focusable="false">
            <path d="M5 20 30 5 55 20" />
          </svg>
        </span>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------- the screen's edge */

export function EdgeGlow({ hud }: { hud: RoyaleHudSnapshot }) {
  const playing = hud.status === "live" && hud.stage === "ground";
  return (
    <>
      <div aria-hidden="true" data-on={playing && hud.outside} className={styles.frost} />
      <div aria-hidden="true" data-on={playing && hud.health > 0 && hud.health <= LOW_HEALTH} className={styles.lowHealth} />
    </>
  );
}
