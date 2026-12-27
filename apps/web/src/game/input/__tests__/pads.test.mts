/**
 * Gamepads (input/pads.ts): families from the browsers' real id strings, a PlayStation pad's raw
 * layouts remapped to the standard one, the dead zone, the triggers' hysteresis, the active pad
 * (the one that last had input) and hot-plug; the controller reading one pad only. Pure: no DOM.
 */
import { BUTTON } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { ManualController } from "../controller";
import {
  PLAYSTATION_DEAD_ZONE,
  PadTracker,
  STANDARD_BUTTONS,
  TRIGGER_PRESS,
  TRIGGER_RELEASE,
  freshMemory,
  hatDirections,
  normalizePad,
  padFamily,
  padLabel,
  padModel,
  parsePadId,
  radialDeadZone,
  rawLayoutFor,
  triggerHeld,
  type RawPad,
} from "../pads";

/* ------------------------------------------------------------------ fixtures */

const CHROME_DUALSENSE = "DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)";

/** Real Gamepad.id strings, by browser. */
const IDS = {
  dualsense: [
    CHROME_DUALSENSE,
    "Sony Interactive Entertainment DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)", // Chrome, Linux
    "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)", // Chrome, Windows
    "054c-0ce6-Wireless Controller", // Firefox, Windows
    "54c-ce6-DualSense Wireless Controller", // Firefox, macOS
    "054c-0ce6-Sony Interactive Entertainment DualSense Wireless Controller", // Firefox, Linux
    "DualSense Wireless Controller", // Safari
  ],
  edge: ["DualSense Edge Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0df2)", "54c-df2-DualSense Edge Wireless Controller"],
  dualshock4: [
    "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)", // Chrome
    "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 05c4)", // Chrome, the first model
    "054c-09cc-Wireless Controller", // Firefox, Windows
    "54c-9cc-Wireless Controller", // Firefox, macOS
    "054c-05c4-Sony Computer Entertainment Wireless Controller", // Firefox, Linux
    "DUALSHOCK 4 Wireless Controller", // Safari
  ],
  xbox: [
    "Xbox 360 Controller (XInput STANDARD GAMEPAD)", // Chrome, Windows
    "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)", // Chrome, macOS
    "045e-0b13-Xbox Wireless Controller", // Firefox
    "45e-2ea-Xbox Wireless Controller", // Firefox, macOS
    "xinput", // Firefox, Windows
    "Xbox Wireless Controller", // Safari
  ],
  switch: [
    "Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)", // Chrome
    "57e-2009-Pro Controller", // Firefox, macOS
    "Pro Controller", // Safari
    "Joy-Con L+R (STANDARD GAMEPAD Vendor: 057e Product: 200e)",
  ],
  generic: ["USB Gamepad (STANDARD GAMEPAD Vendor: 0079 Product: 0011)", "2dc8-6001-8BitDo SN30 Pro", "Wireless Controller", ""],
} as const;

const released = () => ({ pressed: false, value: 0 });

/** A standard-mapped pad (Chrome's DualSense has 18 buttons: 16 PS, 17 the touchpad click). */
function standardPad(index: number, id = CHROME_DUALSENSE, held: Record<number, number> = {}, axes: number[] = [0, 0, 0, 0]): RawPad {
  const buttons = Array.from({ length: 18 }, (_, i) => (held[i] !== undefined ? { pressed: held[i]! > 0.12, value: held[i]! } : released()));
  return { index, id, connected: true, mapping: "standard", axes, buttons };
}

/** Firefox's raw DualSense on macOS ("hid": 15 buttons incl. the mic, 10 axes with the hat on 9). */
function hidPad(raw: Record<number, boolean> = {}, axes: Partial<Record<number, number>> = {}): RawPad {
  const a = [0, 0, 0, -1, -1, 0, 0, 0, 0, 1.2857];
  for (const [k, v] of Object.entries(axes)) a[Number(k)] = v!;
  return { index: 0, id: "54c-ce6-DualSense Wireless Controller", connected: true, mapping: "", axes: a, buttons: Array.from({ length: 15 }, (_, i) => ({ pressed: !!raw[i], value: raw[i] ? 1 : 0 })) };
}

