/**
 * The open world's combat as the client shows it (pure: no three.js, no React, no DOM).
 *
 *   clips      Lofi's combat clips (models/yeti-combat.glb): the combo's three
 *              swings found from his right hand's speed (swingWindows: each a start, the
 *              wind-up's top, the contact and an end), the roll's tuck from his hips' height
 *              (rollWindow), and where in a clip the hero is for the sim's action now
 *              (strikeClipTime: a light plays its combo step's swing with its contact on the
 *              sim's hit frame; a heavy plays the third swing slowed into a held wind-up;
 *              dodgeClipTime fits the roll to the sim's 0.34 s). Before the staff is his, a
 *              strike is a bare-handed shove instead (shoveReach: both hands drawn in, thrust
 *              out on the sim's hit frame, back by the action's end).
 *   lock-on    pickLockTarget (the foe in the fight nearest the middle of the view), lockView
 *              (the camera's yaw and pitch to keep you and the target framed), FlickDetector (a
 *              flick of the mouse or the right stick while locked), and nextLockTarget (the
 *              engaged foe next to the left or right of the one you're on).
 *   HUD        combatHud: stamina, pressure, Rally's cooldown, the flask's drink, and whether
 *              the combat block shows (in a fight, and for COMBAT_HUD_LINGER after).
 *   death      fellCard: where "Respawn at <beacon>" takes you.
 *   touch      the phone cluster round Attack (TOUCH_COMBAT_LAYOUT): no two buttons overlap.
 *
 * Angles follow input/mapping.ts: a view yaw looks along world (sin yaw, cos yaw); yaw growing
 * turns left.
 */
import { campaign } from "@lofi/game-core";
import { wrapAngle } from "@/game/world/coords";

type State = campaign.CampaignWorldState;
type CombatCtx = campaign.CombatCtx;

const MM = 0.001;

/* ------------------------------------------------------------------ clips */

/** One swing of the combo clip (s into the clip). */
export interface SwingWindow {
  start: number;
  /** The wind-up's top: where the hand is highest before the contact. */
  top: number;
  contact: number;
  end: number;
}

/** A peak counts once: two within this (s) are the same swing. */
const PEAK_GAP = 0.35;
/** The contact is the speed-weighted middle of the frames at or over this share of the peak. */
const CONTACT_SHARE = 0.7;
/** The last swing ends at the first dip under this share of its peak. */
const END_SHARE = 0.35;

function smooth(values: readonly number[]): number[] {
  return values.map((v, i) => {
    const a = values[Math.max(0, i - 1)]!;
    const b = values[Math.min(values.length - 1, i + 1)]!;
    return (a + v + b) / 3;
  });
}

/**
 * The combo's swings from the right hand's speed (m/s, relative to the hips) and height over
 * its frames: the `count` fastest moments at least PEAK_GAP apart, in order; each swing runs
 * from the slowest frame before it (after the last swing) to the slowest before the next one
 * (the last: its first dip under END_SHARE of its peak, or the clip's end).
 */
export function swingWindows(times: readonly number[], speeds: readonly number[], heights: readonly number[], count = 3): SwingWindow[] {
  const n = Math.min(times.length, speeds.length, heights.length);
  if (n < 3) return [];
  const s = smooth(speeds.slice(0, n));
  const peaks: number[] = [];
  for (let i = 1; i < n - 1; i += 1) if (s[i]! >= s[i - 1]! && s[i]! >= s[i + 1]! && s[i]! > 0) peaks.push(i);
  peaks.sort((a, b) => s[b]! - s[a]!);
  const chosen: number[] = [];
  for (const p of peaks) {
    if (chosen.length >= count) break;
    if (chosen.every((q) => Math.abs(times[q]! - times[p]!) >= PEAK_GAP)) chosen.push(p);
  }
  chosen.sort((a, b) => a - b);
  const slowest = (from: number, to: number): number => {
    let best = from;
    for (let i = from; i <= to; i += 1) if (s[i]! < s[best]!) best = i;
    return best;
  };
  const out: SwingWindow[] = [];
  let start = 0;
  chosen.forEach((p, k) => {
    // The contact: the speed-weighted middle of the run of fast frames round the peak.
    const floor = s[p]! * CONTACT_SHARE;
    let a = p;
    let b = p;
    while (a > 0 && s[a - 1]! >= floor) a -= 1;
    while (b < n - 1 && s[b + 1]! >= floor) b += 1;
    let sum = 0;
    let weight = 0;
    for (let i = a; i <= b; i += 1) {
      sum += times[i]! * s[i]!;
      weight += s[i]!;
    }
    const contact = weight > 0 ? sum / weight : times[p]!;
    let end: number;
    if (k + 1 < chosen.length) end = slowest(p, chosen[k + 1]!);
    else {
      end = n - 1;
      for (let i = p + 1; i < n - 1; i += 1) {
        if (s[i]! < s[p]! * END_SHARE && s[i]! <= s[i - 1]! && s[i]! <= s[i + 1]!) {
          end = i;
          break;
        }
      }
    }
    const from = k === 0 ? slowest(0, p) : start;
    let top = from;
    for (let i = from; i <= p; i += 1) {
      if (times[i]! > contact) break;
      if (heights[i]! > heights[top]!) top = i;
    }
    out.push({ start: times[from]!, top: Math.min(times[top]!, contact), contact, end: Math.max(times[end]!, contact) });
    start = end;
  });
  return out;
}

