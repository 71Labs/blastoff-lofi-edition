/**
 * Pad glyphs (input/glyphs.ts): every standard button and the sticks per family (PlayStation's
 * shapes, Xbox's letters, a Switch pad by position, a generic pad by place), the actions through
 * PAD_ACTION_BUTTON in step with mapping.ts readPad, and an accessible name for each.
 */
import { describe, expect, it } from "vitest";
import { PAD_ACTION_BUTTON, glyphFor, padInputFor, type PadAction } from "../glyphs";
import { readPad, type ControlAction } from "../mapping";
import type { PadFamily } from "../pads";

const FAMILIES: readonly PadFamily[] = ["playstation", "xbox", "switch", "generic"];

describe("glyphFor: PlayStation", () => {
  it("draws the face buttons as ✕ ○ □ △ with their names", () => {
    expect([0, 1, 2, 3].map((b) => glyphFor(b, "playstation"))).toMatchObject([
      { kind: "shape", mark: "cross", label: "Cross button" },
      { kind: "shape", mark: "circle", label: "Circle button" },
      { kind: "shape", mark: "square", label: "Square button" },
      { kind: "shape", mark: "triangle", label: "Triangle button" },
    ]);
  });
  it("names the shoulders, the sticks pressed in and the middle buttons", () => {
    expect([4, 5, 6, 7].map((b) => glyphFor(b, "playstation").text)).toEqual(["L1", "R1", "L2", "R2"]);
    expect(glyphFor(4, "playstation")).toMatchObject({ kind: "shoulder", mark: "bumper", label: "L1 button" });
    expect(glyphFor(7, "playstation")).toMatchObject({ kind: "shoulder", mark: "trigger", label: "R2 button" });
    expect(glyphFor(10, "playstation")).toMatchObject({ kind: "stick", mark: "left", text: "L3", press: true, label: "L3 button" });
    expect(glyphFor(11, "playstation")).toMatchObject({ kind: "stick", mark: "right", text: "R3", press: true });
    expect(glyphFor(8, "playstation")).toMatchObject({ kind: "system", mark: "create", label: "Create button" });
    expect(glyphFor(9, "playstation")).toMatchObject({ kind: "system", mark: "options", label: "Options button" });
    expect(glyphFor(16, "playstation")).toMatchObject({ kind: "system", mark: "home", label: "PS button" });
    expect(glyphFor(17, "playstation")).toMatchObject({ kind: "system", mark: "touchpad", label: "Touchpad button" });
  });
  it("draws the d-pad by direction and the sticks moved", () => {
    expect([12, 13, 14, 15].map((b) => glyphFor(b, "playstation").mark)).toEqual(["up", "down", "left", "right"]);
    expect(glyphFor(14, "playstation").label).toBe("D-pad left");
    expect(glyphFor("dpad", "playstation")).toMatchObject({ kind: "dpad", mark: "all", label: "D-pad" });
    expect(glyphFor("left-stick", "playstation")).toMatchObject({ kind: "stick", mark: "left", press: false, label: "Left stick" });
    expect(glyphFor("right-stick", "playstation")).toMatchObject({ kind: "stick", mark: "right", press: false, label: "Right stick" });
  });
});

