/**
 * The input layer: key mapping, the camera-relative stick → sim moveX/moveZ conversion at
 * several yaws, aim from yaw, the dead zone and diagonal normalisation, the latch's one-shot
 * semantics and the controller's devices. Pure: no DOM.
 */
import {
  AIM_VECTORS,
  BUTTON,
  MOVE_MAX,
  orderOf,
  withOrder,
  type ManualInput,
} from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { simToWorld, teamForwardYaw } from "../../world/coords";
import { ManualController } from "../controller";
import { InputLatch } from "../latch";
import {
  DEAD_ZONE,
  KEY_BINDINGS,
  PITCH_MAX,
  PITCH_MIN,
  actionForKey,
  actionForMouseButton,
  aimFromWorldYaw,
  applyDeadZone,
  cameraRelativeMove,
  keyboardStick,
  readPad,
  touchStick,
  turnLook,
  worldYawFromAim,
} from "../mapping";

const frame = (moveX: number, moveZ: number, aim = 64, buttons = 0): ManualInput => ({ moveX, moveZ, aim, buttons });

/** The world direction a sim move points along (coords.ts), unit length. */
function worldDirOf(move: { moveX: number; moveZ: number }): { x: number; z: number } {
  const origin = simToWorld(0, 0, 0);
  const tip = simToWorld(move.moveX, 0, move.moveZ);
  const x = tip.x - origin.x;
  const z = tip.z - origin.z;
  const length = Math.hypot(x, z);
  return { x: x / length, z: z / length };
}

describe("key bindings", () => {
  it("maps WASD and arrows to movement, and the action keys", () => {
    expect(actionForKey("KeyW")).toBe("forward");
    expect(actionForKey("ArrowUp")).toBe("forward");
    expect(actionForKey("KeyS")).toBe("back");
    expect(actionForKey("ArrowDown")).toBe("back");
    expect(actionForKey("KeyA")).toBe("left");
    expect(actionForKey("ArrowLeft")).toBe("left");
    expect(actionForKey("KeyD")).toBe("right");
    expect(actionForKey("ArrowRight")).toBe("right");
    expect(actionForKey("ShiftLeft")).toBe("sprint");
    expect(actionForKey("ShiftRight")).toBe("sprint");
    expect(actionForKey("Space")).toBe("jump");
    expect(actionForKey("ControlLeft")).toBe("dash");
    expect(actionForKey("KeyC")).toBe("dash");
    expect(actionForKey("Tab")).toBe("switch");
    expect(actionForKey("Digit1")).toBe("rush");
    expect(actionForKey("Digit2")).toBe("regroup");
    expect(actionForKey("Digit3")).toBe("defend");
    expect(actionForMouseButton(0)).toBe("fire");
    expect(actionForMouseButton(2)).toBeNull();
    // Abilities.
    expect(actionForKey("KeyF")).toBe("fly");
    expect(actionForKey("KeyE")).toBe("magnet");
    expect(actionForKey("KeyQ")).toBe("freeze");
    expect(actionForKey("KeyZ")).toBeNull();
    // Prototype keys are never bindings.
    expect(actionForKey("toString")).toBeNull();
    expect(Object.keys(KEY_BINDINGS)).not.toContain("Escape");
  });
});

