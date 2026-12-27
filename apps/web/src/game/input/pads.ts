/**
 * Gamepads, whichever browser and pad: what family a pad is (its id string), its buttons and
 * sticks in the W3C "standard" layout (remapped from a PlayStation pad's raw HID layout where
 * the browser doesn't map it), stick dead zones, analogue triggers with a press/release
 * hysteresis, and which pad is the one being played (the one that last had input). Pure: no
 * DOM, no navigator; gamepads.ts feeds it navigator.getGamepads() and the connect events.
 *
 * Standard indices (https://w3c.github.io/gamepad/#remapping), PlayStation names in brackets:
 *   0 A (Cross)  1 B (Circle)  2 X (Square)  3 Y (Triangle)  4 LB (L1)  5 RB (R1)
 *   6 LT (L2)  7 RT (R2)  8 Back (Create / Share)  9 Start (Options)  10 L3  11 R3
 *   12-15 d-pad up, down, left, right  16 Home (PS)  17 touchpad click (Chrome's DualSense / DS4)
 *   axes 0, 1 the left stick, 2, 3 the right (+y down)
 */

/* ------------------------------------------------------------------ families */

/** What the HUD draws for the face buttons: PlayStation's shapes, Xbox's letters, Nintendo's, or generic. */
export type PadFamily = "playstation" | "xbox" | "switch" | "generic";

/** The PlayStation pads we know by product (the label and the raw layout). */
export type PadModel = "dualsense" | "dualsense-edge" | "dualshock4" | null;

export interface PadIdInfo {
  /** USB vendor and product ids, or null where the id doesn't carry them (Safari, Chrome's XInput). */
  vendor: number | null;
  product: number | null;
  /** The product name, without the browser's decorations. */
  name: string;
}

const SONY = 0x054c;
const MICROSOFT = 0x045e;
const NINTENDO = 0x057e;
const DUALSENSE = 0x0ce6;
const DUALSENSE_EDGE = 0x0df2;
const DUALSHOCK4 = new Set([0x05c4, 0x09cc, 0x0ba0]);

/**
 * The vendor, product and name in a Gamepad.id, from the formats the browsers use:
 *   Chrome   "DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)"
 *            "Xbox 360 Controller (XInput STANDARD GAMEPAD)" (Windows XInput: no ids)
 *   Firefox  "054c-0ce6-DualSense Wireless Controller" (macOS drops the leading zeros: "54c-ce6-…")
 *            "xinput" (Windows XInput)
 *   Safari   "DualSense Wireless Controller", "Xbox Wireless Controller", "Pro Controller" (no ids)
 */
export function parsePadId(id: string): PadIdInfo {
  const text = (id ?? "").trim();
  const chrome = /Vendor:\s*([0-9a-f]{1,4})\s+Product:\s*([0-9a-f]{1,4})/i.exec(text);
  if (chrome) {
    const paren = text.lastIndexOf("(");
    return { vendor: parseInt(chrome[1]!, 16), product: parseInt(chrome[2]!, 16), name: (paren > 0 ? text.slice(0, paren) : text).trim() };
  }
  const firefox = /^([0-9a-f]{1,4})-([0-9a-f]{1,4})-(.*)$/i.exec(text);
  if (firefox) return { vendor: parseInt(firefox[1]!, 16), product: parseInt(firefox[2]!, 16), name: firefox[3]!.trim() };
  // Chrome's id without ids ("Xbox 360 Controller (XInput STANDARD GAMEPAD)"): the name before the bracket.
  const paren = text.indexOf(" (");
  return { vendor: null, product: null, name: (paren > 0 ? text.slice(0, paren) : text).trim() };
}

/** The family of the pad with this Gamepad.id. */
export function padFamily(id: string): PadFamily {
  const { vendor, name } = parsePadId(id);
  if (vendor === SONY) return "playstation";
  if (vendor === MICROSOFT) return "xbox";
  if (vendor === NINTENDO) return "switch";
  if (/dualsense|dualshock|playstation|\bps[345]\b|ps[345] controller/i.test(name)) return "playstation";
  if (/xbox|xinput|x-box/i.test(name) || /^xinput$/i.test(id.trim())) return "xbox";
  if (/nintendo|joy-?con|pro controller|switch/i.test(name)) return "switch";
  return "generic";
}

