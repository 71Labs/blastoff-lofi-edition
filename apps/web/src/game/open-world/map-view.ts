/**
 * The open world's map as the client draws it (OpenMap.tsx): pure maths over the chapter, the
 * sim's state and the baked picture's bounds (campaign-map-manifest.ts), no React, no three.js
 * (map-view.test.mts).
 *
 * - `mapMarks`: what the map marks: you're drawn on your own; the tracked objective; every beacon
 *   (lit or not: lit ones are fast travel's); the crew where they stand; the trials' starts; the
 *   fishing shoals; the camps and bosses (cleared or not); the outposts (held, cleared, or their
 *   crew flag raised: `stage`); a secret's entrance once it's been discovered (the Undercroft's
 *   cave, never before); the caches and fragments you've found; and your parked car.
 * - `mapUv`: a world point (m) on the picture (0..1, north up).
 * - The minimap turns with the view (`minimapTurn`: the way you look is up) and keeps a mark that's
 *   out of its window on its rim (`rimClamp`).
 * - The full map's view (`MapView`: its zoom and the world point at its middle): zoomed about a
 *   point (`zoomAbout`), panned, and kept over the island (`clampView`).
 */
import { campaign } from "@lofi/game-core";

type Chapter = campaign.ChapterWorld;
type State = campaign.CampaignWorldState;

export interface MapBounds {
  minX: number;
  minZ: number;
  size: number;
}

export type MapMarkKind = "objective" | "beacon" | "crew" | "trial" | "shoal" | "camp" | "outpost" | "boss" | "secret" | "cache" | "fragment" | "car";

/** The legend's order (and the full map's draw order: the objective last, on top). */
export const MAP_MARK_KINDS: readonly MapMarkKind[] = ["fragment", "cache", "shoal", "trial", "secret", "camp", "outpost", "boss", "crew", "car", "beacon", "objective"];

export const MAP_MARK_LABELS: Readonly<Record<MapMarkKind, string>> = {
  objective: "Objective",
  beacon: "Beacon",
  crew: "Crew",
  trial: "Trial start",
  shoal: "Fishing shoal",
  camp: "Camp",
  outpost: "Outpost",
  boss: "Boss",
  secret: "Secret found",
  cache: "Cache found",
  fragment: "Fragment found",
  car: "Your car",
};

export interface MapMark {
  /** Unique on the map ("beacon:2", "crew:pema"). */
  key: string;
  kind: MapMarkKind;
  /** World metres. */
  x: number;
  z: number;
  label: string;
  /** A beacon lit, a camp or a boss cleared, an outpost's flag raised. */
  done: boolean;
  /** An outpost: its foes still there ("held"), cleared with its flag still down, or its crew flag raised. */
  stage?: OutpostStage;
  /** A beacon's index (fast travel's), else -1. */
  index: number;
}

export type OutpostStage = "held" | "cleared" | "raised";

const MM = 0.001;

/** An outpost's stage: held until its foes are down, then cleared until its crew flag goes up. */
function outpostStage(state: Pick<State, "cleared" | "flags">, id: string): OutpostStage {
  if (campaign.hasFlag(state.flags, campaign.outpostFlag(id))) return "raised";
  return state.cleared.includes(id) ? "cleared" : "held";
}

/** Where a discovered place is marked: the Undercroft at its way in (the sea cave's cracked rock), any other at its middle. */
function discoveryEntrance(d: campaign.DiscoveryDef): { x: number; z: number } {
  if (d.id === campaign.CH1_UNDERCROFT_IDS.discovery) {
    const door = campaign.CH1_UNDERCROFT.caveDoor;
    return { x: door.x, z: (door.z0 + door.z1) / 2 };
  }
  return { x: ((d.minX + d.maxX) / 2) * MM, z: ((d.minZ + d.maxZ) / 2) * MM };
}