describe("sticks", () => {
  it("normalises keyboard diagonals to length 1", () => {
    const held = (...actions: string[]) => ({ has: (action: string) => actions.includes(action) });
    expect(keyboardStick(held("forward"))).toEqual({ x: 0, y: 1 });
    expect(keyboardStick(held("left"))).toEqual({ x: -1, y: 0 });
    const diagonal = keyboardStick(held("forward", "right"));
    expect(Math.hypot(diagonal.x, diagonal.y)).toBeCloseTo(1, 12);
    expect(diagonal.x).toBeCloseTo(Math.SQRT1_2, 12);
    // Opposite keys cancel.
    expect(keyboardStick(held("forward", "back", "left"))).toEqual({ x: -1, y: 0 });
  });

  it("applies a radial dead zone that ramps from zero, never past 1", () => {
    expect(applyDeadZone({ x: 0.1, y: 0.05 })).toEqual({ x: 0, y: 0 });
    expect(applyDeadZone({ x: DEAD_ZONE, y: 0 })).toEqual({ x: 0, y: 0 });
    const just = applyDeadZone({ x: DEAD_ZONE + 0.01, y: 0 });
    expect(just.x).toBeGreaterThan(0);
    expect(just.x).toBeLessThan(0.02);
    expect(applyDeadZone({ x: 1, y: 0 }).x).toBeCloseTo(1, 12);
    const over = applyDeadZone({ x: 3, y: 4 });
    expect(Math.hypot(over.x, over.y)).toBeCloseTo(1, 12);
    expect(applyDeadZone({ x: Number.NaN, y: 0 })).toEqual({ x: 0, y: 0 });
  });

  it("reads a floating touch stick from its origin, screen-up forward, with push-to-sprint", () => {
    const up = touchStick(100, 200, 100, 144, 56);
    expect(up.x).toBeCloseTo(0, 12);
    expect(up.y).toBeCloseTo(1, 12);
    const far = touchStick(100, 200, 100 + 112, 200, 56);
    expect(far.x).toBeCloseTo(1, 12);
    expect(far.over).toBeCloseTo(2, 12);
    const small = touchStick(100, 200, 104, 200, 56);
    expect(small).toMatchObject({ x: 0, y: 0 });
  });
});

describe("camera-relative movement", () => {
  it("team 0 looking at the rival base: forward is +X sim (toward team 1), right is +Z sim (the deck)", () => {
    const yaw = teamForwardYaw(0);
    expect(cameraRelativeMove({ x: 0, y: 1 }, yaw)).toEqual({ moveX: MOVE_MAX, moveZ: 0 });
    expect(cameraRelativeMove({ x: 1, y: 0 }, yaw)).toEqual({ moveX: 0, moveZ: MOVE_MAX });
    expect(cameraRelativeMove({ x: 0, y: -1 }, yaw)).toEqual({ moveX: -MOVE_MAX, moveZ: 0 });
    expect(cameraRelativeMove({ x: -1, y: 0 }, yaw)).toEqual({ moveX: 0, moveZ: -MOVE_MAX });
  });

  it("forward always moves along the look direction (sin yaw, cos yaw), at any yaw", () => {
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.3, 2.5, -2.9]) {
      const forward = worldDirOf(cameraRelativeMove({ x: 0, y: 1 }, yaw));
      expect(forward.x).toBeCloseTo(Math.sin(yaw), 1);
      expect(forward.z).toBeCloseTo(Math.cos(yaw), 1);
      // Right is forward turned a quarter clockwise seen from above: (−cos, sin).
      const right = worldDirOf(cameraRelativeMove({ x: 1, y: 0 }, yaw));
      expect(right.x).toBeCloseTo(-Math.cos(yaw), 1);
      expect(right.z).toBeCloseTo(Math.sin(yaw), 1);
    }
  });

  it("keeps every move an integer within the 127 circle, with no −0", () => {
    for (let yaw = -Math.PI; yaw <= Math.PI; yaw += 0.05) {
      for (const stick of [{ x: Math.SQRT1_2, y: Math.SQRT1_2 }, { x: 0, y: 1 }, { x: 2, y: 2 }, { x: 0, y: 0 }]) {
        const { moveX, moveZ } = cameraRelativeMove(stick, yaw);
        expect(Number.isInteger(moveX) && Number.isInteger(moveZ)).toBe(true);
        expect(moveX * moveX + moveZ * moveZ).toBeLessThanOrEqual(MOVE_MAX * MOVE_MAX);
        expect(Object.is(moveX, -0) || Object.is(moveZ, -0)).toBe(false);
      }
    }
    // A full-tilt diagonal stays (almost) full length.
    const { moveX, moveZ } = cameraRelativeMove({ x: Math.SQRT1_2, y: Math.SQRT1_2 }, teamForwardYaw(0));
    expect(Math.hypot(moveX, moveZ)).toBeGreaterThan(125);
  });

  it("aims along the yaw: world yaw ↔ aim step round-trips through input.ts's table", () => {
    // Team 0 at the rival base: sim +X, aim step 64 (the sim's starting aim).
    expect(aimFromWorldYaw(teamForwardYaw(0))).toBe(64);
    expect(aimFromWorldYaw(teamForwardYaw(1))).toBe(192);
    expect(aimFromWorldYaw(Math.PI / 2)).toBe(0); // world +X is sim +Z
    for (let step = 0; step < 256; step += 7) {
      expect(aimFromWorldYaw(worldYawFromAim(step))).toBe(step);
      // The aim vector points where a move along the same yaw goes.
      const yaw = worldYawFromAim(step);
      const dir = worldDirOf({ moveX: AIM_VECTORS[step]![0], moveZ: AIM_VECTORS[step]![1] });
      expect(dir.x).toBeCloseTo(Math.sin(yaw), 3);
      expect(dir.z).toBeCloseTo(Math.cos(yaw), 3);
    }
  });

  it("turns right with the mouse moving right and clamps pitch", () => {
    const start = { yaw: Math.PI, pitch: 0 };
    const right = turnLook(start, 100, 0, 0.01);
    // Looking at −Z, turning right swings the view toward +X (yaw toward π/2).
    expect(Math.sin(right.yaw)).toBeGreaterThan(0);
    expect(turnLook(start, 0, -10_000, 0.01).pitch).toBe(PITCH_MAX);
    expect(turnLook(start, 0, 10_000, 0.01).pitch).toBe(PITCH_MIN);
  });
});

