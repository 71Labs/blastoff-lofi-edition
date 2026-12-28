/**
 * The controller: keyboard and mouse, touch and gamepad state in, one ManualInput per
 * `read()` out. Framework free: the event methods take plain numbers, so tests drive it
 * without a DOM, and `attachController` (dom.ts) wires it to a canvas.
 *
 * - Desktop: WASD or arrows move relative to the camera, pointer-lock mouse look turns it
 *   (click the canvas to lock; Escape releases), the left button fires, Shift sprints,
 *   Space jumps, Ctrl or C dashes, Tab switches, 1/2/3 give orders.
 * - Touch: a floating stick on the left part of the screen (pull past its rim to sprint),
 *   a drag anywhere on the right part looks and aims, and the HUD overlay's buttons call
 *   pressButton/releaseButton. `touch` holds what the overlay draws.
 * - Gamepad (optional): pollPad() with the page's active pad (gamepads.ts pollPads: the one
 *   that last had input, in the standard layout, a PlayStation pad's raw layout remapped), or
 *   pollGamepads() with a list (tests).
 *
 * `yaw` and `pitch` are the view (mapping.ts's convention): the chase camera follows them,
 * movement is relative to them and the aim is `yaw`.
 */
import { BUTTON, type AbilityKind, type CommandKind, type ManualInput } from "@lofi/game-core";
import {
  MOUSE_SENSITIVITY,
  ONE_SHOT_ACTIONS,
  PRESS_ACTIONS,
  ABILITY_ACTIONS,
  ORDER_ACTIONS,
  PAD_LOOK_SPEED,
  TOUCH_LOOK_SENSITIVITY,
  TOUCH_SPRINT_OVER,
  KEY_BINDINGS,
  MOUSE_BINDINGS,
  actionForKey,
  actionForMouseButton,
  buttonBit,
  clampStick,
  composeInput,
  keyboardStick,
  readPad,
  touchStick,
  turnLook,
  type ControlAction,
  type PadState,
  type Stick,
} from "./mapping";
import { followYaw } from "./assist";
import { noteInputDevice } from "./device";
import { PadTracker, type PadSnapshot, type RawPad } from "./pads";

/** The on-screen buttons the touch overlays draw. */
export type TouchButton = "fire" | "jump" | "dash" | "switch" | "sprint" | "interact" | "drop" | "attack" | "flask" | "heavy" | "dodge" | "lock" | "rally" | "horn";
const TOUCH_BUTTONS: readonly TouchButton[] = ["fire", "jump", "dash", "switch", "sprint", "interact", "drop", "attack", "flask", "heavy", "dodge", "lock", "rally", "horn"];

/** The device the player used last: the HUD shows the touch overlay only for touch; touch and pads get aim assist. */
export type InputDevice = "keyboard" | "mouse" | "touch" | "gamepad";

export interface TouchStickState {
  /** A finger is on the stick. */
  active: boolean;
  /** Where the finger landed (the stick's base), CSS px in the canvas. */
  originX: number;
  originY: number;
  /** Where the finger is now, CSS px (the knob is this clamped to `radius`). */
  x: number;
  y: number;
  /** The stick's reach, CSS px. */
  radius: number;
  /** The stick after its dead zone, −1..1 (forward is +y). */
  value: Stick;
  /** Pulled past the rim far enough to sprint. */
  sprinting: boolean;
}

export interface TouchControlsState {
  stick: TouchStickState;
  /** The look finger on the right part of the screen. */
  look: { active: boolean };
  /** Overlay buttons held down now. */
  buttons: Record<TouchButton, boolean>;
}

export interface ControllerOptions {
  /** Radians per CSS px of mouse movement. */
  mouseSensitivity?: number;
  /** Radians per CSS px of a look drag. */
  touchLookSensitivity?: number;
  /** The touch stick's reach, CSS px. */
  stickRadius?: number;
  /** Touches that land left of this fraction of the width drive the stick; the rest look. */
  stickZone?: number;
  /** The desktop keys (KeyboardEvent.code → action). Default: KEY_BINDINGS; a mode can add or drop keys (the island's G). */
  keyBindings?: Readonly<Record<string, ControlAction>>;
  /** The mouse buttons (MouseEvent.button → action). Default: MOUSE_BINDINGS (the left button fires); the open world's strikes. */
  mouseBindings?: Readonly<Record<number, ControlAction>>;
}

