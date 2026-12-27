"use client";
/**
 * The open world's map (chapter 1's baked picture: campaign-map-manifest.ts, written by
 * scripts/map/bake.mjs):
 *
 *   Minimap   top right in the HUD's minimap slot (left of pause; 6rem, 5rem on short screens):
 *             a round window on the island round you that turns with the view (the way you look
 *             is up; an N rides the rim), you as the yellow pointer in its middle, and round you the
 *             beacons (gold once lit), the crew, the trials' starts, the shoals, the camps and
 *             bosses (grey once cleared) and your parked car, upright as the map turns; the
 *             objective's diamond, kept on the rim when it's further. A tap or a click (or M, or a
 *             pad's touchpad) opens the full map. It moves every frame through style writes on a
 *             few nodes, never a React render; the marks re-render once a second at most, when
 *             they change.
 *   FullMap   a native modal <dialog> (the game waits under it): the whole island, north up, with
 *             every mark (the caches and fragments you've found too) and you; zoom (the wheel, a
 *             pinch, the + and - buttons, a pad's L2 and R2) and pan (a drag, the pad's right
 *             stick), Centre on me; the beacons are buttons (the pad's d-pad and stick move
 *             between them: PadMenuNavigator), a lit one picked offers fast travel there
 *             (OpenWorldView's fastTravel), with why not when you can't (at the wheel, in a
 *             trial); a legend. M, Escape, a pad's Circle or Close map shut it.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { pollPads } from "@/game/input";
import { IconButton } from "@/game/ui/components/Button";
import { Glyph } from "@/game/ui/components/Icon";
import { Action, Eyebrow } from "@/game/ui/components/Kit";
import { KeyOrPad, PadGlyph, usePadHints } from "@/game/ui/components/PadGlyph";
import { cx } from "@/game/ui/cx";
import manual from "@/game/ui/hud/manual.module.css";
import { MapNames } from "./MapNames";
import { YouGlyph } from "./YouGlyph";
import { CAMPAIGN_MAP } from "./campaign-map-manifest";
import { MAP_MARK_KINDS, MAP_MARK_LABELS, clampView, mapMarks, mapUv, minimapTurn, pointerTurn, rimClamp, turnPoint, windowToWorld, zoomAbout, type MapMark, type MapMarkKind, type MapView } from "./map-view";
import type { PlayRuntime } from "./OpenPlay";
import styles from "./side.module.css";

/** How a mark changes once you've dealt with it (the legend). */
const DONE_LOOK: Partial<Record<MapMarkKind, string>> = { beacon: "yellow once lit", camp: "grey once cleared", outpost: "yellow once yours" };

const BOUNDS = CAMPAIGN_MAP.bounds;
/** How much of the island the minimap shows across (m). */
const MINIMAP_SPAN = 150;
/** The minimap's marks: no found caches or fragments (they'd crowd it); the objective rides on its own. */
const MINIMAP_KINDS: ReadonlySet<MapMarkKind> = new Set(["beacon", "crew", "trial", "shoal", "camp", "outpost", "boss", "secret", "car"]);

/** The marks' key: a re-render only when what they show changes. */
const marksKey = (marks: readonly MapMark[]) => marks.map((m) => `${m.key}:${Math.round(m.x)}:${Math.round(m.z)}:${m.done ? 1 : 0}:${m.stage ?? ""}`).join("|");

function useMarks(runtime: PlayRuntime, everyMs: number, live: boolean): MapMark[] {
  const [marks, setMarks] = useState<MapMark[]>(() => mapMarks(runtime.walker.chapter, runtime.walker.state, runtime.parked));
  useEffect(() => {
    if (!live) return undefined;
    let key = "";
    const read = () => {
      const next = mapMarks(runtime.walker.chapter, runtime.walker.state, runtime.parked);
      const k = marksKey(next);
      if (k !== key) {
        key = k;
        setMarks(next);
      }
    };
    read();
    const timer = window.setInterval(read, everyMs);
    return () => window.clearInterval(timer);
  }, [runtime, everyMs, live]);
  return marks;
}

/** A mark's glyph (CSS: side.module.css .mark[data-kind]). */
function MarkGlyph() {
  return <span className={cx(styles.glyph, "block")} />;
}

/* ------------------------------------------------------------------ the minimap */