/** The roll (s into its clip): it starts tucking, is lowest, and stands up again by the end. */
export interface RollWindow {
  start: number;
  low: number;
  end: number;
}

/** The roll's window from the hips' height over its frames: it starts when they've dropped 8%. */
export function rollWindow(times: readonly number[], hips: readonly number[]): RollWindow {
  const n = Math.min(times.length, hips.length);
  if (n === 0) return { start: 0, low: 0, end: 0 };
  let low = 0;
  for (let i = 0; i < n; i += 1) if (hips[i]! < hips[low]!) low = i;
  let start = 0;
  for (let i = 0; i <= low; i += 1) {
    if (hips[i]! < hips[0]! * 0.92) {
      start = Math.max(0, i - 1);
      break;
    }
  }
  return { start: times[start]!, low: times[low]!, end: times[n - 1]! };
}

/** 0..1 eased (smoothstep). */
const ease = (u: number): number => {
  const c = Math.max(0, Math.min(1, u));
  return c * c * (3 - 2 * c);
};

/**
 * Where in the combo clip a strike `t` seconds in is (the sim's light lands at `hitAt`, ends at
 * `length`): the swing's start to its contact by the hit frame, then on to its end. A heavy (the
 * third swing, slowed) rises to the wind-up's top over most of its wind-up, holds a breath there,
 * and snaps through to the contact on the hit frame.
 */
export function strikeClipTime(w: SwingWindow, t: number, hitAt: number, length: number, heavy: boolean): number {
  if (t <= 0) return w.start;
  if (t < hitAt) {
    const u = t / hitAt;
    if (!heavy) return w.start + (w.contact - w.start) * u;
    // Up to the top over 60% of the wind-up, a held breath, then through to the contact.
    if (u < 0.6) return w.start + (w.top - w.start) * ease(u / 0.6);
    if (u < 0.78) return w.top;
    const k = (u - 0.78) / 0.22;
    return w.top + (w.contact - w.top) * k * k;
  }
  if (t >= length) return w.end;
  return w.contact + (w.end - w.contact) * ((t - hitAt) / (length - hitAt));
}

/** Where in the roll clip a dodge `t` seconds in is: the tuck and roll over the sim's move (`move` s), then up by the dodge's end (`length` s). */
export function dodgeClipTime(r: RollWindow, t: number, move: number, length: number): number {
  const mid = r.low + (r.end - r.low) * 0.3;
  if (t <= 0) return r.start;
  if (t < move) return r.start + (mid - r.start) * (t / move);
  if (t >= length) return r.end;
  return mid + (r.end - mid) * ((t - move) / (length - move));
}

/* ------------------------------------------------------------------ lock-on */

/** The camera locked on: the yaw and pitch toward the target, how much longer the arm is (m), and the shoulder offset's share. */
export interface LockView {
  yaw: number;
  pitch: number;
  arm: number;
  shoulder: number;
}

/** Locked on, the view looks this far down past the line to the target (radians). */
const LOCK_PITCH_BIAS = -0.16;
/** Locked on, the arm is this much longer (m) and the lens further over your shoulder (a share of it), so you and the target both fit. */
const LOCK_ARM = 0.7;
const LOCK_SHOULDER = 1.4;
const LOCK_PITCH_MIN = -0.55;
const LOCK_PITCH_MAX = 0.62;