describe("InputLatch", () => {
  it("keeps one-shot buttons until a step takes them, and only then", () => {
    const latch = new InputLatch(64);
    expect(latch.take()).toEqual(frame(0, 0, 64, 0));
    latch.push(frame(10, 0, 70, BUTTON.jump | BUTTON.sprint));
    // The next report has no jump: it's still latched.
    latch.push(frame(20, 5, 72, BUTTON.sprint));
    expect(latch.take()).toEqual(frame(20, 5, 72, BUTTON.jump | BUTTON.sprint));
    // A second step in the same frame: held state only.
    expect(latch.take()).toEqual(frame(20, 5, 72, BUTTON.sprint));
  });

  it("latches fire, dash and switch; sprint follows the latest report", () => {
    const latch = new InputLatch();
    latch.push(frame(0, 0, 0, BUTTON.fire | BUTTON.sprint));
    latch.push(frame(0, 0, 0, BUTTON.dash));
    latch.push(frame(0, 0, 0, BUTTON.switch));
    expect(latch.take().buttons).toBe(BUTTON.fire | BUTTON.dash | BUTTON.switch);
  });

  it("carries the latest order in bits 5–6 once", () => {
    const latch = new InputLatch();
    latch.push(frame(0, 0, 0, withOrder(0, "rush")));
    latch.pushOrder("defend");
    const taken = latch.take();
    expect(orderOf(taken.buttons)).toBe("defend");
    expect(orderOf(latch.take().buttons)).toBeNull();
    expect(latch.pendingOrder).toBeNull();
  });

  it("clamps loose numbers and clears everything but the aim", () => {
    const latch = new InputLatch();
    latch.push({ moveX: 500, moveZ: -500.4, aim: 300, buttons: 0xff });
    expect(latch.take()).toMatchObject({ moveX: 127, moveZ: -127, aim: 44 });
    latch.push({ moveX: 500, moveZ: -500.4, aim: 300, buttons: 0xff });
    latch.clear();
    expect(latch.take()).toEqual(frame(0, 0, 44, 0));
  });
});