const NO_TRIGGERS: Readonly<{ left: number; right: number }> = Object.freeze({ left: 0, right: 0 });

const DEFAULTS: Required<ControllerOptions> = {
  mouseSensitivity: MOUSE_SENSITIVITY,
  touchLookSensitivity: TOUCH_LOOK_SENSITIVITY,
  stickRadius: 56,
  stickZone: 0.45,
  keyBindings: KEY_BINDINGS,
  mouseBindings: MOUSE_BINDINGS,
};

interface Finger {
  role: "stick" | "look";
  x: number;
  y: number;
}

export class ManualController {
  /** The view's world facing yaw (team 0 starts facing the rival base, yaw π). */
  yaw: number;
  /** The view's pitch, radians, positive up. */
  pitch = 0;
  /** How fast the view turns against its usual speed, from every device; and whether pulling down looks up. */
  lookScale = 1;
  invertY = false;
  /** True while the canvas holds the pointer lock (dom.ts keeps it in step). */
  pointerLocked = false;
  readonly touch: TouchControlsState;
  readonly options: Required<ControllerOptions>;

  /** Keys, mouse buttons and pad buttons held now. */
  private readonly keys = new Set<ControlAction>();
  private readonly mouse = new Set<ControlAction>();
  private pad: PadState | null = null;
  private padPrev = new Set<ControlAction>();
  /** The pad read last (its key: a switch of pads starts its presses afresh), and its family. */
  private padKey: string | null = null;
  /** pollGamepads()' own tracker (the page's readers share gamepads.ts's instead). */
  private ownPads: PadTracker | null = null;
  /** After releaseAll: what the pad still holds is let go of, not pressed again (A that closed a menu doesn't jump). */
  private padSwallow = false;
  private device: InputDevice = "keyboard";
  /** One-shot button bits pressed since the last read. */
  private pressed = 0;
  private pressedOrder: CommandKind | null = null;
  private pressedAbility: AbilityKind | null = null;
  /** Presses of actions with no ManualInput bit (PRESS_ACTIONS) since the last read. */
  private readonly pressedActions = new Set<ControlAction>();
  private readonly fingers = new Map<number, Finger>();

  constructor(options: ControllerOptions = {}, yaw = Math.PI) {
    this.options = { ...DEFAULTS, ...options };
    this.yaw = yaw;
    this.touch = {
      stick: { active: false, originX: 0, originY: 0, x: 0, y: 0, radius: this.options.stickRadius, value: { x: 0, y: 0 }, sprinting: false },
      look: { active: false },
      buttons: { fire: false, jump: false, dash: false, switch: false, sprint: false, interact: false, drop: false, attack: false, flask: false, heavy: false, dodge: false, lock: false, rally: false, horn: false },
    };
  }

  /** The device the player used last (keyboard, mouse, touch, gamepad); the app-wide useInputDevice follows it. */
  get lastDevice(): InputDevice {
    return this.device;
  }

  set lastDevice(device: InputDevice) {
    if (device === this.device) return;
    this.device = device;
    noteInputDevice(device);
  }

  /** Touch and pads get aim assist and the view following a sideways run; the mouse aims itself. */
  aimAssisted(): boolean {
    return this.device === "touch" || this.device === "gamepad";
  }

  /* -------------------------------------------------------------- keyboard */

  /** A key went down (KeyboardEvent.code). True when it is one of ours (the caller prevents its default). */
  keyDown(code: string, repeat = false): boolean {
    const action = actionForKey(code, this.options.keyBindings);
    if (!action) return false;
    this.lastDevice = "keyboard";
    if (!repeat && !this.keys.has(action)) this.press(action);
    this.keys.add(action);
    return true;
  }

  keyUp(code: string): boolean {
    const action = actionForKey(code, this.options.keyBindings);
    if (!action) return false;
    this.keys.delete(action);
    return true;
  }

  /* ----------------------------------------------------------------- mouse */

  /** Pointer-lock mouse movement (MouseEvent.movementX/Y, CSS px). */
  mouseMove(dx: number, dy: number): void {
    if (!this.pointerLocked) return;
    this.lastDevice = "mouse";
    this.turn(dx, dy, this.options.mouseSensitivity);
  }