export function Minimap({ runtime, hires, onOpen }: { runtime: PlayRuntime; /** The sharper picture. */ hires: boolean; onOpen: () => void }) {
  const family = usePadHints();
  const frame = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const north = useRef<HTMLSpanElement>(null);
  const objective = useRef<HTMLSpanElement>(null);
  const [side, setSide] = useState(96);
  const marks = useMarks(runtime, 1000, true);
  const shown = useMemo(() => marks.filter((m) => MINIMAP_KINDS.has(m.kind)), [marks]);
  const goal = marks.find((m) => m.kind === "objective") ?? null;
  const goalRef = useRef(goal);
  goalRef.current = goal;
  const perM = side / MINIMAP_SPAN;
  const mapPx = BOUNDS.size * perM;

  useEffect(() => {
    const el = frame.current;
    if (!el) return undefined;
    const measure = () => setSide(el.clientWidth || 96);
    measure();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, []);

  useEffect(() => {
    let raf = 0;
    const last = { layer: "", north: "", goal: "" };
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const el = layer.current;
      if (!el) return;
      const s = runtime.stats;
      const turn = minimapTurn(runtime.controller.yaw);
      const px = (s.x - BOUNDS.minX) * perM;
      const py = (s.z - BOUNDS.minZ) * perM;
      const half = side / 2;
      const t = `translate3d(${half.toFixed(1)}px, ${half.toFixed(1)}px, 0) rotate(${turn.toFixed(4)}rad) translate3d(${(-px).toFixed(1)}px, ${(-py).toFixed(1)}px, 0)`;
      if (t !== last.layer) {
        last.layer = t;
        el.style.transform = t;
        el.style.setProperty("--upright", `${(-turn).toFixed(4)}rad`);
      }
      // North on the rim.
      const n = turnPoint(0, -(half - 9), turn);
      const nt = `translate3d(${(n.x - 4).toFixed(1)}px, ${(n.y - 6).toFixed(1)}px, 0)`;
      if (north.current && nt !== last.north) {
        last.north = nt;
        north.current.style.transform = nt;
      }
      // The objective: where it is, or on the rim toward it.
      const g = goalRef.current;
      const o = objective.current;
      if (o) {
        let key = "none";
        if (g) {
          const d = turnPoint((g.x - s.x) * perM, (g.z - s.z) * perM, turn);
          const c = rimClamp(d.x, d.y, half - 8);
          key = `translate3d(${(half + c.x).toFixed(1)}px, ${(half + c.y).toFixed(1)}px, 0)${c.clamped ? ":rim" : ""}`;
          if (key !== last.goal) {
            o.style.transform = key.replace(":rim", "");
            o.dataset.rim = String(c.clamped);
          }
        }
        if (key !== last.goal) {
          o.style.display = g ? "block" : "none";
          last.goal = key;
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [runtime, side, perM]);

  return (
    <button type="button" onClick={onOpen} aria-label="Open the map" aria-keyshortcuts="M" className="pointer-events-auto relative block size-full touch-manipulation rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring">
      <div ref={frame} aria-hidden="true" className={cx(styles.mapFrame, "size-full rounded-full")}>
        <div ref={layer} className={styles.mapLayer} style={{ width: mapPx, height: mapPx }}>
          <img src={CAMPAIGN_MAP.files[hires ? 2048 : 1024]} alt="" draggable={false} decoding="async" className={styles.mapImage} />
          {shown.map((m) => {
            const { u, v } = mapUv(BOUNDS, m.x, m.z);
            return (
              <span key={m.key} data-kind={m.kind} data-done={m.done} data-stage={m.stage} data-lit={m.kind === "beacon" ? m.done : undefined} className={styles.mark} style={{ left: `${(u * 100).toFixed(3)}%`, top: `${(v * 100).toFixed(3)}%` }}>
                <span className={cx(styles.upright, "block")}>
                  <MarkGlyph />
                </span>
              </span>
            );
          })}
        </div>
        <span ref={objective} data-kind="objective" className={styles.mark} style={{ display: "none" }}>
          <MarkGlyph />
        </span>
        <span className={cx(styles.you, "size-5")}>
          <YouGlyph className="size-full" />
        </span>
        <span ref={north} className={styles.north}>
          N
        </span>
      </div>
      {family ? (
        <PadGlyph input="map" family={family} aria-hidden className="absolute -end-1 -bottom-1 h-5 text-text-primary" />
      ) : (
        <kbd aria-hidden="true" className={cx(manual.keycap, "absolute -end-1 -bottom-1 hidden rounded-md px-1.5 font-sans text-[0.6875rem] leading-4 font-bold text-text-primary [@media(pointer:fine)]:block")}>
          M
        </kbd>
      )}
    </button>
  );
}

/* ------------------------------------------------------------------ the full map */

/** Why fast travel can't go now (null: it can). */
export type TravelBlock = string | null;

export function FullMap({
  open,
  onClose,
  runtime,
  hires,
  travelBlock,
  onTravel,
}: {
  open: boolean;
  onClose: () => void;
  runtime: PlayRuntime;
  /** Load the 2048 px picture (not on the low tier). */
  hires: boolean;
  travelBlock: TravelBlock;
  onTravel: (beacon: number) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const legendId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onKeyDown={(event) => {
        if ((event.key === "m" || event.key === "M") && !event.repeat) {
          event.preventDefault();
          event.currentTarget.close();
        }
      }}
      className={cx(styles.mapDialog, "pointer-events-auto")}
    >
      {open ? <FullMapBody runtime={runtime} hires={hires} titleId={titleId} legendId={legendId} travelBlock={travelBlock} onTravel={onTravel} onClose={() => ref.current?.close()} /> : null}
    </dialog>
  );
}

function FullMapBody({ runtime, hires, titleId, legendId, travelBlock, onTravel, onClose }: { runtime: PlayRuntime; hires: boolean; titleId: string; legendId: string; travelBlock: TravelBlock; onTravel: (beacon: number) => void; onClose: () => void }) {
  const family = usePadHints();
  const win = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const marks = useMarks(runtime, 1000, false);
  const you = useMemo(() => ({ x: runtime.stats.x, z: runtime.stats.z, yaw: runtime.controller.yaw }), [runtime]);
  // Opens on the whole island (zoom in from there).
  const view = useRef<MapView>(clampView(BOUNDS, { zoom: 1, cx: you.x, cz: you.z }));
  const [side, setSide] = useState(0);
  const [picked, setPicked] = useState<number>(-1);
  const sideRef = useRef(side);
  sideRef.current = side;

  const apply = useCallback(() => {
    const el = layer.current;
    const s = sideRef.current;
    if (!el || s <= 0) return;
    const v = view.current;
    const size = s * v.zoom;
    const perM = size / BOUNDS.size;
    el.style.width = `${size.toFixed(1)}px`;
    el.style.height = `${size.toFixed(1)}px`;
    el.style.transform = `translate3d(${(s / 2 - (v.cx - BOUNDS.minX) * perM).toFixed(1)}px, ${(s / 2 - (v.cz - BOUNDS.minZ) * perM).toFixed(1)}px, 0)`;
  }, []);

  useEffect(() => {
    const el = win.current;
    if (!el) return undefined;
    const measure = () => setSide(Math.min(el.clientWidth, el.clientHeight));
    measure();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, []);
  useEffect(apply, [side, apply]);

  const zoomBy = useCallback(
    (factor: number, px?: number, py?: number) => {
      const s = sideRef.current;
      const at = px === undefined || py === undefined ? { x: view.current.cx, z: view.current.cz } : windowToWorld(BOUNDS, view.current, s, px, py);
      view.current = zoomAbout(BOUNDS, view.current, factor, at.x, at.z);
      apply();
    },
    [apply],
  );
  const panBy = useCallback(
    (dx: number, dy: number) => {
      const s = sideRef.current;
      if (s <= 0) return;
      const metres = BOUNDS.size / view.current.zoom / s;
      view.current = clampView(BOUNDS, { ...view.current, cx: view.current.cx - dx * metres, cz: view.current.cz - dy * metres });
      apply();
    },
    [apply],
  );
  const centreOn = useCallback(
    (x: number, z: number) => {
      view.current = clampView(BOUNDS, { ...view.current, cx: x, cz: z });
      apply();
    },
    [apply],
  );

  // The wheel zooms about the pointer (a native listener: React's is passive).
  useEffect(() => {
    const el = win.current;
    if (!el) return undefined;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const box = el.getBoundingClientRect();
      zoomBy(Math.exp(-e.deltaY * 0.0015), e.clientX - box.left, e.clientY - box.top);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [zoomBy]);

  // Drag pans, two fingers pinch.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch.current = 0;
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = pointers.current.get(e.pointerId);
    if (!p) return;
    const all = [...pointers.current.values()];
    if (all.length >= 2) {
      const [a, b] = all;
      const before = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      p.x = e.clientX;
      p.y = e.clientY;
      const after = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      const box = e.currentTarget.getBoundingClientRect();
      if (before > 0 && after > 0) zoomBy(after / before, (a!.x + b!.x) / 2 - box.left, (a!.y + b!.y) / 2 - box.top);
      return;
    }
    panBy(e.clientX - p.x, e.clientY - p.y);
    p.x = e.clientX;
    p.y = e.clientY;
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
  };

  // A pad: the right stick pans, L2 and R2 zoom (the d-pad and left stick move between the beacons).
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const pad = pollPads(now);
      if (!pad) return;
      const s = sideRef.current;
      if (Math.abs(pad.right.x) > 0.05 || Math.abs(pad.right.y) > 0.05) panBy(-pad.right.x * s * 0.9 * dt, -pad.right.y * s * 0.9 * dt);
      const zoomIn = pad.buttons[7]?.value ?? 0;
      const zoomOut = pad.buttons[6]?.value ?? 0;
      if (zoomIn > 0.05 || zoomOut > 0.05) zoomBy(Math.exp((zoomIn - zoomOut) * 1.6 * dt));
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [panBy, zoomBy]);

  const beacon = picked >= 0 ? marks.find((m) => m.kind === "beacon" && m.index === picked) : undefined;
  const ordered = useMemo(() => [...marks].sort((a, b) => MAP_MARK_KINDS.indexOf(a.kind) - MAP_MARK_KINDS.indexOf(b.kind)), [marks]);
  const kinds = useMemo(() => MAP_MARK_KINDS.filter((k) => marks.some((m) => m.kind === k)).reverse(), [marks]);
  const youUv = mapUv(BOUNDS, you.x, you.z);
  const litCount = marks.filter((m) => m.kind === "beacon" && m.done).length;

  return (
    <div className="grid size-full place-items-center p-3 max-[47.99rem]:p-2">
      <div className={cx(styles.fullMap, "grid gap-3")}>
        <div
          ref={win}
          className={cx(styles.mapFrame, styles.mapWindow, "touch-none select-none")}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          role="application"
          aria-roledescription="map"
          aria-label={`Island map. ${litCount} of ${marks.filter((m) => m.kind === "beacon").length} beacons lit. Drag to pan, scroll or pinch to zoom; the beacons are buttons.`}
        >
          <div ref={layer} className={styles.mapLayer}>
            <img src={CAMPAIGN_MAP.files[hires ? 4096 : 2048]} alt="" draggable={false} decoding="async" className={styles.mapImage} />
            <MapNames />
            {ordered.map((m) => {
              const { u, v } = mapUv(BOUNDS, m.x, m.z);
              const at: CSSProperties = { left: `${(u * 100).toFixed(3)}%`, top: `${(v * 100).toFixed(3)}%` };
              if (m.kind === "beacon") {
                return (
                  <button
                    key={m.key}
                    type="button"
                    data-kind="beacon"
                    data-lit={m.done}
                    aria-pressed={picked === m.index}
                    aria-label={`${m.label}${m.done ? ", lit" : ", not lit yet"}`}
                    className={cx(styles.travel, styles.mark)}
                    style={at}
                    onClick={() => setPicked(m.index)}
                    onFocus={() => setPicked(m.index)}
                  >
                    <MarkGlyph />
                  </button>
                );
              }
              return (
                <span key={m.key} data-kind={m.kind} data-done={m.done} data-stage={m.stage} className={styles.mark} style={at} title={m.label}>
                  <MarkGlyph />
                </span>
              );
            })}
            <span className={styles.mark} style={{ left: `${(youUv.u * 100).toFixed(3)}%`, top: `${(youUv.v * 100).toFixed(3)}%` }}>
              <YouGlyph className="size-6" style={{ rotate: `${pointerTurn(you.yaw).toFixed(4)}rad` }} />
            </span>
          </div>
          <div className="absolute end-2 bottom-2 grid gap-1.5">
            <IconButton label="Zoom in" variant="overlay" onClick={() => zoomBy(1.5)}>
              <Glyph name="plus" />
            </IconButton>
            <IconButton label="Zoom out" variant="overlay" onClick={() => zoomBy(1 / 1.5)}>
              <Glyph name="minus" />
            </IconButton>
            <IconButton label="Centre on me" variant="overlay" onClick={() => centreOn(you.x, you.z)}>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="size-5">
                <circle cx="12" cy="12" r="6" fill="none" stroke="currentColor" strokeWidth="2.25" />
                <circle cx="12" cy="12" r="2" fill="currentColor" />
                <path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" />
              </svg>
            </IconButton>
          </div>
        </div>
        <aside className={cx(styles.mapSide, "grid content-start gap-4")}>
          <header className="flex items-start justify-between gap-3">
            <div className="grid gap-1">
              <h2 id={titleId} className="lobby-label m-0 text-2xl leading-none text-text-primary">
                Island map
              </h2>
              <p className="m-0 text-sm text-text-secondary tabular-nums">
                {litCount} of {marks.filter((m) => m.kind === "beacon").length} beacons lit
              </p>
            </div>
            <IconButton label="Close map" variant="overlay" onClick={onClose} aria-keyshortcuts="Escape M">
              <Glyph name="close" />
            </IconButton>
          </header>
          <section aria-live="polite" className={cx(styles.travelCard, "grid gap-2")}>
            {beacon ? (
              <>
                <span className="lobby-label text-lg leading-tight text-text-primary">{beacon.label}</span>
                {beacon.done ? (
                  travelBlock ? (
                    <span className="text-sm text-pretty text-text-secondary">{travelBlock}</span>
                  ) : (
                    <Action tone="primary" onClick={() => onTravel(beacon.index)} data-pad-default>
                      Travel here
                    </Action>
                  )
                ) : (
                  <span className="text-sm text-pretty text-text-secondary">Not lit yet. Light it to travel here.</span>
                )}
              </>
            ) : (
              <span className="text-sm text-pretty text-text-secondary">Pick a lit beacon to travel there.</span>
            )}
          </section>
          <section aria-labelledby={legendId} className="grid gap-2 [@media(max-height:30rem)]:gap-1">
            <Eyebrow as="h3" id={legendId}>
              Legend
            </Eyebrow>
            <ul className="m-0 grid list-none grid-cols-2 gap-x-3 gap-y-1.5 p-0 text-sm text-text-secondary [@media(min-height:44rem)_and_(orientation:landscape)]:grid-cols-1 [@media(min-height:44rem)_and_(orientation:landscape)]:gap-y-2.5 [@media(max-height:30rem)]:gap-y-0.5 [@media(max-height:30rem)]:text-xs">
              <li className="flex items-center gap-2">
                <span className={styles.legendSwatch}>
                  <YouGlyph className="size-4" />
                </span>
                You
              </li>
              {kinds.map((k) => (
                <li key={k} className="flex items-center gap-2">
                  <span className={styles.legendSwatch}>
                    <span data-kind={k} data-lit={k === "beacon" ? true : undefined} data-stage={k === "outpost" ? "raised" : undefined} className={cx(styles.mark, styles.legendMark)}>
                      <MarkGlyph />
                    </span>
                  </span>
                  <span>
                    {MAP_MARK_LABELS[k]}
                    {DONE_LOOK[k] ? <span className="[@media(max-height:30rem)]:hidden">, {DONE_LOOK[k]}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
            {family ? (
              <>
                <span className="flex items-center gap-1.5">
                  <PadGlyph input="look" family={family} aria-hidden className="h-5 text-text-primary" /> Pan
                </span>
                <span className="flex items-center gap-1.5">
                  <PadGlyph input="brake" family={family} aria-hidden className="h-5 text-text-primary" />
                  <PadGlyph input="throttle" family={family} aria-hidden className="h-5 text-text-primary" /> Zoom
                </span>
              </>
            ) : (
              <span className="[@media(pointer:coarse)]:hidden">Drag to pan, scroll to zoom</span>
            )}
            <span className={cx("flex items-center gap-1.5", !family && "[@media(pointer:coarse)]:hidden")}>
              <KeyOrPad keys="M" pad="map" family={family} keyClassName={cx(manual.keycap, "rounded-md px-1.5 font-sans text-[0.6875rem] leading-4 font-bold text-text-primary")} glyphClassName="h-5 text-text-primary" />
              Close
            </span>
          </p>
        </aside>
      </div>
    </div>
  );
}