describe("ManualController", () => {
  it("moves camera-relative from WASD and aims along its yaw", () => {
    const controller = new ManualController({}, teamForwardYaw(0));
    controller.keyDown("KeyW");
    expect(controller.read()).toEqual(frame(MOVE_MAX, 0, 64, 0));
    controller.keyDown("KeyD");
    const diagonal = controller.read();
    expect(diagonal.moveX).toBe(diagonal.moveZ);
    expect(Math.hypot(diagonal.moveX, diagonal.moveZ)).toBeGreaterThan(125);
    controller.keyUp("KeyW");
    controller.keyUp("KeyD");
    expect(controller.read()).toEqual(frame(0, 0, 64, 0));
  });

  it("sends a jump once per press (held or repeated keys don't repeat it)", () => {
    const controller = new ManualController();
    controller.keyDown("Space");
    expect(controller.read().buttons & BUTTON.jump).toBe(BUTTON.jump);
    controller.keyDown("Space", true);
    expect(controller.read().buttons & BUTTON.jump).toBe(0);
    controller.keyUp("Space");
    controller.keyDown("Space");
    controller.keyUp("Space");
    // A tap between two reads still counts.
    expect(controller.read().buttons & BUTTON.jump).toBe(BUTTON.jump);
  });

  it("fires only under the pointer lock, holds fire and sprint while held, and puts 1/2/3 in the order bits", () => {
    const controller = new ManualController();
    expect(controller.mouseButton(0, true)).toBe(false);
    controller.mouseButton(0, false);
    controller.pointerLocked = true;
    expect(controller.mouseButton(0, true)).toBe(true);
    controller.keyDown("ShiftLeft");
    expect(controller.read().buttons).toBe(BUTTON.fire | BUTTON.sprint);
    expect(controller.read().buttons).toBe(BUTTON.fire | BUTTON.sprint);
    controller.mouseButton(0, false);
    controller.keyDown("Digit2");
    const input = controller.read();
    expect(orderOf(input.buttons)).toBe("regroup");
    expect(input.buttons & BUTTON.fire).toBe(0);
    expect(orderOf(controller.read().buttons)).toBeNull();
  });

  it("turns with pointer-lock mouse look only while locked", () => {
    const controller = new ManualController({ mouseSensitivity: 0.01 }, Math.PI);
    controller.mouseMove(100, 0);
    expect(controller.yaw).toBe(Math.PI);
    controller.pointerLocked = true;
    controller.mouseMove(100, 0);
    expect(controller.yaw).not.toBe(Math.PI);
    expect(controller.read().aim).toBe(aimFromWorldYaw(controller.yaw));
  });

  it("drives a floating left stick and a right-side look drag on touch", () => {
    const controller = new ManualController({ stickRadius: 50 }, teamForwardYaw(0));
    controller.touchStart(1, 100, 300, 800);
    controller.touchMove(1, 100, 250);
    expect(controller.touch.stick).toMatchObject({ active: true, originX: 100, originY: 300, x: 100, y: 250 });
    expect(controller.read()).toMatchObject({ moveX: MOVE_MAX, moveZ: 0 });
    expect(controller.lastDevice).toBe("touch");
    // Pulled well past the rim: sprint.
    controller.touchMove(1, 100, 200);
    expect(controller.read().buttons & BUTTON.sprint).toBe(BUTTON.sprint);
    // A second finger on the right looks.
    const yaw = controller.yaw;
    controller.touchStart(2, 600, 300, 800);
    controller.touchMove(2, 640, 300);
    expect(controller.yaw).not.toBe(yaw);
    controller.touchEnd(1);
    controller.touchEnd(2);
    expect(controller.touch.stick.active).toBe(false);
    expect(controller.read()).toMatchObject({ moveX: 0, moveZ: 0, buttons: 0 });
  });

  it("takes the overlay buttons: fire held, jump/dash/switch once", () => {
    const controller = new ManualController();
    controller.pressButton("fire");
    controller.pressButton("dash");
    expect(controller.read().buttons).toBe(BUTTON.fire | BUTTON.dash);
    expect(controller.read().buttons).toBe(BUTTON.fire);
    controller.releaseButton("fire");
    controller.pressButton("switch");
    expect(controller.read().buttons).toBe(BUTTON.switch);
    controller.pressButton("sprint");
    controller.releaseAll();
    expect(controller.read().buttons).toBe(0);
  });

  it("reads a standard gamepad: left stick moves, right stick turns, buttons once per press", () => {
    const controller = new ManualController({}, teamForwardYaw(0));
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    buttons[0] = { pressed: true, value: 1 }; // A: jump
    buttons[7] = { pressed: true, value: 1 }; // RT: fire
    const pad = { connected: true, mapping: "standard", axes: [0, -1, 0.9, 0], buttons };
    const yaw = controller.yaw;
    controller.pollGamepads([null, pad], 0.1);
    expect(controller.yaw).not.toBe(yaw);
    const first = controller.read();
    expect(first.buttons).toBe(BUTTON.jump | BUTTON.fire);
    expect(Math.hypot(first.moveX, first.moveZ)).toBeGreaterThan(120);
    controller.pollGamepads([null, pad], 0);
    expect(controller.read().buttons).toBe(BUTTON.fire);
    expect(readPad([0.05, 0.05, 0, 0], []).move).toEqual({ x: 0, y: 0 });
  });
});