describe("glyphFor: the other families", () => {
  it("Xbox: A B X Y, LB RB LT RT, View and Menu, LS and RS", () => {
    expect([0, 1, 2, 3].map((b) => glyphFor(b, "xbox").text)).toEqual(["A", "B", "X", "Y"]);
    expect(glyphFor(0, "xbox")).toMatchObject({ kind: "letter", label: "A button" });
    expect([4, 5, 6, 7].map((b) => glyphFor(b, "xbox").text)).toEqual(["LB", "RB", "LT", "RT"]);
    expect(glyphFor(8, "xbox")).toMatchObject({ mark: "view", label: "View button" });
    expect(glyphFor(9, "xbox")).toMatchObject({ mark: "menu", label: "Menu button" });
    expect(glyphFor(10, "xbox").text).toBe("LS");
    expect(glyphFor(11, "xbox").text).toBe("RS");
  });
  it("Switch: by position, so the bottom button (standard 0) is B and the right one A", () => {
    expect([0, 1, 2, 3].map((b) => glyphFor(b, "switch").text)).toEqual(["B", "A", "Y", "X"]);
    expect(glyphFor(0, "switch")).toMatchObject({ kind: "letter", mark: "bottom", label: "B button" });
    expect([4, 5, 6, 7].map((b) => glyphFor(b, "switch").text)).toEqual(["L", "R", "ZL", "ZR"]);
    expect(glyphFor(8, "switch").mark).toBe("minus");
    expect(glyphFor(9, "switch").mark).toBe("plus");
  });
  it("generic: the face buttons by place, no letters", () => {
    expect([0, 1, 2, 3].map((b) => glyphFor(b, "generic"))).toMatchObject([
      { kind: "position", mark: "bottom", text: "", label: "Bottom face button" },
      { kind: "position", mark: "right", label: "Right face button" },
      { kind: "position", mark: "left", label: "Left face button" },
      { kind: "position", mark: "top", label: "Top face button" },
    ]);
    expect(glyphFor(9, "generic").label).toBe("Start button");
  });
  it("no pad (null) draws a generic one", () => {
    expect(glyphFor(0, null)).toMatchObject({ kind: "position", family: "generic" });
  });
  it("every standard button and stick has a name in every family", () => {
    for (const family of FAMILIES) {
      for (let b = 0; b < 18; b += 1) {
        expect(glyphFor(b, family).label, `${family} ${b}`).toMatch(/\S/);
      }
      for (const stick of ["left-stick", "right-stick", "dpad"] as const) expect(glyphFor(stick, family).label).toMatch(/\S/);
    }
    // Off the standard layout: its number.
    expect(glyphFor(20, "playstation").label).toBe("Button 21");
  });
});

describe("glyphFor: actions", () => {
  it("resolves the game's actions to the buttons readPad binds them to", () => {
    const actions = Object.keys(PAD_ACTION_BUTTON) as PadAction[];
    const control = actions.filter((a): a is ControlAction => !["forward", "back", "left", "right"].includes(a) && typeof PAD_ACTION_BUTTON[a] === "number" && a in readPadActions);
    for (const action of control) {
      const button = PAD_ACTION_BUTTON[action] as number;
      const buttons = Array.from({ length: 18 }, (_, i) => ({ pressed: i === button, value: i === button ? 1 : 0 }));
      expect(readPad([0, 0, 0, 0], buttons).held.has(action), action).toBe(true);
    }
  });
  it("draws the open world's and the menus' actions on a DualSense", () => {
    expect(glyphFor("interact", "playstation").label).toBe("Square button");
    expect(glyphFor("jump", "playstation").label).toBe("Cross button");
    expect(glyphFor("dodge", "playstation").label).toBe("Circle button");
    expect(glyphFor("flask", "playstation").label).toBe("Triangle button");
    expect(glyphFor("attack", "playstation").label).toBe("R1 button");
    expect(glyphFor("heavy", "playstation").label).toBe("R2 button");
    expect(glyphFor("lock", "playstation").label).toBe("R3 button");
    expect(glyphFor("rally", "playstation").label).toBe("L1 button");
    expect(glyphFor("confirm", "playstation").label).toBe("Cross button");
    expect(glyphFor("go-back", "playstation").label).toBe("Circle button");
    expect(glyphFor("pause", "playstation").label).toBe("Options button");
    expect(glyphFor("map", "playstation").label).toBe("Touchpad button");
    expect(glyphFor("move", "playstation").label).toBe("Left stick");
    expect(glyphFor("look", "playstation").label).toBe("Right stick");
    expect(glyphFor("throttle", "playstation").label).toBe("R2 button");
    expect(glyphFor("brake", "playstation").label).toBe("L2 button");
    // the island: Triangle uses, Square reloads.
    expect(glyphFor("use", "playstation").label).toBe("Triangle button");
    expect(glyphFor("reload", "playstation").label).toBe("Square button");
    expect(glyphFor("interact", "xbox").label).toBe("X button");
  });
  it("passes a button or a stick through", () => {
    expect(padInputFor(3)).toBe(3);
    expect(padInputFor("right-stick")).toBe("right-stick");
    expect(padInputFor("orders")).toBe("dpad");
  });
});

/** The ControlActions readPad can report (movement comes from the stick, not a held action). */
const readPadActions: Readonly<Record<string, true>> = Object.fromEntries(
  ["fire", "attack", "heavy", "sprint", "jump", "dash", "interact", "drop", "dodge", "switch", "flask", "rush", "regroup", "defend", "fly", "freeze", "rally", "magnet", "lock", "horn", "station-next", "station-prev"].map((a) => [a, true]),
);