/**
 * Locked on: look at the target from where the lens sits (over your right shoulder, `arm` m back
 * and `shoulder` m right of your feet along the view's `yaw` now), so it's in the middle with you
 * to its left; up to it as it rises (a drone overhead), a touch down otherwise. `targetY` is the
 * height to frame (a foe's centre). A target within 2.5 m is looked at from your feet.
 */
export function lockView(
  feet: { x: number; y: number; z: number },
  target: { x: number; z: number },
  targetY: number,
  yaw = Math.atan2(target.x - feet.x, target.z - feet.z),
  arm = 5.9,
  shoulder = 1,
  out: LockView = { yaw: 0, pitch: 0, arm: 0, shoulder: 1 },
): LockView {
  const dx = target.x - feet.x;
  const dz = target.z - feet.z;
  const near = Math.hypot(dx, dz);
  const flat = Math.max(2.5, near);
  const rise = targetY - (feet.y + 1.5);
  const pitch = Math.max(LOCK_PITCH_MIN, Math.min(LOCK_PITCH_MAX, LOCK_PITCH_BIAS + 0.8 * Math.atan2(rise, flat)));
  let look = Math.atan2(dx, dz);
  if (near >= 2.5) {
    // The lens: back along the view and out over the right shoulder (chase-camera chasePose's).
    const cx = feet.x - Math.cos(yaw) * shoulder - Math.sin(yaw) * arm;
    const cz = feet.z + Math.sin(yaw) * shoulder - Math.cos(yaw) * arm;
    look = Math.atan2(target.x - cx, target.z - cz);
  }
  out.yaw = look;
  out.pitch = pitch;
  out.arm = LOCK_ARM;
  out.shoulder = LOCK_SHOULDER;
  return out;
}

/** A flick switches targets when the view turns this far (radians) within about FLICK_MEMORY s, at most once per FLICK_COOLDOWN s. */
export const FLICK_ANGLE = 0.11;
const FLICK_MEMORY = 0.12;
const FLICK_COOLDOWN = 0.35;

/** A flick of the view while locked on (the mouse, the right stick, a drag): +1 to the left, -1 to the right, 0 none. */
export class FlickDetector {
  private acc = 0;
  private cooldown = 0;

  /** The view turned `delta` radians (+ left) over `dt` seconds (a jump of more than a radian is the view put somewhere, not a flick). */
  push(delta: number, dt: number): -1 | 0 | 1 {
    const step = Math.max(0, dt);
    if (!Number.isFinite(delta) || Math.abs(delta) > 1) {
      this.acc = 0;
      return 0;
    }
    this.acc = this.acc * Math.exp(-step / FLICK_MEMORY) + (Number.isFinite(delta) ? delta : 0);
    if (this.cooldown > 0) {
      this.cooldown = Math.max(0, this.cooldown - step);
      return 0;
    }
    if (Math.abs(this.acc) < FLICK_ANGLE) return 0;
    const dir = this.acc > 0 ? 1 : -1;
    this.acc = 0;
    this.cooldown = FLICK_COOLDOWN;
    return dir;
  }

  reset(): void {
    this.acc = 0;
    this.cooldown = 0;
  }
}

/** A lock reaches foes this far above or below you (m), as the sim's. */
const LOCK_RISE = 6;
/** Locking on picks from the foes within this of the middle of the view (radians). */
const LOCK_VIEW_CONE = (70 * Math.PI) / 180;

/** Foe i can be locked on to: in the fight (alert or engaged, not walking home), its camp there, within the lock's range and rise. */
function lockable(state: State, cx: CombatCtx, i: number): boolean {
  const f = state.foes[i];
  if (!f || f.mode === "dead" || f.hp <= 0 || f.mode === "idle" || f.mode === "patrol" || f.mode === "return" || !cx.present(state, i)) return false;
  const b = state.player.body;
  if (Math.hypot(f.x - b.x, f.z - b.z) > cx.rules.lockRangeMilli) return false;
  const centre = f.y + cx.foeRules[f.kind].centreMilli;
  return Math.abs(centre - (b.y + cx.rules.centreMilli)) <= LOCK_RISE / MM;
}