  /** A mouse button changed (MouseEvent.button). Only counts while the pointer is locked. True when handled. */
  mouseButton(button: number, down: boolean): boolean {
    const action = actionForMouseButton(button, this.options.mouseBindings);
    if (!action) return false;
    if (!down) {
      this.mouse.delete(action);
      return true;
    }
    if (!this.pointerLocked) return false;
    this.lastDevice = "mouse";
    if (!this.mouse.has(action)) this.press(action);
    this.mouse.add(action);
    return true;
  }

  /* ----------------------------------------------------------------- touch */

  /**
   * A finger landed at (x, y) CSS px in a `width`-wide canvas: the left part (stickZone)
   * starts the floating stick there, the right part starts a look drag. A second finger
   * on a side already in use is ignored.
   */
  touchStart(id: number, x: number, y: number, width: number): void {
    this.lastDevice = "touch";
    const wantsStick = x < width * this.options.stickZone;
    const role = wantsStick && !this.touch.stick.active ? "stick" : !wantsStick && !this.touch.look.active ? "look" : null;
    if (!role) return;
    this.fingers.set(id, { role, x, y });
    if (role === "stick") {
      Object.assign(this.touch.stick, { active: true, originX: x, originY: y, x, y, value: { x: 0, y: 0 }, sprinting: false });
    } else {
      this.touch.look.active = true;
    }
  }

  touchMove(id: number, x: number, y: number): void {
    const finger = this.fingers.get(id);
    if (!finger) return;
    if (finger.role === "look") this.turn(x - finger.x, y - finger.y, this.options.touchLookSensitivity);
    finger.x = x;
    finger.y = y;
    if (finger.role === "stick") {
      const stick = this.touch.stick;
      const value = touchStick(stick.originX, stick.originY, x, y, stick.radius);
      stick.x = x;
      stick.y = y;
      stick.value = { x: value.x, y: value.y };
      stick.sprinting = value.over >= TOUCH_SPRINT_OVER;
    }
  }

  touchEnd(id: number): void {
    const finger = this.fingers.get(id);
    if (!finger) return;
    this.fingers.delete(id);
    if (finger.role === "stick") Object.assign(this.touch.stick, { active: false, value: { x: 0, y: 0 }, sprinting: false });
    else this.touch.look.active = false;
  }

  /** An overlay button went down (hud/TouchControls.tsx). */
  pressButton(button: TouchButton): void {
    this.lastDevice = "touch";
    if (!this.touch.buttons[button]) this.press(button);
    this.touch.buttons[button] = true;
  }

  releaseButton(button: TouchButton): void {
    this.touch.buttons[button] = false;
  }

  /** An ability from anywhere (its HUD button): latched for the next read. */
  ability(kind: AbilityKind): void {
    this.pressedAbility = kind;
  }

  /* --------------------------------------------------------------- gamepad */

  /**
   * Reads the active pad (gamepads.ts pollPads(): the standard layout, the family's dead zone,
   * the triggers' hysteresis), turning the view by its right stick over `dtSeconds`. Optional:
   * with no pad (null) nothing is held. Only this one pad is read, so a second pad never fires.
   */
  pollPad(snapshot: PadSnapshot | null, dtSeconds: number): void {
    if (!snapshot) {
      this.pad = null;
      this.padPrev = new Set();
      this.padKey = null;
      return;
    }
    // Another pad took over: its presses start afresh (the last pad's held buttons let go).
    if (snapshot.key !== this.padKey) this.padPrev = new Set();
    this.padKey = snapshot.key;
    const state = readPad(snapshot.axes, snapshot.buttons, snapshot.deadZone);
    const active = state.held.size > 0 || state.move.x !== 0 || state.move.y !== 0 || state.look.x !== 0 || state.look.y !== 0;
    if (active) this.lastDevice = "gamepad";
    if (this.padSwallow) {
      this.padSwallow = false;
      this.padPrev = new Set(state.held);
    }
    for (const action of state.held) if (!this.padPrev.has(action)) this.press(action);
    this.padPrev = state.held;
    this.pad = state;
    const dt = Math.max(0, Math.min(0.25, dtSeconds));
    if (state.look.x !== 0 || state.look.y !== 0) this.turn(state.look.x * PAD_LOOK_SPEED * dt, -state.look.y * PAD_LOOK_SPEED * dt, 1);
  }

