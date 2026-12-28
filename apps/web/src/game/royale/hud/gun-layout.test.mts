/** The phone's buttons (gun-layout.ts): big enough to tap, and clear of each other with every one showing. */
import { describe, expect, it } from "vitest";
import { FIRE_SIZE } from "../../ui/hud/manual-model";
import { BUTTON_MARGIN, STICK_ZONE_X, TOUCH_LAYOUT, type Box } from "./gun-layout";

/** The gap between two boxes, px (negative: they overlap). Round buttons are measured between their circles. */
function gap(a: Box, b: Box): number {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  if (a.width === a.height && b.width === b.height) return Math.hypot(dx, dy) - (a.width + b.width) / 2;
  return Math.max(dx - (a.width + b.width) / 2, dy - (a.height + b.height) / 2);
}

describe("the phone's buttons", () => {
  for (const orientation of ["portrait", "landscape"] as const) {
    const { abilities, ...rest } = TOUCH_LAYOUT[orientation];
    const fire: Box = { x: 0, y: 0, width: FIRE_SIZE, height: FIRE_SIZE };
    const boxes = Object.entries({ fire, ...rest, fly: abilities[0], magnet: abilities[1], freeze: abilities[2] });

    it(`${orientation}: every one is at least 44 px and clear of the others`, () => {
      boxes.forEach(([name, box], i) => {
        expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(44);
        for (const [other, at] of boxes.slice(i + 1)) expect(gap(box, at), `${name} and ${other}`).toBeGreaterThanOrEqual(BUTTON_MARGIN);
      });
    });
  }

  it("keeps out of the stick's half upright", () => {
    const { abilities, ...rest } = TOUCH_LAYOUT.portrait;
    for (const box of [...Object.values(rest), ...abilities]) expect(box.x - box.width / 2).toBeGreaterThan(STICK_ZONE_X);
  });
});