/**
 * The foe a lock press takes: of the foes in the fight within the lock's range, the one nearest
 * the middle of the view (`viewYaw`; a nearer one wins a close call); -1 when none is within
 * LOCK_VIEW_CONE of it.
 */
export function pickLockTarget(state: State, cx: CombatCtx, viewYaw: number): number {
  const b = state.player.body;
  let best = -1;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let i = 0; i < state.foes.length; i += 1) {
    if (!lockable(state, cx, i)) continue;
    const f = state.foes[i]!;
    const off = Math.abs(wrapAngle(Math.atan2((f.x - b.x) * MM, (f.z - b.z) * MM) - viewYaw));
    if (off > LOCK_VIEW_CONE) continue;
    const score = off + (Math.hypot(f.x - b.x, f.z - b.z) * MM) / 40;
    if (score < bestScore) {
      best = i;
      bestScore = score;
    }
  }
  return best;
}

/**
 * The engaged foe to switch the lock to: the next one round from the locked foe to the left
 * (`dir` +1) or the right (-1) as you look along `viewYaw`, within the lock's range; -1 none.
 */
export function nextLockTarget(state: State, cx: CombatCtx, viewYaw: number, dir: 1 | -1): number {
  const p = state.player;
  const current = state.foes[p.lock];
  if (!current) return -1;
  const b = p.body;
  const rel = (f: { x: number; z: number }) => wrapAngle(Math.atan2((f.x - b.x) * MM, (f.z - b.z) * MM) - viewYaw);
  const from = rel(current);
  let best = -1;
  let bestGap = Number.POSITIVE_INFINITY;
  state.foes.forEach((f, i) => {
    if (i === p.lock || !lockable(state, cx, i)) return;
    const gap = (rel(f) - from) * dir;
    if (gap <= 0.01 || gap >= bestGap) return;
    best = i;
    bestGap = gap;
  });
  return best;
}

/* ------------------------------------------------------------------ the HUD */

/** The combat block lingers this long after the fight (s). */
export const COMBAT_HUD_LINGER = 3;
/** The fight counts as on with an engaged foe this near (m). */
const FIGHT_NEAR = 30;
/** Stamina flashes this long after an action it couldn't pay for (s). */
const STAMINA_FLASH = 0.7;

export interface CombatHudView {
  /** The combat block shows. */
  shown: boolean;
  /** 0..100 (whole points). */
  stamina: number;
  /** An action just failed for want of it. */
  staminaLow: boolean;
  /** 0..3 in halves. */
  pressure: number;
  /** Seconds until Rally is ready (whole, 0: ready), and its recharge 0..1 (1: ready). */
  rallyIn: number;
  rallyShare: number;
  /** Rally's shield is up. */
  shielded: boolean;
  /** The flask being drunk: 0..1, or -1 when not drinking. */
  drinking: number;
}

/** Whether you're in a fight now: locked on, mid-action, or an engaged foe near. */
export function inFight(state: State, cx: CombatCtx): boolean {
  const p = state.player;
  if (p.dead) return false;
  if (p.lock >= 0) return true;
  if (p.combat.action !== "idle") return true;
  const b = p.body;
  for (let i = 0; i < state.foes.length; i += 1) {
    const f = state.foes[i]!;
    if (f.mode === "dead" || f.hp <= 0 || f.mode === "idle" || f.mode === "patrol" || f.mode === "return") continue;
    if (Math.hypot(f.x - b.x, f.z - b.z) * MM <= FIGHT_NEAR && cx.present(state, i)) return true;
  }
  return false;
}

/** The combat block's numbers now; `sinceFight` is how long ago (s) you were last in a fight, `sinceLow` since the last "stamina-low". */
export function combatHud(state: State, cx: CombatCtx, sinceFight: number, sinceLow: number): CombatHudView {
  const c = state.player.combat;
  const r = cx.rules;
  const t = cx.ticks;
  const pressure = Math.floor((c.pressure / 1000) * 2) / 2;
  const drinking = c.action === "flask" ? Math.max(0, Math.min(1, c.t / t.flask)) : -1;
  return {
    shown: sinceFight < COMBAT_HUD_LINGER || drinking >= 0,
    stamina: Math.max(0, Math.min(100, Math.floor((c.stamina * 100) / r.staminaMax))),
    staminaLow: sinceLow < STAMINA_FLASH,
    pressure: Math.max(0, Math.min(3, pressure)),
    rallyIn: c.rallyCd > 0 ? Math.ceil(c.rallyCd / campaign.CAMPAIGN_TICK_HZ) : 0,
    rallyShare: c.rallyCd > 0 ? 1 - c.rallyCd / t.rallyCooldown : 1,
    shielded: c.shield > 0,
    drinking,
  };
}