  /**
   * Reads a list of pads (navigator.getGamepads()' shape) through this controller's own tracker:
   * the one that last had input. The page's game loops use pollPad(pollPads()) so every reader
   * shares one active pad.
   */
  pollGamepads(pads: readonly (RawPad | null)[], dtSeconds: number, now = Date.now()): void {
    this.ownPads ??= new PadTracker();
    this.ownPads.update(pads, now);
    this.pollPad(this.ownPads.active, dtSeconds);
  }

  /* ------------------------------------------------------------------ read */

  /** The movement stick now: touch, else the pad, else the keys (the strongest wins). */
  stick(): Stick {
    const sources: Stick[] = [keyboardStick(this.keys)];
    if (this.touch.stick.active) sources.push(this.touch.stick.value);
    if (this.pad) sources.push(this.pad.move);
    let best = sources[0]!;
    for (const source of sources) if (Math.hypot(source.x, source.y) > Math.hypot(best.x, best.y)) best = source;
    return clampStick(best);
  }

  /** The pad's analogue triggers now (LT, RT: 0..1; both 0 without a pad). */
  padTriggers(): { left: number; right: number } {
    return this.pad ? this.pad.triggers : NO_TRIGGERS;
  }

  /** True while any device holds `action`. */
  holding(action: ControlAction): boolean {
    if (this.keys.has(action) || this.mouse.has(action) || this.pad?.held.has(action)) return true;
    if (action === "sprint" && this.touch.stick.sprinting) return true;
    return (TOUCH_BUTTONS as readonly string[]).includes(action) && this.touch.buttons[action as TouchButton];
  }

  /**
   * This frame's input: the stick through the view yaw, aim along the yaw, sprint and fire
   * while held, and every one-shot press (and order) since the last read, which it clears.
   */
  read(): ManualInput {
    const held = (this.holding("sprint") ? BUTTON.sprint : 0) | (this.holding("fire") ? BUTTON.fire : 0);
    const input = composeInput({ stick: this.stick(), yaw: this.yaw, held, pressed: this.pressed, order: this.pressedOrder, ability: this.pressedAbility });
    this.pressed = 0;
    this.pressedOrder = null;
    this.pressedAbility = null;
    this.pressedActions.clear();
    return input;
  }

  /**
   * Whether `action` (one of PRESS_ACTIONS: interact, drop, attack, flask, heavy, dodge, lock, rally) was pressed since the last read or
   * take, and takes the press. Take before read(), which clears them.
   */
  takePress(action: ControlAction): boolean {
    return this.pressedActions.delete(action);
  }

  /**
   * Touch and pad: turns the view gently toward a sideways run while no finger drags to
   * look (assist.ts `followYaw`). Keyboard and mouse never follow: the mouse aims.
   */
  followMove(dt: number): void {
    if (!this.aimAssisted() || this.touch.look.active) return;
    this.yaw = followYaw(this.yaw, this.stick(), dt);
  }

  /** Lets go of everything (focus lost, a menu opened): no key, button or finger stays held. */
  releaseAll(): void {
    this.keys.clear();
    this.mouse.clear();
    this.fingers.clear();
    this.pad = null;
    this.padPrev = new Set();
    this.padSwallow = true;
    this.pressed = 0;
    this.pressedOrder = null;
    this.pressedAbility = null;
    this.pressedActions.clear();
    Object.assign(this.touch.stick, { active: false, value: { x: 0, y: 0 }, sprinting: false });
    this.touch.look.active = false;
    for (const button of TOUCH_BUTTONS) this.touch.buttons[button] = false;
  }

  /* --------------------------------------------------------------- private */

  private press(action: ControlAction): void {
    const order = ORDER_ACTIONS[action];
    if (order) {
      this.pressedOrder = order;
      return;
    }
    const ability = ABILITY_ACTIONS[action];
    if (ability) {
      this.pressedAbility = ability;
      return;
    }
    if (PRESS_ACTIONS.includes(action)) this.pressedActions.add(action);
    else if (ONE_SHOT_ACTIONS.includes(action) || action === "fire") this.pressed |= buttonBit(action);
  }

  private turn(dx: number, dy: number, sensitivity: number): void {
    const next = turnLook({ yaw: this.yaw, pitch: this.pitch }, dx, this.invertY ? -dy : dy, sensitivity * this.lookScale);
    this.yaw = next.yaw;
    this.pitch = next.pitch;
  }
}
