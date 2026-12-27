/**
 * Screen-edge markers: an arrow to your rocket's pad while you carry fuel,
 * and arrows to loose fuel near you that's out of view. The 3D scene projects the targets
 * each frame (battle/FeelLayer.tsx) into `markerFrame` and hands it to the sink the HUD
 * registered (hud/EdgeMarkers.tsx), which moves its elements with style writes, never
 * React state. Everything here is pure or a preallocated object: no allocation per frame.
 */

/** Off-screen loose fuel shown at once, nearest first. */
export const FUEL_MARKERS = 3;
/** Loose fuel farther than this from you (metres, on the ground plane) gets no marker. */
export const FUEL_MARKER_RADIUS = 18;
/** The pad marker floats this far above the pad, metres. */
export const HOME_MARKER_LIFT = 2.2;
/** A fuel marker floats this far above the cell, metres. */
export const FUEL_MARKER_LIFT = 0.8;

/** The rectangle markers stay inside, CSS px: clear of the score bar, the panels and both thumbs. */
export interface EdgeBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /**
   * Bottom corners kept clear inside the box (a phone's stick and fire cluster): a marker
   * that lands left of `cornerLeft` (right of `cornerRight`) and below `cornerTop` slides
   * out along its edge. NaN when there are none.
   */
  cornerLeft: number;
  cornerRight: number;
  cornerTop: number;
}

export function createEdgeBox(): EdgeBox {
  return { left: 0, top: 0, right: 0, bottom: 0, cornerLeft: Number.NaN, cornerRight: Number.NaN, cornerTop: Number.NaN };
}

/** Views this short (CSS px) are landscape phones: the panels and both thumbs take more of them. */
const SHORT_VIEW = 480;

/**
 * The safe box for a `width` × `height` view. The top keeps below the score bar and the
 * row of panels under it; the bottom stays above the stick and the fire cluster (on a
 * landscape phone they reach well up the sides); the sides clear a notch.
 */
export function markerBox(width: number, height: number, out: EdgeBox): EdgeBox {
  const short = height <= SHORT_VIEW;
  const side = Math.max(48, width * 0.07);
  out.left = side;
  out.right = Math.max(side + 1, width - side);
  out.top = short ? Math.max(132, height * 0.34) : Math.max(110, height * 0.16);
  out.bottom = Math.max(out.top + 1, height - (short ? Math.max(96, height * 0.25) : Math.max(150, height * 0.2)));
  // A phone's stick (bottom left, ~160 px) and fire cluster (bottom right, ~200 px wide, ~190 px tall).
  out.cornerLeft = short ? 168 : Number.NaN;
  out.cornerRight = short ? width - 210 : Number.NaN;
  out.cornerTop = short ? height - 196 : Number.NaN;
  return out;
}

/** Slides a point on the box's edge out of a kept-clear bottom corner, along that edge. */
function clearCorners(box: EdgeBox, out: MarkerSlot): void {
  if (!(out.y > box.cornerTop)) return;
  const inLeft = out.x < box.cornerLeft;
  const inRight = out.x > box.cornerRight;
  if (!inLeft && !inRight) return;
  // On a side edge it rises to the corner's top; on the bottom edge it slides in to the corner's side.
  const onSide = out.x <= box.left + 0.5 || out.x >= box.right - 0.5;
  if (onSide) out.y = box.cornerTop;
  else out.x = inLeft ? box.cornerLeft : box.cornerRight;
}

export interface MarkerSlot {
  visible: boolean;
  /** Centre of the marker, CSS px from the view's top-left. */
  x: number;
  y: number;
  /** Direction the arrow points, radians (0 = right, π/2 = down: screen y grows downward). */
  angle: number;
  /** The target itself is in view (inside the box): the marker sits over it instead of on the edge. */
  onScreen: boolean;
  /** Ground distance from you to the target, metres. */
  distance: number;
}

export interface MarkerFrame {
  /** Your rocket's pad, while you carry fuel. */
  home: MarkerSlot;
  /** Loose fuel near you that's out of view (only the first FUEL_MARKERS). */
  fuel: MarkerSlot[];
}

export function createMarkerSlot(): MarkerSlot {
  return { visible: false, x: 0, y: 0, angle: Math.PI / 2, onScreen: false, distance: 0 };
}