/**
 * Whether the HUD can keep showing `a` for `b`: everything but stamina (the stamina meter
 * follows it on its own, so the whole HUD doesn't re-render for each point), the rings in
 * steps of a twentieth.
 */
export const sameHud = (a: CombatHudView, b: CombatHudView): boolean =>
  a.shown === b.shown &&
  a.staminaLow === b.staminaLow &&
  a.pressure === b.pressure &&
  a.rallyIn === b.rallyIn &&
  Math.abs(a.rallyShare - b.rallyShare) < 0.05 &&
  a.shielded === b.shielded &&
  (a.drinking < 0) === (b.drinking < 0) &&
  Math.abs(a.drinking - b.drinking) < 0.05;

/* ------------------------------------------------------------------ death */

/** The fall card's place: the district of the beacon you rested at last, or the crash site (the chapter's start). */
export function fellPlace(chapter: Pick<campaign.ChapterWorld, "objects" | "districts">, state: Pick<State, "respawn">): string {
  const b = chapter.objects.beacons[state.respawn];
  if (!b) return "the crash site";
  return chapter.districts.find((d) => d.id === b.district)?.name ?? b.name;
}

/** "Respawn at Motor Pool", "Respawn at the crash site". */
export function respawnLabel(place: string): string {
  return `Respawn at ${place}`;
}

/* ------------------------------------------------------------------ touch */

/** A touch button: its centre from Attack's centre (px, +y down) and its size. */
export interface TouchSpot {
  x: number;
  y: number;
  size: number;
}

/**
 * The phone cluster round Attack (88 px, the battles' Fire), in rows, 10 px apart (the overlay's
 * buttons are rounded squares, so they're laid out as boxes, not on an arc): Dodge to Attack's
 * left; over it Flask, then Heavy (under the thumb's reach up and left), then Jump and Rally
 * further left; on top Drop, Interact and Lock. Nothing reaches past Attack's right edge (it sits
 * 68 px from the screen's).
 *
 *            Lock    Interact   Drop
 *   Rally    Jump    Heavy      Flask
 *            Dodge   [   Attack    ]
 */
export const TOUCH_COMBAT_LAYOUT = {
  dodge: { x: -85, y: 13, size: 62 },
  flask: { x: 18, y: -80, size: 52 },
  heavy: { x: -47, y: -83, size: 58 },
  jump: { x: -114, y: -56, size: 56 },
  rally: { x: -179, y: -56, size: 54 },
  lock: { x: -114, y: -121, size: 54 },
  interact: { x: -47, y: -150, size: 56 },
  drop: { x: 18, y: -142, size: 52 },
} as const satisfies Record<string, TouchSpot>;

/* ------------------------------------------------------------------ the shove */

/**
 * A bare-handed shove `t` s into a strike whose hit lands at `hitAt` and which lasts `length`
 * (s): how far out the hands are, 0 (drawn in at the chest) to 1 (arms out). They stay in for
 * the first SHOVE_CHAMBER of the run-up, thrust out to land on the hit, hold SHOVE_HOLD, and are
 * back in by SHOVE_BACK of the action.
 */
const SHOVE_CHAMBER = 0.45;
const SHOVE_HOLD = 0.08;
const SHOVE_BACK = 0.9;

export function shoveReach(t: number, hitAt: number, length: number): number {
  const ease = (k: number) => {
    const c = Math.max(0, Math.min(1, k));
    return c * c * (3 - 2 * c);
  };
  if (t <= hitAt) {
    const from = hitAt * SHOVE_CHAMBER;
    return t <= from ? 0 : ease((t - from) / Math.max(1e-6, hitAt - from));
  }
  const held = hitAt + SHOVE_HOLD;
  if (t <= held) return 1;
  const back = Math.max(held + 1e-6, length * SHOVE_BACK);
  return 1 - ease((t - held) / (back - held));
}
