/**
 * Pure helpers for the battle HUD: the reticle's recharge ring, the switch-to-a-card plan, the
 * twin-stick overlay's geometry and when the desktop and phone prompts show. No React, no DOM.
 */
import type { LoopStatus, SlotIndex } from "../../contracts";
import type { LegendEntry } from "../../input";

/* ------------------------------------------------------------ cooldowns */

/**
 * How full a recharge ring is, 0..1: 1 when ready (no cooldown, or nothing to count down
 * from yet), filling as the cooldown runs out.
 */
export function rechargeProgress(cooldownSeconds: number, cooldownTotal: number): number {
  if (!(cooldownSeconds > 0) || !(cooldownTotal > 0)) return 1;
  return Math.max(0, Math.min(1, 1 - cooldownSeconds / cooldownTotal));
}

/** A cooldown is over (the action is ready). */
export function isReady(cooldownSeconds: number): boolean {
  return !(cooldownSeconds > 0);
}

/** Seconds left as a short label: "1.2" under 10 s, whole seconds above; "" when ready. */
export function cooldownLabel(cooldownSeconds: number): string {
  if (!(cooldownSeconds > 0)) return "";
  if (cooldownSeconds < 10) return (Math.ceil(cooldownSeconds * 10) / 10).toFixed(1);
  return String(Math.ceil(cooldownSeconds));
}

/** Stroke dash offset for an SVG ring of `length` that shows `progress` (0..1) filled. */
export function ringOffset(progress: number, length: number): number {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  return length * (1 - clamped);
}

/* --------------------------------------------------------------- switch */

/**
 * The switch button moves control to the next teammate (slot + 1, then slot + 2) that
 * isn't knocked down (game-core match.ts switchControl). How many presses reach `target`
 * from `current`: 0 when it is already yours, null when it can't be reached now (knocked
 * down or recovering). Two presses wait out the switch cooldown in between.
 */
export function switchPresses(current: SlotIndex, target: SlotIndex, down: readonly [boolean, boolean, boolean]): 0 | 1 | 2 | null {
  if (current === target) return 0;
  if (down[target]) return null;
  const first = ((current + 1) % 3) as SlotIndex;
  // The first press skips a teammate who is down, landing on the other one.
  if (first === target || down[first]) return 1;
  return 2;
}

/* ------------------------------------------------------- touch overlay */

/** One overlay button: its centre relative to the Fire button's centre (CSS px, y down) and its size. */
export interface ArcButton<Name extends string = string> {
  name: Name;
  x: number;
  y: number;
  size: number;
}

export interface ArcSpec<Name extends string = string> {
  name: Name;
  size: number;
  /** Degrees around Fire: 180 is straight left, 90 straight up. */
  angle: number;
}

/**
 * Places the smaller buttons on an arc around the Fire button, where a right thumb resting
 * on Fire reaches them: each centre sits `gap` px clear of Fire's edge.
 */
export function thumbArc<Name extends string>(fireSize: number, gap: number, specs: readonly ArcSpec<Name>[]): ArcButton<Name>[] {
  return specs.map(({ name, size, angle }) => {
    const radius = fireSize / 2 + gap + size / 2;
    const rad = (angle * Math.PI) / 180;
    return { name, size, x: Math.round(Math.cos(rad) * radius), y: Math.round(-Math.sin(rad) * radius) };
  });
}

/** The phone overlay's buttons. Every target is at least 56 px (touch minimum is 44). */
export const FIRE_SIZE = 88;
export const ARC_GAP = 14;
export const TOUCH_ARC: readonly ArcSpec<"jump" | "dash" | "switch">[] = [
  { name: "jump", size: 64, angle: 180 },
  { name: "dash", size: 60, angle: 133 },
  { name: "switch", size: 56, angle: 88 },
];

/**
 * The stick knob's offset from the stick's base: the finger's offset, clamped to the
 * stick's reach (CSS px).
 */
export function knobOffset(originX: number, originY: number, x: number, y: number, radius: number): { x: number; y: number } {
  const dx = x - originX;
  const dy = y - originY;
  const length = Math.hypot(dx, dy);
  if (length <= radius || length === 0) return { x: dx, y: dy };
  const scale = radius / length;
  return { x: dx * scale, y: dy * scale };
}

/* --------------------------------------------------------------- prompts */

export interface PlayPromptInput {
  /** The player plays with a mouse and keys (not touch). */
  desktop: boolean;
  status: LoopStatus | null;
  loading: boolean;
  /** The canvas holds the pointer lock. */
  locked: boolean;
  /** The pause menu (or any dialog) is open. */
  menuOpen: boolean;
  sceneFailed: boolean;
}

/**
 * "Click to play" (desktop): while the intro or live play runs without the
 * pointer lock and nothing else covers the battle. Its click takes the lock.
 */
export function showClickToPlay(input: PlayPromptInput): boolean {
  if (!input.desktop || input.locked || input.menuOpen || input.sceneFailed || input.loading) return false;
  return input.status === "intro" || input.status === "live";
}

/** How long the key legend stays up after the pointer lock first lands, ms. */
export const LEGEND_MS = 6000;

/** The desktop key legend, in reading order; with a pad, its buttons (mapping.ts readPad). */
export const KEY_LEGEND: readonly LegendEntry[] = [
  { keys: "WASD", action: "Move", pad: "move" },
  { keys: "Mouse", action: "Aim", pad: "aim-stick" },
  { keys: "Click", action: "Fire", pad: "fire" },
  { keys: "Shift", action: "Sprint", pad: "sprint" },
  { keys: "Space", action: "Jump", pad: "jump" },
  { keys: "C", action: "Dash", pad: "dash" },
  { keys: "Tab", action: "Switch", pad: "switch" },
  { keys: "F E Q", action: "Abilities", pad: ["fly", "magnet", "freeze"] },
  { keys: "1 2 3", action: "Orders", pad: "orders" },
];
