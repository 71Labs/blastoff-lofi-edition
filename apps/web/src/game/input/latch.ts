/**
 * The input latch between a controller and the fixed-step sim: the controller reports its
 * latest state whenever it likes (every animation frame); the match loop takes exactly one
 * frame per sim step.
 *
 * - Sticks, aim and sprint are held state: a step uses the latest reported value.
 * - Fire, dash, jump, switch, the order and an ability are one-shot: once reported they stay
 *   latched until a step takes them, so a tap shorter than a sim tick still counts, once.
 *   Later steps in the same animation frame see only the held state.
 */
import { BUTTON, ORDER_MASK, clampInput, orderOf, withOrder, type CommandKind, type ManualInput } from "@lofi/game-core";

/** The held buttons (kept from the latest report); every other button bit is one-shot. */
const HELD_BUTTONS = BUTTON.sprint;
/** The one-shot buttons, latched until a step takes them. */
const ONE_SHOT_BUTTONS = BUTTON.fire | BUTTON.dash | BUTTON.jump | BUTTON.switch;

export class InputLatch {
  private held: ManualInput;
  private latched = 0;
  private order: CommandKind | null = null;
  private ability = 0;

  /** `aim`: the aim step to report before the controller first speaks (the sim's starting aim). */
  constructor(aim = 0) {
    this.held = { moveX: 0, moveZ: 0, aim, buttons: 0 };
  }

  /** Reports the controller's latest state. One-shot bits and an order latch; the rest replaces the held state. */
  push(input: ManualInput): void {
    const clean = clampInput(input);
    this.held = { moveX: clean.moveX, moveZ: clean.moveZ, aim: clean.aim, buttons: clean.buttons & HELD_BUTTONS };
    this.latched |= clean.buttons & ONE_SHOT_BUTTONS;
    const order = orderOf(clean.buttons);
    if (order) this.order = order;
    if (clean.ability) this.ability = clean.ability;
  }

  /** Latches an order for the next step (the HUD's order buttons). The latest order wins. */
  pushOrder(order: CommandKind): void {
    this.order = order;
  }

  /** The order waiting for the next step, if any. */
  get pendingOrder(): CommandKind | null {
    return this.order;
  }

  /** The frame for the next step: the held state plus everything latched, which it clears. */
  take(): ManualInput {
    const buttons = withOrder((this.held.buttons | this.latched) & ~ORDER_MASK, this.order);
    const frame: ManualInput = { moveX: this.held.moveX, moveZ: this.held.moveZ, aim: this.held.aim, buttons };
    if (this.ability) frame.ability = this.ability;
    this.latched = 0;
    this.order = null;
    this.ability = 0;
    return frame;
  }

  /** Drops everything latched and centres the sticks (the aim is kept). */
  clear(): void {
    this.held = { moveX: 0, moveZ: 0, aim: this.held.aim, buttons: 0 };
    this.latched = 0;
    this.order = null;
    this.ability = 0;
  }
}