/** Which PlayStation pad this is (DualSense, DualSense Edge, DUALSHOCK 4), or null. */
export function padModel(id: string): PadModel {
  const { vendor, product, name } = parsePadId(id);
  if (vendor === SONY && product !== null) {
    if (product === DUALSENSE) return "dualsense";
    if (product === DUALSENSE_EDGE) return "dualsense-edge";
    if (DUALSHOCK4.has(product)) return "dualshock4";
  }
  if (/dualsense\s*edge/i.test(name)) return "dualsense-edge";
  if (/dualsense|ps5 controller/i.test(name)) return "dualsense";
  if (/dualshock|ps4 controller/i.test(name)) return "dualshock4";
  return null;
}

/** The pad's name for people ("DualSense", "Xbox controller"), or null for a pad we don't know. */
export function padLabel(id: string): string | null {
  switch (padModel(id)) {
    case "dualsense":
      return "DualSense";
    case "dualsense-edge":
      return "DualSense Edge";
    case "dualshock4":
      return "DUALSHOCK 4";
    default:
      break;
  }
  switch (padFamily(id)) {
    case "playstation":
      return "PlayStation controller";
    case "xbox":
      return "Xbox controller";
    case "switch":
      return /joy-?con/i.test(parsePadId(id).name) ? "Joy-Con" : "Switch Pro Controller";
    default:
      return null;
  }
}

/* ------------------------------------------------------------------- layout */

/** The standard layout's button count (0-15, the PS / Home button 16, the touchpad 17). */
export const STANDARD_BUTTONS = 18;
const BUTTON_PS = 16;
export const BUTTON_TOUCHPAD = 17;
export const BUTTON_OPTIONS = 9;

/** What a pad gives: the Gamepad's shape, loosely (tests pass plain objects; old browsers give bare numbers). */
export interface RawButton {
  pressed: boolean;
  value?: number;
}
export interface RawPad {
  index?: number;
  id?: string;
  connected?: boolean;
  mapping?: string;
  axes?: readonly number[];
  buttons: readonly (RawButton | number | null | undefined)[];
}

/**
 * A PlayStation pad's raw HID layout, to the standard one. From SDL's GameControllerDB:
 *
 * - "hid": macOS and Windows DirectInput (030000004c050000e60c… DualSense, …cc09… / …c405…
 *   DUALSHOCK 4, "Mac OS X"): buttons Square, Cross, Circle, Triangle, L1, R1, L2, R2, Create,
 *   Options, L3, R3, PS, touchpad; axes left x, y, right x, L2, R2, right y, and the d-pad as a
 *   hat on axis 9 (HID usage 0x39 - 0x30, as Chrome and Firefox number raw axes).
 * - "evdev": Linux's hid-playstation / hid-sony (050000004c050000e60c…, "Linux"): buttons Cross,
 *   Circle, Triangle, Square, L1, R1, L2, R2, Create, Options, PS, L3, R3 (the touchpad is its
 *   own device); axes left x, y, L2, right x, y, R2, then the hat as x and y.
 *
 * Firefox on macOS and Linux reports the DualSense this raw (it maps the DUALSHOCK 4 itself on
 * most systems). UNVERIFIED on hardware: no real pad was at hand; both come from the database.
 */
export type RawLayout = "hid" | "evdev";

interface LayoutSpec {
  /** Standard index for each raw button. */
  buttons: readonly number[];
  /** Raw axes for left x, left y, right x, right y. */
  sticks: readonly [number, number, number, number];
  /** Raw axes for L2 and R2 (−1 at rest, 1 fully in). */
  triggers: readonly [number, number];
}

const LAYOUTS: Record<RawLayout, LayoutSpec> = {
  hid: { buttons: [2, 0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, BUTTON_PS, BUTTON_TOUCHPAD], sticks: [0, 1, 2, 5], triggers: [3, 4] },
  evdev: { buttons: [0, 1, 3, 2, 4, 5, 6, 7, 8, 9, BUTTON_PS, 10, 11], sticks: [0, 1, 3, 4], triggers: [2, 5] },
};

/** The raw layout to remap a pad from, or null to read it as standard (it is, or we can only hope so). */
export function rawLayoutFor(pad: Pick<RawPad, "id" | "mapping" | "axes">): RawLayout | null {
  if ((pad.mapping ?? "standard") === "standard") return null;
  if (padFamily(pad.id ?? "") !== "playstation") return null;
  // The HID layout's hat sits on axis 9; evdev's on 6 and 7.
  return (pad.axes?.length ?? 0) > 9 ? "hid" : "evdev";
}