function createMarkerFrame(): MarkerFrame {
  return { home: createMarkerSlot(), fuel: Array.from({ length: FUEL_MARKERS }, createMarkerSlot) };
}

/**
 * Places a marker for a target at view-space (vx, vy, vz) (three.js camera space: the
 * camera looks down -z). `p00` and `p11` are the projection matrix's x and y scales
 * (elements[0] and elements[5]). In front and inside `box`: over the target, pointing
 * down at it. Otherwise on the box's edge along the direction to it; a target behind the
 * camera goes to the bottom edge, toward its side.
 */
export function placeMarker(
  vx: number,
  vy: number,
  vz: number,
  p00: number,
  p11: number,
  width: number,
  height: number,
  box: EdgeBox,
  out: MarkerSlot,
): MarkerSlot {
  const cx = (box.left + box.right) / 2;
  const cy = (box.top + box.bottom) / 2;
  let dx: number;
  let dy: number;
  if (vz < -0.05) {
    const sx = ((vx * p00) / -vz + 1) * 0.5 * width;
    const sy = (1 - (vy * p11) / -vz) * 0.5 * height;
    if (sx >= box.left && sx <= box.right && sy >= box.top && sy <= box.bottom) {
      out.x = sx;
      out.y = sy;
      out.angle = Math.PI / 2;
      out.onScreen = true;
      return out;
    }
    dx = sx - cx;
    dy = sy - cy;
  } else {
    // Behind you: the bottom edge, leaning toward the side it's on.
    const lean = vx / (Math.abs(vx) + Math.abs(vz) + 1e-6);
    dx = lean * width;
    dy = height;
  }
  const halfW = (box.right - box.left) / 2;
  const halfH = (box.bottom - box.top) / 2;
  const sx = Math.abs(dx) > 1e-6 ? halfW / Math.abs(dx) : Infinity;
  const sy = Math.abs(dy) > 1e-6 ? halfH / Math.abs(dy) : Infinity;
  const t = Math.min(sx, sy);
  if (!Number.isFinite(t)) {
    out.x = cx;
    out.y = box.bottom;
    out.angle = Math.PI / 2;
  } else {
    out.x = cx + dx * t;
    out.y = cy + dy * t;
    out.angle = Math.atan2(dy, dx);
  }
  out.onScreen = false;
  clearCorners(box, out);
  return out;
}

/**
 * Keeps the indices of the `count` smallest distances seen so far (insertion into fixed
 * arrays, nearest first). Call reset() per frame, then offer() each candidate.
 */
export class NearestPicker {
  readonly index: Int32Array;
  readonly distance: Float64Array;
  size = 0;

  constructor(readonly count: number) {
    this.index = new Int32Array(count);
    this.distance = new Float64Array(count);
  }

  reset(): void {
    this.size = 0;
  }

  offer(index: number, distance: number): void {
    let at = this.size;
    while (at > 0 && this.distance[at - 1]! > distance) at -= 1;
    if (at >= this.count) return;
    const last = Math.min(this.size, this.count - 1);
    for (let i = last; i > at; i -= 1) {
      this.index[i] = this.index[i - 1]!;
      this.distance[i] = this.distance[i - 1]!;
    }
    this.index[at] = index;
    this.distance[at] = distance;
    if (this.size < this.count) this.size += 1;
  }
}

/* ------------------------------------------------------------------ the sink */

/** What the projector shares with the HUD every frame (one object, mutated in place). */
export const markerFrame: MarkerFrame = createMarkerFrame();

type MarkerSink = (frame: MarkerFrame) => void;
let sink: MarkerSink | null = null;

/** The HUD's EdgeMarkers registers how it draws a frame; returns the unregister. */
export function setMarkerSink(next: MarkerSink): () => void {
  sink = next;
  return () => {
    if (sink === next) sink = null;
  };
}

/** The scene calls this after filling `markerFrame`. Does nothing while no HUD is listening. */
export function publishMarkers(): void {
  sink?.(markerFrame);
}

/** Whether a HUD is listening (the projector skips its work otherwise). */
export function markersWanted(): boolean {
  return sink !== null;
}

/** Hides every marker (the battle isn't live, or you aren't driving anyone). */
export function hideMarkers(frame: MarkerFrame): void {
  frame.home.visible = false;
  for (const slot of frame.fuel) slot.visible = false;
}