/** The marks on the map now (`parked`: the vehicle you got out of last, -1 none). */
export function mapMarks(chapter: Chapter, state: State, parked = -1): MapMark[] {
  const out: MapMark[] = [];
  const o = chapter.objects;
  const district = (id: string | null) => chapter.districts.find((d) => d.id === id)?.name ?? null;
  // Beacons, lit or not.
  o.beacons.forEach((b, k) => {
    const lit = state.props.used[b.interactable] === 1;
    out.push({ key: `beacon:${k}`, kind: "beacon", x: b.at.x * MM, z: b.at.z * MM, label: `${district(b.district) ?? b.name} beacon`, done: lit, index: k });
  });
  // The crew where they stand now (not the props: the pod, the workbench).
  const st = chapter.story;
  if (st) {
    st.npcs.forEach((n, i) => {
      const s = state.story?.npcs[i];
      if (!s || s.spot < 0 || n.kind === "prop") return;
      out.push({ key: `crew:${n.id}`, kind: "crew", x: s.x * MM, z: s.z * MM, label: n.name, done: false, index: -1 });
    });
  }
  // The trials' starts.
  chapter.trials.forEach((c) => out.push({ key: `trial:${c.id}`, kind: "trial", x: c.start.x * MM, z: c.start.z * MM, label: c.name, done: false, index: -1 }));
  // The shoals.
  for (const s of chapter.fishing?.shoals ?? []) out.push({ key: `shoal:${s.id}`, kind: "shoal", x: s.x * MM, z: s.z * MM, label: s.name, done: false, index: -1 });
  // Camps and bosses, cleared or not; outposts held, cleared or taken (their crew flag up).
  for (const d of chapter.encounters?.defs ?? []) {
    if (d.kind === "patrol") continue;
    if (d.kind === "outpost") {
      const stage = outpostStage(state, d.id);
      const label = stage === "raised" ? `${d.name}, crew flag raised` : stage === "cleared" ? `${d.name}, cleared: raise the flag` : d.name;
      out.push({ key: `outpost:${d.id}`, kind: "outpost", x: d.x * MM, z: d.z * MM, label, done: stage === "raised", stage, index: -1 });
      continue;
    }
    out.push({ key: `camp:${d.id}`, kind: d.kind === "boss" ? "boss" : "camp", x: d.x * MM, z: d.z * MM, label: d.name, done: state.cleared.includes(d.id), index: -1 });
  }
  // A secret's entrance, once it's been found (never before).
  for (const d of o.discoveries ?? []) {
    if (!campaign.hasFlag(state.flags, d.flag)) continue;
    const at = discoveryEntrance(d);
    out.push({ key: `secret:${d.id}`, kind: "secret", x: at.x, z: at.z, label: d.name, done: true, index: -1 });
  }
  // The caches and fragments you've found.
  o.interactables.forEach((it, i) => {
    if (it.kind !== "cache" || state.props.used[i] !== 1) return;
    out.push({ key: `cache:${it.id}`, kind: "cache", x: it.pos.x * MM, z: it.pos.z * MM, label: "Cache found", done: true, index: -1 });
  });
  o.fragments.forEach((fr, k) => {
    if (state.props.fragments[k] !== 1) return;
    out.push({ key: `fragment:${fr.id}`, kind: "fragment", x: fr.x * MM, z: fr.z * MM, label: "Fragment found", done: true, index: -1 });
  });
  // Your parked car (not while you drive it, nor a wreck).
  const car = parked >= 0 && state.player.mode !== "drive" ? state.vehicles[parked] : undefined;
  if (car && !car.wrecked) out.push({ key: "car", kind: "car", x: car.x * MM, z: car.z * MM, label: car.kind === "boat" ? "Your boat" : "Your car", done: false, index: -1 });
  // The tracked objective.
  const sc = campaign.storyCtxOf(chapter);
  const t = sc ? campaign.compassTarget(sc, state) : null;
  if (t) {
    const q = sc ? campaign.trackedQuest(sc, state) : null;
    out.push({ key: "objective", kind: "objective", x: t.x * MM, z: t.z * MM, label: q?.title ?? "Objective", done: false, index: -1 });
  }
  return out;
}

/** A world point (m) on the picture: 0..1 across (west to east) and down (north to south). */
export function mapUv(b: MapBounds, x: number, z: number): { u: number; v: number } {
  return { u: (x - b.minX) / b.size, v: (z - b.minZ) / b.size };
}

/**
 * The minimap's turn (radians, CSS rotate: clockwise) for a view looking along yaw (the
 * controller's: the way it looks is (sin yaw, cos yaw) in x, z): that way is up.
 */
export function minimapTurn(yaw: number): number {
  return yaw + Math.PI;
}

/** A turned point: (dx, dy) px rotated `turn` radians (CSS's sense: clockwise, y down). */
export function turnPoint(dx: number, dy: number, turn: number): { x: number; y: number } {
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  return { x: dx * c - dy * s, y: dx * s + dy * c };
}

/** A mark (dx, dy) px from the minimap's middle, kept inside `radius` px (on its rim when it's further): and whether it was clamped. */
export function rimClamp(dx: number, dy: number, radius: number): { x: number; y: number; clamped: boolean } {
  const d = Math.hypot(dx, dy);
  if (d <= radius) return { x: dx, y: dy, clamped: false };
  return { x: (dx / d) * radius, y: (dy / d) * radius, clamped: true };
}

/** The pointer's turn on the full map (north up): an arrow drawn pointing up, turned to the way the view looks. */
export function pointerTurn(yaw: number): number {
  return Math.PI - yaw;
}

/* ------------------------------------------------------------------ the full map's view */

export interface MapView {
  /** 1: the whole picture fits the window; up to MAX_ZOOM. */
  zoom: number;
  /** The world point at the window's middle (m). */
  cx: number;
  cz: number;
}

const MIN_ZOOM = 1;
export const MAX_ZOOM = 6;

/** Keeps the zoom in range and the window over the picture. */
export function clampView(b: MapBounds, v: MapView): MapView {
  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.zoom));
  const half = b.size / zoom / 2;
  const cx = Math.max(b.minX + half, Math.min(b.minX + b.size - half, v.cx));
  const cz = Math.max(b.minZ + half, Math.min(b.minZ + b.size - half, v.cz));
  return { zoom, cx, cz };
}

/** Zooms by `factor` keeping the world point (x, z) where it is in the window. */
export function zoomAbout(b: MapBounds, v: MapView, factor: number, x: number, z: number): MapView {
  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.zoom * factor));
  const k = v.zoom / zoom;
  return clampView(b, { zoom, cx: x + (v.cx - x) * k, cz: z + (v.cz - z) * k });
}

/** A point in the window (px from its top left; the window `side` px square) as a world point (m). */
export function windowToWorld(b: MapBounds, v: MapView, side: number, px: number, py: number): { x: number; z: number } {
  const metres = b.size / v.zoom / side;
  return { x: v.cx + (px - side / 2) * metres, z: v.cz + (py - side / 2) * metres };
}

/** A world point (m) in the window (px from its top left). */
export function worldToWindow(b: MapBounds, v: MapView, side: number, x: number, z: number): { x: number; y: number } {
  const perM = (side * v.zoom) / b.size;
  return { x: side / 2 + (x - v.cx) * perM, y: side / 2 + (z - v.cz) * perM };
}