/** Firefox's raw DualSense on Linux ("evdev": 13 buttons, 8 axes with the hat on 6, 7). */
function evdevPad(raw: Record<number, boolean> = {}, axes: Partial<Record<number, number>> = {}): RawPad {
  const a = [0, 0, -1, 0, 0, -1, 0, 0];
  for (const [k, v] of Object.entries(axes)) a[Number(k)] = v!;
  return { index: 0, id: "054c-0ce6-Sony Interactive Entertainment DualSense Wireless Controller", connected: true, mapping: "", axes: a, buttons: Array.from({ length: 13 }, (_, i) => ({ pressed: !!raw[i], value: raw[i] ? 1 : 0 })) };
}

const pressedOf = (pad: RawPad) => {
  const s = normalizePad(pad, freshMemory());
  return s.buttons.flatMap((b, i) => (b.pressed ? [i] : []));
};

/* -------------------------------------------------------------------- tests */

describe("padFamily", () => {
  it("knows DualSense, DualSense Edge and DUALSHOCK 4 from Chrome, Firefox and Safari ids", () => {
    for (const id of IDS.dualsense) {
      expect(padFamily(id), id).toBe("playstation");
      expect(padModel(id), id).toBe("dualsense");
      expect(padLabel(id), id).toBe("DualSense");
    }
    for (const id of IDS.edge) {
      expect(padFamily(id), id).toBe("playstation");
      expect(padLabel(id), id).toBe("DualSense Edge");
    }
    for (const id of IDS.dualshock4) {
      expect(padFamily(id), id).toBe("playstation");
      expect(padModel(id), id).toBe("dualshock4");
      expect(padLabel(id), id).toBe("DUALSHOCK 4");
    }
  });

  it("knows Xbox and Switch pads, and calls the rest generic", () => {
    for (const id of IDS.xbox) expect(padFamily(id), id).toBe("xbox");
    for (const id of IDS.switch) expect(padFamily(id), id).toBe("switch");
    for (const id of IDS.generic) expect(padFamily(id), id).toBe("generic");
    expect(padLabel(IDS.xbox[1])).toBe("Xbox controller");
    expect(padLabel(IDS.switch[0])).toBe("Switch Pro Controller");
    expect(padLabel(IDS.switch[3])).toBe("Joy-Con");
    expect(padLabel(IDS.generic[0])).toBeNull();
  });

  it("parses the vendor and product out of each browser's format", () => {
    expect(parsePadId(CHROME_DUALSENSE)).toEqual({ vendor: 0x054c, product: 0x0ce6, name: "DualSense Wireless Controller" });
    expect(parsePadId("54c-ce6-DualSense Wireless Controller")).toEqual({ vendor: 0x054c, product: 0x0ce6, name: "DualSense Wireless Controller" });
    expect(parsePadId("Xbox 360 Controller (XInput STANDARD GAMEPAD)")).toEqual({ vendor: null, product: null, name: "Xbox 360 Controller" });
    expect(parsePadId("DualSense Wireless Controller")).toEqual({ vendor: null, product: null, name: "DualSense Wireless Controller" });
  });
});

