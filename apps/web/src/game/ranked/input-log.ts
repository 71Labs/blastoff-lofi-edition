/**
 * What you pressed, tick by tick, small enough to send: the server plays the match again from it
 * (docs/accounts.md). Both match loops write one, the 3v3 and the Royale alike.
 *
 * A tick is a byte saying which fields changed, then those fields. A tick the sim played without
 * your input (before you first touched anything) is IDLE.
 */
import { royale } from "@lofi/game-core";

export type Frame = royale.RoyaleInput | null;

const MOVE_X = 1;
const MOVE_Z = 2;
const AIM = 4;
const BUTTONS = 8;
const EXTRAS = 16;
const FINE = 32;
const RISE = 64;
const IDLE = 128;
/** A rise that wasn't given: outside −RISE_MAX..RISE_MAX. */
const NO_RISE = -32_768;
/** The most a tick takes. */
const TICK_BYTES = 9;

interface Fields {
  moveX: number;
  moveZ: number;
  aim: number;
  buttons: number;
  /** ability | gun << 2 | slot << 4. */
  extras: number;
  fine: number;
  rise: number;
}

const start = (): Fields => ({ moveX: 0, moveZ: 0, aim: 0, buttons: 0, extras: 0, fine: 0, rise: NO_RISE });

export class InputLog {
  private bytes = new Uint8Array(16 * 1024);
  private size = 0;
  private last = start();
  ticks = 0;

  push(frame: Frame): void {
    if (this.size + TICK_BYTES > this.bytes.length) {
      const bigger = new Uint8Array(this.bytes.length * 2);
      bigger.set(this.bytes);
      this.bytes = bigger;
    }
    this.ticks += 1;
    const at = this.size;
    this.size += 1;
    if (!frame) {
      this.bytes[at] = IDLE;
      return;
    }
    // As the sim itself reads it.
    const clean = royale.clampRoyaleInput(frame);
    const next: Fields = {
      moveX: clean.moveX,
      moveZ: clean.moveZ,
      aim: clean.aim,
      buttons: clean.buttons,
      extras: (clean.ability ?? 0) | ((clean.gun ?? 0) << 2) | ((clean.slot ?? 0) << 4),
      fine: clean.fine ?? 0,
      rise: clean.rise ?? NO_RISE,
    };
    let mask = 0;
    const put = (bit: number, was: number, now: number, wide = false) => {
      if (was === now) return;
      mask |= bit;
      this.bytes[this.size++] = now & 0xff;
      if (wide) this.bytes[this.size++] = (now >> 8) & 0xff;
    };
    put(MOVE_X, this.last.moveX, next.moveX);
    put(MOVE_Z, this.last.moveZ, next.moveZ);
    put(AIM, this.last.aim, next.aim);
    put(BUTTONS, this.last.buttons, next.buttons);
    put(EXTRAS, this.last.extras, next.extras);
    put(FINE, this.last.fine, next.fine);
    put(RISE, this.last.rise, next.rise, true);
    this.bytes[at] = mask;
    this.last = next;
  }

  toBytes(): Uint8Array {
    return this.bytes.slice(0, this.size);
  }
}

/** The ticks a log holds, or null when it isn't one, or holds more than `maxTicks`. */
export function readInputLog(bytes: Uint8Array, maxTicks: number): Frame[] | null {
  const frames: Frame[] = [];
  const now = start();
  let at = 0;
  const byte = () => (at < bytes.length ? bytes[at++]! : NaN);
  const signed = (value: number) => (value > 127 ? value - 256 : value);
  while (at < bytes.length) {
    if (frames.length === maxTicks) return null;
    const mask = byte();
    if (mask === IDLE) {
      frames.push(null);
      continue;
    }
    if (mask & IDLE) return null;
    if (mask & MOVE_X) now.moveX = signed(byte());
    if (mask & MOVE_Z) now.moveZ = signed(byte());
    if (mask & AIM) now.aim = byte();
    if (mask & BUTTONS) now.buttons = byte();
    if (mask & EXTRAS) now.extras = byte();
    if (mask & FINE) now.fine = byte();
    if (mask & RISE) {
      const wide = byte() + byte() * 256;
      now.rise = wide > 32_767 ? wide - 65_536 : wide;
    }
    if (Object.values(now).some(Number.isNaN)) return null;
    const frame: royale.RoyaleInput = { moveX: now.moveX, moveZ: now.moveZ, aim: now.aim, buttons: now.buttons };
    const ability = now.extras & 3;
    const gun = (now.extras >> 2) & 3;
    const slot = (now.extras >> 4) & 3;
    if (ability) frame.ability = ability;
    if (gun) frame.gun = gun;
    if (slot) frame.slot = slot;
    if (now.fine) frame.fine = now.fine;
    if (now.rise !== NO_RISE) frame.rise = now.rise;
    frames.push(royale.clampRoyaleInput(frame));
  }
  return frames;
}
