/**
 * Menu navigation with a pad, the pure half (input/pad-nav.ts): which control the d-pad moves to
 * from the rectangles, the stick and d-pad direction, the hold repeat (400 ms, then 120 ms), what
 * Circle does (close the dialog, Escape an overlay, Back off a root page) and L1 / R1 through tabs.
 */
import { describe, expect, it } from "vitest";
import { RepeatClock, backStep, padDirection, pickInDirection, readingFirst, stepTab, type NavRect } from "../pad-nav";

const box = (left: number, top: number, width = 100, height = 40): NavRect => ({ left, top, right: left + width, bottom: top + height });

describe("pickInDirection", () => {
  // A 3 × 2 grid of cards, 120 px apart across and 60 px down.
  const grid = [box(0, 0), box(120, 0), box(240, 0), box(0, 60), box(120, 60), box(240, 60)];

  it("moves to the neighbour in the grid each way", () => {
    expect(pickInDirection(grid[0]!, grid, "right")).toBe(1);
    expect(pickInDirection(grid[1]!, grid, "right")).toBe(2);
    expect(pickInDirection(grid[1]!, grid, "left")).toBe(0);
    expect(pickInDirection(grid[1]!, grid, "down")).toBe(4);
    expect(pickInDirection(grid[4]!, grid, "up")).toBe(1);
  });

  it("finds nothing past the edge", () => {
    expect(pickInDirection(grid[2]!, grid, "right")).toBe(-1);
    expect(pickInDirection(grid[0]!, grid, "up")).toBe(-1);
    expect(pickInDirection(grid[3]!, grid, "left")).toBe(-1);
  });

  it("prefers a control in line over a nearer one off to the side", () => {
    const from = box(0, 100);
    const inLine = box(0, 300); // straight down, 160 px gap
    const aside = box(300, 160); // a 20 px gap down, but 200 px across
    expect(pickInDirection(from, [aside, inLine], "down")).toBe(1);
  });

  it("from a wide button, the one under its middle beats the one under its edge", () => {
    const wide = box(0, 0, 400, 40);
    const underLeft = box(0, 80, 60, 40);
    const underMiddle = box(170, 80, 60, 40);
    expect(pickInDirection(wide, [underLeft, underMiddle], "down")).toBe(1);
  });

  it("goes to a tall control beside a short one when they overlap across", () => {
    const short = box(0, 50, 100, 30);
    const tall = box(200, 0, 100, 300);
    const lowerRight = box(150, 200, 40, 40);
    expect(pickInDirection(short, [lowerRight, tall], "right")).toBe(1);
  });

  it("skips the focused one and empty rectangles, and needs the centre past the focused one's edge", () => {
    const from = box(0, 0);
    const overlapping = box(10, 0); // its centre is still inside the focused one
    const beside = box(60, 0); // its centre is just past the right edge
    const empty: NavRect = { left: 500, top: 0, right: 500, bottom: 0 };
    expect(pickInDirection(from, [from, empty, overlapping], "right")).toBe(-1);
    expect(pickInDirection(from, [from, empty, overlapping, beside], "right")).toBe(3);
  });

  it("a tall button beside the row isn't above or below it (a big start button by a row of tabs)", () => {
    const dockTab = box(780, 737, 150, 50);
    const play = box(945, 705, 310, 90);
    const modeTile = box(950, 350, 305, 115);
    expect(pickInDirection(dockTab, [play, modeTile], "up")).toBe(1);
    expect(pickInDirection(dockTab, [play, modeTile], "right")).toBe(0);
    // Right of Play there's nothing, not the link above it.
    expect(pickInDirection(play, [modeTile, box(1135, 490, 110, 20)], "right")).toBe(-1);
  });

  it("reads the first control top to bottom, then left to right", () => {
    expect(readingFirst([box(200, 5), box(0, 100), box(50, 0)])).toBe(2);
    expect(readingFirst([])).toBe(-1);
  });
});

describe("padDirection", () => {
  const buttons = (index: number) => Array.from({ length: 18 }, (_, i) => ({ pressed: i === index }));
  it("reads the d-pad first", () => {
    expect(padDirection(buttons(12), { x: 1, y: 0 })).toBe("up");
    expect(padDirection(buttons(13), { x: 0, y: 0 })).toBe("down");
    expect(padDirection(buttons(14), { x: 0, y: 0 })).toBe("left");
    expect(padDirection(buttons(15), { x: 0, y: 0 })).toBe("right");
  });
  it("then the left stick past half tilt, by its larger axis (+y down)", () => {
    expect(padDirection(buttons(-1), { x: 0.3, y: 0.3 })).toBeNull();
    expect(padDirection(buttons(-1), { x: 0.8, y: 0.4 })).toBe("right");
    expect(padDirection(buttons(-1), { x: -0.2, y: -0.9 })).toBe("up");
    expect(padDirection(buttons(-1), { x: 0.1, y: 0.7 })).toBe("down");
  });
});

describe("RepeatClock", () => {
  it("steps at once, again after 400 ms held, then every 120 ms", () => {
    const clock = new RepeatClock();
    const steps: number[] = [];
    for (let t = 0; t <= 1000; t += 10) if (clock.update("down", t)) steps.push(t);
    expect(steps).toEqual([0, 400, 520, 640, 760, 880, 1000]);
  });
  it("a new direction or a let-go starts over", () => {
    const clock = new RepeatClock();
    expect(clock.update("down", 0)).toBe("down");
    expect(clock.update("down", 100)).toBeNull();
    expect(clock.update("right", 150)).toBe("right");
    expect(clock.update(null, 200)).toBeNull();
    expect(clock.update("right", 210)).toBe("right");
    expect(clock.update("right", 500)).toBeNull();
    expect(clock.update("right", 610)).toBe("right");
  });
  it("a stalled frame steps once, not a burst", () => {
    const clock = new RepeatClock();
    clock.update("left", 0);
    expect(clock.update("left", 2000)).toBe("left");
    expect(clock.update("left", 2010)).toBeNull();
  });
});

describe("backStep (Circle)", () => {
  const at = (pathname: string, search = "") => ({ modalDialog: false, overlay: false, pathname, search });
  it("closes the top dialog first, wherever you are", () => {
    expect(backStep({ ...at("/play"), modalDialog: true })).toBe("close-dialog");
    expect(backStep({ ...at("/"), modalDialog: true, overlay: true })).toBe("close-dialog");
  });
  it("sends Escape to an overlay that isn't a dialog", () => {
    expect(backStep({ ...at("/world"), overlay: true })).toBe("escape");
  });
  it("goes back on a page that isn't a root", () => {
    expect(backStep(at("/play", "?sheet=settings"))).toBe("history");
    expect(backStep(at("/world"))).toBe("history");
    expect(backStep(at("/world/"))).toBe("history");
  });
  it("does nothing on the front page or the battle page", () => {
    expect(backStep(at("/"))).toBe("none");
    expect(backStep(at("/play"))).toBe("none");
    expect(backStep(at("/play/"))).toBe("none");
  });
});

describe("stepTab (L1 / R1)", () => {
  it("moves one tab and wraps", () => {
    expect(stepTab(4, 1, 1)).toBe(2);
    expect(stepTab(4, 3, 1)).toBe(0);
    expect(stepTab(4, 0, -1)).toBe(3);
  });
  it("with no tab selected, R1 takes the first and L1 the last", () => {
    expect(stepTab(4, -1, 1)).toBe(0);
    expect(stepTab(4, -1, -1)).toBe(3);
    expect(stepTab(0, 0, 1)).toBe(-1);
  });
});