describe("raw layouts", () => {
  it("reads standard-mapped pads as they are, and remaps only a PlayStation pad's raw layout", () => {
    expect(rawLayoutFor({ id: CHROME_DUALSENSE, mapping: "standard" })).toBeNull();
    expect(rawLayoutFor(hidPad())).toBe("hid");
    expect(rawLayoutFor(evdevPad())).toBe("evdev");
    // An unknown pad with no mapping: read as standard, best effort.
    expect(rawLayoutFor({ id: "2dc8-6001-8BitDo SN30 Pro", mapping: "", axes: [0, 0, 0, 0] })).toBeNull();
    const unknown: RawPad = { index: 0, id: "2dc8-6001-8BitDo SN30 Pro", mapping: "", axes: [0.6, 0, 0, 0], buttons: [{ pressed: true }] };
    const s = normalizePad(unknown, freshMemory());
    expect(s.remapped).toBeNull();
    expect(s.buttons[0]!.pressed).toBe(true);
    expect(s.left.x).toBeGreaterThan(0);
  });

  it("remaps macOS / Windows HID: Square Cross Circle Triangle, PS 12, touchpad 13, the hat on axis 9", () => {
    expect(pressedOf(hidPad({ 1: true }))).toEqual([0]); // Cross → A
    expect(pressedOf(hidPad({ 2: true }))).toEqual([1]); // Circle → B
    expect(pressedOf(hidPad({ 0: true }))).toEqual([2]); // Square → X
    expect(pressedOf(hidPad({ 3: true }))).toEqual([3]); // Triangle → Y
    expect(pressedOf(hidPad({ 9: true }))).toEqual([9]); // Options
    expect(pressedOf(hidPad({ 10: true, 11: true }))).toEqual([10, 11]); // L3, R3
    expect(pressedOf(hidPad({ 12: true }))).toEqual([16]); // PS
    expect(pressedOf(hidPad({ 13: true }))).toEqual([17]); // touchpad click
    expect(pressedOf(hidPad({}, { 9: -1 }))).toEqual([12]); // d-pad up
    expect(pressedOf(hidPad({}, { 9: 0.142857 }))).toEqual([13]); // down
    expect(pressedOf(hidPad({}, { 9: 0.714286 }))).toEqual([14]); // left
    expect(pressedOf(hidPad({}, { 9: -0.428571 }))).toEqual([15]); // right
    expect(pressedOf(hidPad({}, { 9: -0.714286 }))).toEqual([12, 15]); // up and right
    expect(pressedOf(hidPad({}, { 9: 1.2857 }))).toEqual([]); // let go
    const s = normalizePad(hidPad({}, { 0: 0.5, 1: -0.4, 2: 0.3, 5: 0.7 }), freshMemory());
    expect(s.axes).toEqual([0.5, -0.4, 0.3, 0.7]);
    expect(s.remapped).toBe("hid");
    expect(s.buttons).toHaveLength(STANDARD_BUTTONS);
  });

  it("remaps Linux evdev: Cross Circle Triangle Square, PS 10, L3 11, R3 12, the hat on axes 6 and 7", () => {
    expect(pressedOf(evdevPad({ 0: true }))).toEqual([0]);
    expect(pressedOf(evdevPad({ 2: true }))).toEqual([3]); // Triangle → Y
    expect(pressedOf(evdevPad({ 3: true }))).toEqual([2]); // Square → X
    expect(pressedOf(evdevPad({ 10: true }))).toEqual([16]);
    expect(pressedOf(evdevPad({ 11: true, 12: true }))).toEqual([10, 11]);
    expect(pressedOf(evdevPad({}, { 6: -1, 7: 1 }))).toEqual([13, 14]); // down and left
    const s = normalizePad(evdevPad({}, { 0: 0.2, 1: 0.1, 3: -0.6, 4: 0.9 }), freshMemory());
    expect(s.axes).toEqual([0.2, 0.1, -0.6, 0.9]);
  });

  it("reads a raw trigger axis (−1..1) as 0..1 once it has been seen at rest, the digital L2 / R2 before that", () => {
    const memory = freshMemory();
    // Before the pad reports the axis, Firefox gives 0 (half in): not trusted.
    let s = normalizePad(hidPad({}, { 3: 0, 4: 0 }), memory);
    expect(s.triggers).toEqual({ left: 0, right: 0 });
    s = normalizePad(hidPad({ 7: true }, { 3: 0, 4: 0 }), memory);
    expect(s.triggers.right).toBe(1);
    s = normalizePad(hidPad({}, { 3: -1, 4: -1 }), memory);
    expect(s.triggers).toEqual({ left: 0, right: 0 });
    s = normalizePad(hidPad({}, { 3: 0, 4: 1 }), memory);
    expect(s.triggers).toEqual({ left: 0.5, right: 1 });
    expect(s.buttons[6]).toEqual({ pressed: true, value: 0.5 });
    expect(s.buttons[7]).toEqual({ pressed: true, value: 1 });
  });

  it("decodes a hat axis like Firefox, ignoring the start-up 0 and the released value", () => {
    expect(hatDirections(0)).toEqual({ up: false, right: false, down: false, left: false });
    expect(hatDirections(1)).toEqual({ up: true, right: false, down: false, left: true });
    expect(hatDirections(3.2857)).toEqual({ up: false, right: false, down: false, left: false });
  });
});