/**
 * A hat switch reported as one axis (−1 up, then clockwise in steps of 2/7; above 1 when let go,
 * 0 before the first report): which of up, right, down, left it holds. Firefox's thresholds.
 */
export function hatDirections(value: number): { up: boolean; right: boolean; down: boolean; left: boolean } {
  if (!Number.isFinite(value) || value === 0 || value > 1.05 || value < -1.05) return { up: false, right: false, down: false, left: false };
  return {
    up: (value >= -1 && value < -0.7) || (value >= 0.95 && value <= 1),
    right: value >= -0.75 && value < -0.1,
    down: value >= -0.2 && value < 0.45,
    left: value >= 0.4 && value <= 1,
  };
}

/* ------------------------------------------------------------ sticks, triggers */

export interface StickXY {
  x: number;
  y: number;
}

/** DualSense and DUALSHOCK 4 sticks drift a little at rest: their radial dead zone. */
export const PLAYSTATION_DEAD_ZONE = 0.12;
/** Every other pad's (mapping.ts DEAD_ZONE). */
const PAD_DEAD_ZONE = 0.15;

function deadZoneFor(family: PadFamily): number {
  return family === "playstation" ? PLAYSTATION_DEAD_ZONE : PAD_DEAD_ZONE;
}

/** A radial dead zone with rescale (no jump at its edge), length at most 1. */
export function radialDeadZone(x: number, y: number, deadZone: number): StickXY {
  const sx = Number.isFinite(x) ? x : 0;
  const sy = Number.isFinite(y) ? y : 0;
  const length = Math.hypot(sx, sy);
  if (length <= deadZone || length === 0) return { x: 0, y: 0 };
  const scaled = Math.min(1, (length - deadZone) / (1 - deadZone));
  return { x: (sx / length) * scaled + 0, y: (sy / length) * scaled + 0 };
}

/** A trigger counts as pressed from here (0..1) … */
export const TRIGGER_PRESS = 0.5;
/** … until it's let back under this. */
export const TRIGGER_RELEASE = 0.3;

/** A trigger's pressed state next frame, with the hysteresis: no flicker round one threshold. */
export function triggerHeld(value: number, wasHeld: boolean): boolean {
  return wasHeld ? value > TRIGGER_RELEASE : value >= TRIGGER_PRESS;
}

/** A stick pushed this far (after the dead zone) is input enough to make its pad the active one. */
const ACTIVITY_STICK = 0.5;

/* ----------------------------------------------------------------- snapshot */

export interface PadButton {
  pressed: boolean;
  value: number;
}

/** One pad this frame in the standard layout. */
export interface PadSnapshot {
  /** Stable while the pad stays connected: its index and id. */
  key: string;
  index: number;
  id: string;
  family: PadFamily;
  /** "DualSense", "Xbox controller", … (null: a pad we don't know). */
  label: string | null;
  /** Read through a raw layout (rawLayoutFor). */
  remapped: RawLayout | null;
  /** The sticks as the pad gives them (left x, y, right x, y; +y down), before the dead zone. */
  axes: readonly [number, number, number, number];
  /** After the family's radial dead zone (+y down, as the axes). */
  left: StickXY;
  right: StickXY;
  /** STANDARD_BUTTONS buttons; LT and RT (6, 7) carry the analogue value and the hysteresis' pressed. */
  buttons: readonly PadButton[];
  /** LT, RT 0..1. */
  triggers: { left: number; right: number };
  /** The pad's radial dead zone (deadZoneFor). */
  deadZone: number;
}

function rawButton(button: RawButton | number | null | undefined): PadButton {
  if (typeof button === "number") return { pressed: button > 0.5, value: Number.isFinite(button) ? button : 0 };
  if (!button) return { pressed: false, value: 0 };
  const value = Number.isFinite(button.value) ? (button.value as number) : 0;
  return { pressed: !!button.pressed, value: value > 0 ? value : button.pressed ? 1 : 0 };
}

const axisAt = (axes: readonly number[] | undefined, index: number): number => {
  const value = axes?.[index];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
};