describe("the open world's interact and drop (additive actions)", () => {
  it("latches interact and drop presses for takePress, which read() clears; battles' keys are untouched", () => {
    const controller = new ManualController({ keyBindings: { ...KEY_BINDINGS, KeyE: "interact", KeyC: "drop" } }, 0);
    expect(controller.keyDown("KeyE")).toBe(true);
    expect(controller.keyDown("KeyE", true)).toBe(true);
    expect(controller.takePress("interact")).toBe(true);
    expect(controller.takePress("interact")).toBe(false);
    controller.keyUp("KeyE");
    controller.keyDown("KeyC");
    // No ManualInput bit: read() carries nothing for them, and clears the press.
    expect(controller.read().buttons).toBe(0);
    expect(controller.takePress("drop")).toBe(false);
    controller.pressButton("interact");
    expect(controller.takePress("interact")).toBe(true);
    // The default keys still mean what they did: E pulls fuel in, C dashes.
    expect(KEY_BINDINGS.KeyE).toBe("magnet");
    expect(KEY_BINDINGS.KeyC).toBe("dash");
  });

  it("reads a pad's X as interact and B as drop (and dodge), both still dashing", () => {
    const buttons = (index: number) => Array.from({ length: 16 }, (_, i) => ({ pressed: i === index }));
    const x = readPad([0, 0, 0, 0], buttons(2)).held;
    const b = readPad([0, 0, 0, 0], buttons(1)).held;
    expect([...x].sort()).toEqual(["dash", "interact"]);
    expect([...b].sort()).toEqual(["dash", "dodge", "drop"]);
  });

  it("reads the open world's combat on a pad: RB the staff, RT the heavy (both still fire), LB Rally, R3 lock-on", () => {
    const buttons = (index: number) => Array.from({ length: 16 }, (_, i) => ({ pressed: i === index }));
    expect([...readPad([0, 0, 0, 0], buttons(5)).held].sort()).toEqual(["attack", "fire"]);
    expect([...readPad([0, 0, 0, 0], buttons(7)).held].sort()).toEqual(["fire", "heavy"]);
    expect([...readPad([0, 0, 0, 0], buttons(4)).held].sort()).toEqual(["freeze", "rally"]);
    expect([...readPad([0, 0, 0, 0], buttons(11)).held].sort()).toEqual(["horn", "lock", "magnet"]);
  });

  it("reads the open world's wheel on a pad: R3 the horn (L3 still boosts), the d-pad's sides the radio's stations", () => {
    const buttons = (index: number) => Array.from({ length: 16 }, (_, i) => ({ pressed: i === index }));
    expect(readPad([0, 0, 0, 0], buttons(11)).held.has("horn")).toBe(true);
    expect(readPad([0, 0, 0, 0], buttons(10)).held.has("horn")).toBe(false);
    expect([...readPad([0, 0, 0, 0], buttons(14)).held].sort()).toEqual(["regroup", "station-prev"]);
    expect([...readPad([0, 0, 0, 0], buttons(15)).held].sort()).toEqual(["defend", "station-next"]);
  });

  it("latches heavy, dodge, lock and Rally presses from keys, the mouse and the overlay", () => {
    const controller = new ManualController({ keyBindings: { KeyK: "heavy", KeyQ: "dodge", Tab: "lock", KeyF: "rally" }, mouseBindings: { 0: "attack", 1: "lock", 2: "heavy" } }, 0);
    for (const code of ["KeyK", "KeyQ", "Tab", "KeyF"]) expect(controller.keyDown(code)).toBe(true);
    for (const action of ["heavy", "dodge", "lock", "rally"] as const) expect(controller.takePress(action)).toBe(true);
    controller.pointerLocked = true;
    expect(controller.mouseButton(2, true)).toBe(true);
    expect(controller.mouseButton(1, true)).toBe(true);
    expect(controller.takePress("heavy")).toBe(true);
    expect(controller.takePress("lock")).toBe(true);
    controller.pressButton("dodge");
    controller.pressButton("rally");
    expect(controller.takePress("dodge")).toBe(true);
    expect(controller.takePress("rally")).toBe(true);
    expect(controller.holding("rally")).toBe(true);
    controller.releaseAll();
    expect(controller.holding("rally")).toBe(false);
  });
});