describe("sticks and triggers", () => {
  it("gives PlayStation sticks a 0.12 radial dead zone with rescale", () => {
    expect(PLAYSTATION_DEAD_ZONE).toBeCloseTo(0.12);
    expect(radialDeadZone(0.08, 0.08, 0.12)).toEqual({ x: 0, y: 0 }); // drift at rest
    const edge = radialDeadZone(0.13, 0, 0.12);
    expect(edge.x).toBeGreaterThan(0);
    expect(edge.x).toBeLessThan(0.02); // no jump at the edge
    expect(radialDeadZone(1, 0, 0.12).x).toBeCloseTo(1);
    const diag = radialDeadZone(1, 1, 0.12);
    expect(Math.hypot(diag.x, diag.y)).toBeCloseTo(1);
    const s = normalizePad(standardPad(0, CHROME_DUALSENSE, {}, [0.1, -0.05, 0.11, 0]), freshMemory());
    expect(s.left).toEqual({ x: 0, y: 0 });
    expect(s.right).toEqual({ x: 0, y: 0 });
    expect(s.deadZone).toBeCloseTo(0.12);
    expect(normalizePad(standardPad(0, IDS.xbox[1]), freshMemory()).deadZone).toBeCloseTo(0.15);
  });

  it("presses a trigger at TRIGGER_PRESS and lets go only under TRIGGER_RELEASE", () => {
    expect(triggerHeld(TRIGGER_PRESS - 0.01, false)).toBe(false);
    expect(triggerHeld(TRIGGER_PRESS, false)).toBe(true);
    expect(triggerHeld(TRIGGER_RELEASE + 0.05, true)).toBe(true);
    expect(triggerHeld(TRIGGER_RELEASE, true)).toBe(false);
    // Through a standard pad: Chrome's own `pressed` (from 0.12) doesn't count; ours holds round 0.4.
    const memory = freshMemory();
    const rt = (v: number) => normalizePad(standardPad(0, CHROME_DUALSENSE, { 7: v }), memory).buttons[7]!;
    expect(rt(0.2)).toEqual({ pressed: false, value: 0.2 });
    expect(rt(0.45).pressed).toBe(false);
    expect(rt(0.6).pressed).toBe(true);
    expect(rt(0.4).pressed).toBe(true);
    expect(rt(0.45).pressed).toBe(true);
    expect(rt(0.25).pressed).toBe(false);
    expect(rt(0.45).pressed).toBe(false);
  });
});

describe("PadTracker", () => {
  it("takes the lowest index until a pad has input, then the pad that last had input", () => {
    const tracker = new PadTracker();
    let u = tracker.update([standardPad(0), standardPad(1, IDS.xbox[1])], 0);
    expect(u.changes.map((c) => [c.type, c.pad.index])).toEqual([
      ["connected", 0],
      ["connected", 1],
    ]);
    expect(tracker.active?.index).toBe(0);
    // Pad 1 presses A: it's the one being played, and its press is reported.
    u = tracker.update([standardPad(0), standardPad(1, IDS.xbox[1], { 0: 1 })], 16);
    expect(tracker.active?.index).toBe(1);
    expect(tracker.active?.family).toBe("xbox");
    expect(u.switched).toBe(true);
    expect(u.presses).toEqual([0]);
    // Holding it doesn't keep it: pad 0's stick pushed out takes over.
    u = tracker.update([standardPad(0, CHROME_DUALSENSE, {}, [0.9, 0, 0, 0]), standardPad(1, IDS.xbox[1], { 0: 1 })], 32);
    expect(tracker.active?.index).toBe(0);
    expect(u.input).toBe(true);
    // Drift (inside the dead zone) never steals it.
    tracker.update([standardPad(0, CHROME_DUALSENSE, {}, [0.9, 0, 0, 0]), standardPad(1, IDS.xbox[1], { 0: 1 }, [0.1, 0.05, 0, 0])], 48);
    expect(tracker.active?.index).toBe(0);
  });

  it("reports only the active pad's presses: two pads pressing at once fire once", () => {
    const tracker = new PadTracker();
    tracker.update([standardPad(0), standardPad(1)], 0);
    const u = tracker.update([standardPad(0, CHROME_DUALSENSE, { 9: 1 }), standardPad(1, CHROME_DUALSENSE, { 9: 1 })], 16);
    expect(tracker.active?.index).toBe(0);
    expect(u.presses).toEqual([9]);
  });

  it("the PS button doesn't make a pad active", () => {
    const tracker = new PadTracker();
    tracker.update([standardPad(0), standardPad(1)], 0);
    tracker.update([standardPad(0), standardPad(1, CHROME_DUALSENSE, { 16: 1 })], 16);
    expect(tracker.active?.index).toBe(0);
  });

  it("handles hot-plug: a pad dropping out hands over to the other, and a new one connects", () => {
    const tracker = new PadTracker();
    tracker.update([standardPad(0), standardPad(1)], 0);
    tracker.update([standardPad(0, CHROME_DUALSENSE, { 0: 1 }), standardPad(1)], 10);
    tracker.update([standardPad(0), standardPad(1, CHROME_DUALSENSE, { 3: 1 })], 20);
    expect(tracker.active?.index).toBe(1);
    // Pad 1 unplugged (Chrome leaves a null; Firefox a pad with connected false).
    let u = tracker.update([standardPad(0), null], 30);
    expect(u.changes).toEqual([{ type: "disconnected", pad: expect.objectContaining({ index: 1 }), wasActive: true }]);
    expect(tracker.active?.index).toBe(0);
    expect(tracker.count).toBe(1);
    u = tracker.update([{ ...standardPad(0), connected: false }], 40);
    expect(u.changes[0]).toMatchObject({ type: "disconnected", wasActive: true });
    expect(tracker.active).toBeNull();
    // Plugged back in at another index: a new pad.
    u = tracker.update([null, null, standardPad(2, IDS.dualshock4[0])], 50);
    expect(u.changes).toEqual([{ type: "connected", pad: expect.objectContaining({ index: 2, label: "DUALSHOCK 4" }), wasActive: false }]);
    expect(tracker.active).toMatchObject({ index: 2, family: "playstation" });
  });

  it("an inactive pad unplugging leaves the active one alone", () => {
    const tracker = new PadTracker();
    tracker.update([standardPad(0), standardPad(1)], 0);
    tracker.update([standardPad(0), standardPad(1, CHROME_DUALSENSE, { 0: 1 })], 10);
    const u = tracker.update([null, standardPad(1, CHROME_DUALSENSE, { 0: 1 })], 20);
    expect(u.changes).toEqual([{ type: "disconnected", pad: expect.objectContaining({ index: 0 }), wasActive: false }]);
    expect(u.switched).toBe(false);
    expect(tracker.active?.index).toBe(1);
  });
});