/** Per pad, what the next frame needs: the triggers' hysteresis and whether their raw axes have been seen at rest. */
export interface PadMemory {
  triggerDown: [boolean, boolean];
  /** A raw trigger axis reads 0 (half in) until the pad first reports it: trust it only once it has read −1. */
  triggerAxisSeen: [boolean, boolean];
}

export function freshMemory(): PadMemory {
  return { triggerDown: [false, false], triggerAxisSeen: [false, false] };
}

/**
 * The pad in the standard layout: remapped from a PlayStation raw layout where it needs it,
 * the sticks through the family's dead zone, the triggers analogue (from whichever of the
 * axes or the buttons carries them) with the press/release hysteresis. `memory` is updated.
 */
export function normalizePad(pad: RawPad, memory: PadMemory, position = 0): PadSnapshot {
  const id = pad.id ?? "";
  const index = pad.index ?? position;
  const family = padFamily(id);
  const layout = rawLayoutFor(pad);
  const buttons: PadButton[] = Array.from({ length: STANDARD_BUTTONS }, () => ({ pressed: false, value: 0 }));
  let axes: [number, number, number, number];
  let lt: number;
  let rt: number;
  if (layout) {
    const spec = LAYOUTS[layout];
    spec.buttons.forEach((to, from) => {
      buttons[to] = rawButton(pad.buttons[from]);
    });
    const [lx, ly, rx, ry] = spec.sticks;
    axes = [axisAt(pad.axes, lx), axisAt(pad.axes, ly), axisAt(pad.axes, rx), axisAt(pad.axes, ry)];
    const hat =
      layout === "hid"
        ? hatDirections(axisAt(pad.axes, 9))
        : { up: axisAt(pad.axes, 7) < -0.5, down: axisAt(pad.axes, 7) > 0.5, left: axisAt(pad.axes, 6) < -0.5, right: axisAt(pad.axes, 6) > 0.5 };
    if (hat.up) buttons[12] = { pressed: true, value: 1 };
    if (hat.down) buttons[13] = { pressed: true, value: 1 };
    if (hat.left) buttons[14] = { pressed: true, value: 1 };
    if (hat.right) buttons[15] = { pressed: true, value: 1 };
    const fromAxis = (side: 0 | 1, digital: PadButton) => {
      const raw = axisAt(pad.axes, spec.triggers[side]);
      if (raw <= -0.9) memory.triggerAxisSeen[side] = true;
      // The axis once it's proven itself, else the digital L2 / R2 button.
      return memory.triggerAxisSeen[side] ? Math.min(1, Math.max(0, (raw + 1) / 2)) : Math.min(1, Math.max(digital.value, digital.pressed ? 1 : 0));
    };
    lt = fromAxis(0, buttons[6]!);
    rt = fromAxis(1, buttons[7]!);
  } else {
    // Standard (or an unknown layout read as standard, best effort).
    for (let i = 0; i < STANDARD_BUTTONS; i += 1) buttons[i] = rawButton(pad.buttons[i]);
    axes = [axisAt(pad.axes, 0), axisAt(pad.axes, 1), axisAt(pad.axes, 2), axisAt(pad.axes, 3)];
    lt = Math.min(1, buttons[6]!.value);
    rt = Math.min(1, buttons[7]!.value);
  }
  memory.triggerDown[0] = triggerHeld(lt, memory.triggerDown[0]);
  memory.triggerDown[1] = triggerHeld(rt, memory.triggerDown[1]);
  buttons[6] = { pressed: memory.triggerDown[0], value: lt };
  buttons[7] = { pressed: memory.triggerDown[1], value: rt };
  const deadZone = deadZoneFor(family);
  return {
    key: `${index}|${id}`,
    index,
    id,
    family,
    label: padLabel(id),
    remapped: layout,
    axes,
    left: radialDeadZone(axes[0], axes[1], deadZone),
    right: radialDeadZone(axes[2], axes[3], deadZone),
    buttons,
    triggers: { left: lt, right: rt },
    deadZone,
  };
}

/* ------------------------------------------------------------------ tracker */

export interface PadInfo {
  key: string;
  index: number;
  label: string | null;
}

export interface PadChange {
  type: "connected" | "disconnected";
  pad: PadInfo;
  /** A disconnect: it was the pad being played. */
  wasActive: boolean;
}