describe("ManualController with two pads", () => {
  it("reads only the active pad: a press on the other makes it active and fires once", () => {
    const controller = new ManualController();
    const idle = [standardPad(0), standardPad(1)];
    controller.pollGamepads(idle, 0, 0);
    expect(controller.read().buttons).toBe(0);
    // Both press A in the same frame: one jump.
    controller.pollGamepads([standardPad(0, CHROME_DUALSENSE, { 0: 1 }), standardPad(1, CHROME_DUALSENSE, { 0: 1 })], 0, 16);
    expect(controller.read().buttons).toBe(BUTTON.jump);
    // Pad 1 lets go and presses again: pad 0 still holds A, but pad 1 is now the one played.
    controller.pollGamepads([standardPad(0, CHROME_DUALSENSE, { 0: 1 }), standardPad(1)], 0, 32);
    expect(controller.read().buttons).toBe(0);
    controller.pollGamepads([standardPad(0, CHROME_DUALSENSE, { 0: 1 }), standardPad(1, CHROME_DUALSENSE, { 0: 1 })], 0, 48);
    expect(controller.read().buttons).toBe(BUTTON.jump);
    expect(controller.lastDevice).toBe("gamepad");
    expect(controller.aimAssisted()).toBe(true);
  });

  it("reads a raw DualSense (Firefox, macOS): Cross jumps, R2 fires, the left stick moves", () => {
    const controller = new ManualController();
    controller.pollGamepads([hidPad()], 0, 0);
    controller.pollGamepads([hidPad({ 1: true }, { 4: 1, 1: -1 })], 0, 16);
    const input = controller.read();
    expect(input.buttons & (BUTTON.jump | BUTTON.fire)).toBe(BUTTON.jump | BUTTON.fire);
    expect(Math.hypot(input.moveX, input.moveZ)).toBeGreaterThan(120);
  });

  it("after releaseAll a button still held isn't pressed again (A that closed a menu doesn't jump)", () => {
    const controller = new ManualController();
    controller.pollGamepads([standardPad(0, CHROME_DUALSENSE, { 0: 1 })], 0, 0);
    expect(controller.read().buttons).toBe(BUTTON.jump);
    controller.releaseAll();
    controller.pollGamepads([standardPad(0, CHROME_DUALSENSE, { 0: 1 })], 0, 16);
    expect(controller.read().buttons).toBe(0);
    controller.pollGamepads([standardPad(0)], 0, 32);
    controller.pollGamepads([standardPad(0, CHROME_DUALSENSE, { 0: 1 })], 0, 48);
    expect(controller.read().buttons).toBe(BUTTON.jump);
  });

  it("tells the mouse from the keyboard: neither gets aim assist", () => {
    const controller = new ManualController();
    controller.keyDown("KeyW");
    expect(controller.lastDevice).toBe("keyboard");
    controller.pointerLocked = true;
    controller.mouseMove(4, 0);
    expect(controller.lastDevice).toBe("mouse");
    expect(controller.aimAssisted()).toBe(false);
  });
});