export interface PadUpdate {
  /** Pads that came or went since the last update. */
  changes: PadChange[];
  /** Standard buttons the active pad pressed since the last update (a press that made it active included). */
  presses: number[];
  /** The active pad changed this update. */
  switched: boolean;
  /** The active pad had input this update (a press, a stick pushed out). */
  input: boolean;
}

interface PadRecord {
  info: PadInfo;
  memory: PadMemory;
  snapshot: PadSnapshot;
  /** When it last had input (ms; −Infinity: never). */
  lastInput: number;
  pressed: boolean[];
  stickOut: [boolean, boolean];
}

const info = (s: PadSnapshot): PadInfo => ({ key: s.key, index: s.index, label: s.label });

/**
 * The pads connected and the one being played: the pad that most recently had input (a button
 * pressed, a stick pushed out past ACTIVITY_STICK), not just the first. Until any pad has had
 * input, the lowest index; a pad that drops out hands over to the most recent of the others.
 * Only the active pad's input should be read, so two pads never both fire.
 */
export class PadTracker {
  private readonly records = new Map<string, PadRecord>();
  private activeKey: string | null = null;

  /** The active pad this frame, or null. */
  get active(): PadSnapshot | null {
    return this.activeKey ? (this.records.get(this.activeKey)?.snapshot ?? null) : null;
  }

  get count(): number {
    return this.records.size;
  }

  /** Reads the browser's list (navigator.getGamepads()) at time `now` (ms). */
  update(list: readonly (RawPad | null | undefined)[] | null | undefined, now: number): PadUpdate {
    const changes: PadChange[] = [];
    const seen = new Set<string>();
    const pads = list ?? [];
    const before = this.activeKey;
    let activePresses: number[] = [];
    const pressesByKey = new Map<string, number[]>();
    const hadInput = new Set<string>();
    for (let position = 0; position < pads.length; position += 1) {
      const raw = pads[position];
      if (!raw || raw.connected === false) continue;
      const key = `${raw.index ?? position}|${raw.id ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let record = this.records.get(key);
      const memory = record?.memory ?? freshMemory();
      const snapshot = normalizePad(raw, memory, position);
      if (!record) {
        record = { info: info(snapshot), memory, snapshot, lastInput: Number.NEGATIVE_INFINITY, pressed: Array<boolean>(STANDARD_BUTTONS).fill(false), stickOut: [false, false] };
        this.records.set(key, record);
        changes.push({ type: "connected", pad: record.info, wasActive: false });
      }
      record.snapshot = snapshot;
      const presses: number[] = [];
      for (let i = 0; i < STANDARD_BUTTONS; i += 1) {
        const down = snapshot.buttons[i]!.pressed;
        if (down && !record.pressed[i]) presses.push(i);
        record.pressed[i] = down;
      }
      const out: [boolean, boolean] = [Math.hypot(snapshot.left.x, snapshot.left.y) > ACTIVITY_STICK, Math.hypot(snapshot.right.x, snapshot.right.y) > ACTIVITY_STICK];
      const pushed = (out[0] && !record.stickOut[0]) || (out[1] && !record.stickOut[1]);
      record.stickOut = out;
      // The PS button is the system's (it may open the OS overlay): it doesn't make a pad active.
      if (pushed || presses.some((i) => i !== BUTTON_PS)) {
        record.lastInput = now;
        hadInput.add(key);
      }
      pressesByKey.set(key, presses);
    }
    for (const [key, record] of [...this.records]) {
      if (seen.has(key)) continue;
      this.records.delete(key);
      changes.push({ type: "disconnected", pad: record.info, wasActive: key === this.activeKey });
      if (key === this.activeKey) this.activeKey = null;
    }
    this.activeKey = this.pickActive();
    if (this.activeKey) activePresses = pressesByKey.get(this.activeKey) ?? [];
    return { changes, presses: activePresses, switched: this.activeKey !== before, input: this.activeKey !== null && hadInput.has(this.activeKey) };
  }

  private pickActive(): string | null {
    let best: PadRecord | null = null;
    for (const record of this.records.values()) {
      if (!best) {
        best = record;
        continue;
      }
      if (record.lastInput > best.lastInput) best = record;
      else if (record.lastInput === best.lastInput && best.info.key !== this.activeKey) {
        // A tie (the same frame, or neither touched yet): the current one stays, else the lower index.
        if (record.info.key === this.activeKey || record.info.index < best.info.index) best = record;
      }
    }
    return best?.info.key ?? null;
  }
}
